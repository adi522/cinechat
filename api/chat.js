import { handleChat } from './_lib/chat-core.js';
import { createGenerationChain } from './_lib/providers.js';
import { readJsonBody, sendJson } from './_lib/http.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return sendJson(res, 204, {});
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Use POST with {"messages":[...]}' });

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, 413, { error: err.message });
  }

  // OpenRouter first, then Groq, then the offline answerer.
  const result = await handleChat({ messages: body?.messages, models: createGenerationChain() });
  return sendJson(res, result.status, result.body);
}
