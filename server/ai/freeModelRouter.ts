import {
  buildFreeRouteFallbackChain,
  candidateHealthKey,
  computeCooldownMs,
  FREE_AUTO_ROUTES,
  isRetryableFallbackStatus,
  type FreeAutoRouteAlias,
  type ModelHealthEntry,
} from '../../src/lib/freeModelRouter.ts';
import { getCloudOpenProviderSpec } from '../../src/lib/cloudOpenModels.ts';
import { maskSecretOccurrences } from '../../src/lib/secretsCatalog.ts';
import type { CloudOpenProviderId } from '../../src/lib/types.ts';

const healthRegistry = new Map<string, ModelHealthEntry>();

function getConfiguredProvidersMap(): Record<CloudOpenProviderId, boolean> {
  return {
    nvidia: Boolean(process.env.NVIDIA_API_KEY?.trim() || process.env.NVIDIA_NIM_API_KEY?.trim()),
    huggingface: Boolean(process.env.HF_TOKEN?.trim()),
    openrouter: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
    groq: Boolean(process.env.GROQ_API_KEY?.trim()),
  };
}

function getProviderApiKey(provider: CloudOpenProviderId): string {
  if (provider === 'nvidia') {
    return (process.env.NVIDIA_API_KEY ?? process.env.NVIDIA_NIM_API_KEY ?? '').trim();
  }
  const spec = getCloudOpenProviderSpec(provider);
  return (process.env[spec.envVar] ?? '').trim();
}

function recordOutcome(params: {
  provider: CloudOpenProviderId;
  model: string;
  ok: boolean;
  latencyMs: number;
  status?: number;
  errorText?: string;
  retryAfterSec?: number;
}): void {
  const key = candidateHealthKey(params.provider, params.model);
  const existing = healthRegistry.get(key) ?? {
    key,
    provider: params.provider,
    model: params.model,
    successCount: 0,
    failureCount: 0,
    rateLimitCount: 0,
    avgLatencyMs: null,
    cooldownUntilMs: 0,
  };

  existing.lastUsedAt = new Date().toISOString();
  if (params.ok) {
    existing.successCount += 1;
    existing.cooldownUntilMs = 0;
    existing.lastError = undefined;
    existing.avgLatencyMs =
      existing.avgLatencyMs === null
        ? Math.round(params.latencyMs)
        : Math.round(existing.avgLatencyMs * 0.7 + params.latencyMs * 0.3);
  } else {
    existing.failureCount += 1;
    if (params.status === 429) {
      existing.rateLimitCount += 1;
    }
    existing.lastError = (params.errorText || `HTTP ${params.status ?? 0}`).slice(0, 180);
    existing.cooldownUntilMs =
      Date.now() + computeCooldownMs(params.status ?? 500, params.retryAfterSec);
  }
  healthRegistry.set(key, existing);
}

export function getHealthSnapshotObject(): Record<string, ModelHealthEntry> {
  const out: Record<string, ModelHealthEntry> = {};
  for (const [k, v] of healthRegistry.entries()) {
    out[k] = { ...v };
  }
  return out;
}

export function getFreeRouterTelemetry() {
  const configuredProviders = getConfiguredProvidersMap();
  const healthByKey = getHealthSnapshotObject();
  const nowMs = Date.now();

  const routes = FREE_AUTO_ROUTES.map((route) => {
    const chain = buildFreeRouteFallbackChain({
      alias: route.id,
      configuredProviders,
      healthByKey,
      nowMs,
    });
    return {
      ...route,
      availableCount: chain.length,
      primary: chain[0]
        ? {
            provider: chain[0].provider,
            model: chain[0].model,
            label: chain[0].label,
            contextLength: chain[0].contextLength,
          }
        : null,
      chain: chain.map((c) => {
        const h = healthByKey[candidateHealthKey(c.provider, c.model)];
        return {
          provider: c.provider,
          model: c.model,
          label: c.label,
          contextLength: c.contextLength,
          avgLatencyMs: h?.avgLatencyMs ?? null,
          successCount: h?.successCount ?? 0,
          failureCount: h?.failureCount ?? 0,
          rateLimitCount: h?.rateLimitCount ?? 0,
          coolingDown: Boolean(h && h.cooldownUntilMs > nowMs),
        };
      }),
    };
  });

  return {
    configuredProviders,
    configuredProviderCount: Object.values(configuredProviders).filter(Boolean).length,
    routes,
  };
}

export interface AutoRoutedResult {
  ok: true;
  upstream: Response;
  provider: CloudOpenProviderId;
  model: string;
  apiKey: string;
  routeAlias: FreeAutoRouteAlias;
  fallbackAttempts: number;
  attemptedModels: string[];
  latencyMs: number;
}

export interface AutoRoutedFailure {
  ok: false;
  status: number;
  error: string;
  attemptedModels: string[];
}

