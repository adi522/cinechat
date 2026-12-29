import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import MovieCard from '../components/MovieCard.jsx';
import { buildProfile, loadSignals } from '../lib/signals.js';

/**
 * A page built from this person's own searches and film pages: each row says
 * where it came from, so nothing appears out of nowhere.
 */
export default function Personalisation({ signedIn }) {
  const [state, setState] = useState({ loading: true, profile: null, rows: [] });

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!signedIn) {
        setState({ loading: false, profile: null, rows: [] });
        return;
      }
      const signals = await loadSignals();
      const profile = buildProfile(signals);
      const rows = [];
      // Two topics, most recent first among the strongest.
      for (const topic of profile.topics.slice(0, 2)) {
        try {
          const res = await fetch(`/api/movies?genre=${encodeURIComponent(topic.topic)}&limit=12`);
          const json = await res.json();
          if (json?.movies?.length) {
            rows.push({
              key: `topic-${topic.topic}`,
              label: `Because you searched ${topic.topic.toLowerCase()}`,
              movies: json.movies.slice(0, 12),
            });
          }
        } catch {
          // A row that cannot load is simply not shown.
        }
      }
      // And one from the last film page opened.
      const lastFilm = profile.films[0];
      if (lastFilm) {
        try {
          const res = await fetch(`/api/movie?id=${lastFilm.id}`);
          const json = await res.json();
          if (json?.similar?.length) {
            rows.push({
              key: `film-${lastFilm.id}`,
              label: `Because you opened ${lastFilm.title || 'a film'}`,
              movies: json.similar.slice(0, 12),
            });
          }
        } catch {
          // Same here.
        }
      }
      if (alive) setState({ loading: false, profile, rows });
    })();
    return () => {
      alive = false;
    };
  }, [signedIn]);

  const genres = useMemo(() => (state.profile?.topics || []).map((t) => t.topic), [state.profile]);

  if (!signedIn) {
    return (
      <section className="card-surface px-5 py-8 text-center text-sm text-slate-400">
        Personalisation follows the searches and film pages of a signed-in account.
      </section>
    );
  }

  return (
    <div>
      <div className="flex items-baseline justify-between">
        <h1 className="text-lg font-semibold tracking-tight text-white">Your taste so far</h1>
        <Link to="/" className="text-[11px] text-slate-500 hover:text-slate-300">Back to the catalogue</Link>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        Built from your own searches and the film pages you opened. Nobody else sees this.
      </p>

      {state.loading ? <p className="mt-6 text-sm text-slate-500">Reading your history…</p> : null}

      {!state.loading && !state.rows.length ? (
        <div className="mt-6 rounded-xl border border-white/5 bg-black/20 p-4 text-sm text-slate-400">
          Nothing to go on yet. Search for a genre or a mood on the home page, open a film, and this page fills in.
        </div>
      ) : null}

      {genres.length ? (
        <div className="mt-4 flex flex-wrap gap-1.5">
          {genres.slice(0, 6).map((g) => (
            <span key={g} className="chip text-[11px]">{g}</span>
          ))}
        </div>
      ) : null}

      {state.rows.map((row) => (
        <section key={row.key} className="mt-6">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{row.label}</h2>
          <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-6">
            {row.movies.map((m) => (
              <MovieCard key={`${row.key}-${m.id}`} movie={m} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
