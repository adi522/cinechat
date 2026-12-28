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

export const postChat = (messages) =>
  fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages }),
  }).then(json);
