import { getCorpus, publicMovie } from './_lib/corpus.js';
import { search } from './_lib/bm25.js';
import { queryOf, sendJson } from './_lib/http.js';

const SORTS = {
  popularity: (a, b) => (b.votes || 0) - (a.votes || 0),
  rating: (a, b) => (b.rating || 0) - (a.rating || 0),
  year: (a, b) => (b.year || 0) - (a.year || 0),
  title: (a, b) => a.title.localeCompare(b.title),
};

export default async function handler(req, res) {
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only' });
  const params = queryOf(req);
  const q = (params.get('q') || '').trim();
  const genre = (params.get('genre') || '').trim();
  const sort = SORTS[params.get('sort')] ? params.get('sort') : 'popularity';
  const limit = Math.min(Math.max(parseInt(params.get('limit') || '48', 10) || 48, 1), 200);

  const corpus = getCorpus();
  let movies;
  if (q) {
    const { results } = search(corpus.index, q, { limit: corpus.movies.length });
    movies = results.map((r) => r.movie);
  } else {
    movies = [...corpus.movies].sort(SORTS[sort]);
  }
  if (genre) {
    const g = genre.toLowerCase();
    movies = movies.filter((m) => (m.genres || []).some((x) => x.toLowerCase() === g));
  }

  return sendJson(res, 200, {
    movies: movies.slice(0, limit).map(publicMovie),
    total: movies.length,
    query: q,
    corpus: corpus.meta,
  });
}
