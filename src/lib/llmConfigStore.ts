import { DEFAULT_LLM_RUNTIME_CONFIG } from './localLlm.ts';
import type { LlmRuntimeConfig } from './types.ts';

const LLM_CONFIG_STORAGE_KEY = 'kova_llm_runtime_v1';

// In-memory only optional bearer token for custom local servers (never written to localStorage).
let ephemeralLocalAuthToken = '';

// In-memory only optional API key override for Hugging Face / NVIDIA NIM / OpenRouter (never written to localStorage).
let ephemeralCloudOpenSessionKey = '';

export function getLocalAuthToken(): string {
  return ephemeralLocalAuthToken;
}

export function setLocalAuthToken(token: string): void {
  ephemeralLocalAuthToken = token.trim();
}

export function getCloudOpenSessionKey(): string {
  return ephemeralCloudOpenSessionKey;
}

export function setCloudOpenSessionKey(token: string): void {
  ephemeralCloudOpenSessionKey = token.trim();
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
