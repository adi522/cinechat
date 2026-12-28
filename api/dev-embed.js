import { embedBatch, filmText, HF_EMBED_MODEL } from './_lib/embeddings.js';
import { getCorpus } from './_lib/corpus.js';
import { queryOf, sendJson } from './_lib/http.js';

/**
 * Temporary build helper: embeds a slice of the corpus with this deployment's
 * Hugging Face token, so vectors can be produced without the token leaving
 * Vercel. GET /api/dev-embed?from=0&to=32
 */
export default async function handler(req, res) {
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only' });
  const key = process.env.HF_TOKEN;
  if (!key) return sendJson(res, 503, { error: 'No HF_TOKEN on this deployment' });
  const params = queryOf(req);
  const from = Number(params.get('from') || 0);
  const to = Number(params.get('to') || 32);
  const corpus = getCorpus();
  const slice = corpus.movies.slice(from, to);
  try {
    const vectors = await embedBatch(slice.map(filmText), { key, model: params.get('model') || HF_EMBED_MODEL });
    return sendJson(res, 200, { from, to, model: params.get('model') || HF_EMBED_MODEL, dims: vectors[0]?.length || 0, ids: slice.map((m) => m.id), vectors });
  } catch (err) {
    return sendJson(res, 502, { error: String(err.message).slice(0, 300), status: err.status || null });
  }
}
