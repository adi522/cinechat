// Deterministic extractive answerer used when GROQ_API_KEY is absent, so the app
// and the whole test suite run with no keys and no network. It only re-uses text
// that is already in the retrieved docs, which makes it a useful baseline: if the
// live model ever sounds more confident than this, it is inventing.
const RANKING_INTENT = /\b(best|top|highest|lowest|rank|which|recommend|suggest|compare|oldest|newest|shortest|longest)\b/i;

function sentences(text, n) {
  return String(text || '')
    .split(/(?<=[.!?])\s+/)
    .slice(0, n)
    .join(' ');
}

function article(word) {
  return /^[aeiou]/i.test(String(word || '')) ? 'an' : 'a';
}

const LIST_MODES = new Set(['browse', 'recommendation', 'theme', 'discover']);

export function offlineAnswer(question, retrieved, mode = 'bm25') {
  if (!retrieved.length) return '';
  const top = retrieved[0].movie;

  if (RANKING_INTENT.test(question) && retrieved.length > 1) {
    const sorted = [...retrieved].map((r) => r.movie);
    if (/\b(highest|best|top)\b/i.test(question) && /\b(rat|score)\b/i.test(question)) sorted.sort((a, b) => b.rating - a.rating);
    if (/\b(oldest)\b/i.test(question)) sorted.sort((a, b) => a.year - b.year);
    if (/\b(newest)\b/i.test(question)) sorted.sort((a, b) => b.year - a.year);
    if (/\b(shortest)\b/i.test(question)) sorted.sort((a, b) => a.runtime - b.runtime);
    if (/\b(longest)\b/i.test(question)) sorted.sort((a, b) => b.runtime - a.runtime);
    const lines = sorted.slice(0, 3).map((m) => `${m.title} (${m.year}) [[m:${m.id}]] - ${m.rating}/10, ${m.runtime} min, directed by ${m.director}`);
    return `From the indexed data: ${lines.join('; ')}.`;
  }

  // A shortlist question ("sci fi movie", "something funny") is answered with a
  // shortlist, not with a paragraph about whichever film happened to score first.
  if (LIST_MODES.has(mode) && retrieved.length > 1) {
    const picks = retrieved.slice(0, 3).map(({ movie }) => {
      const why = movie.genres && movie.genres.length ? movie.genres.slice(0, 2).join('/').toLowerCase() : 'film';
      return `${movie.title} (${movie.year}) [[m:${movie.id}]] - ${why}, ${movie.rating}/10, directed by ${movie.director || 'unknown'}`;
    });
    return `From the indexed catalogue: ${picks.join('; ')}.`;
  }

  const parts = [
    `${top.title} (${top.year}) [[m:${top.id}]] is ${article(top.genres[0])} ${top.genres.join(', ').toLowerCase()} film directed by ${top.director}.`,
    sentences(top.overview, 2),
    `It runs ${top.runtime} minutes and sits at ${top.rating}/10. Cast: ${(top.cast || []).slice(0, 3).join(', ')}.`,
  ];
  if (retrieved.length > 1) {
    parts.push(`Related in the index: ${retrieved.slice(1, 3).map((r) => `${r.movie.title} [[m:${r.movie.id}]]`).join(', ')}.`);
  }
  return parts.join(' ');
}
