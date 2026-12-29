/**
 * Generation providers, behind one interface.
 *
 *   createGenerator() -> { provider, model, generate(messages) } | null
 *
 * Provider choice is purely environmental: OPENROUTER_API_KEY first, then
 * GROQ_API_KEY, otherwise null and the caller uses the offline extractive
 * answerer. Both providers are OpenAI-compatible, so the client shape is
 * shared; only the base URL, the default model and a couple of headers differ.
 *
 * Guardrails and citation handling live in chat-core, above this layer, so
 * they behave identically whichever provider answers.
 */

const OPENROUTER_BASE = 'https://openrouter.ai/api/v1';
const GROQ_BASE = 'https://api.groq.com/openai/v1';
const NVIDIA_BASE = 'https://integrate.api.nvidia.com/v1';
// Gemini speaks the OpenAI shape at this path, so it reuses the same client.
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/openai';

// Gemini's free tier is per project and the model list moves, so the model is
// resolved from the account's own /models at runtime and ranked by family.
export const GEMINI_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_PREFERRED_PATTERNS = [
  /^gemini-3\.5-flash$/i,
  /^gemini-3\.5-flash-lite$/i,
  /^gemini-flash-latest$/i,
  /^gemini-flash-lite-latest$/i,
  /^gemini-3\.\d+-flash$/i,
  /^gemini-2\.5-flash$/i,
  /^gemini-2\.5-flash-lite$/i,
];
// Previews, media models and the retired 2.5 generation are not what a chat
// demo should spend its free-tier quota on.
const GEMINI_NOT_CHAT = /(embedding|imagen|veo|tts|audio|live|learnlm|thinking|image|transcribe|lyria|antigravity|preview|native-audio|2\.0-flash)/i;

// Groq: this key does not have llama-3.3-70b-versatile. gpt-oss-20b is the
// default because the 120b model reasons for several seconds before its first
// token, which makes a streamed answer arrive in one late burst.
// strongest model available on it.
export const GROQ_DEFAULT_MODEL = 'openai/gpt-oss-20b';

// NVIDIA's catalogue changes, so the model is resolved from /v1/models at
// runtime and ranked by family; this constant is only the last resort.
export const NVIDIA_FALLBACK_MODEL = 'google/gemma-3-12b-it';
// Ordered for a chat demo: general instruct models that answer quickly first,
// giant models later, and none of the embeddings, guards, code or PII tools.
export const NVIDIA_PREFERRED_PATTERNS = [
  /glm-5.*flash/i,
  /minimax.*flash/i,
  /gemma-3-12b/i,
  /qwen4.*(35b|32b)/i,
  /glm-5/i,
  /kimi.*pro/i,
  /minimax.*flash/i,
  /nemotron-3\.5-lightning/i,
  /nemotron.*ultra/i,
  /llama-3\.3.*70b/i,
  /deepseek/i,
  /mistral.*(large|medium|small)/i,
];
const NVIDIA_NOT_CHAT = /(embed|guard|starcoder|gliner|detector|calibration|nvclip|translate|decider|retriever|cosmos|laguna|reason2|decision-|bolt-|inkling)/i;

// OpenRouter's free list churns constantly, so the default is resolved at
// runtime from /models and ranked by family pattern rather than exact ids: an
// exact-id list is stale within weeks, a family pattern survives.
export const OPENROUTER_PREFERRED_PATTERNS = [
  /gemma-[34].*(31b|27b|26b|12b).*(it|instruct)/i,
  /llama-3\.[123].*(70b|8b).*instruct/i,
  /glm-[45]/i,
  /deepseek.*chat/i,
  /qwen.*(72b|32b|27b|14b).*instruct/i,
  /nemotron.*ultra/i,
  /mistral.*(small|medium|large).*instruct/i,
];
export const OPENROUTER_FALLBACK_MODEL = 'google/gemma-4-31b-it:free';

// Anything left over is ranked by whether it looks like a general instruct
// model of a useful size; obvious non-chat models are out.
const NOT_FOR_CHAT = /(embed|guard|rerank|whisper|tts|moderation|image|dall|flux|stable-diffusion|toolcall)/i;
const BIG_MODEL = /(550b|405b|120b|72b|70b|34b|32b|31b|27b|26b|22b|14b|13b|12b)/i;

const MODEL_CACHE_MS = 10 * 60 * 1000;

