/**
 * Per-user interest signals, in Postgres with row-level security.
 *
 * Every call here is made with the caller's own Supabase access token, so the
 * database decides what is visible: `user_signals_select_own` returns only rows
 * whose user_id matches auth.uid(), and `user_signals_insert_own` refuses a row
 * written for anyone else. The reads below deliberately carry no user_id filter
 * of their own, so isolation is the policy's job and not this module's.
 *
 * Rows are trimmed to the newest 200 per person on insert, and reads ignore
 * anything older than 30 days.
 */
import { authConfig } from './auth.js';

const MAX_ROWS = 200;
const RETENTION_DAYS = 30;
const TIMEOUT_MS = 5000;

function rest(env) {
  const { url, anonKey } = authConfig(env);
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

function headers(conn, token, extra = {}) {
  return {
    apikey: conn.anonKey,
    Authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    ...extra,
  };
}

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

/** A search says more about what someone wants than one film page does. */
const weightFor = (kind) => (kind === 'search' ? 2 : 1);

/**
 * @param {{id: string, token: string}} user caller, from the verified token
 */
export async function addSignal(user, signal, { env = process.env } = {}) {
  const row = cleanSignal(signal);
  if (!row || !user?.id || !user?.token) return false;
  const conn = rest(env);
  if (!conn) return true; // no database wired up: nothing to store, not an error
  const payload = {
    user_id: user.id,
    kind: row.kind,
    value: row.kind === 'search' ? row.query : row.filmTitle,
    film_id: row.filmId ?? null,
    topic: row.topic ?? null,
    weight: weightFor(row.kind),
  };
  try {
    const res = await fetch(`${conn.url}/rest/v1/user_signals`, {
      method: 'POST',
      headers: headers(conn, user.token, { Prefer: 'return=minimal' }),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) console.warn('signals.write_failed', { status: res.status });
    // A 403 here means the policy refused the row: the token is not this user's.
    return res.ok;
  } catch (err) {
    console.warn('signals.write_failed', { error: String(err?.message || err) });
    return false;
  }
}

function rowToSignal(row) {
  if (!row || typeof row !== 'object') return null;
  const at = row.created_at || new Date().toISOString();
  if (row.kind === 'film_view') {
    return {
      kind: 'film_view',
      at,
      filmId: row.film_id ?? null,
      filmTitle: row.value || '',
      ...(row.topic ? { topic: row.topic } : {}),
    };
  }
  return {
    kind: 'search',
    at,
    query: row.value || '',
    ...(row.topic ? { topic: row.topic } : {}),
  };
}

/**
 * @param {{id: string, token: string}} user caller, from the verified token
 */
export async function listSignals(user, { env = process.env, limit = MAX_ROWS } = {}) {
  if (!user?.token) return [];
  const conn = rest(env);
  if (!conn) return [];
  const since = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const query = new URLSearchParams({
    select: 'kind,value,film_id,topic,weight,created_at',
    created_at: `gte.${since}`,
    order: 'created_at.desc',
    limit: String(Math.min(limit, MAX_ROWS)),
  });
  try {
    const res = await fetch(`${conn.url}/rest/v1/user_signals?${query}`, {
      headers: headers(conn, user.token),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn('signals.read_failed', { status: res.status });
      return [];
    }
    const rows = await res.json();
    if (!Array.isArray(rows)) return [];
    return rows.map(rowToSignal).filter(Boolean);
  } catch (err) {
    console.warn('signals.read_failed', { error: String(err?.message || err) });
    return [];
  }
}
