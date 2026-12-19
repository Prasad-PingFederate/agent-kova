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

test('OpenAI-compatible /api/v1/models, router status, and discovery endpoints serve FreeAI-style schemas', async () => {
  await withServer(async (baseUrl) => {
    const modelsRes = await fetch(`${baseUrl}/api/v1/models`);
    assert.equal(modelsRes.status, 200);
    const models = (await modelsRes.json()) as {
      object: string;
      data: Array<{ id: string; free: boolean }>;
    };
    assert.equal(models.object, 'list');
    assert.equal(models.data.some((m) => m.id === 'auto/coding:free' && m.free === true), true);
    assert.equal(models.data.some((m) => m.id === 'auto/reasoning:free'), true);

    const statusRes = await fetch(`${baseUrl}/api/v1/router/status`);
    assert.equal(statusRes.status, 200);
    const status = (await statusRes.json()) as { routes: Array<{ id: string }> };
    assert.equal(status.routes.length, 4);

    const llms = await fetch(`${baseUrl}/llms.txt`);
    assert.equal(llms.status, 200);
    const llmsText = await llms.text();
    assert.match(llmsText, /auto\/coding:free/);

    const llmsFull = await fetch(`${baseUrl}/llms-full.txt`);
    assert.equal(llmsFull.status, 200);
    const llmsFullText = await llmsFull.text();
    assert.match(llmsFullText, /OpenAI SDK Quickstart/);

    const openapi = await fetch(`${baseUrl}/openapi.json`);
    assert.equal(openapi.status, 200);
    const spec = (await openapi.json()) as { openapi: string; paths: Record<string, unknown> };
    assert.equal(spec.openapi, '3.1.0');
    assert.equal(Boolean(spec.paths['/chat/completions']), true);
  });
});

test('OpenAI-compatible /api/v1/chat/completions enforces auth when locked and validates empty messages', async () => {
  const prevPublic = process.env.SALES_PUBLIC_OUTBOUND_ACCESS;
  await withServer(async (baseUrl) => {
    process.env.SALES_PUBLIC_OUTBOUND_ACCESS = 'false';
    const unauth = await fetch(`${baseUrl}/api/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'auto/coding:free', messages: [{ role: 'user', content: 'hi' }] }),
    });
    assert.equal(unauth.status, 401);

    const lockedToken = await fetch(`${baseUrl}/api/v1/tokens`, { method: 'POST' });
    assert.equal(lockedToken.status, 401);

    // Issue scoped editor token while unlocked and verify it unlocks /api/v1/chat/completions validation in locked mode
    process.env.SALES_PUBLIC_OUTBOUND_ACCESS = 'true';
    try {
      const issued = await fetch(`${baseUrl}/api/v1/tokens`, { method: 'POST' });
      assert.equal(issued.status, 201);
      const { token } = (await issued.json()) as { token: string };
      assert.equal(token.startsWith('kcap1.'), true);

      process.env.SALES_PUBLIC_OUTBOUND_ACCESS = 'false';
      const emptyMsgs = await fetch(`${baseUrl}/api/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ model: 'auto/coding:free', messages: [] }),
      });
      assert.equal(emptyMsgs.status, 400);
    } finally {
      if (prevPublic === undefined) {
        delete process.env.SALES_PUBLIC_OUTBOUND_ACCESS;
      } else {
        process.env.SALES_PUBLIC_OUTBOUND_ACCESS = prevPublic;
      }
    }
  });
});
