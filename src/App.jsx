import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ChatPanel from './components/ChatPanel.jsx';
import MovieCard from './components/MovieCard.jsx';
import MovieModal from './components/MovieModal.jsx';
import Row from './components/Row.jsx';
import { ChatIcon, FilmIcon, GithubIcon, SearchIcon } from './components/Icons.jsx';
import { getHealth, getMovies, postChat } from './lib/api.js';

const SORTS = [
  { id: 'popularity', label: 'Popular' },
  { id: 'rating', label: 'Rating' },
  { id: 'year', label: 'Newest' },
  { id: 'title', label: 'A-Z' },
];

export default function App() {
  const [health, setHealth] = useState(null);
  const [movies, setMovies] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [genre, setGenre] = useState('All');
  const [sort, setSort] = useState('popularity');
  const [yearFrom, setYearFrom] = useState('');
  const [minRating, setMinRating] = useState('');
  const [rows, setRows] = useState({ trending: [], nowPlaying: [], topRated: [] });
  const [selected, setSelected] = useState(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [chatError, setChatError] = useState(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  useEffect(() => {
    getHealth().then(setHealth).catch(() => setHealth(null));
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 250);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getMovies({ q: debounced, sort, yearFrom, minRating, limit: 60 })
      .then((data) => {
        if (cancelled) return;
        setMovies(data.movies);
        setTotal(data.total);
      })
      .catch(() => !cancelled && setMovies([]))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [debounced, sort, yearFrom, minRating]);

  useEffect(() => {
    let cancelled = false;
    Promise.all(['trending', 'nowPlaying', 'topRated'].map((row) => getMovies({ row, limit: 12 }).then((d) => [row, d.movies]).catch(() => [row, []])))
      .then((pairs) => !cancelled && setRows(Object.fromEntries(pairs)));
    return () => {
      cancelled = true;
    };
  }, []);

  const genres = useMemo(() => {
    const counts = new Map();
    for (const m of movies) for (const g of m.genres) counts.set(g, (counts.get(g) || 0) + 1);
    return ['All', ...[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g)];
  }, [movies]);

  const visible = useMemo(
    () => (genre === 'All' ? movies : movies.filter((m) => m.genres.includes(genre))),
    [movies, genre]
  );

  const filtering = Boolean(debounced) || genre !== 'All' || Boolean(yearFrom) || Boolean(minRating);
  const rowSource = health?.corpus?.source === 'tmdb' ? 'live TMDB rows' : 'derived from the offline fixture';

  const ask = useCallback(async (text) => {
    setChatError(null);
    const history = messagesRef.current
      .filter((m) => !m.pending && m.mode !== 'error')
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.content }));
    const next = [...messagesRef.current, { role: 'user', content: text }, { role: 'assistant', pending: true }];
    setMessages(next);
    setBusy(true);
    try {
      const data = await postChat([...history, { role: 'user', content: text }]);
      // The API calls the reply `answer`; the message list needs `content` so it
      // can be replayed as conversation history on the next turn.
      setMessages((cur) => [...cur.slice(0, -1), { role: 'assistant', ...data, content: data.answer }]);
    } catch (err) {
      setMessages((cur) => cur.slice(0, -1));
      setChatError(err.message);
    } finally {
      setBusy(false);
    }
  }, []);

  const askAbout = (text) => {
    setSelected(null);
    setChatOpen(true);
    ask(text);
  };

  const generation = health?.generation;
  const nameOf = (p) => (p === 'nvidia' ? 'NVIDIA' : p === 'groq' ? 'Groq' : p === 'openrouter' ? 'OpenRouter' : null);
  const chainLabel = generation?.mode === 'live'
    ? [generation.provider, ...(generation.fallbackProviders || [])].map(nameOf).filter(Boolean).join(' \u2192 ')
    : null;

  return (
    <div className="app-bg min-h-screen">
      <header className="sticky top-0 z-30 border-b border-white/5 bg-ink-900/85 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="rounded-lg bg-ember-500/15 p-1.5 text-ember-400">
              <FilmIcon className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-semibold tracking-tight text-white">CineChat</p>
              <p className="text-[11px] text-slate-500">TMDB index · BM25 retrieval · cited answers</p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            <span className="hidden rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-slate-400 sm:inline">
              {health ? `${health.corpus.docCount} films · ${health.corpus.source}` : 'loading index'}
            </span>
            <span
              title={generation?.model ? `${generation.provider} · ${generation.model}` : 'no model key set'}
              className={`whitespace-nowrap rounded-full border px-2.5 py-1 ${
                generation?.mode === 'live'
                  ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300'
                  : 'border-sky-400/30 bg-sky-400/10 text-sky-300'
              }`}
            >
              {generation?.mode === 'live' ? `${chainLabel} · live` : 'offline mode'}
            </span>
            <a
              href="https://github.com/adi522"
              target="_blank"
              rel="noreferrer"
              className="rounded-full border border-white/10 bg-white/5 p-1.5 text-slate-400 transition hover:text-white"
              aria-label="GitHub"
            >
              <GithubIcon className="h-4 w-4" />
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:grid lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-6">
        <div>
          <div className="max-w-2xl">
            <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              Ask a film. Get an answer you can trace.
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
              Browse the catalogue, then ask about it. Every answer is retrieved from the same TMDB text you see here,
              cites the film it came from, and refuses when the index doesn't cover the question.
            </p>
          </div>

          <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center">
            <label className="relative flex-1">
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search titles, people, genres..."
                className="w-full rounded-xl border border-white/10 bg-ink-800 py-2.5 pl-9 pr-3 text-sm text-slate-200 placeholder:text-slate-600 focus:border-ember-400/50 focus:outline-none"
              />
            </label>
            <div className="flex gap-1 rounded-xl border border-white/10 bg-ink-800 p-1">
              {SORTS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSort(s.id)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs transition ${sort === s.id ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'}`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {genres.slice(0, 12).map((g) => (
              <button key={g} type="button" onClick={() => setGenre(g)} className={`chip ${genre === g ? 'chip-active' : ''}`}>
                {g}
              </button>
            ))}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
            <label className="flex items-center gap-1.5">
              From
              <select
                value={yearFrom}
                onChange={(e) => setYearFrom(e.target.value)}
                className="rounded-lg border border-white/10 bg-ink-800 px-2 py-1 text-xs text-slate-300 focus:border-ember-400/50 focus:outline-none"
              >
                <option value="">any year</option>
                <option value="2020">2020</option>
                <option value="2015">2015</option>
                <option value="2010">2010</option>
                <option value="2000">2000</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              Rated
              <select
                value={minRating}
                onChange={(e) => setMinRating(e.target.value)}
                className="rounded-lg border border-white/10 bg-ink-800 px-2 py-1 text-xs text-slate-300 focus:border-ember-400/50 focus:outline-none"
              >
                <option value="">any rating</option>
                <option value="8.5">8.5+</option>
                <option value="8">8.0+</option>
                <option value="7.5">7.5+</option>
              </select>
            </label>
            {filtering ? (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setGenre('All');
                  setYearFrom('');
                  setMinRating('');
                }}
                className="rounded-lg border border-white/10 px-2 py-1 text-xs text-slate-400 hover:text-white"
              >
                clear
              </button>
            ) : null}
            <span className="ml-auto text-slate-600">
              {filtering ? `${visible.length} of ${total}` : `${total}`} films
            </span>
          </div>

          {!filtering ? (
            <>
              <Row title="Trending this week" subtitle={rowSource} movies={rows.trending} onOpen={setSelected} />
              <Row title="Now playing" subtitle={rowSource} movies={rows.nowPlaying} onOpen={setSelected} />
              <Row title="Top rated" subtitle={rowSource} movies={rows.topRated} onOpen={setSelected} />
            </>
          ) : null}

          <div className="mt-6">
            {loading ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="aspect-[2/3] animate-pulse rounded-xl border border-white/5 bg-ink-800" />
                ))}
              </div>
            ) : visible.length ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                {visible.map((m) => (
                  <MovieCard key={m.id} movie={m} onOpen={setSelected} />
                ))}
              </div>
            ) : (
              <div className="card-surface px-5 py-10 text-center text-sm text-slate-400">
                Nothing in the index matches that. Try a title, a director or a genre that's in the catalogue.
              </div>
            )}
          </div>
        </div>

        <div className="hidden lg:block">
          <div className="sticky top-20">
            <ChatPanel
              open
              onClose={() => {}}
              messages={messages}
              busy={busy}
              onAsk={ask}
              error={chatError}
            />
          </div>
        </div>
      </main>

      <div className="lg:hidden">
        <ChatPanel open={chatOpen} onClose={() => setChatOpen(false)} messages={messages} busy={busy} onAsk={ask} error={chatError} />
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

      <MovieModal movie={selected} onClose={() => setSelected(null)} onAsk={askAbout} onOpenMovie={setSelected} />
    </div>
  );
}
