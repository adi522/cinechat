import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Link, Route, Routes, useLocation } from 'react-router-dom';
import ChatPanel from './components/ChatPanel.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import Home from './pages/Home.jsx';
import MoviePage from './pages/MoviePage.jsx';
import PersonPage from './pages/PersonPage.jsx';
import Personalisation from './pages/Personalisation.jsx';
import Profile from './pages/Profile.jsx';
import { ChatIcon, FilmIcon } from './components/Icons.jsx';
import { postChatStream } from './lib/api.js';
import AuthDialog from './components/AuthDialog.jsx';
import { authEnabled, currentSession, onAuthChange, signOut } from './lib/auth.js';

const ChatContext = createContext({ ask: () => {}, askAbout: () => {}, setSubject: () => {} });

/** Any page can put a question to the assistant without owning the chat state. */
export const useChat = () => useContext(ChatContext);

/**
 * A page tells the chat what it is showing, so the panel's heading and its
 * suggestions follow the page instead of staying catalogue-level everywhere.
 */
export function usePageSubject(subject) {
  const { setSubject } = useContext(ChatContext);
  useEffect(() => {
    setSubject(subject || null);
    return () => setSubject(null);
  }, [JSON.stringify(subject), setSubject]);
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

export default function App() {
  const { pathname } = useLocation();
  const [chatOpen, setChatOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [chatError, setChatError] = useState(null);
  const [subject, setSubject] = useState(null);
  const [session, setSession] = useState(null);
  const [authOpen, setAuthOpen] = useState(false);
  // The token is read at send time, so a refreshed session is used without
  // re-creating the ask callback.
  const sessionRef = useRef(null);
  sessionRef.current = session;

  useEffect(() => {
    let live = true;
    currentSession().then((s) => {
      if (live) setSession(s);
    });
    const off = onAuthChange((s) => setSession(s));
    return () => {
      live = false;
      off();
    };
  }, []);
  // `ask` is memoised, so it reads the current subject through a ref rather than
  // a value captured on the first render.
  const subjectRef = useRef(subject);
  subjectRef.current = subject;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const ask = useCallback(async (text, focusOverride = null, focusKind = null) => {
    const question = String(text ?? '').trim();
    // Nothing typed is not a question: say nothing rather than sending an empty
    // turn that the API has to reject.
    if (!question) return;
    setChatError(null);
    const history = messagesRef.current
      .filter((m) => !m.pending && m.mode !== 'error' && typeof m.content === 'string' && m.content.trim())
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.content }));
    // The film the previous answer was about, so "tell me more" has something to
    // resolve against even when that answer did not repeat the title.
    const previous = [...messagesRef.current].reverse().find((m) => m.role === 'assistant' && m.sources?.length);
    // A suggestion tapped on a film or person page already knows its subject.
    const focus = focusOverride || previous?.sources?.[0]?.id || null;
    const next = [...messagesRef.current, { role: 'user', content: question }, { role: 'assistant', pending: true, content: '' }];
    setMessages(next);
    setBusy(true);

    // Tokens arrive one at a time, so the last message is rewritten as they land.
    const patchLast = (patch) =>
      setMessages((cur) => {
        const copy = [...cur];
        const last = copy.length - 1;
        if (last < 0 || copy[last].role !== 'assistant') return cur;
        copy[last] = { ...copy[last], ...patch };
        return copy;
      });

    let replaced = null;
    try {
      const data = await postChatStream([...history, { role: 'user', content: question }], {
        accessToken: sessionRef.current?.access_token || null,
        focus,
        focusKind:
          focusKind ||
          (focusOverride && subjectRef.current?.kind === 'person' ? 'person' : focusOverride ? 'film' : null),
        onToken: (delta) =>
          patchLast((m) => ({ pending: false, streaming: true, content: (m.content || '') + delta })),
        onReplace: (d) => {
          replaced = d;
          // The reader sees the refusal and nothing else: no commentary about
          // streaming, no explanation of the machinery behind it.
          patchLast(() => ({ pending: false, streaming: false, content: d.answer, replaced: d.reason }));
        },
      });
      // The API calls the reply `answer`; the message list needs `content` so it
      // can be replayed as conversation history on the next turn.
      setMessages((cur) => [
        ...cur.slice(0, -1),
        {
          role: 'assistant',
          ...data,
          content: data.answer || '',
          streaming: false,
          pending: false,
          replaced: replaced?.reason || null,
          notice: data.notice,
        },
      ]);
    } catch (err) {
      setMessages((cur) => cur.slice(0, -1));
      setChatError(err.message);
      // The API says when the problem is "who are you" rather than "something
      // broke", so the dialog opens instead of leaving a dead error line.
      if (err.signInRequired) setAuthOpen(true);
    } finally {
      setBusy(false);
    }
  }, []);

  const askAbout = useCallback(
    (text) => {
      setChatOpen(true);
      ask(text);
    },
    [ask]
  );

  const chat = (
    <ChatPanel
      open={chatOpen}
      onClose={() => setChatOpen(false)}
      messages={messages}
      busy={busy}
      onAsk={ask}
      error={chatError}
      subject={subject}
      authEnabled={authEnabled}
      signInDialogOpen={authOpen}
      signedIn={Boolean(session)}
      userEmail={session?.user?.email || null}
      onRequestSignIn={() => setAuthOpen(true)}
      onSignOut={() => signOut()}
    />
  );

  return (
    <ChatContext.Provider value={{ ask, askAbout, setSubject }}>
      <ScrollToTop />
      <AuthDialog open={authOpen} onClose={() => setAuthOpen(false)} />
      <div className="app-bg min-h-screen">
        <header className="sticky top-0 z-30 border-b border-white/5 bg-ink-900/85 backdrop-blur">
          <div className="mx-auto flex max-w-7xl items-center gap-2.5 px-4 py-3 sm:px-6">
            <span className="rounded-lg bg-ember-500/15 p-1.5 text-ember-400">
              <FilmIcon className="h-5 w-5" />
            </span>
            <p className="text-sm font-semibold tracking-tight text-white">CineChat</p>
            {session ? (
              <nav className="ml-auto flex items-center gap-1 text-[12px]">
                <Link to="/personal" className="whitespace-nowrap rounded-lg px-2 py-1.5 text-slate-300 transition hover:bg-white/5 hover:text-white">
                  Personalisation
                </Link>
                <Link to="/profile" className="whitespace-nowrap rounded-lg px-2 py-1.5 text-slate-300 transition hover:bg-white/5 hover:text-white">
                  My Profile
                </Link>
                <button
                  type="button"
                  onClick={() => signOut()}
                  className="rounded-lg px-2.5 py-1.5 text-slate-400 transition hover:bg-white/5 hover:text-white"
                >
                  Logout
                </button>
              </nav>
            ) : null}
          </div>
        </header>

        <main className="mx-auto max-w-7xl px-4 pb-32 pt-6 sm:px-6 lg:grid lg:pb-24 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-6">
          <div className="min-w-0">
            <ErrorBoundary resetKey={pathname}>
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/movie/:id" element={<MoviePage />} />
                <Route path="/person/:id" element={<PersonPage />} />
                <Route path="/personal" element={<Personalisation signedIn={Boolean(session)} />} />
                <Route path="/profile" element={<Profile session={session} onSignOut={() => signOut()} />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </ErrorBoundary>
          </div>

          <div className="hidden lg:block">
            <div className="sticky top-20">{chat}</div>
          </div>
        </main>

        <div className="lg:hidden">
          {chat}
          {!chatOpen && (
            <button
              type="button"
              onClick={() => setChatOpen(true)}
              className="fixed bottom-5 right-5 z-30 flex items-center gap-2 rounded-full bg-ember-500 px-4 py-3 text-sm font-semibold text-ink-900 shadow-glow"
            >
              <ChatIcon className="h-4 w-4" /> Ask CineChat
            </button>
          )}
        </div>
      </div>
    </ChatContext.Provider>
  );
}

function NotFound() {
  return (
    <div className="card-surface px-5 py-10 text-center text-sm text-slate-400">
      That page is not part of CineChat.{' '}
      <a href="/" className="text-ember-400 hover:underline">
        Back to the catalogue
      </a>
      .
    </div>
  );
}
