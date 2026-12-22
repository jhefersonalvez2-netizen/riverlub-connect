'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// 1.34.8 includes the media ID fix (78924aea). Backport the next official
// Socket fix (#201990, 38eb45b2759450cc6fccb6a7a3f2cbc3bdb87db2, Apache-2.0)
// until a stable npm release includes it. Verify the exact upstream source
// before and after applying the patch; never silently patch another version.
const packageDir = path.resolve(__dirname, '../node_modules/whatsapp-web.js');
const { version } = require(path.join(packageDir, 'package.json'));
assert.equal(version, '1.34.8', 'Unexpected whatsapp-web.js version');
const utils = fs.readFileSync(path.join(packageDir, 'src/util/Injected/Utils.js'), 'utf8');
const sendStart = utils.indexOf('window.WWebJS.sendMessage = async');
const sendEnd = utils.indexOf('\n    window.WWebJS.', sendStart + 1);
assert(sendStart >= 0 && sendEnd > sendStart, 'Cannot locate sendMessage');
const send = utils.slice(sendStart, sendEnd);
assert(/if\s*\(message\.__x_id\)\s*\{\s*delete message\.__x_id;\s*\}/.test(send), 'Missing upstream media ID fix');

const target = path.join(packageDir, 'src/Client.js');
const original = fs.readFileSync(target, 'utf8');
const normalize = value => value.replace(/\r\n/g, '\n').replace(/\n+$/, '');
const hash = value => crypto.createHash('sha256').update(normalize(value)).digest('hex');
const originalHash = '45e81fd35c4efa4fe69832973c45208c544d13317660de2a51f0e8ee92c821d5';
const fixedHash = '2365aade2eec64795c247038902e4da477f8d4af6b4dbe5f9bdde8a8f83d1f12';
if (hash(original) !== fixedHash) {
  assert.equal(hash(original), originalHash, 'Unexpected Client.js; refusing to apply Socket patch');
  const lines = normalize(original).split('\n');
  const diff = normalize(fs.readFileSync(path.join(__dirname, 'upstream-socket.patch'), 'utf8')).split('\n');
  const result = [];
  let index = 0;
  let hunks = 0;
  for (let i = 0; i < diff.length;) {
    const header = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@/.exec(diff[i++]);
    assert(header, 'Unexpected patch header');
    hunks++;
    const start = Number(header[1]) - 1;
    assert(start >= index, 'Overlapping patch hunks');
    result.push(...lines.slice(index, start));
    index = start;
    let removed = 0, inserted = 0;
    while (i < diff.length && !diff[i].startsWith('@@ ')) {
      const line = diff[i++];
      const op = line[0], content = line.slice(1);
      assert([' ', '-', '+'].includes(op), 'Unexpected patch operation');
      if (op !== '+') {
        assert.equal(lines[index++], content, 'Patch context mismatch');
        removed++;
      }
      if (op !== '-') { result.push(content); inserted++; }
    }
    assert.equal(removed, Number(header[2]));
    assert.equal(inserted, Number(header[4]));
  }
  assert.equal(hunks, 8, 'Incorrect upstream patch hunk count');
  result.push(...lines.slice(index));
  const fixed = result.join('\n') + '\n';
  assert.equal(hash(fixed), fixedHash, 'Socket patch output differs from upstream');
  fs.writeFileSync(target, original.includes('\r\n') ? fixed.replace(/\n/g, '\r\n') : fixed);
}
assert.equal(hash(fs.readFileSync(target, 'utf8')), fixedHash);
console.log('Verified whatsapp-web.js 1.34.8 media fix and official Socket compatibility patch #201990.');
