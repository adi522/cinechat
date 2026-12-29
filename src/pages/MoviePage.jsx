import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import MovieCard from '../components/MovieCard.jsx';
import { recordFilmView } from '../lib/signals.js';
import { useChat, usePageSubject } from '../App.jsx';
import { getMovie } from '../lib/api.js';

const money = (n) => (n ? `$${new Intl.NumberFormat('en-US').format(n)}` : null);
const dateLabel = (iso) => {
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
};

function Fact({ label, value }) {
  if (value === null || value === undefined || value === '') return null;
  return (
    <div>
      <dt className="text-[10.5px] uppercase tracking-wider text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-200">{value}</dd>
    </div>
  );
}

function ProviderGroup({ label, providers, links }) {
  if (!providers || !providers.length) return null;
  // A chip goes to its own provider when the TMDB watch page gave us that
  // provider's real destination; otherwise it stays a plain label and the
  // "Full listings on TMDB" link below is the way through.
  const hrefFor = (name) => (links || []).find((l) => l.provider.toLowerCase() === String(name).toLowerCase())?.url || null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-12 shrink-0 text-[10.5px] uppercase tracking-wider text-slate-500">{label}</span>
      {providers.map((p) => {
        const href = hrefFor(p.name);
        const inner = (
          <>
            {p.logo ? <img src={p.logo} alt="" className="h-4 w-4 rounded" loading="lazy" /> : null}
            {p.name}
          </>
        );
        return href ? (
          <a
            key={`${label}-${p.name}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-slate-300 transition hover:border-ember-400/40 hover:text-ember-300"
          >
            {inner}
          </a>
        ) : (
          <span key={`${label}-${p.name}`} className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-slate-300">
            {inner}
          </span>
        );
      })}
    </div>
  );
}

export default function MoviePage() {
  const { id } = useParams();
  const { askAbout } = useChat();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getMovie(id)
      .then((d) => !cancelled && setData(d))
      .catch((e) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loading) {
    return (
      <div className="animate-pulse space-y-4">
        <div className="h-4 w-24 rounded bg-white/5" />
        <div className="h-52 rounded-2xl bg-ink-800" />
        <div className="h-4 w-2/3 rounded bg-white/5" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="card-surface px-5 py-10 text-center text-sm text-slate-400">
        {error || 'That film could not be loaded.'}{' '}
        <Link to="/" className="text-ember-400 hover:underline">
          Back to the catalogue
        </Link>
      </div>
    );
  }

  const { movie, tmdb, similar, watchProviders, watchLinks: providerLinks, inIndex } = data;
  return (
    <MovieView
      data={data}
      askAbout={askAbout}
    />
  );
}

function MovieView({ data, askAbout }) {
  const { movie, tmdb, similar, watchProviders, watchLinks: providerLinks, inIndex } = data;
  // The chat panel follows the page: heading, suggestions and the focus id.
  usePageSubject({
    kind: 'film',
    id: movie.id,
    title: movie.title,
    rating: movie.rating,
    runtime: movie.runtime,
    trailerUrl: tmdb?.trailer?.url || null,
  });
  const recorded = useRef(null);
  useEffect(() => {
    if (!movie?.id || recorded.current === movie.id) return;
    recorded.current = movie.id;
    recordFilmView({ filmId: movie.id, title: movie.title, genres: movie.genres || [] }).catch(() => {});
  }, [movie]);

  const providers = tmdb?.watchProviders ?? watchProviders;
  const crew = tmdb?.crew || [];
  const cast = tmdb?.cast || [];
  const backdrop = tmdb?.backdrop || movie.poster;

  return (
    <article className="pb-6 lg:pb-4">
      <Link to="/" className="inline-flex items-center gap-1.5 text-xs text-slate-400 transition hover:text-white">
        <span aria-hidden>&#8592;</span> All films
      </Link>

      <div className="relative mt-3 overflow-hidden rounded-2xl border border-white/5 bg-ink-800">
        {backdrop ? (
          <img src={backdrop} alt="" className="absolute inset-0 h-full w-full object-cover opacity-25" />
        ) : null}
        <div className="absolute inset-0 bg-gradient-to-t from-ink-900 via-ink-900/80 to-ink-900/30" />
        {tmdb?.trailer ? (
          <a
            href={tmdb.trailer.url}
            target="_blank"
            rel="noreferrer"
            aria-label={`Watch the trailer for ${movie.title}`}
            className="group absolute right-4 top-4 z-10 hidden items-center gap-2 rounded-full bg-black/60 px-3 py-2 text-[11px] font-semibold text-white backdrop-blur transition hover:bg-ember-500 hover:text-ink-900 sm:flex"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full border border-current text-[9px]">&#9654;</span>
            Trailer
          </a>
        ) : null}
        <div className="relative flex gap-4 p-4 sm:gap-5 sm:p-5">
          <div className="w-24 shrink-0 overflow-hidden rounded-xl border border-white/10 sm:w-32">
            {movie.poster ? (
              <img src={movie.poster} alt={`${movie.title} poster`} className="h-full w-full object-cover" />
            ) : (
              <div className="poster-fallback flex aspect-[2/3] items-center justify-center text-xs text-slate-400">{movie.title}</div>
            )}
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
              {movie.title} {movie.year ? <span className="font-normal text-slate-400">({movie.year})</span> : null}
            </h1>
            {tmdb?.tagline ? <p className="mt-1 text-sm italic text-ember-400/90">&ldquo;{tmdb.tagline}&rdquo;</p> : null}
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
              {movie.rating ? (
                <span className="rounded-full border border-ember-400/40 bg-ember-400/10 px-2 py-0.5 font-semibold text-ember-400">{movie.rating}/10</span>
              ) : null}
              {tmdb?.voteCount ? <span>{new Intl.NumberFormat('en-US').format(tmdb.voteCount)} votes</span> : null}
              {movie.runtime ? <span>· {movie.runtime} min</span> : null}
              {movie.genres?.length ? <span>· {movie.genres.join(', ')}</span> : null}
            </div>
            {tmdb?.releaseDate ? <p className="mt-2 text-xs text-slate-500">Released {dateLabel(tmdb.releaseDate)}</p> : null}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => askAbout(`Tell me about ${movie.title}`)}
                className="rounded-lg bg-ember-500 px-3 py-1.5 text-xs font-semibold text-ink-900 transition hover:bg-ember-400"
              >
                Ask CineChat about this
              </button>
              {tmdb?.trailer ? (
                <a href={tmdb.trailer.url} target="_blank" rel="noreferrer" className="chip text-[11px]">
                  Watch trailer
                </a>
              ) : null}
              <a href={movie.tmdbUrl} target="_blank" rel="noreferrer" className="chip text-[11px]">
                Open on TMDB
              </a>
              {!inIndex ? (
                <span className="text-[11px] text-slate-500">Not in the local index: this page and the assistant answer from TMDB live</span>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {!tmdb ? (
        <p className="mt-3 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
          TMDB details are unavailable right now, so this page shows only the entry stored in the local index. Crew, budget and
          person pages need TMDB.
        </p>
      ) : null}

      <section className="mt-5">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Overview</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-slate-300">{movie.overview || 'TMDB has no overview for this film.'}</p>
      </section>

      {tmdb ? (
        <section className="mt-5 grid grid-cols-2 gap-3 rounded-xl border border-white/5 bg-black/20 p-3 sm:grid-cols-3">
          <Fact label="Release date" value={dateLabel(tmdb.releaseDate)} />
          <Fact label="Runtime" value={tmdb.runtime ? `${tmdb.runtime} min` : null} />
          <Fact label="Rating" value={tmdb.voteAverage ? `${tmdb.voteAverage.toFixed(1)}/10` : null} />
          <Fact label="Vote count" value={tmdb.voteCount ? new Intl.NumberFormat('en-US').format(tmdb.voteCount) : null} />
          <Fact label="Original language" value={tmdb.originalLanguage ? tmdb.originalLanguage.toUpperCase() : null} />
          <Fact label="Status" value={tmdb.status} />
          <Fact label="Budget" value={money(tmdb.budget)} />
          <Fact label="Revenue" value={money(tmdb.revenue)} />
          <Fact label="Original title" value={tmdb.originalTitle && tmdb.originalTitle !== movie.title ? tmdb.originalTitle : null} />
          <Fact label="Country" value={tmdb.countries?.length ? tmdb.countries.join(', ') : null} />
          <Fact label="Companies" value={tmdb.productionCompanies?.length ? tmdb.productionCompanies.join(', ') : null} />
          <Fact label="Spoken languages" value={tmdb.spokenLanguages?.length ? tmdb.spokenLanguages.join(', ') : null} />
        </section>
      ) : null}

      {crew.length ? (
        <section className="mt-5">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Crew</h2>
          <dl className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-2">
            {Object.entries(
              crew.reduce((acc, c) => {
                acc[c.job] = acc[c.job] || [];
                acc[c.job].push(c);
                return acc;
              }, {})
            ).map(([job, people]) => (
              <div key={job} className="flex gap-2 text-sm">
                <dt className="w-32 shrink-0 text-slate-500">{job}</dt>
                <dd className="min-w-0 text-slate-200">
                  {people.map((p, i) => (
                    <span key={p.id}>
                      {i > 0 ? ', ' : ''}
                      <Link to={`/person/${p.id}`} className="transition hover:text-ember-400">
                        {p.name}
                      </Link>
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      {cast.length ? (
        <section className="mt-5">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Cast</h2>
          <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-6">
            {cast.map((p) => (
              <Link
                key={p.id}
                to={`/person/${p.id}`}
                className="group overflow-hidden rounded-xl border border-white/5 bg-ink-800 transition hover:border-ember-400/40"
              >
                <div className="aspect-[2/3] w-full overflow-hidden bg-black/30">
                  {p.profile ? (
                    <img src={p.profile} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-[1.03]" />
                  ) : (
                    <div className="poster-fallback flex h-full items-center justify-center text-[11px] text-slate-500">no photo</div>
                  )}
                </div>
                <p className="truncate px-2 pt-1.5 text-[11.5px] font-medium text-slate-200">{p.name}</p>
                <p className="truncate px-2 pb-2 text-[10.5px] text-slate-500">{p.character || 'role unlisted'}</p>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <section className="mt-5 rounded-xl border border-white/5 bg-black/20 p-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {providers?.link ? (
              <a href={providers.link} target="_blank" rel="noreferrer" className="transition hover:text-ember-400">
                Where to watch <span aria-hidden className="text-slate-600">&#8599;</span>
              </a>
            ) : (
              'Where to watch'
            )}
          </h2>
          <span className="text-[10.5px] text-slate-500">{providers?.region || 'IN'}</span>
        </div>
        {providers == null ? (
          <p className="mt-2 text-xs text-slate-500">
            Watch providers need a TMDB key, so this stays empty in offline mode. Everything else on this page comes from the local index.
          </p>
        ) : providers.available ? (
          <div className="mt-2 space-y-1.5">
            <ProviderGroup label="Stream" providers={providers.flatrate} links={providerLinks} />
            <ProviderGroup label="Free" providers={providers.free} links={providerLinks} />
            <ProviderGroup label="Rent" providers={providers.rent} links={providerLinks} />
            <ProviderGroup label="Buy" providers={providers.buy} links={providerLinks} />
            {!providers.flatrate?.length && !providers.rent?.length && !providers.free?.length ? (
              <p className="text-xs text-slate-500">No listings for this region right now.</p>
            ) : null}
            {providers.link ? (
              <a href={providers.link} target="_blank" rel="noreferrer" className="inline-block pt-1 text-[11px] text-ember-400 hover:underline">
                Full listings on TMDB
              </a>
            ) : null}
          </div>
        ) : (
          <p className="mt-2 text-xs text-slate-500">No provider listings for this film in {providers.region || 'this region'}.</p>
        )}
      </section>

      {similar?.length ? (
        <section className="mt-5">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Similar films</h2>
          <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-6">
            {similar.slice(0, 12).map((m) => (
              <MovieCard key={m.id} movie={m} />
            ))}
          </div>
        </section>
      ) : null}
    </article>
  );
}
