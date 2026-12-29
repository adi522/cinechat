import { useEffect, useState } from 'react';
import { buildProfile, loadSignals } from '../lib/signals.js';

/** The signed-in account, and what it has looked at. */
export default function Profile({ session, onSignOut }) {
  const [profile, setProfile] = useState(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!session) return;
      const signals = await loadSignals();
      if (alive) setProfile(buildProfile(signals));
    })();
    return () => {
      alive = false;
    };
  }, [session]);

  if (!session) {
    return (
      <section className="card-surface px-5 py-8 text-center text-sm text-slate-400">
        Sign in from the assistant panel to see your profile.
      </section>
    );
  }

  return (
    <section className="card-surface p-5">
      <h1 className="text-lg font-semibold tracking-tight text-white">My Profile</h1>
      <p className="mt-1 text-sm text-slate-400">{session.user?.email || 'Signed in'}</p>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-[11px] uppercase tracking-wider text-slate-500">Searches</dt>
          <dd className="mt-0.5 text-slate-200">{profile ? profile.searches : '—'}</dd>
        </div>
        <div>
          <dt className="text-[11px] uppercase tracking-wider text-slate-500">Films opened</dt>
          <dd className="mt-0.5 text-slate-200">{profile ? profile.views : '—'}</dd>
        </div>
      </dl>
      {profile?.topics?.length ? (
        <div className="mt-4">
          <p className="text-[11px] uppercase tracking-wider text-slate-500">Topics</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {profile.topics.slice(0, 8).map((t) => (
              <span key={t.topic} className="chip text-[11px]">{t.topic}</span>
            ))}
          </div>
        </div>
      ) : null}
      <button
        type="button"
        onClick={onSignOut}
        className="mt-5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-300 hover:bg-white/5"
      >
        Logout
      </button>
    </section>
  );
}
