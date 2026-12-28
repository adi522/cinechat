import test from 'node:test';
import assert from 'node:assert/strict';
import moviesHandler from '../api/movies.js';
import movieHandler from '../api/movie.js';
import healthHandler from '../api/health.js';
import personHandler from '../api/person.js';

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

test('GET /api/movies?q= searches the index and marks every hit as indexed', async () => {
  const res = await call(moviesHandler, { url: '/api/movies?q=denis%20villeneuve' });
  assert.equal(res.statusCode, 200);
  const titles = res.body.movies.map((m) => m.title);
  assert.ok(titles.includes('Arrival') || titles.includes('Dune: Part Two'), 'the director query finds their films');
  assert.ok(res.body.movies.every((m) => m.inIndex === true), 'without a key every hit comes from the index');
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

// --- film detail page and person pages (TMDB at request time) --------------

function withTmdb(payload, fn) {
  const previous = process.env.TMDB_API_KEY;
  const realFetch = globalThis.fetch;
  process.env.TMDB_API_KEY = 'test-key';
  globalThis.fetch = async () => ({ ok: true, json: async () => payload });
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      globalThis.fetch = realFetch;
      if (previous === undefined) delete process.env.TMDB_API_KEY;
      else process.env.TMDB_API_KEY = previous;
    });
}

test('GET /api/person says plainly that person pages need a TMDB key', async () => {
  const previous = process.env.TMDB_API_KEY;
  delete process.env.TMDB_API_KEY;
  try {
    const res = await call(personHandler, { url: '/api/person?id=525' });
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.offline, true);
    assert.match(res.body.error, /TMDB key/);
  } finally {
    if (previous !== undefined) process.env.TMDB_API_KEY = previous;
  }
});

