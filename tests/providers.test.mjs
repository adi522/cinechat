import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGenerator,
  describeGeneration,
  rankFreeModels,
  resetModelCache,
  GROQ_DEFAULT_MODEL,
  OPENROUTER_FALLBACK_MODEL,
  OPENROUTER_PREFERRED,
} from '../api/_lib/providers.js';

function stubFetch(handler) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const call = { url: String(url), init, body: init.body ? JSON.parse(init.body) : null };
    calls.push(call);
    return handler(call);
  };
  return { calls, restore: () => (globalThis.fetch = original) };
}

const json = (obj, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => obj,
  text: async () => JSON.stringify(obj),
});

test('provider precedence: OpenRouter, then Groq, then offline', () => {
  assert.equal(createGenerator({ OPENROUTER_API_KEY: 'or', GROQ_API_KEY: 'gq' }).provider, 'openrouter');
  assert.equal(createGenerator({ GROQ_API_KEY: 'gq' }).provider, 'groq');
  assert.equal(createGenerator({}), null);
  assert.deepEqual(describeGeneration({}), { mode: 'offline', provider: null, model: null });
});

test('the model can be overridden per provider', () => {
  assert.equal(createGenerator({ OPENROUTER_API_KEY: 'or', OPENROUTER_MODEL: 'x/y:free' }).model, 'x/y:free');
  assert.equal(createGenerator({ GROQ_API_KEY: 'gq', GROQ_MODEL: 'm-1' }).model, 'm-1');
  assert.equal(createGenerator({ GROQ_API_KEY: 'gq' }).model, GROQ_DEFAULT_MODEL);
});

test('Groq uses the OpenAI-compatible shape at the Groq base URL', async () => {
  const { calls, restore } = stubFetch(() => json({ choices: [{ message: { content: 'ok' } }] }));
  try {
    const gen = createGenerator({ GROQ_API_KEY: 'gq' });
    const text = await gen.generate([{ role: 'user', content: 'hi' }]);
    assert.equal(text, 'ok');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer gq');
    assert.equal(calls[0].body.model, GROQ_DEFAULT_MODEL);
    assert.ok(calls[0].body.max_tokens >= 600);
  } finally {
    restore();
  }
});

test('OpenRouter uses the same shape at the OpenRouter base URL with attribution headers', async () => {
  resetModelCache();
  const { calls, restore } = stubFetch((call) => {
    if (call.url.endsWith('/models')) return json({ data: [{ id: 'meta-llama/llama-3.3-70b-instruct:free' }] });
    return json({ choices: [{ message: { content: 'from openrouter' } }] });
  });
  try {
    const gen = createGenerator({ OPENROUTER_API_KEY: 'or' });
    const text = await gen.generate([{ role: 'user', content: 'hi' }]);
    assert.equal(text, 'from openrouter');
    const completion = calls.find((c) => c.url.endsWith('/chat/completions'));
    assert.equal(completion.url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(completion.init.headers.Authorization, 'Bearer or');
    assert.equal(completion.init.headers['X-Title'], 'CineChat');
    assert.ok(completion.init.headers['HTTP-Referer']);
    assert.equal(gen.model, 'meta-llama/llama-3.3-70b-instruct:free');
  } finally {
    restore();
  }
});

test('free models are ranked by preference, then the rest', () => {
  const ids = ['a/other:free', OPENROUTER_PREFERRED[2], OPENROUTER_PREFERRED[0], 'b/embed:free'];
  const ranked = rankFreeModels(ids);
  assert.equal(ranked[0], OPENROUTER_PREFERRED[0]);
  assert.equal(ranked[1], OPENROUTER_PREFERRED[2]);
  assert.ok(ranked.includes('a/other:free'));
});

test('a retired free model falls through to the next one and reports which answered', async () => {
  resetModelCache();
  const seen = [];
  const { restore } = stubFetch((call) => {
    if (call.url.endsWith('/models')) {
      return json({ data: [{ id: OPENROUTER_PREFERRED[0] }, { id: OPENROUTER_PREFERRED[1] }] });
    }
    seen.push(call.body.model);
    if (call.body.model === OPENROUTER_PREFERRED[0]) return json({ error: 'no such model' }, 404);
    return json({ choices: [{ message: { content: 'second model answered' } }] });
  });
  try {
    const gen = createGenerator({ OPENROUTER_API_KEY: 'or' });
    const text = await gen.generate([{ role: 'user', content: 'hi' }]);
    assert.equal(text, 'second model answered');
    assert.deepEqual(seen, [OPENROUTER_PREFERRED[0], OPENROUTER_PREFERRED[1]]);
    assert.equal(gen.model, OPENROUTER_PREFERRED[1]);
  } finally {
    restore();
  }
});

test('rate limiting also falls through to the next free model', async () => {
  resetModelCache();
  const { restore } = stubFetch((call) => {
    if (call.url.endsWith('/models')) return json({ data: [{ id: OPENROUTER_PREFERRED[0] }, { id: OPENROUTER_PREFERRED[1] }] });
    if (call.body.model === OPENROUTER_PREFERRED[0]) return json({ error: 'rate limited' }, 429);
    return json({ choices: [{ message: { content: 'ok after 429' } }] });
  });
  try {
    const text = await createGenerator({ OPENROUTER_API_KEY: 'or' }).generate([{ role: 'user', content: 'hi' }]);
    assert.equal(text, 'ok after 429');
  } finally {
    restore();
  }
});

test('when every candidate fails the error surfaces so chat falls back to offline', async () => {
  resetModelCache();
  const { restore } = stubFetch((call) => {
    if (call.url.endsWith('/models')) return json({ data: [{ id: OPENROUTER_PREFERRED[0] }] });
    return json({ error: 'rate limited' }, 429);
  });
  try {
    await assert.rejects(() => createGenerator({ OPENROUTER_API_KEY: 'or' }).generate([{ role: 'user', content: 'hi' }]), /429/);
  } finally {
    restore();
  }
});

test('an auth failure is not retried across models', async () => {
  resetModelCache();
  let attempts = 0;
  const { restore } = stubFetch((call) => {
    if (call.url.endsWith('/models')) return json({ data: [{ id: OPENROUTER_PREFERRED[0] }, { id: OPENROUTER_PREFERRED[1] }] });
    attempts += 1;
    return json({ error: 'invalid api key' }, 401);
  });
  try {
    await assert.rejects(() => createGenerator({ OPENROUTER_API_KEY: 'or' }).generate([{ role: 'user', content: 'hi' }]), /401/);
    assert.equal(attempts, 1);
  } finally {
    restore();
  }
});

test('if the model list cannot be fetched it still tries the fallback model', async () => {
  resetModelCache();
  const { restore } = stubFetch((call) => {
    if (call.url.endsWith('/models')) return json({ error: 'down' }, 500);
    return json({ choices: [{ message: { content: 'fallback worked' } }] });
  });
  try {
    const gen = createGenerator({ OPENROUTER_API_KEY: 'or' });
    assert.equal(await gen.generate([{ role: 'user', content: 'hi' }]), 'fallback worked');
    assert.equal(gen.model, OPENROUTER_FALLBACK_MODEL);
  } finally {
    restore();
  }
});

test('an empty completion is an error, not an empty answer', async () => {
  resetModelCache();
  const { restore } = stubFetch(() => json({ choices: [{ message: { content: '   ' }, finish_reason: 'length' }] }));
  try {
    await assert.rejects(
      () => createGenerator({ GROQ_API_KEY: 'gq' }).generate([{ role: 'user', content: 'hi' }]),
      /empty completion/
    );
  } finally {
    restore();
  }
});
