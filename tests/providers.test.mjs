import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGenerator,
  createGenerationChain,
  describeGeneration,
  rankNvidiaModels,
  resolveNvidiaModel,
  rankFreeModels,
  rankGeminiModels,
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

test('provider chain order: Groq, then NVIDIA, then OpenRouter, then offline', async () => {
  const all = createGenerationChain({ NVIDIA_API_KEY: 'nv', NVIDIA_MODEL: 'meta/llama-3.3-70b-instruct', GROQ_API_KEY: 'gq', OPENROUTER_API_KEY: 'or' });
  assert.deepEqual(all.map((g) => g.provider), ['groq', 'nvidia', 'openrouter']);
  assert.deepEqual(createGenerationChain({ GROQ_API_KEY: 'gq', OPENROUTER_API_KEY: 'or' }).map((g) => g.provider), ['groq', 'openrouter']);
  assert.equal(createGenerator({ GROQ_API_KEY: 'gq', OPENROUTER_API_KEY: 'or' }).provider, 'groq');
  assert.equal(createGenerator({}), null);
  assert.deepEqual(await describeGeneration({}), { mode: 'offline', provider: null, model: null });
});

test('NVIDIA uses the OpenAI-compatible shape at the NVIDIA base URL', async () => {
  resetModelCache();
  const { calls, restore } = stubFetch((call) => {
    if (call.url.endsWith('/models')) return json({ data: [{ id: 'meta/llama-3.3-70b-instruct' }] });
    return json({ choices: [{ message: { content: 'from nvidia' } }] });
  });
  try {
    const gen = createGenerator({ NVIDIA_API_KEY: 'nv', NVIDIA_MODEL: 'meta/llama-3.3-70b-instruct' });
    assert.equal(await gen.generate([{ role: 'user', content: 'hi' }]), 'from nvidia');
    const completion = calls.find((c) => c.url.endsWith('/chat/completions'));
    assert.equal(completion.url, 'https://integrate.api.nvidia.com/v1/chat/completions');
    assert.equal(completion.init.headers.Authorization, 'Bearer nv');
    assert.equal(gen.model, 'meta/llama-3.3-70b-instruct');
  } finally {
    restore();
  }
});

test('NVIDIA catalogue ranking prefers instruct families and drops non-chat endpoints', () => {
  const ranked = rankNvidiaModels(['nvidia/embed-qa-4', 'meta/llama-3.1-8b-instruct', 'meta/llama-3.3-70b-instruct', 'mistralai/mixtral-8x7b-instruct']);
  assert.equal(ranked[0], 'meta/llama-3.3-70b-instruct');
  assert.ok(!ranked.includes('nvidia/embed-qa-4'));
});

test('NVIDIA stays out of the chain unless NVIDIA_MODEL names a model it serves', async () => {
  assert.deepEqual(createGenerationChain({ NVIDIA_API_KEY: 'nv', GROQ_API_KEY: 'gq' }).map((g) => g.provider), ['groq']);
  assert.equal(createGenerator({ NVIDIA_API_KEY: 'nv' }), null);
  const withModel = createGenerationChain({ NVIDIA_API_KEY: 'nv', NVIDIA_MODEL: 'meta/llama-3.3-70b-instruct' });
  assert.deepEqual(withModel.map((g) => g.provider), ['nvidia']);
});

test('an NVIDIA model that 404s surfaces the error instead of guessing another id', async () => {
  resetModelCache();
  const tried = [];
  const { restore } = stubFetch((call) => {
    if (call.url.endsWith('/models')) return json({ data: [{ id: 'meta/llama-3.3-70b-instruct' }] });
    tried.push(call.body.model);
    return json({ error: 'gone' }, 404);
  });
  try {
    const gen = createGenerator({ NVIDIA_API_KEY: 'nv', NVIDIA_MODEL: 'meta/llama-3.3-70b-instruct' });
    await assert.rejects(() => gen.generate([{ role: 'user', content: 'hi' }]));
    assert.deepEqual(tried, ['meta/llama-3.3-70b-instruct'], 'the named model is tried once, no guessed ids after it');
  } finally {
    restore();
  }
});

test('health does not claim an NVIDIA model the key is not served', async () => {
  resetModelCache();
  const { restore } = stubFetch(() => json({ data: [{ id: 'meta/llama-3.3-70b-instruct' }] }));
  try {
    // Without NVIDIA_MODEL the provider is not in the chain at all, so health says
    // offline rather than advertising a model that 404s.
    assert.deepEqual(await describeGeneration({ NVIDIA_API_KEY: 'nv' }), { mode: 'offline', provider: null, model: null });
    const withModel = await describeGeneration({ NVIDIA_API_KEY: 'nv', NVIDIA_MODEL: 'meta/llama-3.3-70b-instruct' });
    assert.equal(withModel.provider, 'nvidia');
    assert.equal(withModel.model, 'meta/llama-3.3-70b-instruct');
  } finally {
    restore();
  }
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

test('a provider that times out is retried on the next candidate', async () => {
  resetModelCache();
  const tried = [];
  const { restore } = stubFetch((call) => {
    if (call.url.endsWith('/models')) return json({ data: [{ id: 'z-ai/glm-5.3-flash:free' }, { id: 'google/gemma-3-12b-it:free' }] });
    tried.push(call.body.model);
    if (tried.length === 1) {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    }
    return json({ choices: [{ message: { content: 'second model answered' } }] });
  });
  try {
    const text = await createGenerator({ OPENROUTER_API_KEY: 'or' }).generate([{ role: 'user', content: 'hi' }]);
    assert.equal(text, 'second model answered');
    assert.equal(tried.length, 2, 'the timed-out model is not retried, the next candidate answers');
    assert.notEqual(tried[0], tried[1]);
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

test('the chain runs groq, then gemini, then openrouter', () => {
  const chain = createGenerationChain({ GROQ_API_KEY: 'g', GEMINI_API_KEY: 'm', OPENROUTER_API_KEY: 'o' });
  assert.deepEqual(chain.map((c) => c.provider), ['groq', 'gemini', 'openrouter']);
});

test('gemini model ranking prefers a fast flash model and drops non-chat endpoints', () => {
  const ranked = rankGeminiModels([
    'text-embedding-004',
    'gemini-2.5-flash-lite',
    'gemini-3.5-flash-lite',
    'gemini-3-flash-preview',
    'gemini-2.5-pro',
    'imagen-4',
    'gemini-2.5-flash',
  ]);
  assert.equal(ranked[0], 'gemini-3.5-flash-lite');
  assert.equal(ranked.includes('gemini-3-flash-preview'), false, 'previews are not used for a demo');
  assert.equal(ranked.includes('text-embedding-004'), false);
  assert.equal(ranked.includes('imagen-4'), false);
  assert.equal(ranked.includes('gemini-2.5-flash'), true);
});
