import { sendJson, readJsonBody } from './_lib/http.js';
import { bearerFromHeaders, userFromToken } from './_lib/auth.js';
import { addSignal, listSignals } from './_lib/signals.js';

/**
 * One person's own signals. The user id comes from the verified token, never
 * from the request body, and every row is then written to and read from a
 * Postgres table whose row-level security only ever exposes rows where
 * user_id = auth.uid(), so the database enforces the isolation as well.
 */
export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return sendJson(res, 204, {});
  const token = bearerFromHeaders(req.headers || {});
  const user = await userFromToken(token);
  if (!user) return sendJson(res, 401, { error: 'Sign in to use personalisation.' });
  const caller = { id: user.id, token };

  if (req.method === 'GET') {
    const signals = await listSignals(caller).catch(() => []);
    return sendJson(res, 200, { signals }, { cache: 'private, no-store' });
  }
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'GET or POST' });

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, 413, { error: err.message });
  }
  const ok = await addSignal(caller, body).catch(() => false);
  return sendJson(res, ok ? 200 : 400, ok ? { recorded: true } : { error: 'Nothing to record.' });
}
