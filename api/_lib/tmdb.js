/**
 * Runtime TMDB access, used only for things the build-time corpus cannot carry:
 * watch providers (region-specific and changing) . Everything else - browse,
 * search, similar films, chat - reads the corpus, so the page can never show a
 * film the assistant cannot answer about.
 */
const BASE = 'https://api.themoviedb.org/3';
const rawKey = () => (process.env.TMDB_API_KEY || process.env.TMDB_READ_TOKEN || '').trim();

export function hasTmdb() {
  return Boolean(rawKey());
}

function isBearer(key) {
  return key.startsWith('eyJ') || key.length > 60;
}

async function tmdb(path, params = {}, { timeoutMs = 8000 } = {}) {
  const key = rawKey();
  if (!key) return null;
  const url = new URL(`${BASE}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (!isBearer(key)) url.searchParams.set('api_key', key);
  const res = await fetch(url, {
    headers: isBearer(key) ? { Authorization: `Bearer ${key}`, accept: 'application/json' } : { accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`TMDB ${path} -> ${res.status}`);
  return res.json();
}

const PROVIDER_TTL_MS = 6 * 60 * 60 * 1000;
const providerCache = new Map();

function providerShape(entry, region) {
  const bucket = entry?.results?.[region];
  if (!bucket) return { region, available: false, link: entry?.results?.link || null };
  const pick = (list) => (list || []).map((p) => ({ name: p.provider_name, logo: p.logo_path ? `https://image.tmdb.org/t/p/w92${p.logo_path}` : null }));
  return {
    region,
    available: true,
    link: bucket.link || entry?.results?.link || null,
    flatrate: pick(bucket.flatrate),
    free: pick(bucket.free),
    rent: pick(bucket.rent),
    buy: pick(bucket.buy),
  };
}

/** Where to watch in a region. Returns null when no key is configured. */
export async function watchProviders(id, region = process.env.TMDB_REGION || 'IN') {
  if (!hasTmdb()) return null;
  const cacheKey = `${id}:${region}`;
  const hit = providerCache.get(cacheKey);
  if (hit && Date.now() - hit.at < PROVIDER_TTL_MS) return hit.value;
  try {
    const json = await tmdb(`/movie/${id}/watch/providers`);
    const value = providerShape(json, region);
    providerCache.set(cacheKey, { at: Date.now(), value });
    return value;
  } catch {
    return { region, available: false, error: 'provider lookup failed' };
  }
}

export { tmdb };
