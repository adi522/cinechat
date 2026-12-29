import { getCorpus, publicMovie, similarMovies } from './_lib/corpus.js';
import { hasTmdb, movieDetails, watchProviders } from './_lib/tmdb.js';
import { watchLinks } from './_lib/watch-links.js';
import { queryOf, sendJson } from './_lib/http.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET only' });
  const params = queryOf(req);
  const id = params.get('id');
  if (!id) return sendJson(res, 400, { error: 'Pass ?id=<tmdb id>' });

  const region = (params.get('region') || process.env.TMDB_REGION || 'IN').toUpperCase();
  const indexed = getCorpus().byId.get(String(id));
  // The film page is a TMDB page, so it can open any film TMDB knows, not only
  // the ones in the retrieval index. `inIndex` tells the UI whether the chat can
  // answer about it.
  const details = await movieDetails(id, region);

  if (!indexed && !details) {
    return sendJson(res, 404, {
      error: hasTmdb() ? `TMDB has no film with id ${id}` : `No film with id ${id} in the index, and no TMDB key to look it up`,
      inIndex: false,
    });
  }

  const movie = indexed ? publicMovie(indexed) : details.summary;
  const similar = details?.recommendations?.length
    ? details.recommendations
    : similarMovies(id, 6).map(publicMovie);
  // One TMDB round trip carries the providers too; the separate lookup is only
  // the fallback for when the detail call is unavailable.
  const providers = details?.watchProviders ?? (await watchProviders(id, region).catch(() => null));
  // TMDB's API has no per-provider URL; its watch page does. When that page
  // yields nothing the chips stay as they were and the TMDB watch link is the
  // only way through.
  const links = providers?.available ? await watchLinks(id, region) : [];

  return sendJson(
    res,
    200,
    { movie, tmdb: details, similar, watchProviders: providers, watchLinks: links, inIndex: Boolean(indexed) },
    { cache: 'public, s-maxage=1800, stale-while-revalidate=86400' }
  );
}
