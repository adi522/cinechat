export async function readJsonBody(req, { limitBytes = 64 * 1024 } = {}) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object') return req.body;
    if (typeof req.body === 'string') {
      try { return JSON.parse(req.body); } catch { return {}; }
    }
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limitBytes) throw new Error('Request body too large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return {}; }
}

export function queryOf(req) {
  return new URL(req.url || '/', 'http://localhost').searchParams;
}

export function sendJson(res, status, body, { cache = 'no-store' } = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  // TMDB-backed pages are safe to cache at the edge: the data changes slowly and
  // a stale-while-revalidate window keeps the page fast without going stale-long.
  res.setHeader('Cache-Control', cache);
  res.end(JSON.stringify(body));
}
