import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getPerson } from '../lib/api.js';
import { usePageSubject } from '../App.jsx';

const dateLabel = (iso) => {
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
};

function Fact({ label, value }) {
  if (!value) return null;
  return (
    <div>
      <dt className="text-[10.5px] uppercase tracking-wider text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-200">{value}</dd>
    </div>
  );
}

export default function PersonPage() {
  const { id } = useParams();
  const [person, setPerson] = useState(null);
  const [error, setError] = useState(null);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setOffline(false);
    setExpanded(false);
    getPerson(id)
      .then((d) => !cancelled && setPerson(d.person))
      .catch((e) => {
        if (cancelled) return;
        setPerson(null);
        setError(e.message);
        setOffline(/TMDB key/i.test(e.message));
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loading) {
    return (
      <div className="animate-pulse space-y-4">
        <div className="h-4 w-24 rounded bg-white/5" />
        <div className="h-40 rounded-2xl bg-ink-800" />
        <div className="h-4 w-2/3 rounded bg-white/5" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="card-surface px-5 py-10 text-center text-sm text-slate-400">
        {offline
          ? 'Person pages read TMDB live, and this deployment has no TMDB key, so there is nothing to show here. The film pages still work from the local index.'
          : error}{' '}
        <Link to="/" className="text-ember-400 hover:underline">
          Back to the catalogue
        </Link>
      </div>
    );
  }

  return <PersonView person={person} />;
}

function PersonView({ person }) {
  usePageSubject({ kind: 'person', id: person.id, name: person.name });
  const [expanded, setExpanded] = useState(false);
  const bio = person.biography || '';
  const shortBio = bio.length > 700 && !expanded ? `${bio.slice(0, 700).trimEnd()}...` : bio;

  return (
    <article className="pb-6 lg:pb-4">
      <Link to="/" className="inline-flex items-center gap-1.5 text-xs text-slate-400 transition hover:text-white">
        <span aria-hidden>&#8592;</span> All films
      </Link>

      <div className="mt-3 flex gap-4 rounded-2xl border border-white/5 bg-ink-800 p-4">
        <div className="w-24 shrink-0 overflow-hidden rounded-xl border border-white/10 sm:w-32">
          {person.profile ? (
            <img src={person.profile} alt={`${person.name}`} className="h-full w-full object-cover" />
          ) : (
            <div className="poster-fallback flex aspect-[2/3] items-center justify-center px-2 text-center text-xs text-slate-500">no photo</div>
          )}
        </div>
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">{person.name}</h1>
          <p className="mt-1 text-xs text-slate-400">
            {[person.knownFor, person.credits.length ? `${person.credits.length} film credits` : null].filter(Boolean).join(' · ')}
          </p>
          <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Fact label="Born" value={dateLabel(person.birthday)} />
            <Fact label="Died" value={dateLabel(person.deathday)} />
            <Fact label="Place of birth" value={person.placeOfBirth} />
            <Fact label="Also known as" value={person.alsoKnownAs?.length ? person.alsoKnownAs.join(', ') : null} />
          </dl>
          <a href={person.tmdbUrl} target="_blank" rel="noreferrer" className="chip mt-3 inline-flex text-[11px]">
            Open on TMDB
          </a>
        </div>
      </div>

      <section className="mt-5">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Biography</h2>
        {bio ? (
          <>
            <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-slate-300">{shortBio}</p>
            {bio.length > 700 ? (
              <button type="button" onClick={() => setExpanded((v) => !v)} className="mt-1.5 text-xs text-ember-400 hover:underline">
                {expanded ? 'Show less' : 'Read more'}
              </button>
            ) : null}
          </>
        ) : (
          <p className="mt-1.5 text-sm text-slate-500">TMDB has no biography for this person.</p>
        )}
      </section>

      {person.credits.length ? (
        <section className="mt-6" id="films">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold text-white">
              Films <span className="font-normal text-slate-500">({person.credits.length})</span>
            </h2>
            <span className="text-[10.5px] uppercase tracking-wider text-slate-500">Newest first</span>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Every credit TMDB lists for them, newest first, with the role they had on it.
          </p>
          <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-6">
            {person.credits.map((c) => (
              <Link
                key={`${c.id}-${c.credit}`}
                to={`/movie/${c.id}`}
                className="group overflow-hidden rounded-xl border border-white/5 bg-ink-800 transition hover:border-ember-400/40"
              >
                <div className="aspect-[2/3] w-full overflow-hidden bg-black/30">
                  {c.poster ? (
                    <img src={c.poster} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-[1.03]" />
                  ) : (
                    <div className="poster-fallback flex h-full items-center justify-center text-[11px] text-slate-500">no poster</div>
                  )}
                </div>
                <p className="truncate px-2 pt-1.5 text-[11.5px] font-medium text-slate-200">{c.title}</p>
                <p className="px-2 pb-2 text-[10.5px] text-slate-500">
                  <span className="text-slate-400">{c.year || 'TBA'}</span>
                  {c.role ? <span className="block truncate text-slate-500">{c.role}</span> : null}
                </p>
              </Link>
            ))}
          </div>
        </section>
      ) : null}
    </article>
  );
}
