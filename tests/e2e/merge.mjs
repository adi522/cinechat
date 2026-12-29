/** Merges chunked live runs (/tmp/e2e-live-*.json) into one table. */
import { readdirSync, readFileSync } from 'node:fs';
const files = readdirSync('/tmp').filter((f) => /^e2e-live-.*\.json$/.test(f));
const results = [];
for (const f of files) {
  const j = JSON.parse(readFileSync(`/tmp/${f}`, 'utf8'));
  results.push(...(j.results || []));
}
results.sort((a, b) => a.id - b.id);
const byCat = {};
for (const r of results) {
  byCat[r.cat] ||= { pass: 0, fail: 0 };
  byCat[r.cat][r.ok ? 'pass' : 'fail']++;
}
const pass = results.filter((r) => r.ok).length;
console.log(`cases ${results.length}  pass ${pass}  fail ${results.length - pass}  (${Math.round((pass / results.length) * 100)}%)`);
for (const [cat, v] of Object.entries(byCat)) console.log(`  ${cat.padEnd(11)} ${v.pass}/${v.pass + v.fail}`);
console.log('\nFAILURES');
for (const r of results.filter((x) => !x.ok)) {
  console.log(`#${r.id} [${r.cat}] ${(r.turns || [r.q]).join(' -> ')}`);
  console.log(`   ${r.problems.join('; ')}`);
  console.log(`   answered: ${String(r.answer).slice(0, 200).replace(/\n/g, ' ')}`);
}
