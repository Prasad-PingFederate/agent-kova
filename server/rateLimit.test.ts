import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { createRateLimitMiddleware } from './cryptoSecurity.ts';

test('Rate limiter enforces window cap and returns 429 with Retry-After header', async () => {
  const app = express();
  app.use(
    '/limited',
    createRateLimitMiddleware({
      windowMs: 2_000,
      maxRequests: 2,
      bucketLabel: 'unit_test',
    }),
  );
  app.get('/limited', (_req, res) => {
    res.json({ ok: true });
  });

  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const r1 = await fetch(`${baseUrl}/limited`);
    const r2 = await fetch(`${baseUrl}/limited`);
    const r3 = await fetch(`${baseUrl}/limited`);

    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 429);
    const retryAfter = Number(r3.headers.get('retry-after'));
    assert.equal(Number.isFinite(retryAfter) && retryAfter >= 1, true);
    const body = (await r3.json()) as { error?: string };
    assert.match(body.error ?? '', /Too many requests/i);
  } finally {
    await new Promise<void>((resolve, reject) => srv.close((err) => (err ? reject(err) : resolve())));
  }
});
