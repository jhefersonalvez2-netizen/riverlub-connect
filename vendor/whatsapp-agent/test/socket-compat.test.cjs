'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Client } = require('whatsapp-web.js');

function fixture({ loggedIn = false } = {}) {
  const bus = new EventEmitter();
  bus.socketState = loggedIn ? 'CONNECTED' : 'UNPAIRED';
  bus.isMainStreamReadyMd = false;
  let logouts = 0, reconnects = 0;
  bus.triggerLogout = () => { logouts++; };
  bus.triggerReconnectSocket = () => { reconnects++; };
  const legacy = new EventEmitter();
  legacy.hasSynced = loggedIn;
  const conn = new EventEmitter();
  conn.ref = 'fixture-ref';
  const cmd = new EventEmitter();
  let refreshes = 0;
  cmd.refreshQR = () => { refreshes++; };
  const modules = {
    WAWebBackendEventBus: { BackendEventBus: bus },
    WAWebSocketModel: loggedIn ? { Socket: legacy } : null,
    WAWebSignalStoreApi: { waSignalStore: { getRegistrationInfo: async () => ({ identityKeyPair: { pubKey: 'fixture-id' } }) } },
    WAWebUserPrefsInfoStore: { waNoiseInfo: { get: async () => ({ staticKeyPair: { pubKey: 'fixture-key' } }) } },
    WABase64: { encodeB64: value => value },
    WAWebUserPrefsMultiDevice: { getADVSecretKey: async () => 'fixture-secret' },
    WAWebCompanionRegClientUtils: { DEVICE_PLATFORM: 'fixture-platform' },
    WAWebConnModel: { Conn: conn },
    WAWebCmd: { Cmd: cmd },
  };
  const win = {
    location: { pathname: loggedIn ? '/' : '/login/' },
    require: module => modules[module],
    Debug: { VERSION: 'fixture' },
  };
  if (loggedIn) win.WWebJS = {};
  global.window = win;

  const client = new Client();
  client.setDeviceName = async () => {};
  client.pupPage = {
    evaluate: async (fn, ...args) => fn(...args),
    waitForFunction: async fn => {
      const value = typeof fn === 'function' ? await fn() : true;
      assert(value, 'Expected browser state predicate to resolve');
      return { jsonValue: async () => value };
    },
    exposeFunction: async (name, fn) => { win[name] = fn; },
  };
  client.pupBrowser = { close: async () => {}, isConnected: () => false };
  return { client, win, bus, legacy, conn, stats: () => ({ logouts, reconnects, refreshes }) };
}

test('new logged-out /login route emits QR with absent WAWebSocketModel', async () => {
  const { client, bus, conn, win, stats } = fixture();
  const qrs = [];
  const events = [];
  client.on('qr', value => qrs.push(value));
  client.on('authenticated', () => events.push('authenticated'));
  client.on('ready', () => events.push('ready'));

  try {
    assert.equal(win.require('WAWebSocketModel'), null);
    // The prior implementation dereferenced this exact absent module.
    assert.throws(() => win.require('WAWebSocketModel').Socket, TypeError);
    await client.inject();
    assert.equal(qrs.length, 1);
    assert(qrs[0].startsWith('fixture-ref,'));
    conn.emit('change:ref', null, 'fixture-ref-2');
    assert.equal(qrs.length, 2);
    bus.emit('set_socket_state', 'UNPAIRED_IDLE');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(stats().refreshes, 1);
    assert.equal(await client.getState(), 'UNPAIRED');
    await client.resetState();
    assert.equal(stats().reconnects, 1);

    // Imitate the successful authentication transition without a live account.
    win.WWebJS = {};
    bus.socketState = 'CONNECTED';
    bus.emit('open_socket_stream');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events, ['authenticated', 'ready']);
    conn.emit('change:ref', null, 'fixture-ref-3');
    assert.equal(qrs.length, 2, 'QR must stop refreshing after authentication');
    assert.equal(await client.getState(), 'CONNECTED');
    await client.logout();
    assert.equal(stats().logouts, 1);
  } finally {
    delete global.window;
  }
});

test('existing authenticated / route still attaches legacy listeners without duplicate QR', async () => {
  const { client, legacy, stats } = fixture({ loggedIn: true });
  let ready = 0, qrs = 0;
  client.on('qr', () => qrs++);
  client.on('ready', () => ready++);
  try {
    await client.inject();
    assert.equal(qrs, 0);
    assert.equal(await client.getState(), 'CONNECTED');
    assert.equal(legacy.listenerCount('change:state'), 1);
    assert.equal(legacy.listenerCount('change:hasSynced'), 1);
    await client.inject();
    assert.equal(legacy.listenerCount('change:state'), 1, 're-injection must not duplicate listeners');
    assert.equal(legacy.listenerCount('change:hasSynced'), 1);
    legacy.emit('change:hasSynced');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(ready, 1);
    await client.resetState();
    assert.equal(stats().reconnects, 1);
  } finally {
    delete global.window;
  }
});
