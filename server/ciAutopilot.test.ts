import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createApiApp } from './app.ts';
import { clearBufferedCiRunsForTest } from './ciAutopilotRunner.ts';
import {
  buildSimulatedCiFailureRun,
  SAMPLE_CI_FAILED_LOG,
  sanitizeCiRepo,
} from '../src/lib/ciAutopilotEngine.ts';

async function withServer(fn: (baseUrl: string) => Promise<void>) {
  const app = createApiApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('GET /api/ci-autopilot/status reports engine readiness without leaking secret values', async () => {
  await withServer(async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/ci-autopilot/status`);
    assert.equal(res.status, 200);
    const data = (await res.json()) as Record<string, unknown>;
    assert.equal(typeof data.githubConfigured, 'boolean');
    assert.equal(typeof data.webhookSecretConfigured, 'boolean');
    const engines = data.engines as Record<string, { configured: boolean }>;
    assert.equal(typeof engines.auto.configured, 'boolean');
    assert.equal(typeof engines.claude.configured, 'boolean');
    assert.equal(typeof engines.antigravity.configured, 'boolean');
    assert.equal(typeof engines.local_llm.configured, 'boolean');
    assert.equal(typeof engines.openai.configured, 'boolean');
    const tooling = data.systemTooling as Record<string, unknown>;
    assert.equal(typeof tooling.claudeCliAvailable, 'boolean');
    assert.equal(typeof tooling.geminiCliAvailable, 'boolean');
    assert.equal(typeof tooling.antigravityCliAvailable, 'boolean');
    assert.equal(typeof tooling.gitCliAvailable, 'boolean');
  });
});

test('POST /api/ci-autopilot/webhook/github fails closed without CI_WEBHOOK_SECRET, rejects bad HMAC, accepts valid HMAC, and blocks auto-fix loops', async () => {
  clearBufferedCiRunsForTest();
  const prevSecret = process.env.CI_WEBHOOK_SECRET;
  delete process.env.CI_WEBHOOK_SECRET;

  await withServer(async (baseUrl) => {
    // 1. Fail closed when CI_WEBHOOK_SECRET unset
    const unsetRes = await fetch(`${baseUrl}/api/ci-autopilot/webhook/github`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repoSlug: 'your-org/web-app' }),
    });
    assert.equal(unsetRes.status, 503);

    // 2. Reject invalid HMAC signature
    process.env.CI_WEBHOOK_SECRET = 'test-ci-autopilot-secret-2026';
    const badPayload = JSON.stringify({ repoSlug: 'your-org/web-app', branch: 'main' });
    const badRes = await fetch(`${baseUrl}/api/ci-autopilot/webhook/github`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CI-Autopilot-Signature-256': 'sha256=deadbeef',
      },
      body: badPayload,
    });
    assert.equal(badRes.status, 401);

    // 3. Accept valid HMAC signature & capture failures from 2-hour CI run
    const goodPayload = JSON.stringify({
      repoSlug: 'your-org/web-app',
      githubRunId: 551023,
      runNumber: 512,
      workflowName: 'Nightly E2E Suite',
      branch: 'main',
      commitSha: '99ab12cd',
      commitMessage: 'feat(checkout): add multi-item invoice flow',
      conclusion: 'failure',
      logExcerpt: SAMPLE_CI_FAILED_LOG,
    });
    const goodSig =
      'sha256=' +
      crypto.createHmac('sha256', process.env.CI_WEBHOOK_SECRET).update(goodPayload).digest('hex');

    const goodRes = await fetch(`${baseUrl}/api/ci-autopilot/webhook/github`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CI-Autopilot-Signature-256': goodSig,
      },
      body: goodPayload,
    });
    assert.equal(goodRes.status, 200);
    const goodData = (await goodRes.json()) as { accepted: boolean; run?: { failures: unknown[] } };
    assert.equal(goodData.accepted, true);
    assert.equal(goodData.run?.failures.length, 3);

    // 4. Loop prevention ignores ci-autofix/* branches even with valid HMAC
    const loopPayload = JSON.stringify({
      repoSlug: 'your-org/web-app',
      branch: 'ci-autofix/run-512',
      conclusion: 'failure',
      logExcerpt: SAMPLE_CI_FAILED_LOG,
    });
    const loopSig =
      'sha256=' +
      crypto.createHmac('sha256', process.env.CI_WEBHOOK_SECRET).update(loopPayload).digest('hex');
    const loopRes = await fetch(`${baseUrl}/api/ci-autopilot/webhook/github`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CI-Autopilot-Signature-256': loopSig,
      },
      body: loopPayload,
    });
    assert.equal(loopRes.status, 200);
    const loopData = (await loopRes.json()) as { ignoredLoop?: boolean };
    assert.equal(loopData.ignoredLoop, true);
  });

  if (prevSecret === undefined) delete process.env.CI_WEBHOOK_SECRET;
  else process.env.CI_WEBHOOK_SECRET = prevSecret;
});

test('POST /api/ci-autopilot/heal executes simulated 2h CI fix and /notify blocks private SSRF webhooks', async () => {
  await withServer(async (baseUrl) => {
    const repo = sanitizeCiRepo({ repoSlug: 'your-org/web-app', engine: 'local_llm' });
    const simRun = buildSimulatedCiFailureRun(repo, 419);

    const healRes = await fetch(`${baseUrl}/api/ci-autopilot/heal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        run: simRun,
        engine: 'auto',
        modelName: 'auto-best-available',
        deliveryMode: 'draft_pr',
        simulationMode: true,
      }),
    });
    assert.equal(healRes.status, 200);
    const healed = (await healRes.json()) as {
      run: { status: string; fixAttempt?: { prUrl?: string; patchedFiles: unknown[]; proofSteps: unknown[] } };
    };
    assert.equal(healed.run.status, 'pr_opened');
    assert.equal(healed.run.fixAttempt?.patchedFiles.length, 2);
    assert.ok((healed.run.fixAttempt?.proofSteps.length ?? 0) >= 5);
    assert.match(healed.run.fixAttempt?.prUrl ?? '', /github\.com\/your-org\/web-app\/pull\//);

    // SSRF guard blocks loopback/private Slack webhook URLs
    const notifyRes = await fetch(`${baseUrl}/api/ci-autopilot/notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        run: healed.run,
        milestone: 'pr_opened',
        slackWebhookUrl: 'http://127.0.0.1:8080/internal-admin',
      }),
    });
    assert.equal(notifyRes.status, 200);
    const notifyData = (await notifyRes.json()) as {
      notifications: Array<{ channel: string; status: string; summary: string }>;
    };
    const wh = notifyData.notifications.find((n) => n.channel === 'webhook');
    assert.ok(wh);
    assert.equal(wh?.status, 'failed');
    assert.match(wh?.summary ?? '', /https|private|loopback|blocked/i);
  });
});
