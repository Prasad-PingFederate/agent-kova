import { generateEntityId } from './agentEngine.ts';
import { buildLocalMultimodalPayload } from './chatAttachments.ts';
import { auditProjectDefects } from './codeAnalyzer.ts';
import { computeProjectDiffs } from './codeDiff.ts';
import {
  getCloudOpenProviderSpec,
  resolveHfRoutedModelId,
  type CuratedCloudModel,
} from './cloudOpenModels.ts';
import {
  buildCompactRepoMap,
  buildDeterministicCompactionSummary,
  estimateTextTokens,
} from './contextCompactor.ts';
import { describeToolStartAction, type AgentLiveEvent } from './liveActivity.ts';
import { getCloudOpenSessionKey } from './llmConfigStore.ts';
import {
  buildCompactLocalChatMessages,
  extractThinkBlocks,
  parseFallbackToolCalls,
  parseOpenAiSseLine,
  type ParsedToolCall,
} from './localLlm.ts';
import {
  ALLOWED_LOCAL_TOOL_NAMES,
  executeLocalProjectTool,
  LOCAL_CODE_TOOLS_SCHEMA,
  type LocalStreamUpdate,
} from './localLlmClient.ts';
import type {
  ChatAttachment,
  CloudOpenProviderId,
  CodeAgentMode,
  CodeAgentResponse,
  CodeVerifyResult,
  CompactionResponse,
  LlmRuntimeConfig,
  TokenUsageSummary,
  ToolTraceStep,
  VirtualProjectFile,
} from './types.ts';

export interface CloudOpenStatusResponse {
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
}

export interface CloudOpenDiscoveryResponse {
  ok: boolean;
  provider: CloudOpenProviderId;
  configured: boolean;
  keySource: 'server_env' | 'session_header' | 'none';
  liveDiscoveredCount: number;
  models: CuratedCloudModel[];
}

function buildCloudRequestHeaders(sessionApiKey?: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const key = (sessionApiKey ?? getCloudOpenSessionKey()).trim();
  if (key) {
    headers['x-cloud-api-key'] = key;
  }
  return headers;
}

