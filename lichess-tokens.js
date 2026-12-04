// Lichess access tokens saved to a player's account, so "Play on Lichess"
// stays connected on all their devices. Tokens are encrypted with
// AES-256-GCM using LICHESS_TOKEN_KEY; without that key nothing is stored
// and the connection stays in each browser only. The server never uses the
// token itself: the browser still talks to lichess.org directly.
const crypto = require('crypto');
const db = require('./db');

const secret = process.env.LICHESS_TOKEN_KEY;
const key = secret ? crypto.createHash('sha256').update(secret).digest() : null;
const enabled = () => !!key && db.enabled;

function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
}
function decrypt(blob) {
  const buf = Buffer.from(blob, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
}

async function get(userId) {
  const { rows: [r] } = await db.query('SELECT token_enc FROM lichess_tokens WHERE user_id = $1', [userId]);
  if (!r) return null;
  try { return decrypt(r.token_enc); } catch { return null; } // e.g. the key was changed
}
async function save(userId, token) {
  await db.query(
    `INSERT INTO lichess_tokens (user_id, token_enc, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (user_id) DO UPDATE SET token_enc = EXCLUDED.token_enc, updated_at = now()`,
    [userId, encrypt(token)]);
}
async function remove(userId) {
  await db.query('DELETE FROM lichess_tokens WHERE user_id = $1', [userId]);
}

module.exports = { enabled, encrypt, decrypt, get, save, remove };
