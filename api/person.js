import { hasTmdb, personDetails } from './_lib/tmdb.js';
import { queryOf, sendJson } from './_lib/http.js';

/**
 * A person page is pure TMDB: bio, dates, birthplace and credits all come from
 * /person/{id} at request time. Nothing about a person lives in the film index,
 * so there is no offline version to fall back to - the page says so instead.
 */
export default async function handler(req, res) {
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only' });
  const id = queryOf(req).get('id');
  if (!id) return sendJson(res, 400, { error: 'Pass ?id=<tmdb person id>' });
  if (!hasTmdb()) {
    return sendJson(res, 503, {
      error: 'Person pages read TMDB live, and no TMDB key is configured on this deployment.',
      offline: true,
    });
  }
  const person = await personDetails(id);
  if (!person) return sendJson(res, 404, { error: `TMDB has no person with id ${id}, or the lookup failed` });
  return sendJson(res, 200, { person }, { cache: 'public, s-maxage=21600, stale-while-revalidate=86400' });
}
