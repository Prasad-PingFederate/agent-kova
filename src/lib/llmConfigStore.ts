import { DEFAULT_LLM_RUNTIME_CONFIG } from './localLlm.ts';
import type { LlmRuntimeConfig } from './types.ts';

const LLM_CONFIG_STORAGE_KEY = 'kova_llm_runtime_v1';

// In-memory only optional bearer tokens (never written to localStorage).
let ephemeralLocalAuthToken = '';
let ephemeralOpenRouterApiKey = '';

export function getLocalAuthToken(): string {
  return ephemeralLocalAuthToken;
}

export function setLocalAuthToken(token: string): void {
  ephemeralLocalAuthToken = token.trim();
}

export function getOpenRouterSessionKey(): string {
  return ephemeralOpenRouterApiKey;
}

export function setOpenRouterSessionKey(key: string): void {
  ephemeralOpenRouterApiKey = key.trim();
}

export function buildOpenRouterRequestHeaders(extraHeaders?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extraHeaders ?? {}) };
  if (ephemeralOpenRouterApiKey) {
    headers['X-OpenRouter-Key'] = ephemeralOpenRouterApiKey;
  }
  return headers;
}

export function loadLlmRuntimeConfig(): LlmRuntimeConfig {
  if (typeof window === 'undefined') return DEFAULT_LLM_RUNTIME_CONFIG;
  try {
    const raw = window.localStorage.getItem(LLM_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_LLM_RUNTIME_CONFIG;
    const parsed = JSON.parse(raw) as Partial<LlmRuntimeConfig>;
    return {
      ...DEFAULT_LLM_RUNTIME_CONFIG,
      ...parsed,
      discoveredModels: Array.isArray(parsed.discoveredModels) ? parsed.discoveredModels : [],
    };
  } catch {
    return DEFAULT_LLM_RUNTIME_CONFIG;
  }
}

export function saveLlmRuntimeConfig(config: LlmRuntimeConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LLM_CONFIG_STORAGE_KEY, JSON.stringify(config));
    window.dispatchEvent(new CustomEvent('kova:llm-config-changed', { detail: config }));
  } catch {
    // Ignore storage quota errors
  }
}
