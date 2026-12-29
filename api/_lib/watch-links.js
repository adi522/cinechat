/**
 * Per-provider watch links.
 *
 * TMDB's API gives one country-level watch page and a flat list of providers
 * with no URL on each. Its watch page, however, links every provider tile at a
 * JustWatch click URL whose `r` parameter is the provider's own page. So the
 * link comes from the page TMDB served; nothing here is constructed.
 *
 *   https://www.themoviedb.org/movie/11/watch?locale=IN
 *     -> { provider: 'JioHotstar', monetisation: 'flatrate', url: 'https://www.hotstar.com/in/movies/...' }
 *
 * If TMDB changes its markup the parse returns nothing and the UI keeps its
 * existing behaviour: the chips point at the TMDB watch page.
 */

const WATCH_PAGE = 'https://www.themoviedb.org/movie';
const CACHE_MS = 6 * 60 * 60 * 1000;
// A page that failed to fetch or parse is remembered briefly, so one broken
// film does not cost a fetch on every view.
const FAILURE_MS = 10 * 60 * 1000;
const cache = new Map();

/** Test seam. */
export function clearWatchLinkCache() {
  cache.clear();
}

function monetisationFrom(alt, href) {
  const fromAlt = /^(stream|rent|buy|free|ads|flatrate)/i.exec(alt || '');
  if (fromAlt) {
    const word = fromAlt[1].toLowerCase();
    if (word === 'stream' || word === 'flatrate') return 'flatrate';
    if (word === 'free' || word === 'ads') return 'free';
    return word;
  }
  try {
    const cx = new URL(href).searchParams.get('cx');
    const decoded = Buffer.from(String(cx).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const found = /"monetizationType":"([a-z]+)"/i.exec(decoded);
    if (found) return found[1].toLowerCase();
  } catch {
    // Fall through: an unknown type is still a usable link.
  }
  return null;
}

function providerFrom(alt) {
  // The server-rendered label reads "Watch Star Wars on JioHotstar"; the image
  // alt says the same thing when a page carries one.
  const match = /\bon\s+(.+)$/i.exec((alt || '').trim());
  return match ? match[1].trim() : null;
}

/**
 * Every provider tile on a TMDB watch page, as {provider, monetisation, url}.
 * Pure: takes the HTML, returns the links.
 */
export function parseWatchLinks(html) {
  const text = String(html || '');
  const links = [];
  const seen = new Set();
  const block = /<li[^>]*class="[^"]*ott_filter_[^"]*"[^>]*>([\s\S]*?)<\/li>/gi;
  let item;
  while ((item = block.exec(text)) !== null) {
    const chunk = item[1];
    const hrefMatch = /href="([^"]*click\.justwatch\.com[^"]*)"/i.exec(chunk);
    if (!hrefMatch) continue;
    const href = hrefMatch[1].replace(/&amp;/g, '&');
    const labelMatch = /aria-label="([^"]*)"/i.exec(chunk) || /alt="([^"]*)"/i.exec(chunk);
    const label = labelMatch ? labelMatch[1].replace(/&amp;/g, '&') : '';
    const wrapper = /class="wrapper\s+([a-z]+)"/i.exec(chunk);
    let url;
    try {
      url = new URL(href).searchParams.get('r');
    } catch {
      continue;
    }
    if (!url || !/^https?:\/\//i.test(url)) continue;
    const provider = providerFrom(label);
    if (!provider) continue;
    const key = `${provider}|${url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({ provider, monetisation: (wrapper ? wrapper[1].toLowerCase() : null) || monetisationFrom(label, href), url });
  }
  return links;
}

/** The watch links for one film, cached; an empty list means "fall back". */
export async function watchLinks(movieId, region = 'IN', { timeoutMs = 4000 } = {}) {
  const id = Number(movieId);
  if (!Number.isFinite(id) || id <= 0) return [];
  const key = `${id}:${region}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.links;
  try {
    const res = await fetch(`${WATCH_PAGE}/${id}/watch?locale=${encodeURIComponent(region)}`, {
      headers: { 'User-Agent': 'CineChat/1.0 (portfolio project)', Accept: 'text/html' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      cache.set(key, { at: Date.now() - CACHE_MS + FAILURE_MS, links: [] });
      return [];
    }
    const links = parseWatchLinks(await res.text());
    cache.set(key, links.length ? { at: Date.now(), links } : { at: Date.now() - CACHE_MS + FAILURE_MS, links: [] });
    return links;
  } catch {
    cache.set(key, { at: Date.now() - CACHE_MS + FAILURE_MS, links: [] });
    return [];
  }
}
