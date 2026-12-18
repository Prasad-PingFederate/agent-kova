import type { CloudOpenProviderId } from './types.ts';

export type CloudModelModality =
  | 'text'
  | 'vision-language'
  | 'embedding'
  | 'audio'
  | 'decision';

export interface CloudOpenProviderSpec {
  id: CloudOpenProviderId;
  name: string;
  shortName: string;
  envVar: 'HF_TOKEN' | 'NVIDIA_API_KEY' | 'OPENROUTER_API_KEY' | 'GROQ_API_KEY';
  baseUrl: string;
  modelsUrl: string;
  chatCompletionsUrl: string;
  allowedHost: string;
  defaultModel: string;
  keySetupUrl: string;
  catalogUrl: string;
  freeTierHint: string;
}

export interface CuratedCloudModel {
  id: string;
  name: string;
  provider: CloudOpenProviderId;
  family: string;
  modality: CloudModelModality;
  isFreeTier: boolean;
  isNvidia: boolean;
  inferenceReady?: boolean;
  badge: string;
  contextLength?: number;
  description: string;
  supportsChat: boolean;
  likes?: number;
  downloads?: number;
}

export const CLOUD_OPEN_PROVIDERS: CloudOpenProviderSpec[] = [
  {
    id: 'huggingface',
    name: 'Hugging Face Inference Router',
    shortName: 'Hugging Face',
    envVar: 'HF_TOKEN',
    baseUrl: 'https://router.huggingface.co/v1',
    modelsUrl: 'https://router.huggingface.co/v1/models',
    chatCompletionsUrl: 'https://router.huggingface.co/v1/chat/completions',
    allowedHost: 'router.huggingface.co',
    defaultModel: 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16',
    keySetupUrl: 'https://huggingface.co/settings/tokens',
    catalogUrl: 'https://huggingface.co/collections/nvidia/nvidia-nemotron-v3',
    freeTierHint:
      'Uses your server HF_TOKEN (make sure "Make calls to Inference Providers" is enabled) against router.huggingface.co.',
  },
  {
    id: 'nvidia',
    name: 'NVIDIA NIM Free API',
    shortName: 'NVIDIA NIM',
    envVar: 'NVIDIA_API_KEY',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    modelsUrl: 'https://integrate.api.nvidia.com/v1/models',
    chatCompletionsUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
    allowedHost: 'integrate.api.nvidia.com',
    defaultModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    keySetupUrl: 'https://build.nvidia.com/',
    catalogUrl: 'https://build.nvidia.com/models',
    freeTierHint:
      'Official NVIDIA NIM serverless endpoint using NVIDIA_API_KEY (nvapi-…) for Nemotron 3.5 / v3, Qwen 4, Kimi K3.1 & Cosmos.',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter Free Tier',
    shortName: 'OpenRouter Free',
    envVar: 'OPENROUTER_API_KEY',
    baseUrl: 'https://openrouter.ai/api/v1',
    modelsUrl: 'https://openrouter.ai/api/v1/models',
    chatCompletionsUrl: 'https://openrouter.ai/api/v1/chat/completions',
    allowedHost: 'openrouter.ai',
    defaultModel: 'nvidia/nemotron-3-super-120b-a12b:free',
    keySetupUrl: 'https://openrouter.ai/settings/keys',
    catalogUrl: 'https://openrouter.ai/models?q=nvidia%20free',
    freeTierHint:
      'Routes NVIDIA :free models (Nemotron 3 Super 120B, Nemotron Nano 9B v2, Llama 3.1 Nemotron 70B) at $0 cost.',
  },
  {
    id: 'groq',
    name: 'Groq Free Tier',
    shortName: 'Groq Cloud',
    envVar: 'GROQ_API_KEY',
    baseUrl: 'https://api.groq.com/openai/v1',
    modelsUrl: 'https://api.groq.com/openai/v1/models',
    chatCompletionsUrl: 'https://api.groq.com/openai/v1/chat/completions',
    allowedHost: 'api.groq.com',
    defaultModel: 'llama-3.3-70b-versatile',
    keySetupUrl: 'https://console.groq.com/keys',
    catalogUrl: 'https://console.groq.com/docs/models',
    freeTierHint: 'Ultra-fast free-tier LPU inference via GROQ_API_KEY.',
  },
];

