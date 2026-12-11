import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeGitStatus,
  formatUnifiedDiffText,
  gitAdd,
  gitBranch,
  gitCheckout,
  gitCommit,
  gitDiff,
  gitLog,
  gitReset,
  initGitRepo,
  parsePublicGitHubRepoRef,
} from './virtualGit.ts';
import type { VirtualProjectFile } from './types.ts';

const BASE_FILES: VirtualProjectFile[] = [
  { path: 'README.md', language: 'markdown', content: '# App\nInitial docs' },
  { path: 'src/index.ts', language: 'typescript', content: 'export const version = 1;' },
];

test('initGitRepo and computeGitStatus report clean initial tree and detect edits/untracked files', () => {
  const repo = initGitRepo({ projectId: 'p1', files: BASE_FILES, timestamp: '2026-12-10T00:00:00Z' });
  const initialStatus = computeGitStatus(repo, BASE_FILES);
  assert.equal(initialStatus.clean, true);
  assert.equal(initialStatus.branch, 'main');
  assert.ok(initialStatus.headHash);

  const editedFiles: VirtualProjectFile[] = [
    BASE_FILES[0],
    { path: 'src/index.ts', language: 'typescript', content: 'export const version = 2;' },
    { path: 'src/new.ts', language: 'typescript', content: 'export const x = 42;' },
  ];
  const dirty = computeGitStatus(repo, editedFiles);
  assert.equal(dirty.clean, false);
  assert.deepEqual(dirty.unstaged, [{ path: 'src/index.ts', status: 'modified' }]);
  assert.deepEqual(dirty.untracked, ['src/new.ts']);
});

test('gitAdd, gitDiff, gitCommit, and gitLog record history and unified diffs accurately', () => {
  const repo = initGitRepo({ projectId: 'p1', files: BASE_FILES, timestamp: '2026-12-10T00:00:00Z' });
  const editedFiles: VirtualProjectFile[] = [
    BASE_FILES[0],
    { path: 'src/index.ts', language: 'typescript', content: 'export const version = 2;' },
    { path: 'src/helper.ts', language: 'typescript', content: 'export const ok = true;' },
  ];

  const unstagedDiff = gitDiff(repo, editedFiles);
  assert.equal(unstagedDiff.length, 1);
  assert.match(formatUnifiedDiffText(unstagedDiff), /\+export const version = 2;/);

  const added = gitAdd(repo, editedFiles, ['.']);
  assert.equal(added.ok, true);
  if (!added.ok) return;

  const stagedDiff = gitDiff(added.repo, editedFiles, { staged: true });
  assert.equal(stagedDiff.length, 2);

  const committed = gitCommit(added.repo, editedFiles, {
    message: 'Bump version and add helper',
    timestamp: '2026-12-10T00:05:00Z',
  });
  assert.equal(committed.ok, true);
  if (!committed.ok) return;
  assert.equal(committed.filesChanged, 2);

  const cleanAfter = computeGitStatus(committed.repo, editedFiles);
  assert.equal(cleanAfter.clean, true);

  const history = gitLog(committed.repo);
  assert.equal(history.length, 2);
  assert.equal(history[0].message, 'Bump version and add helper');
  assert.equal(history[1].message, 'Initial commit');
});

test('gitBranch, gitCheckout, and gitReset switch branches and restore working files cleanly', () => {
  const repo = initGitRepo({ projectId: 'p1', files: BASE_FILES, timestamp: '2026-12-10T00:00:00Z' });

  const coFeature = gitCheckout(repo, BASE_FILES, 'feature/test', { createBranch: true });
  assert.equal(coFeature.ok, true);
  if (!coFeature.ok) return;
  assert.equal(coFeature.repo.currentBranch, 'feature/test');

  const featureFiles: VirtualProjectFile[] = [
    ...BASE_FILES,
    { path: 'src/feature.ts', language: 'typescript', content: 'export const feat = 1;' },
  ];
  const added = gitAdd(coFeature.repo, featureFiles, ['.']);
  assert.equal(added.ok, true);
  if (!added.ok) return;
  const committed = gitCommit(added.repo, featureFiles, {
    message: 'Add feature file',
    timestamp: '2026-12-10T00:10:00Z',
  });
  assert.equal(committed.ok, true);
  if (!committed.ok) return;

  // Switching back to main removes src/feature.ts from working files
  const backToMain = gitCheckout(committed.repo, featureFiles, 'main');
  assert.equal(backToMain.ok, true);
  if (!backToMain.ok) return;
  assert.equal(backToMain.updatedFiles.some((f) => f.path === 'src/feature.ts'), false);

  // Branch listing and deletion
  const listed = gitBranch(backToMain.repo);
  assert.equal(listed.ok, true);
  if (listed.ok) {
    assert.deepEqual(listed.branches, ['feature/test', 'main']);
  }

  // Hard reset on modified file restores HEAD content
  const brokenFiles: VirtualProjectFile[] = [
    { path: 'README.md', language: 'markdown', content: 'CORRUPTED' },
    BASE_FILES[1],
  ];
  const resetRes = gitReset(backToMain.repo, brokenFiles, { hard: true, ref: 'HEAD' });
  assert.equal(resetRes.ok, true);
  if (resetRes.ok) {
    assert.equal(resetRes.updatedFiles.find((f) => f.path === 'README.md')?.content, '# App\nInitial docs');
  }
});

test('parsePublicGitHubRepoRef validates github.com URLs and rejects unsafe hosts or traversal', () => {
  const urlOk = parsePublicGitHubRepoRef('https://github.com/vercel/next.js.git');
  assert.equal(urlOk.ok, true);
  if (urlOk.ok) {
    assert.equal(urlOk.owner, 'vercel');
    assert.equal(urlOk.repo, 'next.js');
    assert.equal(urlOk.canonicalUrl, 'https://github.com/vercel/next.js');
  }

  const shortOk = parsePublicGitHubRepoRef('facebook/react');
  assert.equal(shortOk.ok, true);

  assert.equal(parsePublicGitHubRepoRef('http://github.com/a/b').ok, false);
  assert.equal(parsePublicGitHubRepoRef('https://evil.internal/a/b').ok, false);
  assert.equal(parsePublicGitHubRepoRef('https://user:pass@github.com/a/b').ok, false);
  assert.equal(parsePublicGitHubRepoRef('https://github.com/../etc').ok, false);
  assert.equal(parsePublicGitHubRepoRef('file:///etc/passwd').ok, false);
});
