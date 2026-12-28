import { getCorpus, publicMovie } from './_lib/corpus.js';
import { queryOf, sendJson } from './_lib/http.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only' });
  const id = queryOf(req).get('id');
  if (!id) return sendJson(res, 400, { error: 'Pass ?id=<tmdb id>' });
  const movie = getCorpus().movies.find((m) => String(m.id) === String(id));
  if (!movie) return sendJson(res, 404, { error: `No movie with id ${id} in the index` });
  return sendJson(res, 200, { movie: publicMovie(movie) });
}
