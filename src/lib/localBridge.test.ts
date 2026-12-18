import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import test from 'node:test';
import { buildLocalBridgeRunnerScript, generateBridgeToken } from './localBridge.ts';

function reserveFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForBridge(url: string, token: string): Promise<void> {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`, { headers: { 'X-Kova-Token': token } });
      if (res.ok) return;
    } catch {
      // retry until bound
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Local bridge did not start on ${url}`);
}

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
  assert.match(script, /\/opensky\/exec/);
  assert.match(script, /resolveSafePath/);
});

test('generated Local OS Bridge runner enforces token auth, OpenSky step execution, and path safety on 127.0.0.1', async () => {
  const port = await reserveFreePort();
  const token = 'kova_e2e_bridge_secret';
  const script = buildLocalBridgeRunnerScript({ port, token });
  const baseUrl = `http://127.0.0.1:${port}`;

  const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForBridge(baseUrl, token);

    const unauthRes = await fetch(`${baseUrl}/health`);
    assert.equal(unauthRes.status, 401);

    const healthRes = await fetch(`${baseUrl}/health`, { headers: { 'X-Kova-Token': token } });
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { ok: boolean; capabilities: string[] };
    assert.equal(health.ok, true);
    assert.ok(health.capabilities.includes('opensky_desktop'));

    const visualExec = await fetch(`${baseUrl}/opensky/exec`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Kova-Token': token },
      body: JSON.stringify({
        steps: [
          { action: 'label', x: 500, y: 400, text: 'Save Button' },
          { action: 'box', x: 100, y: 100, w: 200, h: 100, text: 'Target' },
          { action: 'wait', seconds: 0.2 },
        ],
      }),
    });
    assert.equal(visualExec.status, 200);
    const visualBody = (await visualExec.json()) as { ok: boolean; executedCount: number };
    assert.equal(visualBody.ok, true);
    assert.equal(visualBody.executedCount, 3);

    const blockedApp = await fetch(`${baseUrl}/opensky/exec`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Kova-Token': token },
      body: JSON.stringify({
        steps: [{ action: 'open', text: 'malicious_binary' }],
      }),
    });
    const blockedBody = (await blockedApp.json()) as { ok: boolean; error: string };
    assert.equal(blockedBody.ok, false);
    assert.match(blockedBody.error, /not allow-listed/i);

    const traversal = await fetch(`${baseUrl}/fs/read`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Kova-Token': token },
      body: JSON.stringify({ path: '../../.env' }),
    });
    assert.equal(traversal.status, 400);
  } finally {
    child.kill('SIGTERM');
  }
});
