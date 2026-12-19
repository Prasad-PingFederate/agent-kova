import { Router, type Request, type Response } from 'express';
import {
  executeAutoRoutedCompletion,
  getFreeRouterTelemetry,
} from '../ai/freeModelRouter.ts';
import {
  signCapabilityToken,
  verifyCapabilityToken,
} from '../cryptoSecurity.ts';
import {
  FREE_AUTO_ROUTES,
  FREE_ROUTER_CANDIDATE_POOL,
  isFreeAutoRouteAlias,
  normalizeFreeAutoAlias,
} from '../../src/lib/freeModelRouter.ts';
import { extractBearerToken } from '../../src/lib/salesAccessPolicy.ts';
import { maskSecretOccurrences } from '../../src/lib/secretsCatalog.ts';
import { checkSalesOutboundAccess, enforceSalesOutboundAccess } from '../salesAccessGuard.ts';

const EDITOR_TOKEN_SUBJECT = 'openai-compat-v1';
const EDITOR_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function sanitizeChatMessages(raw: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) return [];
  const out: Array<Record<string, unknown>> = [];
  for (const item of raw.slice(-32)) {
    if (!item || typeof item !== 'object') continue;
    const msg = item as Record<string, unknown>;
    const role = msg.role;
    if (role !== 'system' && role !== 'user' && role !== 'assistant' && role !== 'tool') continue;
    if (typeof msg.content === 'string' && msg.content.length > 0) {
      out.push({
        role,
        content: msg.content.slice(0, 32_000),
      });
    } else if (Array.isArray(msg.content)) {
      const parts = msg.content.slice(0, 6);
      if (parts.length > 0) {
        out.push({ role, content: parts });
      }
    }
  }
  return out;
}

async function authorizeV1Request(req: Request, res: Response): Promise<boolean> {
  const token = extractBearerToken(req.headers.authorization);
  // Accept valid HMAC-signed Kova editor API tokens directly
  if (token && verifyCapabilityToken(token, EDITOR_TOKEN_SUBJECT, 'run-capability-v1')) {
    return true;
  }
  // Otherwise fall back to existing owner/testing-lock verification
  const check = await checkSalesOutboundAccess(token);
  if (check.allowed) {
    return true;
  }
  res.status(check.status).json({
    error: {
      message:
        check.reason ||
        'Provide a valid Kova Editor API token or signed-in owner Bearer token.',
      type: 'authentication_error',
    },
  });
  return false;
}

/**
 * OpenAI-compatible /api/v1 router (FreeAI-style):
 * - GET /api/v1/models
 * - GET /api/v1/router/status
 * - POST /api/v1/tokens (owner-authenticated scoped editor token issuer)
 * - POST /api/v1/chat/completions (supports auto/*:free failover & SSE streaming)
 */
