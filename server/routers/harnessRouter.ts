import { Router } from 'express';
import {
  listMcpServers,
  registerMcpServer,
  removeMcpServer,
} from '../harness/mcpBridge.ts';
import { runHarnessEvalSuite } from '../harness/evalRunner.ts';
import { validateAndResolveExternalUrl } from '../secretsProxy.ts';
import { enforceSalesOutboundAccess } from '../salesAccessGuard.ts';

const MAX_MCP_SERVERS = 20;
const MCP_NAME_RE = /^[a-zA-Z0-9._-]+$/;

/**
 * Modular router for Agent Harness MCP server registry and deterministic eval suite.
 * Read-only listing stays accessible; mutations and eval execution require verified owner access
 * when private testing lock is active.
 */
export function createHarnessRouter(): Router {
  const router = Router();

  router.get('/mcp/servers', (_req, res) => {
    res.json({
      servers: listMcpServers().map((s) => ({ name: s.name, url: s.url })),
    });
  });

  router.post('/mcp/servers', async (req, res) => {
    if (!(await enforceSalesOutboundAccess(req, res))) return;

    const body = req.body as { name?: unknown; url?: unknown };
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 64) : '';
    const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';

    if (!name || !MCP_NAME_RE.test(name)) {
      res.status(400).json({
        error: 'Provide a valid MCP server name (letters, numbers, dots, dashes, underscores).',
      });
      return;
    }
    if (!rawUrl) {
      res.status(400).json({ error: 'Provide an HTTPS MCP server URL.' });
      return;
    }
    const existing = listMcpServers();
    if (existing.length >= MAX_MCP_SERVERS && !existing.some((s) => s.name === name)) {
      res.status(400).json({ error: `Maximum of ${MAX_MCP_SERVERS} registered MCP servers reached.` });
      return;
    }

    try {
      const safeUrl = await validateAndResolveExternalUrl(rawUrl);
      registerMcpServer({ name, url: safeUrl.toString() });
      res.status(201).json({
        ok: true,
        server: { name, url: safeUrl.toString() },
        servers: listMcpServers().map((s) => ({ name: s.name, url: s.url })),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'MCP server URL was rejected by network safety check.',
      });
    }
  });

  router.delete('/mcp/servers/:name', async (req, res) => {
    if (!(await enforceSalesOutboundAccess(req, res))) return;

    const name = String(req.params.name || '').trim();
    const removed = removeMcpServer(name);
    if (!removed) {
      res.status(404).json({ error: `MCP server "${name}" not found.` });
      return;
    }
    res.json({
      ok: true,
      servers: listMcpServers().map((s) => ({ name: s.name, url: s.url })),
    });
  });

  router.post('/evals/run', async (req, res) => {
    if (!(await enforceSalesOutboundAccess(req, res))) return;

    try {
      const report = await runHarnessEvalSuite();
      res.json(report);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to run harness eval suite.',
      });
    }
  });

  return router;
}
