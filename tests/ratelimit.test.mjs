import test from 'node:test';
import assert from 'node:assert/strict';
import { BUCKET, bucketTake, createMemoryLimiter, createRedisLimiter, BUCKET_LUA } from '../api/_lib/ratelimit.js';

test('a fresh bucket allows a burst of 60 and then refuses', async () => {
  const limiter = createMemoryLimiter();
  const now = 1_000_000;
  for (let i = 0; i < BUCKET.capacity; i++) {
    const r = await limiter.consume('k', { now });
    assert.equal(r.allowed, true, `request ${i + 1} should be allowed`);
  }
  const denied = await limiter.consume('k', { now });
  assert.equal(denied.allowed, false);
  assert.ok(denied.retryAfterMs > 0 && denied.retryAfterMs <= 1000, `retryAfterMs was ${denied.retryAfterMs}`);
});

test('the bucket refills one token per second, and no faster', async () => {
  const limiter = createMemoryLimiter();
  const now = 5_000_000;
  for (let i = 0; i < 60; i++) await limiter.consume('k', { now });
  assert.equal((await limiter.consume('k', { now })).allowed, false);
  assert.equal((await limiter.consume('k', { now: now + 900 })).allowed, false, '0.9s is not a whole token');
  assert.equal((await limiter.consume('k', { now: now + 1000 })).allowed, true, '1s is one token');
  assert.equal((await limiter.consume('k', { now: now + 1000 })).allowed, false);
});

/**
 * The case that rules out a fixed window: 60 at the end of one minute plus 60 at
 * the start of the next is 120 requests in about three seconds. A bucket allows
 * only what has actually refilled in between.
 */
test('the fixed-window boundary case is refused', async () => {
  const limiter = createMemoryLimiter();
  const start = 60_000;
  const firstBurst = 59_000; // second 59 of the first minute
  for (let i = 0; i < 60; i++) {
    const r = await limiter.consume('boundary', { now: firstBurst });
    assert.equal(r.allowed, true, 'the first 60 must be allowed');
  }
  // Second 2 of the next minute: three seconds later, so three tokens exist.
  const secondBurst = 62_000;
  let allowed = 0;
  for (let i = 0; i < 60; i++) {
    if ((await limiter.consume('boundary', { now: secondBurst })).allowed) allowed++;
  }
  assert.equal(allowed, 3, `only the three refilled tokens may be spent, got ${allowed}`);
  assert.ok(allowed < 60, 'a second full burst must not be allowed');
  assert.ok(firstBurst < start + 60_000 && secondBurst < start + 120_000);
});

test('the algorithm caps the bucket at capacity however long it idles', () => {
  const state = { tokens: 0, at: 0 };
  const after = bucketTake(state, 10 * 60 * 1000);
  assert.equal(after.tokens, BUCKET.capacity - 1, 'ten idle minutes do not bank more than a full bucket');
});

test('limits are per key, so one user cannot spend another user’s tokens', async () => {
  const limiter = createMemoryLimiter();
  const now = 2_000_000;
  for (let i = 0; i < 60; i++) await limiter.consume('user:a', { now });
  assert.equal((await limiter.consume('user:a', { now })).allowed, false);
  assert.equal((await limiter.consume('user:b', { now })).allowed, true);
});

test('the Redis limiter sends one atomic EVAL and reads its answer', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body), auth: init.headers.Authorization });
    return { ok: true, json: async () => ({ result: [1, 59_000, 0] }) };
  };
  try {
    const limiter = createRedisLimiter({ url: 'https://example.upstash.io', token: 'tok' });
    const result = await limiter.consume('rl:chat:user:abc', { now: 1234 });
    assert.deepEqual(result, { allowed: true, retryAfterMs: 0, remaining: 59 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].body[0], 'EVAL');
    assert.equal(calls[0].body[1], BUCKET_LUA);
    assert.equal(calls[0].body[2], '1');
    assert.equal(calls[0].body[3], 'rl:chat:user:abc');
    assert.equal(calls[0].auth, 'Bearer tok');
  } finally {
    globalThis.fetch = realFetch;
  }
});
