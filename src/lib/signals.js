/**
 * What one signed-in person has been looking for.
 *
 * Signals go to /api/signals, which reads the user id from the verified token
 * and never from the request, so one person's history is not reachable by
 * another. Nothing here is sent to the assistant: this feeds the personalised
 * page only.
 */
import { getSignals, postSignal } from './api.js';

export async function recordSearch(query, topic) {
  const text = String(query || '').trim().slice(0, 120);
  if (!text) return;
  await postSignal({ kind: 'search', query: text, topic }).catch(() => {});
}

export async function recordFilmView({ filmId, title, genres = [] }) {
  if (!filmId) return;
  await postSignal({ kind: 'film_view', filmId, filmTitle: title, topic: genres[0] }).catch(() => {});
}

export async function loadSignals() {
  const data = await getSignals().catch(() => null);
  return data?.signals || [];
}

/** Topics that come up most; a search weighs more than a film page. */
export function buildProfile(signals) {
  const topics = new Map();
  const films = [];
  for (const s of signals) {
    const weight = s.kind === 'search' ? 3 : 1;
    const topic = (s.topic || '').trim();
    if (topic) {
      const key = topic.toLowerCase();
      const row = topics.get(key) || { topic, score: 0, searches: 0, views: 0 };
      row.score += weight;
      if (s.kind === 'search') row.searches += 1;
      else row.views += 1;
      topics.set(key, row);
    }
    if (s.kind === 'film_view' && s.filmId) films.push({ id: s.filmId, title: s.filmTitle });
  }
  const ranked = [...topics.values()].sort((a, b) => b.score - a.score);
  const seen = new Set();
  const uniqueFilms = films.filter((f) => (seen.has(f.id) ? false : seen.add(f.id)));
  return {
    topics: ranked,
    films: uniqueFilms,
    searches: signals.filter((s) => s.kind === 'search').length,
    views: films.length,
  };
}
