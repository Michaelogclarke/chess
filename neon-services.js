// Neon services beyond Postgres: Auth (verifying Managed Better Auth tokens),
// Realtime (sealing live SQL queries) and Object Storage (player avatars).
// Each is optional and switches on when its environment variables are set
// (`neon deploy` / `neon env pull` write them to .env.local; set the same
// ones on Render). The SDKs are ES modules, so they're loaded at startup.

const env = process.env;

const authEnabled = !!(env.NEON_AUTH_BASE_URL && env.NEON_AUTH_JWKS_URL);
const realtimeEnabled = !!(env.NEON_REALTIME_URL && env.NEON_REALTIME_SECRET && env.DATABASE_URL);
const storageEnabled = !!(env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY && env.AWS_ENDPOINT_URL_S3);

const AVATAR_BUCKET = 'uploads'; // declared in neon.ts

let jose = null, jwks = null, realtime = null, rawSql = null, files = null;

const ready = (async () => {
  if (authEnabled) {
    jose = await import('jose');
    jwks = jose.createRemoteJWKSet(new URL(env.NEON_AUTH_JWKS_URL));
  }
  if (realtimeEnabled) {
    const rt = await import('@neon/realtime/server');
    rawSql = rt.rawSql;
    // `db` is the database name from the connection string.
    const db = new URL(env.DATABASE_URL).pathname.slice(1) || 'neondb';
    realtime = rt.createRealtime({ secret: env.NEON_REALTIME_SECRET, db });
  }
  if (storageEnabled) {
    const [{ Files }, { neon }] = await Promise.all([import('files-sdk'), import('files-sdk/neon')]);
    files = new Files({ adapter: neon({ bucket: AVATAR_BUCKET }) });
  }
})();

// ---------- Auth ----------
// Tokens are EdDSA JWTs from Managed Better Auth; issuer and audience are the
// Auth origin. Returns the verified claims ({ sub, email, name, ... }).
async function verifyAuthToken(token) {
  if (!authEnabled) throw new Error('Neon Auth is not configured');
  const origin = new URL(env.NEON_AUTH_BASE_URL).origin;
  const { payload } = await jose.jwtVerify(token, jwks, {
    issuer: origin,
    audience: origin,
    algorithms: ['EdDSA'],
  });
  return payload;
}

// ---------- Realtime ----------
// Live leaderboard for one speed. Public data, so no per-user filter; the
// category is checked against a fixed list before it gets here.
function leaderboardQuery(category) {
  return rawSql(
    `SELECT u.username, r.rating, r.rd, r.games, r.wins, r.losses, r.draws
     FROM ratings r JOIN users u ON u.id = r.user_id
     WHERE r.category = $1 AND r.games > 0
     ORDER BY (r.rd > 110), r.rating DESC, u.username
     LIMIT 100`,
    [category],
  );
}
async function sealLeaderboard(category) {
  return realtime.seal({ query: leaderboardQuery(category) });
}

// ---------- Object Storage ----------
const AVATAR_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

async function uploadAvatar(userId, body, contentType) {
  const ext = AVATAR_TYPES[contentType];
  if (!ext) throw Object.assign(new Error('Use a PNG, JPEG, GIF or WebP image.'), { status: 415 });
  // A new key per upload, so a cached old picture never shows after a change.
  const key = `avatars/${userId}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  await files.upload(key, body, { contentType, cacheControl: 'private, max-age=3600' });
  return key;
}
async function avatarUrl(key) {
  return files.url(key, { expiresIn: 3600 }); // private bucket: short-lived signed link
}
async function deleteAvatar(key) {
  try { await files.delete(key); } catch (err) { console.error('Could not delete old avatar', key, err.message); }
}

module.exports = {
  ready,
  authEnabled, realtimeEnabled, storageEnabled,
  verifyAuthToken,
  sealLeaderboard, realtimeUrl: env.NEON_REALTIME_URL || null, authUrl: env.NEON_AUTH_BASE_URL || null,
  uploadAvatar, avatarUrl, deleteAvatar,
};
