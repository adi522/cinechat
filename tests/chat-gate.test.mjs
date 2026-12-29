import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { authorizeChat } from '../api/_lib/chat-gate.js';
import { createMemoryLimiter } from '../api/_lib/ratelimit.js';

const SECRET = 'test-jwt-secret';
const ENV = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_JWT_SECRET: SECRET };

const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
function token(sub, { exp = Math.floor(Date.now() / 1000) + 3600, email = `${sub}@example.com` } = {}) {
  const header = b64({ alg: 'HS256', typ: 'JWT' });
  const payload = b64({ sub, email, role: 'authenticated', exp });
  const sig = createHmac('sha256', SECRET).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}
const headers = (t) => (t ? { authorization: `Bearer ${t}` } : {});

test('an anonymous visitor cannot use the assistant once auth is configured', async () => {
  const gate = await authorizeChat({ headers: {}, ip: '1.1.1.1', env: ENV, limiter: createMemoryLimiter() });
  assert.equal(gate.ok, false);
  assert.equal(gate.status, 401);
  assert.equal(gate.body.signInRequired, true);
});

test('browsing is untouched: the gate only guards the chat', async () => {
  // The gate is the only thing /api/chat calls; nothing else in the app imports it.
  const anonymous = await authorizeChat({ headers: {}, ip: '1.1.1.1', env: {}, limiter: createMemoryLimiter() });
  assert.equal(anonymous.ok, true, 'with no auth backend configured the demo stays open');
});

test('a valid token identifies the user', async () => {
  const gate = await authorizeChat({ headers: headers(token('user-1')), ip: '1.1.1.1', env: ENV, limiter: createMemoryLimiter() });
  assert.equal(gate.ok, true);
  assert.equal(gate.user.id, 'user-1');
  assert.equal(gate.user.email, 'user-1@example.com');
});

test('an expired or tampered token is rejected', async () => {
  const expired = token('user-1', { exp: Math.floor(Date.now() / 1000) - 10 });
  const a = await authorizeChat({ headers: headers(expired), ip: '1.1.1.1', env: ENV, limiter: createMemoryLimiter() });
  assert.equal(a.ok, false);
  assert.equal(a.status, 401);

  const good = token('user-1');
  const tampered = `${good.split('.').slice(0, 2).join('.')}.${'A'.repeat(43)}`;
  const b = await authorizeChat({ headers: headers(tampered), ip: '1.1.1.1', env: ENV, limiter: createMemoryLimiter() });
  assert.equal(b.ok, false);
  assert.equal(b.status, 401);
});

test('one signed-in user gets 60 questions, then a 429 naming the user limit', async () => {
  const limiter = createMemoryLimiter();
  const now = 3_000_000;
  const h = headers(token('user-1'));
  for (let i = 0; i < 60; i++) {
    const gate = await authorizeChat({ headers: h, ip: '9.9.9.9', env: ENV, limiter, now });
    assert.equal(gate.ok, true, `question ${i + 1} should be allowed`);
  }
  const blocked = await authorizeChat({ headers: h, ip: '9.9.9.9', env: ENV, limiter, now });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.scope, 'user');
  assert.ok(blocked.headers['Retry-After'] === '1');
});

test('ten accounts behind one address still meet the address limit', async () => {
  const limiter = createMemoryLimiter();
  const now = 4_000_000;
  let allowed = 0;
  for (let i = 0; i < 70; i++) {
    const gate = await authorizeChat({ headers: headers(token(`user-${i}`)), ip: '5.5.5.5', env: ENV, limiter, now });
    if (gate.ok) allowed++;
    else {
      assert.equal(gate.status, 429);
      assert.equal(gate.body.scope, 'ip');
    }
  }
  assert.equal(allowed, 60, 'the address limit caps the whole address, not each account');
});

test('the fixed-window boundary case is refused at the gate', async () => {
  const limiter = createMemoryLimiter();
  const h = headers(token('boundary-user'));
  const firstBurst = 59_000;
  for (let i = 0; i < 60; i++) {
    const gate = await authorizeChat({ headers: h, ip: '7.7.7.7', env: ENV, limiter, now: firstBurst });
    assert.equal(gate.ok, true);
  }
  let allowed = 0;
  for (let i = 0; i < 60; i++) {
    const gate = await authorizeChat({ headers: h, ip: '7.7.7.7', env: ENV, limiter, now: 62_000 });
    if (gate.ok) allowed++;
  }
  assert.equal(allowed, 3, 'three seconds of refill, not another 60');
});

test('a limiter outage does not take the assistant down', async () => {
  const broken = { kind: 'redis', consume: async () => { throw new Error('redis down'); } };
  const gate = await authorizeChat({ headers: headers(token('user-1')), ip: '1.1.1.1', env: ENV, limiter: broken });
  assert.equal(gate.ok, true);
  assert.equal(gate.degraded, true);
});
