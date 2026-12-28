/**
 * Embedding retrieval over the film corpus.
 *
 * Vectors are precomputed once (scripts/embed-corpus.mjs) and committed as
 * api/_lib/vectors.generated.js, int8-quantised, so a request only ever embeds
 * the query. Hugging Face's OpenAI-compatible router is the provider; with no
 * token, or on a rate limit, retrieval falls back to BM25 alone rather than
 * failing the answer.
 */
export const HF_EMBED_URL = 'https://router.huggingface.co/v1/embeddings';
export const HF_EMBED_MODEL = 'BAAI/bge-m3';

export function embedText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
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

/** One batch call to Hugging Face. Returns vectors in input order. */
export async function embedBatch(texts, { key, model = HF_EMBED_MODEL, timeoutMs = 60000 } = {}) {
  const res = await fetch(HF_EMBED_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, input: texts, encoding_format: 'float' }),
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

const queryCache = new Map();

/** Query embedding at request time. Null means "use BM25 only for this request". */
export async function embedQuery(text, { key = process.env.HF_TOKEN, model = HF_EMBED_MODEL, timeoutMs = 5000 } = {}) {
  if (!key) return null;
  const cacheKey = `${model}:${text}`;
  if (queryCache.has(cacheKey)) return queryCache.get(cacheKey);
  try {
    const [vector] = await embedBatch([embedText(text)], { key, model, timeoutMs });
    if (!vector) return null;
    if (queryCache.size > 500) queryCache.clear();
    queryCache.set(cacheKey, vector);
    return vector;
  } catch {
    // A rate limit or a slow provider costs this request its vectors, not its answer.
    return null;
  }
}
