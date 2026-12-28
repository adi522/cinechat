import { getCorpus } from './_lib/corpus.js';
import { describeGeneration, createGenerationChain } from './_lib/providers.js';
import { sendJson } from './_lib/http.js';

export default async function handler(req, res) {
  const corpus = getCorpus();
  return sendJson(res, 200, {
    ok: true,
    corpus: corpus.meta,
    generation: {
      ...(await describeGeneration()),
      fallbackProviders: createGenerationChain().map((g) => g.provider).slice(1),
    },
  });
}
