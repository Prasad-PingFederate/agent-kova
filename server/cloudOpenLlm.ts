import type { Request, Response } from 'express';
import {
  CLOUD_OPEN_PROVIDERS,
  CURATED_NVIDIA_AND_FREE_MODELS,
  detectCloudProviderFromApiKey,
  formatCloudOpenErrorHint,
  getCloudOpenProviderSpec,
  isNvidiaModelId,
  mapHfModelToNvidiaNimId,
  mergeAndRankCloudModels,
  normalizeHfHubNvidiaModels,
  normalizeOpenAiModelsResponse,
  resolveHfRoutedModelId,
  validateCloudModelId,
  type CuratedCloudModel,
} from '../src/lib/cloudOpenModels.ts';
import { maskSecretOccurrences } from '../src/lib/secretsCatalog.ts';
import {
  isFreeAutoRouteAlias,
  normalizeFreeAutoAlias,
} from '../src/lib/freeModelRouter.ts';
import { executeAutoRoutedCompletion } from './ai/freeModelRouter.ts';
import type { CloudOpenProviderId } from '../src/lib/types.ts';

function isValidProviderId(raw: unknown): raw is CloudOpenProviderId {
  return (
    raw === 'huggingface' ||
    raw === 'nvidia' ||
    raw === 'openrouter' ||
    raw === 'groq'
  );
}

function resolveServerOrSessionApiKey(
  provider: CloudOpenProviderId,
  req: Request,
): { apiKey: string; source: 'server_env' | 'session_header' | 'none' } {
  const spec = getCloudOpenProviderSpec(provider);
  const envVal = (process.env[spec.envVar] ?? '').trim();
  const headerVal =
    typeof req.headers['x-cloud-api-key'] === 'string'
      ? req.headers['x-cloud-api-key'].trim()
      : '';
  if (headerVal && headerVal.length >= 8 && headerVal.length <= 512) {
    const detected = detectCloudProviderFromApiKey(headerVal);
    if (!detected || detected === provider) {
      return { apiKey: headerVal, source: 'session_header' };
    }
  }
  if (envVal) {
    return { apiKey: envVal, source: 'server_env' };
  }
  return { apiKey: '', source: 'none' };
}

export function resolveExecutionTarget(
  requestedProvider: CloudOpenProviderId,
  requestedModel: string,
  req: Request,
): {
  provider: CloudOpenProviderId;
  model: string;
  apiKey: string;
  source: 'server_env' | 'session_header' | 'none';
  reroutedFrom?: CloudOpenProviderId;
} {
  const headerVal =
    typeof req.headers['x-cloud-api-key'] === 'string'
      ? req.headers['x-cloud-api-key'].trim()
      : '';
  const detectedFromHeader =
    headerVal.length >= 8 && headerVal.length <= 512
      ? detectCloudProviderFromApiKey(headerVal)
      : null;

  const direct = resolveServerOrSessionApiKey(requestedProvider, req);
  if (direct.apiKey) {
    return {
      provider: requestedProvider,
      model: requestedModel,
      apiKey: direct.apiKey,
      source: direct.source,
    };
  }

  // If user pasted an nvapi-/hf_/sk-or-/gsk_ key into Session Key while on another tab, honor its real provider
  if (detectedFromHeader && detectedFromHeader !== requestedProvider) {
    const mappedModel =
      detectedFromHeader === 'nvidia'
        ? mapHfModelToNvidiaNimId(requestedModel)
        : getCloudOpenProviderSpec(detectedFromHeader).defaultModel;
    return {
      provider: detectedFromHeader,
      model: mappedModel,
      apiKey: headerVal,
      source: 'session_header',
      reroutedFrom: requestedProvider,
    };
  }

  // Smart server fallback: if client cached HF · Nemotron but only NVIDIA_API_KEY is configured, bridge to NVIDIA NIM
  const nvidiaKey = (process.env.NVIDIA_API_KEY ?? '').trim();
  if (requestedProvider === 'huggingface' && nvidiaKey && (!requestedModel || isNvidiaModelId(requestedModel))) {
    return {
      provider: 'nvidia',
      model: mapHfModelToNvidiaNimId(requestedModel),
      apiKey: nvidiaKey,
      source: 'server_env',
      reroutedFrom: 'huggingface',
    };
  }

  // Inverse fallback: if user selected NVIDIA NIM without NVIDIA_API_KEY but HF_TOKEN is configured
  const hfKey = (process.env.HF_TOKEN ?? '').trim();
  if (requestedProvider === 'nvidia' && hfKey) {
    return {
      provider: 'huggingface',
      model: getCloudOpenProviderSpec('huggingface').defaultModel,
      apiKey: hfKey,
      source: 'server_env',
      reroutedFrom: 'nvidia',
    };
  }

  return {
    provider: requestedProvider,
    model: requestedModel,
    apiKey: '',
    source: 'none',
  };
}