export const CURATED_NVIDIA_AND_FREE_MODELS: CuratedCloudModel[] = [
  // ── Hugging Face Inference & Hub NVIDIA Nemotron 3.5 / v3 Collection ──
  {
    id: 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16',
    name: 'NVIDIA Nemotron 3.5 Super VL (120B-A12B BF16)',
    provider: 'huggingface',
    family: 'nemotron-3.5',
    modality: 'vision-language',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: true,
    badge: 'Nemotron 3.5 · Vision + Text',
    contextLength: 131072,
    description:
      'Flagship multimodal NVIDIA Nemotron 3.5 120B MoE (12B active) for reasoning, coding, and vision-language tasks.',
    supportsChat: true,
  },
  {
    id: 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4',
    name: 'NVIDIA Nemotron 3.5 Super VL (120B-A12B NVFP4)',
    provider: 'huggingface',
    family: 'nemotron-3.5',
    modality: 'vision-language',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: true,
    badge: 'Nemotron 3.5 · NVFP4',
    contextLength: 131072,
    description: 'High-throughput NVFP4 quantized Nemotron 3.5 Super VL MoE checkpoint.',
    supportsChat: true,
  },
  {
    id: 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-Base-BF16',
    name: 'NVIDIA Nemotron 3.5 Super VL Base (120B-A12B)',
    provider: 'huggingface',
    family: 'nemotron-3.5',
    modality: 'vision-language',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: false,
    badge: 'Nemotron 3.5 · Base',
    contextLength: 131072,
    description: 'Base pretrained Nemotron 3.5 Super VL 120B-A12B checkpoint on Hugging Face.',
    supportsChat: true,
  },
  {
    id: 'nvidia/NVIDIA-Nemotron-3-Super-120B-A12B',
    name: 'NVIDIA Nemotron 3 Super (120B-A12B)',
    provider: 'huggingface',
    family: 'nemotron-3',
    modality: 'text',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: true,
    badge: 'Nemotron 3 · Agentic',
    contextLength: 262144,
    description:
      'Hybrid Mamba-Transformer 120B MoE (12B active) built for multi-step agentic coding and complex reasoning.',
    supportsChat: true,
  },
  {
    id: 'nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B',
    name: 'NVIDIA Nemotron 3 Nano (30B-A3B)',
    provider: 'huggingface',
    family: 'nemotron-3',
    modality: 'text',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: true,
    badge: 'Nemotron 3 · Fast MoE',
    contextLength: 262144,
    description: '30B MoE with 3.5B active parameters for fast coding, tool calling, and math.',
    supportsChat: true,
  },
  {
    id: 'nvidia/NVIDIA-Nemotron-Nano-9B-v2',
    name: 'NVIDIA Nemotron Nano 9B v2',
    provider: 'huggingface',
    family: 'nemotron-3',
    modality: 'text',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: true,
    badge: 'Nano 9B v2',
    contextLength: 131072,
    description: 'Compact reasoning + non-reasoning switchable NVIDIA Nemotron 9B model.',
    supportsChat: true,
  },
  {
    id: 'nvidia/Llama-3.3-Nemotron-Super-49B-v1_5',
    name: 'Llama 3.3 Nemotron Super 49B v1.5',
    provider: 'huggingface',
    family: 'nemotron-llama',
    modality: 'text',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: true,
    badge: 'Super 49B',
    contextLength: 131072,
    description: 'High-accuracy NVIDIA post-trained 49B reasoning & instruction model.',
    supportsChat: true,
  },
  {
    id: 'nvidia/Llama-3.1-Nemotron-70B-Instruct-HF',
    name: 'Llama 3.1 Nemotron 70B Instruct',
    provider: 'huggingface',
    family: 'nemotron-llama',
    modality: 'text',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: true,
    badge: 'Nemotron 70B',
    contextLength: 131072,
    description: 'NVIDIA RLHF-tuned 70B instruct model widely served across HF inference providers.',
    supportsChat: true,
  },
  {
    id: 'nvidia/Llama-3.1-Nemotron-Ultra-253B-v1',
    name: 'Llama 3.1 Nemotron Ultra 253B v1',
    provider: 'huggingface',
    family: 'nemotron-llama',
    modality: 'text',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: true,
    badge: 'Ultra 253B',
    contextLength: 131072,
    description: 'NVIDIA frontier 253B reasoning & scientific engineering model.',
    supportsChat: true,
  },
  {
    id: 'nvidia/NVIDIA-Nemotron-3.5-Decision-8B-BF16',
    name: 'NVIDIA Nemotron 3.5 Decision 8B',
    provider: 'huggingface',
    family: 'nemotron-3.5',
    modality: 'decision',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: false,
    badge: 'Decision 8B',
    contextLength: 32768,
    description: 'Calibrated agentic decision & classification checkpoint from Nemotron 3.5.',
    supportsChat: true,
  },
  {
    id: 'nvidia/NVIDIA-Nemotron-3.5-Embed-1B-v1',
    name: 'NVIDIA Nemotron 3.5 Retriever Embed 1B',
    provider: 'huggingface',
    family: 'retriever',
    modality: 'embedding',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: false,
    badge: 'Embedding Only',
    contextLength: 8192,
    description: 'Dense embedding model for RAG retrieval (use embeddings endpoint, not chat).',
    supportsChat: false,
  },
  {
    id: 'Qwen/Qwen2.5-Coder-32B-Instruct',
    name: 'Qwen 2.5 Coder 32B Instruct (HF Router)',
    provider: 'huggingface',
    family: 'open-free',
    modality: 'text',
    isFreeTier: true,
    isNvidia: false,
    inferenceReady: true,
    badge: 'HF Router · Coding',
    contextLength: 32768,
    description: 'Open-weights coding powerhouse served on Hugging Face Inference Providers.',
    supportsChat: true,
  },

  // ── NVIDIA NIM Free Serverless API (integrate.api.nvidia.com) ──
  {
    id: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    name: 'NVIDIA Nemotron 3.5 Super VL 120B (NIM)',
    provider: 'nvidia',
    family: 'nemotron-3.5',
    modality: 'vision-language',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: true,
    badge: 'NIM Free · Flagship VL',
    contextLength: 131072,
    description: 'Flagship multimodal Nemotron 3.5 Super VL 120B-A12B live on NVIDIA NIM.',
    supportsChat: true,
  },
  {
    id: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    name: 'NVIDIA Nemotron 3.5 Lightning 30B (NIM)',
    provider: 'nvidia',
    family: 'nemotron-3.5',
    modality: 'text',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: true,
    badge: 'NIM Free · Fast MoE',
    contextLength: 131072,
    description: 'High-speed NVIDIA Nemotron 3.5 Lightning 30B-A3B hosted on NVIDIA NIM.',
    supportsChat: true,
  },
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b',
    name: 'NVIDIA Nemotron 3 Ultra 550B (NIM)',
    provider: 'nvidia',
    family: 'nemotron-3',
    modality: 'text',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: true,
    badge: 'NIM Free · 550B Ultra',
    contextLength: 262144,
    description: 'Frontier 550B MoE (55B active) NVIDIA Nemotron 3 Ultra on build.nvidia.com.',
    supportsChat: true,
  },
  {
    id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    name: 'NVIDIA Nemotron 3 Nano Omni Reasoning (NIM)',
    provider: 'nvidia',
    family: 'nemotron-3',
    modality: 'text',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: true,
    badge: 'NIM Free · Reasoning',
    contextLength: 131072,
    description: 'Multimodal reasoning NVIDIA Nemotron 3 Nano Omni 30B-A3B on NVIDIA NIM.',
    supportsChat: true,
  },
  {
    id: 'nvidia/nemotron-3.5-bolt-e4b',
    name: 'NVIDIA Nemotron 3.5 Bolt E4B (NIM)',
    provider: 'nvidia',
    family: 'nemotron-3.5',
    modality: 'text',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: true,
    badge: 'NIM Free · Ultra-Fast',
    contextLength: 131072,
    description: 'Ultra-low-latency NVIDIA Nemotron 3.5 Bolt E4B on build.nvidia.com.',
    supportsChat: true,
  },
  {
    id: 'nvidia/cosmos-reason2-8b',
    name: 'NVIDIA Cosmos Reason 2 8B (NIM)',
    provider: 'nvidia',
    family: 'nemotron-3',
    modality: 'vision-language',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: true,
    badge: 'NIM Free · Physical AI',
    contextLength: 131072,
    description: 'NVIDIA Cosmos Reason 2 multimodal spatial reasoning model on NIM.',
    supportsChat: true,
  },
  {
    id: 'qwen/qwen4-35b-a3b',
    name: 'Qwen 4 35B-A3B (NIM Free · 1M Context)',
    provider: 'nvidia',
    family: 'open-free',
    modality: 'vision-language',
    isFreeTier: true,
    isNvidia: false,
    inferenceReady: true,
    badge: 'NIM Free · Tools + 1M',
    contextLength: 1048576,
    description: '1M-context multimodal & tool-calling Qwen 4 hosted free on NVIDIA NIM.',
    supportsChat: true,
  },
  {
    id: 'moonshotai/kimi-k3.1-pro',
    name: 'Kimi K3.1 Pro (NIM Free · 1M Context)',
    provider: 'nvidia',
    family: 'open-free',
    modality: 'vision-language',
    isFreeTier: true,
    isNvidia: false,
    inferenceReady: true,
    badge: 'NIM Free · Tools + 1M',
    contextLength: 1048576,
    description: '1M-context reasoning & coding model hosted free on NVIDIA NIM.',
    supportsChat: true,
  },

  // ── OpenRouter Free NVIDIA Models ──
  {
    id: 'nvidia/nemotron-3-super-120b-a12b:free',
    name: 'NVIDIA Nemotron 3 Super 120B (Free)',
    provider: 'openrouter',
    family: 'nemotron-3',
    modality: 'text',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: true,
    badge: '$0 Free Tier',
    contextLength: 262144,
    description: 'Zero-cost NVIDIA Nemotron 3 Super 120B MoE on OpenRouter.',
    supportsChat: true,
  },
  {
    id: 'nvidia/nemotron-nano-9b-v2:free',
    name: 'NVIDIA Nemotron Nano 9B v2 (Free)',
    provider: 'openrouter',
    family: 'nemotron-3',
    modality: 'text',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: true,
    badge: '$0 Free Tier',
    contextLength: 128000,
    description: 'Zero-cost fast NVIDIA Nemotron Nano 9B v2 on OpenRouter.',
    supportsChat: true,
  },
  {
    id: 'nvidia/llama-3.1-nemotron-70b-instruct:free',
    name: 'Llama 3.1 Nemotron 70B Instruct (Free)',
    provider: 'openrouter',
    family: 'nemotron-llama',
    modality: 'text',
    isFreeTier: true,
    isNvidia: true,
    inferenceReady: true,
    badge: '$0 Free Tier',
    contextLength: 131072,
    description: 'Zero-cost NVIDIA Nemotron 70B on OpenRouter.',
    supportsChat: true,
  },
  {
    id: 'qwen/qwen3-coder:free',
    name: 'Qwen 3 Coder (Free)',
    provider: 'openrouter',
    family: 'open-free',
    modality: 'text',
    isFreeTier: true,
    isNvidia: false,
    inferenceReady: true,
    badge: '$0 Free · Coding',
    contextLength: 262144,
    description: 'Free agentic coding model on OpenRouter.',
    supportsChat: true,
  },

  // ── Groq Cloud Free Tier ──
  {
    id: 'llama-3.3-70b-versatile',
    name: 'Llama 3.3 70B Versatile (Groq Free)',
    provider: 'groq',
    family: 'open-free',
    modality: 'text',
    isFreeTier: true,
    isNvidia: false,
    inferenceReady: true,
    badge: 'Groq Free · Ultra-Fast',
    contextLength: 131072,
    description: 'High-speed LPU inference on Groq free tier.',
    supportsChat: true,
  },
  {
    id: 'deepseek-r1-distill-llama-70b',
    name: 'DeepSeek R1 Distill Llama 70B (Groq Free)',
    provider: 'groq',
    family: 'open-free',
    modality: 'text',
    isFreeTier: true,
    isNvidia: false,
    inferenceReady: true,
    badge: 'Groq Free · Reasoning',
    contextLength: 131072,
    description: 'Fast reasoning distillation running on Groq LPUs.',
    supportsChat: true,
  },
];

