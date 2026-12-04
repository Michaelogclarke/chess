// Saved Lichess tokens are encrypted and can't be read without the key.
const test = require('node:test');
const assert = require('node:assert/strict');

test('tokens are encrypted with AES-GCM and round-trip', () => {
  process.env.LICHESS_TOKEN_KEY = 'unit-test-key';
  delete require.cache[require.resolve('../../lichess-tokens.js')];
  const t = require('../../lichess-tokens.js');
  const a = t.encrypt('lio_secret123'), b = t.encrypt('lio_secret123');
  assert.notEqual(a, b, 'a fresh IV every time');
  assert.ok(!a.includes('secret'));
  assert.equal(t.decrypt(a), 'lio_secret123');
  // Tampering is detected.
  const bad = Buffer.from(a, 'base64'); bad[bad.length - 1] ^= 1;
  assert.throws(() => t.decrypt(bad.toString('base64')));
  delete process.env.LICHESS_TOKEN_KEY;
});