/**
 * A provider that just told us it is rate limited will tell us again for the next
 * minute. Remembering that turns a throttled question from a seventeen-second
 * crawl through three dead providers into an immediate, honest fallback.
 */
const COOLDOWN_MS = 60 * 1000;
const cooling = new Map();

export function markProviderCooldown(provider, ms = COOLDOWN_MS) {
  if (provider) cooling.set(provider, Date.now() + ms);
}

export function providerCooling(provider) {
  const until = cooling.get(provider);
  return Boolean(until && until > Date.now());
}

export function resetProviderCooldown() {
  cooling.clear();
}

function assertNotCooling(provider) {
  if (!providerCooling(provider)) return;
  const err = new Error(`${provider} is cooling down after a rate limit`);
  err.status = 429;
  err.cooling = true;
  throw err;
}
let modelCache = { at: 0, ids: [] };
let nvidiaCache = { at: 0, ids: [] };
let geminiCache = { at: 0, ids: [] };

/** Test seam: forget the cached model lists. */
export function resetModelCache() {
  modelCache = { at: 0, ids: [] };
  nvidiaCache = { at: 0, ids: [] };
  geminiCache = { at: 0, ids: [] };
}

async function nvidiaModels({ apiKey, timeoutMs = 2500 } = {}) {
  if (nvidiaCache.ids.length && Date.now() - nvidiaCache.at < MODEL_CACHE_MS) return nvidiaCache.ids;
  const res = await fetch(`${NVIDIA_BASE}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`NVIDIA /models -> ${res.status}`);
  const json = await res.json();
  const ids = (json?.data || []).map((m) => m?.id).filter((id) => typeof id === 'string');
  nvidiaCache = { at: Date.now(), ids };
  return ids;
}

/** NVIDIA catalogue ranked by family, then size; non-chat endpoints dropped. */
export function rankNvidiaModels(ids) {
  const usable = ids.filter((m) => !NVIDIA_NOT_CHAT.test(m));
  const ranked = [];
  for (const pattern of NVIDIA_PREFERRED_PATTERNS) {
    for (const id of usable) if (!ranked.includes(id) && pattern.test(id)) ranked.push(id);
  }
  const big = usable.filter((m) => !ranked.includes(m) && BIG_MODEL.test(m));
  const rest = usable.filter((m) => !ranked.includes(m) && !big.includes(m));
  return [...ranked, ...big, ...rest];
}

export async function resolveNvidiaModel(env = process.env) {
  if (env.NVIDIA_MODEL) return env.NVIDIA_MODEL;
  if (!env.NVIDIA_API_KEY) return null;
  try {
    const ranked = rankNvidiaModels(await nvidiaModels({ apiKey: env.NVIDIA_API_KEY }));
    return ranked[0] || NVIDIA_FALLBACK_MODEL;
  } catch {
    return NVIDIA_FALLBACK_MODEL;
  }
}

async function openrouterFreeModels({ apiKey, timeoutMs = 2500 } = {}) {
  if (modelCache.ids.length && Date.now() - modelCache.at < MODEL_CACHE_MS) return modelCache.ids;
  const res = await fetch(`${OPENROUTER_BASE}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`OpenRouter /models -> ${res.status}`);
  const json = await res.json();
  const ids = (json?.data || [])
    .filter((m) => typeof m?.id === 'string' && m.id.endsWith(':free'))
    .map((m) => m.id);
  modelCache = { at: Date.now(), ids };
  return ids;
}

/** Free models in preference order, then any other free model. */
export function rankFreeModels(ids) {
  const usable = ids.filter((m) => !NOT_FOR_CHAT.test(m) && !m.startsWith('~'));
  const ranked = [];
  for (const pattern of OPENROUTER_PREFERRED_PATTERNS) {
    for (const id of usable) {
      if (!ranked.includes(id) && pattern.test(id)) ranked.push(id);
    }
  }
  const big = usable.filter((m) => !ranked.includes(m) && BIG_MODEL.test(m));
  const rest = usable.filter((m) => !ranked.includes(m) && !big.includes(m));
  return [...ranked, ...big, ...rest];
}

/**
 * The model that would actually be used right now. Resolving it costs one
 * cached /models call, which is why health reports this rather than a guess.
 */