export function getCloudOpenProviderSpec(provider?: CloudOpenProviderId): CloudOpenProviderSpec {
  return (
    CLOUD_OPEN_PROVIDERS.find((p) => p.id === provider) ?? CLOUD_OPEN_PROVIDERS[0]
  );
}

export function getDefaultCloudModel(provider: CloudOpenProviderId): string {
  return getCloudOpenProviderSpec(provider).defaultModel;
}

/**
 * Infers cloud provider from well-known API key prefixes (`nvapi-`, `hf_`, `sk-or-`, `gsk_`).
 */
export function detectCloudProviderFromApiKey(rawKey: string): CloudOpenProviderId | null {
  const key = rawKey.trim();
  if (!key) return null;
  if (key.startsWith('nvapi-')) return 'nvidia';
  if (key.startsWith('hf_')) return 'huggingface';
  if (key.startsWith('sk-or-')) return 'openrouter';
  if (key.startsWith('gsk_')) return 'groq';
  return null;
}

/**
 * Maps a Hugging Face NVIDIA model ID (or generic ID) onto its equivalent live NVIDIA NIM ID
 * when routing via NVIDIA_API_KEY (`integrate.api.nvidia.com`).
 */
export function mapHfModelToNvidiaNimId(rawModelId: string): string {
  const clean = rawModelId.trim().replace(/:(fastest|cheapest)$/i, '');
  const lower = clean.toLowerCase();
  if (!clean) return 'nvidia/nemotron-3.5-super-vl-120b-a12b';

  if (lower.includes('3.5') && lower.includes('lightning')) {
    return 'nvidia/nemotron-3.5-lightning-30b-a3b';
  }
  if (lower.includes('3.5') && lower.includes('bolt')) {
    return 'nvidia/nemotron-3.5-bolt-e4b';
  }
  if (lower.includes('3.5') && lower.includes('super')) {
    return 'nvidia/nemotron-3.5-super-vl-120b-a12b';
  }
  if (lower.includes('ultra') && lower.includes('550b')) {
    return 'nvidia/nemotron-3-ultra-550b-a55b';
  }
  if (lower.includes('nano') && (lower.includes('omni') || lower.includes('30b'))) {
    return 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';
  }
  if (lower.includes('cosmos-reason2-8b')) {
    return 'nvidia/cosmos-reason2-8b';
  }
  if (
    lower.startsWith('nvidia/') &&
    !/-bf16$|-fp8$|-nvfp4|-lilicorr|-hf$/i.test(lower) &&
    lower === clean
  ) {
    return clean;
  }
  return 'nvidia/nemotron-3.5-super-vl-120b-a12b';
}

