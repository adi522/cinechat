/**
 * Runtime TMDB access. Browse, search and chat still read the build-time corpus,
 * so the assistant can never talk about a film it did not retrieve. The film and
 * person pages are different: they show everything TMDB returns, fetched live,
 * cached in-process, and they degrade to the corpus (or to an honest message)
 * when TMDB is unreachable or no key is set.
 */
const BASE = 'https://api.themoviedb.org/3';
const rawKey = () => (process.env.TMDB_API_KEY || process.env.TMDB_READ_TOKEN || '').trim();

export function hasTmdb() {
  return Boolean(rawKey());
}

function isBearer(key) {
  return key.startsWith('eyJ') || key.length > 60;
}

async function tmdb(path, params = {}, { timeoutMs = 8000 } = {}) {
  const key = rawKey();
  if (!key) return null;
  const url = new URL(`${BASE}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (!isBearer(key)) url.searchParams.set('api_key', key);
  const res = await fetch(url, {
    headers: isBearer(key) ? { Authorization: `Bearer ${key}`, accept: 'application/json' } : { accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`TMDB ${path} -> ${res.status}`);
  return res.json();
}

const PROVIDER_TTL_MS = 6 * 60 * 60 * 1000;
const providerCache = new Map();
const detailCache = new Map();

const IMG = (path, size) => (path ? `https://image.tmdb.org/t/p/${size}${path}` : null);
const MOVIE_TTL_MS = 30 * 60 * 1000;
const PERSON_TTL_MS = 6 * 60 * 60 * 1000;

function cacheRead(cache, key, ttl) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  return undefined;
}

function providerShape(entry, region) {
  const bucket = entry?.results?.[region];
  if (!bucket) return { region, available: false, link: entry?.results?.link || null };
  const pick = (list) => (list || []).map((p) => ({ name: p.provider_name, logo: p.logo_path ? `https://image.tmdb.org/t/p/w92${p.logo_path}` : null }));
  return {
    region,
    available: true,
    link: bucket.link || entry?.results?.link || null,
    flatrate: pick(bucket.flatrate),
    free: pick(bucket.free),
    rent: pick(bucket.rent),
    buy: pick(bucket.buy),
  };
}

/** Where to watch in a region. Returns null when no key is configured. */
export async function watchProviders(id, region = process.env.TMDB_REGION || 'IN') {
  if (!hasTmdb()) return null;
  const cacheKey = `${id}:${region}`;
  const hit = providerCache.get(cacheKey);
  if (hit && Date.now() - hit.at < PROVIDER_TTL_MS) return hit.value;
  try {
    const json = await tmdb(`/movie/${id}/watch/providers`);
    const value = providerShape(json, region);
    providerCache.set(cacheKey, { at: Date.now(), value });
    return value;
  } catch {
    return { region, available: false, error: 'provider lookup failed' };
  }
}


/**
 * Live catalogue widening: when the local index has nothing for a genre or a
 * language, ask TMDB's discover endpoint for real films that match, so the
 * assistant can answer instead of refusing. Same corpus shape as everything
 * else, so citations, prompts and the fabrication check treat it identically.
 */
export async function discoverFilms({ genres = [], language = null, minVotes = 60, limit = 8 } = {}) {
  if (!hasTmdb()) return [];
  const table = await genreNames();
  const ids = genres
    .map((name) => Object.entries(table).find(([, n]) => String(n).toLowerCase() === String(name).toLowerCase())?.[0])
    .filter(Boolean);
  if (!ids.length && !language) return [];
  const key = `discover:${ids.join(',')}:${language || ''}:${minVotes}:${limit}`;
  const hit = cacheRead(detailCache, key, MOVIE_TTL_MS);
  if (hit !== undefined) return hit;
  try {
    const params = {
      sort_by: 'vote_count.desc',
      include_adult: 'false',
      page: 1,
      'vote_count.gte': String(minVotes),
    };
    if (ids.length) params.with_genres = ids.join(',');
    if (language) params.with_original_language = language;
    const json = await tmdb('/discover/movie', params);
    const rows = (json.results || []).filter((r) => r.title).slice(0, limit);
    const detailed = await Promise.all(rows.map((r) => filmById(r.id).catch(() => null)));
    const movies = detailed.filter(Boolean);
    detailCache.set(key, { at: Date.now(), value: movies });
    return movies;
  } catch {
    return [];
  }
}

export { tmdb };


/** Crew jobs worth naming on a film page, in the order a reader looks for them. */
const KEY_JOBS = [
  'Director',
  'Screenplay',
  'Writer',
  'Story',
  'Producer',
  'Executive Producer',
  'Original Music Composer',
  'Director of Photography',
  'Editor',
  'Production Design',
  'Costume Design',
];

function shapeCrew(credits) {
  const crew = credits?.crew || [];
  const out = [];
  for (const job of KEY_JOBS) {
    for (const person of crew.filter((c) => c.job === job).slice(0, 3)) {
      out.push({ id: person.id, name: person.name, job, profile: IMG(person.profile_path, 'w185') });
    }
  }
  return out;
}

/** The official YouTube trailer, or nothing at all - never a dead button. */
function pickTrailer(videos) {
  const youtube = (videos || []).filter((v) => v.site === 'YouTube' && v.key);
  const trailers = youtube.filter((v) => v.type === 'Trailer');
  const pick =
    trailers.find((v) => v.official && v.iso_639_1 === 'en') ||
    trailers.find((v) => v.official) ||
    trailers[0] ||
    youtube.find((v) => v.type === 'Teaser');
  if (!pick) return null;
  return { key: pick.key, name: pick.name || 'Trailer', url: `https://www.youtube.com/watch?v=${pick.key}`, official: Boolean(pick.official) };
}

function shapeMovie(json, region) {
  const director = (json.credits?.crew || []).find((c) => c.job === 'Director');
  const summary = {
    id: json.id,
    title: json.title,
    year: json.release_date ? Number(String(json.release_date).slice(0, 4)) : null,
    rating: json.vote_average ? Math.round(json.vote_average * 10) / 10 : null,
    runtime: json.runtime || null,
    genres: (json.genres || []).map((g) => g.name),
    director: director?.name || null,
    cast: (json.credits?.cast || []).slice(0, 6).map((c) => c.name),
    overview: json.overview || '',
    tagline: json.tagline || '',
    poster: IMG(json.poster_path, 'w500'),
    tmdbUrl: `https://www.themoviedb.org/movie/${json.id}`,
  };
  return {
    summary,
    id: json.id,
    title: json.title,
    originalTitle: json.original_title,
    tagline: json.tagline || '',
    overview: json.overview || '',
    status: json.status || null,
    releaseDate: json.release_date || null,
    runtime: json.runtime || null,
    rating: summary.rating,
    voteCount: json.vote_count ?? null,
    voteAverage: json.vote_average ?? null,
    genres: summary.genres,
    originalLanguage: json.original_language || null,
    spokenLanguages: (json.spoken_languages || []).map((l) => l.english_name || l.name),
    countries: (json.production_countries || []).map((c) => c.name),
    budget: json.budget || 0,
    revenue: json.revenue || 0,
    homepage: json.homepage || null,
    imdbId: json.imdb_id || null,
    poster: IMG(json.poster_path, 'w500'),
    backdrop: IMG(json.backdrop_path, 'w1280'),
    productionCompanies: (json.production_companies || []).slice(0, 6).map((c) => c.name),
    crew: shapeCrew(json.credits),
    cast: (json.credits?.cast || []).slice(0, 18).map((c) => ({
      id: c.id,
      name: c.name,
      character: c.character || null,
      profile: IMG(c.profile_path, 'w185'),
    })),
    watchProviders: json['watch/providers'] ? providerShape(json['watch/providers'], region) : null,
    // TMDB gives the trailer key and one watch-page link per film; it returns no
    // per-provider URLs, so those chips stay plain text rather than pointing
    // somewhere invented.
    trailer: pickTrailer(json.videos?.results),
    recommendations: (json.recommendations?.results || [])
      .filter((r) => r.poster_path)
      .slice(0, 12)
      .map((r) => ({
        id: r.id,
        title: r.title,
        year: r.release_date ? Number(String(r.release_date).slice(0, 4)) : null,
        rating: r.vote_average ? Math.round(r.vote_average * 10) / 10 : null,
        poster: IMG(r.poster_path, 'w342'),
        tmdbUrl: `https://www.themoviedb.org/movie/${r.id}`,
      })),
  };
}

/** Everything TMDB knows about one film. Null when no key is set or the call fails. */
export async function movieDetails(id, region = process.env.TMDB_REGION || 'IN') {
  if (!hasTmdb()) return null;
  const key = `movie:${id}:${region}`;
  const hit = cacheRead(detailCache, key, MOVIE_TTL_MS);
  if (hit !== undefined) return hit;
  try {
    const json = await tmdb(`/movie/${id}`, { append_to_response: 'credits,watch/providers,recommendations,videos' }, { timeoutMs: 9000 });
    const value = shapeMovie(json, region);
    detailCache.set(key, { at: Date.now(), value });
    return value;
  } catch {
    return null;
  }
}

function shapePerson(json) {
  // A person can work only in crew (a director, a composer) and have no cast
  // credits at all, so both lists feed the filmography. Cast wins when a film
  // appears in both, because the role a viewer recognises is the one on screen.
  const byFilm = new Map();
  for (const c of json.combined_credits?.cast || []) {
    if (!c.title || !c.poster_path || byFilm.has(c.id)) continue;
    byFilm.set(c.id, { ...c, role: c.character || null, credit: 'cast' });
  }
  for (const c of json.combined_credits?.crew || []) {
    if (!c.title || !c.poster_path || byFilm.has(c.id)) continue;
    byFilm.set(c.id, { ...c, role: c.job || null, credit: 'crew' });
  }
  const credits = [...byFilm.values()]
    // Newest first. Undated credits (announced or in production) go last rather
    // than sorting as the oldest thing the person ever did.
    .sort((a, b) => {
      const da = String(a.release_date || '');
      const db = String(b.release_date || '');
      if (!da && !db) return String(a.title).localeCompare(String(b.title));
      if (!da) return 1;
      if (!db) return -1;
      return db.localeCompare(da);
    })
    .slice(0, 120)
    .map((c) => ({
      id: c.id,
      title: c.title,
      role: c.role,
      credit: c.credit,
      year: c.release_date ? Number(String(c.release_date).slice(0, 4)) : null,
      rating: c.vote_average ? Math.round(c.vote_average * 10) / 10 : null,
      poster: IMG(c.poster_path, 'w185'),
      tmdbUrl: `https://www.themoviedb.org/movie/${c.id}`,
    }));
  return {
    id: json.id,
    name: json.name,
    biography: json.biography || '',
    knownFor: json.known_for_department || null,
    birthday: json.birthday || null,
    deathday: json.deathday || null,
    placeOfBirth: json.place_of_birth || null,
    gender: json.gender === 1 ? 'female' : json.gender === 2 ? 'male' : null,
    popularity: json.popularity ?? null,
    homepage: json.homepage || null,
    alsoKnownAs: (json.also_known_as || []).slice(0, 4),
    profile: IMG(json.profile_path, 'w342'),
    credits,
    crewCreditCount: (json.combined_credits?.crew || []).length,
    tmdbUrl: `https://www.themoviedb.org/person/${json.id}`,
  };
}

/** Person details plus their film credits, straight from TMDB. */
export async function personDetails(id) {
  if (!hasTmdb()) return null;
  const key = `person:${id}`;
  const hit = cacheRead(detailCache, key, PERSON_TTL_MS);
  if (hit !== undefined) return hit;
  try {
    const json = await tmdb(`/person/${id}`, { append_to_response: 'combined_credits' }, { timeoutMs: 9000 });
    const value = shapePerson(json);
    detailCache.set(key, { at: Date.now(), value });
    return value;
  } catch {
    return null;
  }
}


const searchCache = new Map();
const SEARCH_TTL_MS = 10 * 60 * 1000;

let genreTable = null;

/** TMDB genre ids -> names, fetched once and kept for the life of the instance. */
export async function genreNames() {
  if (genreTable) return genreTable;
  if (!hasTmdb()) return {};
  try {
    const json = await tmdb('/genre/movie/list');
    genreTable = Object.fromEntries((json.genres || []).map((g) => [g.id, g.name]));
    return genreTable;
  } catch {
    return {};
  }
}

function shapeSearchMovie(r, genres, indexedIds) {
  return {
    id: r.id,
    title: r.title,
    year: r.release_date ? Number(String(r.release_date).slice(0, 4)) : null,
    rating: r.vote_average ? Math.round(r.vote_average * 10) / 10 : null,
    runtime: null,
    genres: (r.genre_ids || []).map((id) => genres[id]).filter(Boolean),
    director: null,
    cast: [],
    overview: r.overview || '',
    tagline: '',
    poster: IMG(r.poster_path, 'w500'),
    tmdbUrl: `https://www.themoviedb.org/movie/${r.id}`,
    popularity: r.popularity ?? 0,
    votes: r.vote_count ?? 0,
    inIndex: indexedIds.has(String(r.id)),
  };
}

/**
 * Live TMDB search for films and people. This is deliberately separate from the
 * chat: the assistant still answers only from the local index, but the search box
 * can find anything TMDB knows, and the UI says which results are outside the
 * index so the two are never confused.
 */
export async function searchTmdb(query) {
  if (!hasTmdb() || !query) return { movies: [], people: [] };
  const key = `search:${query.toLowerCase()}`;
  const hit = cacheRead(searchCache, key, SEARCH_TTL_MS);
  if (hit !== undefined) return hit;
  const [genres, movieRes, personRes] = await Promise.all([
    genreNames(),
    tmdb('/search/movie', { query, include_adult: 'false', page: 1 }).catch(() => null),
    tmdb('/search/person', { query, include_adult: 'false', page: 1 }).catch(() => null),
  ]);
  const value = {
    movies: (movieRes?.results || []).slice(0, 20).map((r) => shapeSearchMovie(r, genres, new Set())),
    people: (personRes?.results || []).slice(0, 6).map((p) => ({
      id: p.id,
      name: p.name,
      profile: IMG(p.profile_path, 'w185'),
      knownFor: p.known_for_department || null,
      knownForTitles: (p.known_for || []).map((k) => k.title || k.name).filter(Boolean).slice(0, 3),
      tmdbUrl: `https://www.themoviedb.org/person/${p.id}`,
    })),
  };
  searchCache.set(key, { at: Date.now(), value });
  return value;
}


/**
 * Just-in-time film lookup: TMDB's own search, then that film's details.
 * Used when a question names a film the index does not carry, so the answer is
 * grounded in fetched fields rather than in whatever the model remembers.
 */
export async function resolveFilm(query) {
  if (!hasTmdb() || !query) return null;
  const key = `resolve:${String(query).toLowerCase()}`;
  const hit = cacheRead(detailCache, key, MOVIE_TTL_MS);
  if (hit !== undefined) return hit;
  try {
    const search = await tmdb('/search/movie', { query, include_adult: 'false', page: 1 });
    const best = (search.results || []).filter((r) => r.title).sort((a, b) => (b.popularity || 0) - (a.popularity || 0))[0];
    if (!best) return null;
    // Only what an answer needs. Asking for watch providers as well made this call
    // slow enough that it sometimes timed out, and a timeout here is a refusal to
    // the reader for a film TMDB had already found.
    const fetchDetails = () => tmdb(`/movie/${best.id}`, { append_to_response: 'credits,keywords,videos' });
    const details = await fetchDetails().catch(() => fetchDetails());
    const shaped = shapeMovie(details, process.env.TMDB_REGION || 'IN');
    // A corpus-shaped object so retrieval, citations and prompts treat a fetched
    // film exactly like an indexed one.
    const movie = {
      id: shaped.id,
      title: shaped.title,
      year: shaped.summary.year,
      releaseDate: shaped.releaseDate,
      runtime: shaped.runtime,
      rating: shaped.rating,
      votes: shaped.voteCount || 0,
      originalLanguage: shaped.originalLanguage || 'en',
      genres: shaped.genres,
      tagline: shaped.tagline,
      overview: shaped.overview,
      director: (details.credits?.crew || []).filter((c) => c.job === 'Director').map((c) => c.name).join(', ') || '',
      cast: (shaped.cast || []).slice(0, 6).map((c) => c.name),
      keywords: (details.keywords?.keywords || []).map((k) => k.name).slice(0, 10),
      posterPath: null,
      fetched: true,
    };
    detailCache.set(key, { at: Date.now(), value: movie });
    return movie;
  } catch {
    return null;
  }
}


/** A film fetched by id, for questions that come from a film page. */
export async function filmById(id) {
  if (!hasTmdb() || !id) return null;
  const details = await movieDetails(id, process.env.TMDB_REGION || 'IN');
  if (!details) return null;
  const hit = await tmdb(`/movie/${id}`, { append_to_response: 'credits,keywords' }).catch(() => null);
  return {
    id: details.id,
    title: details.title,
    year: details.summary.year,
    releaseDate: details.releaseDate,
    runtime: details.runtime,
    rating: details.rating,
    votes: details.voteCount || 0,
    originalLanguage: details.originalLanguage || 'en',
    genres: details.genres,
    tagline: details.tagline,
    overview: details.overview,
    director: (hit?.credits?.crew || []).filter((c) => c.job === 'Director').map((c) => c.name).join(', ') || '',
    cast: (details.cast || []).slice(0, 6).map((c) => c.name),
    keywords: (hit?.keywords?.keywords || []).map((k) => k.name).slice(0, 10),
    posterPath: null,
    fetched: true,
  };
}
