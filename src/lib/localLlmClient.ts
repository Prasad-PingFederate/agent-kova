import { generateEntityId } from './agentEngine.ts';
import { auditProjectDefects, discoverProjectFeatures } from './codeAnalyzer.ts';
import {
  applySurgicalPatch,
  computeProjectDiffs,
  grepProjectFiles,
  inferLanguageFromPath,
  MAX_VIRTUAL_FILE_BYTES,
  MAX_VIRTUAL_FILES,
  normalizeVirtualPath,
} from './codeDiff.ts';
import {
  buildCompactRepoMap,
  buildDeterministicCompactionSummary,
  estimateTextTokens,
} from './contextCompactor.ts';
import {
  buildCompactLocalChatMessages,
  buildProviderEndpoints,
  classifyLocalNetworkPermission,
  detectBrowserEnvironment,
  extractThinkBlocks,
  formatLocalLlmConnectionHint,
  getAlternateLoopbackUrl,
  LOCAL_LLM_PROVIDERS,
  normalizeDiscoveredModels,
  parseFallbackToolCalls,
  parseOllamaNativeChatResponse,
  parseOllamaStreamLine,
  parseOpenAiSseLine,
  selectBestInstalledModel,
  shouldUseLocalServerProxy,
  validateLocalLlmBaseUrl,
  type LocalConnectionDiagnosisKind,
  type LocalNetworkPermissionState,
  type ParsedToolCall,
} from './localLlm.ts';
import { buildLocalMultimodalPayload } from './chatAttachments.ts';
import { saveLlmRuntimeConfig } from './llmConfigStore.ts';
import { describeToolStartAction, type AgentLiveEvent } from './liveActivity.ts';
import {
  extractJsonFromModelText,
  sanitizeEmailAddress,
  validatePublicWebsiteUrl,
} from './salesEngine.ts';
import type { SalesAutopilotConfig } from './salesAutopilotEngine.ts';
import type { ProductCategoryOpportunity } from './salesResearchEngine.ts';
import type {
  ChatAttachment,
  CodeAgentMode,
  CodeAgentResponse,
  CodeVerifyResult,
  CompactionResponse,
  DiscoveredLocalModel,
  LlmRuntimeConfig,
  LocalLlmProviderId,
  TokenUsageSummary,
  ToolTraceStep,
  VirtualProjectFile,
} from './types.ts';

type OpenAiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

interface OpenAiChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | OpenAiContentPart[];
  ollamaImages?: string[];
  tool_call_id?: string;
  name?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

function messageContentText(content: string | OpenAiContentPart[]): string {
  if (typeof content === 'string') return content;
  return content
    .map((p) => (p.type === 'text' ? p.text : ''))
    .filter(Boolean)
    .join('\n');
}

function toOpenAiWireMessages(messages: OpenAiChatMessage[]): Array<Record<string, unknown>> {
  return messages.map((m) => {
    const { ollamaImages: _omit, ...rest } = m;
    return rest;
  });
}

function toOllamaWireMessages(messages: OpenAiChatMessage[]): Array<Record<string, unknown>> {
  return messages.map((m) => {
    const out: Record<string, unknown> = {
      role: m.role,
      content: messageContentText(m.content),
    };
    if (m.ollamaImages && m.ollamaImages.length > 0) {
      out.images = m.ollamaImages;
    }
    return out;
  });
}

export const LOCAL_CODE_TOOLS_SCHEMA = [
  {
    type: 'function',
    function: {
      name: 'code_list_files',
      description: 'List all files in the coding project with line counts.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'code_read_file',
      description: 'Read a project file with 1-indexed line numbers.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path e.g. src/rateLimiter.ts' },
          startLine: { type: 'number' },
          endLine: { type: 'number' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'code_grep',
      description: 'Search across all project files for a regex or literal string.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string' },
          caseSensitive: { type: 'boolean' },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'code_edit_patch',
      description:
        'Surgical edit: replace an exact contiguous targetContent block in an existing file with replacementContent.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          targetContent: { type: 'string' },
          replacementContent: { type: 'string' },
          allowMultiple: { type: 'boolean' },
        },
        required: ['path', 'targetContent', 'replacementContent'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'code_write_file',
      description: 'Create a new file or replace an entire file with clean content.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'code_delete_file',
      description: 'Delete a file from the project.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'code_audit_defects',
      description: 'Run static security, reliability, and test-coverage defect audit across all files.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'code_find_features',
      description: 'Discover all exported symbols, classes, functions, and test linkage across the project.',
      parameters: { type: 'object', properties: {} },
    },
  },
];

export const ALLOWED_LOCAL_TOOL_NAMES = new Set(
  LOCAL_CODE_TOOLS_SCHEMA.map((t) => t.function.name),
);

function buildAuthHeaders(authToken?: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (authToken?.trim()) {
    headers.Authorization = `Bearer ${authToken.trim()}`;
  }
  return headers;
}

function canUseLoopbackProxy(targetBaseUrl: string): boolean {
  if (typeof window === 'undefined') return false;
  return shouldUseLocalServerProxy(window.location.hostname, targetBaseUrl);
}

/**
 * Checks Chrome/Edge's Local Network Access / Loopback permission state when available.
 */
export async function queryLocalNetworkPermissionState(): Promise<LocalNetworkPermissionState> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'unsupported';
  }
  const states: Array<string | null> = [];
  for (const name of ['loopback-network', 'local-network-access']) {
    try {
      const status = await navigator.permissions.query({
        name: name as PermissionName,
      });
      states.push(status?.state ?? null);
    } catch {
      // Permission descriptor unsupported in this browser (e.g., Firefox/Safari)
    }
  }
  return classifyLocalNetworkPermission(states);
}

/**
 * Attaches Chromium's `targetAddressSpace: 'loopback'` fetch hint when calling http://localhost
 * or http://127.0.0.1 from an https:// page so Chrome/Edge properly surfaces the native
 * Local Network Access permission prompt on user clicks.
 */
function withLoopbackTargetSpace(url: string, init: RequestInit): RequestInit {
  if (typeof window === 'undefined' || window.location.protocol !== 'https:') {
    return init;
  }
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return {
        ...init,
        targetAddressSpace: 'loopback',
      } as RequestInit;
    }
  } catch {
    // Ignore invalid URL
  }
  return init;
}

async function fetchViaLocalProxy(params: {
  targetUrl: string;
  method: 'GET' | 'POST';
  payload?: unknown;
  authToken?: string;
  signal?: AbortSignal;
}): Promise<Response> {
  return fetch('/api/local-llm/proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      targetUrl: params.targetUrl,
      method: params.method,
      payload: params.payload,
      authToken: params.authToken,
    }),
    signal: params.signal,
  });
}

export class LocalLlmConnectionError extends Error {
  provider: LocalLlmProviderId;
  baseUrl: string;
  diagnosisKind: LocalConnectionDiagnosisKind;
  serverReachableWithoutCors: boolean;
  installedModels: string[];

  constructor(params: {
    message: string;
    provider: LocalLlmProviderId;
    baseUrl: string;
    diagnosisKind: LocalConnectionDiagnosisKind;
    serverReachableWithoutCors?: boolean;
    installedModels?: string[];
  }) {
    super(params.message);
    this.name = 'LocalLlmConnectionError';
    this.provider = params.provider;
    this.baseUrl = params.baseUrl;
    this.diagnosisKind = params.diagnosisKind;
    this.serverReachableWithoutCors = Boolean(params.serverReachableWithoutCors);
    this.installedModels = params.installedModels ?? [];
  }
}

export interface LocalDiscoveryResult {
  ok: boolean;
  provider: LocalLlmProviderId;
  baseUrl: string;
  latencyMs: number;
  models: DiscoveredLocalModel[];
  error?: string;
  diagnosisKind?: LocalConnectionDiagnosisKind;
  serverReachableWithoutCors?: boolean;
  localNetworkPermission?: LocalNetworkPermissionState;
  autoSwitchedFromUrl?: string;
  usedLocalProxy?: boolean;
}

async function probeEndpointOnce(
  provider: LocalLlmProviderId,
  baseUrl: string,
  authToken: string | undefined,
  timeoutMs: number,
): Promise<
  | { ok: true; models: DiscoveredLocalModel[]; latencyMs: number; usedLocalProxy?: boolean }
  | { ok: false; errorMsg: string; latencyMs: number; httpStatus?: number }
> {
  const endpoints = buildProviderEndpoints(provider, baseUrl);
  const startedAt = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {};
    if (authToken?.trim()) {
      headers.Authorization = `Bearer ${authToken.trim()}`;
    }
    const res = await fetch(
      endpoints.modelsUrl,
      withLoopbackTargetSpace(endpoints.modelsUrl, {
        method: 'GET',
        headers,
        signal: controller.signal,
      }),
    );
    clearTimeout(timer);
    const latencyMs = Math.round(performance.now() - startedAt);
    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.status,
        errorMsg: `HTTP ${res.status} ${res.statusText}`,
        latencyMs,
      };
    }
    const payload = (await res.json()) as unknown;
    const models = normalizeDiscoveredModels(provider, payload);
    return { ok: true, models, latencyMs };
  } catch (err) {
    clearTimeout(timer);
    // When running Kova itself on localhost, automatically fall back to our loopback-only proxy
    if (canUseLoopbackProxy(baseUrl)) {
      const proxyController = new AbortController();
      const proxyTimer = setTimeout(() => proxyController.abort(), timeoutMs);
      try {
        const proxyRes = await fetchViaLocalProxy({
          targetUrl: endpoints.modelsUrl,
          method: 'GET',
          authToken,
          signal: proxyController.signal,
        });
        clearTimeout(proxyTimer);
        if (proxyRes.ok) {
          const payload = (await proxyRes.json()) as unknown;
          const models = normalizeDiscoveredModels(provider, payload);
          return {
            ok: true,
            models,
            latencyMs: Math.round(performance.now() - startedAt),
            usedLocalProxy: true,
          };
        }
      } catch {
        clearTimeout(proxyTimer);
      }
    }

    return {
      ok: false,
      errorMsg: err instanceof Error ? err.message : String(err),
      latencyMs: Math.round(performance.now() - startedAt),
    };
  }
}

/**
 * Checks whether the local server port is actually alive even when CORS blocks reading the response.
 * A resolved opaque response under mode:'no-cors' proves the server IS running and CORS is the sole blocker!
 */
