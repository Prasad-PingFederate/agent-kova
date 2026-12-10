import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditProjectDefects,
  buildDefectFixPrompt,
  buildFeatureTestPrompt,
  discoverProjectFeatures,
} from './codeAnalyzer';
import type { VirtualProjectFile } from './types';

test('auditProjectDefects detects security, reliability, and coverage defects accurately', () => {
  const files: VirtualProjectFile[] = [
    {
      path: 'src/leaky.ts',
      language: 'typescript',
      content: `export function renderUnsafe(name: string, el: HTMLElement) {
  // TODO: escape input
  const raw = JSON.parse(name);
  if (raw == 1) {
    el.innerHTML = '<b>' + name + '</b>';
  }
  try {
    return eval('1 + 1');
  } catch {}
}
`,
    },
  ];

  const audit = auditProjectDefects(files);
  const rules = new Set(audit.defects.map((d) => d.ruleId));

  assert.equal(rules.has('unsafe_eval'), true);
  assert.equal(rules.has('dom_xss_sink'), true);
  assert.equal(rules.has('empty_catch'), true);
  assert.equal(rules.has('loose_equality'), true);
  assert.equal(rules.has('unguarded_json_parse'), true);
  assert.equal(rules.has('unresolved_marker'), true);
  assert.equal(rules.has('missing_unit_tests'), true);
  assert.equal(audit.criticalCount, 2);
});

test('discoverProjectFeatures indexes exported symbols and links matching test suites', () => {
  const files: VirtualProjectFile[] = [
    {
      path: 'src/math.ts',
      language: 'typescript',
      content: `export interface Vector2 { x: number; y: number; }
export function dot(a: Vector2, b: Vector2): number {
  return a.x * b.x + a.y * b.y;
}
export class Matrix {}
`,
    },
    {
      path: 'src/math.test.ts',
      language: 'typescript',
      content: `import test from 'node:test';\ntest('dot works', () => {});`,
    },
    {
      path: 'src/untested.ts',
      language: 'typescript',
      content: `export function formatSlug(v: string) { return v.trim().toLowerCase(); }`,
    },
  ];

  const features = discoverProjectFeatures(files);
  const mathMod = features.find((f) => f.path === 'src/math.ts');
  const untestedMod = features.find((f) => f.path === 'src/untested.ts');

  assert.ok(mathMod);
  assert.equal(mathMod.hasTests, true);
  assert.equal(mathMod.testFilePath, 'src/math.test.ts');
  assert.deepEqual(
    mathMod.symbols.map((s) => `${s.kind}:${s.name}`),
    ['interface:Vector2', 'function:dot', 'class:Matrix'],
  );

  assert.ok(untestedMod);
  assert.equal(untestedMod.hasTests, false);
});

test('auditProjectDefects returns zero defects on clean tested code', () => {
  const files: VirtualProjectFile[] = [
    {
      path: 'src/clean.ts',
      language: 'typescript',
      content: `export function add(a: number, b: number): number {
  if (a === 0) return b;
  return a + b;
}
`,
    },
    {
      path: 'src/clean.test.ts',
      language: 'typescript',
      content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { add } from './clean';
test('add', () => assert.equal(add(1, 2), 3));
`,
    },
  ];

  const audit = auditProjectDefects(files);
  assert.equal(audit.defects.length, 0);
  assert.equal(audit.criticalCount, 0);
  assert.equal(audit.untestedSourceCount, 0);
});

test('buildDefectFixPrompt and buildFeatureTestPrompt format actionable agent instructions', () => {
  const files: VirtualProjectFile[] = [
    {
      path: 'src/parser.ts',
      language: 'typescript',
      content: `export function parseCfg(raw: string) {\n  return JSON.parse(raw);\n}\n`,
    },
  ];
  const audit = auditProjectDefects(files);
  const fixPrompt = buildDefectFixPrompt(audit.defects, null);
  assert.match(fixPrompt, /unguarded_json_parse/);
  assert.match(fixPrompt, /missing_unit_tests/);

  const testPrompt = buildFeatureTestPrompt(audit.features[0]);
  assert.match(testPrompt, /src\/parser\.test\.ts/);
  assert.match(testPrompt, /parseCfg/);
});

import {
  computeSelectionRangeForLine,
  mergeStarterCodeProjects,
} from './codeProjectStore';

test('mergeStarterCodeProjects appends newly added starter projects without overwriting saved projects', () => {
  const existing = [
    {
      id: 'proj_rate_limiter',
      name: 'Custom Edited Rate Limiter',
      description: 'User modified',
      template: 'typescript' as const,
      files: [{ path: 'src/index.ts', language: 'typescript', content: 'export const x = 1;' }],
      baselineFiles: [],
      checkpoints: [],
      messages: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ];
  const merged = mergeStarterCodeProjects(existing);
  assert.equal(merged[0].name, 'Custom Edited Rate Limiter');
  assert.ok(merged.some((p) => p.id === 'proj_bug_hunt'));
});

test('computeSelectionRangeForLine resolves 1-based line offsets accurately', () => {
  const src = 'line one\nline two\nline three';
  const r2 = computeSelectionRangeForLine(src, 2);
  assert.equal(src.slice(r2.start, r2.end), 'line two');
  const rClamped = computeSelectionRangeForLine(src, 99);
  assert.equal(src.slice(rClamped.start, rClamped.end), 'line three');
});

