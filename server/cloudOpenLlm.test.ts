import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  getCloudOpenStatusPayload,
  handleCloudOpenChatOrStreamRoute,
  resolveExecutionTarget,
} from './cloudOpenLlm.ts';

const originalFetch = globalThis.fetch;
const originalNvKey = process.env.NVIDIA_API_KEY;
const originalHfKey = process.env.HF_TOKEN;

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalNvKey === undefined) delete process.env.NVIDIA_API_KEY;
  else process.env.NVIDIA_API_KEY = originalNvKey;
  if (originalHfKey === undefined) delete process.env.HF_TOKEN;
  else process.env.HF_TOKEN = originalHfKey;
});

describe('cloudOpenLlm server execution and NVIDIA_API_KEY flow', () => {
  it('bridges cached huggingface NVIDIA Nemotron requests to NVIDIA_API_KEY when HF_TOKEN is absent', () => {
    delete process.env.HF_TOKEN;
    process.env.NVIDIA_API_KEY = 'nvapi-test-server-secret';

    const status = getCloudOpenStatusPayload();
    assert.equal(status.configuredMap.nvidia, true);
    assert.equal(status.configuredMap.huggingface, false);
    assert.equal(status.defaultProvider, 'nvidia');

    const fakeReq = { headers: {} } as unknown as express.Request;
    const target = resolveExecutionTarget(
      'huggingface',
      'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16',
      fakeReq,
    );
    assert.equal(target.provider, 'nvidia');
    assert.equal(target.model, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
    assert.equal(target.apiKey, 'nvapi-test-server-secret');
    assert.equal(target.source, 'server_env');
  });

  it('completes streaming SSE and JSON chat cleanly even when req stream closes after body read (Vercel Node 22 behavior)', async () => {
    delete process.env.HF_TOKEN;
    process.env.NVIDIA_API_KEY = 'nvapi-test-stream-secret';

    let seenUrl = '';
    let seenAuth = '';
    let seenModel = '';

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      seenUrl = String(url);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenAuth = headers.Authorization ?? '';
      const payload = JSON.parse(String(init?.body ?? '{}')) as { model?: string; stream?: boolean };
      seenModel = payload.model ?? '';

      // Simulate slight upstream delay after Express finishes reading POST body
      await new Promise((r) => setTimeout(r, 35));
      assert.equal(init?.signal?.aborted, false);

      if (payload.stream) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(
              encoder.encode('data: {"choices":[{"delta":{"content":"Hello from NVIDIA NIM!"}}]}\n\n'),
            );
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Non-stream reply from NIM' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const app = express();
    app.use(express.json());
    app.post('/api/cloud-llm/stream', (req, res) => {
      // Explicitly destroy/close req stream to mimic Vercel serverless adapter after body parsing
      req.destroy();
      void handleCloudOpenChatOrStreamRoute(req, res, true);
    });
    app.post('/api/cloud-llm/chat', (req, res) => {
      req.destroy();
      void handleCloudOpenChatOrStreamRoute(req, res, false);
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const base = `http://127.0.0.1:${addr.port}`;

      const sseRes = await originalFetch(`${base}/api/cloud-llm/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'huggingface',
          model: 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      });
      assert.equal(sseRes.status, 200);
      assert.equal(sseRes.headers.get('x-cloud-provider'), 'nvidia');
      assert.equal(sseRes.headers.get('x-cloud-model'), 'nvidia/nemotron-3.5-super-vl-120b-a12b');
      const sseText = await sseRes.text();
      assert.ok(sseText.includes('Hello from NVIDIA NIM!'));
      assert.equal(seenUrl, 'https://integrate.api.nvidia.com/v1/chat/completions');
      assert.equal(seenAuth, 'Bearer nvapi-test-stream-secret');
      assert.equal(seenModel, 'nvidia/nemotron-3.5-super-vl-120b-a12b');

      const chatRes = await originalFetch(`${base}/api/cloud-llm/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'nvidia',
          model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      });
      assert.equal(chatRes.status, 200);
      const chatJson = (await chatRes.json()) as {
        resolvedProvider?: string;
        choices?: Array<{ message?: { content?: string } }>;
      };
      assert.equal(chatJson.resolvedProvider, 'nvidia');
      assert.equal(chatJson.choices?.[0]?.message?.content, 'Non-stream reply from NIM');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