export function getCloudOpenStatusPayload(): {
  providers: Array<{
    id: CloudOpenProviderId;
    name: string;
    shortName: string;
    envVar: string;
    configured: boolean;
    defaultModel: string;
    keySetupUrl: string;
    catalogUrl: string;
    freeTierHint: string;
  }>;
  configuredMap: Record<CloudOpenProviderId, boolean>;
  defaultProvider: CloudOpenProviderId;
} {
  const configuredMap: Record<CloudOpenProviderId, boolean> = {
    huggingface: Boolean(process.env.HF_TOKEN?.trim()),
    nvidia: Boolean(process.env.NVIDIA_API_KEY?.trim()),
    openrouter: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
    groq: Boolean(process.env.GROQ_API_KEY?.trim()),
  };

  // Prefer direct NVIDIA NIM when NVIDIA_API_KEY is configured, otherwise Hugging Face / OpenRouter / Groq
  const defaultProvider: CloudOpenProviderId = configuredMap.nvidia
    ? 'nvidia'
    : configuredMap.huggingface
      ? 'huggingface'
      : configuredMap.openrouter
        ? 'openrouter'
        : configuredMap.groq
          ? 'groq'
          : 'nvidia';

  return {
    providers: CLOUD_OPEN_PROVIDERS.map((spec) => ({
      id: spec.id,
      name: spec.name,
      shortName: spec.shortName,
      envVar: spec.envVar,
      configured: configuredMap[spec.id],
      defaultModel: spec.defaultModel,
      keySetupUrl: spec.keySetupUrl,
      catalogUrl: spec.catalogUrl,
      freeTierHint: spec.freeTierHint,
    })),
    configuredMap,
    defaultProvider,
  };
}

function sanitizeMessages(rawMessages: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(rawMessages)) return [];
  const out: Array<Record<string, unknown>> = [];
  for (const item of rawMessages.slice(-24)) {
    if (!item || typeof item !== 'object') continue;
    const msg = item as Record<string, unknown>;
    const role = msg.role;
    if (role !== 'system' && role !== 'user' && role !== 'assistant' && role !== 'tool') continue;

    if (typeof msg.content === 'string') {
      out.push({
        role,
        content: msg.content.slice(0, 32_000),
        ...(typeof msg.tool_call_id === 'string'
          ? { tool_call_id: msg.tool_call_id.slice(0, 128) }
          : {}),
        ...(typeof msg.name === 'string' ? { name: msg.name.slice(0, 64) } : {}),
      });
    } else if (Array.isArray(msg.content)) {
      const parts = msg.content.slice(0, 6).filter((part) => {
        if (!part || typeof part !== 'object') return false;
        const p = part as Record<string, unknown>;
        if (p.type === 'text' && typeof p.text === 'string') return true;
        if (
          p.type === 'image_url' &&
          p.image_url &&
          typeof (p.image_url as Record<string, unknown>).url === 'string' &&
          /^data:image\/(png|jpeg|webp|gif);base64,/i.test(
            String((p.image_url as Record<string, unknown>).url),
          )
        ) {
          return true;
        }
        return false;
      });
      if (parts.length > 0) {
        out.push({ role, content: parts });
      }
    }
  }
  return out;
}

