import { useEffect, useState } from 'react';
import { CloseIcon } from './Icons.jsx';
import { getMovie } from '../lib/api.js';

function ProviderGroup({ label, providers }) {
  if (!providers || !providers.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-12 shrink-0 text-[10.5px] uppercase tracking-wider text-slate-500">{label}</span>
      {providers.map((p) => (
        <span key={`${label}-${p.name}`} className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-slate-300">
          {p.logo ? <img src={p.logo} alt="" className="h-4 w-4 rounded" loading="lazy" /> : null}
          {p.name}
        </span>
      ))}
    </div>
  );
}

export default function MovieModal({ movie, onClose, onAsk, onOpenMovie }) {
  const [details, setDetails] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  useEffect(() => {
    if (!movie) return;
    let cancelled = false;
    setDetails(null);
    setLoading(true);
    getMovie(movie.id)
      .then((d) => !cancelled && setDetails(d))
      .catch(() => !cancelled && setDetails(null))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [movie]);

  if (!movie) return null;

  const providers = details ? details.watchProviders : undefined;
  const similar = details?.similar || [];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-6" onClick={onClose}>
      <div
        className="chat-scroll fade-in max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-t-2xl border border-white/10 bg-ink-800 p-5 sm:rounded-2xl sm:p-7"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-white sm:text-2xl">
              {movie.title} <span className="font-normal text-slate-400">({movie.year})</span>
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              {movie.genres.join(' · ')} · {movie.runtime ? `${movie.runtime} min` : 'runtime n/a'} · {movie.rating}/10
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-2 text-slate-400 hover:bg-white/5 hover:text-white" aria-label="Close">
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 grid gap-5 sm:grid-cols-[180px_1fr]">
          <div className="hidden overflow-hidden rounded-xl border border-white/10 sm:block">
            {movie.poster ? (
              <img src={movie.poster} alt="" className="h-full w-full object-cover" />
            ) : (
              <div className="poster-fallback flex aspect-[2/3] items-center justify-center bg-white/5 text-center text-sm text-slate-400">{movie.title}</div>
            )}
          </div>
          <div>
            {movie.tagline && <p className="mb-2 text-sm italic text-ember-400/90">"{movie.tagline}"</p>}
            <p className="text-sm leading-relaxed text-slate-300">{movie.overview}</p>
            <dl className="mt-4 space-y-1.5 text-sm">
              <div className="flex gap-2">
                <dt className="w-16 shrink-0 text-slate-500">Director</dt>
                <dd className="text-slate-300">{movie.director || 'unknown'}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="w-16 shrink-0 text-slate-500">Cast</dt>
                <dd className="text-slate-300">{movie.cast.join(', ') || 'unknown'}</dd>
              </div>
            </dl>
          </div>
        </div>

        <div className="mt-5 rounded-xl border border-white/5 bg-black/20 p-3">
          <div className="flex items-baseline justify-between">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Where to watch</h3>
            <span className="text-[10.5px] text-slate-500">{providers?.region || 'IN'}</span>
          </div>
          {loading ? (
            <p className="mt-2 text-xs text-slate-500">Checking TMDB watch providers...</p>
          ) : providers == null ? (
            <p className="mt-2 text-xs text-slate-500">
              Watch providers need a TMDB key, so this stays empty in offline mode. Everything else on this page comes from the local index.
            </p>
          ) : providers.available ? (
            <div className="mt-2 space-y-1.5">
              <ProviderGroup label="Stream" providers={providers.flatrate} />
              <ProviderGroup label="Free" providers={providers.free} />
              <ProviderGroup label="Rent" providers={providers.rent} />
              <ProviderGroup label="Buy" providers={providers.buy} />
              {!providers.flatrate?.length && !providers.rent?.length && !providers.free?.length ? (
                <p className="text-xs text-slate-500">No listings for this region right now.</p>
              ) : null}
            </div>
          ) : (
            <p className="mt-2 text-xs text-slate-500">No provider listings for this film in {providers.region || 'this region'}.</p>
          )}
        </div>

        {similar.length ? (
          <div className="mt-4">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Similar in the index</h3>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {similar.map((s) => (
                <button key={s.id} type="button" onClick={() => onOpenMovie(s)} className="chip">
                  {s.title} <span className="text-slate-500">{s.year}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => onAsk(`Tell me about ${movie.title}`)} className="rounded-lg bg-ember-500 px-4 py-2 text-sm font-semibold text-ink-900 transition hover:bg-ember-400">
            Ask CineChat about this
          </button>
          <a href={movie.tmdbUrl} target="_blank" rel="noreferrer" className="chip">
            Open on TMDB
          </a>
        </div>
      </div>
    </div>
  );
}
