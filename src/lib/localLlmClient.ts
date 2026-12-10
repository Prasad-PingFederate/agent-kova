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
  buildProviderEndpoints,
  detectBrowserEnvironment,
  extractThinkBlocks,
  formatLocalLlmConnectionHint,
  getAlternateLoopbackUrl,
  LOCAL_LLM_PROVIDERS,
  normalizeDiscoveredModels,
  parseFallbackToolCalls,
  validateLocalLlmBaseUrl,
  type LocalConnectionDiagnosisKind,
  type ParsedToolCall,
} from './localLlm.ts';
import type {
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

interface OpenAiChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_call_id?: string;
  name?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

const LOCAL_CODE_TOOLS_SCHEMA = [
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

const ALLOWED_LOCAL_TOOL_NAMES = new Set(
  LOCAL_CODE_TOOLS_SCHEMA.map((t) => t.function.name),
);

function buildAuthHeaders(authToken?: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (authToken?.trim()) {
    headers.Authorization = `Bearer ${authToken.trim()}`;
  }
  return headers;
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
  autoSwitchedFromUrl?: string;
}

async function probeEndpointOnce(
  provider: LocalLlmProviderId,
  baseUrl: string,
  authToken: string | undefined,
  timeoutMs: number,
): Promise<{ ok: true; models: DiscoveredLocalModel[]; latencyMs: number } | { ok: false; errorMsg: string; latencyMs: number; httpStatus?: number }> {
  const endpoints = buildProviderEndpoints(provider, baseUrl);
  const startedAt = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {};
    if (authToken?.trim()) {
      headers.Authorization = `Bearer ${authToken.trim()}`;
    }
    const res = await fetch(endpoints.modelsUrl, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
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
    };
  }

  // Automatic Windows 11 IPv6 (localhost -> ::1) vs IPv4 (127.0.0.1) fallback
  const altUrl = getAlternateLoopbackUrl(validated.url);
  if (altUrl && !primary.httpStatus) {
    const fallback = await probeEndpointOnce(params.provider, altUrl, params.authToken, Math.min(timeoutMs, 2500));
    if (fallback.ok) {
      return {
        ok: true,
        provider: params.provider,
        baseUrl: altUrl,
        latencyMs: fallback.latencyMs,
        models: fallback.models,
        autoSwitchedFromUrl: validated.url,
      };
    }
  }

  // Diagnose the exact blocker so the user gets an instant, accurate fix
  let diagnosisKind: LocalConnectionDiagnosisKind = 'server_offline';
  let serverReachableWithoutCors = false;
  const env = detectBrowserEnvironment();

  if (primary.httpStatus === 404) {
    diagnosisKind = 'model_not_found';
  } else if (primary.httpStatus === 403) {
    diagnosisKind = 'cors_blocked';
    serverReachableWithoutCors = true;
  } else {
    const reachablePrimary = await probeNoCorsReachability(validated.url);
    const reachableAlt = !reachablePrimary && altUrl ? await probeNoCorsReachability(altUrl) : false;
    serverReachableWithoutCors = reachablePrimary || reachableAlt;

    if (serverReachableWithoutCors) {
      diagnosisKind = 'cors_blocked';
    } else if (env.isInIframe) {
      diagnosisKind = 'iframe_blocked';
    } else if (env.isHttpsOrigin && env.browserName === 'firefox') {
      diagnosisKind = 'firefox_https_blocked';
    } else {
      diagnosisKind = 'server_offline';
    }
  }

  return {
    ok: false,
    provider: params.provider,
    baseUrl: validated.url,
    latencyMs: primary.latencyMs,
    models: [],
    error: formatLocalLlmConnectionHint(params.provider, validated.url, primary.errorMsg),
    diagnosisKind,
    serverReachableWithoutCors,
  };
}

/**
 * Probes all standard local LLM ports (Ollama, LM Studio, llama.cpp, vLLM, Jan) in parallel
 * so users find running local models in under 2 seconds.
 */
export async function autoDetectLocalEngines(): Promise<LocalDiscoveryResult[]> {
  const probeTargets: LocalLlmProviderId[] = ['ollama', 'lmstudio', 'llamacpp', 'vllm', 'jan'];
  const jobs = probeTargets.map((providerId) => {
    const preset = LOCAL_LLM_PROVIDERS.find((p) => p.id === providerId)!;
    return discoverLocalModels({
      provider: providerId,
      baseUrl: preset.defaultBaseUrl,
      timeoutMs: 1800,
    });
  });
  return Promise.all(jobs);
}

interface RawLocalChatTurn {
  text: string;
  thinkingTrace?: string;
  toolCalls: ParsedToolCall[];
  promptTokens: number;
  outputTokens: number;
}

async function callLocalChatCompletion(params: {
  config: LlmRuntimeConfig;
  messages: OpenAiChatMessage[];
  enableTools: boolean;
  authToken?: string;
}): Promise<RawLocalChatTurn> {
  const validated = validateLocalLlmBaseUrl(params.config.baseUrl);
  if (!validated.ok) {
    throw new Error(validated.error);
  }
  const endpoints = buildProviderEndpoints(params.config.provider, validated.url);
  const useNativeTools =
    params.enableTools && params.config.toolCallingMode !== 'prompt_fallback';

  const requestBody: Record<string, unknown> = {
    model: params.config.model.trim(),
    messages: params.messages,
    temperature: params.config.temperature,
    stream: false,
  };
  if (useNativeTools) {
    requestBody.tools = LOCAL_CODE_TOOLS_SCHEMA;
    requestBody.tool_choice = 'auto';
  }

  let activeUrl = validated.url;
  let activeChatUrl = endpoints.openaiChatUrl;
  let res: Response;
  try {
    try {
      res = await fetch(activeChatUrl, {
        method: 'POST',
        headers: buildAuthHeaders(params.authToken),
        body: JSON.stringify(requestBody),
      });
    } catch (firstErr) {
      const altUrl = getAlternateLoopbackUrl(validated.url);
      if (!altUrl) throw firstErr;
      const altEndpoints = buildProviderEndpoints(params.config.provider, altUrl);
      activeUrl = altUrl;
      activeChatUrl = altEndpoints.openaiChatUrl;
      res = await fetch(activeChatUrl, {
        method: 'POST',
        headers: buildAuthHeaders(params.authToken),
        body: JSON.stringify(requestBody),
      });
    }

    // If a local model rejects native tools with 400 (common for DeepSeek-R1-Distill or older GGUFs),
    // automatically retry once without native tools so our prompt-based fallback tool parser works seamlessly!
    if (!res.ok && useNativeTools && (res.status === 400 || res.status === 422)) {
      const retryBody = { ...requestBody };
      delete retryBody.tools;
      delete retryBody.tool_choice;
      res = await fetch(activeChatUrl, {
        method: 'POST',
        headers: buildAuthHeaders(params.authToken),
        body: JSON.stringify(retryBody),
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(formatLocalLlmConnectionHint(params.config.provider, activeUrl, msg));
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(
      formatLocalLlmConnectionHint(
        params.config.provider,
        validated.url,
        `HTTP ${res.status}: ${errText.slice(0, 220)}`,
      ),
    );
  }

  const data = (await res.json()) as {
    choices?: Array<{
      message?: {
        content?: string | null;
        reasoning_content?: string | null;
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
  const reasoningExtra =
    typeof msg?.reasoning_content === 'string' && msg.reasoning_content.trim()
      ? msg.reasoning_content.trim()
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
      : params.messages.reduce((s, m) => s + estimateTextTokens(m.content), 0);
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
  };
}

function executeLocalProjectTool(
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
  mode: CodeAgentMode;
  autoRunTests?: boolean;
}): Promise<CodeAgentResponse> {
  const startedAt = performance.now();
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

  const messages: OpenAiChatMessage[] = [
    { role: 'system', content: systemPrompt },
    ...params.history.slice(-10).map((m) => ({
      role: m.role,
      content: m.content,
    })),
    { role: 'user', content: params.prompt },
  ];

  const toolTraces: ToolTraceStep[] = [];
  const thoughts: string[] = [];
  let totalPromptTokens = 0;
  let totalOutputTokens = 0;
  let finalReply = '';
  let anyMutated = false;

  const MAX_TURNS = 6;
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const turnResult = await callLocalChatCompletion({
      config: params.config,
      messages,
      enableTools: true,
      authToken: params.authToken,
    });

    totalPromptTokens += turnResult.promptTokens;
    totalOutputTokens += turnResult.outputTokens;
    if (turnResult.thinkingTrace) {
      thoughts.push(turnResult.thinkingTrace);
    }

    if (turnResult.toolCalls.length === 0) {
      finalReply = turnResult.text || 'Completed local model run.';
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
      const exec = executeLocalProjectTool(tc, fileMap, params.mode);
      if (exec.mutated) anyMutated = true;
      toolTraces.push({
        id: generateEntityId('trace'),
        toolName: tc.name,
        label: exec.label,
        inputSummary: exec.inputSummary,
        outputSummary: exec.result.slice(0, 260),
        status: exec.status,
        durationMs: Math.max(1, Math.round(performance.now() - t0)),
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
    try {
      const vRes = await fetch('/api/code/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: updatedFiles, runTests: true }),
      });
      if (vRes.ok) {
        verifyResult = (await vRes.json()) as CodeVerifyResult;
      }
    } catch {
      // Sandbox verification is optional when offline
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

/**
 * Runs a general Workspace mission directly on the user's configured Local LLM.
 */
export async function runLocalWorkspaceChat(params: {
  config: LlmRuntimeConfig;
  authToken?: string;
  soulMarkdown: string;
  prompt: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  contextBrief?: string;
}): Promise<{
  reply: string;
  modelUsed: string;
  durationMs: number;
  tokenUsage: TokenUsageSummary;
}> {
  const startedAt = performance.now();
  const systemText = [
    params.soulMarkdown.slice(0, 3000),
    params.contextBrief ? `\nAdditional Context:\n${params.contextBrief}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const messages: OpenAiChatMessage[] = [
    { role: 'system', content: systemText },
    ...params.history.slice(-12).map((m) => ({
      role: m.role,
      content: m.content,
    })),
    { role: 'user', content: params.prompt },
  ];

  const turn = await callLocalChatCompletion({
    config: params.config,
    messages,
    enableTools: false,
    authToken: params.authToken,
  });

  const reply = turn.thinkingTrace
    ? `<details><summary>Local Model Reasoning</summary>\n\n${turn.thinkingTrace}\n\n</details>\n\n${turn.text}`
    : turn.text;

  return {
    reply: reply || 'Local model returned an empty response.',
    modelUsed: `local:${params.config.provider}/${params.config.model}`,
    durationMs: Math.round(performance.now() - startedAt),
    tokenUsage: {
      promptTokens: turn.promptTokens,
      outputTokens: turn.outputTokens,
      thoughtTokens: 0,
      totalTokens: turn.promptTokens + turn.outputTokens,
      costInr: 0,
    },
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
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (params.authToken?.trim()) {
      headers.Authorization = `Bearer ${params.authToken.trim()}`;
    }

    const res = await fetch(endpoints.ollamaPullUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: modelName, stream: true }),
      signal: params.signal,
    });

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

