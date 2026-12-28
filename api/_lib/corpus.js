import generated from './corpus.generated.js';
import { buildIndex, search } from './bm25.js';
import { buildDomainTerms } from './guardrails.js';

let cached = null;

export function getCorpus() {
  if (!cached) {
    const movies = generated.movies || [];
    cached = {
      meta: { builtAt: generated.builtAt, source: generated.source, docCount: movies.length },
      movies,
      index: buildIndex(movies),
      domainTerms: buildDomainTerms(movies),
    };
  }
  return cached;
}

export function tmdbUrl(id) {
  return `https://www.themoviedb.org/movie/${id}`;
}

export function posterUrl(movie) {
  return movie.posterPath ? `https://image.tmdb.org/t/p/w500${movie.posterPath}` : null;
}

export function publicMovie(movie) {
  return {
    id: movie.id,
    title: movie.title,
    year: movie.year,
    rating: movie.rating,
    runtime: movie.runtime,
    genres: movie.genres || [],
    director: movie.director,
    cast: (movie.cast || []).slice(0, 6),
    overview: movie.overview,
    tagline: movie.tagline || '',
    poster: posterUrl(movie),
    tmdbUrl: tmdbUrl(movie.id),
  };
}

export function retrieve(query, { limit = 6 } = {}) {
  const corpus = getCorpus();
  const { results, terms, known, coverage } = search(corpus.index, query, { limit });
  // Trim the long tail: a document that scored a fraction of the best hit is
  // usually a coincidence ("world" matching an overview) and only adds noise
  // to the prompt.
  const floor = results.length ? Math.max(1, results[0].score * 0.3) : 0;
  const kept = results.filter((r, i) => i === 0 || r.score >= floor);
  return { results: kept, terms, known, coverage, docCount: corpus.movies.length };
}

// Questions like "which film is rated highest?" have no film to look up, so
// BM25 has nothing to rank. Rather than let the model guess from four random
// documents, answer them from a computed slice of the corpus.
const AGGREGATES = [
  { re: /\b(highest|best|top|most)[ -]?(rated|rating|scored|score)?\b/i, metric: 'rating', dir: 'desc' },
  { re: /\b(lowest|worst)\b/i, metric: 'rating', dir: 'asc' },
  { re: /\b(oldest|earliest)\b/i, metric: 'year', dir: 'asc' },
  { re: /\b(newest|latest|most recent)\b/i, metric: 'year', dir: 'desc' },
  { re: /\b(shortest)\b/i, metric: 'runtime', dir: 'asc' },
  { re: /\b(longest)\b/i, metric: 'runtime', dir: 'desc' },
  { re: /\b(most popular|most voted|biggest)\b/i, metric: 'votes', dir: 'desc' },
];

export function aggregateIntent(question) {
  for (const { re, metric, dir } of AGGREGATES) if (re.test(question)) return { metric, dir };
  return null;
}

export function aggregateSlice({ metric, dir }, size = 8) {
  const movies = getCorpus().movies.filter((m) => typeof m[metric] === 'number');
  movies.sort((a, b) => (dir === 'asc' ? a[metric] - b[metric] : b[metric] - a[metric]));
  return movies.slice(0, size).map((movie) => ({ movie, score: 0, matched: [], specific: true }));
}
