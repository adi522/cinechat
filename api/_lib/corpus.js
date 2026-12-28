import generated from './corpus.generated.js';
import { buildIndex, search } from './bm25.js';
import { tokenize } from './tokenize.js';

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

// Mood, genre and industry words. A query built from these names a *kind* of
// film, never a single title, so it must be answered from a filtered slice of
// the catalogue. Searching TMDB for the words themselves is how "sci fi movie"
// used to come back as "Sci-Fi High: The Movie Musical".
const BROWSE_TERMS = [
  { re: /\b(sci[- ]?fi|scifi|science fiction|space|spaceship|aliens?|futuristic|dystopian)\b/i, genres: ['Science Fiction'] },
  { re: /\b(comedy|comedies|funny|laugh|light[- ]hearted|feel[- ]good|silly)\b/i, genres: ['Comedy'] },
  { re: /\b(scary|horror|creepy|terrifying|slasher)\b/i, genres: ['Horror'] },
  { re: /\b(romantic|romance|love story|date night|rom[- ]com)\b/i, genres: ['Romance'] },
  { re: /\b(action|explosions|fight scenes?)\b/i, genres: ['Action'] },
  { re: /\b(adventure|quest|journey)\b/i, genres: ['Adventure'] },
  { re: /\b(thriller|thrillers|suspense|suspenseful)\b/i, genres: ['Thriller'] },
  { re: /\b(animated|animation|cartoon|anime)\b/i, genres: ['Animation'] },
  { re: /\b(kids|family|children|wholesome|all ages)\b/i, genres: ['Family'] },
  { re: /\b(drama|dramas|emotional|sad|cry|tearjerker)\b/i, genres: ['Drama'] },
  { re: /\b(crime|gangster|heist|mafia|noir)\b/i, genres: ['Crime'] },
  { re: /\b(mystery|mysteries|detective|whodunit|who done it)\b/i, genres: ['Mystery'] },
  { re: /\b(fantasy|magic|magical|spirits?)\b/i, genres: ['Fantasy'] },
  { re: /\b(documentary|documentaries|true story|non[- ]fiction)\b/i, genres: ['Documentary'] },
  { re: /\b(musical|musicals|music|band|jazz)\b/i, genres: ['Music'] },
  { re: /\b(war|battle|soldiers?)\b/i, genres: ['War'] },
  { re: /\b(western|westerns|cowboy)\b/i, genres: ['Western'] },
  { re: /\b(history|historical|period piece)\b/i, genres: ['History'] },
  { re: /\b(mind[- ]?bending|twist|confusing|thought[- ]provoking|smart sci)\b/i, genres: ['Science Fiction', 'Mystery', 'Thriller'] },
];

// Industry and language words. The corpus carries originalLanguage, so "marathi
// movie" is answerable exactly rather than by guessing at titles.
const LANGUAGE_TERMS = [
  { re: /\b(bollywood|hindi)\b/i, languages: ['hi'] },
  { re: /\b(marathi)\b/i, languages: ['mr'] },
  { re: /\b(tamil|kollywood)\b/i, languages: ['ta'] },
  { re: /\b(telugu|tollywood)\b/i, languages: ['te'] },
  { re: /\b(malayalam|mollywood)\b/i, languages: ['ml'] },
  { re: /\b(kannada|sandalwood)\b/i, languages: ['kn'] },
  { re: /\b(bengali|bengali cinema)\b/i, languages: ['bn'] },
  { re: /\b(punjabi)\b/i, languages: ['pa'] },
  { re: /\b(korean|k[- ]drama|korean cinema)\b/i, languages: ['ko'] },
  { re: /\b(japanese)\b/i, languages: ['ja'] },
  { re: /\b(french)\b/i, languages: ['fr'] },
  { re: /\b(spanish|latino)\b/i, languages: ['es'] },
  { re: /\b(german)\b/i, languages: ['de'] },
  { re: /\b(italian)\b/i, languages: ['it'] },
  { re: /\b(chinese|mandarin|hong kong)\b/i, languages: ['zh'] },
  { re: /\b(russian)\b/i, languages: ['ru'] },
  { re: /\b(turkish)\b/i, languages: ['tr'] },
  { re: /\b(thai)\b/i, languages: ['th'] },
  { re: /\b(iranian|persian)\b/i, languages: ['fa'] },
];

/** Genres a mood or genre phrase points at. Kept for the recommendation path. */
export function recommendationGenres(question) {
  const hits = [];
  for (const { re, genres } of BROWSE_TERMS) if (re.test(question)) hits.push(...genres);
  return [...new Set(hits)];
}

/**
 * What kind of film is being asked for, or null when the question is not a
 * browse query. Genre and language both count: "bollywood comedy" is a browse.
 */
export function browseIntent(question) {
  const text = String(question || '');
  if (!text.trim()) return null;
  const genres = recommendationGenres(text);
  const languages = [...new Set(LANGUAGE_TERMS.filter((t) => t.re.test(text)).flatMap((t) => t.languages))];
  if (!genres.length && !languages.length) return null;
  return { genres, languages, matched: [...genres, ...languages] };
}

// A 10/10 film with two votes is not a recommendation. Rank by a Bayesian
// average towards a 6.5 prior with 500 votes of weight, and drop anything too
// thin to be worth showing.
const VOTE_PRIOR = 500;
const RATING_PRIOR = 6.5;

