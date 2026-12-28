import { useState } from 'react';
import { Link } from 'react-router-dom';

function initials(title) {
  return String(title)
    .split(/\s+/)
    .filter((w) => /[a-z0-9]/i.test(w))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}

function hue(seed) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 360;
  return h;
}

export default function MovieCard({ movie }) {
  const [failed, setFailed] = useState(false);
  const showPoster = movie.poster && !failed;

  return (
    <Link
      to={`/movie/${movie.id}`}
      className="group relative overflow-hidden rounded-xl border border-white/5 bg-ink-800 text-left transition hover:-translate-y-0.5 hover:border-ember-400/40 hover:shadow-glow focus:outline-none focus-visible:ring-2 focus-visible:ring-ember-400"
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden">
        {showPoster ? (
          <img
            src={movie.poster}
            alt={`${movie.title} poster`}
            loading="lazy"
            onError={() => setFailed(true)}
            className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
          />
        ) : (
          <div
            className="poster-fallback flex h-full w-full flex-col items-center justify-center gap-2"
            style={{ backgroundColor: `hsl(${hue(movie.title)} 35% 16%)` }}
          >
            <span className="font-mono text-2xl font-semibold text-white/30">{initials(movie.title)}</span>
            <span className="text-[10px] uppercase tracking-[0.18em] text-white/20">{movie.year}</span>
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-ink-900 to-transparent" />
        <span className="absolute right-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-semibold text-ember-400">
          {movie.rating ?? '-'}
        </span>
        {movie.inIndex === false ? (
          <span
            title="Found on TMDB. Outside the chat index, so the assistant will not answer about it."
            className="absolute left-2 top-2 rounded-full bg-black/70 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider text-slate-400"
          >
            TMDB
          </span>
        ) : null}
      </div>
      <div className="absolute inset-x-0 bottom-0 p-3">
        <p className="truncate text-sm font-semibold text-white">{movie.title}</p>
        <p className="mt-0.5 truncate text-xs text-slate-400">
          {movie.year} · {movie.runtime ? `${movie.runtime} min` : 'runtime n/a'}
        </p>
      </div>
    </Link>
  );
}