/**
 * Executes an OpenAI-compatible chat completion across the ranked fallback chain
 * of configured free-tier providers. Automatically skips/retries on 429, 404, timeout, or 5xx.
 */
export async function executeAutoRoutedCompletion(params: {
  alias: FreeAutoRouteAlias;
  messages: Array<Record<string, unknown>>;
  temperature: number;
  maxTokens: number;
  stream: boolean;
  tools?: unknown[];
  toolChoice?: unknown;
  jsonMode?: boolean;
  signal?: AbortSignal;
}): Promise<AutoRoutedResult | AutoRoutedFailure> {
  const configuredProviders = getConfiguredProvidersMap();
  const chain = buildFreeRouteFallbackChain({
    alias: params.alias,
    configuredProviders,
    healthByKey: getHealthSnapshotObject(),
  });

  if (chain.length === 0) {
    return {
      ok: false,
      status: 503,
      error:
        'No cloud open-model provider key is configured yet. Set NVIDIA_API_KEY, HF_TOKEN, OPENROUTER_API_KEY, or GROQ_API_KEY on the server.',
      attemptedModels: [],
    };
  }

  const maxAttempts = Math.min(chain.length, 4);
  const attemptedModels: string[] = [];
  let lastError = 'All configured free models were unavailable.';
  let lastStatus = 502;

  for (let i = 0; i < maxAttempts; i += 1) {
    const candidate = chain[i];
    const apiKey = getProviderApiKey(candidate.provider);
    if (!apiKey) continue;

    const spec = getCloudOpenProviderSpec(candidate.provider);
    attemptedModels.push(`${candidate.provider}:${candidate.model}`);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    };
    if (candidate.provider === 'openrouter') {
      headers['HTTP-Referer'] = 'https://www.agentkova.com';
      headers['X-Title'] = 'Kova Agent';
    }

    const payload: Record<string, unknown> = {
      model: candidate.model,
      messages: params.messages,
      temperature: params.temperature,
      max_tokens: params.maxTokens,
      stream: params.stream,
    };
    if (params.jsonMode) {
      payload.response_format = { type: 'json_object' };
    }
    if (!params.stream && Array.isArray(params.tools) && params.tools.length > 0) {
      payload.tools = params.tools;
      payload.tool_choice = params.toolChoice === 'none' ? 'none' : 'auto';
    }

    const attemptStart = Date.now();
    const attemptController = new AbortController();
    const timer = setTimeout(() => attemptController.abort(), 35_000);
    const onAbort = () => attemptController.abort();
    params.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const upstream = await fetch(spec.chatCompletionsUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: attemptController.signal,
      });
      clearTimeout(timer);
      params.signal?.removeEventListener('abort', onAbort);

      const latencyMs = Date.now() - attemptStart;
      if (upstream.ok) {
        recordOutcome({
          provider: candidate.provider,
          model: candidate.model,
          ok: true,
          latencyMs,
        });
        return {
          ok: true,
          upstream,
          provider: candidate.provider,
          model: candidate.model,
          apiKey,
          routeAlias: params.alias,
          fallbackAttempts: i,
          attemptedModels,
          latencyMs,
        };
      }

      const rawErr = await upstream.text().catch(() => upstream.statusText);
      const safeErr = maskSecretOccurrences(rawErr, apiKey);
      const retryAfterRaw = Number(upstream.headers.get('retry-after'));
      recordOutcome({
        provider: candidate.provider,
        model: candidate.model,
        ok: false,
        latencyMs,
        status: upstream.status,
        errorText: safeErr,
        retryAfterSec: Number.isFinite(retryAfterRaw) ? retryAfterRaw : undefined,
      });

      lastStatus = upstream.status === 429 ? 429 : upstream.status >= 500 ? 502 : upstream.status;
      lastError = `${spec.shortName} (${candidate.model}) returned HTTP ${upstream.status}.`;

      if (!isRetryableFallbackStatus(upstream.status)) {
        break;
      }
    } catch (err) {
      clearTimeout(timer);
      params.signal?.removeEventListener('abort', onAbort);
      const latencyMs = Date.now() - attemptStart;
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      if (params.signal?.aborted) {
        return {
          ok: false,
          status: 499,
          error: 'Request canceled by client.',
          attemptedModels,
        };
      }
      recordOutcome({
        provider: candidate.provider,
        model: candidate.model,
        ok: false,
        latencyMs,
        status: isTimeout ? 408 : 502,
        errorText: isTimeout ? 'Request timed out' : err instanceof Error ? err.message : 'Network error',
      });
      lastStatus = isTimeout ? 504 : 502;
      lastError = `${spec.shortName} (${candidate.model}) ${isTimeout ? 'timed out' : 'was unreachable'}.`;
    }
  }

  return {
    ok: false,
    status: lastStatus,
    error: `${lastError} Attempted ${attemptedModels.length} model(s).`,
    attemptedModels,
  };
}
