/**
 * Who may talk to the assistant, and how often.
 *
 * Two limits apply to every question and both must allow it: one per signed-in
 * user, one per client address. Ten accounts behind one address still meet the
 * address limit, and one account on ten addresses still meets its own.
 */
import { authConfig, bearerFromHeaders, userFromToken } from './auth.js';
import { createLimiter } from './ratelimit.js';

export const SIGN_IN_REQUIRED = {
  error: 'Sign in to ask CineChat a question.',
  signInRequired: true,
};

export function tooMany(retryAfterMs, scope) {
  const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  return {
    error: `That is a lot of questions at once. Try again in ${seconds} second${seconds === 1 ? '' : 's'}.`,
    rateLimited: true,
    scope,
    retryAfter: seconds,
  };
}

/**
 * Decide one chat request. Returns `{ ok: true, user }` or
 * `{ ok: false, status, body, headers }` for the caller to send as-is.
 */
export async function authorizeChat({
  headers = {},
  ip = 'unknown',
  env = process.env,
  limiter = null,
  now = Date.now(),
  user = undefined,
} = {}) {
  const config = authConfig(env);
  // With no auth backend configured there is nothing to sign in to, so the
  // assistant stays open and the UI says so. Once Supabase is configured, the
  // requirement is on and cannot be switched off by a header.
  const authRequired = config.configured || String(env.AUTH_REQUIRED || '').toLowerCase() === 'true';

  const resolvedUser = user !== undefined ? user : await userFromToken(bearerFromHeaders(headers), { env, now });
  if (authRequired && !resolvedUser) {
    return { ok: false, status: 401, body: SIGN_IN_REQUIRED, headers: {} };
  }

  const bucket = limiter || createLimiter(env);
  const checks = [];
  if (resolvedUser) checks.push({ scope: 'user', key: `rl:chat:user:${resolvedUser.id}` });
  checks.push({ scope: 'ip', key: `rl:chat:ip:${ip}` });

  for (const check of checks) {
    let result;
    try {
      result = await bucket.consume(check.key, { cost: 1, now });
    } catch {
      // The shared limiter is down. Refusing every question would take the
      // assistant offline for a Redis hiccup, so the request proceeds and the
      // response says the limit could not be enforced.
      return { ok: true, user: resolvedUser, degraded: true };
    }
    if (!result.allowed) {
      return {
        ok: false,
        status: 429,
        body: tooMany(result.retryAfterMs, check.scope),
        headers: { 'Retry-After': String(Math.max(1, Math.ceil(result.retryAfterMs / 1000))) },
      };
    }
  }
  return { ok: true, user: resolvedUser };
}
