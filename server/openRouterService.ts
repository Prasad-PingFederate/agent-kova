import type { FunctionDeclaration } from '@google/genai';
import {
  estimateOpenRouterUsdCost,
  isFreeOpenRouterPricing,
} from '../src/lib/budgetMath.ts';
import {
  extractThinkBlocks,
  parseFallbackToolCalls,
} from '../src/lib/localLlm.ts';
import type { OpenRouterModelInfo } from '../src/lib/types.ts';
import {
  assertWithinOpenRouterBudget,
  recordOpenRouterUsage,
} from './budgetGuard.ts';

const OPENROUTER_API_BASE = 'https://openrouter.ai/api/v1';
const CATALOG_TTL_MS = 5 * 60 * 1000;

export const DEFAULT_OPENROUTER_MODEL = 'amazon/ergo-1.0';

const FEATURED_MODEL_RANKS: Array<[RegExp, number]> = [
  [/^amazon\/ergo-1\.0$/i, 1000],
  [/^openrouter\/free$/i, 995],
  [/^amazon\/ergo-1\.0:tee$/i, 980],
  [/^z-ai\/glm-5\.3:free$/i, 970],
  [/^nvidia\/nemotron-3-ultra-550b-a55b:free$/i, 965],
  [/^google\/gemma-4-31b-it:free$/i, 960],
  [/^anthropic\/claude-sonnet-4/i, 950],
  [/^anthropic\/claude-opus-4/i, 930],
  [/^openai\/gpt-4\.1$/i, 920],
  [/^openai\/gpt-5/i, 910],
  [/^nvidia\/nemotron-3\.5-super-vl:free$/i, 905],
  [/^google\/gemma-4-26b-a4b-it:free$/i, 900],
  [/^recursive\/flint-v1\.1:free$/i, 895],
  [/^deepseek\/deepseek-r1/i, 890],
  [/^deepseek\/deepseek-chat/i, 885],
  [/^google\/gemini-2\.5-pro/i, 880],
  [/^scaledown\/toolcall:free$/i, 875],
  [/^mistralai\/devstral/i, 870],
  [/:free$/i, 840],
];

const CURATED_FALLBACK_MODELS: OpenRouterModelInfo[] = [
  {
    id: 'amazon/ergo-1.0',
    name: 'Amazon Ergo',
    description: 'Amazon Ergo 1.0 (1M context, native tool calling & reasoning) on OpenRouter.',
    contextLength: 1_048_576,
    promptUsdPer1M: 1,
    completionUsdPer1M: 3,
    inputPricePerToken: 0.000001,
    outputPricePerToken: 0.000003,
    isFree: false,
    supportsTools: true,
    supportsReasoning: true,
    featuredRank: 1000,
  },
  {
    id: 'openrouter/free',
    name: 'Free Models Router',
    description:
      'OpenRouter Free Models Router (openrouter/free) — automatically routes to the best live free model ($0 spend).',
    contextLength: 200_000,
    promptUsdPer1M: 0,
    completionUsdPer1M: 0,
    inputPricePerToken: 0,
    outputPricePerToken: 0,
    isFree: true,
    supportsTools: true,
    supportsReasoning: true,
    featuredRank: 995,
  },
  {
    id: 'amazon/ergo-1.0:tee',
    name: 'Amazon Ergo (TEE)',
    description: 'Amazon Ergo 1.0 Confidential TEE endpoint with 1M context.',
    contextLength: 1_048_576,
    promptUsdPer1M: 0.6375,
    completionUsdPer1M: 1.9875,
    inputPricePerToken: 0.0000006375,
    outputPricePerToken: 0.0000019875,
    isFree: false,
    supportsTools: true,
    supportsReasoning: true,
    featuredRank: 980,
  },
  {
    id: 'z-ai/glm-5.3:free',
    name: 'Z.ai: GLM 5.3 (free)',
    description: 'Free 1M-context reasoning & tool-calling coding model ($0/token).',
    contextLength: 1_048_576,
    promptUsdPer1M: 0,
    completionUsdPer1M: 0,
    inputPricePerToken: 0,
    outputPricePerToken: 0,
    isFree: true,
    supportsTools: true,
    supportsReasoning: true,
    featuredRank: 970,
  },
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    name: 'NVIDIA: Nemotron 3 Ultra (free)',
    description: 'Free 550B Nemotron 3 Ultra model (1M context, tools supported).',
    contextLength: 1_000_000,
    promptUsdPer1M: 0,
    completionUsdPer1M: 0,
    inputPricePerToken: 0,
    outputPricePerToken: 0,
    isFree: true,
    supportsTools: true,
    supportsReasoning: true,
    featuredRank: 965,
  },
  {
    id: 'google/gemma-4-31b-it:free',
    name: 'Google: Gemma 4 31B (free)',
    description: 'Free Google Gemma 4 31B instruct & tool-calling tier ($0/token).',
    contextLength: 262_144,
    promptUsdPer1M: 0,
    completionUsdPer1M: 0,
    inputPricePerToken: 0,
    outputPricePerToken: 0,
    isFree: true,
    supportsTools: true,
    supportsReasoning: false,
    featuredRank: 960,
  },
  {
    id: 'nvidia/nemotron-3.5-super-vl:free',
    name: 'NVIDIA: Nemotron 3.5 Super VL (free)',
    description: 'Free 1M-context vision/text model with tool calling ($0/token).',
    contextLength: 1_000_000,
    promptUsdPer1M: 0,
    completionUsdPer1M: 0,
    inputPricePerToken: 0,
    outputPricePerToken: 0,
    isFree: true,
    supportsTools: true,
    supportsReasoning: true,
    featuredRank: 905,
  },
  {
    id: 'scaledown/toolcall:free',
    name: 'ScaleDown: Toolcall (free)',
    description: 'Free 1M-context coding & agentic tool-calling model ($0/token).',
    contextLength: 1_000_000,
    promptUsdPer1M: 0,
    completionUsdPer1M: 0,
    inputPricePerToken: 0,
    outputPricePerToken: 0,
    isFree: true,
    supportsTools: true,
    supportsReasoning: false,
    featuredRank: 875,
  },
];