async function geminiModels({ apiKey, timeoutMs = 2500 } = {}) {
  if (geminiCache.ids.length && Date.now() - geminiCache.at < MODEL_CACHE_MS) return geminiCache.ids;
  const res = await fetch(`${GEMINI_BASE}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Gemini /models -> ${res.status}`);
  const json = await res.json();
  const ids = (json?.data || [])
    .map((m) => (typeof m?.id === 'string' ? m.id.replace(/^models\//, '') : null))
    .filter(Boolean);
  geminiCache = { at: Date.now(), ids };
  return ids;
}

/** Gemini chat models in preference order: fast flash first, everything else after. */
export function rankGeminiModels(ids) {
  const usable = ids.filter((m) => !GEMINI_NOT_CHAT.test(m));
  const ranked = [];
  for (const pattern of GEMINI_PREFERRED_PATTERNS) {
    for (const id of usable) if (!ranked.includes(id) && pattern.test(id)) ranked.push(id);
  }
  const rest = usable.filter((m) => !ranked.includes(m));
  return [...ranked, ...rest];
}

export async function resolveGeminiModel(env = process.env) {
  if (env.GEMINI_MODEL) return env.GEMINI_MODEL;
  if (!env.GEMINI_API_KEY) return null;
  try {
    const ranked = rankGeminiModels(await geminiModels({ apiKey: env.GEMINI_API_KEY }));
    return ranked[0] || GEMINI_FALLBACK_MODEL;
  } catch {
    return GEMINI_FALLBACK_MODEL;
  }
}

export async function resolveOpenRouterModel(env = process.env) {
  if (env.OPENROUTER_MODEL) return env.OPENROUTER_MODEL;
  if (!env.OPENROUTER_API_KEY) return null;
  try {
    const ranked = rankFreeModels(await openrouterFreeModels({ apiKey: env.OPENROUTER_API_KEY }));
    return ranked[0] || OPENROUTER_FALLBACK_MODEL;
  } catch {
    return OPENROUTER_FALLBACK_MODEL;
  }
}

async function postChatCompletion({ baseUrl, apiKey, model, messages, headers = {}, timeoutMs = 12000, reasoning = false }) {
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, ...headers },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.2,
      // Reasoning models spend part of the budget on hidden tokens, so leave
      // room for both the thinking and the answer.
      max_tokens: 700,
      top_p: 0.9,
      ...(reasoning ? { reasoning_effort: 'low' } : {}),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`${model} -> HTTP ${res.status} ${body.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  const json = await res.json();
  const content = json?.choices?.[0]?.message?.content ?? '';
  if (!content.trim()) {
    throw new Error(`${model} returned an empty completion (finish: ${json?.choices?.[0]?.finish_reason || 'unknown'})`);
  }
  return content;
}

/**
 * Same request as postChatCompletion, but asks the provider to stream and yields
 * text deltas as they arrive. Anything that is not a text delta (role frames,
 * finish frames, keep-alives) is skipped.
 */
export async function* streamChatCompletion({ baseUrl, apiKey, model, messages, headers = {}, timeoutMs = 30000, reasoning = false }) {
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, ...headers },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.2,
      max_tokens: 700,
      top_p: 0.9,
      stream: true,
      ...(reasoning ? { reasoning_effort: 'low' } : {}),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`${model} -> HTTP ${res.status} ${body.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  if (!res.body) throw new Error(`${model} returned no stream body`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try {
        const delta = JSON.parse(data)?.choices?.[0]?.delta?.content;
        if (delta) yield delta;
      } catch {
        // A partial or provider-specific frame: ignore it and keep reading.
      }
    }
  }
}

function isRetryable(err) {
  // 404 = the model was retired; 429 = rate limited; 402 = out of credit;
  // 503 = overloaded; a timeout means this model is too slow to serve here, so
  // try the next candidate instead of failing the whole provider.
  const timedOut = err && (err.name === 'TimeoutError' || err.name === 'AbortError' || /aborted|timeout/i.test(err.message || ''));
  return Boolean(timedOut || (err && (err.status === 404 || err.status === 429 || err.status === 402 || err.status === 503)));
}

function createOpenRouter({ apiKey, model }) {
  let chosen = model || null;
  let lastError = null;

  return {
    provider: 'openrouter',
    get model() {
      return chosen || OPENROUTER_FALLBACK_MODEL;
    },
    async generate(messages) {
      assertNotCooling('openrouter');
      let candidates;
      if (chosen) {
        candidates = [chosen];
      } else {
        try {
          candidates = rankFreeModels(await openrouterFreeModels({ apiKey })).slice(0, 3);
        } catch (err) {
          lastError = err;
          candidates = [];
        }
        if (!candidates.length) candidates = [OPENROUTER_FALLBACK_MODEL];
      }

      for (const candidate of candidates) {
        try {
          const text = await postChatCompletion({
            // Bounded: a provider that will not answer must hand over quickly, not
            // hold the reader for the length of its own timeout.
            timeoutMs: 4000,
            baseUrl: OPENROUTER_BASE,
            apiKey,
            model: candidate,
            messages,
            headers: {
              // OpenRouter uses these for attribution; they are optional.
              'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'https://github.com/adi522/cinechat',
              'X-Title': 'CineChat',
            },
            reasoning: candidate.includes('gpt-oss'),
          });
          chosen = candidate;
          return text;
        } catch (err) {
          lastError = err;
          if (!isRetryable(err)) throw err;
          // Try the next free model, and report which one actually answered.
        }
      }
      throw lastError || new Error('OpenRouter returned no usable model');
    },
    async *stream(messages) {
      assertNotCooling('openrouter');
      const candidates = chosen
        ? [chosen]
        : rankFreeModels(await openrouterFreeModels({ apiKey }).catch(() => [])).slice(0, 3);
      const list = candidates.length ? candidates : [OPENROUTER_FALLBACK_MODEL];
      let emitted = false;
      for (const candidate of list) {
        try {
          for await (const delta of streamChatCompletion({
            timeoutMs: 25000,
            baseUrl: OPENROUTER_BASE,
            apiKey,
            model: candidate,
            messages,
            headers: {
              'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'https://github.com/adi522/cinechat',
              'X-Title': 'CineChat',
            },
            reasoning: candidate.includes('gpt-oss'),
          })) {
            emitted = true;
            yield delta;
          }
          chosen = candidate;
          return;
        } catch (err) {
          lastError = err;
          if (emitted || !isRetryable(err)) throw err;
        }
      }
      throw lastError || new Error('OpenRouter returned no usable model');
    },
  };
}

function createNvidia({ apiKey, model }) {
  let chosen = model || null;
  let lastError = null;

  return {
    provider: 'nvidia',
    get model() {
      return chosen || NVIDIA_FALLBACK_MODEL;
    },
    async generate(messages) {
      assertNotCooling('nvidia');
      let candidates;
      if (chosen) {
        candidates = [chosen];
      } else {
        try {
          candidates = rankNvidiaModels(await nvidiaModels({ apiKey })).slice(0, 3);
        } catch (err) {
          lastError = err;
          candidates = [];
        }
        if (!candidates.length) {
          // No model list and no model named: there is nothing this key is known to
          // serve, so say so now instead of spending a round trip on a 404.
          throw lastError || new Error('NVIDIA model list unavailable and NVIDIA_MODEL is not set');
        }
      }
      for (const candidate of candidates) {
        try {
          const text = await postChatCompletion({
            // Deliberately shorter than the function budget: a slow provider must
            // fail over to the next one inside the same request.
            timeoutMs: 8000,
            baseUrl: NVIDIA_BASE,
            apiKey,
            model: candidate,
            messages,
            reasoning: candidate.includes('gpt-oss') || candidate.includes('reasoning'),
          });
          chosen = candidate;
          return text;
        } catch (err) {
          lastError = err;
          if (!isRetryable(err)) throw err;
        }
      }
      throw lastError || new Error('NVIDIA returned no usable model');
    },
    async *stream(messages) {
      assertNotCooling('nvidia');
      // One attempt only when streaming: the reader is waiting, so a provider that
      // will not start talking must hand over rather than try three models.
      const candidates = chosen ? [chosen] : rankNvidiaModels(await nvidiaModels({ apiKey }).catch(() => [])).slice(0, 1);
      if (!candidates.length) throw new Error('NVIDIA model list unavailable and NVIDIA_MODEL is not set');
      const list = candidates;
      let emitted = false;
      for (const candidate of list) {
        try {
          for await (const delta of streamChatCompletion({
            // Bounded like the non-streaming path: a provider that will not start
            // talking must hand over to the next one quickly.
            timeoutMs: 8000,
            baseUrl: NVIDIA_BASE,
            apiKey,
            model: candidate,
            messages,
            reasoning: candidate.includes('gpt-oss') || candidate.includes('reasoning'),
          })) {
            emitted = true;
            yield delta;
          }
          chosen = candidate;
          return;
        } catch (err) {
          lastError = err;
          // Once the reader has seen text, switching models would splice two
          // different answers together; fail the provider instead.
          if (emitted || !isRetryable(err)) throw err;
        }
      }
      throw lastError || new Error('NVIDIA returned no usable model');
    },
  };
}

function createGemini({ apiKey, model }) {
  const chosen = model || GEMINI_FALLBACK_MODEL;
  return {
    provider: 'gemini',
    model: chosen,
    generate: (messages) => {
      assertNotCooling('gemini');
      return postChatCompletion({
        timeoutMs: 12000,
        baseUrl: GEMINI_BASE,
        apiKey,
        model: chosen,
        messages,
      });
    },
    stream: (messages) => {
      assertNotCooling('gemini');
      return streamChatCompletion({
        timeoutMs: 20000,
        baseUrl: GEMINI_BASE,
        apiKey,
        model: chosen,
        messages,
      });
    },
  };
}

function createGroq({ apiKey, model }) {
  const chosen = model || GROQ_DEFAULT_MODEL;
  return {
    provider: 'groq',
    model: chosen,
    generate: (messages) => {
      assertNotCooling('groq');
      return postChatCompletion({
        // Groq answers in well under a second when it answers at all, so a long
        // wait here is a wait for nothing.
        timeoutMs: 8000,
        baseUrl: GROQ_BASE,
        apiKey,
        model: chosen,
        messages,
        reasoning: chosen.includes('gpt-oss'),
      });
    },
    stream: (messages) => {
      assertNotCooling('groq');
      return streamChatCompletion({
        timeoutMs: 20000,
        baseUrl: GROQ_BASE,
        apiKey,
        model: chosen,
        messages,
        reasoning: chosen.includes('gpt-oss'),
      });
    },
  };
}

/**
 * Generation chain in priority order: OpenRouter first, then Groq. The chat
 * layer walks it, so one provider being rate-limited does not drop the answer
 * to the offline extractive path while the other is healthy.
 */
export function createGenerationChain(env = process.env) {
  const chain = [];
  // Groq leads: it answers in under a second and streams visibly. NVIDIA is the
  // second hop (it has not been serving completions for this account), and
  // OpenRouter's free tier is the last resort before the offline answerer.
  if (env.GROQ_API_KEY) chain.push(createGroq({ apiKey: env.GROQ_API_KEY, model: env.GROQ_MODEL || '' }));
  // Gemini is the second free provider: when Groq answers 429 the reader should
  // still get a generated answer, not the extractive one.
  if (env.GEMINI_API_KEY) chain.push(createGemini({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || '' }));
  // NVIDIA is only used when a model is named for it. Its /models list is not
  // reachable for this key and every model id we guessed came back 404 after a
  // full timeout, so an unnamed NVIDIA hop costs the reader seconds and never
  // answers. Set NVIDIA_MODEL to put it back in the chain.
  if (env.NVIDIA_API_KEY && env.NVIDIA_MODEL) chain.push(createNvidia({ apiKey: env.NVIDIA_API_KEY, model: env.NVIDIA_MODEL }));
  if (env.OPENROUTER_API_KEY) chain.push(createOpenRouter({ apiKey: env.OPENROUTER_API_KEY, model: env.OPENROUTER_MODEL || '' }));
  return chain;
}

export function createGenerator(env = process.env) {
  return createGenerationChain(env)[0] || null;
}

/** For /api/health: what generation would be used right now, resolved. */
export async function describeGeneration(env = process.env) {
  const generator = createGenerator(env);
  if (!generator) return { mode: 'offline', provider: null, model: null };
  const model =
    generator.provider === 'openrouter'
      ? await resolveOpenRouterModel(env)
      : generator.provider === 'nvidia'
        ? await resolveNvidiaModel(env)
        : generator.provider === 'gemini'
          ? await resolveGeminiModel(env)
          : generator.model;
  return { mode: 'live', provider: generator.provider, model };
}

export { postChatCompletion, isRetryable, openrouterFreeModels, nvidiaModels };
