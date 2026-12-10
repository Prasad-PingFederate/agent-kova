import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWorkspaceExportBundle,
  compileSystemInstruction,
  formatAgentApiError,
  isValidEntityId,
  parseSkillMarkdown,
  rankRelevantMemories,
  rankSessionHistory,
  sanitizeExternalUrl,
  selectActiveSkills,
  serializeSkillMarkdown,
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

test('compileSystemInstruction uses progressive skill disclosure and preloadedSkillSlugs', () => {
  const ws = createInitialWorkspace();
  const prompt = compileSystemInstruction({
    soul: ws.soul,
    memories: ws.memories,
    skills: ws.skills,
    prompt: 'Compare Hermes and OpenClaw architecture',
  });
  assert.match(prompt, /# Identity: Kova/);
  assert.match(prompt, /# Available Skills Catalog/);
  assert.match(prompt, /# Preloaded Active Modular Skills/);
  assert.match(prompt, /# Recalled Long-Term Memory Vault/);

  const routed = compileSystemInstruction({
    soul: ws.soul,
    memories: ws.memories,
    skills: ws.skills,
    prompt: 'Quick generic greeting',
    preloadedSkillSlugs: ['quantitative-infra-modeler'],
  });
  assert.match(routed, /Quantitative Financial & Infra Modeler/);
});

test('parseSkillMarkdown and serializeSkillMarkdown preserve open SKILL.md frontmatter', () => {
  const ws = createInitialWorkspace();
  const sample = ws.skills[0];
  const md = serializeSkillMarkdown(sample);
  assert.match(md, /^---\nname: "/);

  const parsed = parseSkillMarkdown(md);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data?.name, sample.name);
  assert.equal(parsed.data?.slug, sample.slug);
  assert.equal(parsed.data?.category, sample.category);
  assert.deepEqual(parsed.data?.triggers, sample.triggers);
  assert.match(parsed.data?.instructions ?? '', /Break the topic into/);
});

test('rankSessionHistory surfaces matching prior missions cleanly', () => {
  const results = rankSessionHistory(
    [
      {
        id: 's1',
        title: 'Firestore Security Audit',
        summary: 'Verified per-user isolation rules.',
        updatedAt: '2026-12-08T10:00:00Z',
        snippet: 'All collections require verified email ownerId checks.',
      },
      {
        id: 's2',
        title: 'Token Cost Economics',
        summary: 'Computed 25k session run rate.',
        updatedAt: '2026-12-09T10:00:00Z',
        snippet: 'Used eco vision frames and gemini-decision-1 routing.',
      },
    ],
    'decision routing token cost',
  );
  assert.equal(results.length, 1);
  assert.equal(results[0].id, 's2');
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