let catalogCache: { expiresAtMs: number; models: OpenRouterModelInfo[] } | null = null;

export function getConfiguredOpenRouterKey(overrideKey?: string): string {
  const override = (overrideKey ?? '').trim();
  if (override) return override;
  return (process.env.OPENROUTER_API_KEY ?? '').trim();
}

export function isOpenRouterConfigured(overrideKey?: string): boolean {
  return Boolean(getConfiguredOpenRouterKey(overrideKey));
}

function computeFeaturedRank(id: string, isFree: boolean, supportsTools: boolean): number {
  for (const [pattern, score] of FEATURED_MODEL_RANKS) {
    if (pattern.test(id)) {
      return score + (supportsTools ? 15 : 0);
    }
  }
  return (isFree ? 700 : 100) + (supportsTools ? 50 : 0);
}

export function normalizeOpenRouterCatalogPayload(raw: unknown): OpenRouterModelInfo[] {
  const list = Array.isArray((raw as { data?: unknown })?.data)
    ? ((raw as { data: Array<Record<string, unknown>> }).data)
    : [];
  const normalized: OpenRouterModelInfo[] = [];

  for (const entry of list) {
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!id) continue;
    const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : id;
    const description =
      typeof entry.description === 'string' ? entry.description.trim().slice(0, 260) : undefined;
    const contextLength = Math.max(4096, Number(entry.context_length ?? 32768) || 32768);
    const pricing = (entry.pricing ?? {}) as {
      prompt?: string | number;
      completion?: string | number;
      request?: string | number;
    };
    const inputPricePerToken = Math.max(0, Number(pricing.prompt ?? 0) || 0);
    const outputPricePerToken = Math.max(0, Number(pricing.completion ?? 0) || 0);
    const isFree = isFreeOpenRouterPricing(
      pricing.prompt,
      pricing.completion,
      id,
      pricing.request,
    );
    const supported = Array.isArray(entry.supported_parameters)
      ? entry.supported_parameters.map((s) => String(s).toLowerCase())
      : [];
    const supportsTools = supported.includes('tools') || supported.includes('tool_choice');
    const supportsReasoning = supported.includes('reasoning') || supported.includes('include_reasoning');

    normalized.push({
      id,
      name,
      description,
      contextLength,
      promptUsdPer1M: Number((inputPricePerToken * 1_000_000).toFixed(4)),
      completionUsdPer1M: Number((outputPricePerToken * 1_000_000).toFixed(4)),
      inputPricePerToken,
      outputPricePerToken,
      isFree,
      supportsTools,
      supportsReasoning,
      featuredRank: computeFeaturedRank(id, isFree, supportsTools),
    });
  }

  return normalized.sort((a, b) => {
    if (b.featuredRank !== a.featuredRank) return b.featuredRank - a.featuredRank;
    return a.id.localeCompare(b.id);
  });
}