export function isNvidiaModelId(modelId: string): boolean {
  const lower = modelId.trim().toLowerCase();
  return lower.startsWith('nvidia/') || lower.includes('nemotron');
}

export function isFreeCloudModelId(modelId: string, pricing?: unknown): boolean {
  const lower = modelId.trim().toLowerCase();
  if (lower.endsWith(':free')) return true;
  if (pricing && typeof pricing === 'object') {
    const p = pricing as Record<string, unknown>;
    const promptCost = Number(p.prompt ?? NaN);
    const completionCost = Number(p.completion ?? NaN);
    if (promptCost === 0 && completionCost === 0) return true;
  }
  return false;
}

export function validateCloudModelId(
  raw: string,
): { ok: true; model: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Select or enter a cloud model ID (e.g. nvidia/nemotron-3.5-super-vl-120b-a12b).' };
  }
  if (trimmed.length > 180) {
    return { ok: false, error: 'Model ID exceeds maximum length of 180 characters.' };
  }
  if (!/^[A-Za-z0-9._:/-]+$/.test(trimmed) || /\.\./.test(trimmed)) {
    return { ok: false, error: 'Model ID contains unsupported characters.' };
  }
  return { ok: true, model: trimmed };
}

export function resolveHfRoutedModelId(
  modelId: string,
  preference: 'default' | 'fastest' | 'cheapest' = 'default',
): string {
  const clean = modelId.trim();
  if (!clean) return clean;
  if (preference === 'default' || clean.includes(':')) return clean;
  return `${clean}:${preference}`;
}

