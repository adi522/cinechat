#!/usr/bin/env node
/**
 * Refreshes data/corpus/tmdb.json, the committed corpus the build reads.
 *
 *   TMDB_API_KEY=... node scripts/fetch-corpus.mjs
 *
 * Pulls several pages of popular, top rated, trending and now playing, plus each
 * genre's most popular films, then one detail call per film for credits,
 * keywords and runtime. Takes a few minutes and is deliberately not part of the
 * build: a Vercel build should never depend on that many network calls.
 */
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { collectIds, fetchDetails, tmdbClient } from '../api/_lib/corpus-pull.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'data/corpus/tmdb.json');
const key = (process.env.TMDB_API_KEY || process.env.TMDB_READ_TOKEN || '').trim();
if (!key) {
  console.error('Set TMDB_API_KEY (v3 key or v4 read token) and run again.');
  process.exit(1);
}

const tmdb = tmdbClient(key);
const { rows, ids } = await collectIds(tmdb);
console.log(`Collecting ${ids.length} films from TMDB...`);
const movies = await fetchDetails(tmdb, ids, { concurrency: 20 });
const kept = new Set(movies.map((m) => m.id));
const trimmedRows = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v.filter((id) => kept.has(id))]));
const artifact = {
  builtAt: new Date().toISOString(),
  source: 'tmdb',
  pulledVia: 'scripts/fetch-corpus.mjs',
  rows: trimmedRows,
  movies,
};
await writeFile(OUT, JSON.stringify(artifact));
console.log(`Wrote ${movies.length} films to ${path.relative(ROOT, OUT)} (rows: ${Object.entries(trimmedRows).map(([k, v]) => `${k} ${v.length}`).join(', ')}).`);
