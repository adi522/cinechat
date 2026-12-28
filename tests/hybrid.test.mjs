import test from 'node:test';
import assert from 'node:assert/strict';
import { blendScores, hybridRetrieve, HYBRID_VECTOR_WEIGHT } from '../api/_lib/corpus.js';
import { decodeVectors, hasVectors } from '../api/_lib/vectors.js';
import { cosine } from '../api/_lib/embeddings.js';

const film = (id, title) => ({ id, title, year: 2010, rating: 8, genres: ['Science Fiction'], director: 'X', cast: [], overview: '' });

test('the blend lets a strong semantic match beat a literal title match', () => {
  const candidates = new Map([
    ['1', { movie: film(1, 'Robot Dreams'), bm: 1, cos: 0.12, specific: true }],
    ['2', { movie: film(2, 'Inception'), bm: 0.2, cos: 0.82, specific: false }],
  ]);
  const ranked = blendScores(candidates, { limit: 2 });
  assert.equal(ranked[0].movie.title, 'Inception');
  assert.equal(ranked[0].specific, true, 'a semantic match identifies a film');
  assert.ok(Math.abs(ranked[0].score - (HYBRID_VECTOR_WEIGHT * 0.82 + (1 - HYBRID_VECTOR_WEIGHT) * 0.2)) < 1e-9);
});

test('without vectors retrieval is exactly the BM25 result', async () => {
  assert.equal(hasVectors(), false, 'the committed artifact is empty until vectors are built');
  const result = await hybridRetrieve('a movie about dreams');
  assert.equal(result.mode, 'bm25');
  assert.ok(result.results.length > 0);
  assert.ok(result.results.every((r) => typeof r.score === 'number'));
});

test('int8 decoding round-trips a known vector', () => {
  const vectors = [
    [0.5, -0.25, 1],
    [-1, 0, 0.5],
  ];
  const scales = vectors.map((v) => Math.max(...v.map(Math.abs)) / 127);
  const bytes = Buffer.alloc(vectors.length * 3);
  vectors.forEach((v, row) => v.forEach((x, i) => {
    bytes[row * 3 + i] = Math.max(-127, Math.min(127, Math.round(x / scales[row]))) + 128;
  }));
  const decoded = decodeVectors({ dims: 3, ids: [10, 20], scales, data: bytes.toString('base64') });
  const a = decoded.get('10');
  const b = decoded.get('20');
  assert.ok(Math.abs(a[2] - 1) < 0.02);
  assert.ok(Math.abs(b[0] + 1) < 0.02);
  assert.ok(cosine(a, a) > 0.999);
  assert.ok(cosine(a, b) < 0.5);
});
