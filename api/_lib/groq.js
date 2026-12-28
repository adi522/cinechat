// This key does not have llama-3.3-70b-versatile; gpt-oss-120b is the strongest
// model on it. Override with GROQ_MODEL.
export const DEFAULT_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';

export function hasGroqKey() {
  return Boolean(process.env.GROQ_API_KEY);
}

/**
 * Returns a `model(messages) => Promise<string>` function, or null when no key
 * is configured so the caller can fall back to the offline answerer.
 */
export function createGroqModel({ apiKey = process.env.GROQ_API_KEY, model = DEFAULT_MODEL, timeoutMs = 20000 } = {}) {
  if (!apiKey) return null;
  return async function callGroq(messages) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.2,
        // gpt-oss models spend part of the budget on hidden reasoning tokens, so
        // leave room for both, and keep the reasoning short.
        max_tokens: 700,
        top_p: 0.9,
        ...(model.includes('gpt-oss') ? { reasoning_effort: 'low' } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Groq ${res.status}: ${body.slice(0, 300)}`);
    }
    const json = await res.json();
    const content = json?.choices?.[0]?.message?.content ?? '';
    if (!content.trim()) throw new Error(`Groq returned an empty completion (finish: ${json?.choices?.[0]?.finish_reason || 'unknown'})`);
    return content;
  };
}
