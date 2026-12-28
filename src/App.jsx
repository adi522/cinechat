import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import ChatPanel from './components/ChatPanel.jsx';
import Home from './pages/Home.jsx';
import MoviePage from './pages/MoviePage.jsx';
import PersonPage from './pages/PersonPage.jsx';
import { ChatIcon, FilmIcon } from './components/Icons.jsx';
import { postChatStream } from './lib/api.js';

const ChatContext = createContext({ ask: () => {}, askAbout: () => {} });

/** Any page can put a question to the assistant without owning the chat state. */
export const useChat = () => useContext(ChatContext);

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

export default function App() {
  const [chatOpen, setChatOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [chatError, setChatError] = useState(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const ask = useCallback(async (text) => {
    setChatError(null);
    const history = messagesRef.current
      .filter((m) => !m.pending && m.mode !== 'error')
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.content }));
    const next = [...messagesRef.current, { role: 'user', content: text }, { role: 'assistant', pending: true, content: '' }];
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
      const data = await postChatStream([...history, { role: 'user', content: text }], {
        onToken: (delta) =>
          patchLast((m) => ({ pending: false, streaming: true, content: (m.content || '') + delta })),
        onReplace: (d) => {
          replaced = d;
          patchLast((m) => ({
            pending: false,
            streaming: false,
            content: d.answer,
            replaced: d.reason,
            notice:
              d.notice ||
              (d.reason === 'guardrail'
                ? 'A guardrail stopped this answer after it had started streaming, so the streamed text was withdrawn.'
                : 'The stream stopped partway, so the answer was replaced.'),
          }));
        },
      });
      // The API calls the reply `answer`; the message list needs `content` so it
      // can be replayed as conversation history on the next turn.
      setMessages((cur) => [
        ...cur.slice(0, -1),
        {
          role: 'assistant',
          ...data,
          content: data.answer,
          streaming: false,
          pending: false,
          replaced: replaced?.reason || null,
          notice: data.notice || (replaced?.reason === 'guardrail'
            ? 'A guardrail stopped this answer after it had started streaming, so the streamed text was withdrawn.'
            : undefined),
        },
      ]);
    } catch (err) {
      setMessages((cur) => cur.slice(0, -1));
      setChatError(err.message);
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
    />
  );

  return (
    <ChatContext.Provider value={{ ask, askAbout }}>
      <ScrollToTop />
      <div className="app-bg min-h-screen">
        <header className="sticky top-0 z-30 border-b border-white/5 bg-ink-900/85 backdrop-blur">
          <div className="mx-auto flex max-w-7xl items-center gap-2.5 px-4 py-3 sm:px-6">
            <span className="rounded-lg bg-ember-500/15 p-1.5 text-ember-400">
              <FilmIcon className="h-5 w-5" />
            </span>
            <p className="text-sm font-semibold tracking-tight text-white">CineChat</p>
          </div>
        </header>

        <main className="mx-auto max-w-7xl px-4 pb-32 pt-6 sm:px-6 lg:grid lg:pb-24 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-6">
          <div className="min-w-0">
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/movie/:id" element={<MoviePage />} />
              <Route path="/person/:id" element={<PersonPage />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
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