async function probeNoCorsReachability(baseUrl: string, timeoutMs = 1500): Promise<boolean> {
  if (typeof fetch !== 'function') return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(baseUrl, {
      method: 'GET',
      mode: 'no-cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timer);
    return true;
  } catch {
    clearTimeout(timer);
    return false;
  }
}

async function diagnoseNetworkFailure(
  baseUrl: string,
  altUrl: string | null,
  httpStatus?: number,
): Promise<{
  diagnosisKind: LocalConnectionDiagnosisKind;
  serverReachableWithoutCors: boolean;
  localNetworkPermission: LocalNetworkPermissionState;
}> {
  const env = detectBrowserEnvironment();
  const localNetworkPermission = env.isHttpsOrigin
    ? await queryLocalNetworkPermissionState()
    : 'unsupported';

  if (httpStatus === 404) {
    return {
      diagnosisKind: 'model_not_found',
      serverReachableWithoutCors: false,
      localNetworkPermission,
    };
  }
  if (httpStatus === 403) {
    return {
      diagnosisKind: 'cors_blocked',
      serverReachableWithoutCors: true,
      localNetworkPermission,
    };
  }
  const reachablePrimary = await probeNoCorsReachability(baseUrl);
  const reachableAlt = !reachablePrimary && altUrl ? await probeNoCorsReachability(altUrl) : false;
  const serverReachableWithoutCors = reachablePrimary || reachableAlt;

  if (serverReachableWithoutCors) {
    return {
      diagnosisKind: 'cors_blocked',
      serverReachableWithoutCors: true,
      localNetworkPermission,
    };
  }
  if (env.isInIframe) {
    return {
      diagnosisKind: 'iframe_blocked',
      serverReachableWithoutCors: false,
      localNetworkPermission,
    };
  }
  if (
    env.isHttpsOrigin &&
    (localNetworkPermission === 'denied' || localNetworkPermission === 'prompt')
  ) {
    return {
      diagnosisKind: 'local_network_permission_blocked',
      serverReachableWithoutCors: false,
      localNetworkPermission,
    };
  }
  if (env.isHttpsOrigin && env.browserName === 'firefox') {
    return {
      diagnosisKind: 'firefox_https_blocked',
      serverReachableWithoutCors: false,
      localNetworkPermission,
    };
  }
  return {
    diagnosisKind: 'server_offline',
    serverReachableWithoutCors: false,
    localNetworkPermission,
  };
}

export async function discoverLocalModels(params: {
  provider: LocalLlmProviderId;
  baseUrl: string;
  authToken?: string;
  timeoutMs?: number;
}): Promise<LocalDiscoveryResult> {
  const validated = validateLocalLlmBaseUrl(params.baseUrl);
  if (!validated.ok) {
    return {
      ok: false,
      provider: params.provider,
      baseUrl: params.baseUrl,
      latencyMs: 0,
      models: [],
      error: validated.error,
      diagnosisKind: 'unknown',
    };
  }

  const timeoutMs = params.timeoutMs ?? 4500;
  const primary = await probeEndpointOnce(params.provider, validated.url, params.authToken, timeoutMs);
  if (primary.ok) {
    return {
      ok: true,
      provider: params.provider,
      baseUrl: validated.url,
      latencyMs: primary.latencyMs,
      models: primary.models,
      usedLocalProxy: primary.usedLocalProxy,
    };
  }

  // Automatic Windows 11 IPv6 (localhost -> ::1) vs IPv4 (127.0.0.1) fallback
  const altUrl = getAlternateLoopbackUrl(validated.url);
  if (altUrl && !primary.httpStatus) {
    const fallback = await probeEndpointOnce(
      params.provider,
      altUrl,
      params.authToken,
      Math.min(timeoutMs, 2500),
    );
    if (fallback.ok) {
      return {
        ok: true,
        provider: params.provider,
        baseUrl: altUrl,
        latencyMs: fallback.latencyMs,
        models: fallback.models,
        autoSwitchedFromUrl: validated.url,
        usedLocalProxy: fallback.usedLocalProxy,
      };
    }
  }

  const env = detectBrowserEnvironment();
  const { diagnosisKind, serverReachableWithoutCors, localNetworkPermission } =
    await diagnoseNetworkFailure(validated.url, altUrl, primary.httpStatus);

  return {
    ok: false,
    provider: params.provider,
    baseUrl: validated.url,
    latencyMs: primary.latencyMs,
    models: [],
    error: formatLocalLlmConnectionHint(params.provider, validated.url, primary.errorMsg, {
      diagnosisKind,
      env,
    }),
    diagnosisKind,
    serverReachableWithoutCors,
    localNetworkPermission,
  };
}

/**
 * Probes all standard local LLM ports (Ollama, LM Studio, llama.cpp, vLLM, Jan) in parallel
 * so users find running local models in under 2 seconds.
 */
export async function autoDetectLocalEngines(): Promise<LocalDiscoveryResult[]> {
  const probeTargets: Array<{ provider: LocalLlmProviderId; baseUrl: string }> = [
    { provider: 'ollama', baseUrl: LOCAL_LLM_PROVIDERS.find((p) => p.id === 'ollama')!.defaultBaseUrl },
    { provider: 'lmstudio', baseUrl: LOCAL_LLM_PROVIDERS.find((p) => p.id === 'lmstudio')!.defaultBaseUrl },
    { provider: 'llamacpp', baseUrl: LOCAL_LLM_PROVIDERS.find((p) => p.id === 'llamacpp')!.defaultBaseUrl },
    { provider: 'vllm', baseUrl: LOCAL_LLM_PROVIDERS.find((p) => p.id === 'vllm')!.defaultBaseUrl },
    { provider: 'jan', baseUrl: LOCAL_LLM_PROVIDERS.find((p) => p.id === 'jan')!.defaultBaseUrl },
    { provider: 'ergo', baseUrl: 'http://localhost:4000/v1' },
  ];
  const jobs = probeTargets.map((target) =>
    discoverLocalModels({
      provider: target.provider,
      baseUrl: target.baseUrl,
      timeoutMs: 1800,
    }),
  );
  return Promise.all(jobs);
}

interface RawLocalChatTurn {
  text: string;
  thinkingTrace?: string;
  toolCalls: ParsedToolCall[];
  promptTokens: number;
  outputTokens: number;
  resolvedModel?: string;
}

async function postLocalChatWithFallbacks(params: {
  baseUrl: string;
  targetUrl: string;
  body: Record<string, unknown>;
  authToken?: string;
  simpleContentType?: boolean;
  signal?: AbortSignal;
}): Promise<{ res: Response; usedBaseUrl: string; usedProxy: boolean }> {
  try {
    const headers: Record<string, string> = params.simpleContentType && !params.authToken?.trim()
      ? { 'Content-Type': 'text/plain;charset=UTF-8' }
      : buildAuthHeaders(params.authToken);
    const res = await fetch(
      params.targetUrl,
      withLoopbackTargetSpace(params.targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(params.body),
        signal: params.signal,
      }),
    );
    return { res, usedBaseUrl: params.baseUrl, usedProxy: false };
  } catch (directErr) {
    if (params.signal?.aborted) throw directErr;
    if (canUseLoopbackProxy(params.baseUrl)) {
      try {
        const proxyRes = await fetchViaLocalProxy({
          targetUrl: params.targetUrl,
          method: 'POST',
          payload: params.body,
          authToken: params.authToken,
        });
        if (proxyRes.status !== 502 && proxyRes.status !== 403) {
          return { res: proxyRes, usedBaseUrl: params.baseUrl, usedProxy: true };
        }
      } catch {
        // Continue to alternate loopback
      }
    }
    throw directErr;
  }
}