export async function fetchOpenRouterModelsCatalog(options?: {
  forceRefresh?: boolean;
}): Promise<OpenRouterModelInfo[]> {
  const now = Date.now();
  if (!options?.forceRefresh && catalogCache && now < catalogCache.expiresAtMs) {
    return catalogCache.models;
  }

  try {
    const res = await fetch(`${OPENROUTER_API_BASE}/models`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      return catalogCache?.models ?? CURATED_FALLBACK_MODELS;
    }
    const json = (await res.json()) as unknown;
    const models = normalizeOpenRouterCatalogPayload(json);
    if (models.length > 0) {
      catalogCache = { models, expiresAtMs: now + CATALOG_TTL_MS };
      return models;
    }
  } catch {
    // Return cached or curated fallback catalog when offline
  }

  return catalogCache?.models ?? CURATED_FALLBACK_MODELS;
}

export async function resolveOpenRouterModelInfo(modelId: string): Promise<OpenRouterModelInfo> {
  const target = (modelId || DEFAULT_OPENROUTER_MODEL).trim();
  const catalog = await fetchOpenRouterModelsCatalog();
  const exact = catalog.find((m) => m.id.toLowerCase() === target.toLowerCase());
  if (exact) return exact;

  const isFree = /^openrouter\/free$/i.test(target) || /:free\b/i.test(target);
  return {
    id: target,
    name: target,
    contextLength: 131_072,
    promptUsdPer1M: isFree ? 0 : 1,
    completionUsdPer1M: isFree ? 0 : 3,
    inputPricePerToken: isFree ? 0 : 0.000001,
    outputPricePerToken: isFree ? 0 : 0.000003,
    isFree,
    supportsTools: true,
    supportsReasoning: false,
    featuredRank: 0,
  };
}

export interface OpenRouterCreditsInfo {
  configured: boolean;
  label?: string;
  limitUsd: number | null;
  usageUsd: number | null;
  limitRemainingUsd: number | null;
  isFreeTier?: boolean;
  error?: string;
}

export async function fetchOpenRouterKeyCredits(overrideKey?: string): Promise<OpenRouterCreditsInfo> {
  const apiKey = getConfiguredOpenRouterKey(overrideKey);
  if (!apiKey) {
    return {
      configured: false,
      limitUsd: null,
      usageUsd: null,
      limitRemainingUsd: null,
    };
  }

  try {
    const res = await fetch(`${OPENROUTER_API_BASE}/key`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => ({}))) as {
      data?: {
        label?: string;
        limit?: number | null;
        usage?: number | null;
        limit_remaining?: number | null;
        is_free_tier?: boolean;
      };
      error?: { message?: string };
    };
    if (!res.ok) {
      return {
        configured: true,
        limitUsd: null,
        usageUsd: null,
        limitRemainingUsd: null,
        error: json?.error?.message || `OpenRouter /key HTTP ${res.status}`,
      };
    }
    const d = json.data ?? {};
    return {
      configured: true,
      label: typeof d.label === 'string' ? d.label : undefined,
      limitUsd: typeof d.limit === 'number' ? d.limit : null,
      usageUsd: typeof d.usage === 'number' ? d.usage : null,
      limitRemainingUsd: typeof d.limit_remaining === 'number' ? d.limit_remaining : null,
      isFreeTier: typeof d.is_free_tier === 'boolean' ? d.is_free_tier : undefined,
    };
  } catch (err) {
    return {
      configured: true,
      limitUsd: null,
      usageUsd: null,
      limitRemainingUsd: null,
      error: err instanceof Error ? err.message : 'Unable to reach OpenRouter.',
    };
  }
}

