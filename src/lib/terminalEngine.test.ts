import assert from 'node:assert/strict';
import test from 'node:test';
import {
  autocompleteTerminalInput,
  buildVirtualTree,
  computeVirtualFileStats,
  copyVirtualFile,
  findVirtualFiles,
  formatByteSize,
  listVirtualDir,
  moveVirtualFile,
  normalizeTerminalPath,
  parseTerminalCommand,
  readVirtualFile,
  recommendComputeTier,
  removeVirtualFile,
  sliceVirtualFileLines,
  touchVirtualFile,
  virtualDirExists,
} from './terminalEngine.ts';
import type { VirtualProjectFile } from './types.ts';

const SAMPLE_FILES: VirtualProjectFile[] = [
  { path: 'README.md', language: 'markdown', content: '# Demo\nHello world' },
  { path: 'src/index.ts', language: 'typescript', content: 'export const a = 1;\nexport const b = 2;' },
  { path: 'src/utils/math.ts', language: 'typescript', content: 'export const add = (x: number, y: number) => x + y;' },
  { path: 'src/index.test.ts', language: 'typescript', content: 'import assert from "node:assert";' },
];

test('parseTerminalCommand handles quoted arguments and whitespace cleanly', () => {
  const parsed = parseTerminalCommand('  ollama run qwen2.5-coder:1.5b "write a fizzbuzz function"  ');
  assert.equal(parsed.cmd, 'ollama');
  assert.deepEqual(parsed.args, ['run', 'qwen2.5-coder:1.5b', 'write a fizzbuzz function']);
  assert.equal(parsed.rawArgs, 'run qwen2.5-coder:1.5b "write a fizzbuzz function"');

  const empty = parseTerminalCommand('   ');
  assert.equal(empty.cmd, '');
  assert.deepEqual(empty.args, []);
});

test('normalizeTerminalPath safely resolves relative paths and never escapes root', () => {
  assert.equal(normalizeTerminalPath('', 'src/utils'), 'src/utils');
  assert.equal(normalizeTerminalPath('src/utils', '..'), 'src');
  assert.equal(normalizeTerminalPath('src', '../../../../etc/passwd'), 'etc/passwd');
  assert.equal(normalizeTerminalPath('src/utils', '/'), '');
  assert.equal(normalizeTerminalPath('src/utils', '~'), '');
  assert.equal(normalizeTerminalPath('src', './index.ts'), 'src/index.ts');
});

test('listVirtualDir lists sorted folders then files and reports missing directories', () => {
  const rootRes = listVirtualDir(SAMPLE_FILES, '');
  assert.equal(rootRes.ok, true);
  if (rootRes.ok) {
    assert.deepEqual(
      rootRes.entries.map((e) => e.name),
      ['src/', 'README.md'],
    );
  }

  const srcRes = listVirtualDir(SAMPLE_FILES, 'src');
  assert.equal(srcRes.ok, true);
  if (srcRes.ok) {
    assert.deepEqual(
      srcRes.entries.map((e) => e.name),
      ['utils/', 'index.test.ts', 'index.ts'],
    );
  }

  const missing = listVirtualDir(SAMPLE_FILES, '', 'does-not-exist');
  assert.equal(missing.ok, false);
});

test('virtualDirExists and buildVirtualTree reflect project structure', () => {
  assert.equal(virtualDirExists(SAMPLE_FILES, ''), true);
  assert.equal(virtualDirExists(SAMPLE_FILES, 'src'), true);
  assert.equal(virtualDirExists(SAMPLE_FILES, 'src/utils'), true);
  assert.equal(virtualDirExists(SAMPLE_FILES, 'nope'), false);

  const tree = buildVirtualTree(SAMPLE_FILES, 'demo');
  assert.match(tree, /^demo\n/);
  assert.match(tree, /src\//);
  assert.match(tree, /utils\//);
  assert.match(tree, /math\.ts/);
});

test('readVirtualFile returns numbered lines relative to cwd', () => {
  const res = readVirtualFile(SAMPLE_FILES, 'src', 'index.ts');
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.path, 'src/index.ts');
    assert.equal(res.totalLines, 2);
    assert.match(res.text, /1 │ export const a = 1;/);
    assert.match(res.text, /2 │ export const b = 2;/);
  }

  const missing = readVirtualFile(SAMPLE_FILES, 'src', 'missing.ts');
  assert.equal(missing.ok, false);
});

