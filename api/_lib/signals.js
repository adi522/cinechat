/**
 * Per-user interest signals, kept server-side.
 *
 * The row is always written under the id from the caller's verified token, and
 * a read only ever returns that same id's list, so one person's history is not
 * reachable by another. Stored in the Upstash instance that already backs the
 * rate limiter and the answer cache: a capped list per user, 30-day expiry.
 */
const MAX_ROWS = 200;
const TTL_SECONDS = 30 * 24 * 60 * 60;

function rest(env) {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return { url: url.replace(/\/$/, ''), token };
}

async function pipeline(commands, env) {
  const conn = rest(env);
  if (!conn) return null;
  const res = await fetch(`${conn.url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${conn.token}`, 'content-type': 'application/json' },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(1500),
  });
  if (!res.ok) throw new Error(`redis ${res.status}`);
  return res.json();
}

const keyFor = (userId) => `sig:${userId}`;

/** Keep only the fields the profile needs, and nothing that could be a secret. */
export function cleanSignal(input) {
  const kind = input?.kind === 'film_view' ? 'film_view' : 'search';
  const row = { kind, at: new Date().toISOString() };
  if (kind === 'search') {
    row.query = String(input?.query || '').trim().slice(0, 120);
    if (!row.query) return null;
  } else {
    row.filmId = Number(input?.filmId) || null;
    row.filmTitle = String(input?.filmTitle || '').slice(0, 160);
    if (!row.filmId) return null;
  }
  const topic = String(input?.topic || '').trim().slice(0, 60);
  if (topic) row.topic = topic;
  return row;
}

export async function addSignal(userId, signal, { env = process.env } = {}) {
  const row = cleanSignal(signal);
  if (!row) return false;
  const key = keyFor(userId);
  await pipeline([
    ['LPUSH', key, JSON.stringify(row)],
    ['LTRIM', key, '0', String(MAX_ROWS - 1)],
    ['EXPIRE', key, String(TTL_SECONDS)],
  ], env);
  return true;
}

export async function listSignals(userId, { env = process.env, limit = 200 } = {}) {
  const key = keyFor(userId);
  const out = await pipeline([['LRANGE', key, '0', String(Math.min(limit, MAX_ROWS) - 1)]], env);
  const raw = out?.[0]?.result;
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    try {
      return JSON.parse(item);
    } catch {
      return null;
    }
  }).filter(Boolean);
}
