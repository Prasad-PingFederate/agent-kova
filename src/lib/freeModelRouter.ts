import type { CloudOpenProviderId } from './types.ts';

export type FreeAutoRouteAlias =
  | 'auto/free'
  | 'auto/coding:free'
  | 'auto/reasoning:free'
  | 'auto/chat:free';

export interface FreeRouteDescriptor {
  id: FreeAutoRouteAlias;
  name: string;
  shortLabel: string;
  description: string;
  taskKind: 'general' | 'coding' | 'reasoning' | 'chat';
}

export interface FreeRouterCandidate {
  provider: CloudOpenProviderId;
  model: string;
  label: string;
  strengths: Array<'general' | 'coding' | 'reasoning' | 'chat'>;
  priority: number;
  contextLength: number;
}

export interface ModelHealthEntry {
  key: string;
  provider: CloudOpenProviderId;
  model: string;
  successCount: number;
  failureCount: number;
  rateLimitCount: number;
  avgLatencyMs: number | null;
  cooldownUntilMs: number;
  lastError?: string;
  lastUsedAt?: string;
}

export const FREE_AUTO_ROUTES: FreeRouteDescriptor[] = [
  {
    id: 'auto/coding:free',
    name: 'Auto Coding (Free)',
    shortLabel: 'Auto · Coding',
    description:
      'Routes to the best available free coding model and automatically falls back on rate limits or capacity errors.',
    taskKind: 'coding',
  },
  {
    id: 'auto/reasoning:free',
    name: 'Auto Reasoning (Free)',
    shortLabel: 'Auto · Reasoning',
    description:
      'Routes to the strongest free reasoning and planning model with automatic cross-provider failover.',
    taskKind: 'reasoning',
  },
  {
    id: 'auto/chat:free',
    name: 'Auto Chat (Free)',
    shortLabel: 'Auto · Chat',
    description:
      'Routes to the fastest healthy free conversational model for low-latency replies.',
    taskKind: 'chat',
  },
  {
    id: 'auto/free',
    name: 'Auto Free',
    shortLabel: 'Auto · Free',
    description:
      'Balanced zero-cost router across configured open-weight cloud providers with automatic failover.',
    taskKind: 'general',
  },
];

export const FREE_ROUTER_CANDIDATE_POOL: FreeRouterCandidate[] = [
  // Coding-first strong open models across all 4 supported providers
  {
    provider: 'nvidia',
    model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    label: 'NVIDIA Nemotron 3.5 Super VL 120B',
    strengths: ['coding', 'reasoning', 'general'],
    priority: 100,
    contextLength: 131072,
  },
  {
    provider: 'huggingface',
    model: 'Qwen/Qwen2.5-Coder-32B-Instruct',
    label: 'Qwen 2.5 Coder 32B Instruct',
    strengths: ['coding', 'general'],
    priority: 98,
    contextLength: 32768,
  },
  {
    provider: 'openrouter',
    model: 'openrouter/free',
    label: 'OpenRouter Auto Free',
    strengths: ['general', 'coding', 'chat'],
    priority: 92,
    contextLength: 131072,
  },
  {
    provider: 'openrouter',
    model: 'nvidia/nemotron-3-super-120b-a12b:free',
    label: 'Nemotron 3 Super 120B (OpenRouter Free)',
    strengths: ['coding', 'reasoning', 'general'],
    priority: 95,
    contextLength: 131072,
  },
  {
    provider: 'groq',
    model: 'llama-3.3-70b-versatile',
    label: 'Llama 3.3 70B Versatile (Groq)',
    strengths: ['chat', 'general', 'coding'],
    priority: 94,
    contextLength: 131072,
  },
  {
    provider: 'nvidia',
    model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    label: 'NVIDIA Nemotron 3.5 Lightning 30B',
    strengths: ['chat', 'coding', 'general'],
    priority: 91,
    contextLength: 131072,
  },
  {
    provider: 'huggingface',
    model: 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16',
    label: 'Nemotron 3.5 Super VL 120B (HF)',
    strengths: ['reasoning', 'general', 'coding'],
    priority: 96,
    contextLength: 131072,
  },
  {
    provider: 'nvidia',
    model: 'nvidia/nemotron-3-ultra-550b-a55b',
    label: 'NVIDIA Nemotron 3 Ultra 550B',
    strengths: ['reasoning', 'coding'],
    priority: 97,
    contextLength: 131072,
  },
  {
    provider: 'huggingface',
    model: 'nvidia/NVIDIA-Nemotron-3-Super-120B-A12B',
    label: 'Nemotron 3 Super 120B (HF)',
    strengths: ['chat', 'general', 'reasoning'],
    priority: 89,
    contextLength: 262144,
  },
  {
    provider: 'openrouter',
    model: 'nvidia/nemotron-nano-9b-v2:free',
    label: 'Nemotron Nano 9B v2 (OpenRouter Free)',
    strengths: ['chat', 'general'],
    priority: 84,
    contextLength: 131072,
  },
];

