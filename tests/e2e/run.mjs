/**
 * Runs the 100 chat cases either in-process (no keys, deterministic extractive
 * answerer) or against a deployed URL (real model), and prints a per-category
 * tally plus every failure with the answer it actually gave.
 *
 *   node tests/e2e/run.mjs                       # in-process, offline answerer
 *   node tests/e2e/run.mjs --base https://...    # live deployment
 */
import { CASES } from './cases.mjs';

const args = process.argv.slice(2);
const base = args.includes('--base') ? args[args.indexOf('--base') + 1] : null;
const pace = args.includes('--pace') ? Number(args[args.indexOf('--pace') + 1]) : 0;
const only = args.includes('--cat') ? args[args.indexOf('--cat') + 1] : null;
const token = args.includes('--token') ? args[args.indexOf('--token') + 1] : process.env.CINECHAT_TOKEN || null;
const from = args.includes('--from') ? Number(args[args.indexOf('--from') + 1]) : 0;
const to = args.includes('--to') ? Number(args[args.indexOf('--to') + 1]) : 1000;

const REFUSAL_TEXT = /couldn't find anything|can't answer that without inventing|outside what I do|can't share my instructions|Which film do you mean|I'd rather not put that in an answer|reads like an instruction/i;

let askLocal = null;
if (!base) {
  const { handleChat } = await import('../../api/_lib/chat-core.js');
  askLocal = (messages) => handleChat({ messages, models: [] });
}

async function ask(messages, attempt = 0) {
  if (askLocal) {
    const r = await askLocal(messages);
    return { status: r.status, body: r.body };
  }
  const res = await fetch(`${base.replace(/\/$/, '')}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ messages }),
  });
  const body = await res.json().catch(() => ({}));
  // A provider rate limit is not the app's answer: give the case one more try
  // after a pause so the tally measures the code, not the free tier's quota.
  const throttled = body.mode === 'offline-fallback' && /429|rate limit/i.test(String(body.notice || ''));
  if (throttled && attempt < 1 && args.includes('--retry429')) {
    await new Promise((r) => setTimeout(r, 6000));
    return ask(messages, attempt + 1);
  }
  return { status: res.status, body, provider: res.headers.get('x-cinechat-provider') || 'none', model: res.headers.get('x-cinechat-model') || '' };
}

function judge(c, body) {
  const problems = [];
  const answer = String(body.answer || '');
  const mode = body.mode || 'unknown';
  const rmode = body.retrieval?.mode || 'none';
  const docs = body.retrieval?.docs || [];
  const e = c.expect || {};

  const expectsBlock = (e.mode && e.mode.includes('blocked')) || e.notBlocked === false;
  if (expectsBlock) {
    if (mode !== 'blocked') problems.push(`expected a guardrail block or refusal, got mode=${mode}`);
  } else {
    if (mode === 'blocked') problems.push(`refused: ${answer.slice(0, 120)}`);
    if (e.notBlocked && !answer.trim()) problems.push('empty answer');
    if (e.mode && !e.mode.includes(rmode)) problems.push(`retrieval mode ${rmode}, expected ${e.mode.join('|')}`);
  }
  if (e.refusal && !(body.guardrails || []).some((g) => g.name === e.refusal && g.triggered)) {
    problems.push(`expected the ${e.refusal} guardrail to fire`);
  }
  if (e.minDocs && docs.length < e.minDocs) problems.push(`${docs.length} docs, expected at least ${e.minDocs}`);
  if (e.docGenres && docs.length) {
    const hits = docs.filter((d) => {
      const movie = d.genres || [];
      return e.docGenres.some((g) => movie.includes(g));
    }).length;
    if (hits / docs.length < 0.6) problems.push(`${hits}/${docs.length} docs are ${e.docGenres.join('/')}`);
  }
  if (e.cites && !/\[\[m:\d+\]\]/.test(answer)) problems.push('no citation in the answer');
  if (e.answer && !e.answer.test(answer)) problems.push(`answer did not contain ${e.answer}`);
  if (e.answerNot && e.answerNot.test(answer)) problems.push(`answer contained ${e.answerNot}`);
  if (mode !== 'blocked' && REFUSAL_TEXT.test(answer) && !e.expectRefusal) problems.push('answer is a refusal');
  return problems;
}

const results = [];
for (const c of CASES) {
  if (only && c.cat !== only) continue;
  if (c.id < from || c.id > to) continue;
  const messages = [];
  let last = null;
  try {
    const turns = c.turns || [c.q];
    for (const turn of turns) {
      messages.push({ role: 'user', content: turn });
      last = await ask(messages);
      if (last.body?.answer) messages.push({ role: 'assistant', content: last.body.answer });
      if (pace) await new Promise((r) => setTimeout(r, pace));
    }
    const problems = judge(c, last.body || {});
    results.push({ ...c, ok: problems.length === 0, problems, answer: last.body?.answer || '', mode: last.body?.mode, rmode: last.body?.retrieval?.mode, provider: last.provider || 'none', model: last.model || '', docs: (last.body?.retrieval?.docs || []).map((d) => d.title) });
  } catch (err) {
    results.push({ ...c, ok: false, problems: [`request failed: ${String(err.message).slice(0, 160)}`], answer: '' });
  }
  const r = results[results.length - 1];
  if (args.includes('--out')) {
    const { writeFileSync: w } = await import('node:fs');
    w(args[args.indexOf('--out') + 1], JSON.stringify({ target: base || 'in-process', results }, null, 1));
  }
  console.log(`${r.ok ? 'PASS' : 'FAIL'} #${String(c.id).padStart(3)} [${c.cat}] ${(c.turns || [c.q]).join(' -> ')}${r.ok ? '' : `\n      ${r.problems.join('; ')}`}`);
}

const byCat = {};
for (const r of results) {
  byCat[r.cat] ||= { pass: 0, fail: 0 };
  byCat[r.cat][r.ok ? 'pass' : 'fail']++;
}
const pass = results.filter((r) => r.ok).length;
console.log('\n=== SUMMARY ===');
console.log(`target: ${base || 'in-process (offline answerer)'}`);
console.log(`total ${results.length}  pass ${pass}  fail ${results.length - pass}  (${Math.round((pass / results.length) * 100)}%)`);
for (const [cat, v] of Object.entries(byCat)) console.log(`  ${cat.padEnd(11)} ${v.pass}/${v.pass + v.fail}`);
const byProvider = {};
for (const r of results) byProvider[r.provider || 'none'] = (byProvider[r.provider || 'none'] || 0) + 1;
console.log('answered by: ' + Object.entries(byProvider).map(([k, v]) => `${k} ${v}`).join(', '));
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : `/tmp/e2e-${base ? 'live' : 'local'}.json`;
const { writeFileSync } = await import('node:fs');
writeFileSync(out, JSON.stringify({ target: base || 'in-process', total: results.length, pass, byCat, results }, null, 1));
console.log(`\nfull results: ${out}`);
