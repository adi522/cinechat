/**
 * The shared answer cache.
 *
 * Two people asking the same question should cost one model call, not two. The
 * answer text carries nothing about the person who asked it, so it is safe to
 * serve to anyone - but only answers a model actually produced, or a guardrail
 * refusal (which is deterministic). A degraded or offline answer is never
 * stored: it is a symptom of the moment, not an answer.
 *
 * Keyed on the normalised conversation plus the catalogue version, so a change
 * to the index retires every old entry, and stored in the Upstash instance that
 * already backs the rate limiter, with a three-hour TTL.
 */
import { createHash } from 'node:crypto';

export const SHARED_TTL_SECONDS = 3 * 60 * 60;

/** Questions that may be shared: only ones a model answered, plus refusals. */
export function isShareable(body) {
  const mode = body?.mode;
  if (mode === 'blocked') return true;
  if (mode !== 'live') return false;
  return Boolean(String(body?.answer || '').trim());
}

/** Lower-case, collapse whitespace, drop trailing punctuation and quote marks. */
export function normaliseQuestion(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201c\u201d]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/[\s?!.,;:]+$/g, '')
    .trim();
}

/**
 * The cache key for one request: the whole normalised conversation, so a
 * follow-up ("who directed it?") never collides with the same words asked cold,
 * plus the catalogue version and locale.
 */
export function sharedKey({ messages, locale = 'IN', catalogueVersion = 'v0' }) {
  const turns = (messages || [])
    .filter((m) => m && typeof m.content === 'string')
    .map((m) => `${m.role}:${normaliseQuestion(m.content)}`)
    .join('|');
  const digest = createHash('sha256').update(turns).digest('hex').slice(0, 40);
  return `rag:${catalogueVersion}:${String(locale).toUpperCase()}:${digest}`;
}

function rest(env) {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return { url: url.replace(/\/$/, ''), token };
}

export async function sharedGet(key, { env = process.env, timeoutMs = 800 } = {}) {
  const conn = rest(env);
  if (!conn) return null;
  try {
    const res = await fetch(`${conn.url}/get/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${conn.token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const json = await res.json();
    if (!json?.result) return null;
    const parsed = JSON.parse(json.result);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    // A cache miss and a cache outage look the same to the caller: answer the
    // question normally.
    return null;
  }
}

export async function sharedSet(key, body, { env = process.env, ttlSeconds = SHARED_TTL_SECONDS, timeoutMs = 800 } = {}) {
  const conn = rest(env);
  if (!conn) return false;
  try {
    const res = await fetch(`${conn.url}/set/${encodeURIComponent(key)}?EX=${ttlSeconds}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${conn.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok;
  } catch {
    return false;
  }
}
