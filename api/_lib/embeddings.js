/**
 * Embedding retrieval over the film corpus.
 *
 * Vectors are precomputed once (scripts/embed-corpus.mjs) and committed as
 * api/_lib/embeddings.generated.js, so a request only ever embeds the query.
 * NVIDIA's OpenAI-compatible endpoint is tried first; if it is unavailable the
 * caller falls back to BM25 alone rather than failing the answer.
 */
export const NVIDIA_EMBED_BASE = 'https://integrate.api.nvidia.com/v1';
export const EMBED_MODELS = ['nvidia/nv-embedqa-e5-v5', 'nvidia/llama-3.2-nv-embedqa-1b-v2', 'baai/bge-m3'];

export function embedText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 1200);
}

export function filmText(movie) {
  return embedText(
    [
      `${movie.title} (${movie.year || ''})`,
      movie.genres?.length ? `Genres: ${movie.genres.join(', ')}` : '',
      movie.director ? `Director: ${movie.director}` : '',
      movie.cast?.length ? `Cast: ${movie.cast.slice(0, 6).join(', ')}` : '',
      movie.tagline || '',
      movie.overview || '',
    ]
      .filter(Boolean)
      .join('. ')
  );
}

/** One batch call. Returns vectors in input order. */
export async function embedBatch(texts, { key, model = EMBED_MODELS[0], inputType = 'passage', timeoutMs = 20000 } = {}) {
  const res = await fetch(`${NVIDIA_EMBED_BASE}/embeddings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, input: texts, input_type: inputType, encoding_format: 'float' }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`embeddings ${model} -> HTTP ${res.status} ${body.slice(0, 160)}`);
    err.status = res.status;
    throw err;
  }
  const json = await res.json();
  return (json.data || []).map((d) => d.embedding);
}

export function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

/** Query embedding at request time, cached in-process for repeat questions. */
const queryCache = new Map();

export async function embedQuery(text, { key, model = EMBED_MODELS[0], timeoutMs = 6000 } = {}) {
  if (!key) return null;
  const cacheKey = `${model}:${text}`;
  if (queryCache.has(cacheKey)) return queryCache.get(cacheKey);
  try {
    const [vector] = await embedBatch([embedText(text)], { key, model, inputType: 'query', timeoutMs });
    if (!vector) return null;
    if (queryCache.size > 500) queryCache.clear();
    queryCache.set(cacheKey, vector);
    return vector;
  } catch {
    return null;
  }
}
