import type {
  ExecutionMode,
  LlmRuntimeConfig,
  ThinkingDepth,
  WebSearchMode,
} from './types';

export const DEPTH_LABEL_MAP: Record<ThinkingDepth, string> = {
  LOW: 'Fast',
  MEDIUM: 'Balanced',
  HIGH: 'Deep',
  XHIGH: 'Max',
};

export const EXECUTION_LABEL_MAP: Record<ExecutionMode, string> = {
  standard: 'Standard',
  auto_decision: 'Auto Router',
  harness: 'Harness²',
};

export const WEB_SEARCH_LABEL_MAP: Record<WebSearchMode, string> = {
  off: 'Web Off',
  live: 'Live Web',
  deep: 'Deep Web',
};

export function formatMissionControlsLabel(params: {
  executionMode: ExecutionMode;
  thinkingLevel: ThinkingDepth;
  webSearchMode: WebSearchMode;
}): string {
  const modeLabel =
    params.executionMode === 'standard'
      ? null
      : EXECUTION_LABEL_MAP[params.executionMode];
  const depthLabel = DEPTH_LABEL_MAP[params.thinkingLevel];
  const webLabel =
    params.webSearchMode === 'deep'
      ? 'Deep Web'
      : params.webSearchMode === 'live'
        ? 'Web'
        : null;

  return [modeLabel, depthLabel, webLabel].filter(Boolean).join(' · ') || 'Balanced';
}

export function formatCompactModelChip(
  llmConfig: LlmRuntimeConfig,
  localLlmStatus: 'idle' | 'checking' | 'connected' | 'no_models' | 'offline',
): { label: string; tone: 'cloud' | 'ready' | 'warn' } {
  if (llmConfig.engine !== 'local_llm') {
    return { label: 'Gemini 4', tone: 'cloud' };
  }
  if (localLlmStatus === 'no_models') {
    return {
      label: llmConfig.provider === 'ollama' ? 'Ollama · No model' : 'Local · No model',
      tone: 'warn',
    };
  }
  const shortModel = llmConfig.model?.trim() || 'Local LLM';
  return {
    label: localLlmStatus === 'offline' ? `${shortModel} (Offline)` : shortModel,
    tone: localLlmStatus === 'offline' ? 'warn' : 'ready',
  };
}
