const MARKER = /\[\[m:(\d+)\]\]/g;

/** Renders an answer, turning [[m:ID]] markers into small TMDB citation links. */
export default function AnswerText({ text, sources = [] }) {
  const byId = new Map(sources.map((s) => [String(s.id), s]));
  const parts = [];
  let cursor = 0;
  let match;
  MARKER.lastIndex = 0;
  const clean = String(text || '').replace(/\*\*/g, '');

  while ((match = MARKER.exec(clean)) !== null) {
    if (match.index > cursor) parts.push(clean.slice(cursor, match.index));
    const source = byId.get(match[1]);
    if (source) {
      parts.push(
        <a key={`c${match.index}`} className="cite" href={source.tmdbUrl} target="_blank" rel="noreferrer" title={`${source.title} on TMDB`}>
          TMDB
        </a>
      );
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < clean.length) parts.push(clean.slice(cursor));

  return <p className="whitespace-pre-wrap text-sm leading-relaxed">{parts}</p>;
}
