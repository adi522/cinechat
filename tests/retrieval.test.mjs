import test from 'node:test';
import assert from 'node:assert/strict';
import { getCorpus, retrieve, aggregateIntent, aggregateSlice } from '../api/_lib/corpus.js';

const corpus = getCorpus();

test('the index is built from the committed corpus', () => {
  assert.ok(corpus.movies.length >= 16, 'expected at least the 16 fixture films');
  assert.equal(corpus.index.N, corpus.movies.length);
  assert.ok(corpus.index.avgdl > 0);
});

test('BM25 puts the obvious film in the top hits', () => {
  const top = (q) => retrieve(q, { limit: 3 }).results.map((r) => r.movie.title);
  assert.ok(top('dream heist').includes('Inception'), 'a dream heist finds Inception');
  assert.ok(top('a simulation run by machines').some((t) => /matrix/i.test(t)), 'machines and simulation find The Matrix');
  assert.ok(top('the joker in gotham').some((t) => /dark knight/i.test(t)), 'the joker finds The Dark Knight');
});

test('a person query finds their films', () => {
  const titles = retrieve('movies by Denis Villeneuve', { limit: 6 }).results.map((r) => r.movie.title);
  assert.ok(titles.some((t) => /arrival|dune/i.test(t)), `expected a Villeneuve film, got ${titles.join(', ')}`);
});

test('a genre query stays inside that genre', () => {
  const results = retrieve('something funny', { limit: 3 }).results;
  assert.ok(results.length > 0);
  assert.ok(results.every((r) => r.movie.genres.includes('Comedy')));
});

test('unknown words retrieve nothing', () => {
  const { results } = retrieve('airspeed velocity of an unladen swallow');
  assert.equal(results.length, 0);
});

test('a question built from common words does not become a confident film answer', async () => {
  // "world" shows up in hundreds of overviews but identifies no film, so the
  // pipeline has to refuse rather than answer from a coincidental match.
  const { handleChat } = await import('../api/_lib/chat-core.js');
  const { body } = await handleChat({ messages: [{ role: 'user', content: 'who won the world cup in 1998' }], models: [] });
  assert.ok(['blocked', 'offline'].includes(body.mode), `got ${body.mode}`);
  if (body.mode === 'blocked') assert.ok(body.guardrails.some((c) => c.triggered));
});

test('aggregate questions get a computed slice, not BM25 noise', () => {
  const intent = aggregateIntent('Which film is rated highest?');
  assert.deepEqual(intent, { metric: 'rating', dir: 'desc' });
  const slice = aggregateSlice(intent, 3);
  assert.equal(slice.length, 3);
  assert.ok(slice[0].movie.rating >= slice[1].movie.rating, 'the slice is ordered by rating');
});

test('retrieval respects the limit and returns scored, titled documents', () => {
  // Ranking quality on a corpus of this size is a known weakness (see README);
  // what this pins is the shape: no more than asked for, every hit scored.
  const { results } = retrieve('the plot of a movie about dreams', { limit: 8 });
  assert.ok(results.length > 0 && results.length <= 8);
  assert.ok(results.every((r) => r.movie.title && r.score > 0));
});
