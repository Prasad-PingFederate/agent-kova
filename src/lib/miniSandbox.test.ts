import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSandboxedMiniHtml,
  computeNextRunIso,
  formatCountdownLabel,
  MINI_SANDBOX_CSP,
  validateMiniInput,
} from './miniSandbox';

test('buildSandboxedMiniHtml strips unsafe base/refresh/CSP tags and injects strict CSP', () => {
  const untrusted = `\`\`\`html
<!doctype html>
<html>
<head>
  <base href="https://evil.example/" />
  <meta http-equiv="refresh" content="0;url=https://evil.example" />
  <meta http-equiv="Content-Security-Policy" content="default-src *" />
  <title>Test Mini</title>
</head>
<body><h1>Hello</h1></body>
</html>
\`\`\``;

  const wrapped = buildSandboxedMiniHtml(untrusted, 'Test Mini');
  assert.ok(wrapped.includes(MINI_SANDBOX_CSP));
  assert.doesNotMatch(wrapped, /<base\b/i);
  assert.doesNotMatch(wrapped, /http-equiv="refresh"/i);
  assert.doesNotMatch(wrapped, /default-src \*/i);
  assert.ok(wrapped.includes('<h1>Hello</h1>'));
});

test('buildSandboxedMiniHtml wraps body-only fragments into a full sandboxed document', () => {
  const fragment = '<main><button>Click</button></main>';
  const wrapped = buildSandboxedMiniHtml(fragment, 'Fragment <script>');
  assert.ok(wrapped.startsWith('<!doctype html>'));
  assert.ok(wrapped.includes(MINI_SANDBOX_CSP));
  assert.ok(wrapped.includes('<title>Fragment script</title>'));
});

test('validateMiniInput enforces name, html presence, and size bounds', () => {
  assert.equal(
    validateMiniInput({ name: '', description: 'x', category: 'custom', html: '<p>hi</p>' }).ok,
    false,
  );
  assert.equal(
    validateMiniInput({ name: 'My Mini', description: 'x', category: 'custom', html: '' }).ok,
    false,
  );
  const valid = validateMiniInput({
    name: '  Budget Planner  ',
    description: 'Track monthly savings',
    category: 'calculator',
    html: '<div>Calculator</div>',
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.data?.name, 'Budget Planner');
  assert.equal(valid.data?.category, 'calculator');
});

test('computeNextRunIso and formatCountdownLabel compute accurate countdown strings', () => {
  const base = Date.parse('2026-12-10T00:00:00.000Z');
  const nextHour = computeNextRunIso('hourly', base);
  assert.equal(nextHour, '2026-12-10T01:00:00.000Z');
  assert.equal(formatCountdownLabel(nextHour, base), 'In 1h 0m');
  assert.equal(formatCountdownLabel(nextHour, base + 3600_000), 'Due now');
  assert.equal(computeNextRunIso('manual', base), null);
  assert.equal(formatCountdownLabel(null, base), 'On demand');
});
