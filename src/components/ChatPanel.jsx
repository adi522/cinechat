import { useEffect, useRef, useState } from 'react';
import AnswerText from './AnswerText.jsx';
import { CloseIcon, SendIcon } from './Icons.jsx';

const CATALOGUE_QUESTIONS = [
  'Compare Inception and Interstellar. Which should I watch first?',
  'What should I watch tonight if I want something funny?',
  'Who directed Inception and how long is it?',
  'Which film here is rated highest?',
];

// Every suggestion is an object: a page with no subject still gets the
// catalogue set, and the renderer never sees a bare string.
const CATALOGUE_SUGGESTIONS = CATALOGUE_QUESTIONS.map((q) => ({ label: q, ask: q }));

/**
 * Suggestions are built from what the page actually holds: a film with no
 * trailer gets no trailer chip, and one with no rating gets no rating chip.
 */
function suggestionsFor(subject) {
  if (subject?.kind === 'home' && subject.titles?.length) {
    // Suggestions taken from the films the page is showing right now.
    return [
      ...subject.titles.slice(0, 2).map((title) => ({ label: `Who directed ${title}?`, ask: `Who directed ${title}?` })),
      { label: `What is ${subject.titles[0]} about?`, ask: `What is ${subject.titles[0]} about?` },
      { label: 'What should I watch tonight?', ask: 'What should I watch tonight if I want something good?' },
    ];
  }
  if (!subject) return CATALOGUE_SUGGESTIONS;
  if (subject.kind === 'film') {
    const title = subject.title;
    const list = [
      { label: `Who directed ${title}?`, ask: `Who directed ${title}?` },
      { label: 'How long is it?', ask: `How long is ${title}?` },
      { label: "Who's in the cast?", ask: `Who is in the cast of ${title}?` },
      { label: 'What is it about?', ask: `What is ${title} about?` },
      { label: 'Where can I watch it?', ask: `Where can I watch ${title}?` },
    ];
    if (subject.rating) list.push({ label: 'What is it rated?', ask: `What is the rating of ${title}?` });
    if (subject.trailerUrl) list.push({ label: 'Watch the trailer', href: subject.trailerUrl });
    return list;
  }
  if (subject.kind === 'person') {
    const name = subject.name;
    return [
      { label: `Which films is ${name} in?`, ask: `Which films is ${name} in?` },
      { label: `What is ${name} known for?`, ask: `What is ${name} known for?` },
    ];
  }
  return CATALOGUE_SUGGESTIONS;
}

function headingFor(subject) {
  if (subject?.kind === 'film') return `Ask about ${subject.title}`;
  if (subject?.kind === 'person') return `Ask about ${subject.name}`;
  return 'Ask the catalogue';
}

function Sources({ sources }) {
  if (!sources || !sources.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {sources.slice(0, 5).map((s) => (
        <a key={s.id} href={s.tmdbUrl} target="_blank" rel="noreferrer" className="chip text-[11px]">
          {s.title} <span className="text-slate-500">{s.year}</span>
        </a>
      ))}
    </div>
  );
}

