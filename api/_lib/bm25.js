import { tokenize } from './tokenize.js';

// Field weighting: a query term found in the title matters far more than one
// buried in an overview. Cheap stand-in for field-aware BM25F.
const FIELD_WEIGHTS = { title: 4, genres: 2, people: 2, keywords: 2, tagline: 1, overview: 1 };


export function docFields(movie) {
  return {
    title: `${movie.title} ${movie.year || ''}`,
    genres: (movie.genres || []).join(' '),
    people: [movie.director, ...(movie.cast || [])].filter(Boolean).join(' '),
    keywords: (movie.keywords || []).join(' '),
    tagline: movie.tagline || '',
    overview: movie.overview || '',
  };
}

export function buildIndex(movies, { k1 = 1.5, b = 0.75 } = {}) {
  const postings = new Map();
  const docLens = [];
  const docTerms = [];

  movies.forEach((movie, i) => {
    const fields = docFields(movie);
    const tf = new Map();
    let len = 0;
    for (const [field, weight] of Object.entries(FIELD_WEIGHTS)) {
      for (const term of tokenize(fields[field])) {
        tf.set(term, (tf.get(term) || 0) + weight);
        len += weight;
      }
    }
    docLens.push(len || 1);
    docTerms.push(tf);
    for (const [term, freq] of tf) {
      if (!postings.has(term)) postings.set(term, []);
      postings.get(term).push([i, freq]);
    }
  });

  const avgdl = docLens.reduce((a, v) => a + v, 0) / (movies.length || 1);
  return { movies, postings, docLens, docTerms, avgdl, N: movies.length, k1, b };
}

function idf(index, term) {
  const df = (index.postings.get(term) || []).length;
  return Math.log(1 + (index.N - df + 0.5) / (df + 0.5));
}

/**
 * BM25 ranking with a small exact-title bonus.
 * Returns docs sorted by score, plus the query terms and how much of the query
 * the index actually recognises (coverage) so callers can refuse cleanly.
 */
export function search(index, query, { limit = 8 } = {}) {
  const terms = [...new Set(tokenize(query))];
  const known = terms.filter((t) => index.postings.has(t));
  if (!terms.length || !known.length) {
    return { results: [], terms, known: [], coverage: 0 };
  }

  const scores = new Float64Array(index.N);
  for (const term of known) {
    const weight = idf(index, term);
    for (const [docIdx, tf] of index.postings.get(term)) {
      const norm = index.docLens[docIdx] / index.avgdl;
      scores[docIdx] += weight * ((tf * (index.k1 + 1)) / (tf + index.k1 * (1 - index.b + index.b * norm)));
    }
  }

  const normalizedQuery = terms.join(' ');
  const results = [];
  for (let i = 0; i < index.N; i++) {
    if (!scores[i]) continue;
    const movie = index.movies[i];
    const fields = docFields(movie);
    // "Specific" = the match is on something that identifies this film (title,
    // genre, person, keyword) rather than a word that shows up in every
    // overview. This is what stops a stray "world" from counting as a hit.
    const specificTerms = new Set([
      ...tokenize(fields.title),
      ...tokenize(fields.genres),
      ...tokenize(fields.people),
      ...tokenize(fields.keywords),
    ]);
    const titleTerms = new Set(tokenize(movie.title));
    const titleHits = known.filter((t) => titleTerms.has(t)).length;
    const matched = known.filter((t) => index.docTerms[i].has(t));
    let score = scores[i];
    if (titleTerms.size && titleHits === titleTerms.size) score += 2.5; // whole title matched
    else if (titleHits) score += 0.75 * titleHits;
    if (normalizeTitle(movie.title) === normalizedQuery) score += 4;
    results.push({ movie, score, matched, specific: matched.some((t) => specificTerms.has(t)) });
  }

  results.sort((a, b) => b.score - a.score);
  return {
    results: results.slice(0, limit),
    terms,
    known,
    coverage: known.length / terms.length,
  };
}

function normalizeTitle(title) {
  return String(title || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
}