test('GET /api/person shapes TMDB person details and credits', async () => {
  const payload = {
    id: 525,
    name: 'Christopher Nolan',
    biography: 'British-American filmmaker.',
    birthday: '1970-07-30',
    place_of_birth: 'London, England, UK',
    known_for_department: 'Directing',
    profile_path: '/nolan.jpg',
    also_known_as: ['Chris Nolan'],
    combined_credits: {
      cast: [{ id: 27205, title: 'Inception', character: 'Director', release_date: '2010-07-15', vote_average: 8.4, poster_path: '/i.jpg' }],
      crew: [{ id: 27205, job: 'Director' }],
    },
  };
  await withTmdb(payload, async () => {
    const res = await call(personHandler, { url: '/api/person?id=525' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.person.name, 'Christopher Nolan');
    assert.equal(res.body.person.placeOfBirth, 'London, England, UK');
    assert.equal(res.body.person.credits[0].title, 'Inception');
    assert.ok(res.body.person.profile.startsWith('https://image.tmdb.org/t/p/'));
    assert.match(res.headers['Cache-Control'], /s-maxage/);
  });
});

test('GET /api/movie adds the full TMDB block, crew and TMDB recommendations', async () => {
  const payload = {
    id: 27205,
    title: 'Inception',
    original_title: 'Inception',
    tagline: 'Your mind is the scene of the crime.',
    overview: 'A thief who steals corporate secrets.',
    status: 'Released',
    release_date: '2010-07-15',
    runtime: 148,
    vote_average: 8.44,
    vote_count: 36000,
    genres: [{ name: 'Action' }, { name: 'Science Fiction' }],
    original_language: 'en',
    budget: 160000000,
    revenue: 836800000,
    imdb_id: 'tt1375666',
    poster_path: '/poster.jpg',
    backdrop_path: '/backdrop.jpg',
    production_companies: [{ name: 'Warner Bros.' }],
    credits: {
      cast: [{ id: 6193, name: 'Leonardo DiCaprio', character: 'Cobb', profile_path: '/leo.jpg' }],
      crew: [{ id: 525, name: 'Christopher Nolan', job: 'Director', profile_path: '/nolan.jpg' }],
    },
    'watch/providers': { results: { IN: { link: 'https://www.themoviedb.org/movie/27205/watch', flatrate: [{ provider_name: 'Netflix', logo_path: '/nf.jpg' }] } } },
    recommendations: { results: [{ id: 157336, title: 'Interstellar', release_date: '2014-11-05', vote_average: 8.4, poster_path: '/inter.jpg' }] },
  };
  await withTmdb(payload, async () => {
    const res = await call(movieHandler, { url: '/api/movie?id=27205' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.movie.title, 'Inception');
    assert.equal(res.body.tmdb.budget, 160000000);
    assert.equal(res.body.tmdb.voteCount, 36000);
    assert.ok(res.body.tmdb.crew.some((c) => c.job === 'Director' && c.name === 'Christopher Nolan'));
    assert.equal(res.body.tmdb.cast[0].id, 6193, 'cast ids drive the person links');
    assert.equal(res.body.similar[0].title, 'Interstellar');
    assert.equal(res.body.watchProviders.flatrate[0].name, 'Netflix');
    assert.equal(res.body.inIndex, true);
    assert.match(res.headers['Cache-Control'], /s-maxage/);
  });
});

test('GET /api/movie still serves the index entry when TMDB fails', async () => {
  const previous = process.env.TMDB_API_KEY;
  const realFetch = globalThis.fetch;
  process.env.TMDB_API_KEY = 'test-key';
  globalThis.fetch = async () => {
    throw new Error('network down');
  };
  try {
    // A different id from the cache-warming test above, so this really exercises
    // the failed lookup rather than a warm entry.
    const res = await call(movieHandler, { url: '/api/movie?id=157336' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.movie.title, 'Interstellar');
    assert.equal(res.body.tmdb, null);
    assert.ok(res.body.similar.length > 0, 'falls back to the index for similar films');
  } finally {
    globalThis.fetch = realFetch;
    if (previous === undefined) delete process.env.TMDB_API_KEY;
    else process.env.TMDB_API_KEY = previous;
  }
});

test('a person with only crew credits still gets a filmography', async () => {
  const payload = {
    id: 964826,
    name: 'Chava Cartas',
    known_for_department: 'Directing',
    combined_credits: {
      cast: [],
      crew: [{ id: 1621552, title: 'Facing El Chapo', job: 'Director', release_date: '2026-08-21', vote_average: 8.7, poster_path: '/f.jpg' }],
    },
  };
  await withTmdb(payload, async () => {
    const res = await call(personHandler, { url: '/api/person?id=964826' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.person.credits.length, 1);
    assert.equal(res.body.person.credits[0].title, 'Facing El Chapo');
    assert.equal(res.body.person.credits[0].role, 'Director');
    assert.equal(res.body.person.credits[0].credit, 'crew');
  });
});

test('search reaches TMDB, keeps index hits first, and marks what is outside the index', async () => {
  const previous = process.env.TMDB_API_KEY;
  const realFetch = globalThis.fetch;
  process.env.TMDB_API_KEY = 'test-key';
  globalThis.fetch = async (url) => {
    const u = String(url);
    const body = u.includes('/genre/movie/list')
      ? { genres: [{ id: 878, name: 'Science Fiction' }, { id: 53, name: 'Thriller' }] }
      : u.includes('/search/movie')
        ? {
            results: [
              { id: 12345, title: 'Some Obscure Film', release_date: '2025-03-01', vote_average: 7.2, genre_ids: [53], poster_path: '/x.jpg', popularity: 90, vote_count: 500 },
              { id: 27205, title: 'Inception', release_date: '2010-07-15', vote_average: 8.4, genre_ids: [878], poster_path: '/i.jpg', popularity: 80, vote_count: 30000 },
            ],
          }
        : u.includes('/search/person')
          ? { results: [{ id: 525, name: 'Christopher Nolan', known_for_department: 'Directing', known_for: [{ title: 'Inception' }], profile_path: '/n.jpg' }] }
          : {};
    return { ok: true, json: async () => body };
  };
  try {
    const res = await call(moviesHandler, { url: '/api/movies?q=inception' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.source, 'tmdb+index');
    assert.equal(res.body.movies[0].title, 'Inception', 'index hits come first');
    assert.equal(res.body.movies[0].inIndex, true);
    const outside = res.body.movies.filter((m) => !m.inIndex);
    assert.ok(outside.some((m) => m.title === 'Some Obscure Film'), 'a TMDB-only film is still returned');
    assert.equal(res.body.outsideIndex, outside.length);
    assert.equal(res.body.people[0].name, 'Christopher Nolan');
    assert.ok(res.body.people[0].tmdbUrl.includes('/person/525'));

    // filters apply to the TMDB results too, not just the index
    const byGenre = await call(moviesHandler, { url: '/api/movies?q=inception&genre=Thriller' });
    assert.ok(byGenre.body.movies.every((m) => (m.genres || []).includes('Thriller')));
    assert.ok(byGenre.body.movies.some((m) => m.title === 'Some Obscure Film'));

    const byRating = await call(moviesHandler, { url: '/api/movies?q=inception&minRating=8' });
    assert.ok(byRating.body.movies.every((m) => (m.rating || 0) >= 8));
    assert.ok(!byRating.body.movies.some((m) => m.title === 'Some Obscure Film'));

    const byYear = await call(moviesHandler, { url: '/api/movies?q=inception&yearFrom=2020' });
    assert.ok(byYear.body.movies.every((m) => (m.year || 0) >= 2020));
    assert.ok(byYear.body.movies.some((m) => m.title === 'Some Obscure Film'));
  } finally {
    globalThis.fetch = realFetch;
    if (previous === undefined) delete process.env.TMDB_API_KEY;
    else process.env.TMDB_API_KEY = previous;
  }
});

test('search without a TMDB key still returns index results and says so', async () => {
  const previous = process.env.TMDB_API_KEY;
  delete process.env.TMDB_API_KEY;
  try {
    const res = await call(moviesHandler, { url: '/api/movies?q=inception' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.source, 'index');
    assert.equal(res.body.outsideIndex, 0);
    assert.ok(res.body.movies.length > 0);
    assert.ok(res.body.movies.every((m) => m.inIndex === true));
  } finally {
    if (previous !== undefined) process.env.TMDB_API_KEY = previous;
  }
});