test('findVirtualFiles filters case-insensitively', () => {
  const hits = findVirtualFiles(SAMPLE_FILES, 'MATH');
  assert.deepEqual(
    hits.map((f) => f.path),
    ['src/utils/math.ts'],
  );
});

test('autocompleteTerminalInput completes commands, git/ollama subcommands, and paths', () => {
  const cmdHit = autocompleteTerminalInput('sys', SAMPLE_FILES, '');
  assert.equal(cmdHit.completed, 'sysinfo ');

  const subHit = autocompleteTerminalInput('ollama pu', SAMPLE_FILES, '');
  assert.equal(subHit.completed, 'ollama pull ');

  const gitHit = autocompleteTerminalInput('git st', SAMPLE_FILES, '');
  assert.equal(gitHit.completed, 'git status ');

  const pathHit = autocompleteTerminalInput('cat READ', SAMPLE_FILES, '');
  assert.equal(pathHit.completed, 'cat README.md ');

  const dirHit = autocompleteTerminalInput('cd sr', SAMPLE_FILES, '');
  assert.equal(dirHit.completed, 'cd src/');
});

test('touch, cp, mv, rm, head/tail, and wc manipulate virtual files safely', () => {
  const touched = touchVirtualFile(SAMPLE_FILES, 'src', 'notes.md', 'line1\nline2\nline3');
  assert.equal(touched.ok, true);
  if (!touched.ok) return;
  assert.equal(touched.path, 'src/notes.md');

  // Block unsafe .env path creation
  const unsafe = touchVirtualFile(touched.files, '', '.env', 'SECRET=1');
  assert.equal(unsafe.ok, false);

  const headRes = sliceVirtualFileLines(touched.files, 'src', 'notes.md', 'head', 2);
  assert.equal(headRes.ok, true);
  if (headRes.ok) {
    assert.match(headRes.text, /1 │ line1/);
    assert.doesNotMatch(headRes.text, /line3/);
  }

  const tailRes = sliceVirtualFileLines(touched.files, 'src', 'notes.md', 'tail', 1);
  assert.equal(tailRes.ok, true);
  if (tailRes.ok) {
    assert.match(tailRes.text, /3 │ line3/);
  }

  const wcRes = computeVirtualFileStats(touched.files, 'src', 'notes.md');
  assert.equal(wcRes.ok, true);
  if (wcRes.ok) {
    assert.equal(wcRes.total.lines, 3);
    assert.equal(wcRes.total.words, 3);
  }

  const copied = copyVirtualFile(touched.files, 'src', 'notes.md', 'notes-copy.md');
  assert.equal(copied.ok, true);
  if (!copied.ok) return;

  const moved = moveVirtualFile(copied.files, 'src', 'notes-copy.md', 'renamed.md');
  assert.equal(moved.ok, true);
  if (!moved.ok) return;
  assert.equal(moved.files.some((f) => f.path === 'src/renamed.md'), true);
  assert.equal(moved.files.some((f) => f.path === 'src/notes-copy.md'), false);

  const removed = removeVirtualFile(moved.files, 'src', 'renamed.md');
  assert.equal(removed.ok, true);
  if (removed.ok) {
    assert.equal(removed.files.some((f) => f.path === 'src/renamed.md'), false);
  }
});

test('formatByteSize and recommendComputeTier give accurate human output', () => {
  assert.equal(formatByteSize(4_700_000_000), '4.7 GB');
  assert.equal(formatByteSize(986_000_000), '986 MB');
  assert.equal(formatByteSize(0), '—');

  const lowEnd = recommendComputeTier({ cores: 4, memoryGb: 8, hasWebGpu: false });
  assert.equal(lowEnd.tier, 'cloud_recommended');
  assert.equal(lowEnd.recommendedLocalModel, 'qwen2.5-coder:1.5b');

  const strong = recommendComputeTier({ cores: 12, memoryGb: 32, hasWebGpu: true });
  assert.equal(strong.tier, 'strong_local');
});
