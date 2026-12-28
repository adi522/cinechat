/**
 * The paths that need TMDB (a film outside the index, a genre or language the
 * index does not carry) are exercised here against a stubbed TMDB, so the
 * behaviour is tested without a key and without the network.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.TMDB_API_KEY = 'test-key';
process.env.TMDB_REGION = 'IN';

const FILMS = {
  9001: {
    id: 9001, title: 'Court', original_language: 'mr', release_date: '2014-04-17',
    vote_average: 7.6, vote_count: 420, runtime: 116, overview: 'A folk singer is accused of abetting a suicide.',
    tagline: 'A courtroom drama in Mumbai.', genres: [{ id: 18, name: 'Drama' }],
    credits: { crew: [{ job: 'Director', name: 'Chaitanya Tamhane' }], cast: [{ id: 1, name: 'Vira Sathidar', character: 'Narayan Kamble' }] },
    keywords: { keywords: [{ name: 'courtroom' }] },
  },
  9002: {
    id: 9002, title: 'Sairat', original_language: 'mr', release_date: '2016-04-29',
    vote_average: 7.9, vote_count: 610, runtime: 174, overview: 'Two students fall in love across caste lines.',
    tagline: '', genres: [{ id: 10749, name: 'Romance' }, { id: 18, name: 'Drama' }],
    credits: { crew: [{ job: 'Director', name: 'Nagraj Manjule' }], cast: [{ id: 2, name: 'Rinku Rajguru', character: 'Archi' }] },
    keywords: { keywords: [{ name: 'caste' }] },
  },
};

globalThis.fetch = async (url) => {
  const u = String(url);
  const json = (value) => ({ ok: true, status: 200, json: async () => value });
  if (u.includes('/genre/movie/list')) {
    return json({ genres: [{ id: 18, name: 'Drama' }, { id: 35, name: 'Comedy' }, { id: 10749, name: 'Romance' }] });
  }
  if (u.includes('/discover/movie')) return json({ results: [{ id: 9001, title: 'Court' }, { id: 9002, title: 'Sairat' }] });
  if (u.includes('/search/movie')) return json({ results: [{ id: 9001, title: 'Court', popularity: 12 }] });
  const idMatch = u.match(/\/movie\/(\d+)/);
  if (idMatch && FILMS[idMatch[1]]) {
    const film = FILMS[idMatch[1]];
    return json({ ...film, videos: { results: [] }, recommendations: { results: [] }, 'watch/providers': { results: {} } });
  }
  if (u.includes('/watch/providers')) return json({ results: {} });
  return json({ results: [] });
};

const { discoverFilms } = await import('../api/_lib/tmdb.js');
const { handleChat } = await import('../api/_lib/chat-core.js');

test('a language the index does not carry is fetched live from TMDB', async () => {
  const films = await discoverFilms({ genres: [], language: 'mr' });
  assert.ok(films.length >= 2);
  assert.equal(films[0].originalLanguage, 'mr');
  assert.ok(films[0].director, 'the fetched film carries its director');
});

test('"marathi movie" answers from the live widening instead of refusing', async () => {
  const { body } = await handleChat({ messages: [{ role: 'user', content: 'marathi movie' }], models: [] });
  assert.notEqual(body.mode, 'blocked');
  assert.equal(body.retrieval.mode, 'discover');
  assert.ok(body.retrieval.docs.length >= 2);
  assert.match(body.answer, /\[\[m:900[12]\]\]/);
});

test('a film outside the index is resolved live and cited', async () => {
  const { body } = await handleChat({ messages: [{ role: 'user', content: 'Tell me about Court' }], models: [] });
  assert.notEqual(body.mode, 'blocked');
  assert.ok(['jit', 'bm25'].includes(body.retrieval.mode));
  assert.match(body.answer, /Court|Chaitanya Tamhane/);
});
