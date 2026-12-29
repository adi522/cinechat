async function json(res) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const getHealth = () => fetch('/api/health').then(json);

export const getMovies = (params = {}) => {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)).toString();
  return fetch(`/api/movies${qs ? `?${qs}` : ''}`).then(json);
};

export const getMovie = (id, region = 'IN') => fetch(`/api/movie?id=${encodeURIComponent(id)}&region=${region}`).then(json);

export const getPerson = (id) => fetch(`/api/person?id=${encodeURIComponent(id)}`).then(json);

const authHeaders = (accessToken) => (accessToken ? { Authorization: `Bearer ${accessToken}` } : {});

export const postChat = (messages, { accessToken = null } = {}) =>
  fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(accessToken) },
    body: JSON.stringify({ messages }),
  }).then(json);

/**
 * Same endpoint, streamed. Events are `token` (a text delta), `replace` (the
 * finished text differs from what was streamed, so swap it out) and `done` (the
 * full result: sources, mode, provider). Resolves with the `done` payload.
 */
export async function postChatStream(messages, { onToken, onReplace, focus = null, focusKind = null, accessToken = null } = {}) {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...authHeaders(accessToken) },
    body: JSON.stringify({ messages, stream: true, ...(focus ? { focus, focusKind } : {}) }),
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    const err = new Error(data.error || `Request failed (${res.status})`);
    // The caller needs to know this one is a sign-in problem, not a failure.
    err.status = res.status;
    err.signInRequired = Boolean(data.signInRequired);
    err.rateLimited = Boolean(data.rateLimited);
    err.retryAfter = data.retryAfter || null;
    throw err;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let final = null;

  const handle = (chunk) => {
    const lines = chunk.split('\n');
    const event = (lines.find((l) => l.startsWith('event:')) || '').slice(6).trim();
    const raw = lines.filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
    if (!raw) return;
    const data = JSON.parse(raw);
    if (event === 'token') onToken?.(data.text);
    else if (event === 'replace') onReplace?.(data);
    else if (event === 'done') final = data;
    else if (event === 'error') throw new Error(data.error || 'The answer failed.');
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let split;
    while ((split = buffer.indexOf('\n\n')) >= 0) {
      handle(buffer.slice(0, split));
      buffer = buffer.slice(split + 2);
    }
  }
  if (buffer.trim()) handle(buffer);
  if (!final) throw new Error('The stream ended before the answer finished.');
  return final;
}

/** One person's own signals: the server takes the user from the bearer token. */
async function signalToken() {
  const { currentSession } = await import('./auth.js');
  const session = await currentSession();
  return session?.access_token || null;
}

export async function postSignal(signal) {
  const token = await signalToken();
  if (!token) return null;
  const res = await fetch('/api/signals', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(signal),
  });
  if (!res.ok) throw new Error(`signals ${res.status}`);
  return res.json();
}

export async function getSignals() {
  const token = await signalToken();
  if (!token) return { signals: [] };
  const res = await fetch('/api/signals', { headers: authHeaders(token) });
  if (!res.ok) throw new Error(`signals ${res.status}`);
  return res.json();
}
