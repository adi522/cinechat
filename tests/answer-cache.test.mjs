import test from 'node:test';
import assert from 'node:assert/strict';
import { isShareable, normaliseQuestion, sharedKey } from '../api/_lib/answer-cache.js';

test('the same question from two people produces the same key', () => {
  const a = sharedKey({ messages: [{ role: 'user', content: 'Who directed Inception?' }] });
  const b = sharedKey({ messages: [{ role: 'user', content: '  who directed   inception  ' }] });
  assert.equal(a, b);
});

test('a follow-up is not the same question asked cold', () => {
  const cold = sharedKey({ messages: [{ role: 'user', content: 'who directed it?' }] });
  const followUp = sharedKey({
    messages: [
      { role: 'user', content: 'Tell me about Inception' },
      { role: 'assistant', content: 'Inception (2010)...' },
      { role: 'user', content: 'who directed it?' },
    ],
  });
  assert.notEqual(cold, followUp);
});

test('the catalogue version and locale are part of the key', () => {
  const base = sharedKey({ messages: [{ role: 'user', content: 'sci fi' }] });
  assert.notEqual(base, sharedKey({ messages: [{ role: 'user', content: 'sci fi' }], catalogueVersion: 'other' }));
  assert.notEqual(base, sharedKey({ messages: [{ role: 'user', content: 'sci fi' }], locale: 'US' }));
});

test('only model answers and refusals are shared, never a degraded answer', () => {
  assert.equal(isShareable({ mode: 'live', answer: 'Inception was directed by Christopher Nolan.' }), true);
  assert.equal(isShareable({ mode: 'blocked', answer: 'I can only answer questions about films.' }), true);
  assert.equal(isShareable({ mode: 'offline-fallback', answer: 'Inception was directed by Christopher Nolan.' }), false);
  assert.equal(isShareable({ mode: 'offline', answer: 'Inception...' }), false);
  assert.equal(isShareable({ mode: 'live', answer: '   ' }), false);
});

test('normalising strips case, spacing and trailing punctuation', () => {
  assert.equal(normaliseQuestion('  Who Directed   Inception?!  '), 'who directed inception');
});