async function callLocalChatCompletion(params: {
  config: LlmRuntimeConfig;
  messages: OpenAiChatMessage[];
  enableTools: boolean;
  authToken?: string;
  signal?: AbortSignal;
  maxTokens?: number;
  jsonMode?: boolean;
}): Promise<RawLocalChatTurn> {
  const validated = validateLocalLlmBaseUrl(params.config.baseUrl);
  if (!validated.ok) {
    throw new Error(validated.error);
  }
  const endpoints = buildProviderEndpoints(params.config.provider, validated.url);
  const useNativeTools =
    params.enableTools && params.config.toolCallingMode !== 'prompt_fallback';

  let activeModel = params.config.model.trim();
  const buildBody = (modelId: string, includeTools: boolean): Record<string, unknown> => {
    const body: Record<string, unknown> = {
      model: modelId,
      messages: toOpenAiWireMessages(params.messages),
      temperature: params.config.temperature,
      stream: false,
    };
    if (typeof params.maxTokens === 'number' && params.maxTokens > 0) {
      body.max_tokens = Math.round(params.maxTokens);
    }
    if (params.jsonMode) {
      body.response_format = { type: 'json_object' };
    }
    if (includeTools) {
      body.tools = LOCAL_CODE_TOOLS_SCHEMA;
      body.tool_choice = 'auto';
    }
    return body;
  };

  let activeBaseUrl = validated.url;
  let activeChatUrl = endpoints.openaiChatUrl;
  let res: Response | null = null;
  let usedNativeOllamaEndpoint = false;
  const altUrl = getAlternateLoopbackUrl(validated.url);

  try {
    try {
      const primaryAttempt = await postLocalChatWithFallbacks({
        baseUrl: validated.url,
        targetUrl: activeChatUrl,
        body: buildBody(activeModel, useNativeTools),
        authToken: params.authToken,
        signal: params.signal,
      });
      res = primaryAttempt.res;
      activeBaseUrl = primaryAttempt.usedBaseUrl;
    } catch (firstErr) {
      if (params.signal?.aborted) throw firstErr;
      if (altUrl) {
        try {
          const altEndpoints = buildProviderEndpoints(params.config.provider, altUrl);
          const altAttempt = await postLocalChatWithFallbacks({
            baseUrl: altUrl,
            targetUrl: altEndpoints.openaiChatUrl,
            body: buildBody(activeModel, useNativeTools),
            authToken: params.authToken,
            signal: params.signal,
          });
          res = altAttempt.res;
          activeBaseUrl = altAttempt.usedBaseUrl;
          activeChatUrl = altEndpoints.openaiChatUrl;
          // Persist the working loopback host (e.g. 127.0.0.1 -> localhost) so future runs succeed immediately
          if (activeBaseUrl !== params.config.baseUrl) {
            saveLlmRuntimeConfig({
              ...params.config,
              baseUrl: activeBaseUrl,
              lastConnectedAt: new Date().toISOString(),
            });
          }
        } catch {
          // Continue to preflight-free Ollama native fallback below
        }
      }

      // If JSON POST triggered a blocked CORS OPTIONS preflight on Ollama, retry native /api/chat as a
      // preflight-free CORS simple request (Content-Type: text/plain) on both loopback hosts.
      if (!res && params.config.provider === 'ollama' && !params.authToken?.trim()) {
        const candidateBases = altUrl ? [validated.url, altUrl] : [validated.url];
        for (const candidateBase of candidateBases) {
          const candEndpoints = buildProviderEndpoints('ollama', candidateBase);
          if (!candEndpoints.ollamaChatUrl) continue;
          try {
            const simpleAttempt = await postLocalChatWithFallbacks({
              baseUrl: candidateBase,
              targetUrl: candEndpoints.ollamaChatUrl,
              body: {
                model: activeModel,
                messages: toOllamaWireMessages(params.messages),
                stream: false,
                ...(params.jsonMode ? { format: 'json' } : {}),
                options: {
                  temperature: params.config.temperature,
                  ...(typeof params.maxTokens === 'number' && params.maxTokens > 0
                    ? { num_predict: Math.round(params.maxTokens) }
                    : {}),
                },
              },
              simpleContentType: true,
              signal: params.signal,
            });
            res = simpleAttempt.res;
            activeBaseUrl = candidateBase;
            usedNativeOllamaEndpoint = true;
            if (activeBaseUrl !== params.config.baseUrl) {
              saveLlmRuntimeConfig({
                ...params.config,
                baseUrl: activeBaseUrl,
                lastConnectedAt: new Date().toISOString(),
              });
            }
            break;
          } catch {
            // Try next candidate
          }
        }
      }

      if (!res) {
        throw firstErr;
      }
    }

    if (!res) {
      throw new Error('No response received from local LLM server.');
    }

    // If a local model rejects native tools with 400/422 (common for DeepSeek-R1-Distill or older GGUFs),
    // automatically retry once without native tools so our prompt-based fallback tool parser works seamlessly!
    if (!res.ok && useNativeTools && (res.status === 400 || res.status === 422)) {
      const retryAttempt = await postLocalChatWithFallbacks({
        baseUrl: activeBaseUrl,
        targetUrl: activeChatUrl,
        body: buildBody(activeModel, false),
        authToken: params.authToken,
      });
      res = retryAttempt.res;
    }

    // If Ollama returned 404/405: either the selected model isn't installed OR /v1/chat/completions isn't available.
    if (!res.ok && params.config.provider === 'ollama' && (res.status === 404 || res.status === 405)) {
      const errSnippet = await res.clone().text().catch(() => '');
      const activeEndpoints = buildProviderEndpoints('ollama', activeBaseUrl);

      // 1) Check if selected model is missing and auto-switch to an installed Ollama model if available
      if (/model/i.test(errSnippet) || res.status === 404) {
        const discovery = await discoverLocalModels({
          provider: 'ollama',
          baseUrl: activeBaseUrl,
          authToken: params.authToken,
          timeoutMs: 3000,
        });
        if (discovery.ok && discovery.models.length > 0) {
          const picked = selectBestInstalledModel(activeModel, discovery.models);
          if (picked && picked !== activeModel) {
            activeModel = picked;
            saveLlmRuntimeConfig({
              ...params.config,
              baseUrl: activeBaseUrl,
              model: picked,
              discoveredModels: discovery.models,
              lastConnectedAt: new Date().toISOString(),
            });
            const switchedAttempt = await postLocalChatWithFallbacks({
              baseUrl: activeBaseUrl,
              targetUrl: activeEndpoints.openaiChatUrl,
              body: buildBody(activeModel, useNativeTools),
              authToken: params.authToken,
            });
            res = switchedAttempt.res;
          }
        } else if (discovery.ok && discovery.models.length === 0) {
          throw new LocalLlmConnectionError({
            message: formatLocalLlmConnectionHint('ollama', activeBaseUrl, '404 model not found', {
              diagnosisKind: 'model_not_found',
              installedModels: [],
            }),
            provider: 'ollama',
            baseUrl: activeBaseUrl,
            diagnosisKind: 'model_not_found',
            installedModels: [],
          });
        }
      }

      // 2) Fallback to Ollama's native /api/chat endpoint if OpenAI-compatible route still returns 404/405
      if (!res.ok && (res.status === 404 || res.status === 405) && activeEndpoints.ollamaChatUrl) {
        const nativeBody: Record<string, unknown> = {
          model: activeModel,
          messages: toOllamaWireMessages(params.messages),
          stream: false,
          ...(params.jsonMode ? { format: 'json' } : {}),
          options: {
            temperature: params.config.temperature,
            ...(typeof params.maxTokens === 'number' && params.maxTokens > 0
              ? { num_predict: Math.round(params.maxTokens) }
              : {}),
          },
        };
        const nativeAttempt = await postLocalChatWithFallbacks({
          baseUrl: activeBaseUrl,
          targetUrl: activeEndpoints.ollamaChatUrl,
          body: nativeBody,
          authToken: params.authToken,
        });
        if (nativeAttempt.res.ok) {
          res = nativeAttempt.res;
          usedNativeOllamaEndpoint = true;
        }
      }
    }
  } catch (err) {
    if (err instanceof LocalLlmConnectionError) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    const env = detectBrowserEnvironment();
    const { diagnosisKind, serverReachableWithoutCors } = await diagnoseNetworkFailure(
      validated.url,
      altUrl,
    );
    throw new LocalLlmConnectionError({
      message: formatLocalLlmConnectionHint(params.config.provider, validated.url, msg, {
        diagnosisKind,
        env,
      }),
      provider: params.config.provider,
      baseUrl: validated.url,
      diagnosisKind,
      serverReachableWithoutCors,
    });
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    const diagnosisKind: LocalConnectionDiagnosisKind =
      res.status === 404 ? 'model_not_found' : res.status === 403 ? 'cors_blocked' : 'unknown';
    throw new LocalLlmConnectionError({
      message: formatLocalLlmConnectionHint(
        params.config.provider,
        activeBaseUrl,
        `HTTP ${res.status}: ${errText.slice(0, 220)}`,
        { diagnosisKind },
      ),
      provider: params.config.provider,
      baseUrl: activeBaseUrl,
      diagnosisKind,
      serverReachableWithoutCors: res.status === 403,
    });
  }

  if (usedNativeOllamaEndpoint) {
    const rawNative = (await res.json()) as unknown;
    const parsedNative = parseOllamaNativeChatResponse(rawNative);
    const { cleanText, thinkingTrace: tagThink } = extractThinkBlocks(parsedNative.content);
    const combinedThink = [parsedNative.thinking, tagThink].filter(Boolean).join('\n\n') || undefined;
    const nativeCalls: ParsedToolCall[] = parsedNative.toolCalls.filter((tc) =>
      ALLOWED_LOCAL_TOOL_NAMES.has(tc.name),
    );
    let finalText = cleanText;
    let finalCalls = nativeCalls;
    if (params.enableTools && finalCalls.length === 0) {
      const parsedFallback = parseFallbackToolCalls(cleanText, ALLOWED_LOCAL_TOOL_NAMES);
      if (parsedFallback.toolCalls.length > 0) {
        finalCalls = parsedFallback.toolCalls;
        finalText = parsedFallback.remainingText;
      }
    }
    return {
      text: finalText,
      thinkingTrace: combinedThink,
      toolCalls: finalCalls,
      promptTokens:
        parsedNative.promptTokens ??
        params.messages.reduce((s, m) => s + estimateTextTokens(messageContentText(m.content)), 0),
      outputTokens: parsedNative.outputTokens ?? estimateTextTokens(parsedNative.content),
      resolvedModel: activeModel,
    };
  }

  const data = (await res.json()) as {
    choices?: Array<{
      message?: {
        content?: string | null;
        reasoning_content?: string | null;
        reasoning?: string | null;
        tool_calls?: Array<{
          id?: string;
          function?: { name?: string; arguments?: string | Record<string, unknown> };
        }>;
      };
    }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };

  const msg = data.choices?.[0]?.message;
  const rawContent = typeof msg?.content === 'string' ? msg.content : '';
  const { cleanText, thinkingTrace: tagThink } = extractThinkBlocks(rawContent);
  const rawReasoning = msg?.reasoning_content ?? msg?.reasoning;
  const reasoningExtra =
    typeof rawReasoning === 'string' && rawReasoning.trim()
      ? rawReasoning.trim()
      : undefined;
  const combinedThink = [reasoningExtra, tagThink].filter(Boolean).join('\n\n') || undefined;

  const nativeToolCalls: ParsedToolCall[] = [];
  if (Array.isArray(msg?.tool_calls)) {
    for (let i = 0; i < msg.tool_calls.length; i++) {
      const tc = msg.tool_calls[i];
      const name = tc.function?.name?.trim() ?? '';
      if (!name || !ALLOWED_LOCAL_TOOL_NAMES.has(name)) continue;
      let args: Record<string, unknown> = {};
      if (typeof tc.function?.arguments === 'string') {
        try {
          args = JSON.parse(tc.function.arguments) as Record<string, unknown>;
        } catch {
          args = {};
        }
      } else if (tc.function?.arguments && typeof tc.function.arguments === 'object') {
        args = tc.function.arguments;
      }
      nativeToolCalls.push({
        id: tc.id || `native_tc_${i + 1}`,
        name,
        args,
      });
    }
  }

  let finalText = cleanText;
  let finalCalls = nativeToolCalls;
  if (params.enableTools && finalCalls.length === 0) {
    const parsedFallback = parseFallbackToolCalls(cleanText, ALLOWED_LOCAL_TOOL_NAMES);
    if (parsedFallback.toolCalls.length > 0) {
      finalCalls = parsedFallback.toolCalls;
      finalText = parsedFallback.remainingText;
    }
  }

  const promptTokens =
    typeof data.usage?.prompt_tokens === 'number'
      ? data.usage.prompt_tokens
      : params.messages.reduce((s, m) => s + estimateTextTokens(messageContentText(m.content)), 0);
  const outputTokens =
    typeof data.usage?.completion_tokens === 'number'
      ? data.usage.completion_tokens
      : estimateTextTokens(rawContent);

  return {
    text: finalText,
    thinkingTrace: combinedThink,
    toolCalls: finalCalls,
    promptTokens,
    outputTokens,
    resolvedModel: activeModel,
  };
}

export function executeLocalProjectTool(
  toolCall: ParsedToolCall,
  fileMap: Map<string, VirtualProjectFile>,
  mode: CodeAgentMode,
): { result: string; mutated: boolean; label: string; inputSummary: string; status: 'completed' | 'error' } {
  const args = toolCall.args;
  const snapshotFiles = () => Array.from(fileMap.values()).sort((a, b) => a.path.localeCompare(b.path));

  try {
    switch (toolCall.name) {
      case 'code_list_files': {
        const list = snapshotFiles().map((f) => `${f.path} (${f.content.split('\n').length} lines)`);
        return {
          result: list.length ? list.join('\n') : '(no files)',
          mutated: false,
          label: 'List project files',
          inputSummary: 'all files',
          status: 'completed',
        };
      }
      case 'code_read_file': {
        const p = normalizeVirtualPath(String(args.path ?? ''));
        const file = fileMap.get(p);
        if (!file) {
          return {
            result: `Error: File "${p}" does not exist.`,
            mutated: false,
            label: `Read ${p}`,
            inputSummary: p,
            status: 'error',
          };
        }
        const lines = file.content.split('\n');
        const start = Math.max(1, Number(args.startLine) || 1);
        const end = Math.min(lines.length, Number(args.endLine) || lines.length);
        const numbered = lines
          .slice(start - 1, end)
          .map((l, idx) => `${start + idx}: ${l}`)
          .join('\n');
        return {
          result: `File: ${p} (lines ${start}-${end} of ${lines.length})\n${numbered}`,
          mutated: false,
          label: `Read ${p}`,
          inputSummary: `${p} (L${start}-${end})`,
          status: 'completed',
        };
      }
      case 'code_grep': {
        const pattern = String(args.pattern ?? '').trim();
        const matches = grepProjectFiles(snapshotFiles(), pattern, {
          caseSensitive: Boolean(args.caseSensitive),
        });
        const text =
          matches.length > 0
            ? matches
                .slice(0, 30)
                .map((m) => `${m.path}:${m.line}: ${m.text}`)
                .join('\n')
            : `No matches for "${pattern}".`;
        return {
          result: text,
          mutated: false,
          label: `Search "${pattern}"`,
          inputSummary: pattern,
          status: 'completed',
        };
      }
      case 'code_audit_defects': {
        const audit = auditProjectDefects(snapshotFiles());
        const summary =
          audit.defects.length > 0
            ? `${audit.summary}\n` +
              audit.defects
                .slice(0, 12)
                .map((d) => `[${d.severity}] ${d.path}:${d.line} ${d.title} — ${d.suggestion}`)
                .join('\n')
            : 'Zero static defects found.';
        return {
          result: summary,
          mutated: false,
          label: 'Audit codebase defects',
          inputSummary: `${fileMap.size} files`,
          status: 'completed',
        };
      }
      case 'code_find_features': {
        const map = buildCompactRepoMap(snapshotFiles());
        return {
          result: map,
          mutated: false,
          label: 'Discover features & symbols',
          inputSummary: `${fileMap.size} files`,
          status: 'completed',
        };
      }
      case 'code_edit_patch': {
        if (mode === 'plan') {
          return {
            result: 'Blocked: Plan mode is read-only. Describe edits in your blueprint instead.',
            mutated: false,
            label: 'Patch blocked (Plan mode)',
            inputSummary: String(args.path ?? ''),
            status: 'error',
          };
        }
        const p = normalizeVirtualPath(String(args.path ?? ''));
        const existing = fileMap.get(p);
        if (!existing) {
          return {
            result: `Error: File "${p}" not found. Use code_write_file to create it.`,
            mutated: false,
            label: `Patch ${p}`,
            inputSummary: p,
            status: 'error',
          };
        }
        const patched = applySurgicalPatch(
          existing.content,
          String(args.targetContent ?? ''),
          String(args.replacementContent ?? ''),
          Boolean(args.allowMultiple),
        );
        fileMap.set(p, { ...existing, content: patched.updatedContent });
        return {
          result: `Patched ${p} (${patched.matchCount} replacement(s)).`,
          mutated: true,
          label: `Patch ${p}`,
          inputSummary: p,
          status: 'completed',
        };
      }
      case 'code_write_file': {
        if (mode === 'plan') {
          return {
            result: 'Blocked: Plan mode is read-only.',
            mutated: false,
            label: 'Write blocked (Plan mode)',
            inputSummary: String(args.path ?? ''),
            status: 'error',
          };
        }
        const p = normalizeVirtualPath(String(args.path ?? ''));
        const content = String(args.content ?? '');
        if (!fileMap.has(p) && fileMap.size >= MAX_VIRTUAL_FILES) {
          throw new Error(`Project file limit (${MAX_VIRTUAL_FILES}) reached.`);
        }
        if (content.length > MAX_VIRTUAL_FILE_BYTES) {
          throw new Error(`File exceeds ${MAX_VIRTUAL_FILE_BYTES} bytes.`);
        }
        fileMap.set(p, { path: p, content, language: inferLanguageFromPath(p) });
        return {
          result: `Wrote ${p} (${content.split('\n').length} lines).`,
          mutated: true,
          label: `Write ${p}`,
          inputSummary: p,
          status: 'completed',
        };
      }
      case 'code_delete_file': {
        if (mode === 'plan') {
          return {
            result: 'Blocked: Plan mode is read-only.',
            mutated: false,
            label: 'Delete blocked (Plan mode)',
            inputSummary: String(args.path ?? ''),
            status: 'error',
          };
        }
        const p = normalizeVirtualPath(String(args.path ?? ''));
        const existed = fileMap.delete(p);
        return {
          result: existed ? `Deleted ${p}.` : `File ${p} did not exist.`,
          mutated: existed,
          label: `Delete ${p}`,
          inputSummary: p,
          status: existed ? 'completed' : 'error',
        };
      }
      default:
        return {
          result: `Unknown tool "${toolCall.name}".`,
          mutated: false,
          label: toolCall.name,
          inputSummary: '',
          status: 'error',
        };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      result: `Tool error: ${msg}`,
      mutated: false,
      label: toolCall.name,
      inputSummary: String(args.path ?? args.pattern ?? ''),
      status: 'error',
    };
  }
}

