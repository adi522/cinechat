import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A hook that is used but never imported is a ReferenceError at render time,
 * and on the movie route that showed up as a blank black screen on a phone.
 * This walks every source file and checks the react import covers the hooks
 * the file actually calls.
 */
const ROOT = new URL('../src', import.meta.url).pathname;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(jsx|js)$/.test(name)) out.push(full);
  }
  return out;
}

const HOOKS = ['useState', 'useEffect', 'useRef', 'useMemo', 'useCallback', 'useContext', 'useReducer', 'useLayoutEffect'];

test('every hook a file calls is imported in that file', () => {
  const problems = [];
  for (const file of walk(ROOT)) {
    const source = readFileSync(file, 'utf8');
    const importLine = source.split('\n').find((line) => /from 'react'/.test(line) || /from "react"/.test(line)) || '';
    for (const hook of HOOKS) {
      const used = new RegExp(`\\b${hook}\\s*\\(`).test(source);
      if (!used) continue;
      const imported = new RegExp(`\\b${hook}\\b`).test(importLine);
      if (!imported) problems.push(`${file.replace(ROOT, 'src')} calls ${hook} without importing it`);
    }
  }
  assert.deepEqual(problems, []);
});

test('a render error has somewhere to land', () => {
  const app = readFileSync(join(ROOT, 'App.jsx'), 'utf8');
  assert.match(app, /<ErrorBoundary/, 'the routes are not wrapped in an error boundary');
  const boundary = readFileSync(join(ROOT, 'components/ErrorBoundary.jsx'), 'utf8');
  assert.match(boundary, /getDerivedStateFromError/);
  assert.match(boundary, /Back to the catalogue/);
});
