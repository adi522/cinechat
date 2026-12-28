import { getCorpus, publicMovie, moviesInRow, filterMovies } from './_lib/corpus.js';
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
  const row = (params.get('row') || '').trim();
  const genre = (params.get('genre') || '').trim();
  const yearFrom = params.get('yearFrom');
  const yearTo = params.get('yearTo');
  const minRating = params.get('minRating');
  const sort = SORTS[params.get('sort')] ? params.get('sort') : 'popularity';
  const limit = Math.min(Math.max(parseInt(params.get('limit') || '48', 10) || 48, 1), 200);

  const corpus = getCorpus();
  let movies;
  if (q) {
    movies = search(corpus.index, q, { limit: corpus.movies.length }).results.map((r) => r.movie);
  } else if (row) {
    movies = moviesInRow(row, corpus.movies.length);
  } else {
    movies = [...corpus.movies].sort(SORTS[sort]);
  }

  movies = filterMovies(movies, { genre, yearFrom, yearTo, minRating });

  return sendJson(res, 200, {
    movies: movies.slice(0, limit).map(publicMovie),
    total: movies.length,
    query: q,
    row: row || null,
    filters: { genre: genre || null, yearFrom: yearFrom || null, yearTo: yearTo || null, minRating: minRating || null },
    corpus: corpus.meta,
  });
}