export function isFreeAutoRouteAlias(modelId: string): modelId is FreeAutoRouteAlias {
  const normalized = modelId.trim().toLowerCase();
  return (
    normalized === 'auto/free' ||
    normalized === 'auto/coding:free' ||
    normalized === 'auto/reasoning:free' ||
    normalized === 'auto/chat:free' ||
    normalized === 'auto'
  );
}

export function normalizeFreeAutoAlias(modelId: string): FreeAutoRouteAlias {
  const normalized = modelId.trim().toLowerCase();
  if (normalized === 'auto/coding:free') return 'auto/coding:free';
  if (normalized === 'auto/reasoning:free') return 'auto/reasoning:free';
  if (normalized === 'auto/chat:free') return 'auto/chat:free';
  return 'auto/free';
}

export function candidateHealthKey(provider: CloudOpenProviderId, model: string): string {
  return `${provider}:${model}`;
}

export function isRetryableFallbackStatus(status: number): boolean {
  return status === 404 || status === 408 || status === 429 || (status >= 500 && status <= 599);
}

export function computeCooldownMs(status: number, retryAfterSec?: number): number {
  if (typeof retryAfterSec === 'number' && Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
    return Math.min(Math.max(Math.round(retryAfterSec * 1000), 10_000), 300_000);
  }
  if (status === 429) return 60_000;
  if (status === 404) return 180_000;
  if (status >= 500) return 30_000;
  return 15_000;
}

/**
 * Pure deterministic fallback chain builder:
 * 1. Filters to actually configured providers.
 * 2. Boosts models matching the alias's task strength (coding / reasoning / chat / general).
 * 3. Demotes models currently in cooldown (still kept at the tail as last-resort fallback).
 */
export function buildFreeRouteFallbackChain(options: {
  alias: FreeAutoRouteAlias;
  configuredProviders: Partial<Record<CloudOpenProviderId, boolean>>;
  healthByKey?: Record<string, ModelHealthEntry>;
  nowMs?: number;
  pool?: FreeRouterCandidate[];
}): FreeRouterCandidate[] {
  const {
    alias,
    configuredProviders,
    healthByKey = {},
    nowMs = Date.now(),
    pool = FREE_ROUTER_CANDIDATE_POOL,
  } = options;

  const descriptor =
    FREE_AUTO_ROUTES.find((r) => r.id === alias) ?? FREE_AUTO_ROUTES[FREE_AUTO_ROUTES.length - 1];

  const available = pool.filter((candidate) => Boolean(configuredProviders[candidate.provider]));

  return [...available].sort((a, b) => {
    const aHealth = healthByKey[candidateHealthKey(a.provider, a.model)];
    const bHealth = healthByKey[candidateHealthKey(b.provider, b.model)];
    const aCooling = Boolean(aHealth && aHealth.cooldownUntilMs > nowMs);
    const bCooling = Boolean(bHealth && bHealth.cooldownUntilMs > nowMs);
    if (aCooling !== bCooling) return aCooling ? 1 : -1;

    const aStrength = a.strengths.indexOf(descriptor.taskKind);
    const bStrength = b.strengths.indexOf(descriptor.taskKind);
    const aScore = a.priority + (aStrength === 0 ? 30 : aStrength > 0 ? 12 : 0);
    const bScore = b.priority + (bStrength === 0 ? 30 : bStrength > 0 ? 12 : 0);
    return bScore - aScore;
  });
}

export function formatAutoRouteBadge(modelId: string): string | null {
  const normalized = modelId.trim().toLowerCase();
  const match = FREE_AUTO_ROUTES.find((r) => r.id === normalized);
  return match ? match.shortLabel : normalized === 'auto' ? 'Auto · Free' : null;
}