/**
 * Full multi-turn ReAct Coding Agent running directly against ANY local LLM
 * (Ollama, LM Studio, vLLM, llama.cpp, Jan, LocalAI, Custom) with real file editing,
 * diff computation, defect auditing, and optional sandbox test verification!
 */
export async function runLocalCodeAgent(params: {
  config: LlmRuntimeConfig;
  authToken?: string;
  projectName: string;
  prompt: string;
  files: VirtualProjectFile[];
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  attachments?: ChatAttachment[];
  mode: CodeAgentMode;
  autoRunTests?: boolean;
  onEvent?: (evt: AgentLiveEvent) => void;
  signal?: AbortSignal;
}): Promise<CodeAgentResponse> {
  const startedAt = performance.now();
  const emit = params.onEvent;
  const baselineFiles = params.files.map((f) => ({ ...f }));
  const fileMap = new Map<string, VirtualProjectFile>();
  for (const f of params.files) {
    fileMap.set(f.path, { ...f });
  }

  const repoMap = buildCompactRepoMap(params.files);
  const systemPrompt = [
    `You are Kova Code Agent operating locally via ${params.config.provider} (${params.config.model}) on project "${params.projectName}".`,
    `Mode: ${params.mode.toUpperCase()} (${params.mode === 'plan' ? 'read-only architecture blueprint; do not edit files' : 'autonomous build & surgical editing'}).`,
    '',
    'Repository Map:',
    repoMap,
    '',
    'Available Tools:',
    '- code_list_files()',
    '- code_read_file({ path, startLine?, endLine? })',
    '- code_grep({ pattern, caseSensitive? })',
    '- code_edit_patch({ path, targetContent, replacementContent })',
    '- code_write_file({ path, content })',
    '- code_delete_file({ path })',
    '- code_audit_defects()',
    '- code_find_features()',
    '',
    'Tool Calling Protocol:',
    'Use native tool calls when available. If you do not have native tool calling enabled, emit a fenced block like:',
    '```kova_tool',
    '{"tool":"code_read_file","args":{"path":"src/index.ts"}}',
    '```',
    'Always inspect files before editing, keep patches surgical, and explain clearly what you changed.',
  ].join('\n');

  const localAttachments = buildLocalMultimodalPayload({
    prompt: params.prompt,
    attachments: params.attachments,
  });

  const userMessage: OpenAiChatMessage = {
    role: 'user',
    content:
      localAttachments.openaiImageUrls.length > 0 && params.config.provider !== 'ollama'
        ? [
            { type: 'text', text: localAttachments.textPrompt },
            ...localAttachments.openaiImageUrls.map((url) => ({
              type: 'image_url' as const,
              image_url: { url },
            })),
          ]
        : localAttachments.textPrompt,
    ollamaImages:
      localAttachments.ollamaImages.length > 0 ? localAttachments.ollamaImages : undefined,
  };

  const messages: OpenAiChatMessage[] = [
    { role: 'system', content: systemPrompt },
    ...params.history.slice(-10).map((m) => ({
      role: m.role,
      content: m.content,
    })),
    userMessage,
  ];

  const toolTraces: ToolTraceStep[] = [];
  const thoughts: string[] = [];
  let totalPromptTokens = 0;
  let totalOutputTokens = 0;
  let finalReply = '';
  let anyMutated = false;

  const MAX_TURNS = 6;
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    if (params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    emit?.({
      type: 'phase',
      phase:
        turn === 0
          ? `Thinking locally on ${params.config.model}…`
          : `Local iteration ${turn + 1}: Planning next code step…`,
      model: `${params.config.provider}/${params.config.model}`,
    });

    const turnResult = await callLocalChatCompletion({
      config: params.config,
      messages,
      enableTools: true,
      authToken: params.authToken,
      signal: params.signal,
    });

    totalPromptTokens += turnResult.promptTokens;
    totalOutputTokens += turnResult.outputTokens;
    if (turnResult.thinkingTrace) {
      thoughts.push(turnResult.thinkingTrace);
      emit?.({ type: 'thought', text: turnResult.thinkingTrace });
    }

    if (turnResult.toolCalls.length === 0) {
      finalReply = turnResult.text || 'Completed local model run.';
      emit?.({
        type: 'phase',
        phase: 'Finalizing local build summary…',
        model: `${params.config.provider}/${params.config.model}`,
      });
      break;
    }

    // Record assistant turn
    messages.push({
      role: 'assistant',
      content:
        turnResult.text ||
        turnResult.toolCalls.map((tc) => `Calling ${tc.name}(${JSON.stringify(tc.args)})`).join('\n'),
    });

    const toolFeedbackLines: string[] = [];
    for (const tc of turnResult.toolCalls.slice(0, 4)) {
      const t0 = performance.now();
      const stepId = generateEntityId('step');
      const liveDesc = describeToolStartAction(tc.name, tc.args ?? {});
      const targetPath = typeof tc.args?.path === 'string' ? tc.args.path : undefined;
      const existedBefore = targetPath ? fileMap.has(targetPath) : false;

      emit?.({
        type: 'tool_start',
        id: stepId,
        toolName: tc.name,
        label: liveDesc.label,
        detail: liveDesc.detail,
        targetPath: liveDesc.targetPath,
      });

      const exec = executeLocalProjectTool(tc, fileMap, params.mode);
      const stepDuration = Math.max(1, Math.round(performance.now() - t0));
      if (exec.mutated) {
        anyMutated = true;
        if (targetPath) {
          const action =
            tc.name === 'code_delete_file'
              ? 'deleted'
              : tc.name === 'code_write_file' && !existedBefore
                ? 'created'
                : 'edited';
          emit?.({ type: 'file_change', path: targetPath, action });
        }
      }
      toolTraces.push({
        id: generateEntityId('trace'),
        toolName: tc.name,
        label: exec.label,
        inputSummary: exec.inputSummary,
        outputSummary: exec.result.slice(0, 260),
        status: exec.status,
        durationMs: stepDuration,
      });
      emit?.({
        type: 'tool_done',
        id: stepId,
        toolName: tc.name,
        label: exec.label,
        detail: exec.result.slice(0, 180),
        status: exec.status,
        durationMs: stepDuration,
      });
      toolFeedbackLines.push(`[Tool ${tc.name} Result]\n${exec.result}`);
    }

    messages.push({
      role: 'user',
      content: `${toolFeedbackLines.join('\n\n')}\n\nContinue with the task. If all edits are complete, summarize your solution clearly without calling more tools.`,
    });

    if (turn === MAX_TURNS - 1) {
      finalReply = turnResult.text || 'Completed local coding tool steps.';
    }
  }

  const updatedFiles = Array.from(fileMap.values()).sort((a, b) => a.path.localeCompare(b.path));
  const diffs = computeProjectDiffs(baselineFiles, updatedFiles);
  const auditResult = auditProjectDefects(updatedFiles);

  let verifyResult: CodeVerifyResult | undefined;
  if (params.autoRunTests && anyMutated && params.mode === 'build') {
    const verifyStepId = generateEntityId('step');
    emit?.({
      type: 'tool_start',
      id: verifyStepId,
      toolName: 'code_run_verify',
      label: 'Running TypeScript & unit tests in sandbox…',
      detail: 'esbuild syntax + node:test',
    });
    try {
      const vRes = await fetch('/api/code/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: updatedFiles, runTests: true }),
        signal: params.signal,
      });
      if (vRes.ok) {
        verifyResult = (await vRes.json()) as CodeVerifyResult;
        emit?.({
          type: 'tool_done',
          id: verifyStepId,
          toolName: 'code_run_verify',
          label: verifyResult.ok
            ? `Verified: ${verifyResult.summary}`
            : `Verification failed: ${verifyResult.summary}`,
          status: verifyResult.ok ? 'completed' : 'error',
          durationMs: verifyResult.durationMs,
        });
      }
    } catch {
      emit?.({
        type: 'tool_done',
        id: verifyStepId,
        toolName: 'code_run_verify',
        label: 'Sandbox verify skipped (offline)',
        status: 'completed',
        durationMs: 1,
      });
    }
  }

  const tokenUsage: TokenUsageSummary = {
    promptTokens: totalPromptTokens,
    outputTokens: totalOutputTokens,
    thoughtTokens: 0,
    totalTokens: totalPromptTokens + totalOutputTokens,
    costInr: 0,
  };

  return {
    reply: finalReply,
    mode: params.mode,
    modelUsed: `local:${params.config.provider}/${params.config.model}`,
    durationMs: Math.round(performance.now() - startedAt),
    updatedFiles,
    diffs,
    verifyResult,
    auditResult,
    toolTraces,
    citations: [],
    searchQueries: [],
    fetchedUrls: [],
    tokenUsage,
    thinkingTrace: thoughts.length > 0 ? thoughts.join('\n\n') : undefined,
  };
}

