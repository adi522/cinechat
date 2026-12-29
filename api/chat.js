import { handleChat } from './_lib/chat-core.js';
import { createGenerationChain } from './_lib/providers.js';
import { readJsonBody, sendJson } from './_lib/http.js';
import { authorizeChat } from './_lib/chat-gate.js';
import { clientIp } from './_lib/auth.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return sendJson(res, 204, {});
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Use POST with {"messages":[...]}' });

  // The catalogue is public; the assistant is not. One gate for both the JSON
  // and the streamed path, before any work is done.
  const gate = await authorizeChat({ headers: req.headers || {}, ip: clientIp(req.headers || {}, req.socket?.remoteAddress || '') });
  if (!gate.ok) {
    if (gate.headers?.['Retry-After']) res.setHeader('Retry-After', gate.headers['Retry-After']);
    return sendJson(res, gate.status, gate.body);
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, 413, { error: err.message });
  }

  // NVIDIA first, then Groq, then OpenRouter, then the offline answerer.
  const models = createGenerationChain();
  const wantsStream = body?.stream === true || /text\/event-stream/.test(req.headers?.accept || '');

  // Which provider answered is operational metadata: it goes in a header for
  // the test runner and the logs, never in the body the reader receives.
  const markProvider = (result) => {
    const d = result?.diagnostics || {};
    if (d.provider) res.setHeader('x-cinechat-provider', String(d.provider));
    if (d.model) res.setHeader('x-cinechat-model', String(d.model));
  };

  if (!wantsStream) {
    const result = await handleChat({ messages: body?.messages, models, focus: body?.focus || null,
    focusKind: body?.focusKind || null });
    markProvider(result);
    return sendJson(res, result.status, result.body);
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();
  // An immediate comment frame: it costs nothing, keeps proxies from holding the
  // connection open silently, and makes "is this stream live?" answerable.
  res.write(': open\n\n');

  const send = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  let streamedText = '';
  const result = await handleChat({
    messages: body?.messages,
    models,
    focus: body?.focus || null,
    focusKind: body?.focusKind || null,
    onToken: (delta) => {
      streamedText += delta;
      send('token', { text: delta });
    },
  });

  markProvider(result);
  const payload = result.body || {};
  if (result.status !== 200) {
    send('error', { error: payload.error || `Request failed (${result.status})` });
    return res.end();
  }

  // The pre-generation checks return before anything is streamed, so those
  // refusals arrive as a normal `done` with no tokens ahead of them. The checks
  // that can only run on finished text may fire after the reader has already seen
  // part of an answer: say so explicitly and replace the text in one deliberate
  // step instead of leaving a half-answer on screen.
  const finalText = payload.answer || '';
  if (streamedText && finalText.trim() !== streamedText.trim()) {
    send('replace', {
      answer: finalText,
      reason: payload.mode === 'blocked' ? 'guardrail' : payload.notice ? 'stream-interrupted' : 'finalised',
      notice: payload.notice || null,
      guardrails: payload.guardrails || [],
    });
  }
  send('done', payload);
  return res.end();
}
