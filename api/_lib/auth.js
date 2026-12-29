/**
 * Who is asking. The site is public; the assistant is not.
 *
 * Supabase Auth provides both sign-in methods (Google and email/password), so
 * this module only has to verify the access token it issues: locally with the
 * project's JWT secret when that is set, or against Supabase's own /user
 * endpoint when only the anon key is available.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const userCache = new Map();
const USER_TTL_MS = 60_000;

export function authConfig(env = process.env) {
  const url = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const anonKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '';
  const jwtSecret = env.SUPABASE_JWT_SECRET || '';
  return { url, anonKey, jwtSecret, configured: Boolean(url && (jwtSecret || anonKey)) };
}

function base64urlToBuffer(input) {
  const padded = String(input).replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(padded + '='.repeat((4 - (padded.length % 4)) % 4), 'base64');
}

/** Verify an HS256 JWT and return its payload, or null. */
export function verifyHs256(token, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  let head;
  let body;
  try {
    head = JSON.parse(base64urlToBuffer(header).toString('utf8'));
    body = JSON.parse(base64urlToBuffer(payload).toString('utf8'));
  } catch {
    return null;
  }
  if (head?.alg !== 'HS256') return null;
  const expected = createHmac('sha256', secret).update(`${header}.${payload}`).digest();
  const actual = base64urlToBuffer(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  if (typeof body.exp === 'number' && body.exp <= nowSeconds) return null;
  return body;
}

function shapeUser(payload) {
  const id = payload?.sub || payload?.id || null;
  if (!id) return null;
  return { id: String(id), email: payload.email || null, role: payload.role || null };
}

/** The signed-in user behind a bearer token, or null. Never throws. */
export async function userFromToken(token, { env = process.env, now = Date.now() } = {}) {
  const raw = String(token || '').replace(/^Bearer\s+/i, '').trim();
  if (!raw) return null;
  const config = authConfig(env);
  if (config.jwtSecret) {
    const payload = verifyHs256(raw, config.jwtSecret, Math.floor(now / 1000));
    return shapeUser(payload);
  }
  if (!config.url || !config.anonKey) return null;
  const cached = userCache.get(raw);
  if (cached && now - cached.at < USER_TTL_MS) return cached.user;
  try {
    const res = await fetch(`${config.url}/auth/v1/user`, {
      headers: { apikey: config.anonKey, Authorization: `Bearer ${raw}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const user = shapeUser(await res.json());
    userCache.set(raw, { at: now, user });
    if (userCache.size > 2000) userCache.clear();
    return user;
  } catch {
    return null;
  }
}

export function bearerFromHeaders(headers = {}) {
  const header = headers.authorization || headers.Authorization || '';
  return String(header).replace(/^Bearer\s+/i, '').trim();
}

/**
 * The client's address as the platform reports it. The first hop of
 * x-forwarded-for is the client; everything after it is infrastructure.
 */
export function clientIp(headers = {}, fallback = '') {
  const forwarded = headers['x-forwarded-for'] || headers['X-Forwarded-For'] || '';
  const first = String(forwarded).split(',')[0].trim();
  return first || headers['x-real-ip'] || headers['X-Real-Ip'] || fallback || 'unknown';
}

export function clearUserCache() {
  userCache.clear();
}