/**
 * Runs /compact directly on the user's configured Local LLM, with deterministic fallback.
 */
export async function runLocalCompaction(params: {
  config: LlmRuntimeConfig;
  authToken?: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  files?: VirtualProjectFile[];
  focus?: string;
}): Promise<CompactionResponse> {
  const startedAt = performance.now();
  const tokensBefore = params.messages.reduce(
    (sum, m) => sum + estimateTextTokens(m.content) + 12,
    0,
  );

  const transcript = params.messages
    .map((m) => `[${m.role.toUpperCase()}]: ${m.content.slice(0, 2200)}`)
    .join('\n\n')
    .slice(0, 24000);

  const repoNote =
    params.files && params.files.length > 0
      ? `\nActive Project Files:\n${buildCompactRepoMap(params.files, 1400)}`
      : '';

  const compactSystem = [
    'You are performing Claude Code-style lossless /compact context compression.',
    'Produce a dense, structured Markdown Working Memory Checkpoint containing:',
    '1. Core Objective & Constraints',
    '2. Technical Decisions & Architecture',
    '3. Modified / Key Files & Verified Test State',
    '4. Open Next Steps / Unresolved Issues',
    'Discard conversational filler. Be concise and exact.',
  ].join('\n');

  const compactUser = [
    params.focus?.trim() ? `Priority Focus: ${params.focus.trim()}` : '',
    repoNote,
    'Conversation Transcript to Compact:',
    transcript,
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const res = await callLocalChatCompletion({
      config: params.config,
      messages: [
        { role: 'system', content: compactSystem },
        { role: 'user', content: compactUser },
      ],
      enableTools: false,
      authToken: params.authToken,
    });

    const summary =
      res.text.trim() ||
      buildDeterministicCompactionSummary({
        messages: params.messages,
        files: params.files,
        focus: params.focus,
      });
    const tokensAfter = estimateTextTokens(summary) + 12;
    return {
      summary,
      tokensBefore,
      tokensAfter,
      savedTokens: Math.max(0, tokensBefore - tokensAfter),
      modelUsed: `local:${params.config.provider}/${params.config.model}`,
      durationMs: Math.round(performance.now() - startedAt),
      tokenUsage: {
        promptTokens: res.promptTokens,
        outputTokens: res.outputTokens,
        thoughtTokens: 0,
        totalTokens: res.promptTokens + res.outputTokens,
        costInr: 0,
      },
    };
  } catch {
    const fallbackSummary = buildDeterministicCompactionSummary({
      messages: params.messages,
      files: params.files,
      focus: params.focus,
    });
    const tokensAfter = estimateTextTokens(fallbackSummary) + 12;
    return {
      summary: fallbackSummary,
      tokensBefore,
      tokensAfter,
      savedTokens: Math.max(0, tokensBefore - tokensAfter),
      modelUsed: 'deterministic-compactor',
      durationMs: Math.round(performance.now() - startedAt),
    };
  }
}

const warmedModelsCache = new Map<string, number>();

/**
 * Sends a lightweight background warm-up request to Ollama (`messages: []`, `keep_alive: "30m"`)
 * so model weights are pre-loaded in RAM/VRAM before the user submits their first prompt.
 */
export async function warmUpOllamaModel(params: {
  baseUrl: string;
  model: string;
  authToken?: string;
}): Promise<void> {
  const model = params.model.trim();
  if (!model) return;
  const validated = validateLocalLlmBaseUrl(params.baseUrl);
  if (!validated.ok) return;

  const cacheKey = `${validated.url}|${model}`;
  const lastWarmed = warmedModelsCache.get(cacheKey) ?? 0;
  if (Date.now() - lastWarmed < 10 * 60 * 1000) return;
  warmedModelsCache.set(cacheKey, Date.now());

  const endpoints = buildProviderEndpoints('ollama', validated.url);
  if (!endpoints.ollamaChatUrl) return;

  try {
    const headers: Record<string, string> = params.authToken?.trim()
      ? {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.authToken.trim()}`,
        }
      : { 'Content-Type': 'text/plain;charset=UTF-8' };

    await fetch(
      endpoints.ollamaChatUrl,
      withLoopbackTargetSpace(endpoints.ollamaChatUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages: [],
          stream: false,
          keep_alive: '30m',
        }),
      }),
    );
  } catch {
    // Non-fatal background warm-up; remove cache key so it can retry later
    warmedModelsCache.delete(cacheKey);
  }
}

export interface LocalStreamUpdate {
  text: string;
  thinkingTrace?: string;
  tokensPerSec?: number;
  outputTokens: number;
  model: string;
}

/**
 * Runs a general Workspace mission directly on the user's configured Local LLM
 * with real-time token streaming, Ollama keep_alive ("30m"), compact prompt budgeting,
 * and AbortSignal cancellation support.
 */
export async function runLocalWorkspaceChat(params: {
  config: LlmRuntimeConfig;
  authToken?: string;
  soulMarkdown: string;
  prompt: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  attachments?: ChatAttachment[];
  contextBrief?: string;
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH' | 'MAX' | string;
  signal?: AbortSignal;
  onDelta?: (update: LocalStreamUpdate) => void;
}): Promise<{
  reply: string;
  thinkingTrace?: string;
  modelUsed: string;
  durationMs: number;
  tokenUsage: TokenUsageSummary;
  stoppedByUser?: boolean;
}> {
  const startedAt = performance.now();
  const validated = validateLocalLlmBaseUrl(params.config.baseUrl);
  if (!validated.ok) {
    throw new Error(validated.error);
  }

  const localAttachments = buildLocalMultimodalPayload({
    prompt: params.prompt,
    attachments: params.attachments,
  });

  const compact = buildCompactLocalChatMessages({
    soulMarkdown: params.soulMarkdown,
    prompt: localAttachments.textPrompt,
    history: params.history,
    contextBrief: params.contextBrief,
    thinkingLevel: params.thinkingLevel,
  });

  const ollamaMessages = compact.messages.map((m, idx) => {
    const isLastUser = idx === compact.messages.length - 1 && m.role === 'user';
    return isLastUser && localAttachments.ollamaImages.length > 0
      ? { role: m.role, content: m.content, images: localAttachments.ollamaImages }
      : { role: m.role, content: m.content };
  });

  const openaiMessages: OpenAiChatMessage[] = compact.messages.map((m, idx) => {
    const isLastUser = idx === compact.messages.length - 1 && m.role === 'user';
    if (isLastUser && localAttachments.openaiImageUrls.length > 0) {
      return {
        role: 'user',
        content: [
          { type: 'text', text: m.content },
          ...localAttachments.openaiImageUrls.map((url) => ({
            type: 'image_url' as const,
            image_url: { url },
          })),
        ],
        ollamaImages:
          localAttachments.ollamaImages.length > 0 ? localAttachments.ollamaImages : undefined,
      };
    }
    return { role: m.role, content: m.content };
  });

  const isOllama = params.config.provider === 'ollama';
  let activeModel = params.config.model.trim();
  let activeBaseUrl = validated.url;
  const altUrl = getAlternateLoopbackUrl(validated.url);

  const attemptStreamFetch = async (
    baseUrl: string,
    modelId: string,
  ): Promise<{ res: Response; format: 'ollama_ndjson' | 'openai_sse' }> => {
    const endpoints = buildProviderEndpoints(params.config.provider, baseUrl);
    if (isOllama && endpoints.ollamaChatUrl) {
      const headers: Record<string, string> = params.authToken?.trim()
        ? {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${params.authToken.trim()}`,
          }
        : { 'Content-Type': 'text/plain;charset=UTF-8' };

      const res = await fetch(
        endpoints.ollamaChatUrl,
        withLoopbackTargetSpace(endpoints.ollamaChatUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: modelId,
            messages: ollamaMessages,
            stream: true,
            keep_alive: compact.keepAlive,
            options: {
              temperature: params.config.temperature,
              num_ctx: compact.numCtx,
              num_predict: compact.numPredict,
            },
          }),
          signal: params.signal,
        }),
      );
      return { res, format: 'ollama_ndjson' };
    }

    const res = await fetch(
      endpoints.openaiChatUrl,
      withLoopbackTargetSpace(endpoints.openaiChatUrl, {
        method: 'POST',
        headers: buildAuthHeaders(params.authToken),
        body: JSON.stringify({
          model: modelId,
          messages: toOpenAiWireMessages(openaiMessages),
          temperature: params.config.temperature,
          max_tokens: compact.numPredict,
          stream: true,
        }),
        signal: params.signal,
      }),
    );
    return { res, format: 'openai_sse' };
  };

  let streamRes: Response | null = null;
  let streamFormat: 'ollama_ndjson' | 'openai_sse' = isOllama ? 'ollama_ndjson' : 'openai_sse';

  try {
    try {
      const primary = await attemptStreamFetch(activeBaseUrl, activeModel);
      streamRes = primary.res;
      streamFormat = primary.format;
    } catch (firstErr) {
      if (params.signal?.aborted) throw firstErr;
      if (altUrl) {
        try {
          const fallback = await attemptStreamFetch(altUrl, activeModel);
          streamRes = fallback.res;
          streamFormat = fallback.format;
          activeBaseUrl = altUrl;
          if (activeBaseUrl !== params.config.baseUrl) {
            saveLlmRuntimeConfig({
              ...params.config,
              baseUrl: activeBaseUrl,
              lastConnectedAt: new Date().toISOString(),
            });
          }
        } catch {
          // Fall through to non-stream / proxy fallback or error diagnosis
        }
      }
      if (!streamRes) {
        // When running locally on localhost, try non-stream loopback proxy fallback cleanly
        if (canUseLoopbackProxy(validated.url)) {
          const fallbackTurn = await callLocalChatCompletion({
            config: params.config,
            messages: openaiMessages,
            enableTools: false,
            authToken: params.authToken,
          });
          const reply = fallbackTurn.thinkingTrace
            ? `<details><summary>Local Model Reasoning</summary>\n\n${fallbackTurn.thinkingTrace}\n\n</details>\n\n${fallbackTurn.text}`
            : fallbackTurn.text;
          return {
            reply: reply || 'Local model returned an empty response.',
            modelUsed: `local:${params.config.provider}/${fallbackTurn.resolvedModel ?? activeModel}`,
            durationMs: Math.round(performance.now() - startedAt),
            tokenUsage: {
              promptTokens: fallbackTurn.promptTokens,
              outputTokens: fallbackTurn.outputTokens,
              thoughtTokens: 0,
              totalTokens: fallbackTurn.promptTokens + fallbackTurn.outputTokens,
              costInr: 0,
            },
          };
        }
        throw firstErr;
      }
    }

    // Auto-switch on Ollama 404 (missing model) before reading stream
    if (!streamRes.ok && isOllama && streamRes.status === 404) {
      const discovery = await discoverLocalModels({
        provider: 'ollama',
        baseUrl: activeBaseUrl,
        authToken: params.authToken,
        timeoutMs: 3000,
      });
      if (discovery.ok && discovery.models.length > 0) {
        const picked = selectBestInstalledModel(activeModel, discovery.models);
        if (picked && picked !== activeModel) {
          activeModel = picked;
          saveLlmRuntimeConfig({
            ...params.config,
            baseUrl: activeBaseUrl,
            model: picked,
            discoveredModels: discovery.models,
            lastConnectedAt: new Date().toISOString(),
          });
          const switched = await attemptStreamFetch(activeBaseUrl, activeModel);
          streamRes = switched.res;
          streamFormat = switched.format;
        }
      } else if (discovery.ok && discovery.models.length === 0) {
        throw new LocalLlmConnectionError({
          message: formatLocalLlmConnectionHint('ollama', activeBaseUrl, '404 model not found', {
            diagnosisKind: 'model_not_found',
            installedModels: [],
          }),
          provider: 'ollama',
          baseUrl: activeBaseUrl,
          diagnosisKind: 'model_not_found',
          installedModels: [],
        });
      }
    }
  } catch (err) {
    if (err instanceof LocalLlmConnectionError) throw err;
    if (params.signal?.aborted) {
      return {
        reply: '',
        modelUsed: `local:${params.config.provider}/${activeModel}`,
        durationMs: Math.round(performance.now() - startedAt),
        tokenUsage: { promptTokens: 0, outputTokens: 0, thoughtTokens: 0, totalTokens: 0, costInr: 0 },
        stoppedByUser: true,
      };
    }
    const msg = err instanceof Error ? err.message : String(err);
    const env = detectBrowserEnvironment();
    const { diagnosisKind, serverReachableWithoutCors } = await diagnoseNetworkFailure(
      validated.url,
      altUrl,
    );
    throw new LocalLlmConnectionError({
      message: formatLocalLlmConnectionHint(params.config.provider, validated.url, msg, {
        diagnosisKind,
        env,
      }),
      provider: params.config.provider,
      baseUrl: validated.url,
      diagnosisKind,
      serverReachableWithoutCors,
    });
  }

  if (!streamRes.ok) {
    const errText = await streamRes.text().catch(() => streamRes.statusText);
    const diagnosisKind: LocalConnectionDiagnosisKind =
      streamRes.status === 404
        ? 'model_not_found'
        : streamRes.status === 403
          ? 'cors_blocked'
          : 'unknown';
    throw new LocalLlmConnectionError({
      message: formatLocalLlmConnectionHint(
        params.config.provider,
        activeBaseUrl,
        `HTTP ${streamRes.status}: ${errText.slice(0, 220)}`,
        { diagnosisKind },
      ),
      provider: params.config.provider,
      baseUrl: activeBaseUrl,
      diagnosisKind,
      serverReachableWithoutCors: streamRes.status === 403,
    });
  }

  // Fallback if runtime doesn't expose ReadableStream body
  if (!streamRes.body) {
    const json = (await streamRes.json()) as Record<string, unknown>;
    const parsed =
      streamFormat === 'ollama_ndjson'
        ? parseOllamaNativeChatResponse(json)
        : {
            content:
              ((json.choices as Array<{ message?: { content?: string } }> | undefined)?.[0]?.message
                ?.content as string | undefined) ?? '',
            thinking: undefined,
            promptTokens: estimateTextTokens(params.prompt),
            outputTokens: 0,
          };
    const thinkSplit = extractThinkBlocks(parsed.content);
    const thinking = parsed.thinking || thinkSplit.thinkingTrace;
    const fallbackPromptTok = parsed.promptTokens ?? estimateTextTokens(params.prompt);
    const fallbackOutputTok = parsed.outputTokens || estimateTextTokens(thinkSplit.cleanText);
    return {
      reply: thinkSplit.cleanText || 'Local model returned an empty response.',
      thinkingTrace: thinking || undefined,
      modelUsed: `local:${params.config.provider}/${activeModel}`,
      durationMs: Math.round(performance.now() - startedAt),
      tokenUsage: {
        promptTokens: fallbackPromptTok,
        outputTokens: fallbackOutputTok,
        thoughtTokens: 0,
        totalTokens: fallbackPromptTok + fallbackOutputTok,
        costInr: 0,
      },
    };
  }

  const reader = streamRes.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let rawContent = '';
  let rawThinking = '';
  let promptTokens = 0;
  let outputTokens = 0;
  let evalDurationNs = 0;
  let firstTokenAt: number | null = null;
  let streamedChunks = 0;
  let stoppedByUser = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      let changed = false;
      for (const line of lines) {
        const chunk =
          streamFormat === 'ollama_ndjson'
            ? parseOllamaStreamLine(line)
            : parseOpenAiSseLine(line);
        if (!chunk) continue;
        if (chunk.contentDelta) {
          if (firstTokenAt === null) firstTokenAt = performance.now();
          rawContent += chunk.contentDelta;
          streamedChunks += 1;
          changed = true;
        }
        if (chunk.thinkingDelta) {
          if (firstTokenAt === null) firstTokenAt = performance.now();
          rawThinking += chunk.thinkingDelta;
          streamedChunks += 1;
          changed = true;
        }
        if (typeof chunk.promptTokens === 'number') promptTokens = chunk.promptTokens;
        if (typeof chunk.outputTokens === 'number') outputTokens = chunk.outputTokens;
        if (typeof chunk.evalDurationNs === 'number') evalDurationNs = chunk.evalDurationNs;
      }

      if (changed && params.onDelta) {
        const genElapsedSec =
          firstTokenAt !== null ? Math.max(0.15, (performance.now() - firstTokenAt) / 1000) : 0.5;
        const estTokens = outputTokens || Math.max(streamedChunks, estimateTextTokens(rawContent + rawThinking));
        const tokensPerSec =
          evalDurationNs > 0
            ? Number(((outputTokens / evalDurationNs) * 1e9).toFixed(1))
            : Number((estTokens / genElapsedSec).toFixed(1));
        const thinkSplit = extractThinkBlocks(rawContent);
        params.onDelta({
          text: thinkSplit.cleanText || rawContent,
          thinkingTrace: rawThinking || thinkSplit.thinkingTrace,
          tokensPerSec,
          outputTokens: estTokens,
          model: activeModel,
        });
      }
    }

    if (buffer.trim()) {
      const chunk =
        streamFormat === 'ollama_ndjson'
          ? parseOllamaStreamLine(buffer)
          : parseOpenAiSseLine(buffer);
      if (chunk) {
        if (chunk.contentDelta) rawContent += chunk.contentDelta;
        if (chunk.thinkingDelta) rawThinking += chunk.thinkingDelta;
        if (typeof chunk.promptTokens === 'number') promptTokens = chunk.promptTokens;
        if (typeof chunk.outputTokens === 'number') outputTokens = chunk.outputTokens;
      }
    }
  } catch (readErr) {
    if (params.signal?.aborted) {
      stoppedByUser = true;
    } else {
      throw readErr;
    }
  } finally {
    reader.releaseLock();
  }

  const thinkSplit = extractThinkBlocks(rawContent);
  const combinedThinking = [rawThinking.trim(), thinkSplit.thinkingTrace]
    .filter(Boolean)
    .join('\n\n') || undefined;
  const baseReply = thinkSplit.cleanText.trim();

  const finalPromptTokens = promptTokens || estimateTextTokens(compact.messages.map((m) => m.content).join('\n'));
  const finalOutputTokens = outputTokens || estimateTextTokens(rawContent + rawThinking);

  return {
    reply: stoppedByUser
      ? baseReply
        ? `${baseReply}\n\n*(Generation stopped)*`
        : ''
      : baseReply || 'Local model returned an empty response.',
    thinkingTrace: combinedThinking,
    modelUsed: `local:${params.config.provider}/${activeModel}`,
    durationMs: Math.round(performance.now() - startedAt),
    tokenUsage: {
      promptTokens: finalPromptTokens,
      outputTokens: finalOutputTokens,
      thoughtTokens: 0,
      totalTokens: finalPromptTokens + finalOutputTokens,
      costInr: 0,
    },
    stoppedByUser,
  };
}

