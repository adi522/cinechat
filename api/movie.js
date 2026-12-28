import { getCorpus, publicMovie, similarMovies } from './_lib/corpus.js';
import { watchProviders } from './_lib/tmdb.js';
import { queryOf, sendJson } from './_lib/http.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only' });
  const params = queryOf(req);
  const id = params.get('id');
  if (!id) return sendJson(res, 400, { error: 'Pass ?id=<tmdb id>' });
  const movie = getCorpus().byId.get(String(id));
  if (!movie) return sendJson(res, 404, { error: `No movie with id ${id} in the index` });

  const region = (params.get('region') || process.env.TMDB_REGION || 'IN').toUpperCase();
  // Watch providers are the one live TMDB lookup: region-specific and changing.
  // Without a key it returns null and the page says so instead of guessing.
  const providers = await watchProviders(movie.id, region).catch(() => null);

  return sendJson(res, 200, {
    movie: publicMovie(movie),
    similar: similarMovies(movie.id, 6).map(publicMovie),
    watchProviders: providers,
  });
}
