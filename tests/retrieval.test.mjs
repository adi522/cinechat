import test from 'node:test';
import assert from 'node:assert/strict';
import { getCorpus, retrieve, aggregateIntent, aggregateSlice } from '../api/_lib/corpus.js';

const corpus = getCorpus();

test('the index is built from the committed corpus', () => {
  assert.ok(corpus.movies.length >= 16, 'expected at least the 16 fixture films');
  assert.equal(corpus.index.N, corpus.movies.length);
  assert.ok(corpus.index.avgdl > 0);
});

test('BM25 puts the obvious film first', () => {
  assert.equal(retrieve('dream heist').results[0].movie.title, 'Inception');
  assert.equal(retrieve('a simulation run by machines').results[0].movie.title, 'The Matrix');
  assert.equal(retrieve('the joker in gotham').results[0].movie.title, 'The Dark Knight');
});

test('a person query finds their films', () => {
  const titles = retrieve('movies by Denis Villeneuve', { limit: 4 }).results.map((r) => r.movie.title);
  assert.deepEqual(titles.sort(), ['Arrival', 'Dune: Part Two']);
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

test('a common word that appears in every overview is not a specific hit', () => {
  // "world" shows up in several overviews but identifies no film.
  const { results } = retrieve('who won the world cup in 1998');
  assert.ok(results.length === 0 || results[0].specific === false);
});

test('aggregate questions get a computed slice, not BM25 noise', () => {
  const intent = aggregateIntent('Which film is rated highest?');
  assert.deepEqual(intent, { metric: 'rating', dir: 'desc' });
  const slice = aggregateSlice(intent, 3);
  assert.equal(slice[0].movie.title, 'The Godfather');
  assert.ok(slice[0].movie.rating >= slice[1].movie.rating);
});

test('retrieval trims the long tail', () => {
  const { results } = retrieve('the plot of a movie about dreams', { limit: 8 });
  assert.equal(results.length, 1);
  assert.equal(results[0].movie.title, 'Inception');
});