export function createOpenAiCompatRouter(): Router {
  const router = Router();

  router.get('/models', (_req, res) => {
    const telemetry = getFreeRouterTelemetry();
    const created = Math.floor(Date.now() / 1000);

    const aliasEntries = FREE_AUTO_ROUTES.map((route) => {
      const live = telemetry.routes.find((r) => r.id === route.id);
      return {
        id: route.id,
        object: 'model' as const,
        created,
        owned_by: 'agentkova-router',
        name: route.name,
        description: route.description,
        context_length: live?.primary?.contextLength ?? 131072,
        free: true,
        available: Boolean(live && live.availableCount > 0),
        primary_model: live?.primary?.model ?? null,
      };
    });

    const candidateEntries = FREE_ROUTER_CANDIDATE_POOL.filter(
      (c) => telemetry.configuredProviders[c.provider],
    ).map((c) => ({
      id: c.model,
      object: 'model' as const,
      created,
      owned_by: c.provider,
      name: c.label,
      description: `Open-weight model via ${c.provider}.`,
      context_length: c.contextLength,
      free: true,
      available: true,
    }));

    res.json({
      object: 'list',
      data: [...aliasEntries, ...candidateEntries],
    });
  });

  router.get('/router/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getFreeRouterTelemetry());
  });

  router.post('/tokens', async (req, res) => {
    if (!(await enforceSalesOutboundAccess(req, res))) return;
    const token = signCapabilityToken(EDITOR_TOKEN_SUBJECT, EDITOR_TOKEN_TTL_MS, 'run-capability-v1');
    res.status(201).json({
      token,
      expiresAt: new Date(Date.now() + EDITOR_TOKEN_TTL_MS).toISOString(),
      defaultModel: 'auto/coding:free',
      scope: EDITOR_TOKEN_SUBJECT,
    });
  });

  router.post('/chat/completions', async (req, res) => {
    if (!(await authorizeV1Request(req, res))) return;

    const body = (req.body ?? {}) as {
      model?: unknown;
      messages?: unknown;
      temperature?: unknown;
      max_tokens?: unknown;
      maxTokens?: unknown;
      stream?: unknown;
      tools?: unknown;
      tool_choice?: unknown;
      response_format?: unknown;
    };

    const messages = sanitizeChatMessages(body.messages);
    if (messages.length === 0) {
      res.status(400).json({
        error: {
          message: 'Provide at least one message in "messages".',
          type: 'invalid_request_error',
        },
      });
      return;
    }

    const rawModel = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : 'auto/coding:free';
    const alias = isFreeAutoRouteAlias(rawModel)
      ? normalizeFreeAutoAlias(rawModel)
      : 'auto/free';

    const temperature =
      typeof body.temperature === 'number' && Number.isFinite(body.temperature)
        ? Math.min(Math.max(body.temperature, 0), 1.5)
        : 0.2;
    const rawMaxTokens = typeof body.max_tokens === 'number' ? body.max_tokens : body.maxTokens;
    const maxTokens =
      typeof rawMaxTokens === 'number' && Number.isFinite(rawMaxTokens)
        ? Math.min(Math.max(Math.round(rawMaxTokens), 64), 8192)
        : 2048;
    const stream = Boolean(body.stream);
    const jsonMode =
      Boolean(body.response_format) &&
      typeof body.response_format === 'object' &&
      (body.response_format as { type?: unknown }).type === 'json_object';

    const controller = new AbortController();
    let responseCompleted = false;
    res.on('close', () => {
      if (!responseCompleted && !res.writableFinished && !res.writableEnded) {
        controller.abort();
      }
    });

    const outcome = await executeAutoRoutedCompletion({
      alias,
      messages,
      temperature,
      maxTokens,
      stream,
      tools: Array.isArray(body.tools) ? body.tools.slice(0, 20) : undefined,
      toolChoice: body.tool_choice,
      jsonMode,
      signal: controller.signal,
    });

    if (!outcome.ok) {
      responseCompleted = true;
      res.status(outcome.status === 499 ? 499 : outcome.status).json({
        error: {
          message: outcome.error,
          type: outcome.status === 429 ? 'rate_limit_error' : 'api_error',
          attempted_models: outcome.attemptedModels,
        },
      });
      return;
    }

    res.setHeader('X-Kova-Route-Alias', outcome.routeAlias);
    res.setHeader('X-Kova-Provider', outcome.provider);
    res.setHeader('X-Kova-Model-Used', outcome.model);
    res.setHeader('X-Kova-Fallback-Attempts', String(outcome.fallbackAttempts));

    if (!stream) {
      const rawText = await outcome.upstream.text();
      const masked = maskSecretOccurrences(rawText, outcome.apiKey);
      responseCompleted = true;
      try {
        const parsed = JSON.parse(masked) as Record<string, unknown>;
        res.json({
          ...parsed,
          kova_router: {
            alias: outcome.routeAlias,
            provider: outcome.provider,
            modelUsed: outcome.model,
            fallbackAttempts: outcome.fallbackAttempts,
            latencyMs: outcome.latencyMs,
          },
        });
      } catch {
        res.status(502).json({
          error: { message: 'Upstream model returned invalid JSON.', type: 'api_error' },
        });
      }
      return;
    }

    const contentType = outcome.upstream.headers.get('content-type') || '';
    if (!outcome.upstream.body || contentType.includes('application/json')) {
      const rawJson = await outcome.upstream.text();
      const masked = maskSecretOccurrences(rawJson, outcome.apiKey);
      responseCompleted = true;
      try {
        res.json(JSON.parse(masked));
      } catch {
        res.status(502).json({
          error: { message: 'Upstream model returned invalid JSON.', type: 'api_error' },
        });
      }
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const reader = outcome.upstream.body.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const chunk = maskSecretOccurrences(decoder.decode(value, { stream: true }), outcome.apiKey);
        if (chunk) res.write(chunk);
      }
      const tail = maskSecretOccurrences(decoder.decode(), outcome.apiKey);
      if (tail) res.write(tail);
    } finally {
      responseCompleted = true;
      if (!res.writableEnded) res.end();
    }
  });

  return router;
}
