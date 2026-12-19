import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApiApp } from './app.ts';

async function withServer(fn: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = createApiApp();
  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => srv.close((err) => (err ? reject(err) : resolve())));
  }
}

test('Core health, security, budget, cloud-llm, secrets, and stream ping endpoints respond cleanly', async () => {
  await withServer(async (baseUrl) => {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('cache-control'), 'no-store');
    const hData = (await health.json()) as { status: string; agent: string; nvidiaConfigured: boolean };
    assert.equal(hData.status, 'ok');
    assert.equal(hData.agent, 'Kova');
    assert.equal(typeof hData.nvidiaConfigured, 'boolean');

    const badJson = await fetch(`${baseUrl}/api/decision/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJson.status, 400);
    const badJsonData = (await badJson.json()) as { error: string };
    assert.equal(badJsonData.error, 'Invalid JSON request body.');

    const sec = await fetch(`${baseUrl}/api/security/status`);
    assert.equal(sec.status, 200);

    const budget = await fetch(`${baseUrl}/api/budget`);
    assert.equal(budget.status, 200);
    const bData = (await budget.json()) as { openrouterMaxUsd: number };
    assert.equal(typeof bData.openrouterMaxUsd, 'number');

    const cloud = await fetch(`${baseUrl}/api/cloud-llm/status`);
    assert.equal(cloud.status, 200);

    const secrets = await fetch(`${baseUrl}/api/secrets/status`);
    assert.equal(secrets.status, 200);

    const ping = await fetch(`${baseUrl}/api/stream/ping`);
    assert.equal(ping.status, 200);
  });
});

test('Code Studio static audit & isolated sandbox endpoints verify valid tests and reject fs imports', async () => {
  await withServer(async (baseUrl) => {
    const auditRes = await fetch(`${baseUrl}/api/code/audit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files: [{ path: 'src/demo.ts', content: 'export const x = eval("1+1");\n' }],
      }),
    });
    assert.equal(auditRes.status, 200);
    const auditData = (await auditRes.json()) as { defects: Array<{ severity: string }> };
    assert.ok(auditData.defects.length >= 1);

    const passVerify = await fetch(`${baseUrl}/api/code/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files: [
          { path: 'src/add.ts', content: 'export function add(a: number, b: number) { return a + b; }\n' },
          {
            path: 'src/add.test.ts',
            content:
              "import test from 'node:test'; import assert from 'node:assert/strict'; import { add } from './add.ts'; test('add', () => { assert.equal(add(2, 3), 5); });\n",
          },
        ],
      }),
    });
    assert.equal(passVerify.status, 200);
    const pvData = (await passVerify.json()) as { ok: boolean; testsPassed: boolean };
    assert.equal(pvData.ok, true);
    assert.equal(pvData.testsPassed, true);

    const blockedVerify = await fetch(`${baseUrl}/api/code/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files: [{ path: 'src/evil.ts', content: "import fs from 'node:fs';\nexport const d = fs.readdirSync('/');\n" }],
      }),
    });
    const bvData = (await blockedVerify.json()) as { ok?: boolean; error?: string };
    assert.ok(blockedVerify.status >= 400 || bvData.ok === false);
  });
});

test('Headless Workflow Studio API executes DAG graphs and Web Extractor rejects SSRF targets', async () => {
  await withServer(async (baseUrl) => {
    const wfRes = await fetch(`${baseUrl}/api/workflows/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inputs: { tier: 'pro' },
        workflow: {
          id: 'wf_test_http',
          name: 'API Workflow',
          description: 'Test DAG',
          category: 'research',
          version: '1.0.0',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          nodes: [
            {
              id: 'start',
              type: 'start',
              title: 'Start',
              subtitle: 'Input',
              x: 40,
              y: 120,
              config: { inputs: [{ key: 'tier', label: 'Tier', type: 'text', defaultValue: 'pro' }] },
            },
            {
              id: 'tmpl',
              type: 'template',
              title: 'Format',
              subtitle: 'Render',
              x: 280,
              y: 120,
              config: { templateBody: 'Tier={{#start.tier#}}' },
            },
            {
              id: 'out',
              type: 'output',
              title: 'Out',
              subtitle: 'Final',
              x: 520,
              y: 120,
              config: { outputLabel: 'Result', outputTemplate: '{{#tmpl.output#}}' },
            },
          ],
          edges: [
            { id: 'e1', source: 'start', target: 'tmpl' },
            { id: 'e2', source: 'tmpl', target: 'out' },
          ],
        },
      }),
    });
    assert.equal(wfRes.status, 200);
    const wfData = (await wfRes.json()) as { ok: boolean; trace: { finalOutput: string } };
    assert.equal(wfData.ok, true);
    assert.equal(wfData.trace.finalOutput, 'Tier=pro');

    const ssrfRes = await fetch(`${baseUrl}/api/web/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://169.254.169.254/latest/meta-data/' }),
    });
    assert.equal(ssrfRes.status >= 400, true);
  });
});

test('Decision evaluator input validation and SEO/crawlable public pages behave cleanly', async () => {
  await withServer(async (baseUrl) => {
    const decBad = await fetch(`${baseUrl}/api/decision/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: '', questions: [] }),
    });
    assert.equal(decBad.status, 400);

    for (const route of ['/overview', '/docs', '/pricing', '/privacy', '/terms', '/robots.txt', '/sitemap.xml']) {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 200, `Expected 200 for ${route}`);
    }
  });
});