function inferModalityFromIdAndTag(
  id: string,
  pipelineTag?: string,
  modelType?: string,
  supportedEndpoints?: unknown,
): CloudModelModality {
  const lowerId = id.toLowerCase();
  const lowerTag = (pipelineTag ?? '').toLowerCase();
  const lowerType = (modelType ?? '').toLowerCase();
  const endpoints = Array.isArray(supportedEndpoints)
    ? supportedEndpoints.map((e) => String(e).toLowerCase())
    : [];

  if (endpoints.includes('/v1/decisions') || lowerId.includes('decision')) {
    return 'decision';
  }
  if (
    lowerTag.includes('feature-extraction') ||
    lowerId.includes('embed') ||
    lowerId.includes('retriever') ||
    lowerId.includes('nvclip') ||
    lowerId.includes('rerank')
  ) {
    return 'embedding';
  }
  if (
    lowerTag.includes('audio') ||
    lowerTag.includes('speech') ||
    lowerId.includes('transcribe') ||
    lowerId.includes('asr') ||
    lowerId.includes('riva-translate')
  ) {
    return 'audio';
  }
  if (
    lowerType === 'vlm' ||
    lowerTag.includes('image-text') ||
    lowerTag.includes('visual') ||
    lowerId.includes('-vl-') ||
    lowerId.endsWith('-vl') ||
    lowerId.includes('vision') ||
    lowerId.includes('cosmos-reason')
  ) {
    return 'vision-language';
  }
  return 'text';
}