export interface OllamaPullProgress {
  status: string;
  percent?: number;
  completedBytes?: number;
  totalBytes?: number;
}

/**
 * Downloads (pulls) a model directly inside the user's running local Ollama runtime via POST /api/pull.
 * Streams NDJSON progress directly from localhost with zero server involvement.
 */
export async function pullOllamaModel(params: {
  baseUrl: string;
  model: string;
  authToken?: string;
  onProgress?: (progress: OllamaPullProgress) => void;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; message: string }> {
  const checked = validateLocalLlmBaseUrl(params.baseUrl);
  if (!checked.ok) {
    return { ok: false, message: checked.error };
  }
  const modelName = params.model.trim();
  if (!modelName) {
    return { ok: false, message: 'Enter a valid Ollama model name first (e.g. qwen2.5-coder:7b).' };
  }

  const endpoints = buildProviderEndpoints('ollama', checked.url);
  if (!endpoints.ollamaPullUrl) {
    return { ok: false, message: 'Direct model pull is only supported for Ollama endpoints.' };
  }

  try {
    const headers: Record<string, string> = params.authToken?.trim()
      ? {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.authToken.trim()}`,
        }
      : { 'Content-Type': 'text/plain;charset=UTF-8' };

    const res = await fetch(
      endpoints.ollamaPullUrl,
      withLoopbackTargetSpace(endpoints.ollamaPullUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: modelName, stream: true }),
        signal: params.signal,
      }),
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      return {
        ok: false,
        message: formatLocalLlmConnectionHint('ollama', checked.url, errText || `HTTP ${res.status}`),
      };
    }

    if (!res.body) {
      return { ok: true, message: `Pulled ${modelName} into Ollama.` };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let lastStatus = 'Pulling model…';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        try {
          const evt = JSON.parse(line) as {
            status?: string;
            error?: string;
            completed?: number;
            total?: number;
          };
          if (evt.error) {
            return { ok: false, message: `Ollama pull error: ${evt.error}` };
          }
          if (evt.status) {
            lastStatus = evt.status;
          }
          const percent =
            typeof evt.completed === 'number' &&
            typeof evt.total === 'number' &&
            evt.total > 0
              ? Math.min(100, Math.round((evt.completed / evt.total) * 100))
              : undefined;
          params.onProgress?.({
            status: lastStatus,
            percent,
            completedBytes: evt.completed,
            totalBytes: evt.total,
          });
        } catch {
          // Ignore partial NDJSON line
        }
      }
    }

    return { ok: true, message: `Downloaded ${modelName} into Ollama (${lastStatus}).` };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, message: 'Model download cancelled.' };
    }
    return {
      ok: false,
      message: formatLocalLlmConnectionHint(
        'ollama',
        checked.url,
        err instanceof Error ? err.message : String(err),
      ),
    };
  }
}

export interface OllamaRunningModel {
  name: string;
  sizeBytes: number;
  sizeVramBytes: number;
  expiresAt?: string;
  parameterSize?: string;
  quantization?: string;
}

/**
 * Inspects currently loaded models in the user's local Ollama runtime via GET /api/ps
 * so users can verify whether a model is running on GPU VRAM vs CPU RAM.
 */
export async function getOllamaRunningModels(params: {
  baseUrl: string;
  authToken?: string;
  timeoutMs?: number;
}): Promise<{ ok: true; baseUrl: string; models: OllamaRunningModel[] } | { ok: false; error: string }> {
  const checked = validateLocalLlmBaseUrl(params.baseUrl);
  if (!checked.ok) {
    return { ok: false, error: checked.error };
  }

  const altUrl = getAlternateLoopbackUrl(checked.url);
  const candidates = altUrl ? [checked.url, altUrl] : [checked.url];
  const timeoutMs = params.timeoutMs ?? 3000;
  let lastError = 'Could not reach Ollama /api/ps';

  for (const base of candidates) {
    const targetUrl = `${base.replace(/\/+$/, '')}/api/ps`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {};
      if (params.authToken?.trim()) {
        headers.Authorization = `Bearer ${params.authToken.trim()}`;
      }
      const res = await fetch(
        targetUrl,
        withLoopbackTargetSpace(targetUrl, {
          method: 'GET',
          headers,
          signal: controller.signal,
        }),
      );
      clearTimeout(timer);
      if (!res.ok) {
        lastError = `HTTP ${res.status} ${res.statusText}`;
        continue;
      }
      const data = (await res.json()) as {
        models?: Array<{
          name?: string;
          model?: string;
          size?: number;
          size_vram?: number;
          expires_at?: string;
          details?: { parameter_size?: string; quantization_level?: string };
        }>;
      };
      const models: OllamaRunningModel[] = (data.models ?? []).map((m) => ({
        name: m.name || m.model || 'unknown',
        sizeBytes: typeof m.size === 'number' ? m.size : 0,
        sizeVramBytes: typeof m.size_vram === 'number' ? m.size_vram : 0,
        expiresAt: m.expires_at,
        parameterSize: m.details?.parameter_size,
        quantization: m.details?.quantization_level,
      }));
      return { ok: true, baseUrl: base, models };
    } catch (err) {
      clearTimeout(timer);
      if (canUseLoopbackProxy(base)) {
        try {
          const proxyRes = await fetchViaLocalProxy({
            targetUrl,
            method: 'GET',
            authToken: params.authToken,
          });
          if (proxyRes.ok) {
            const data = (await proxyRes.json()) as {
              models?: Array<{
                name?: string;
                model?: string;
                size?: number;
                size_vram?: number;
                expires_at?: string;
                details?: { parameter_size?: string; quantization_level?: string };
              }>;
            };
            const models: OllamaRunningModel[] = (data.models ?? []).map((m) => ({
              name: m.name || m.model || 'unknown',
              sizeBytes: typeof m.size === 'number' ? m.size : 0,
              sizeVramBytes: typeof m.size_vram === 'number' ? m.size_vram : 0,
              expiresAt: m.expires_at,
              parameterSize: m.details?.parameter_size,
              quantization: m.details?.quantization_level,
            }));
            return { ok: true, baseUrl: base, models };
          }
        } catch {
          // Fall through
        }
      }
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    ok: false,
    error: formatLocalLlmConnectionHint('ollama', checked.url, lastError),
  };
}

export interface OllamaModelDetails {
  name: string;
  family?: string;
  parameterSize?: string;
  quantization?: string;
  format?: string;
  contextLength?: number;
  template?: string;
}

/**
 * Inspects metadata for a locally installed Ollama model via POST /api/show.
 */
export async function showOllamaModel(params: {
  baseUrl: string;
  model: string;
  authToken?: string;
  timeoutMs?: number;
}): Promise<{ ok: true; details: OllamaModelDetails } | { ok: false; error: string }> {
  const checked = validateLocalLlmBaseUrl(params.baseUrl);
  if (!checked.ok) return { ok: false, error: checked.error };
  const modelName = params.model.trim();
  if (!modelName) return { ok: false, error: 'Specify a model name (e.g. ollama show qwen2.5-coder:7b).' };

  const targetUrl = `${checked.url.replace(/\/+$/, '')}/api/show`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 4000);
  try {
    const headers: Record<string, string> = params.authToken?.trim()
      ? { 'Content-Type': 'application/json', Authorization: `Bearer ${params.authToken.trim()}` }
      : { 'Content-Type': 'text/plain;charset=UTF-8' };
    const res = await fetch(
      targetUrl,
      withLoopbackTargetSpace(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: modelName }),
        signal: controller.signal,
      }),
    );
    clearTimeout(timer);
    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      return { ok: false, error: `Ollama /api/show failed (HTTP ${res.status}): ${errText.slice(0, 180)}` };
    }
    const data = (await res.json()) as {
      details?: {
        family?: string;
        parameter_size?: string;
        quantization_level?: string;
        format?: string;
      };
      model_info?: Record<string, unknown>;
      template?: string;
    };
    let contextLength: number | undefined;
    if (data.model_info && typeof data.model_info === 'object') {
      for (const [k, v] of Object.entries(data.model_info)) {
        if (k.endsWith('.context_length') && typeof v === 'number') {
          contextLength = v;
          break;
        }
      }
    }
    return {
      ok: true,
      details: {
        name: modelName,
        family: data.details?.family,
        parameterSize: data.details?.parameter_size,
        quantization: data.details?.quantization_level,
        format: data.details?.format,
        contextLength,
        template: data.template?.slice(0, 140),
      },
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      ok: false,
      error: formatLocalLlmConnectionHint(
        'ollama',
        checked.url,
        err instanceof Error ? err.message : String(err),
      ),
    };
  }
}

/**
 * Unloads a running model from local Ollama RAM/VRAM immediately via keep_alive: 0.
 */
export async function stopOllamaModel(params: {
  baseUrl: string;
  model: string;
  authToken?: string;
}): Promise<{ ok: boolean; message: string }> {
  const checked = validateLocalLlmBaseUrl(params.baseUrl);
  if (!checked.ok) return { ok: false, message: checked.error };
  const modelName = params.model.trim();
  if (!modelName) return { ok: false, message: 'Specify a model name to unload (e.g. ollama stop qwen2.5-coder:7b).' };

  const targetUrl = `${checked.url.replace(/\/+$/, '')}/api/chat`;
  try {
    const headers: Record<string, string> = params.authToken?.trim()
      ? { 'Content-Type': 'application/json', Authorization: `Bearer ${params.authToken.trim()}` }
      : { 'Content-Type': 'text/plain;charset=UTF-8' };
    const res = await fetch(
      targetUrl,
      withLoopbackTargetSpace(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: modelName, messages: [], keep_alive: 0 }),
      }),
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      return { ok: false, message: `Could not unload ${modelName} (HTTP ${res.status}): ${errText.slice(0, 160)}` };
    }
    return { ok: true, message: `Unloaded ${modelName} from RAM/VRAM.` };
  } catch (err) {
    return {
      ok: false,
      message: formatLocalLlmConnectionHint(
        'ollama',
        checked.url,
        err instanceof Error ? err.message : String(err),
      ),
    };
  }
}

/**
 * Deletes a downloaded model from local Ollama disk via DELETE /api/delete.
 */
export async function deleteOllamaModel(params: {
  baseUrl: string;
  model: string;
  authToken?: string;
}): Promise<{ ok: boolean; message: string }> {
  const checked = validateLocalLlmBaseUrl(params.baseUrl);
  if (!checked.ok) return { ok: false, message: checked.error };
  const modelName = params.model.trim();
  if (!modelName) return { ok: false, message: 'Specify a model name to remove (e.g. ollama rm qwen2.5-coder:7b).' };

  const targetUrl = `${checked.url.replace(/\/+$/, '')}/api/delete`;
  try {
    const headers = buildAuthHeaders(params.authToken);
    const res = await fetch(
      targetUrl,
      withLoopbackTargetSpace(targetUrl, {
        method: 'DELETE',
        headers,
        body: JSON.stringify({ name: modelName }),
      }),
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      return { ok: false, message: `Failed to remove ${modelName} (HTTP ${res.status}): ${errText.slice(0, 160)}` };
    }
    return { ok: true, message: `Deleted ${modelName} from local Ollama storage.` };
  } catch (err) {
    return {
      ok: false,
      message: formatLocalLlmConnectionHint(
        'ollama',
        checked.url,
        err instanceof Error ? err.message : String(err),
      ),
    };
  }
}

// ---------------------------------------------------------------------------
// Local LLM Sales Agent Research & Pitch Drafting Helpers (Zero-Cost / No 504)
// ---------------------------------------------------------------------------

const LOCAL_SALES_EXCLUDED_DOMAINS = new Set([
  'amazon.in',
  'amazon.com',
  'flipkart.com',
  'myntra.com',
  'ajio.com',
  'nykaa.com',
  'meesho.com',
  'snapdeal.com',
  'indiamart.com',
  'justdial.com',
  'tradeindia.com',
  'wikipedia.org',
  'youtube.com',
  'instagram.com',
  'facebook.com',
  'linkedin.com',
  'twitter.com',
  'x.com',
  'reddit.com',
  'quora.com',
  'medium.com',
  // Global conglomerates that use closed ticket forms instead of public D2C partnership emails
  'apple.com',
  'beatsbydre.com',
  'bose.com',
  'jbl.com',
  'jabra.com',
  'logitech.com',
  'logitechindia.com',
  'sony.com',
  'sony.co.in',
  'samsung.com',
  'lg.com',
  'philips.com',
  'philips.co.in',
  'sennheiser.com',
  'skullcandy.com',
  'nike.com',
  'adidas.com',
  'puma.com',
  'hp.com',
  'dell.com',
  'lenovo.com',
  'canon.com',
  'nikon.com',
  'microsoft.com',
  'google.com',
]);

export interface LocalDiscoveredSalesBrand {
  companyName: string;
  websiteUrl: string;
  domain: string;
  category: string;
  heroProducts: string[];
  marketplacePresence: string;
  marketplaceSignal: string;
  whyTarget: string;
  idealContactRole: string;
  partnershipAngle: string;
  searchEmails: string[];
  contactPageUrl?: string;
}

export interface LocalSalesDiscoveryResult {
  ok: boolean;
  modelLabel: string;
  executiveSummary: string;
  productOpportunities: ProductCategoryOpportunity[];
  sellers: LocalDiscoveredSalesBrand[];
  error?: string;
}

/**
 * Runs seller brand discovery and market strategy directly on the user's connected Local LLM
 * (e.g. Ollama qwen2.5-coder:7b). The server then only runs the fast ~3-7s live website email
 * crawler and Brevo/SMTP delivery, completely eliminating Vercel 504 timeouts and Gemini spend.
 */
export async function runLocalSalesSellerDiscovery(params: {
  config: LlmRuntimeConfig;
  authToken?: string;
  categoryQuery: string;
  geography: string;
  platformName: string;
  platformUrl: string;
  partnershipOffer: string;
  targetCount: number;
  excludeDomains?: string[];
  includeOpportunities?: boolean;
}): Promise<LocalSalesDiscoveryResult> {
  const providerLabel =
    LOCAL_LLM_PROVIDERS.find((p) => p.id === params.config.provider)?.shortName ??
    params.config.provider;
  const modelLabel = `${providerLabel} · ${params.config.model}`;
  // Request 2 extra brands so even if 1-2 brands use closed web forms, 5-8 publish verified emails
  const requestCount = Math.min(10, Math.max(params.targetCount + 2, 7));
  const excludeSet = new Set(
    (params.excludeDomains ?? []).map((d) => d.trim().toLowerCase().replace(/^www\./, '')).filter(Boolean),
  );
  const excludeText = Array.from(excludeSet).slice(0, 15).join(', ');

  const systemPrompt =
    'Return ONLY compact valid JSON. List real homegrown mid-size D2C/Shopify brands with their real official website URLs (never amazon.in, flipkart.com, instagram.com, example.com, or global multinationals).';

  const userPrompt = [
    `List ${requestCount} real homegrown ${params.geography} D2C/Shopify brands selling on Amazon.in for: "${params.categoryQuery}".`,
    'STRICTLY AVOID global multinationals (JBL, Bose, Beats, Logitech, Jabra, Sony, Samsung, Apple, LG, Philips, Sennheiser, Nike, Adidas, HP, Dell).',
    'Pick approachable Indian D2C brands with their own .com or .in storefront where teams publish real contact/partnership emails (examples of the right company size: Portronics, Ambrane, Mivi, Hammer, Crossbeats, Wonderchef, Minimalist, Plum, Mokobara, DailyObjects — pick brands matching the requested category).',
    excludeText ? `Skip: ${excludeText}` : '',
    'JSON format ONLY:',
    '{"brands":[{"name":"Ambrane","url":"https://ambraneindia.com","cat":"Audio & Power Accessories","products":["Power Banks","TWS Earbuds"]}]}',
  ]
    .filter(Boolean)
    .join('\n');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 24_000);

  try {
    const res = await callLocalChatCompletion({
      config: params.config,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      enableTools: false,
      authToken: params.authToken,
      signal: controller.signal,
      maxTokens: 540,
      jsonMode: true,
    });
    clearTimeout(timeout);

    const parsed = extractJsonFromModelText(res.text ?? '{}') as {
      brands?: Array<Record<string, unknown>>;
      sellers?: Array<Record<string, unknown>>;
      companies?: Array<Record<string, unknown>>;
    } | null;

    const rawList = Array.isArray(parsed?.brands)
      ? parsed.brands
      : Array.isArray(parsed?.sellers)
        ? parsed.sellers
        : Array.isArray(parsed?.companies)
          ? parsed.companies
          : [];

    const deduped = new Map<string, LocalDiscoveredSalesBrand>();
    for (const item of rawList) {
      const companyName = String(item?.name ?? item?.companyName ?? '').trim().slice(0, 120);
      const checked = validatePublicWebsiteUrl(String(item?.url ?? item?.websiteUrl ?? ''));
      if (!companyName || !checked.ok) continue;
      const domain = checked.domain.toLowerCase();
      if (
        excludeSet.has(domain) ||
        LOCAL_SALES_EXCLUDED_DOMAINS.has(domain) ||
        Array.from(LOCAL_SALES_EXCLUDED_DOMAINS).some((b) => domain.endsWith(`.${b}`)) ||
        /example\.com|officialbrand\.in|yourdomain\.com|testbrand/i.test(domain)
      ) {
        continue;
      }
      if (deduped.has(domain)) continue;

      const rawProducts = Array.isArray(item?.products)
        ? item.products
        : Array.isArray(item?.heroProducts)
          ? item.heroProducts
          : [];
      const heroProducts = rawProducts
        .map((p) => String(p ?? '').trim().slice(0, 60))
        .filter(Boolean)
        .slice(0, 4);
      const category = String(item?.cat ?? item?.category ?? params.categoryQuery).trim().slice(0, 80);
      const searchEmails = Array.isArray(item?.searchEmails)
        ? item.searchEmails.map((e) => sanitizeEmailAddress(String(e ?? ''))).filter(Boolean)
        : [];
      const singleEmail = sanitizeEmailAddress(String(item?.contactEmail ?? ''));
      if (singleEmail && !searchEmails.includes(singleEmail)) {
        searchEmails.push(singleEmail);
      }

      const marketplacePresence = `Active ${params.geography} D2C & Amazon.in brand (${category})`;
      deduped.set(domain, {
        companyName,
        websiteUrl: checked.url,
        domain,
        category,
        heroProducts: heroProducts.length > 0 ? heroProducts : [category],
        marketplacePresence,
        marketplaceSignal: marketplacePresence,
        whyTarget: `High-velocity ${category} catalog well-suited for curated deals & direct product links on ${params.platformName}.`,
        idealContactRole: 'Brand Partnerships / Affiliate Marketing Manager',
        partnershipAngle: `Feature ${companyName}'s top ${heroProducts[0] || category} deals on ${params.platformUrl} at zero upfront fee.`,
        searchEmails,
      });
    }

    const sellers = Array.from(deduped.values());

    // Synthesize category opportunity cards instantaneously (0ms) from the discovered brands
    const productOpportunities: ProductCategoryOpportunity[] = [];
    if (params.includeOpportunities && sellers.length > 0) {
      const catGroups = new Map<string, { products: Set<string>; brands: string[] }>();
      for (const s of sellers) {
        const key = s.category || 'Consumer D2C Products';
        const g = catGroups.get(key) ?? { products: new Set<string>(), brands: [] };
        s.heroProducts.forEach((p) => g.products.add(p));
        g.brands.push(s.companyName);
        catGroups.set(key, g);
      }
      let idx = 0;
      for (const [categoryName, group] of catGroups.entries()) {
        if (idx >= 4) break;
        idx += 1;
        productOpportunities.push({
          id: `local_opp_${idx}`,
          categoryName,
          whyItSellsWell: `Strong repeat buyer demand and frequent Amazon.in/D2C promotional deals across brands like ${group.brands.slice(0, 3).join(', ')}.`,
          typicalPriceRangeInr: '₹499 – ₹3,999',
          dealConversionPotential: idx <= 2 ? 'very_high' : 'high',
          idealSellerProfile: `Mid-size ${params.geography} D2C & Amazon.in brands seeking extra order volume`,
          exampleProducts: Array.from(group.products).slice(0, 4),
          searchFocusQuery: `${params.geography} D2C ${categoryName} brands selling on Amazon India`,
        });
      }
    }

    const executiveSummary = `Local AI (${modelLabel}) identified ${sellers.length} approachable ${params.geography} D2C & Amazon.in brands for ${params.platformName}, and our fast live crawler extracted their verified public business emails.`;

    if (sellers.length === 0) {
      return {
        ok: false,
        modelLabel,
        executiveSummary,
        productOpportunities,
        sellers: [],
        error: `Local model (${modelLabel}) did not return valid seller website URLs.`,
      };
    }

    return {
      ok: true,
      modelLabel,
      executiveSummary,
      productOpportunities,
      sellers,
    };
  } catch (err) {
    clearTimeout(timeout);
    return {
      ok: false,
      modelLabel,
      executiveSummary: '',
      productOpportunities: [],
      sellers: [],
      error: err instanceof Error ? err.message : 'Local model discovery timed out or failed.',
    };
  }
}