export interface OpenAiToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

function toJsonSchemaNode(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== 'object') return {};
  const src = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (src.type !== undefined) {
    out.type = String(src.type).toLowerCase();
  }
  if (typeof src.description === 'string') {
    out.description = src.description;
  }
  if (Array.isArray(src.enum)) {
    out.enum = src.enum;
  }
  if (Array.isArray(src.required)) {
    out.required = src.required;
  }
  if (src.items && typeof src.items === 'object') {
    out.items = toJsonSchemaNode(src.items);
  }
  if (src.properties && typeof src.properties === 'object') {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(src.properties as Record<string, unknown>)) {
      props[k] = toJsonSchemaNode(v);
    }
    out.properties = props;
  }
  return out;
}

/**
 * Converts Gemini FunctionDeclaration schemas into OpenAI/OpenRouter tool schemas cleanly.
 */
export function geminiDeclarationsToOpenAiTools(
  declarations: FunctionDeclaration[],
): OpenAiToolDefinition[] {
  return declarations.map((d) => ({
    type: 'function',
    function: {
      name: d.name ?? 'tool',
      description: d.description ?? '',
      parameters: d.parameters
        ? toJsonSchemaNode(d.parameters)
        : { type: 'object', properties: {} },
    },
  }));
}

export interface OpenRouterMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

export interface OpenRouterChatResult {
  modelUsed: string;
  content: string;
  thinking: string;
  toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }>;
  rawAssistantMessage: OpenRouterMessage;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  costUsd: number;
  costInr: number;
}

