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

// OpenRouter free models change often, so the default is resolved at runtime
// from /models (cached) rather than hardcoded. This list is only the preference
// order and the last-resort fallback when /models itself fails.
export const OPENROUTER_PREFERRED = [
  'meta-llama/llama-3.3-70b-instruct:free',
  'deepseek/deepseek-chat-v3-0324:free',
  'qwen/qwen-2.5-72b-instruct:free',
  'mistralai/mistral-small-3.2-24b-instruct:free',
  'google/gemma-3-27b-it:free',
];
export const OPENROUTER_FALLBACK_MODEL = OPENROUTER_PREFERRED[0];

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
  const preferred = OPENROUTER_PREFERRED.filter((m) => ids.includes(m));
  const rest = ids.filter((m) => !preferred.includes(m) && !m.includes('embed'));
  return [...preferred, ...rest];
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

export function createGenerator(env = process.env) {
  if (env.OPENROUTER_API_KEY) {
    return createOpenRouter({ apiKey: env.OPENROUTER_API_KEY, model: env.OPENROUTER_MODEL || '' });
  }
  if (env.GROQ_API_KEY) {
    return createGroq({ apiKey: env.GROQ_API_KEY, model: env.GROQ_MODEL || '' });
  }
  return null;
}

/** For /api/health: what generation would be used right now. */
export function describeGeneration(env = process.env) {
  const generator = createGenerator(env);
  if (!generator) return { mode: 'offline', provider: null, model: null };
  return { mode: 'live', provider: generator.provider, model: generator.model };
}

export { postChatCompletion, isRetryable, openrouterFreeModels };
