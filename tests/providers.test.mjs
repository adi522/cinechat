import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGenerator,
  describeGeneration,
  rankFreeModels,
  resetModelCache,
  GROQ_DEFAULT_MODEL,
  OPENROUTER_FALLBACK_MODEL,
} from '../api/_lib/providers.js';

// Two ids that match the family patterns, for fall-through tests.
const FIRST = 'google/gemma-4-31b-it:free';
const SECOND = 'qwen/qwen-2.5-72b-instruct:free';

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

test('provider precedence: OpenRouter, then Groq, then offline', async () => {
  assert.equal(createGenerator({ OPENROUTER_API_KEY: 'or', GROQ_API_KEY: 'gq' }).provider, 'openrouter');
  assert.equal(createGenerator({ GROQ_API_KEY: 'gq' }).provider, 'groq');
  assert.equal(createGenerator({}), null);
  assert.deepEqual(await describeGeneration({}), { mode: 'offline', provider: null, model: null });
});

test('health reports the model actually resolved, not a guess', async () => {
  resetModelCache();
  const { restore } = stubFetch(() => json({ data: [{ id: 'someone/big-70b-instruct:free' }] }));
  try {
    const gen = await describeGeneration({ OPENROUTER_API_KEY: 'or' });
    assert.equal(gen.mode, 'live');
    assert.equal(gen.provider, 'openrouter');
    assert.equal(gen.model, 'someone/big-70b-instruct:free');
  } finally {
    restore();
  }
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

test('free models are ranked by family pattern, then size, and non-chat models are dropped', () => {
  const ids = ['a/tiny-3b:free', SECOND, FIRST, 'b/embed-8b:free', 'c/chat-70b:free', '~x/preview:free'];
  const ranked = rankFreeModels(ids);
  assert.equal(ranked[0], FIRST);
  assert.equal(ranked[1], SECOND);
  assert.equal(ranked[2], 'c/chat-70b:free', 'a big model outranks a small unknown one');
  assert.ok(!ranked.includes('b/embed-8b:free'), 'embedding models are never chosen for chat');
  assert.ok(!ranked.includes('~x/preview:free'), 'preview aliases are not pinned');
});

test('a retired free model falls through to the next one and reports which answered', async () => {
  resetModelCache();
  const seen = [];
  const { restore } = stubFetch((call) => {
    if (call.url.endsWith('/models')) {
      return json({ data: [{ id: FIRST }, { id: SECOND }] });
    }
    seen.push(call.body.model);
    if (call.body.model === FIRST) return json({ error: 'no such model' }, 404);
    return json({ choices: [{ message: { content: 'second model answered' } }] });
  });
  try {
    const gen = createGenerator({ OPENROUTER_API_KEY: 'or' });
    const text = await gen.generate([{ role: 'user', content: 'hi' }]);
    assert.equal(text, 'second model answered');
    assert.deepEqual(seen, [FIRST, SECOND]);
    assert.equal(gen.model, SECOND);
  } finally {
    restore();
  }
});

test('rate limiting also falls through to the next free model', async () => {
  resetModelCache();
  const { restore } = stubFetch((call) => {
    if (call.url.endsWith('/models')) return json({ data: [{ id: FIRST }, { id: SECOND }] });
    if (call.body.model === FIRST) return json({ error: 'rate limited' }, 429);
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
    if (call.url.endsWith('/models')) return json({ data: [{ id: FIRST }] });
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
    if (call.url.endsWith('/models')) return json({ data: [{ id: FIRST }, { id: SECOND }] });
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