function buildProviderHeaders(provider: CloudOpenProviderId, apiKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://www.agentkova.com';
    headers['X-Title'] = 'Kova Agent';
  }
  return headers;
}

async function fetchJsonWithTimeout(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 7000,
): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function handleCloudOpenModelsRoute(req: Request, res: Response): Promise<void> {
  const body = (req.body ?? {}) as {
    provider?: unknown;
    search?: unknown;
    nvidiaOnly?: unknown;
    freeOnly?: unknown;
  };
  const provider: CloudOpenProviderId = isValidProviderId(body.provider)
    ? body.provider
    : 'nvidia';
  const spec = getCloudOpenProviderSpec(provider);
  const { apiKey, source } = resolveServerOrSessionApiKey(provider, req);
  const search = typeof body.search === 'string' ? body.search.trim().slice(0, 80) : '';
  const nvidiaOnly = Boolean(body.nvidiaOnly);
  const freeOnly = Boolean(body.freeOnly);

  const discovered: CuratedCloudModel[] = [];

  if (provider === 'huggingface') {
    const hubQuery = search
      ? `&search=${encodeURIComponent(search)}`
      : '';
    const [inferenceHub, generalHub, routerList] = await Promise.all([
      fetchJsonWithTimeout(
        `https://huggingface.co/api/models?author=nvidia&inference_provider=all&expand[]=inferenceProviderMapping&limit=50&sort=likes&direction=-1${hubQuery}`,
        apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      ),
      fetchJsonWithTimeout(
        `https://huggingface.co/api/models?author=nvidia&limit=60&sort=likes&direction=-1${hubQuery}`,
        apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      ),
      apiKey
        ? fetchJsonWithTimeout(spec.modelsUrl, { Authorization: `Bearer ${apiKey}` })
        : Promise.resolve(null),
    ]);

    discovered.push(
      ...normalizeHfHubNvidiaModels(inferenceHub, { fromInferenceProviderQuery: true }),
    );
    discovered.push(...normalizeHfHubNvidiaModels(generalHub));
    if (routerList) {
      discovered.push(...normalizeOpenAiModelsResponse('huggingface', routerList));
    }
  } else if (provider === 'nvidia' || provider === 'openrouter') {
    // Both integrate.api.nvidia.com/v1/models and openrouter.ai/api/v1/models support public GET discovery
    const liveList = await fetchJsonWithTimeout(
      spec.modelsUrl,
      apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    );
    if (liveList) {
      discovered.push(...normalizeOpenAiModelsResponse(provider, liveList));
    }
  } else if (apiKey) {
    const liveList = await fetchJsonWithTimeout(spec.modelsUrl, {
      Authorization: `Bearer ${apiKey}`,
    });
    if (liveList) {
      discovered.push(...normalizeOpenAiModelsResponse(provider, liveList));
    }
  }

  const models = mergeAndRankCloudModels(provider, CURATED_NVIDIA_AND_FREE_MODELS, discovered, {
    search,
    nvidiaOnly,
    freeOnly,
  });

  res.json({
    ok: true,
    provider,
    configured: source !== 'none',
    keySource: source,
    liveDiscoveredCount: discovered.length,
    models: models.slice(0, 140),
  });
}

