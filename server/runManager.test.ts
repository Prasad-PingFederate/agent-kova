import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendRunEvent,
  clearManagedRunsForTest,
  createManagedRun,
  getManagedRun,
  getReplayEventsAfter,
  subscribeToRun,
} from './runManager.ts';
import { createInitialWorkspace } from '../src/lib/seedData.ts';

test('runManager buffers events and replays cleanly after Last-Event-ID', () => {
  clearManagedRunsForTest();
  const ws = createInitialWorkspace();
  const run = createManagedRun({
    sessionId: 'sess_test',
    prompt: 'Test mission',
    history: [],
    soul: ws.soul,
    memories: [],
    skills: [],
    thinkingLevel: 'LOW',
    enableWebSearch: false,
  });

  const liveDelivered: number[] = [];
  const unsub = subscribeToRun(run.runId, (stored) => {
    liveDelivered.push(stored.seq);
  });

  appendRunEvent(run.runId, { type: 'phase', phase: 'Step 1' });
  appendRunEvent(run.runId, {
    type: 'tool_start',
    id: 'step_1',
    toolName: 'sandbox_compute',
    label: 'Computing',
  });
  appendRunEvent(run.runId, {
    type: 'result',
    payload: {
      reply: 'Done',
      modelUsed: 'gemini-4-hydrogen',
      thinkingLevel: 'LOW',
      durationMs: 120,
      toolTraces: [],
      citations: [],
      mutations: {
        newMemories: [],
        newArtifacts: [],
        newSkills: [],
        updatedSkills: [],
        newAutomations: [],
        recalledMemoryIds: [],
      },
    },
  });

  unsub?.();
  assert.deepEqual(liveDelivered, [1, 2, 3]);
  assert.equal(getManagedRun(run.runId)?.status, 'completed');

  const replayedFrom1 = getReplayEventsAfter(run.runId, '1');
  assert.equal(replayedFrom1.length, 2);
  assert.equal(replayedFrom1[0].seq, 2);
  assert.equal(replayedFrom1[1].seq, 3);
});
