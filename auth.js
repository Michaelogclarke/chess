// Accounts are Neon Auth (Managed Better Auth) users. The browser signs in
// with Neon Auth, then trades its short-lived JWT for this app's own session
// cookie at POST /api/auth/session. The server verifies the JWT against Neon's
// published keys, links it to a chess profile (username), and from then on the
// game, sockets and ratings use the app session as before.
// Only a hash of each session token is stored.

const crypto = require('crypto');
const db = require('./db');
const neon = require('./neon-services');

const COOKIE = 'sid';
const SESSION_DAYS = 30;
const USERNAME_RE = /^[A-Za-z0-9_-]{3,20}$/;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const accountsEnabled = () => db.enabled && neon.authEnabled;

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

async function userFromCookieHeader(header) {
  if (!db.enabled) return null;
  const token = parseCookies(header)[COOKIE];
  if (!token) return null;
  const { rows } = await db.query(
    `SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`, [sha256(token)]);
  return rows[0] || null;
}

async function startSession(res, req, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at)
     VALUES ($1, $2, now() + interval '${SESSION_DAYS} days')`, [sha256(token), userId]);
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    maxAge: SESSION_DAYS * 24 * 3600 * 1000,
    path: '/',
  });
}

// Simple per-IP limit on session exchanges.
const attempts = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const a = attempts.get(ip);
  if (!a || a.reset < now) { attempts.set(ip, { count: 1, reset: now + 15 * 60000 }); return false; }
  a.count++;
  return a.count > 30;
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, a] of attempts) if (a.reset < now) attempts.delete(ip);
}, 10 * 60000).unref();

function routes(app) {
  // Attach the logged-in user (if any) to every request.
  app.use(async (req, res, next) => {
    try { req.user = await userFromCookieHeader(req.headers.cookie); } catch (err) { return next(err); }
    next();
  });

  const requireJson = (req, res, next) =>
    req.is('application/json') ? next() : res.status(415).json({ error: 'Expected JSON' });

  // Exchange a Neon Auth JWT (Authorization: Bearer) for an app session.
  // First time for this Neon user: body.username picks their chess name.
  app.post('/api/auth/session', requireJson, async (req, res, next) => {
    try {
      if (!accountsEnabled()) return res.status(503).json({ error: 'Accounts are not enabled on this server.' });
      if (rateLimited(req.ip)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
      const bearer = /^Bearer (.+)$/.exec(req.get('authorization') || '')?.[1];
      if (!bearer) return res.status(401).json({ error: 'Sign in first.' });
      let claims;
      try { claims = await neon.verifyAuthToken(bearer); } catch { return res.status(401).json({ error: 'Your sign-in has expired. Please sign in again.' }); }

      let { rows: [user] } = await db.query('SELECT id, username FROM users WHERE auth_user_id = $1', [claims.sub]);
      if (!user) {
        const username = String(req.body.username || claims.name || '').trim();
        if (!USERNAME_RE.test(username)) {
          return res.status(400).json({ error: 'Choose a username: 3–20 letters, numbers, - or _.', needsUsername: true });
        }
        try {
          ({ rows: [user] } = await db.query(
            'INSERT INTO users (username, auth_user_id) VALUES ($1, $2) RETURNING id, username', [username, claims.sub]));
        } catch (err) {
          if (err.code === '23505') return res.status(409).json({ error: 'That username is taken. Pick another.', needsUsername: true });
          throw err;
        }
      }
      await startSession(res, req, user.id);
      res.json({ user });
    } catch (err) { next(err); }
  });

  app.post('/api/logout', async (req, res, next) => {
    try {
      const token = parseCookies(req.headers.cookie)[COOKIE];
      if (token && db.enabled) await db.query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
      res.clearCookie(COOKIE, { path: '/' });
      res.json({ ok: true });
    } catch (err) { next(err); }
  });
}

module.exports = { routes, userFromCookieHeader, accountsEnabled };
