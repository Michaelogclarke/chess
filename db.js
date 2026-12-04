// Postgres access (Neon in production). If DATABASE_URL isn't set, the app
// still runs: everyone plays as a guest and nothing is saved.
//
// node-postgres (`pg`) is the right driver here: this is a long-running Node
// server that reuses a pool across requests. App queries use the pooled
// connection (DATABASE_URL, the `-pooler` host); schema setup uses the direct
// one (DATABASE_URL_UNPOOLED), as Neon recommends for migrations.

const { Pool } = require('pg');

const isLocal = (u) => /localhost|127\.0\.0\.1/.test(u);
// Neon URLs say sslmode=require; pg treats that as verify-full anyway, so say so
// explicitly (keeps today's certificate checks and avoids pg's warning).
const tidy = (u) => (u ? u.replace('sslmode=require', 'sslmode=verify-full') : u);
const poolFor = (u, max) => new Pool({ connectionString: tidy(u), ssl: isLocal(u) ? false : undefined, max });

const url = process.env.DATABASE_URL;
const pool = url ? poolFor(url, 5) : null;
const directUrl = process.env.DATABASE_URL_UNPOOLED || url;

const enabled = !!pool;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      TEXT NOT NULL,
  password_hash TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower ON users (lower(username));
-- Accounts are Neon Auth (Managed Better Auth) users; this links each one to
-- its chess profile. Passwords live in Neon Auth, not here.
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_user_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS users_auth_user_id ON users (auth_user_id);
-- Profile picture: key of the object in Neon Object Storage.
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_key TEXT;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);

-- One Glicko-2 rating per player per speed (bullet, blitz, rapid, classical).
CREATE TABLE IF NOT EXISTS ratings (
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category   TEXT NOT NULL,
  rating     DOUBLE PRECISION NOT NULL DEFAULT 1500,
  rd         DOUBLE PRECISION NOT NULL DEFAULT 350,
  vol        DOUBLE PRECISION NOT NULL DEFAULT 0.06,
  games      INT NOT NULL DEFAULT 0,
  wins       INT NOT NULL DEFAULT 0,
  losses     INT NOT NULL DEFAULT 0,
  draws      INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, category)
);

CREATE TABLE IF NOT EXISTS games (
  id             TEXT PRIMARY KEY,
  white_id       INT REFERENCES users(id) ON DELETE SET NULL,
  black_id       INT REFERENCES users(id) ON DELETE SET NULL,
  white_name     TEXT NOT NULL,
  black_name     TEXT NOT NULL,
  rated          BOOLEAN NOT NULL,
  category       TEXT NOT NULL,
  time_initial   INT,
  time_increment INT,
  moves          TEXT NOT NULL,
  result         TEXT NOT NULL,
  reason         TEXT NOT NULL,
  white_rating   INT,
  black_rating   INT,
  white_diff     INT,
  black_diff     INT,
  ended_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Opening trainer progress and custom lines, one JSON document per player.
-- Play on Lichess: the player's Lichess token, encrypted (see lichess-tokens.js).
CREATE TABLE IF NOT EXISTS lichess_tokens (
  user_id    INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_enc  TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rep_state (
  user_id    INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data       JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Games in progress, so a restart or deploy doesn't lose them.
CREATE TABLE IF NOT EXISTS live_games (
  id         TEXT PRIMARY KEY,
  data       JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Variant games keep their full move-by-move positions (the rules differ from
-- normal chess, so the moves alone can't be replayed).
ALTER TABLE games ADD COLUMN IF NOT EXISTS variant TEXT NOT NULL DEFAULT 'standard';
ALTER TABLE games ADD COLUMN IF NOT EXISTS snaps JSONB;
CREATE INDEX IF NOT EXISTS games_white ON games (white_id, ended_at DESC);
CREATE INDEX IF NOT EXISTS games_black ON games (black_id, ended_at DESC);
`;

async function migrate() {
  if (!pool) return;
  const direct = poolFor(directUrl, 1);
  try {
    await direct.query(SCHEMA);
    await direct.query('DELETE FROM sessions WHERE expires_at < now()');
  } finally {
    await direct.end();
  }
}

const query = (text, params) => pool.query(text, params);

// Run fn(client) inside a transaction.
async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { enabled, migrate, query, tx };