export async function handleCloudOpenChatOrStreamRoute(
  req: Request,
  res: Response,
  stream: boolean,
): Promise<void> {
  const body = (req.body ?? {}) as {
    provider?: unknown;
    model?: unknown;
    routingPreference?: unknown;
    messages?: unknown;
    temperature?: unknown;
    maxTokens?: unknown;
    tools?: unknown;
    toolChoice?: unknown;
    jsonMode?: unknown;
  };

  const requestedProvider: CloudOpenProviderId = isValidProviderId(body.provider)
    ? body.provider
    : 'nvidia';
  const requestedRawModel =
    typeof body.model === 'string' && body.model.trim()
      ? body.model.trim()
      : getCloudOpenProviderSpec(requestedProvider).defaultModel;

  // FreeAI-style auto-routing with automatic cross-provider capacity/429 failover
  if (isFreeAutoRouteAlias(requestedRawModel)) {
    const alias = normalizeFreeAutoAlias(requestedRawModel);
    const messages = sanitizeMessages(body.messages);
    if (messages.length === 0) {
      res.status(400).json({ error: 'At least one valid chat message is required.' });
      return;
    }
    const temperature =
      typeof body.temperature === 'number' && Number.isFinite(body.temperature)
        ? Math.min(Math.max(body.temperature, 0), 1.5)
        : 0.2;
    const maxTokens =
      typeof body.maxTokens === 'number' && Number.isFinite(body.maxTokens)
        ? Math.min(Math.max(Math.round(body.maxTokens), 64), 8192)
        : 2048;
    const controller = new AbortController();
    let autoDone = false;
    res.on('close', () => {
      if (!autoDone && !res.writableFinished && !res.writableEnded) {
        controller.abort();
      }
    });
    const autoOutcome = await executeAutoRoutedCompletion({
      alias,
      messages,
      temperature,
      maxTokens,
      stream,
      tools: Array.isArray(body.tools) ? body.tools.slice(0, 20) : undefined,
      toolChoice: body.toolChoice,
      jsonMode: Boolean(body.jsonMode),
      signal: controller.signal,
    });
    if (!autoOutcome.ok) {
      autoDone = true;
      res.status(autoOutcome.status === 499 ? 499 : autoOutcome.status).json({
        error: autoOutcome.error,
        attemptedModels: autoOutcome.attemptedModels,
      });
      return;
    }
    res.setHeader('X-Cloud-Provider', autoOutcome.provider);
    res.setHeader('X-Cloud-Model', autoOutcome.model);
    res.setHeader('X-Kova-Route-Alias', autoOutcome.routeAlias);
    res.setHeader('X-Kova-Fallback-Attempts', String(autoOutcome.fallbackAttempts));

    if (!stream) {
      const rawText = await autoOutcome.upstream.text();
      const masked = maskSecretOccurrences(rawText, autoOutcome.apiKey);
      autoDone = true;
      try {
        const parsed = JSON.parse(masked) as Record<string, unknown>;
        res.json({
          ...parsed,
          resolvedProvider: autoOutcome.provider,
          resolvedModel: autoOutcome.model,
          routeAlias: autoOutcome.routeAlias,
          fallbackAttempts: autoOutcome.fallbackAttempts,
        });
      } catch {
        res.status(502).json({ error: 'Routed model returned invalid JSON.' });
      }
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    if (autoOutcome.upstream.body) {
      const reader = autoOutcome.upstream.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const chunk = maskSecretOccurrences(decoder.decode(value, { stream: true }), autoOutcome.apiKey);
        if (chunk) res.write(chunk);
      }
      const tail = maskSecretOccurrences(decoder.decode(), autoOutcome.apiKey);
      if (tail) res.write(tail);
    }
    autoDone = true;
    if (!res.writableEnded) res.end();
    return;
  }

  const target = resolveExecutionTarget(requestedProvider, requestedRawModel, req);
  const provider = target.provider;
  const spec = getCloudOpenProviderSpec(provider);
  const apiKey = target.apiKey;

  if (!apiKey) {
    const hint =
      requestedProvider === 'nvidia'
        ? 'NVIDIA NIM requires NVIDIA_API_KEY in Vercel Environment Variables (not GitHub Actions secrets) or pasted in Session Key inside Model Engine.'
        : `${spec.shortName} requires ${spec.envVar} on the server (or paste your nvapi-/hf_ key in Model Engine → Session Key).`;
    res.status(400).json({ error: hint });
    return;
  }

  const checkedModel = validateCloudModelId(target.model || spec.defaultModel);
  if (!checkedModel.ok) {
    res.status(400).json({ error: checkedModel.error });
    return;
  }

  const routingPref =
    body.routingPreference === 'fastest' || body.routingPreference === 'cheapest'
      ? body.routingPreference
      : 'default';
  const resolvedModel =
    provider === 'huggingface'
      ? resolveHfRoutedModelId(checkedModel.model, routingPref)
      : checkedModel.model;

  const messages = sanitizeMessages(body.messages);
  if (messages.length === 0) {
    res.status(400).json({ error: 'At least one valid chat message is required.' });
    return;
  }

  const temperature =
    typeof body.temperature === 'number' && Number.isFinite(body.temperature)
      ? Math.min(Math.max(body.temperature, 0), 1.5)
      : 0.2;
  const maxTokens =
    typeof body.maxTokens === 'number' && Number.isFinite(body.maxTokens)
      ? Math.min(Math.max(Math.round(body.maxTokens), 64), 8192)
      : 2048;

  const upstreamPayload: Record<string, unknown> = {
    model: resolvedModel,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream,
  };

  if (body.jsonMode) {
    upstreamPayload.response_format = { type: 'json_object' };
  }
  if (!stream && Array.isArray(body.tools) && body.tools.length > 0 && body.tools.length <= 20) {
    upstreamPayload.tools = body.tools;
    upstreamPayload.tool_choice = body.toolChoice === 'none' ? 'none' : 'auto';
  }

  const controller = new AbortController();
  let clientDisconnected = false;
  let responseCompleted = false;
  const timeout = setTimeout(() => controller.abort(), 55_000);
  // On Node 18+/22 and Vercel serverless adapters, `req.on('close')` fires as soon as the
  // POST body finishes reading (causing premature aborts & empty 200 responses). Track `res.on('close')`
  // only when the response has not finished writing.
  res.on('close', () => {
    if (!responseCompleted && !res.writableFinished && !res.writableEnded) {
      clientDisconnected = true;
      controller.abort();
    }
  });

  try {
    const upstream = await fetch(spec.chatCompletionsUrl, {
      method: 'POST',
      headers: buildProviderHeaders(provider, apiKey),
      body: JSON.stringify(upstreamPayload),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!upstream.ok) {
      const rawErr = await upstream.text().catch(() => upstream.statusText);
      const masked = maskSecretOccurrences(rawErr, apiKey);
      responseCompleted = true;
      res.status(upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502).json({
        error: formatCloudOpenErrorHint(provider, upstream.status, masked, resolvedModel),
      });
      return;
    }

    res.setHeader('X-Cloud-Provider', provider);
    res.setHeader('X-Cloud-Model', resolvedModel);

    if (!stream) {
      const rawText = await upstream.text();
      const masked = maskSecretOccurrences(rawText, apiKey);
      responseCompleted = true;
      try {
        const parsed = JSON.parse(masked) as Record<string, unknown>;
        res.json({ ...parsed, resolvedProvider: provider, resolvedModel });
      } catch {
        res.status(502).json({ error: `${spec.shortName} returned invalid JSON.` });
      }
      return;
    }

    const contentType = upstream.headers.get('content-type') || '';
    if (!upstream.body || contentType.includes('application/json')) {
      const rawJson = await upstream.text();
      const masked = maskSecretOccurrences(rawJson, apiKey);
      responseCompleted = true;
      try {
        res.json(JSON.parse(masked));
      } catch {
        res.status(502).json({ error: `${spec.shortName} returned invalid JSON.` });
      }
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = maskSecretOccurrences(decoder.decode(value, { stream: true }), apiKey);
      if (chunk) {
        res.write(chunk);
      }
    }
    const tail = maskSecretOccurrences(decoder.decode(), apiKey);
    if (tail) {
      res.write(tail);
    }
    responseCompleted = true;
    res.end();
  } catch (err) {
    clearTimeout(timeout);
    if (clientDisconnected && controller.signal.aborted) {
      responseCompleted = true;
      if (!res.writableEnded) {
        res.end();
      }
      return;
    }
    const rawMsg = err instanceof Error ? err.message : 'Upstream cloud LLM request failed.';
    const safeMsg = maskSecretOccurrences(rawMsg, apiKey);
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    responseCompleted = true;
    if (!res.headersSent) {
      res.status(isTimeout ? 504 : 502).json({
        error: isTimeout
          ? `${spec.shortName} timed out waiting for ${resolvedModel}. Try a smaller/faster NVIDIA Nemotron model or retry.`
          : safeMsg,
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}
