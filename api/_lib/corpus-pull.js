/**
 * Pulling a real corpus out of TMDB.
 *
 * The lists alone are thin, so this walks several pages of popular, top rated,
 * trending and now playing, then two pages of each genre's most popular films.
 * Details (credits, keywords, runtime) come one call per film with
 * append_to_response, at a bounded concurrency so TMDB's rate limit is respected.
 *
 * The result is committed as data/corpus/tmdb.json so a Vercel build never has to
 * spend minutes on the network; scripts/fetch-corpus.mjs refreshes that file.
 */
const BASE = 'https://api.themoviedb.org/3';

export function tmdbClient(key) {
  const raw = String(key || '').trim();
  const isBearer = raw.startsWith('eyJ') || raw.length > 60;
  return async function tmdb(pathname, params = {}) {
    const url = new URL(`${BASE}${pathname}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    if (!isBearer) url.searchParams.set('api_key', raw);
    const res = await fetch(url, {
      headers: isBearer ? { Authorization: `Bearer ${raw}`, accept: 'application/json' } : { accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`TMDB ${pathname} -> ${res.status}`);
    return res.json();
  };
}

const LIST_PAGES = [
  ['trending', '/trending/movie/week', 5],
  ['nowPlaying', '/movie/now_playing', 5],
  ['topRated', '/movie/top_rated', 20],
  ['popular', '/movie/popular', 20],
];

const GENRE_PAGES = 5;

/** Row lists plus a deduped id list, in the order the rows are read. */
export async function collectIds(tmdb) {
  const rows = {};
  const ids = [];
  const seen = new Set();
  for (const [name, path, pages] of LIST_PAGES) {
    rows[name] = [];
    for (let page = 1; page <= pages; page++) {
      try {
        const data = await tmdb(path, { page, region: 'US' });
        for (const m of data.results || []) {
          if (m.adult || seen.has(m.id)) continue;
          seen.add(m.id);
          ids.push(m.id);
          rows[name].push(m.id);
        }
      } catch {
        break;
      }
    }
  }
  try {
    const { genres } = await tmdb('/genre/movie/list');
    for (const genre of genres || []) {
      for (let page = 1; page <= GENRE_PAGES; page++) {
        try {
          const data = await tmdb('/discover/movie', { with_genres: genre.id, sort_by: 'popularity.desc', page, include_adult: 'false', 'vote_count.gte': 50 });
          for (const m of data.results || []) {
            if (m.adult || seen.has(m.id)) continue;
            seen.add(m.id);
            ids.push(m.id);
          }
        } catch {
          break;
        }
      }
    }
  } catch {
    // genre discovery is a bonus: the row lists alone still make a corpus
  }
  return { rows, ids };
}

export function toMovie(d) {
  return {
    id: d.id,
    title: d.title,
    year: Number(String(d.release_date || '').slice(0, 4)) || null,
    releaseDate: d.release_date || null,
    runtime: d.runtime || null,
    rating: d.vote_average ? Number(d.vote_average.toFixed(1)) : null,
    votes: d.vote_count || 0,
    originalLanguage: d.original_language || 'en',
    genres: (d.genres || []).map((g) => g.name),
    tagline: d.tagline || '',
    overview: d.overview || '',
    director: (d.credits?.crew || []).find((c) => c.job === 'Director')?.name || '',
    cast: (d.credits?.cast || []).slice(0, 6).map((c) => c.name),
    keywords: (d.keywords?.keywords || []).map((k) => k.name).slice(0, 10),
    posterPath: d.poster_path || null,
  };
}

/** Detail calls for a slice of ids, at a concurrency TMDB is happy with. */
export async function fetchDetails(tmdb, ids, { concurrency = 20 } = {}) {
  const movies = [];
  for (let i = 0; i < ids.length; i += concurrency) {
    const batch = ids.slice(i, i + concurrency);
    const details = await Promise.all(
      batch.map((id) => tmdb(`/movie/${id}`, { append_to_response: 'credits,keywords' }).catch(() => null))
    );
    for (const d of details) {
      if (!d || !d.title || !d.overview) continue;
      movies.push(toMovie(d));
    }
  }
  return movies;
}
