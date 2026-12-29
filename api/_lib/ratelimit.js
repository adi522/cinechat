/**
 * Token-bucket rate limiting, shared across serverless invocations.
 *
 * A fixed window would let someone spend a full allowance at the end of one
 * minute and another at the start of the next: 120 requests in about three
 * seconds. A bucket holds at most `capacity` and refills at `refillPerSecond`,
 * so a burst is bounded no matter where the clock is.
 *
 * The bucket is kept in Upstash Redis when it is configured, because each
 * invocation is a fresh process and in-process memory cannot enforce anything
 * across them. The same algorithm runs in memory for local use and tests.
 */
export const BUCKET = { capacity: 60, refillPerSecond: 1 };

/**
 * The algorithm, in one place: given the stored state, the clock, and a cost,
 * say whether the request may proceed and what the state becomes.
 */
export function bucketTake(state, nowMs, { capacity = BUCKET.capacity, refillPerSecond = BUCKET.refillPerSecond, cost = 1 } = {}) {
  const storedTokens = typeof state?.tokens === 'number' && Number.isFinite(state.tokens) ? state.tokens : capacity;
  const storedAt = typeof state?.at === 'number' && Number.isFinite(state.at) ? state.at : nowMs;
  const elapsedSeconds = Math.max(0, nowMs - storedAt) / 1000;
  const available = Math.min(capacity, storedTokens + elapsedSeconds * refillPerSecond);
  if (available >= cost) {
    return { allowed: true, tokens: available - cost, at: nowMs, retryAfterMs: 0 };
  }
  const missing = cost - available;
  return {
    allowed: false,
    tokens: available,
    at: nowMs,
    retryAfterMs: Math.ceil((missing / refillPerSecond) * 1000),
  };
}

// Refill the whole bucket in this long, plus a minute of slack, then let the key
// expire: a bucket nobody has touched for that long is indistinguishable from a
// full one.
function ttlMs({ capacity, refillPerSecond }) {
  return Math.ceil((capacity / refillPerSecond) * 1000) + 60_000;
}

/** In-process limiter. Correct for one process, which is all a dev server is. */
export function createMemoryLimiter(options = BUCKET) {
  const store = new Map();
  return {
    kind: 'memory',
    async consume(key, { cost = 1, now = Date.now() } = {}) {
      const next = bucketTake(store.get(key), now, { ...options, cost });
      if (next.allowed) store.set(key, { tokens: next.tokens, at: next.at });
      else store.set(key, { tokens: next.tokens, at: next.at });
      if (store.size > 5000) {
        for (const [k, v] of store) if (now - v.at > ttlMs(options)) store.delete(k);
      }
      return { allowed: next.allowed, retryAfterMs: next.retryAfterMs, remaining: Math.floor(next.tokens) };
    },
    reset() {
      store.clear();
    },
  };
}

// One round trip, one atomic decision: read the bucket, refill it, spend, write.
export const BUCKET_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local capacity = tonumber(ARGV[2])
local refill = tonumber(ARGV[3])
local cost = tonumber(ARGV[4])
local ttl = tonumber(ARGV[5])
local stored = redis.call('HMGET', key, 'tokens', 'at')
local tokens = tonumber(stored[1])
local at = tonumber(stored[2])
if tokens == nil then tokens = capacity end
if at == nil then at = now end
local elapsed = math.max(0, now - at) / 1000
tokens = math.min(capacity, tokens + elapsed * refill)
local allowed = 0
local retry = 0
if tokens >= cost then
  tokens = tokens - cost
  allowed = 1
else
  retry = math.ceil(((cost - tokens) / refill) * 1000)
end
redis.call('HSET', key, 'tokens', tokens, 'at', now)
redis.call('PEXPIRE', key, ttl)
return { allowed, math.floor(tokens * 1000), retry }
`.trim();

function upstashClient({ url, token, timeoutMs = 2500 }) {
  const base = String(url).replace(/\/$/, '');
  return {
    async eval(script, keys, args) {
      const res = await fetch(base, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(['EVAL', script, String(keys.length), ...keys, ...args.map(String)]),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`Upstash ${res.status}`);
      const json = await res.json();
      if (json.error) throw new Error(String(json.error).slice(0, 120));
      return json.result;
    },
  };
}

/** Shared limiter backed by Upstash Redis over its REST API. */
export function createRedisLimiter({ url, token, options = BUCKET }) {
  const client = upstashClient({ url, token });
  return {
    kind: 'redis',
    async consume(key, { cost = 1, now = Date.now() } = {}) {
      const result = await client.eval(BUCKET_LUA, [key], [now, options.capacity, options.refillPerSecond, cost, ttlMs(options)]);
      const [allowed, milliTokens, retry] = Array.isArray(result) ? result : [0, 0, 0];
      return { allowed: Number(allowed) === 1, retryAfterMs: Number(retry) || 0, remaining: Math.floor(Number(milliTokens) / 1000) };
    },
  };
}

/**
 * The limiter this deployment should use. Redis when configured, memory
 * otherwise, and a memory limiter is a per-instance limit - honest in dev,
 * never claimed to be global.
 */
export function createLimiter(env = process.env) {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (url && token) return createRedisLimiter({ url, token });
  return createMemoryLimiter();
}
