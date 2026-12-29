import { sendJson, readJsonBody } from './_lib/http.js';
import { bearerFromHeaders, userFromToken } from './_lib/auth.js';
import { addSignal, listSignals } from './_lib/signals.js';

/**
 * One person's own signals. The user id comes from the verified token, never
 * from the request body, so a caller cannot read or write another person's rows.
 */
export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return sendJson(res, 204, {});
  const user = await userFromToken(bearerFromHeaders(req.headers || {}));
  if (!user) return sendJson(res, 401, { error: 'Sign in to use personalisation.' });

  if (req.method === 'GET') {
    const signals = await listSignals(user.id).catch(() => []);
    return sendJson(res, 200, { signals }, { cache: 'private, no-store' });
  }
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'GET or POST' });

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, 413, { error: err.message });
  }
  const ok = await addSignal(user.id, body).catch(() => false);
  return sendJson(res, ok ? 200 : 400, ok ? { recorded: true } : { error: 'Nothing to record.' });
}
