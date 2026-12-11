import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyLiveEvent,
  classifyToolKind,
  createInitialLiveActivity,
  describeToolStartAction,
  parseLiveEventLine,
} from './liveActivity.ts';

test('describeToolStartAction generates friendly build labels for code and workspace tools', () => {
  const writeAction = describeToolStartAction('code_write_file', { path: 'src/button.ts' });
  assert.equal(writeAction.label, 'Building src/button.ts…');
  assert.equal(writeAction.target, 'src/button.ts');

  const patchAction = describeToolStartAction('code_edit_patch', { path: 'src/index.ts' });
  assert.equal(patchAction.label, 'Editing src/index.ts…');

  const testAction = describeToolStartAction('code_run_verify', {});
  assert.match(testAction.label, /sandbox/i);

  const artAction = describeToolStartAction('artifact_write', { title: 'System Architecture Spec' });
  assert.match(artAction.label, /Building artifact: System Architecture Spec/);
});

test('applyLiveEvent tracks live thinking, running/completed tool steps, and touched files', () => {
  let state = createInitialLiveActivity('Planning…', 'gemini-4', 1000);

  state = applyLiveEvent(state, {
    type: 'thought',
    text: 'First I should inspect src/index.ts before patching.',
    append: true,
  });
  assert.match(state.thinkingText, /inspect src\/index\.ts/);

  state = applyLiveEvent(state, {
    type: 'tool_start',
    id: 'step_1',
    toolName: 'code_edit_patch',
    label: 'Editing src/index.ts…',
    target: 'src/index.ts',
  });
  assert.equal(state.steps.length, 1);
  assert.equal(state.steps[0].status, 'running');
  assert.equal(state.steps[0].kind, 'write');
  assert.equal(state.phase, 'Editing src/index.ts…');

  state = applyLiveEvent(state, {
    type: 'file_change',
    path: 'src/index.ts',
    action: 'edited',
  });
  assert.deepEqual(state.touchedFiles, [{ path: 'src/index.ts', action: 'edited' }]);

  state = applyLiveEvent(state, {
    type: 'tool_done',
    id: 'step_1',
    toolName: 'code_edit_patch',
    label: 'Patched src/index.ts (1 edit)',
    outputSummary: 'Updated (42 lines)',
    status: 'completed',
    durationMs: 14,
  });
  assert.equal(state.steps[0].status, 'completed');
  assert.equal(state.steps[0].durationMs, 14);
  assert.equal(state.steps[0].label, 'Patched src/index.ts (1 edit)');
});

test('parseLiveEventLine and classifyToolKind handle valid and malformed NDJSON safely', () => {
  const evt = parseLiveEventLine('{"type":"phase","label":"Running tests"}');
  assert.ok(evt);
  assert.equal(evt.type, 'phase');

  assert.equal(parseLiveEventLine('not-json'), null);
  assert.equal(parseLiveEventLine(''), null);

  assert.equal(classifyToolKind('code_write_file'), 'write');
  assert.equal(classifyToolKind('code_run_verify'), 'test');
  assert.equal(classifyToolKind('web_research'), 'search');
  assert.equal(classifyToolKind('artifact_write'), 'artifact');
});
