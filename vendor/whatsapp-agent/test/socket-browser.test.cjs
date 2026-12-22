'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const { Client } = require('whatsapp-web.js');

// CI supplies a real installed browser. No WhatsApp page, credentials,
// account or production API are used. Exercise the actual CDP transport
// after upgrading the transitive dependencies and execute Client.inject.
test('real Chrome CDP: new login state generates synthetic QR', { timeout: 45000 }, async () => {
  assert(process.env.RIVERLUB_TEST_CHROME, 'Provide the installed Chrome or Edge path');
  const browser = await puppeteer.launch({
    executablePath: process.env.RIVERLUB_TEST_CHROME,
    headless: true,
    protocol: 'cdp',
    args: process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : [],
  });
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', r => {
      if (r.url() === 'https://fixture.invalid/login/') return r.respond({ status: 200, contentType: 'text/html', body: '<html><body>Isolated local fixture</body></html>' });
      return r.abort();
    });
    await page.goto('https://fixture.invalid/login/');
    await page.evaluate(() => {
      const emitter = () => ({
        handlers: new Map(),
        on(event, fn) { const fns = this.handlers.get(event) || new Set(); fns.add(fn); this.handlers.set(event, fns); },
        off(event, fn) { this.handlers.get(event)?.delete(fn); },
      });
      const bus = Object.assign(emitter(), { socketState: 'UNPAIRED', isMainStreamReadyMd: false });
      const conn = Object.assign(emitter(), { ref: 'fixture-ref' });
      const modules = {
        WAWebSocketModel: null,
        WAWebBackendEventBus: { BackendEventBus: bus },
        WAWebSignalStoreApi: { waSignalStore: { getRegistrationInfo: async () => ({ identityKeyPair: { pubKey: 'fixture-id' } }) } },
        WAWebUserPrefsInfoStore: { waNoiseInfo: { get: async () => ({ staticKeyPair: { pubKey: 'fixture-key' } }) } },
        WABase64: { encodeB64: v => v },
        WAWebUserPrefsMultiDevice: { getADVSecretKey: async () => 'fixture-secret' },
        WAWebCompanionRegClientUtils: { DEVICE_PLATFORM: 'fixture-platform' },
        WAWebConnModel: { Conn: conn },
        WAWebCmd: { Cmd: emitter() },
      };
      window.Debug = { VERSION: 'fixture' };
      window.require = name => modules[name];
    });
    const client = new Client({ authTimeoutMs: 10000, webVersionCache: { type: 'none' } });
    client.pupPage = page;
    client.pupBrowser = browser;
    client.setDeviceName = async () => {};
    const qr = new Promise(resolve => client.once('qr', resolve));
    await client.inject();
    assert.match(await qr, /^fixture-ref,/);
    assert.equal(await client.getState(), 'UNPAIRED');
    assert.equal(await page.evaluate(() => window._wwjsListeners.some(([, event]) => event === 'set_socket_state')), true);
  } finally {
    await browser.close();
  }
});
