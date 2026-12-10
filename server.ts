import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { runKovaAgent } from './server/agentRunner';
import { runHarnessEvalSuite } from './server/harness/evalRunner';
import { listMcpServers, registerMcpServer } from './server/harness/mcpBridge';
import { generateMiniApp } from './server/miniGenerator';
import { analyzeDeviceFrame } from './server/visionAnalyzer';
import { formatAgentApiError } from './src/lib/agentEngine';
import type { AgentRunRequest, MonitorAnalyzeRequest } from './src/lib/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '6mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      agent: 'Kova',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  });

  app.post('/api/agent/run', async (req, res) => {
    try {
      const body = req.body as Partial<AgentRunRequest>;

      if (!body || typeof body.prompt !== 'string' || !body.prompt.trim()) {
        res.status(400).json({ error: 'A non-empty prompt is required.' });
        return;
      }

      if (body.prompt.length > 16000) {
        res.status(400).json({ error: 'Prompt exceeds maximum length of 16,000 characters.' });
        return;
      }

      if (!body.soul || typeof body.soul.soulMarkdown !== 'string') {
        res.status(400).json({ error: 'Valid agent soul configuration is required.' });
        return;
      }

      const safeRequest: AgentRunRequest = {
        sessionId: typeof body.sessionId === 'string' ? body.sessionId.slice(0, 128) : 'default',
        prompt: body.prompt.trim(),
        history: Array.isArray(body.history)
          ? body.history
              .filter(
                (h): h is { role: 'user' | 'assistant'; content: string } =>
                  Boolean(h) &&
                  (h.role === 'user' || h.role === 'assistant') &&
                  typeof h.content === 'string',
              )
              .slice(-12)
          : [],
        soul: body.soul,
        memories: Array.isArray(body.memories) ? body.memories.slice(0, 100) : [],
        skills: Array.isArray(body.skills) ? body.skills.slice(0, 50) : [],
        thinkingLevel:
          body.thinkingLevel === 'LOW' ||
          body.thinkingLevel === 'MEDIUM' ||
          body.thinkingLevel === 'HIGH' ||
          body.thinkingLevel === 'XHIGH'
            ? body.thinkingLevel
            : 'HIGH',
        enableWebSearch: Boolean(body.enableWebSearch),
        contextBrief:
          typeof body.contextBrief === 'string' && body.contextBrief.trim()
            ? body.contextBrief.trim().slice(0, 4000)
            : undefined,
      };

      const result = await runKovaAgent(safeRequest);
      res.json(result);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      console.error('[Kova Agent API Error]', err instanceof Error ? err.message : String(err));
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/agent/stream', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const body = req.body as Partial<AgentRunRequest>;
      if (!body || typeof body.prompt !== 'string' || !body.prompt.trim() || !body.soul) {
        sendEvent('error', { error: 'Valid prompt and soul configuration are required.' });
        res.end();
        return;
      }

      sendEvent('status', { phase: 'running', message: 'Kova harness started' });
      const result = await runKovaAgent(
        {
          sessionId: typeof body.sessionId === 'string' ? body.sessionId.slice(0, 128) : 'default',
          prompt: body.prompt.trim(),
          history: Array.isArray(body.history) ? body.history.slice(-12) : [],
          soul: body.soul,
          memories: Array.isArray(body.memories) ? body.memories.slice(0, 100) : [],
          skills: Array.isArray(body.skills) ? body.skills.slice(0, 50) : [],
          thinkingLevel: body.thinkingLevel ?? 'HIGH',
          enableWebSearch: Boolean(body.enableWebSearch),
          contextBrief: body.contextBrief,
        },
        sendEvent,
      );

      for (const step of result.toolTrace ?? []) {
        sendEvent('tool', step);
      }
      sendEvent('final', result);
      res.end();
    } catch (err) {
      const formatted = formatAgentApiError(err);
      sendEvent('error', { error: formatted.message, status: formatted.status });
      res.end();
    }
  });

  app.get('/api/mcp/servers', (_req, res) => {
    res.json({ servers: listMcpServers() });
  });

  app.post('/api/mcp/servers', (req, res) => {
    const { name, url, headers } = req.body ?? {};
    if (typeof name !== 'string' || !name.trim() || typeof url !== 'string' || !url.trim()) {
      res.status(400).json({ error: 'Both name and url are required.' });
      return;
    }
    registerMcpServer({
      name: name.trim(),
      url: url.trim(),
      headers: typeof headers === 'object' && headers ? headers : undefined,
    });
    res.json({ ok: true, servers: listMcpServers() });
  });

  app.post('/api/evals/run', async (_req, res) => {
    try {
      const report = await runHarnessEvalSuite();
      res.json(report);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/agent/monitor', async (req, res) => {
    try {
      const body = req.body as Partial<MonitorAnalyzeRequest>;
      if (!body || typeof body.imageBase64 !== 'string' || !body.imageBase64.trim()) {
        res.status(400).json({ error: 'A captured screen or camera image is required.' });
        return;
      }

      const mimeType =
        body.mimeType === 'image/png' ||
        body.mimeType === 'image/webp' ||
        body.mimeType === 'image/jpeg'
          ? body.mimeType
          : 'image/jpeg';

      const observation = await analyzeDeviceFrame({
        imageBase64: body.imageBase64,
        mimeType,
        goal: typeof body.goal === 'string' ? body.goal : undefined,
        deviceContext: typeof body.deviceContext === 'string' ? body.deviceContext : undefined,
        source: body.source === 'screen' ? 'screen' : 'snapshot',
      });

      res.json(observation);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      console.error('[Kova Vision Monitor Error]', err instanceof Error ? err.message : String(err));
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/minis/generate', async (req, res) => {
    try {
      const body = req.body as {
        prompt?: unknown;
        existingHtml?: unknown;
        existingName?: unknown;
      };
      if (!body || typeof body.prompt !== 'string' || !body.prompt.trim()) {
        res.status(400).json({ error: 'Describe what you want your Mini app to do.' });
        return;
      }

      const generated = await generateMiniApp({
        prompt: body.prompt,
        existingHtml: typeof body.existingHtml === 'string' ? body.existingHtml : undefined,
        existingName: typeof body.existingName === 'string' ? body.existingName : undefined,
      });

      res.json(generated);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      console.error('[Kova Mini Builder Error]', err instanceof Error ? err.message : String(err));
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  const httpServer = http.createServer(app);

  if (!isProduction) {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
        watch: hmrDisabled ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Kova server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Kova server:', err);
  process.exit(1);
});