function isNonChatSpecialNvidiaId(id: string, supportedEndpoints?: unknown): boolean {
  const lower = id.toLowerCase();
  if (Array.isArray(supportedEndpoints) && supportedEndpoints.includes('/v1/decisions')) {
    return true;
  }
  return (
    lower.includes('embed') ||
    lower.includes('nvclip') ||
    lower.includes('gliner') ||
    lower.includes('detector') ||
    lower.includes('guard') ||
    lower.includes('ising-calibration') ||
    lower.includes('riva-translate')
  );
}

/**
 * Parses OpenAI-style `/v1/models` responses from router.huggingface.co, build.nvidia.com,
 * openrouter.ai, or api.groq.com.
 */
export function normalizeOpenAiModelsResponse(
  provider: CloudOpenProviderId,
  payload: unknown,
): CuratedCloudModel[] {
  if (!payload || typeof payload !== 'object') return [];
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];

  const out: CuratedCloudModel[] = [];
  const seen = new Set<string>();

  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = String(obj.id ?? obj.name ?? '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const isNvidia = isNvidiaModelId(id);
    const isFree =
      provider === 'nvidia' ||
      provider === 'groq' ||
      provider === 'huggingface' ||
      isFreeCloudModelId(id, obj.pricing);

    const rawName = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : id;
    const modality = inferModalityFromIdAndTag(
      id,
      typeof obj.pipeline_tag === 'string' ? obj.pipeline_tag : undefined,
      typeof obj.model_type === 'string' ? obj.model_type : undefined,
      obj.supported_endpoints,
    );
    const contextLength =
      typeof obj.context_length === 'number'
        ? obj.context_length
        : typeof obj.context_window === 'number'
          ? obj.context_window
          : typeof obj.top_provider === 'object' &&
              obj.top_provider &&
              typeof (obj.top_provider as Record<string, unknown>).context_length === 'number'
            ? ((obj.top_provider as Record<string, unknown>).context_length as number)
            : undefined;
    const supportsChat =
      modality !== 'embedding' &&
      modality !== 'audio' &&
      modality !== 'decision' &&
      !isNonChatSpecialNvidiaId(id, obj.supported_endpoints);

    out.push({
      id,
      name: rawName,
      provider,
      family: isNvidia
        ? id.toLowerCase().includes('3.5')
          ? 'nemotron-3.5'
          : 'nemotron-3'
        : 'open-free',
      modality,
      isFreeTier: isFree,
      isNvidia,
      inferenceReady: true,
      badge: !supportsChat
        ? modality === 'decision'
          ? 'Decisions Endpoint'
          : 'Specialized / Embed'
        : isNvidia
          ? isFree
            ? 'NVIDIA · Live'
            : 'NVIDIA'
          : isFree
            ? 'Live Free'
            : 'Live Cloud',
      contextLength,
      description:
        typeof obj.description === 'string' && obj.description.trim()
          ? obj.description.trim().slice(0, 180)
          : `Live model discovered from ${getCloudOpenProviderSpec(provider).shortName}.`,
      supportsChat,
    });
  }

  return out;
}

