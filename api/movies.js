import { getCorpus, publicMovie, moviesInRow, filterMovies } from './_lib/corpus.js';
import { search } from './_lib/bm25.js';
import { hasTmdb, searchTmdb } from './_lib/tmdb.js';
import { queryOf, sendJson } from './_lib/http.js';

const SORTS = {
  popularity: (a, b) => (b.votes || b.popularity || 0) - (a.votes || a.popularity || 0),
  rating: (a, b) => (b.rating || 0) - (a.rating || 0),
  year: (a, b) => (b.year || 0) - (a.year || 0),
  title: (a, b) => String(a.title).localeCompare(String(b.title)),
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
  const filters = { genre, yearFrom, yearTo, minRating };

  // Browsing (rows, filters, no query) stays entirely on the index.
  if (!q) {
    let movies;
    if (row) movies = moviesInRow(row, corpus.movies.length);
    else movies = [...corpus.movies].sort(SORTS[sort]);
    movies = filterMovies(movies, filters);
    return sendJson(res, 200, {
      movies: movies.slice(0, limit).map((m) => ({ ...publicMovie(m), inIndex: true })),
      total: movies.length,
      query: '',
      row: row || null,
      people: [],
      source: 'index',
      filters: { genre: genre || null, yearFrom: yearFrom || null, yearTo: yearTo || null, minRating: minRating || null },
      corpus: corpus.meta,
    });
  }

  // Searching spans both: the index finds what the assistant can talk about, and
  // TMDB finds everything else. Index hits come first because they are the ones
  // the chat can answer about.
  const indexed = search(corpus.index, q, { limit: corpus.movies.length }).results.map((r) => r.movie);
  const live = await searchTmdb(q);
  const indexedIds = new Set(corpus.movies.map((m) => String(m.id)));

  const fromIndex = indexed.map((m) => ({ ...publicMovie(m), inIndex: true }));
  const seen = new Set(fromIndex.map((m) => String(m.id)));
  const fromTmdb = live.movies
    .filter((m) => !seen.has(String(m.id)))
    .map((m) => ({ ...m, inIndex: indexedIds.has(String(m.id)) }));

  let merged = [...fromIndex, ...fromTmdb];
  merged = filterMovies(merged, filters);
  // Relevance order for a search: index hits, then TMDB by popularity, unless the
  // reader asked for a specific sort.
  if (params.get('sort') && sort !== 'popularity') merged.sort(SORTS[sort]);

  const outside = merged.filter((m) => !m.inIndex).length;

  return sendJson(
    res,
    200,
    {
      movies: merged.slice(0, limit),
      total: merged.length,
      query: q,
      row: null,
      people: live.people,
      source: hasTmdb() ? 'tmdb+index' : 'index',
      outsideIndex: outside,
      filters: { genre: genre || null, yearFrom: yearFrom || null, yearTo: yearTo || null, minRating: minRating || null },
      corpus: corpus.meta,
    },
    { cache: 'public, s-maxage=120, stale-while-revalidate=600' }
  );
}
