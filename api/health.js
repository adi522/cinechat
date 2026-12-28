import { getCorpus } from './_lib/corpus.js';
import { hasGroqKey, DEFAULT_MODEL } from './_lib/groq.js';
import { sendJson } from './_lib/http.js';

export default async function handler(req, res) {
  const corpus = getCorpus();
  return sendJson(res, 200, {
    ok: true,
    corpus: corpus.meta,
    generation: hasGroqKey() ? { mode: 'groq', model: DEFAULT_MODEL } : { mode: 'offline', model: null },
  });
}