export async function fetchCloudOpenStatus(): Promise<CloudOpenStatusResponse> {
  const res = await fetch('/api/cloud-llm/status', { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Unable to inspect cloud providers (HTTP ${res.status}).`);
  }
  return (await res.json()) as CloudOpenStatusResponse;
}

export async function discoverCloudOpenModels(params: {
  provider: CloudOpenProviderId;
  search?: string;
  nvidiaOnly?: boolean;
  freeOnly?: boolean;
  sessionApiKey?: string;
}): Promise<CloudOpenDiscoveryResponse> {
  const res = await fetch('/api/cloud-llm/models', {
    method: 'POST',
    headers: buildCloudRequestHeaders(params.sessionApiKey),
    body: JSON.stringify({
      provider: params.provider,
      search: params.search,
      nvidiaOnly: params.nvidiaOnly,
      freeOnly: params.freeOnly,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<CloudOpenDiscoveryResponse> & {
    error?: string;
  };
  if (!res.ok || !Array.isArray(data.models)) {
    throw new Error(data.error || `Failed to load models for ${params.provider}.`);
  }
  return data as CloudOpenDiscoveryResponse;
}

function resolveActiveProviderAndModel(config: LlmRuntimeConfig): {
  provider: CloudOpenProviderId;
  spec: ReturnType<typeof getCloudOpenProviderSpec>;
  model: string;
  resolvedModel: string;
} {
  const provider: CloudOpenProviderId = config.cloudProvider ?? 'nvidia';
  const spec = getCloudOpenProviderSpec(provider);
  const model = (config.cloudModel || spec.defaultModel).trim();
  const resolvedModel =
    provider === 'huggingface'
      ? resolveHfRoutedModelId(model, config.cloudRoutingPreference ?? 'default')
      : model;
  return { provider, spec, model, resolvedModel };
}

/**
 * Streams a Workspace conversation turn via `/api/cloud-llm/stream` (Hugging Face Router,
 * NVIDIA NIM Free API, OpenRouter Free Tier, or Groq Free Tier) using server-side credentials.
 */
export async function runCloudOpenWorkspaceChat(params: {
  config: LlmRuntimeConfig;
  sessionApiKey?: string;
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
  const { provider, spec, model, resolvedModel } = resolveActiveProviderAndModel(params.config);

  const attached = buildLocalMultimodalPayload({
    prompt: params.prompt,
    attachments: params.attachments,
  });

  const compact = buildCompactLocalChatMessages({
    soulMarkdown: params.soulMarkdown,
    prompt: attached.textPrompt,
    history: params.history,
    contextBrief: params.contextBrief,
    thinkingLevel: params.thinkingLevel,
    maxTokens: 4096,
  });

  const messages = compact.messages.map((m, idx) => {
    const isLastUser = idx === compact.messages.length - 1 && m.role === 'user';
    if (isLastUser && attached.openaiImageUrls.length > 0) {
      return {
        role: 'user' as const,
        content: [
          { type: 'text' as const, text: m.content },
          ...attached.openaiImageUrls.map((url) => ({
            type: 'image_url' as const,
            image_url: { url },
          })),
        ],
      };
    }
    return { role: m.role, content: m.content };
  });

  const res = await fetch('/api/cloud-llm/stream', {
    method: 'POST',
    headers: buildCloudRequestHeaders(params.sessionApiKey),
    signal: params.signal,
    body: JSON.stringify({
      provider,
      model,
      routingPreference: params.config.cloudRoutingPreference ?? 'default',
      messages,
      temperature: params.config.temperature,
      maxTokens: compact.numPredict,
    }),
  });

  if (!res.ok) {
    const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errJson?.error || `${spec.shortName} request failed (HTTP ${res.status}).`);
  }

  const headerProvider = res.headers.get('x-cloud-provider');
  const effectiveProvider: CloudOpenProviderId =
    headerProvider === 'nvidia' ||
    headerProvider === 'huggingface' ||
    headerProvider === 'openrouter' ||
    headerProvider === 'groq'
      ? headerProvider
      : provider;
  const effectiveSpec = getCloudOpenProviderSpec(effectiveProvider);
  const effectiveModel = res.headers.get('x-cloud-model')?.trim() || resolvedModel;

  const contentType = res.headers.get('content-type') || '';
  if (!res.body || contentType.includes('application/json')) {
    const json = (await res.json()) as {
      resolvedModel?: string;
      choices?: Array<{ message?: { content?: string; reasoning_content?: string; reasoning?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const rawContent = json.choices?.[0]?.message?.content ?? '';
    const thinkSplit = extractThinkBlocks(rawContent);
    const rawThink = json.choices?.[0]?.message?.reasoning_content ?? json.choices?.[0]?.message?.reasoning;
    const combinedThink = [rawThink, thinkSplit.thinkingTrace].filter(Boolean).join('\n\n') || undefined;
    const finalModel = json.resolvedModel || effectiveModel;
    const promptTokens =
      typeof json.usage?.prompt_tokens === 'number'
        ? json.usage.prompt_tokens
        : estimateTextTokens(params.prompt);
    const outputTokens =
      typeof json.usage?.completion_tokens === 'number'
        ? json.usage.completion_tokens
        : estimateTextTokens(rawContent);
    return {
      reply:
        thinkSplit.cleanText ||
        combinedThink ||
        `${effectiveSpec.shortName} returned an empty response.`,
      thinkingTrace: combinedThink,
      modelUsed: `${effectiveProvider}:${finalModel}`,
      durationMs: Math.round(performance.now() - startedAt),
      tokenUsage: {
        promptTokens,
        outputTokens,
        thoughtTokens: 0,
        totalTokens: promptTokens + outputTokens,
        costInr: 0,
      },
    };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let rawContent = '';
  let rawThinking = '';
  let promptTokens = 0;
  let outputTokens = 0;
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
        const chunk = parseOpenAiSseLine(line);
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
      }

      if (changed && params.onDelta) {
        const elapsed =
          firstTokenAt !== null ? Math.max(0.15, (performance.now() - firstTokenAt) / 1000) : 0.5;
        const estTokens =
          outputTokens || Math.max(streamedChunks, estimateTextTokens(rawContent + rawThinking));
        const thinkSplit = extractThinkBlocks(rawContent);
        params.onDelta({
          text: thinkSplit.cleanText || rawContent,
          thinkingTrace: rawThinking || thinkSplit.thinkingTrace,
          tokensPerSec: Number((estTokens / elapsed).toFixed(1)),
          outputTokens: estTokens,
          model: effectiveModel,
        });
      }
    }

    if (buffer.trim()) {
      const tail = parseOpenAiSseLine(buffer);
      if (tail) {
        if (tail.contentDelta) rawContent += tail.contentDelta;
        if (tail.thinkingDelta) rawThinking += tail.thinkingDelta;
        if (typeof tail.promptTokens === 'number') promptTokens = tail.promptTokens;
        if (typeof tail.outputTokens === 'number') outputTokens = tail.outputTokens;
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
  const combinedThinking =
    [rawThinking.trim(), thinkSplit.thinkingTrace].filter(Boolean).join('\n\n') || undefined;
  const baseReply = thinkSplit.cleanText.trim();
  const finalPromptTokens =
    promptTokens || estimateTextTokens(compact.messages.map((m) => m.content).join('\n'));
  const finalOutputTokens = outputTokens || estimateTextTokens(rawContent + rawThinking);

  return {
    reply: stoppedByUser
      ? baseReply
        ? `${baseReply}\n\n*(Generation stopped)*`
        : ''
      : baseReply ||
        combinedThinking ||
        `${effectiveSpec.shortName} returned an empty response.`,
    thinkingTrace: combinedThinking,
    modelUsed: `${effectiveProvider}:${effectiveModel}`,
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

async function callCloudOpenCompletion(params: {
  config: LlmRuntimeConfig;
  messages: Array<{ role: 'system' | 'user' | 'assistant' | 'tool'; content: unknown }>;
  enableTools: boolean;
  sessionApiKey?: string;
  signal?: AbortSignal;
  maxTokens?: number;
}): Promise<{
  text: string;
  thinkingTrace?: string;
  toolCalls: ParsedToolCall[];
  promptTokens: number;
  outputTokens: number;
  resolvedModel: string;
}> {
  const { provider, spec, model, resolvedModel } = resolveActiveProviderAndModel(params.config);
  const useNativeTools = params.enableTools && params.config.toolCallingMode !== 'prompt_fallback';

  const doPost = async (includeTools: boolean) => {
    const res = await fetch('/api/cloud-llm/chat', {
      method: 'POST',
      headers: buildCloudRequestHeaders(params.sessionApiKey),
      signal: params.signal,
      body: JSON.stringify({
        provider,
        model,
        routingPreference: params.config.cloudRoutingPreference ?? 'default',
        messages: params.messages,
        temperature: params.config.temperature,
        maxTokens: params.maxTokens ?? 2400,
        ...(includeTools ? { tools: LOCAL_CODE_TOOLS_SCHEMA, toolChoice: 'auto' } : {}),
      }),
    });
    return res;
  };

  let res = await doPost(useNativeTools);
  if (!res.ok && useNativeTools && (res.status === 400 || res.status === 422)) {
    res = await doPost(false);
  }
  if (!res.ok) {
    const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errJson?.error || `${spec.shortName} request failed (HTTP ${res.status}).`);
  }

  const data = (await res.json()) as {
    resolvedModel?: string;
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
  const combinedThink =
    [typeof rawReasoning === 'string' ? rawReasoning.trim() : '', tagThink]
      .filter(Boolean)
      .join('\n\n') || undefined;

  const nativeCalls: ParsedToolCall[] = [];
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
      nativeCalls.push({ id: tc.id || `cloud_tc_${i + 1}`, name, args });
    }
  }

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
    promptTokens: typeof data.usage?.prompt_tokens === 'number' ? data.usage.prompt_tokens : 400,
    outputTokens:
      typeof data.usage?.completion_tokens === 'number'
        ? data.usage.completion_tokens
        : estimateTextTokens(rawContent),
    resolvedModel: data.resolvedModel || resolvedModel,
  };
}

export async function runCloudOpenCodeAgent(params: {
  config: LlmRuntimeConfig;
  sessionApiKey?: string;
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
  const { provider, spec, resolvedModel } = resolveActiveProviderAndModel(params.config);
  const baselineFiles = params.files.map((f) => ({ ...f }));
  const fileMap = new Map<string, VirtualProjectFile>();
  for (const f of params.files) {
    fileMap.set(f.path, { ...f });
  }

  const repoMap = buildCompactRepoMap(params.files);
  const systemPrompt = [
    `You are Kova Code Agent powered by ${spec.shortName} (${resolvedModel}) on project "${params.projectName}".`,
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
    'Use native tool calls when available, or emit ```kova_tool JSON blocks.',
  ].join('\n');

  const attached = buildLocalMultimodalPayload({
    prompt: params.prompt,
    attachments: params.attachments,
  });

  const userContent =
    attached.openaiImageUrls.length > 0
      ? [
          { type: 'text', text: attached.textPrompt },
          ...attached.openaiImageUrls.map((url) => ({ type: 'image_url', image_url: { url } })),
        ]
      : attached.textPrompt;

  const messages: Array<{ role: 'system' | 'user' | 'assistant' | 'tool'; content: unknown }> = [
    { role: 'system', content: systemPrompt },
    ...params.history.slice(-10).map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: userContent },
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
          ? `Running on ${spec.shortName} (${resolvedModel})…`
          : `Iteration ${turn + 1}: Executing next coding step…`,
      model: `${provider}:${resolvedModel}`,
    });

    const turnResult = await callCloudOpenCompletion({
      config: params.config,
      messages,
      enableTools: true,
      sessionApiKey: params.sessionApiKey,
      signal: params.signal,
    });

    totalPromptTokens += turnResult.promptTokens;
    totalOutputTokens += turnResult.outputTokens;
    if (turnResult.thinkingTrace) {
      thoughts.push(turnResult.thinkingTrace);
      emit?.({ type: 'thought', text: turnResult.thinkingTrace });
    }

    if (turnResult.toolCalls.length === 0) {
      finalReply = turnResult.text || 'Completed cloud model run.';
      break;
    }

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
      finalReply = turnResult.text || 'Completed cloud coding tool steps.';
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
        label: 'Sandbox verify skipped',
        status: 'completed',
        durationMs: 1,
      });
    }
  }

  return {
    reply: finalReply,
    mode: params.mode,
    modelUsed: `${provider}:${resolvedModel}`,
    durationMs: Math.round(performance.now() - startedAt),
    updatedFiles,
    diffs,
    verifyResult,
    auditResult,
    toolTraces,
    citations: [],
    searchQueries: [],
    fetchedUrls: [],
    tokenUsage: {
      promptTokens: totalPromptTokens,
      outputTokens: totalOutputTokens,
      thoughtTokens: 0,
      totalTokens: totalPromptTokens + totalOutputTokens,
      costInr: 0,
    },
    thinkingTrace: thoughts.length > 0 ? thoughts.join('\n\n') : undefined,
  };
}

export async function runCloudOpenCompaction(params: {
  config: LlmRuntimeConfig;
  sessionApiKey?: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  files?: VirtualProjectFile[];
  focus?: string;
}): Promise<CompactionResponse> {
  const startedAt = performance.now();
  const { provider, resolvedModel } = resolveActiveProviderAndModel(params.config);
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

  try {
    const res = await callCloudOpenCompletion({
      config: params.config,
      messages: [
        {
          role: 'system',
          content:
            'Produce a concise, structured Markdown Working Memory Checkpoint preserving objectives, technical decisions, key files, and next steps.',
        },
        {
          role: 'user',
          content: [
            params.focus?.trim() ? `Priority Focus: ${params.focus.trim()}` : '',
            repoNote,
            'Conversation Transcript to Compact:',
            transcript,
          ]
            .filter(Boolean)
            .join('\n\n'),
        },
      ],
      enableTools: false,
      sessionApiKey: params.sessionApiKey,
      maxTokens: 1200,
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
      modelUsed: `${provider}:${resolvedModel}`,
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
