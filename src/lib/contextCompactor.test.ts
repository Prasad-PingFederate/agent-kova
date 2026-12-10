import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCompactRepoMap,
  buildDeterministicCompactionSummary,
  compactMessageHistory,
  estimateContextMetrics,
  extractContextMentions,
  parseSlashCommand,
} from './contextCompactor.ts';
import type { VirtualProjectFile } from './types.ts';

const SAMPLE_FILES: VirtualProjectFile[] = [
  {
    path: 'src/math.ts',
    language: 'typescript',
    content: 'export function add(a: number, b: number) { return a + b; }\nexport class Calc {}\n',
  },
  {
    path: 'src/math.test.ts',
    language: 'typescript',
    content: "import test from 'node:test';\ntest('add', () => {});\n",
  },
];

test('parseSlashCommand parses /compact with focus and rejects unknown commands', () => {
  const c1 = parseSlashCommand('/compact preserve auth decisions');
  assert.deepEqual(c1, { command: 'compact', args: 'preserve auth decisions' });

  const c2 = parseSlashCommand('/repo-map');
  assert.deepEqual(c2, { command: 'repo-map', args: '' });

  assert.equal(parseSlashCommand('/unknowncmd hello'), null);
  assert.equal(parseSlashCommand('normal prompt'), null);
});

test('buildCompactRepoMap produces Aider-style symbol map with test linkage', () => {
  const map = buildCompactRepoMap(SAMPLE_FILES);
  assert.ok(map.includes('src/math.ts'));
  assert.ok(map.includes('export function add'));
  assert.ok(map.includes('[tested by src/math.test.ts]'));
});

test('extractContextMentions resolves @file, @repomap, and @defects into grounded context', () => {
  const res = extractContextMentions({
    prompt: 'Refactor @src/math.ts using @repomap and fix @defects',
    files: SAMPLE_FILES,
    auditResult: {
      defects: [
        {
          id: 'd1',
          path: 'src/math.ts',
          line: 1,
          column: 1,
          severity: 'warning',
          category: 'quality',
          ruleId: 'TEST_RULE',
          title: 'Sample warning',
          message: 'msg',
          suggestion: 'Fix it',
          snippet: 'add',
        },
      ],
      features: [],
      criticalCount: 0,
      warningCount: 1,
      infoCount: 0,
      untestedSourceCount: 0,
      summary: '1 warning',
    },
  });

  assert.deepEqual(res.mentionedFiles, ['src/math.ts']);
  assert.equal(res.includeRepoMap, true);
  assert.equal(res.includeDefects, true);
  assert.ok(res.injectedContext.includes('### Referenced File: src/math.ts'));
  assert.ok(res.injectedContext.includes('Sample warning'));
});

test('compactMessageHistory compresses older turns and reduces estimated token usage', () => {
  const longText = 'Detailed engineering trace and discussion. '.repeat(45);
  const messages = [
    { id: 'm1', role: 'user' as const, content: `Goal 1: ${longText}`, createdAt: '2026-01-01T00:00:00Z' },
    { id: 'm2', role: 'assistant' as const, content: `Done 1: ${longText}`, createdAt: '2026-01-01T00:01:00Z' },
    { id: 'm3', role: 'user' as const, content: `Goal 2: ${longText}`, createdAt: '2026-01-01T00:02:00Z' },
    { id: 'm4', role: 'assistant' as const, content: `Done 2: ${longText}`, createdAt: '2026-01-01T00:03:00Z' },
    { id: 'm5', role: 'user' as const, content: 'Latest follow-up question', createdAt: '2026-01-01T00:04:00Z' },
  ];

  const summary = buildDeterministicCompactionSummary({
    messages: messages.slice(0, 3),
    files: SAMPLE_FILES,
    focus: 'math module',
  });
  const { compactedMessages, meta } = compactMessageHistory({
    messages,
    summaryText: summary,
    checkpointId: 'ckpt_1',
    modelUsed: 'qwen2.5-coder:14b',
    focus: 'math module',
    keepTailCount: 1,
  });

  assert.equal(compactedMessages.length, 2);
  assert.equal(meta.compactedMessageCount, 4);
  assert.ok(meta.savedTokens > 500, `Expected significant savings, got ${meta.savedTokens}`);

  const metrics = estimateContextMetrics({
    messages: compactedMessages,
    files: SAMPLE_FILES,
    contextLimit: 8192,
  });
  assert.ok(metrics.percentUsed < 50);
});