/**
 * Drafts concise, personalized partnership emails using the user's Local LLM with strict token & time caps.
 * Best used for single-email on-demand rewrites so bulk scans stay instant.
 */
export async function runLocalSalesPitchDrafting(params: {
  config: LlmRuntimeConfig;
  authToken?: string;
  sellers: Array<{
    domain: string;
    companyName: string;
    category: string;
    heroProducts?: string[];
    marketplaceSignal?: string;
  }>;
  autopilotConfig: Pick<
    SalesAutopilotConfig,
    'platformName' | 'platformUrl' | 'senderName' | 'senderRole' | 'valueProposition' | 'partnershipOffer'
  >;
}): Promise<Map<string, { subject: string; body: string }>> {
  const drafts = new Map<string, { subject: string; body: string }>();
  if (params.sellers.length === 0) return drafts;

  const batch = params.sellers.slice(0, 3);
  const listText = batch
    .map(
      (s, idx) =>
        `${idx + 1}. domain="${s.domain}" | brand="${s.companyName}" | products="${(s.heroProducts ?? []).join(', ') || s.category}"`,
    )
    .join('\n');

  const prompt = [
    `Write a concise (90-125 word) warm B2B partnership email from ${params.autopilotConfig.senderName} (${params.autopilotConfig.senderRole}) at ${params.autopilotConfig.platformName} (${params.autopilotConfig.platformUrl}).`,
    `Offer: free featured placement on ${params.autopilotConfig.platformUrl} driving shoppers to their Amazon.in or official store with zero upfront fee. Ask for: (1) top 3-5 product links, (2) any live deals/promo code, (3) affiliate/partnerships contact. Add a 1-line opt-out P.S.`,
    'BRANDS:',
    listText,
    'Return ONLY JSON: {"drafts":[{"domain":"...","subject":"...","body":"..."}]}',
  ].join('\n');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 14_000);

  try {
    const res = await callLocalChatCompletion({
      config: params.config,
      messages: [
        { role: 'system', content: 'Return ONLY valid compact JSON.' },
        { role: 'user', content: prompt },
      ],
      enableTools: false,
      authToken: params.authToken,
      signal: controller.signal,
      maxTokens: batch.length * 260,
      jsonMode: true,
    });
    clearTimeout(timeout);

    const parsed = extractJsonFromModelText(res.text ?? '{}') as {
      drafts?: Array<{ domain?: string; subject?: string; body?: string }>;
    } | null;

    if (Array.isArray(parsed?.drafts)) {
      for (const item of parsed.drafts) {
        const key = String(item?.domain ?? '').trim().toLowerCase().replace(/^www\./, '');
        const subject = typeof item?.subject === 'string' ? item.subject.trim().slice(0, 180) : '';
        const body = typeof item?.body === 'string' ? item.body.trim().slice(0, 3500) : '';
        if (key && subject.length >= 8 && body.length >= 60) {
          drafts.set(key, { subject, body });
        }
      }
    }
  } catch {
    clearTimeout(timeout);
  }
  return drafts;
}

