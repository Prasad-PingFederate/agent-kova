import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFileTree,
  clampPaneWidths,
  collectFolderPaths,
  matchesGitignoreRules,
  moveProjectFile,
  parseGitignoreRules,
  shouldIgnoreImportedPath,
  stripCommonImportRoot,
} from './codeFileTree';
import type { VirtualProjectFile } from './types';

test('buildFileTree creates sorted hierarchical folders before files', () => {
  const files: VirtualProjectFile[] = [
    { path: 'README.md', content: '# App' },
    { path: 'src/utils/format.ts', content: 'export const x = 1;' },
    { path: 'src/index.ts', content: 'export const y = 2;' },
  ];

  const tree = buildFileTree(files);
  assert.equal(tree.length, 2);
  assert.equal(tree[0].type, 'folder');
  assert.equal(tree[0].name, 'src');
  assert.equal(tree[1].type, 'file');
  assert.equal(tree[1].name, 'README.md');

  const srcChildren = tree[0].children ?? [];
  assert.equal(srcChildren[0].type, 'folder');
  assert.equal(srcChildren[0].name, 'utils');
  assert.equal(srcChildren[1].type, 'file');
  assert.equal(srcChildren[1].name, 'index.ts');

  assert.deepEqual(collectFolderPaths(files), ['src', 'src/utils']);
});

test('moveProjectFile moves files between folders and root and blocks duplicates', () => {
  const files: VirtualProjectFile[] = [
    { path: 'README.md', content: '# Hi' },
    { path: 'src/app.ts', content: 'export const a = 1;' },
    { path: 'src/README.md', content: '# Nested' },
  ];

  const movedToRoot = moveProjectFile(files, 'src/app.ts', '');
  assert.equal(movedToRoot.ok, true);
  if (movedToRoot.ok) {
    assert.equal(movedToRoot.newPath, 'app.ts');
    assert.ok(movedToRoot.files.some((f) => f.path === 'app.ts'));
  }

  const collision = moveProjectFile(files, 'README.md', 'src');
  assert.equal(collision.ok, false);
});

test('shouldIgnoreImportedPath skips node_modules, .git, secrets, binaries, generated bundles, and .gitignore rules', () => {
  assert.equal(shouldIgnoreImportedPath('my-app/node_modules/pkg/index.js'), true);
  assert.equal(shouldIgnoreImportedPath('my-app/.git/config'), true);
  assert.equal(shouldIgnoreImportedPath('my-app/.env.local'), true);
  assert.equal(shouldIgnoreImportedPath('my-app/assets/logo.png'), true);
  assert.equal(shouldIgnoreImportedPath('my-app/dev-dist/sw.js'), true);
  assert.equal(shouldIgnoreImportedPath('my-app/server/bundled/index.mjs'), true);
  assert.equal(shouldIgnoreImportedPath('my-app/public/vendor.min.js'), true);
  assert.equal(shouldIgnoreImportedPath('my-app/src/app.tsx'), false);
  assert.equal(shouldIgnoreImportedPath('my-app/.env.example'), false);

  const rules = parseGitignoreRules([
    '# generated artifacts',
    'dist/',
    '*.log',
    '.env*',
    '!.env.example',
    'standalone-ci-autopilot/',
  ].join('\n'));
  assert.equal(shouldIgnoreImportedPath('debug.log', rules), true);
  assert.equal(shouldIgnoreImportedPath('standalone-ci-autopilot/agent.mjs', rules), true);
  assert.equal(shouldIgnoreImportedPath('.env.example', rules), false);
  assert.equal(shouldIgnoreImportedPath('src/App.tsx', rules), false);
});

test('parseGitignoreRules handles anchored paths, globstars, CRLF, and negations', () => {
  const rules = parseGitignoreRules('/README.md\r\n**/generated/**\r\n*.tmp\r\n!keep.tmp\r\n*.txt\r\n!keep.txt\r\n');
  assert.equal(shouldIgnoreImportedPath('README.md', rules), true);
  assert.equal(shouldIgnoreImportedPath('apps/web/README.md', rules), false);
  assert.equal(shouldIgnoreImportedPath('src/generated/types.ts', rules), true);
  assert.equal(matchesGitignoreRules('cache/foo.tmp', rules), true);
  assert.equal(matchesGitignoreRules('cache/keep.tmp', rules), false);
  assert.equal(shouldIgnoreImportedPath('notes/scratch.txt', rules), true);
  assert.equal(shouldIgnoreImportedPath('notes/keep.txt', rules), false);
});

test('stripCommonImportRoot trims single shared folder prefix cleanly', () => {
  const mapped = stripCommonImportRoot(['kova-demo/src/index.ts', 'kova-demo/README.md']);
  assert.equal(mapped.get('kova-demo/src/index.ts'), 'src/index.ts');
  assert.equal(mapped.get('kova-demo/README.md'), 'README.md');
});

test('clampPaneWidths enforces min/max bounds and preserves center editor width', () => {
  const res = clampPaneWidths({
    containerWidth: 1180,
    explorerWidth: 360,
    agentWidth: 540,
  });
  assert.ok(res.explorerWidth >= 180);
  assert.ok(res.agentWidth >= 280);
  assert.ok(1180 - res.explorerWidth - res.agentWidth >= 340);
});
