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

// Groq: this key does not have llama-3.3-70b-versatile; gpt-oss-120b is the
// strongest model available on it.
export const GROQ_DEFAULT_MODEL = 'openai/gpt-oss-120b';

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
let modelCache = { at: 0, ids: [] };

/** Test seam: forget the cached free-model list. */
export function resetModelCache() {
  modelCache = { at: 0, ids: [] };
}

async function openrouterFreeModels({ apiKey, timeoutMs = 8000 } = {}) {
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

async function postChatCompletion({ baseUrl, apiKey, model, messages, headers = {}, timeoutMs = 25000, reasoning = false }) {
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

function isRetryable(err) {
  // 404 = the free model was retired; 429 = rate limited; 402 = out of credit.
  return err && (err.status === 404 || err.status === 429 || err.status === 402 || err.status === 503);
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
  };
}

function createGroq({ apiKey, model }) {
  const chosen = model || GROQ_DEFAULT_MODEL;
  return {
    provider: 'groq',
    model: chosen,
    generate: (messages) =>
      postChatCompletion({
        baseUrl: GROQ_BASE,
        apiKey,
        model: chosen,
        messages,
        reasoning: chosen.includes('gpt-oss'),
      }),
  };
}

/**
 * Generation chain in priority order: OpenRouter first, then Groq. The chat
 * layer walks it, so one provider being rate-limited does not drop the answer
 * to the offline extractive path while the other is healthy.
 */
export function createGenerationChain(env = process.env) {
  const chain = [];
  if (env.OPENROUTER_API_KEY) chain.push(createOpenRouter({ apiKey: env.OPENROUTER_API_KEY, model: env.OPENROUTER_MODEL || '' }));
  if (env.GROQ_API_KEY) chain.push(createGroq({ apiKey: env.GROQ_API_KEY, model: env.GROQ_MODEL || '' }));
  return chain;
}

export function createGenerator(env = process.env) {
  if (env.OPENROUTER_API_KEY) {
    return createOpenRouter({ apiKey: env.OPENROUTER_API_KEY, model: env.OPENROUTER_MODEL || '' });
  }
  if (env.GROQ_API_KEY) {
    return createGroq({ apiKey: env.GROQ_API_KEY, model: env.GROQ_MODEL || '' });
  }
  return null;
}

/** For /api/health: what generation would be used right now, resolved. */
export async function describeGeneration(env = process.env) {
  const generator = createGenerator(env);
  if (!generator) return { mode: 'offline', provider: null, model: null };
  const model = generator.provider === 'openrouter' ? await resolveOpenRouterModel(env) : generator.model;
  return { mode: 'live', provider: generator.provider, model };
}

export { postChatCompletion, isRetryable, openrouterFreeModels };
