import generated from './corpus.generated.js';
import { buildIndex, search } from './bm25.js';
import { embedQuery } from './embeddings.js';
import { hasVectors, similarities } from './vectors.js';
import { buildDomainTerms, corpusLanguage } from './guardrails.js';

let cached = null;

export function getCorpus() {
  if (!cached) {
    const movies = generated.movies || [];
    const byId = new Map(movies.map((m) => [String(m.id), m]));
    cached = {
      meta: {
        builtAt: generated.builtAt,
        source: generated.source,
        docCount: movies.length,
        rows: Object.fromEntries(Object.entries(generated.rows || {}).map(([k, ids]) => [k, ids.length])),
      },
      movies,
      byId,
      rows: generated.rows || {},
      index: buildIndex(movies),
      domainTerms: buildDomainTerms(movies),
      language: corpusLanguage(movies),
    };
  }
  return cached;
}

/** A named TMDB row (trending, nowPlaying, topRated, popular), in TMDB's order. */
export function moviesInRow(name, limit = 12) {
  const corpus = getCorpus();
  const ids = corpus.rows[name] || [];
  return ids.map((id) => corpus.byId.get(String(id))).filter(Boolean).slice(0, limit);
}

/**
 * Similar films, computed from the corpus rather than a second TMDB call: shared
 * keywords count most, then director, then cast and genre. Same data the chat
 * retrieves from, so "similar" and "what the assistant knows" never disagree.
 */
export function similarMovies(id, limit = 6) {
  const corpus = getCorpus();
  const source = corpus.byId.get(String(id));
  if (!source) return [];
  const keywords = new Set((source.keywords || []).map((k) => k.toLowerCase()));
  const genres = new Set((source.genres || []).map((g) => g.toLowerCase()));
  const cast = new Set((source.cast || []).map((c) => c.toLowerCase()));
  const scored = [];
  for (const other of corpus.movies) {
    if (String(other.id) === String(source.id)) continue;
    let score = 0;
    for (const k of other.keywords || []) if (keywords.has(k.toLowerCase())) score += 2;
    for (const g of other.genres || []) if (genres.has(g.toLowerCase())) score += 1;
    if (other.director && other.director === source.director) score += 3;
    for (const c of other.cast || []) if (cast.has(c.toLowerCase())) score += 1;
    if (score > 0) scored.push({ movie: other, score });
  }
  scored.sort((a, b) => b.score - a.score || (b.movie.rating || 0) - (a.movie.rating || 0));
  return scored.slice(0, limit).map((s) => s.movie);
}