export async function invokeOpenRouterChat(params: {
  model?: string;
  messages: OpenRouterMessage[];
  tools?: OpenAiToolDefinition[];
  temperature?: number;
  maxTokens?: number;
  apiKeyOverride?: string;
  enforceBudget?: boolean;
  overrideMaxUsd?: number;
  signal?: AbortSignal;
}): Promise<OpenRouterChatResult> {
  const apiKey = getConfiguredOpenRouterKey(params.apiKeyOverride);
  if (!apiKey) {
    throw new Error(
      'OPENROUTER_API_KEY is not configured on the server. Add OPENROUTER_API_KEY in .env or Settings > Secrets.',
    );
  }

  const modelInfo = await resolveOpenRouterModelInfo(params.model || DEFAULT_OPENROUTER_MODEL);
  if (params.enforceBudget !== false) {
    assertWithinOpenRouterBudget({
      isFreeModel: modelInfo.isFree,
      overrideMaxUsd: params.overrideMaxUsd,
    });
  }

  const payload: Record<string, unknown> = {
    model: modelInfo.id,
    messages: params.messages,
    temperature: typeof params.temperature === 'number' ? params.temperature : 0.2,
    max_tokens: typeof params.maxTokens === 'number' ? params.maxTokens : 4096,
  };

  if (params.tools && params.tools.length > 0 && modelInfo.supportsTools) {
    payload.tools = params.tools;
    payload.tool_choice = 'auto';
  }

  const res = await fetch(`${OPENROUTER_API_BASE}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://www.agentkova.com',
      'X-Title': 'Agent Kova Code Studio',
    },
    body: JSON.stringify(payload),
    signal: params.signal ?? AbortSignal.timeout(55_000),
  });

  const rawText = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    throw new Error(`OpenRouter returned non-JSON (HTTP ${res.status}): ${rawText.slice(0, 220)}`);
  }

  if (!res.ok) {
    const errMsg =
      typeof (json.error as { message?: string } | undefined)?.message === 'string'
        ? (json.error as { message: string }).message
        : rawText.slice(0, 280);
    throw new Error(`OpenRouter (${modelInfo.id}) HTTP ${res.status}: ${errMsg}`);
  }

  const choice = Array.isArray(json.choices) ? (json.choices[0] as Record<string, unknown>) : undefined;
  const msg = (choice?.message ?? {}) as {
    content?: string | null;
    reasoning?: string | null;
    reasoning_content?: string | null;
    tool_calls?: Array<{
      id?: string;
      type?: string;
      function?: { name?: string; arguments?: string };
    }>;
  };

  const rawContent = typeof msg.content === 'string' ? msg.content : '';
  const { thinkingTrace: taggedThink, cleanText: cleanContent } = extractThinkBlocks(rawContent);
  const directReasoning =
    typeof msg.reasoning_content === 'string'
      ? msg.reasoning_content
      : typeof msg.reasoning === 'string'
        ? msg.reasoning
        : '';
  const thinking = [directReasoning.trim(), (taggedThink || '').trim()].filter(Boolean).join('\n\n');

  const parsedToolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
  const rawNativeToolCalls: NonNullable<OpenRouterMessage['tool_calls']> = [];

  if (Array.isArray(msg.tool_calls)) {
    msg.tool_calls.forEach((tc, idx) => {
      const name = tc.function?.name?.trim() || '';
      const rawArgs = tc.function?.arguments ?? '{}';
      if (!name) return;
      let argsObj: Record<string, unknown> = {};
      try {
        argsObj = (JSON.parse(rawArgs) as Record<string, unknown>) || {};
      } catch {
        argsObj = {};
      }
      const id = tc.id || `or_tc_${Date.now()}_${idx + 1}`;
      parsedToolCalls.push({ id, name, args: argsObj });
      rawNativeToolCalls.push({
        id,
        type: 'function',
        function: { name, arguments: typeof rawArgs === 'string' ? rawArgs : JSON.stringify(argsObj) },
      });
    });
  }

  let finalText = cleanContent;
  const allowedToolNames = new Set((params.tools ?? []).map((t) => t.function.name));
  if (parsedToolCalls.length === 0 && cleanContent && allowedToolNames.size > 0) {
    const fallback = parseFallbackToolCalls(cleanContent, allowedToolNames);
    if (fallback.toolCalls.length > 0) {
      finalText = fallback.remainingText;
      fallback.toolCalls.forEach((fc, idx) => {
        parsedToolCalls.push({
          id: fc.id || `or_fb_${Date.now()}_${idx + 1}`,
          name: fc.name,
          args: fc.args,
        });
      });
    }
  }

  const usage = (json.usage ?? {}) as {
    prompt_tokens?: number;
    completion_tokens?: number;
    completion_tokens_details?: { reasoning_tokens?: number };
    cost?: number;
  };
  const promptTokens = Math.max(0, Number(usage.prompt_tokens ?? 0) || 0);
  const completionTokens = Math.max(0, Number(usage.completion_tokens ?? 0) || 0);
  const reasoningTokens = Math.max(
    0,
    Number(usage.completion_tokens_details?.reasoning_tokens ?? 0) || 0,
  );
  const reportedCostUsd =
    typeof usage.cost === 'number' && Number.isFinite(usage.cost) && usage.cost >= 0
      ? usage.cost
      : undefined;

  const costUsd = estimateOpenRouterUsdCost({
    promptTokens,
    completionTokens,
    reasoningTokens,
    inputPricePerToken: modelInfo.inputPricePerToken,
    outputPricePerToken: modelInfo.outputPricePerToken,
    actualCostUsd: reportedCostUsd,
  });

  const recorded = recordOpenRouterUsage({
    model: modelInfo.id,
    promptTokens,
    completionTokens,
    reasoningTokens,
    inputPricePerToken: modelInfo.inputPricePerToken,
    outputPricePerToken: modelInfo.outputPricePerToken,
    actualCostUsd: reportedCostUsd,
  });

  const modelUsed =
    typeof json.model === 'string' && json.model.trim() ? json.model.trim() : modelInfo.id;

  return {
    modelUsed,
    content: finalText.trim(),
    thinking,
    toolCalls: parsedToolCalls,
    rawAssistantMessage: {
      role: 'assistant',
      content: msg.content ?? (rawNativeToolCalls.length > 0 ? null : finalText),
      ...(rawNativeToolCalls.length > 0 ? { tool_calls: rawNativeToolCalls } : {}),
    },
    promptTokens,
    completionTokens,
    reasoningTokens,
    costUsd,
    costInr: recorded.lastCostInr,
  };
}