/**
 * Parses Hugging Face Hub REST API `/api/models?author=nvidia` records into normalized catalog cards.
 */
export function normalizeHfHubNvidiaModels(
  payload: unknown,
  opts?: { fromInferenceProviderQuery?: boolean },
): CuratedCloudModel[] {
  if (!Array.isArray(payload)) return [];
  const out: CuratedCloudModel[] = [];
  const seen = new Set<string>();

  for (const item of payload) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = String(obj.id ?? obj.modelId ?? '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const pipelineTag = typeof obj.pipeline_tag === 'string' ? obj.pipeline_tag : '';
    const modality = inferModalityFromIdAndTag(id, pipelineTag);
    const hasMappingArray =
      Array.isArray(obj.inferenceProviderMapping) && obj.inferenceProviderMapping.length > 0;
    const hasMappingObject =
      Boolean(obj.inferenceProviderMapping) &&
      !Array.isArray(obj.inferenceProviderMapping) &&
      typeof obj.inferenceProviderMapping === 'object' &&
      Object.keys(obj.inferenceProviderMapping as Record<string, unknown>).length > 0;
    const hasInferenceProvider =
      Boolean(opts?.fromInferenceProviderQuery) ||
      hasMappingArray ||
      hasMappingObject ||
      Boolean(obj.inference && obj.inference !== 'disabled');

    const likes = typeof obj.likes === 'number' ? obj.likes : 0;
    const downloads = typeof obj.downloads === 'number' ? obj.downloads : 0;

    out.push({
      id,
      name: id.replace(/^nvidia\//i, '').replace(/-/g, ' '),
      provider: 'huggingface',
      family: id.toLowerCase().includes('3.5')
        ? 'nemotron-3.5'
        : id.toLowerCase().includes('nemotron')
          ? 'nemotron-3'
          : 'nvidia-hub',
      modality,
      isFreeTier: true,
      isNvidia: true,
      inferenceReady: hasInferenceProvider,
      badge: hasInferenceProvider ? 'HF Inference Ready' : 'HF Hub Weights',
      description: pipelineTag
        ? `${pipelineTag} · ${likes.toLocaleString()} likes on Hugging Face`
        : 'NVIDIA official Hugging Face repository',
      supportsChat: modality !== 'embedding' && modality !== 'audio',
      likes,
      downloads,
    });
  }

  return out;
}

export function mergeAndRankCloudModels(
  provider: CloudOpenProviderId,
  curated: CuratedCloudModel[],
  discovered: CuratedCloudModel[],
  opts?: {
    search?: string;
    nvidiaOnly?: boolean;
    freeOnly?: boolean;
  },
): CuratedCloudModel[] {
  const byId = new Map<string, CuratedCloudModel>();

  for (const item of curated) {
    if (item.provider !== provider) continue;
    byId.set(item.id.toLowerCase(), item);
  }

  for (const item of discovered) {
    if (item.provider !== provider) continue;
    const key = item.id.toLowerCase();
    const existing = byId.get(key);
    if (existing) {
      const mergedInferenceReady = Boolean(existing.inferenceReady || item.inferenceReady);
      const upgradedBadge =
        mergedInferenceReady && existing.badge === 'HF Hub Weights'
          ? 'HF Inference Ready'
          : existing.badge;
      byId.set(key, {
        ...existing,
        inferenceReady: mergedInferenceReady,
        badge: upgradedBadge,
        contextLength: item.contextLength ?? existing.contextLength,
        likes: item.likes ?? existing.likes,
        downloads: item.downloads ?? existing.downloads,
      });
    } else {
      byId.set(key, item);
    }
  }

  const query = opts?.search?.trim().toLowerCase() ?? '';
  const items = Array.from(byId.values()).filter((m) => {
    if (opts?.nvidiaOnly && !m.isNvidia) return false;
    if (opts?.freeOnly && !m.isFreeTier) return false;
    if (query) {
      const hay = `${m.id} ${m.name} ${m.badge} ${m.description} ${m.family}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  return items.sort((a, b) => {
    const score = (m: CuratedCloudModel): number => {
      let s = 0;
      if (m.isNvidia) s += 1000;
      if (m.supportsChat) s += 400;
      if (m.inferenceReady) s += 300;
      if (m.isFreeTier) s += 150;
      if (m.family === 'nemotron-3.5') s += 80;
      if (m.family === 'nemotron-3') s += 60;
      return s;
    };
    const diff = score(b) - score(a);
    if (diff !== 0) return diff;
    return (b.likes ?? 0) - (a.likes ?? 0);
  });
}

export function formatCloudOpenErrorHint(
  provider: CloudOpenProviderId,
  statusCode: number,
  rawError: string,
  modelId: string,
): string {
  const spec = getCloudOpenProviderSpec(provider);
  const snippet = rawError.trim().slice(0, 260);
  if (statusCode === 401) {
    return `${spec.shortName} rejected the API token (HTTP 401). Check ${spec.envVar} or generate a new token at ${spec.keySetupUrl}.`;
  }
  if (statusCode === 403) {
    if (provider === 'huggingface') {
      return `Hugging Face token lacks Inference Providers permission (HTTP 403). Edit your token at huggingface.co/settings/tokens and enable "Make calls to Inference Providers", or switch to NVIDIA NIM / OpenRouter Free.`;
    }
    return `${spec.shortName} denied access (HTTP 403): ${snippet}`;
  }
  if (statusCode === 402) {
    return `${spec.shortName} free inference credits exhausted for this period (HTTP 402). Switch to NVIDIA NIM (free credits) or OpenRouter ":free" models, or try another model.`;
  }
  if (statusCode === 404 || /not found|not supported|no inference provider/i.test(snippet)) {
    return `${spec.shortName} has no live serverless endpoint for "${modelId}". Pick an Inference-Ready model (such as nvidia/NVIDIA-Nemotron-3-Super-120B-A12B or switch to NVIDIA NIM / OpenRouter Free).`;
  }
  if (statusCode === 429) {
    return `${spec.shortName} rate limit reached (HTTP 429). Wait a few seconds and retry, or switch to another NVIDIA model.`;
  }
  return `${spec.shortName} error (HTTP ${statusCode}): ${snippet || 'Upstream request failed.'}`;
}
