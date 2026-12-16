import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFolderAndFileIndex,
  formatBytes,
  searchIndexedEntries,
  summarizeDeviceMatchesForAgent,
} from './deviceSearch';
import {
  filterGoogleTasks,
  formatTaskDueLabel,
  summarizeTasksForAgent,
  toDateInputValue,
  validateTaskInput,
} from './googleTasks';
import type { GoogleTaskItem } from './types';

test('validateTaskInput validates title, notes, and RFC 3339 due date formatting', () => {
  assert.equal(validateTaskInput({ title: '   ' }).ok, false);
  assert.equal(validateTaskInput({ title: 'Ship v2', dueDate: '12/10/2026' }).ok, false);

  const valid = validateTaskInput({
    title: '  Review Project_Alpha folder  ',
    notes: 'Check build output and push release notes',
    dueDate: '2026-12-15',
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.data?.title, 'Review Project_Alpha folder');
  assert.equal(valid.data?.due, '2026-12-15T00:00:00.000Z');
  assert.equal(toDateInputValue(valid.data?.due), '2026-12-15');
  assert.match(formatTaskDueLabel(valid.data?.due), /Dec 15, 2026/);
});

test('filterGoogleTasks and summarizeTasksForAgent handle open, completed, and search queries', () => {
  const sample: GoogleTaskItem[] = [
    {
      id: 't1',
      title: 'Fix Vite WebSocket error',
      notes: 'Attach HMR to HTTP server',
      status: 'completed',
    },
    {
      id: 't2',
      title: 'Inspect Project_Alpha repo',
      notes: 'Verify package.json and tests',
      status: 'needsAction',
      due: '2026-12-20T00:00:00.000Z',
    },
  ];

  assert.equal(filterGoogleTasks(sample, 'open', '').length, 1);
  assert.equal(filterGoogleTasks(sample, 'completed', '').length, 1);
  assert.equal(filterGoogleTasks(sample, 'all', 'project_alpha').length, 1);

  const summary = summarizeTasksForAgent('My Tasks', sample);
  assert.match(summary, /1 open, 1 completed/);
  assert.match(summary, /Inspect Project_Alpha repo/);
  assert.doesNotMatch(summary, /Fix Vite WebSocket error/);
});

test('buildFolderAndFileIndex and searchIndexedEntries find folders like Project_Alpha accurately', () => {
  const index = buildFolderAndFileIndex([
    { relativePath: 'Projects/Project_Alpha/README.md', name: 'README.md', sizeBytes: 2048 },
    { relativePath: 'Projects/Project_Alpha/src/app.ts', name: 'app.ts', sizeBytes: 4096 },
    { relativePath: 'Projects/OtherApp/index.html', name: 'index.html', sizeBytes: 512 },
  ]);

  const matches = searchIndexedEntries(index, 'Project_Alpha');
  assert.ok(matches.length >= 2);
  assert.equal(matches[0].kind, 'folder');
  assert.equal(matches[0].name, 'Project_Alpha');
  assert.equal(matches[0].relativePath, 'Projects/Project_Alpha');
  assert.equal(matches[0].childCount, 2);

  assert.equal(formatBytes(2048), '2.0 KB');
  const brief = summarizeDeviceMatchesForAgent('Projects', 'Project_Alpha', matches);
  assert.match(brief, /\[Folder\] Projects\/Project_Alpha/);
});