/**
 * Drafts a single personalized partnership pitch using the user's Local LLM (fast 12s cap).
 */
export async function runLocalSingleTestPitch(params: {
  config: LlmRuntimeConfig;
  authToken?: string;
  sellerName: string;
  productFocus: string;
  autopilotConfig: Pick<
    SalesAutopilotConfig,
    'platformName' | 'platformUrl' | 'senderName' | 'senderRole' | 'valueProposition' | 'partnershipOffer'
  >;
}): Promise<{ subject: string; body: string } | null> {
  const map = await runLocalSalesPitchDrafting({
    config: params.config,
    authToken: params.authToken,
    sellers: [
      {
        domain: 'test-seller.local',
        companyName: params.sellerName,
        category: params.productFocus,
        heroProducts: [params.productFocus],
      },
    ],
    autopilotConfig: params.autopilotConfig,
  });
  return map.get('test-seller.local') ?? null;
}

/**
 * Executes a single Workflow Studio LLM node or Prompt IDE variant against the user's Local LLM.
 */
export async function runLocalWorkflowPrompt(params: {
  config: LlmRuntimeConfig;
  authToken?: string;
  systemPrompt?: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<{
  text: string;
  promptTokens: number;
  outputTokens: number;
  durationMs: number;
  engineLabel: string;
}> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.min(Math.max(params.timeoutMs ?? 45_000, 5_000), 120_000));

  try {
    const messages: OpenAiChatMessage[] = [];
    if (params.systemPrompt?.trim()) {
      messages.push({ role: 'system', content: params.systemPrompt.trim() });
    }
    messages.push({ role: 'user', content: params.userPrompt.trim() });

    const effectiveConfig: LlmRuntimeConfig =
      typeof params.temperature === 'number' && Number.isFinite(params.temperature)
        ? { ...params.config, temperature: Math.min(Math.max(params.temperature, 0), 1.5) }
        : params.config;

    const res = await callLocalChatCompletion({
      config: effectiveConfig,
      messages,
      enableTools: false,
      authToken: params.authToken,
      signal: controller.signal,
      maxTokens: params.maxTokens ?? 900,
    });
    clearTimeout(timeout);

    const text = (res.text ?? '').trim();
    const promptTokens =
      res.promptTokens > 0
        ? res.promptTokens
        : estimateTextTokens(`${params.systemPrompt ?? ''}\n${params.userPrompt}`);
    const outputTokens = res.outputTokens > 0 ? res.outputTokens : estimateTextTokens(text);

    return {
      text: text || '(Local model returned an empty response.)',
      promptTokens,
      outputTokens,
      durationMs: Date.now() - startedAt,
      engineLabel: `Local ${params.config.provider} · ${params.config.model || 'model'}`,
    };
  } catch (err) {
    clearTimeout(timeout);
    throw err;
  }
}




