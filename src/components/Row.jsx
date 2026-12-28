import { useRef } from 'react';

/** A horizontal TMDB-style row. Scrolls with the arrow buttons or a swipe. */
export default function Row({ title, subtitle, movies, onOpen }) {
  const scroller = useRef(null);
  if (!movies || !movies.length) return null;

  const nudge = (dir) => {
    const el = scroller.current;
    if (el) el.scrollBy({ left: dir * Math.max(240, el.clientWidth * 0.8), behavior: 'smooth' });
  };

  return (
    <section className="mt-6">
      <div className="mb-2 flex items-end justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">{title}</h2>
          {subtitle ? <p className="text-[11px] text-slate-500">{subtitle}</p> : null}
        </div>
        <div className="hidden gap-1 sm:flex">
          <button type="button" onClick={() => nudge(-1)} className="rounded-lg border border-white/10 px-2 py-1 text-xs text-slate-400 hover:text-white" aria-label={`Scroll ${title} left`}>
            &#8592;
          </button>
          <button type="button" onClick={() => nudge(1)} className="rounded-lg border border-white/10 px-2 py-1 text-xs text-slate-400 hover:text-white" aria-label={`Scroll ${title} right`}>
            &#8594;
          </button>
        </div>
      </div>
      <div ref={scroller} className="chat-scroll -mx-1 flex snap-x gap-2.5 overflow-x-auto px-1 pb-2">
        {movies.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => onOpen(m)}
            className="group w-[128px] shrink-0 snap-start overflow-hidden rounded-lg border border-white/5 bg-ink-800 text-left transition hover:border-ember-400/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-ember-400"
          >
            <div className="relative aspect-[2/3] w-full overflow-hidden">
              {m.poster ? (
                <img src={m.poster} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-[1.03]" />
              ) : (
                <div className="poster-fallback flex h-full items-center justify-center bg-white/5">
                  <span className="font-mono text-lg font-semibold text-white/25">
                    {String(m.title).split(/\s+/).filter((w) => /[a-z0-9]/i.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join('')}
                  </span>
                </div>
              )}
              <span className="absolute right-1.5 top-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-ember-400">{m.rating ?? '-'}</span>
            </div>
            <p className="truncate px-2 pt-1.5 text-[11.5px] font-medium text-slate-200">{m.title}</p>
            <p className="truncate px-2 pb-2 text-[10.5px] text-slate-500">{m.year}</p>
          </button>
        ))}
      </div>
    </section>
  );
}