export default function ChatPanel({
  open,
  onClose,
  messages,
  busy,
  onAsk,
  error,
  subject = null,
  authEnabled = false,
  signInDialogOpen = false,
  signedIn = true,
  userEmail = null,
  onRequestSignIn = () => {},
  onSignOut = () => {},
}) {
  // The assistant needs a signed-in person; the catalogue does not. When auth is
  // configured and nobody is signed in, the composer becomes a sign-in prompt.
  const locked = authEnabled && !signedIn;
  const [draft, setDraft] = useState('');
  const scrollRef = useRef(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

  const submit = (text) => {
    const value = (text ?? draft).trim();
    if (!value || busy) return;
    setDraft('');
    onAsk(value);
  };

  return (
    <section
      className={`fixed inset-x-0 bottom-0 z-40 flex h-[86vh] flex-col rounded-t-2xl border border-white/10 bg-ink-800 shadow-2xl transition-transform duration-300
        lg:static lg:h-[calc(100vh-11rem)] lg:translate-y-0 lg:rounded-2xl lg:shadow-none
        ${open ? 'translate-y-0' : 'translate-y-full lg:translate-y-0'}`}
      aria-label="CineChat assistant"
    >
      <header className="flex items-center justify-between border-b border-white/5 px-4 py-3">
        <div>
          <h2 className="truncate text-sm font-semibold text-white">{headingFor(subject)}</h2>
          <p className="text-[11px] text-slate-500">Grounded in the local index, or fetched from TMDB</p>
        </div>
        <div className="flex items-center gap-2">
          {signInDialogOpen ? null : (
            <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-white/5 lg:hidden" aria-label="Close chat">
              <CloseIcon className="h-4 w-4" />
            </button>
          )}
        </div>
      </header>

      <div ref={scrollRef} className="chat-scroll flex-1 space-y-3 overflow-y-auto px-3.5 py-4">
        {messages.length === 0 && (
          <div className="space-y-3">
            <p className="text-sm leading-relaxed text-slate-400">
              I answer from a local index of TMDB data, and from TMDB itself when you name a film the index does not
              carry. Every film I name links to its TMDB page, and I will not invent a plot, a director or a rating.
            </p>
            <p className="text-[10.5px] uppercase tracking-wider text-slate-600">Try asking</p>
            <div className="space-y-1.5">
              {suggestionsFor(subject).map((item) =>
                item.href ? (
                  <a
                    key={item.label}
                    href={item.href}
                    target="_blank"
                    rel="noreferrer"
                    className="block w-full rounded-lg border border-ember-400/30 bg-ember-400/[0.08] px-3 py-2 text-left text-xs text-ember-400 transition hover:border-ember-400/60"
                  >
                    {item.label}
                  </a>
                ) : (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => (locked ? onRequestSignIn() : onAsk(item.ask, subject?.id))}
                    className="block w-full rounded-lg border border-white/5 bg-white/[0.03] px-3 py-2 text-left text-xs text-slate-300 transition hover:border-ember-400/40 hover:text-white"
                  >
                    {item.label}
                  </button>
                )
              )}
            </div>
            <p className="pt-1 text-[11px] leading-relaxed text-slate-600">
              Or type a title, a director, or a mood like "something funny tonight".
            </p>
          </div>
        )}

        {messages.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className="flex justify-end">
              <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-ember-500/15 px-3 py-2 text-sm text-ember-400/95">{m.content}</p>
            </div>
          ) : (
            <div key={i} className={`fade-in max-w-[95%] rounded-2xl rounded-bl-sm border px-3 py-2 ${m.mode === 'blocked' ? 'border-ember-400/30 bg-ember-400/[0.06]' : 'border-white/5 bg-ink-700'}`}>
              {m.pending ? (
                <span className="flex items-center gap-1 py-1 text-slate-500">
                  <span className="typing-dot" />
                  <span className="typing-dot" />
                  <span className="typing-dot" />
                </span>
              ) : (
                <>
                  <div className="text-slate-200">
                    <AnswerText text={m.content} sources={m.sources} />
                    {m.streaming ? <span className="ml-0.5 inline-block h-3.5 w-[2px] animate-pulse bg-ember-400 align-middle" aria-hidden /> : null}
                  </div>
                  {m.notice ? <p className="mt-1.5 text-[11px] text-amber-300/80">{m.notice}</p> : null}
                  <Sources sources={m.sources} />
                </>
              )}
            </div>
          )
        )}

        {error ? <p className="rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs text-red-300">{error}</p> : null}
      </div>

      {locked && !signInDialogOpen ? (
        <div className="border-t border-white/5 p-3">
          <div className="rounded-xl border border-white/10 bg-ink-900/80 px-3 py-3">
            <p className="text-xs text-slate-400">Sign in to ask CineChat a question. Browsing the catalogue stays open to everyone.</p>
            <button
              type="button"
              onClick={onRequestSignIn}
              className="mt-2 w-full rounded-lg bg-ember-500 px-3 py-2 text-sm font-semibold text-ink-900 hover:bg-ember-400"
            >
              Sign in
            </button>
          </div>
        </div>
      ) : locked ? null : (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="border-t border-white/5 p-3"
      >
        <div className="flex items-end gap-2 rounded-xl border border-white/10 bg-ink-900/80 px-3 py-2 focus-within:border-ember-400/50">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            rows={1}
            maxLength={1200}
            placeholder={
              subject && (subject.kind === 'film' || subject.kind === 'person')
                ? `Ask about ${subject.title || subject.name}...`
                : 'Ask about a film...'
            }
            className="max-h-24 flex-1 resize-none bg-transparent text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !draft.trim()}
            className="rounded-lg bg-ember-500 p-1.5 text-ink-900 transition enabled:hover:bg-ember-400 disabled:opacity-40"
            aria-label="Send"
          >
            <SendIcon className="h-4 w-4" />
          </button>
        </div>
        {signedIn && userEmail ? (
          <p className="mt-1.5 flex items-center justify-between text-[11px] text-slate-600">
            <span>Signed in as {userEmail}</span>
            <button type="button" onClick={onSignOut} className="hover:text-slate-400">Sign out</button>
          </p>
        ) : null}
      </form>
      )}
    </section>
  );
}
