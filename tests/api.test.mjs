import test from 'node:test';
import assert from 'node:assert/strict';
import moviesHandler from '../api/movies.js';
import movieHandler from '../api/movie.js';
import healthHandler from '../api/health.js';

/** Minimal req/res so the handlers can be exercised without a server. */
function call(handler, { url = '/', method = 'GET' } = {}) {
  const req = { url, method, body: undefined };
  const out = { headers: {}, body: null };
  const res = {
    statusCode: 0,
    setHeader: (k, v) => (out.headers[k] = v),
    end: (payload) => {
      out.body = payload ? JSON.parse(payload) : null;
    },
  };
  return handler(req, res).then(() => ({ statusCode: res.statusCode, headers: out.headers, body: out.body }));
}

test('GET /api/movies returns the catalogue sorted by popularity', async () => {
  const res = await call(moviesHandler, { url: '/api/movies?limit=5' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.movies.length, 5);
  assert.ok(res.body.total >= 16);
  assert.ok(res.body.movies[0].tmdbUrl.startsWith('https://www.themoviedb.org/movie/'));
});

test('GET /api/movies?row= returns a TMDB row in order', async () => {
  const res = await call(moviesHandler, { url: '/api/movies?row=topRated&limit=3' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.row, 'topRated');
  const ratings = res.body.movies.map((m) => m.rating);
  assert.deepEqual(ratings, [...ratings].sort((a, b) => b - a));
});

test('GET /api/movies applies genre, year and rating filters', async () => {
  const res = await call(moviesHandler, { url: '/api/movies?genre=Comedy&minRating=8&yearFrom=2010' });
  assert.equal(res.statusCode, 200);
  for (const m of res.body.movies) {
    assert.ok(m.genres.includes('Comedy'));
    assert.ok(m.rating >= 8);
    assert.ok(m.year >= 2010);
  }
  assert.ok(res.body.movies.length >= 1);
});

test('GET /api/movies?q= still uses the index', async () => {
  const res = await call(moviesHandler, { url: '/api/movies?q=denis%20villeneuve' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.movies.map((m) => m.title).sort(), ['Arrival', 'Dune: Part Two']);
});

test('GET /api/movie returns similar films and a null provider block without a key', async () => {
  const previous = process.env.TMDB_API_KEY;
  delete process.env.TMDB_API_KEY;
  try {
    const res = await call(movieHandler, { url: '/api/movie?id=27205' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.movie.title, 'Inception');
    assert.ok(res.body.similar.length > 0);
    assert.ok(!res.body.similar.some((m) => m.id === 27205), 'a film is not similar to itself');
    assert.equal(res.body.watchProviders, null, 'no key means no provider data, not a guess');
  } finally {
    if (previous !== undefined) process.env.TMDB_API_KEY = previous;
  }
});

test('GET /api/movie 404s for a film outside the index', async () => {
  const res = await call(movieHandler, { url: '/api/movie?id=999999' });
  assert.equal(res.statusCode, 404);
});

test('GET /api/health reports corpus rows and generation mode', async () => {
  const res = await call(healthHandler, { url: '/api/health' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  assert.ok(res.body.corpus.docCount >= 16);
  assert.ok(res.body.corpus.rows.trending > 0);
  assert.equal(typeof res.body.generation.mode, 'string');
});

test('non-GET methods are rejected', async () => {
  const res = await call(moviesHandler, { url: '/api/movies', method: 'POST' });
  assert.equal(res.statusCode, 405);
});