/** Filters shared by the API and the UI: genre, year range, minimum rating. */
export function filterMovies(movies, { genre, yearFrom, yearTo, minRating } = {}) {
  return movies.filter((m) => {
    if (genre && genre !== 'All') {
      const g = String(genre).toLowerCase();
      if (!(m.genres || []).some((x) => x.toLowerCase() === g)) return false;
    }
    if (yearFrom && (!m.year || m.year < Number(yearFrom))) return false;
    if (yearTo && (!m.year || m.year > Number(yearTo))) return false;
    if (minRating && (!m.rating || m.rating < Number(minRating))) return false;
    return true;
  });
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

// Mood and genre words, so an open recommendation has something to retrieve on.
const MOOD_GENRES = [
  [/\b(funny|comedy|comedies|laugh|light[- ]hearted|feel[- ]good)\b/i, ['Comedy']],
  [/\b(scary|horror|creepy|terrifying)\b/i, ['Horror', 'Thriller']],
  [/\b(romantic|romance|date night|love story)\b/i, ['Romance', 'Drama']],
  [/\b(mind[- ]?bending|twist|confusing|thought[- ]provoking|smart)\b/i, ['Science Fiction', 'Mystery', 'Thriller']],
  [/\b(action|explosions|fight|adventure)\b/i, ['Action', 'Adventure']],
  [/\b(kids|family|children|wholesome)\b/i, ['Animation', 'Family']],
  [/\b(sad|cry|emotional|moving)\b/i, ['Drama']],
  [/\b(music|musical|jazz|band)\b/i, ['Music', 'Drama']],
  [/\b(crime|gangster|heist|mafia)\b/i, ['Crime', 'Thriller']],
  [/\b(space|sci[- ]?fi|science fiction|aliens?|future)\b/i, ['Science Fiction', 'Adventure']],
  [/\b(fantasy|magic|spirits?|magical)\b/i, ['Fantasy', 'Animation']],
];

export function recommendationGenres(question) {
  const hits = [];
  for (const [re, genres] of MOOD_GENRES) if (re.test(question)) hits.push(...genres);
  return [...new Set(hits)];
}

export function recommendationSlice(question, size = 8) {
  const corpus = getCorpus();
  const genres = recommendationGenres(question);
  const pool = genres.length
    ? corpus.movies.filter((m) => (m.genres || []).some((g) => genres.includes(g)))
    : corpus.movies;
  const ranked = [...pool].sort((a, b) => (b.rating || 0) - (a.rating || 0));
  return ranked.slice(0, size).map((movie) => ({ movie, score: 0, matched: [], specific: true }));
}

/** Corpus films named directly in the question, in the order they appear. */
export function matchTitles(question, movies) {
  const text = String(question || '');
  const found = [];
  for (const movie of movies) {
    const title = String(movie.title || '');
    if (title.length < 4) continue;
    const re = new RegExp(`(^|[^A-Za-z0-9])${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9]|$)`, 'i');
    const m = re.exec(text);
    if (m) found.push({ movie, at: m.index });
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.movie);
}

export function aggregateIntent(question) {
  for (const { re, metric, dir } of AGGREGATES) if (re.test(question)) return { metric, dir };
  return null;
}

export function aggregateSlice({ metric, dir }, size = 8) {
  const movies = getCorpus().movies.filter((m) => typeof m[metric] === 'number');
  movies.sort((a, b) => (dir === 'asc' ? a[metric] - b[metric] : b[metric] - a[metric]));
  return movies.slice(0, size).map((movie) => ({ movie, score: 0, matched: [], specific: true }));
}


/**
 * Retrieval that combines lexical and semantic evidence.
 *
 * BM25 is exact and cheap but blind to a question like "a movie about dreams":
 * a film literally titled "Robot Dreams" wins on the word. Cosine similarity
 * over precomputed film vectors knows the film the reader means without sharing
 * its words. The two are blended 60/40 in favour of the vectors, with BM25
 * scores normalised to the best hit so the mix is stable across queries.
 *
 * With no token, no vectors, or a rate-limited query embed, this degrades to the
 * BM25 result exactly as before.
 */
export const HYBRID_VECTOR_WEIGHT = 0.6;
export const HYBRID_SEMANTIC_FLOOR = 0.45;

/** The blend itself, kept pure so the weighting can be tested without a provider. */
export function blendScores(candidates, { limit = 6 } = {}) {
  return [...candidates.values()]
    .map((c) => ({
      movie: c.movie,
      score: HYBRID_VECTOR_WEIGHT * Math.max(0, c.cos || 0) + (1 - HYBRID_VECTOR_WEIGHT) * (c.bm || 0),
      cosine: Number((c.cos || 0).toFixed(3)),
      bm25: Number((c.bm || 0).toFixed(3)),
      // A strong semantic match identifies a film even when the words did not,
      // which is what stops "a movie about dreams" being refused.
      specific: Boolean(c.specific) || (c.cos || 0) >= HYBRID_SEMANTIC_FLOOR,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export async function hybridRetrieve(query, { limit = 6, key = process.env.HF_TOKEN } = {}) {
  const lexical = retrieve(query, { limit: Math.max(limit * 4, 20) });
  const queryVector = hasVectors() ? await embedQuery(query, { key }) : null;
  if (!queryVector) return { ...lexical, mode: 'bm25' };

  const sims = similarities(queryVector);
  const bestBm25 = lexical.results[0]?.score || 1;
  const candidates = new Map();
  for (const r of lexical.results) {
    candidates.set(String(r.movie.id), { movie: r.movie, bm: r.score / bestBm25, specific: r.specific, cos: 0 });
  }
  const semantic = [...sims.entries()].sort((a, b) => b[1] - a[1]).slice(0, Math.max(limit * 4, 20));
  for (const [id, cos] of semantic) {
    const movie = getCorpus().byId.get(String(id));
    if (!movie) continue;
    const existing = candidates.get(String(id)) || { movie, bm: 0, specific: false, cos: 0 };
    existing.cos = cos;
    candidates.set(String(id), existing);
  }

  return { ...lexical, results: blendScores(candidates, { limit }), mode: 'hybrid' };
}