export function quality(movie) {
  const rating = Number(movie.rating);
  const votes = Number(movie.votes) || 0;
  if (!Number.isFinite(rating) || rating <= 0) return -1;
  if (votes < 25) return -1;
  return (votes / (votes + VOTE_PRIOR)) * rating + (VOTE_PRIOR / (votes + VOTE_PRIOR)) * RATING_PRIOR;
}

function rankByQuality(pool, size, preferred = []) {
  // A film whose *first* genre is the one asked for is a better answer than one
  // that merely carries it as a secondary tag ("something funny" should not lead
  // with a science-fiction film that happens to be tagged comedy).
  const boost = (m) => (preferred.length && preferred.includes(String((m.genres || [])[0] || '')) ? 0.4 : 0);
  return pool
    .filter((m) => quality(m) > 0)
    .sort((a, b) => quality(b) + boost(b) - (quality(a) + boost(a)) || (b.votes || 0) - (a.votes || 0))
    .slice(0, size)
    .map((movie) => ({ movie, score: 0, matched: [], specific: true }));
}

/** Films in the catalogue matching a genre/language browse, best first. */
export function browseSlice(intent, size = 8) {
  const movies = getCorpus().movies;
  const genres = intent.genres || [];
  const languages = intent.languages || [];
  const hasGenre = (m) => (m.genres || []).some((g) => genres.includes(g));
  const hasLanguage = (m) => languages.includes(String(m.originalLanguage || '').toLowerCase());
  const passes = (m) => (!genres.length || hasGenre(m)) && (!languages.length || hasLanguage(m));
  let docs = rankByQuality(movies.filter(passes), size, genres);
  // A narrow pairing ("marathi horror") can be empty. Widen one filter at a time
  // rather than pretending the catalogue has nothing.
  if (!docs.length && genres.length && languages.length) {
    docs = rankByQuality(movies.filter((m) => hasLanguage(m)), size, genres);
    if (!docs.length) docs = rankByQuality(movies.filter(hasGenre), size, genres);
  }
  return docs;
}

// Words that carry no theme on their own: a keyword search for "movie" or
// "best" would match half the catalogue.
const THEME_STOPWORDS = new Set(`movie movies film films cinema show shows watch watching best good great new top
about story stories series part the and for with from this that what which tell recommend something anything please
catalogue index famous popular old classic like want need give find another similar tonight weekend`.split(/\s+/));

/**
 * Films whose own keywords or overview mention what the question is about:
 * "movies about time travel", "films with dragons", "heist movies". This is the
 * path for an open theme that is not a genre word, so the answer still comes
 * from indexed films rather than from the model's memory.
 */
export function themeSlice(question, size = 8) {
  const words = tokenize(String(question || ''))
    .filter((w) => w.length >= 4 && !THEME_STOPWORDS.has(w));
  if (!words.length) return [];
  const scored = [];
  for (const movie of getCorpus().movies) {
    if (quality(movie) <= 0) continue;
    const keywords = (movie.keywords || []).map((k) => k.toLowerCase()).join(' ');
    const overview = String(movie.overview || '').toLowerCase();
    let score = 0;
    for (const word of words) {
      if (keywords.includes(word)) score += 3;
      else if (overview.includes(word)) score += 1;
    }
    if (score > 0) scored.push({ movie, score });
  }
  scored.sort((a, b) => b.score - a.score || quality(b.movie) - quality(a.movie));
  const top = scored.slice(0, size);
  // One weak overview match is a coincidence, not a theme.
  if (!top.length || top[0].score < 2) return [];
  return top.map(({ movie }) => ({ movie, score: 0, matched: [], specific: true }));
}

export function recommendationSlice(question, size = 8) {
  const genres = recommendationGenres(question);
  const corpus = getCorpus();
  const pool = genres.length
    ? corpus.movies.filter((m) => (m.genres || []).some((g) => genres.includes(g)))
    : corpus.movies;
  return rankByQuality(pool, size, genres);
}

/** Corpus films named directly in the question, in the order they appear. */
export function matchTitles(question, movies) {
  const text = String(question || '');
  const flat = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const found = [];
  for (const movie of movies) {
    const title = String(movie.title || '');
    if (title.length < 4) continue;
    const re = new RegExp(`(^|[^A-Za-z0-9])${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9]|$)`, 'i');
    const m = re.exec(text);
    if (m) {
      found.push({ movie, at: m.index });
      continue;
    }
    // Punctuation differs between TMDB and how people type: "Dune: Part Two" is
    // asked as "Dune Part Two", "Spider-Man" as "Spider Man". Compare the letters
    // only, and only for titles long enough that a coincidence is unlikely.
    const flatTitle = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (flatTitle.length < 8 || flatTitle === title.toLowerCase()) continue;
    const at = flat.indexOf(flatTitle);
    if (at !== -1) found.push({ movie, at });
  }
  // "Dune" and "Dune: Part Two" both match at the same spot; the longer title is
  // the one that was actually named.
  const specific = found.filter(
    (f) => !found.some((g) => g !== f && g.at === f.at && String(g.movie.title || '').length > String(f.movie.title || '').length)
  );
  const seen = new Set();
  return specific
    .sort((a, b) => a.at - b.at)
    .map((f) => f.movie)
    .filter((m) => (seen.has(String(m.id)) ? false : seen.add(String(m.id))));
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
