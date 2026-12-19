import {
  formatAutoRouteBadge,
  isFreeAutoRouteAlias,
} from './freeModelRouter.ts';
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

function formatHumanModelName(rawModel: string): string {
  const cleaned = rawModel
    .trim()
    .replace(/^nvidia\/(NVIDIA-)?/i, '')
    .replace(/^openrouter\//i, '')
    .replace(/^amazon\//i, '')
    .replace(/^meta-llama\//i, '')
    .replace(/^google\//i, '')
    .replace(/^z-ai\//i, '')
    .replace(/:free$/i, ' Free');

  if (/^nemotron-3\.5-super/i.test(cleaned)) return 'Nemotron 3.5 Super';
  if (/^nemotron-3\.5-lightning/i.test(cleaned)) return 'Nemotron 3.5 Lite';
  if (/^nemotron-3-ultra/i.test(cleaned)) return 'Nemotron 3 Ultra';
  if (/^nemotron-3-nano/i.test(cleaned)) return 'Nemotron 3 Nano';
  if (/^ergo-1\.0/i.test(cleaned)) return 'Ergo 1.0';
  if (/^free$/i.test(cleaned)) return 'Auto Free';
  if (/^llama-3\.3-70b/i.test(cleaned)) return 'Llama 3.3 70B';
  if (/^gemma-4-31b/i.test(cleaned)) return 'Gemma 4 31B';
  if (/^glm-5\.3/i.test(cleaned)) return 'GLM 5.3';

  if (cleaned.length <= 22) return cleaned;
  const wordTrimmed = cleaned.slice(0, 21).replace(/[-_\s/]+[^-_\s/]*$/, '');
  return `${wordTrimmed || cleaned.slice(0, 20)}…`;
}

export function formatModelAttributionLabel(modelUsed: string): string {
  const trimmed = modelUsed.trim();
  if (!trimmed) return 'Gemini 4';
  if (isFreeAutoRouteAlias(trimmed)) {
    return formatAutoRouteBadge(trimmed) ?? 'Auto · Free';
  }
  if (/^gemini-/i.test(trimmed)) {
    if (/pro/i.test(trimmed)) return 'Gemini Pro';
    if (/flash/i.test(trimmed)) return 'Gemini Flash';
    return 'Gemini 4';
  }
  return formatHumanModelName(trimmed);
}

export function formatCompactModelChip(
  llmConfig: LlmRuntimeConfig,
  localLlmStatus: 'idle' | 'checking' | 'connected' | 'no_models' | 'offline',
): { label: string; tone: 'cloud' | 'ready' | 'warn' } {
  if (llmConfig.engine === 'cloud_open') {
    const rawModel = llmConfig.cloudModel?.trim() || 'Nemotron-3.5-Super-VL';
    if (isFreeAutoRouteAlias(rawModel)) {
      return { label: formatAutoRouteBadge(rawModel) ?? 'Auto · Free', tone: 'cloud' };
    }
    const provPrefix =
      llmConfig.cloudProvider === 'nvidia'
        ? 'NIM'
        : llmConfig.cloudProvider === 'openrouter'
          ? 'OpenRouter'
          : llmConfig.cloudProvider === 'groq'
            ? 'Groq'
            : 'HF';
    const shortName = formatHumanModelName(rawModel);
    return { label: `${provPrefix} · ${shortName}`, tone: 'cloud' };
  }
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
