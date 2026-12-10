import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySurgicalPatch,
  bundleHtmlProjectPreview,
  computeProjectDiffs,
  computeUnifiedDiff,
  grepProjectFiles,
  normalizeVirtualPath,
} from './codeDiff';

test('normalizeVirtualPath accepts clean relative paths and rejects traversal/secrets', () => {
  assert.equal(normalizeVirtualPath('src/utils/math.ts'), 'src/utils/math.ts');
  assert.equal(normalizeVirtualPath('./index.html'), 'index.html');
  assert.equal(normalizeVirtualPath('src\\app.js'), 'src/app.js');

  assert.throws(() => normalizeVirtualPath('../etc/passwd'), /Unsafe path segment/);
  assert.throws(() => normalizeVirtualPath('/etc/hosts'), /Absolute file paths/);
  assert.throws(() => normalizeVirtualPath('.env'), /Restricted path segment/);
  assert.throws(() => normalizeVirtualPath('config/.env.local'), /Restricted path segment/);
  assert.throws(() => normalizeVirtualPath('node_modules/pkg/index.js'), /Restricted path segment/);
});

test('applySurgicalPatch enforces unique exact match unless allowMultiple is true', () => {
  const src = 'const a = 1;\nconst b = 2;\nconst c = a + b;\n';
  const patched = applySurgicalPatch(src, 'const b = 2;', 'const b = 42;');
  assert.equal(patched.matchCount, 1);
  assert.ok(patched.updatedContent.includes('const b = 42;'));

  assert.throws(() => applySurgicalPatch(src, 'const z = 9;', 'const z = 0;'), /not found/);

  const dup = 'foo()\nbar()\nfoo()\n';
  assert.throws(() => applySurgicalPatch(dup, 'foo()', 'baz()'), /matched 2 locations/);
  const multi = applySurgicalPatch(dup, 'foo()', 'baz()', true);
  assert.equal(multi.matchCount, 2);
  assert.equal(multi.updatedContent, 'baz()\nbar()\nbaz()\n');
});

test('computeUnifiedDiff and computeProjectDiffs track additions, deletions, and statuses', () => {
  const before = 'line1\nline2\nline3\n';
  const after = 'line1\nline2-edited\nline3\nline4\n';
  const diff = computeUnifiedDiff(before, after, 'src/demo.ts');
  assert.ok(diff);
  assert.equal(diff.status, 'modified');
  assert.equal(diff.additions, 2);
  assert.equal(diff.deletions, 1);

  const projDiffs = computeProjectDiffs(
    [{ path: 'a.ts', content: 'old' }, { path: 'gone.ts', content: 'bye' }],
    [{ path: 'a.ts', content: 'new' }, { path: 'added.ts', content: 'hi' }],
  );
  assert.equal(projDiffs.length, 3);
  assert.deepEqual(
    projDiffs.map((d) => `${d.path}:${d.status}`),
    ['a.ts:modified', 'added.ts:added', 'gone.ts:deleted'],
  );
});

test('grepProjectFiles finds regex and literal matches with accurate line numbers', () => {
  const files = [
    { path: 'src/a.ts', content: 'export function solve() {\n  return 42;\n}' },
    { path: 'src/b.ts', content: 'const result = solve();\nconsole.log(result);' },
  ];
  const matches = grepProjectFiles(files, 'solve\\(');
  assert.equal(matches.length, 2);
  assert.equal(matches[0].path, 'src/a.ts');
  assert.equal(matches[0].line, 1);
  assert.equal(matches[1].path, 'src/b.ts');
  assert.equal(matches[1].line, 1);
});

test('bundleHtmlProjectPreview inlines local CSS/JS and enforces strict CSP', () => {
  const html = bundleHtmlProjectPreview([
    {
      path: 'index.html',
      content: '<html><head><link rel="stylesheet" href="styles.css" /></head><body><script src="app.js"></script></body></html>',
    },
    { path: 'styles.css', content: 'body { color: red; }' },
    { path: 'app.js', content: 'console.log("ok");' },
  ]);
  assert.ok(html);
  assert.ok(html.includes('Content-Security-Policy'));
  assert.ok(html.includes('body { color: red; }'));
  assert.ok(html.includes('console.log("ok");'));
});
