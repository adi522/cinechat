/**
 * The committed film vectors, decoded once per instance.
 *
 * Stored as int8 with one scale per film: 1,024 dimensions at one byte each is
 * ~1.5MB for the whole corpus instead of tens of megabytes of floats, and the
 * cosine ranking is unaffected at this precision.
 */
import generated from './vectors.generated.js';
import { cosine } from './embeddings.js';

let cache = null;

export function hasVectors() {
  return Boolean(generated && Array.isArray(generated.ids) && generated.ids.length);
}

export function vectorMeta() {
  return { model: generated?.model || null, dims: generated?.dims || 0, count: generated?.ids?.length || 0, builtAt: generated?.builtAt || null };
}

/** Decode an int8 artifact into id -> Float32Array. Exported so it can be tested. */
export function decodeVectors(artifact) {
  const dims = artifact.dims;
  const scales = artifact.scales || [];
  const bytes = Buffer.from(artifact.data || '', 'base64');
  const byId = new Map();
  artifact.ids.forEach((id, row) => {
    const vector = new Float32Array(dims);
    const scale = scales[row] || 1;
    for (let i = 0; i < dims; i++) vector[i] = (bytes[row * dims + i] - 128) * scale;
    byId.set(String(id), vector);
  });
  return byId;
}

function load() {
  if (cache) return cache;
  cache = { byId: decodeVectors(generated), dims: generated.dims };
  return cache;
}

/** Cosine similarity of the query against every film, as id -> score. */
export function similarities(queryVector) {
  const { byId } = load();
  const out = new Map();
  for (const [id, vector] of byId) out.set(id, cosine(queryVector, vector));
  return out;
}
