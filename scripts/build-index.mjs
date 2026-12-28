#!/usr/bin/env node
/**
 * Builds the corpus that both the browser and the chat assistant read from.
 *
 *   TMDB_API_KEY unset  -> the committed fixture (16 hand-checked films)
 *   TMDB_API_KEY set    -> ~100 films pulled from TMDB (popular + top rated + now playing)
 *
 * Either shape of key works: a v3 API key (sent as ?api_key=) or a v4 read
 * access token (sent as a bearer token). Output is written to
 * api/_lib/corpus.generated.js so the serverless functions bundle it.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'api/_lib/corpus.generated.js');
const FIXTURE = path.join(ROOT, 'data/fixture/movies.json');
// A committed pull of a few thousand TMDB films. Preferred over a live pull so a
// Vercel build never spends minutes on the network; refresh it with
// scripts/fetch-corpus.mjs.
const ARTIFACT = path.join(ROOT, 'data/corpus/tmdb.json');
const MAX_MOVIES = Number(process.env.CORPUS_SIZE || 100);

const rawKey = (process.env.TMDB_API_KEY || process.env.TMDB_READ_TOKEN || '').trim();
const isBearer = rawKey.startsWith('eyJ') || rawKey.length > 60;

function tmdbUrl(pathname, params = {}) {
  const url = new URL(`https://api.themoviedb.org/3${pathname}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (rawKey && !isBearer) url.searchParams.set('api_key', rawKey);
  return url;
}

async function tmdb(pathname, params) {
  const res = await fetch(tmdbUrl(pathname, params), {
    headers: isBearer ? { Authorization: `Bearer ${rawKey}`, accept: 'application/json' } : { accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`TMDB ${pathname} -> ${res.status} ${body.slice(0, 160)}`);
  }
  return res.json();
}

function toMovie(d) {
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

const ROW_SOURCES = {
  trending: ['/trending/movie/week', 1],
  nowPlaying: ['/movie/now_playing', 1],
  topRated: ['/movie/top_rated', 1],
  popular: ['/movie/popular', 1],
};

async function fromTmdb() {
  const rows = {};
  const ids = [];
  for (const [name, [path, page]] of Object.entries(ROW_SOURCES)) {
    try {
      const data = await tmdb(path, { page, region: 'US' });
      const list = (data.results || []).filter((m) => !m.adult);
      rows[name] = list.map((m) => m.id);
      for (const m of list) if (!ids.includes(m.id)) ids.push(m.id);
    } catch (err) {
      console.warn(`  row ${name} unavailable: ${err.message}`);
      rows[name] = [];
    }
  }
  // A couple more pages of popular/top rated widens the chat corpus beyond the rows.
  for (const path of ['/movie/popular', '/movie/top_rated']) {
    for (const page of [2, 3]) {
      try {
        const data = await tmdb(path, { page, region: 'US' });
        for (const m of data.results || []) if (!m.adult && !ids.includes(m.id)) ids.push(m.id);
      } catch (err) {
        console.warn(`  ${path} page ${page} unavailable: ${err.message}`);
      }
    }
  }
  const wanted = ids.slice(0, MAX_MOVIES);
  const movies = [];
  for (let i = 0; i < wanted.length; i += 8) {
    const batch = wanted.slice(i, i + 8);
    const details = await Promise.all(
      batch.map((id) => tmdb(`/movie/${id}`, { append_to_response: 'credits,keywords' }).catch((err) => {
        console.warn(`  skip ${id}: ${err.message}`);
        return null;
      }))
    );
    for (const d of details) {
      if (!d || !d.title || !d.overview) continue;
      movies.push(toMovie(d));
    }
  }
  const kept = new Set(movies.map((m) => m.id));
  for (const name of Object.keys(rows)) rows[name] = rows[name].filter((id) => kept.has(id));
  return { movies, rows };
}

/** Rows for the offline fixture, derived from what the fixture already has. */
function fixtureRows(movies) {
  const by = (fn) => [...movies].sort(fn).map((m) => m.id);
  return {
    trending: by((a, b) => (b.votes || 0) - (a.votes || 0)).slice(0, 10),
    nowPlaying: by((a, b) => (b.year || 0) - (a.year || 0)).slice(0, 10),
    topRated: by((a, b) => (b.rating || 0) - (a.rating || 0)).slice(0, 10),
    popular: by((a, b) => (b.votes || 0) - (a.votes || 0)).slice(0, 10),
  };
}

async function readArtifact() {
  try {
    const parsed = JSON.parse(await readFile(ARTIFACT, 'utf8'));
    if (Array.isArray(parsed.movies) && parsed.movies.length > 100) return parsed;
    return null;
  } catch {
    return null;
  }
}

async function main() {
  let movies = [];
  let rows = {};
  let source = 'fixture';
  const artifact = await readArtifact();
  if (artifact) {
    movies = artifact.movies;
    rows = artifact.rows || {};
    source = artifact.source || 'tmdb';
    console.log(`Using the committed TMDB corpus: ${movies.length} films (pulled ${artifact.builtAt}).`);
  } else if (rawKey) {
    try {
      console.log(`Building corpus from TMDB (${isBearer ? 'v4 read token' : 'v3 api key'})...`);
      const built = await fromTmdb();
      movies = built.movies;
      rows = built.rows;
      if (movies.length >= 10) source = 'tmdb';
      else console.warn('TMDB returned too few usable movies, falling back to the fixture.');
    } catch (err) {
      console.warn(`TMDB build failed (${err.message}); falling back to the fixture so the build still works.`);
    }
  }
  if (source === 'fixture') {
    movies = JSON.parse(await readFile(FIXTURE, 'utf8'));
    rows = fixtureRows(movies);
  }

  const header = `// GENERATED by scripts/build-index.mjs - do not edit by hand.
// Rebuild with: npm run build:index   (set TMDB_API_KEY to index live TMDB data)
`;
  await writeFile(
    OUT,
    `${header}export default ${JSON.stringify({ builtAt: new Date().toISOString(), source, rows, movies }, null, 2)};\n`,
    'utf8'
  );
  const rowSummary = Object.entries(rows).map(([k, v]) => `${k}:${v.length}`).join(' ');
  console.log(`Wrote ${movies.length} movies (source: ${source}, rows ${rowSummary}) to ${path.relative(ROOT, OUT)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
