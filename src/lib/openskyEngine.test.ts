import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assessOpenSkyBatchSafety,
  describeDesktopPrivacyRoute,
  LocalOpenSkyCommandSession,
  normalizeOpenSkyShortcut,
  resolveOpenSkyAppName,
  spokenApprovalAnswer,
  validateOpenSkySteps,
} from './openskyEngine.ts';
import { buildLocalBridgeRunnerScript } from './localBridge.ts';

test('resolveOpenSkyAppName and normalizeOpenSkyShortcut normalize aliases cleanly', () => {
  assert.equal(resolveOpenSkyAppName('Google Chrome'), 'chrome');
  assert.equal(resolveOpenSkyAppName('VS Code'), 'vscode');
  assert.equal(resolveOpenSkyAppName('File Explorer'), 'files');
  assert.equal(resolveOpenSkyAppName('System Settings'), 'settings');

  assert.equal(normalizeOpenSkyShortcut('Cmd + C'), 'primary+c');
  assert.equal(normalizeOpenSkyShortcut('Control + Option + Return'), 'ctrl+alt+enter');
  assert.equal(normalizeOpenSkyShortcut('Win + Left Arrow'.replace('Left Arrow', 'arrow_left')), 'meta+left');
});

test('validateOpenSkySteps enforces 14-action allowlist, 0..1000 bounds, and batch size <= 8', () => {
  const valid = validateOpenSkySteps([
    { action: 'open', text: 'Google Chrome', effect: 'none' },
    { action: 'click', x: 420, y: 210, effect: 'none' },
    { action: 'box', x: 100, y: 100, w: 200, h: 120, effect: 'none' },
    { action: 'press', text: 'cmd+l', effect: 'none' },
    { action: 'scroll', dy: 300, effect: 'none' },
  ]);
  assert.equal(valid[0].text, 'chrome');
  assert.equal(valid[3].text, 'primary+l');

  assert.throws(() => validateOpenSkySteps([]), /1–8/);
  assert.throws(() => validateOpenSkySteps([{ action: 'open', text: 'rm -rf', effect: 'none' }]), /allow-listed/i);
  assert.throws(() => validateOpenSkySteps([{ action: 'click', x: 1200, y: 100, effect: 'none' }]), /0\.\.1000/);
  assert.throws(() => validateOpenSkySteps([{ action: 'box', x: 900, y: 100, w: 200, h: 50, effect: 'none' }]), /bounds/);
  assert.throws(() => validateOpenSkySteps([{ action: 'press', text: 'ctrl++a', effect: 'none' }]), /shortcut/i);
});

test('LocalOpenSkyCommandSession matches instant commands and 15s scroll follow-up', () => {
  let clock = 10_000;
  const session = new LocalOpenSkyCommandSession(() => clock);

  const s1 = session.match('Hey Sky, scroll down please.');
  assert.ok(s1 && s1.kind === 'step' && s1.step.action === 'scroll' && (s1.step.dy ?? 0) > 0);
  if (s1 && s1.kind === 'step') session.completed(s1.step);

  clock += 4_000;
  const more = session.match('a little more');
  assert.ok(more && more.kind === 'step' && more.step.action === 'scroll' && (more.step.dy ?? 0) > 0);

  clock += 20_000;
  assert.equal(session.match('a little more'), null);

  const num = session.match('show numbers');
  assert.deepEqual(num && num.kind === 'ui_toggle' ? num.toggle : null, 'show_numbers');

  const clickPin = session.match('double click #3');
  assert.deepEqual(clickPin, {
    kind: 'click_pin',
    pinNumber: 3,
    action: 'double_click',
    label: 'double click #3',
  });

  const typeCmd = session.match('type Hello OpenSky World');
  assert.equal(typeCmd && typeCmd.kind === 'step' ? typeCmd.step.text : null, 'Hello OpenSky World');

  const pointCmd = session.match('Can you point to Submit Button');
  assert.equal(pointCmd && pointCmd.kind === 'step' ? pointCmd.step.action : null, 'label');
});

test('assessOpenSkyBatchSafety detects risk locally even if declared effect is none and avoids false positives', () => {
  const safeBookmarks = assessOpenSkyBatchSafety(
    [{ action: 'click', x: 120, y: 80, effect: 'none' }],
    ['Bookmarks Bar'],
  );
  assert.equal(safeBookmarks.requiresApproval, false);

  const sneakyPay = assessOpenSkyBatchSafety(
    [{ action: 'click', x: 500, y: 500, effect: 'none' }],
    ['Pay Now'],
  );
  assert.equal(sneakyPay.requiresApproval, true);
  assert.equal(sneakyPay.highestEffect, 'pay');

  const sneakyDelete = assessOpenSkyBatchSafety(
    [{ action: 'press', text: 'ctrl+delete', effect: 'none' }],
    ['Trash Item'],
  );
  assert.equal(sneakyDelete.requiresApproval, true);
  assert.equal(sneakyDelete.highestEffect, 'delete');

  const strictClick = assessOpenSkyBatchSafety(
    [{ action: 'click', x: 200, y: 200, effect: 'none' }],
    ['Settings Icon'],
    { askBeforeEveryClick: true },
  );
  assert.equal(strictClick.requiresApproval, true);
});

test('spokenApprovalAnswer requires exact allow for approval and accepts permissive refusal', () => {
  assert.equal(spokenApprovalAnswer('Allow'), true);
  assert.equal(spokenApprovalAnswer('yes allow'), true);
  assert.equal(spokenApprovalAnswer('Cancel'), false);
  assert.equal(spokenApprovalAnswer("don't do it"), false);
  assert.equal(spokenApprovalAnswer('No thanks'), false);
  assert.equal(spokenApprovalAnswer('maybe later'), null);
});

test('describeDesktopPrivacyRoute and buildLocalBridgeRunnerScript expose OpenSky endpoints cleanly', () => {
  const localRoute = describeDesktopPrivacyRoute({ isLocalCommand: true, bridgeConnected: true });
  assert.match(localRoute.badge, /Local Command/i);

  const script = buildLocalBridgeRunnerScript({ port: 47821, token: 'kova_testtoken' });
  assert.match(script, /\/opensky\/exec/);
  assert.match(script, /capabilities: \['fs', 'exec', 'opensky_desktop'\]/);
  assert.match(script, /executeOpenSkyStep/);
});
