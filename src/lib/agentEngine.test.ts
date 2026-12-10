import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWorkspaceExportBundle,
  compileSystemInstruction,
  formatAgentApiError,
  isValidEntityId,
  rankRelevantMemories,
  sanitizeExternalUrl,
  selectActiveSkills,
  slugifySkillName,
  validateAutomationInput,
  validateMemoryInput,
  validateSkillInput,
} from './agentEngine';
import { createInitialWorkspace } from './seedData';

test('rankRelevantMemories surfaces top lexical and tag matches', () => {
  const ws = createInitialWorkspace();
  const matches = rankRelevantMemories(ws.memories, 'typescript react architecture');
  assert.ok(matches.length >= 1);
  assert.equal(matches[0].memory.id, 'mem_ts_strict');
});

test('selectActiveSkills matches prompt triggers cleanly', () => {
  const ws = createInitialWorkspace();
  const matched = selectActiveSkills(ws.skills, 'Calculate our token pricing economics and budget');
  assert.ok(matched.some((s) => s.slug === 'quantitative-infra-modeler'));
});

test('compileSystemInstruction weaves SOUL, skills, and recalled memories', () => {
  const ws = createInitialWorkspace();
  const prompt = compileSystemInstruction({
    soul: ws.soul,
    memories: ws.memories,
    skills: ws.skills,
    prompt: 'Compare Hermes and OpenClaw architecture',
  });
  assert.match(prompt, /# Identity: Kova/);
  assert.match(prompt, /# Active Modular Skills/);
  assert.match(prompt, /# Recalled Long-Term Memory Vault/);
});

test('sanitizeExternalUrl allows http/https and blocks javascript/data URLs', () => {
  assert.equal(sanitizeExternalUrl('https://example.com/docs'), 'https://example.com/docs');
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeExternalUrl('data:text/html,<script>alert(1)</script>'), null);
});

test('blueprint validators enforce required fields and bounds', () => {
  assert.equal(isValidEntityId('mem_valid_123'), true);
  assert.equal(isValidEntityId('../bad/path'), false);
  assert.equal(slugifySkillName('PR Security & Perf Reviewer!'), 'pr-security-perf-reviewer');

  assert.equal(
    validateMemoryInput({ title: '', content: 'Valid', category: 'fact', tags: [] }).ok,
    false,
  );
  assert.equal(
    validateMemoryInput({
      title: 'Strict TS',
      content: 'Avoid any types in handlers.',
      category: 'preference',
      tags: ['typescript', 'quality'],
    }).ok,
    true,
  );
  assert.equal(
    validateSkillInput({
      name: 'Audit Skill',
      description: 'Audits APIs',
      instructions: '1. Check auth.',
      category: 'engineering',
      triggers: ['audit'],
    }).ok,
    true,
  );
  assert.equal(
    validateAutomationInput({
      name: 'Morning Brief',
      prompt: 'Summarize AI news',
      cadence: 'daily',
      scheduleLabel: '',
    }).data?.scheduleLabel,
    'Daily at 08:00 local',
  );
});

test('buildWorkspaceExportBundle serializes valid kova-workspace JSON', () => {
  const ws = createInitialWorkspace();
  const json = buildWorkspaceExportBundle({
    soul: ws.soul,
    memories: ws.memories,
    skills: ws.skills,
    automations: ws.automations,
    sessions: ws.sessions,
    artifacts: ws.artifacts,
  });
  const parsed = JSON.parse(json);
  assert.equal(parsed.schema, 'kova-workspace/1.0');
  assert.equal(parsed.memories.length, ws.memories.length);
  assert.equal(parsed.skills.length, ws.skills.length);
});

test('formatAgentApiError produces clean human-readable messages from raw SDK JSON', () => {
  const quotaErr = formatAgentApiError(
    new Error('{"error":{"code":429,"message":"You exceeded your current quota","status":"RESOURCE_EXHAUSTED"}}'),
  );
  assert.equal(quotaErr.status, 429);
  assert.match(quotaErr.message, /quota limit reached/i);
  assert.ok(!quotaErr.message.includes('{"error"'));

  const keyErr = formatAgentApiError(new Error('PERMISSION_DENIED: invalid key'));
  assert.equal(keyErr.status, 401);
  assert.match(keyErr.message, /Settings > Secrets/i);
});
