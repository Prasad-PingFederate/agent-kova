import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLocalBridgeRunnerScript, generateBridgeToken } from './localBridge';

test('generateBridgeToken creates kova-prefixed session token', () => {
  const token = generateBridgeToken();
  assert.ok(token.startsWith('kova_'));
  assert.ok(token.length >= 20);
});

test('buildLocalBridgeRunnerScript binds strictly to 127.0.0.1 and includes auth token & exec/fs endpoints', () => {
  const script = buildLocalBridgeRunnerScript({ port: 47821, token: 'kova_test123' });
  assert.match(script, /server\.listen\(PORT, '127\.0\.0\.1'/);
  assert.match(script, /kova_test123/);
  assert.match(script, /\/health/);
  assert.match(script, /\/exec/);
  assert.match(script, /resolveSafePath/);
});
