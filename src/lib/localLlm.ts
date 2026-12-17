import type {
  DiscoveredLocalModel,
  LlmRuntimeConfig,
  LocalLlmProviderId,
} from './types.ts';

export interface RecommendedLocalModel {
  id: string;
  sizeLabel: string;
  downloadUrl: string;
  pullCommand: string;
}

export interface LocalLlmProviderPreset {
  id: LocalLlmProviderId;
  name: string;
  shortName: string;
  defaultBaseUrl: string;
  apiStyle: 'ollama' | 'openai';
  description: string;
  downloadUrl: string;
  downloadLabel: string;
  modelsCatalogUrl: string;
  corsHelpWin: string;
  corsHelpUnix: string;
  recommendedModels: string[];
  modelDownloadCatalog: RecommendedLocalModel[];
}

export const LOCAL_LLM_PROVIDERS: LocalLlmProviderPreset[] = [
  {
    id: 'ollama',
    name: 'Ollama',
    shortName: 'Ollama',
    defaultBaseUrl: 'http://localhost:11434',
    apiStyle: 'ollama',
    description: 'Most popular local runner. Supports Qwen2.5-Coder, DeepSeek-R1, Devstral, Llama 3.3, Gemma 3 & native tools.',
    downloadUrl: 'https://ollama.com/download',
    downloadLabel: 'Download Ollama',
    modelsCatalogUrl: 'https://ollama.com/library',
    corsHelpWin: 'Stop-Process -Name "ollama*" -Force -ErrorAction SilentlyContinue; [Environment]::SetEnvironmentVariable("OLLAMA_ORIGINS","*","User"); $env:OLLAMA_ORIGINS="*"; ollama serve',
    corsHelpUnix: 'pkill ollama; OLLAMA_ORIGINS="*" ollama serve',
    recommendedModels: [
      'qwen2.5-coder:1.5b',
      'qwen2.5-coder:3b',
      'qwen2.5-coder:7b',
      'qwen2.5-coder:14b',
      'llama3.2:3b',
      'deepseek-r1:14b',
      'devstral:24b',
      'llama3.3:latest',
      'gemma3:12b',
      'codestral:22b',
      'phi4:14b',
    ],
    modelDownloadCatalog: [
      {
        id: 'qwen2.5-coder:1.5b',
        sizeLabel: '986 MB · Ultra-fast CPU',
        downloadUrl: 'https://ollama.com/library/qwen2.5-coder:1.5b',
        pullCommand: 'ollama pull qwen2.5-coder:1.5b',
      },
      {
        id: 'qwen2.5-coder:3b',
        sizeLabel: '1.9 GB · Fast laptop',
        downloadUrl: 'https://ollama.com/library/qwen2.5-coder:3b',
        pullCommand: 'ollama pull qwen2.5-coder:3b',
      },
      {
        id: 'llama3.2:3b',
        sizeLabel: '2.0 GB · Fast chat',
        downloadUrl: 'https://ollama.com/library/llama3.2:3b',
        pullCommand: 'ollama pull llama3.2:3b',
      },
      {
        id: 'qwen2.5-coder:7b',
        sizeLabel: '4.7 GB',
        downloadUrl: 'https://ollama.com/library/qwen2.5-coder:7b',
        pullCommand: 'ollama pull qwen2.5-coder:7b',
      },
      {
        id: 'qwen2.5-coder:14b',
        sizeLabel: '9.0 GB',
        downloadUrl: 'https://ollama.com/library/qwen2.5-coder:14b',
        pullCommand: 'ollama pull qwen2.5-coder:14b',
      },
      {
        id: 'deepseek-r1:14b',
        sizeLabel: '9.0 GB',
        downloadUrl: 'https://ollama.com/library/deepseek-r1:14b',
        pullCommand: 'ollama pull deepseek-r1:14b',
      },
      {
        id: 'devstral:24b',
        sizeLabel: '14 GB',
        downloadUrl: 'https://ollama.com/library/devstral',
        pullCommand: 'ollama pull devstral:24b',
      },
      {
        id: 'llama3.3:latest',
        sizeLabel: '43 GB',
        downloadUrl: 'https://ollama.com/library/llama3.3',
        pullCommand: 'ollama pull llama3.3:latest',
      },
      {
        id: 'gemma3:12b',
        sizeLabel: '8.1 GB',
        downloadUrl: 'https://ollama.com/library/gemma3:12b',
        pullCommand: 'ollama pull gemma3:12b',
      },
      {
        id: 'codestral:22b',
        sizeLabel: '13 GB',
        downloadUrl: 'https://ollama.com/library/codestral',
        pullCommand: 'ollama pull codestral:22b',
      },
      {
        id: 'phi4:14b',
        sizeLabel: '9.1 GB',
        downloadUrl: 'https://ollama.com/library/phi4',
        pullCommand: 'ollama pull phi4:14b',
      },
    ],
  },
  {
    id: 'lmstudio',
    name: 'LM Studio',
    shortName: 'LM Studio',
    defaultBaseUrl: 'http://localhost:1234/v1',
    apiStyle: 'openai',
    description: 'Desktop GGUF/MLX runtime with GPU offload sliders and OpenAI-compatible local server.',
    downloadUrl: 'https://lmstudio.ai/download',
    downloadLabel: 'Download LM Studio',
    modelsCatalogUrl: 'https://lmstudio.ai/models',
    corsHelpWin: 'In LM Studio → Developer → Server Settings → toggle "Enable CORS" ON, then Start Server.',
    corsHelpUnix: 'In LM Studio → Developer → Server Settings → toggle "Enable CORS" ON, then Start Server.',
    recommendedModels: [
      'qwen2.5-coder-14b-instruct',
      'deepseek-r1-distill-qwen-14b',
      'mistralai/devstral-small-2505',
      'meta-llama-3.1-8b-instruct',
    ],
    modelDownloadCatalog: [
      {
        id: 'qwen2.5-coder-14b-instruct',
        sizeLabel: '9.0 GB GGUF',
        downloadUrl: 'https://huggingface.co/Qwen/Qwen2.5-Coder-14B-Instruct-GGUF',
        pullCommand: 'lms get qwen2.5-coder-14b-instruct',
      },
      {
        id: 'deepseek-r1-distill-qwen-14b',
        sizeLabel: '9.0 GB GGUF',
        downloadUrl: 'https://huggingface.co/bartowski/DeepSeek-R1-Distill-Qwen-14B-GGUF',
        pullCommand: 'lms get deepseek-r1-distill-qwen-14b',
      },
      {
        id: 'mistralai/devstral-small-2505',
        sizeLabel: '14 GB GGUF',
        downloadUrl: 'https://huggingface.co/mistralai/Devstral-Small-2505',
        pullCommand: 'lms get devstral-small-2505',
      },
      {
        id: 'meta-llama-3.1-8b-instruct',
        sizeLabel: '4.9 GB GGUF',
        downloadUrl: 'https://huggingface.co/bartowski/Meta-Llama-3.1-8B-Instruct-GGUF',
        pullCommand: 'lms get meta-llama-3.1-8b-instruct',
      },
    ],
  },
  {
    id: 'llamacpp',
    name: 'llama.cpp Server',
    shortName: 'llama.cpp',
    defaultBaseUrl: 'http://localhost:8080/v1',
    apiStyle: 'openai',
    description: 'Ultra-fast C++ GGUF inference server (llama-server) with native JSON grammar & tool calling.',
    downloadUrl: 'https://github.com/ggml-org/llama.cpp/releases',
    downloadLabel: 'Download llama.cpp',
    modelsCatalogUrl: 'https://huggingface.co/models?library=gguf&sort=trending',
    corsHelpWin: 'llama-server -hf Qwen/Qwen2.5-Coder-7B-Instruct-GGUF:Q4_K_M --port 8080 --jinja',
    corsHelpUnix: 'llama-server -hf Qwen/Qwen2.5-Coder-7B-Instruct-GGUF:Q4_K_M --port 8080 --jinja',
    recommendedModels: [
      'Qwen/Qwen2.5-Coder-7B-Instruct-GGUF:Q4_K_M',
      'Qwen/Qwen2.5-Coder-14B-Instruct-GGUF:Q4_K_M',
      'bartowski/DeepSeek-R1-Distill-Qwen-14B-GGUF:Q4_K_M',
    ],
    modelDownloadCatalog: [
      {
        id: 'Qwen/Qwen2.5-Coder-7B-Instruct-GGUF:Q4_K_M',
        sizeLabel: '4.7 GB GGUF',
        downloadUrl: 'https://huggingface.co/Qwen/Qwen2.5-Coder-7B-Instruct-GGUF',
        pullCommand: 'llama-server -hf Qwen/Qwen2.5-Coder-7B-Instruct-GGUF:Q4_K_M --port 8080 --jinja',
      },
      {
        id: 'Qwen/Qwen2.5-Coder-14B-Instruct-GGUF:Q4_K_M',
        sizeLabel: '9.0 GB GGUF',
        downloadUrl: 'https://huggingface.co/Qwen/Qwen2.5-Coder-14B-Instruct-GGUF',
        pullCommand: 'llama-server -hf Qwen/Qwen2.5-Coder-14B-Instruct-GGUF:Q4_K_M --port 8080 --jinja',
      },
      {
        id: 'bartowski/DeepSeek-R1-Distill-Qwen-14B-GGUF:Q4_K_M',
        sizeLabel: '9.0 GB GGUF',
        downloadUrl: 'https://huggingface.co/bartowski/DeepSeek-R1-Distill-Qwen-14B-GGUF',
        pullCommand: 'llama-server -hf bartowski/DeepSeek-R1-Distill-Qwen-14B-GGUF:Q4_K_M --port 8080 --jinja',
      },
    ],
  },
  {
    id: 'vllm',
    name: 'vLLM',
    shortName: 'vLLM',
    defaultBaseUrl: 'http://localhost:8000/v1',
    apiStyle: 'openai',
    description: 'High-throughput GPU server with PagedAttention and auto tool-call parsers (Hermes/Qwen/Llama).',
    downloadUrl: 'https://docs.vllm.ai/en/latest/getting_started/installation/',
    downloadLabel: 'Install vLLM Docs',
    modelsCatalogUrl: 'https://huggingface.co/models?pipeline_tag=text-generation&sort=trending',
    corsHelpWin: 'vllm serve Qwen/Qwen2.5-Coder-14B-Instruct --enable-auto-tool-choice --tool-call-parser hermes --allowed-origins \'["*"]\'',
    corsHelpUnix: 'vllm serve Qwen/Qwen2.5-Coder-14B-Instruct --enable-auto-tool-choice --tool-call-parser hermes --allowed-origins \'["*"]\'',
    recommendedModels: [
      'Qwen/Qwen2.5-Coder-14B-Instruct',
      'Qwen/Qwen2.5-Coder-32B-Instruct',
      'deepseek-ai/DeepSeek-R1-Distill-Qwen-14B',
    ],
    modelDownloadCatalog: [
      {
        id: 'Qwen/Qwen2.5-Coder-14B-Instruct',
        sizeLabel: '14B FP16/AWQ',
        downloadUrl: 'https://huggingface.co/Qwen/Qwen2.5-Coder-14B-Instruct',
        pullCommand: 'vllm serve Qwen/Qwen2.5-Coder-14B-Instruct --enable-auto-tool-choice --tool-call-parser hermes',
      },
      {
        id: 'Qwen/Qwen2.5-Coder-32B-Instruct',
        sizeLabel: '32B FP16/AWQ',
        downloadUrl: 'https://huggingface.co/Qwen/Qwen2.5-Coder-32B-Instruct',
        pullCommand: 'vllm serve Qwen/Qwen2.5-Coder-32B-Instruct --enable-auto-tool-choice --tool-call-parser hermes',
      },
      {
        id: 'deepseek-ai/DeepSeek-R1-Distill-Qwen-14B',
        sizeLabel: '14B Reasoning',
        downloadUrl: 'https://huggingface.co/deepseek-ai/DeepSeek-R1-Distill-Qwen-14B',
        pullCommand: 'vllm serve deepseek-ai/DeepSeek-R1-Distill-Qwen-14B --enable-reasoning --reasoning-parser deepseek_r1',
      },
    ],
  },
  {
    id: 'jan',
    name: 'Jan Local AI',
    shortName: 'Jan',
    defaultBaseUrl: 'http://localhost:1337/v1',
    apiStyle: 'openai',
    description: 'Open-source local desktop engine exposing an OpenAI-compatible API server on port 1337.',
    downloadUrl: 'https://jan.ai/download',
    downloadLabel: 'Download Jan',
    modelsCatalogUrl: 'https://huggingface.co/models?library=gguf&sort=trending',
    corsHelpWin: 'In Jan → Local API Server → Enable CORS → Start Server on port 1337.',
    corsHelpUnix: 'In Jan → Local API Server → Enable CORS → Start Server on port 1337.',
    recommendedModels: ['qwen2.5-coder-7b-instruct', 'llama3.2-3b-instruct'],
    modelDownloadCatalog: [
      {
        id: 'qwen2.5-coder-7b-instruct',
        sizeLabel: '4.7 GB GGUF',
        downloadUrl: 'https://huggingface.co/Qwen/Qwen2.5-Coder-7B-Instruct-GGUF',
        pullCommand: 'Search "qwen2.5-coder-7b-instruct" in Jan Hub → Download',
      },
      {
        id: 'llama3.2-3b-instruct',
        sizeLabel: '2.0 GB GGUF',
        downloadUrl: 'https://huggingface.co/bartowski/Llama-3.2-3B-Instruct-GGUF',
        pullCommand: 'Search "llama3.2-3b-instruct" in Jan Hub → Download',
      },
    ],
  },
  {
    id: 'localai',
    name: 'LocalAI',
    shortName: 'LocalAI',
    defaultBaseUrl: 'http://localhost:8080/v1',
    apiStyle: 'openai',
    description: 'Self-hosted drop-in OpenAI replacement supporting GGUF, vLLM, and Transformers backends.',
    downloadUrl: 'https://localai.io/basics/getting_started/',
    downloadLabel: 'Install LocalAI',
    modelsCatalogUrl: 'https://gallery.localai.io/',
    corsHelpWin: 'docker run -p 8080:8080 -e CORS=true -e CORS_ALLOW_ORIGINS=* localai/localai:latest',
    corsHelpUnix: 'docker run -p 8080:8080 -e CORS=true -e CORS_ALLOW_ORIGINS=* localai/localai:latest',
    recommendedModels: ['qwen2.5-coder-7b', 'mistral-7b-instruct'],
    modelDownloadCatalog: [
      {
        id: 'qwen2.5-coder-7b',
        sizeLabel: '4.7 GB',
        downloadUrl: 'https://gallery.localai.io/',
        pullCommand: 'local-ai models install qwen2.5-coder-7b',
      },
      {
        id: 'mistral-7b-instruct',
        sizeLabel: '4.4 GB',
        downloadUrl: 'https://gallery.localai.io/',
        pullCommand: 'local-ai models install mistral-7b-instruct',
      },
    ],
  },
  {
    id: 'ergo',
    name: 'Amazon Ergo',
    shortName: 'AWS Ergo',
    defaultBaseUrl: 'http://localhost:8000/v1',
    apiStyle: 'openai',
    description:
      'Amazon Ergo 1.0 (1.1T MoE · 55B active · 1M context) via self-hosted vLLM/SGLang or a DIY Bedrock LiteLLM bridge.',
    downloadUrl: 'https://aws.amazon.com/products/ergo/',
    downloadLabel: 'AWS Ergo Product',
    modelsCatalogUrl: 'https://huggingface.co/Amazon-FMR/Ergo',
    corsHelpWin:
      'vllm serve Amazon-FMR/Ergo --enable-auto-tool-choice --tool-call-parser ergo --reasoning-parser ergo --allowed-origins \'["*"]\' --port 8000',
    corsHelpUnix:
      'VLLM_USE_RUST_FRONTEND=1 vllm serve Amazon-FMR/Ergo --enable-auto-tool-choice --tool-call-parser ergo --reasoning-parser ergo --allowed-origins \'["*"]\' --port 8000',
    recommendedModels: [
      'Amazon-FMR/Ergo',
      'global.amazon.ergo-1.0',
      'Amazon-FMR/Ergo-mxfp8',
      'Amazon-FMR/Ergo-bf16',
    ],
    modelDownloadCatalog: [
      {
        id: 'Amazon-FMR/Ergo',
        sizeLabel: '626 GB MXFP4 · HF Weights',
        downloadUrl: 'https://huggingface.co/Amazon-FMR/Ergo',
        pullCommand:
          'VLLM_USE_RUST_FRONTEND=1 vllm serve Amazon-FMR/Ergo --enable-auto-tool-choice --tool-call-parser ergo --reasoning-parser ergo --allowed-origins \'["*"]\'',
      },
      {
        id: 'global.amazon.ergo-1.0',
        sizeLabel: 'Bedrock Bridge · Any PC',
        downloadUrl: 'https://aws.amazon.com/products/ergo/',
        pullCommand: 'litellm --config ergo-litellm.yaml --port 4000 --host 127.0.0.1',
      },
      {
        id: 'Amazon-FMR/Ergo-mxfp8',
        sizeLabel: '1.17 TB MXFP8 · HF Weights',
        downloadUrl: 'https://huggingface.co/Amazon-FMR/Ergo-mxfp8',
        pullCommand:
          'VLLM_USE_RUST_FRONTEND=1 vllm serve Amazon-FMR/Ergo-mxfp8 --enable-auto-tool-choice --tool-call-parser ergo --reasoning-parser ergo --allowed-origins \'["*"]\'',
      },
      {
        id: 'Amazon-FMR/Ergo-bf16',
        sizeLabel: '2.22 TB BF16 · HF Weights',
        downloadUrl: 'https://huggingface.co/Amazon-FMR/Ergo-bf16',
        pullCommand:
          'python3 -m sglang.launch_server --model-path Amazon-FMR/Ergo-bf16 --tp 8 --port 30000 --allowed-origins \'*\'',
      },
    ],
  },
  {
    id: 'custom',
    name: 'Custom OpenAI-Compatible',
    shortName: 'Custom',
    defaultBaseUrl: 'http://localhost:11434/v1',
    apiStyle: 'openai',
    description: 'Connect any OpenAI-compatible server: Open WebUI, LiteLLM, TabbyAPI, KoboldCpp, Tailscale, or ngrok.',
    downloadUrl: 'https://huggingface.co/models?library=gguf&sort=trending',
    downloadLabel: 'Browse GGUF Models',
    modelsCatalogUrl: 'https://huggingface.co/models?library=gguf&sort=trending',
    corsHelpWin: 'Ensure your server exposes /v1/models and /v1/chat/completions with CORS enabled.',
    corsHelpUnix: 'Ensure your server exposes /v1/models and /v1/chat/completions with CORS enabled.',
    recommendedModels: ['qwen2.5-coder:14b'],
    modelDownloadCatalog: [
      {
        id: 'qwen2.5-coder:14b',
        sizeLabel: '9.0 GB',
        downloadUrl: 'https://huggingface.co/Qwen/Qwen2.5-Coder-14B-Instruct-GGUF',
        pullCommand: 'ollama pull qwen2.5-coder:14b',
      },
    ],
  },
];

export const DEFAULT_LLM_RUNTIME_CONFIG: LlmRuntimeConfig = {
  engine: 'cloud_gemini',
  cloudProvider: 'huggingface',
  cloudModel: 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16',
  cloudRoutingPreference: 'default',
  provider: 'ollama',
  baseUrl: 'http://localhost:11434',
  model: 'qwen2.5-coder:14b',
  contextWindow: 32768,
  temperature: 0.2,
  autoCompactEnabled: true,
  autoCompactThreshold: 0.8,
  toolCallingMode: 'auto',
  discoveredModels: [],
};

export function getProviderPreset(provider: LocalLlmProviderId): LocalLlmProviderPreset {
  return (
    LOCAL_LLM_PROVIDERS.find((p) => p.id === provider) ?? LOCAL_LLM_PROVIDERS[0]
  );
}

/**
 * Validates and normalizes a user-configured Local LLM endpoint URL.
 * Allows http:// and https:// only, strips trailing slashes, and rejects embedded credentials.
 */
export function validateLocalLlmBaseUrl(
  rawUrl: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'Endpoint URL is required.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Enter a valid URL (e.g. http://localhost:11434 or http://127.0.0.1:1234/v1).' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// endpoints are supported.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Do not embed credentials inside the URL. Use the optional Bearer token field instead.' };
  }
  const normalized = parsed.toString().replace(/\/+$/, '');
  return { ok: true, url: normalized };
}

/**
 * Resolves exact discovery and chat completion URLs for each local LLM runtime.
 */
export function buildProviderEndpoints(
  provider: LocalLlmProviderId,
  rawBaseUrl: string,
): {
  modelsUrl: string;
  openaiChatUrl: string;
  ollamaChatUrl?: string;
  ollamaPullUrl?: string;
} {
  const cleaned = rawBaseUrl.trim().replace(/\/+$/, '');
  if (provider === 'ollama') {
    const root = cleaned.endsWith('/v1') ? cleaned.slice(0, -3) : cleaned;
    return {
      modelsUrl: `${root}/api/tags`,
      openaiChatUrl: `${root}/v1/chat/completions`,
      ollamaChatUrl: `${root}/api/chat`,
      ollamaPullUrl: `${root}/api/pull`,
    };
  }
  const v1Base = cleaned.endsWith('/v1') ? cleaned : `${cleaned}/v1`;
  return {
    modelsUrl: `${v1Base}/models`,
    openaiChatUrl: `${v1Base}/chat/completions`,
  };
}

/**
 * Swaps localhost <-> 127.0.0.1 to automatically recover from Windows 11 IPv6 (::1) vs IPv4 (127.0.0.1) mismatches.
 */
export function getAlternateLoopbackUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost') {
      parsed.hostname = '127.0.0.1';
      return parsed.toString().replace(/\/+$/, '');
    }
    if (host === '127.0.0.1') {
      parsed.hostname = 'localhost';
      return parsed.toString().replace(/\/+$/, '');
    }
    return null;
  } catch {
    return null;
  }
}

export type LocalConnectionDiagnosisKind =
  | 'cors_blocked'
  | 'iframe_blocked'
  | 'firefox_https_blocked'
  | 'server_offline'
  | 'local_network_permission_blocked'
  | 'model_not_found'
  | 'unknown';

export type LocalNetworkPermissionState = 'granted' | 'prompt' | 'denied' | 'unsupported';

/**
 * Normalizes Chromium's local-network-access / loopback-network permission query states
 * into a single actionable status.
 */
export function classifyLocalNetworkPermission(
  states: Array<string | null | undefined>,
): LocalNetworkPermissionState {
  const valid = states.filter(
    (s): s is 'granted' | 'prompt' | 'denied' =>
      s === 'granted' || s === 'prompt' || s === 'denied',
  );
  if (valid.length === 0) return 'unsupported';
  if (valid.includes('denied')) return 'denied';
  if (valid.includes('prompt')) return 'prompt';
  return 'granted';
}

export interface BrowserEnvInfo {
  isInIframe: boolean;
  isHttpsOrigin: boolean;
  origin: string;
  browserName: 'firefox' | 'brave' | 'edge' | 'chrome' | 'safari' | 'other';
}

export function detectBrowserEnvironment(): BrowserEnvInfo {
  if (typeof window === 'undefined') {
    return { isInIframe: false, isHttpsOrigin: false, origin: '', browserName: 'other' };
  }
  let isInIframe = false;
  try {
    isInIframe = window.self !== window.top;
  } catch {
    isInIframe = true;
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const hasBrave =
    typeof navigator !== 'undefined' &&
    Boolean((navigator as unknown as { brave?: unknown }).brave);
  let browserName: BrowserEnvInfo['browserName'] = 'other';
  if (hasBrave) browserName = 'brave';
  else if (/Edg\//i.test(ua)) browserName = 'edge';
  else if (/Firefox\//i.test(ua)) browserName = 'firefox';
  else if (/Chrome\//i.test(ua)) browserName = 'chrome';
  else if (/Safari\//i.test(ua)) browserName = 'safari';

  return {
    isInIframe,
    isHttpsOrigin: window.location.protocol === 'https:',
    origin: window.location.origin,
    browserName,
  };
}

export interface TroubleshootingStep {
  title: string;
  detail: string;
  command?: string;
}

export interface ConnectionTroubleshootingGuide {
  kind: LocalConnectionDiagnosisKind;
  headline: string;
  summary: string;
  steps: TroubleshootingStep[];
}

export function buildConnectionTroubleshootingGuide(params: {
  provider: LocalLlmProviderId;
  baseUrl: string;
  kind: LocalConnectionDiagnosisKind;
  env?: BrowserEnvInfo;
}): ConnectionTroubleshootingGuide {
  const preset = getProviderPreset(params.provider);
  const env = params.env ?? detectBrowserEnvironment();
  const originLabel = env.origin || 'https://www.agentkova.com';

  if (params.kind === 'local_network_permission_blocked') {
    return {
      kind: 'local_network_permission_blocked',
      headline: 'Browser Blocked Local Network Access (Loopback Permission)',
      summary: `Modern Chrome & Edge block public HTTPS sites (${originLabel}) from calling http://localhost or http://127.0.0.1 until you grant "Local network access" — even when ${preset.name} IS running with OLLAMA_ORIGINS="*".`,
      steps: [
        {
          title: '1. Allow "Local network access" in your browser address bar',
          detail:
            'Click the tune / lock icon to the left of the URL bar → toggle ON "Local network access" (or click "Allow" if a browser prompt appears when you click Scan Models), then reload.',
        },
        {
          title: '2. Confirm Ollama is running with CORS + a model pulled',
          detail:
            params.provider === 'ollama'
              ? 'Run Fix-Ollama-For-Kova.cmd once — it restarts Ollama with OLLAMA_ORIGINS="*" and automatically pulls qwen2.5-coder:3b if no models are installed.'
              : preset.corsHelpWin,
          command: params.provider === 'ollama' ? preset.corsHelpWin : undefined,
        },
        {
          title: '3. Zero-friction alternative: Launch Kova Desktop App on Windows',
          detail:
            'Click "Get Windows Desktop App" in the sidebar and run Launch-Kova-Desktop.cmd — it opens Kova in an isolated desktop window configured for direct localhost LLM access.',
        },
      ],
    };
  }

  if (params.kind === 'cors_blocked') {
    return {
      kind: 'cors_blocked',
      headline: `${preset.name} IS running — but blocked browser access (CORS)`,
      summary: `Kova reached ${params.baseUrl} on your PC, so ${preset.name} is definitely running! However, ${preset.name} rejects requests from ${originLabel} until CORS is enabled and the app is fully restarted.`,
      steps:
        params.provider === 'ollama'
          ? [
              {
                title: '1. Run the 1-Click Windows Fixer (or PowerShell command below)',
                detail:
                  'Important: Quit the Ollama icon in your Windows System Tray first — otherwise "ollama serve" fails because port 11434 is already occupied.',
                command: preset.corsHelpWin,
              },
              {
                title: '2. Click "Scan Models" again',
                detail:
                  'Once Ollama restarts with OLLAMA_ORIGINS=*, Kova will immediately list all your installed models.',
              },
            ]
          : [
              {
                title: `1. Enable CORS in ${preset.name}`,
                detail: preset.corsHelpWin,
              },
              {
                title: '2. Restart the local server & click "Scan Models"',
                detail: `Make sure ${preset.name} restarted cleanly on ${params.baseUrl}.`,
              },
            ],
    };
  }

  if (params.kind === 'iframe_blocked') {
    return {
      kind: 'iframe_blocked',
      headline: 'Embedded Preview Frame Blocked Localhost Access',
      summary:
        'Browsers block embedded preview iframes from calling http://localhost on your PC (Private Network Access rule), even when Ollama is running properly.',
      steps: [
        {
          title: '1. Open Kova directly in its own browser tab or Windows Desktop App',
          detail:
            'Open https://www.agentkova.com in Microsoft Edge or Google Chrome (outside any preview frame), or download Launch-Kova-Desktop.cmd.',
        },
        {
          title: '2. Run Fix-Ollama-For-Kova.cmd once on Windows',
          detail: 'Sets OLLAMA_ORIGINS="*" and restarts Ollama cleanly so any browser tab can connect.',
          command: preset.corsHelpWin,
        },
      ],
    };
  }

  if (params.kind === 'firefox_https_blocked') {
    return {
      kind: 'firefox_https_blocked',
      headline: 'Firefox Blocked HTTPS → Localhost Connection (or CORS Not Active)',
      summary:
        'Firefox often blocks http://127.0.0.1 / http://localhost requests from HTTPS pages when HTTPS-Only Mode or Enhanced Tracking Protection is enabled, OR when Ollama was not restarted with OLLAMA_ORIGINS="*".',
      steps: [
        {
          title: '1. Run Fix-Ollama-For-Kova.cmd (stops Ollama tray app & enables CORS)',
          detail:
            'Even if 127.0.0.1:11434 opens in a browser tab, Ollama still blocks fetch() from https://www.agentkova.com until restarted with OLLAMA_ORIGINS="*".',
          command: preset.corsHelpWin,
        },
        {
          title: '2. In Firefox: turn off Enhanced Tracking Protection & HTTPS-Only for this site',
          detail:
            'Click the shield/lock icon left of www.agentkova.com → toggle off Enhanced Tracking Protection and set HTTPS-Only Mode to "Off" for this site (HTTPS-Only rewrites http://127.0.0.1 to https:// and breaks Ollama).',
        },
        {
          title: '3. Fastest Windows Fix: open Kova in Edge, Chrome, or Kova Desktop App',
          detail:
            'Edge, Chrome, and Kova Desktop connect from https://www.agentkova.com to http://127.0.0.1:11434 reliably once OLLAMA_ORIGINS="*" is set.',
        },
      ],
    };
  }

  if (params.kind === 'model_not_found') {
    return {
      kind: 'model_not_found',
      headline: `${preset.name} Connected — But Selected Model Is Not Installed`,
      summary: `Kova reached ${params.baseUrl}, but the model ID you picked is not downloaded or loaded yet.`,
      steps: [
        {
          title: '1. Click "Scan Models" to pick an already-installed model',
          detail: 'Or click "Pull to Ollama" to download the model directly.',
        },
      ],
    };
  }

  return {
    kind: 'server_offline',
    headline: `Browser Could Not Connect to ${params.baseUrl}`,
    summary:
      env.browserName === 'brave'
        ? 'Brave Shields blocks localhost connections from HTTPS websites by default — OR the local server is not running with CORS enabled.'
        : `Either ${preset.name} is running without CORS enabled, your browser blocked Local Network Access, or the server is on a different port.`,
    steps: [
      {
        title:
          params.provider === 'ergo'
            ? '1. Start Your Amazon Ergo DIY Server (LiteLLM port 4000, vLLM port 8000, or SGLang port 30000)'
            : `1. Restart ${preset.name} with CORS Enabled (Fixes 80% of issues)`,
        detail:
          params.provider === 'ollama'
            ? 'Double-click Fix-Ollama-For-Kova.cmd below (or run this PowerShell command — it stops the old tray app first so port 11434 does not conflict):'
            : params.provider === 'ergo'
              ? 'Follow the Amazon Ergo DIY Setup Guide below to start a local Bedrock LiteLLM bridge (any PC) or self-host Amazon-FMR/Ergo with vLLM/SGLang (--allowed-origins enabled).'
              : preset.corsHelpWin,
        command: params.provider === 'ollama' || params.provider === 'ergo' ? preset.corsHelpWin : undefined,
      },
      {
        title: '2. Check Browser Local-Network Permission',
        detail:
          env.browserName === 'brave'
            ? 'In Brave: click the Lion (Shields) icon in the address bar and turn Shields OFF for this site.'
            : 'In Chrome / Edge: click the site-settings icon left of the URL bar → allow "Local network access", then reload.',
      },
      {
        title: '3. Try IPv4 (127.0.0.1) Instead of localhost',
        detail:
          'On Windows 11, localhost sometimes resolves to IPv6 (::1) while Ollama listens on IPv4 127.0.0.1. Click "Try 127.0.0.1" to test directly.',
      },
    ],
  };
}

/**
 * Returns true ONLY when both the Kova app itself AND the target Local LLM endpoint
 * are on loopback (localhost / 127.0.0.1), allowing a zero-CORS same-origin local proxy
 * when self-hosting Kova locally without creating any cloud SSRF surface.
 */
export function shouldUseLocalServerProxy(
  appHostname: string,
  targetBaseUrl: string,
): boolean {
  const host = appHostname.trim().toLowerCase();
  if (host !== 'localhost' && host !== '127.0.0.1' && host !== '::1') {
    return false;
  }
  try {
    const parsed = new URL(targetBaseUrl.trim());
    if (parsed.protocol !== 'http:') return false;
    const targetHost = parsed.hostname.toLowerCase();
    return targetHost === 'localhost' || targetHost === '127.0.0.1';
  } catch {
    return false;
  }
}

/**
 * Picks the best installed local model when the user's configured model ID is missing or not installed.
 * Prefers exact match (case-insensitive), then coding-capable models, then the first installed model.
 */
export function selectBestInstalledModel(
  configuredModel: string,
  discovered: DiscoveredLocalModel[],
): string {
  const trimmed = configuredModel.trim();
  if (discovered.length === 0) return trimmed;
  const exact = discovered.find((m) => m.id.toLowerCase() === trimmed.toLowerCase());
  if (exact) return exact.id;
  const preferred = discovered.find((m) =>
    /(ergo|coder|code|qwen|deepseek|devstral|llama|gemma|mistral|phi)/i.test(m.id),
  );
  return preferred?.id ?? discovered[0].id;
}

/**
 * Normalizes Ollama's native POST /api/chat response so Kova seamlessly falls back
 * if /v1/chat/completions is unavailable or rejected by an older Ollama version.
 */
export function parseOllamaNativeChatResponse(payload: unknown): {
  content: string;
  thinking?: string;
  toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }>;
  promptTokens?: number;
  outputTokens?: number;
} {
  if (!payload || typeof payload !== 'object') {
    return { content: '', toolCalls: [] };
  }
  const obj = payload as {
    message?: {
      content?: unknown;
      thinking?: unknown;
      tool_calls?: Array<{
        id?: string;
        function?: { name?: string; arguments?: string | Record<string, unknown> };
      }>;
    };
    prompt_eval_count?: unknown;
    eval_count?: unknown;
  };
  const msg = obj.message;
  const content = typeof msg?.content === 'string' ? msg.content : '';
  const thinking =
    typeof msg?.thinking === 'string' && msg.thinking.trim() ? msg.thinking.trim() : undefined;

  const toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
  if (Array.isArray(msg?.tool_calls)) {
    for (let i = 0; i < msg.tool_calls.length; i++) {
      const tc = msg.tool_calls[i];
      const name = tc.function?.name?.trim() ?? '';
      if (!name) continue;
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
      toolCalls.push({
        id: tc.id || `ollama_tc_${i + 1}`,
        name,
        args,
      });
    }
  }

  return {
    content,
    thinking,
    toolCalls,
    promptTokens: typeof obj.prompt_eval_count === 'number' ? obj.prompt_eval_count : undefined,
    outputTokens: typeof obj.eval_count === 'number' ? obj.eval_count : undefined,
  };
}

/**
 * Resolves official download URL and copyable CLI pull command for any curated or custom local model ID.
 */
export function getModelDownloadInfo(
  provider: LocalLlmProviderId,
  rawModelId: string,
): RecommendedLocalModel {
  const preset = getProviderPreset(provider);
  const modelId = rawModelId.trim();
  const catalogMatch = preset.modelDownloadCatalog.find(
    (m) => m.id.toLowerCase() === modelId.toLowerCase(),
  );
  if (catalogMatch) return catalogMatch;

  if (!modelId) {
    return (
      preset.modelDownloadCatalog[0] ?? {
        id: preset.recommendedModels[0] ?? 'qwen2.5-coder:14b',
        sizeLabel: 'Model',
        downloadUrl: preset.modelsCatalogUrl,
        pullCommand: `ollama pull ${preset.recommendedModels[0] ?? 'qwen2.5-coder:14b'}`,
      }
    );
  }

  if (provider === 'ollama') {
    const baseName = modelId.split(':')[0].replace(/[^A-Za-z0-9._-]/g, '');
    return {
      id: modelId,
      sizeLabel: 'Ollama Model',
      downloadUrl: baseName
        ? `https://ollama.com/library/${encodeURIComponent(baseName)}`
        : 'https://ollama.com/library',
      pullCommand: `ollama pull ${modelId}`,
    };
  }

  if (provider === 'ergo' && /ergo-1\.0/i.test(modelId)) {
    return {
      id: modelId,
      sizeLabel: 'Bedrock Bridge · Any PC',
      downloadUrl: 'https://aws.amazon.com/products/ergo/',
      pullCommand: 'litellm --config ergo-litellm.yaml --port 4000 --host 127.0.0.1',
    };
  }

  if (modelId.includes('/')) {
    const repoPart = modelId.split(':')[0];
    const isErgoRepo = provider === 'ergo' || /amazon-fmr\/ergo/i.test(repoPart);
    return {
      id: modelId,
      sizeLabel: isErgoRepo
        ? 'Amazon Ergo · HF Weights'
        : provider === 'vllm'
          ? 'Hugging Face'
          : 'GGUF / HF',
      downloadUrl: `https://huggingface.co/${repoPart}`,
      pullCommand: isErgoRepo
        ? `VLLM_USE_RUST_FRONTEND=1 vllm serve ${repoPart} --enable-auto-tool-choice --tool-call-parser ergo --reasoning-parser ergo --allowed-origins '["*"]'`
        : provider === 'vllm'
          ? `vllm serve ${repoPart} --enable-auto-tool-choice --tool-call-parser hermes`
          : provider === 'llamacpp'
            ? `llama-server -hf ${modelId} --port 8080 --jinja`
            : `lms get ${modelId}`,
    };
  }

  const encoded = encodeURIComponent(modelId);
  return {
    id: modelId,
    sizeLabel: 'Local Model',
    downloadUrl:
      provider === 'localai'
        ? 'https://gallery.localai.io/'
        : `https://huggingface.co/models?search=${encoded}`,
    pullCommand:
      provider === 'lmstudio'
        ? `lms get ${modelId}`
        : provider === 'localai'
          ? `local-ai models install ${modelId}`
          : provider === 'llamacpp'
            ? `llama-server -m ${modelId}.gguf --port 8080 --jinja`
            : `ollama pull ${modelId}`,
  };
}

/**
 * Parses model discovery payloads from Ollama (/api/tags) and OpenAI-compatible (/v1/models) servers.
 */
export function normalizeDiscoveredModels(
  provider: LocalLlmProviderId,
  payload: unknown,
): DiscoveredLocalModel[] {
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as Record<string, unknown>;
  const results: DiscoveredLocalModel[] = [];

  if (Array.isArray(obj.models)) {
    for (const item of obj.models) {
      if (!item || typeof item !== 'object') continue;
      const m = item as Record<string, unknown>;
      const id = String(m.name ?? m.model ?? m.id ?? '').trim();
      if (!id) continue;
      const details = (m.details && typeof m.details === 'object'
        ? (m.details as Record<string, unknown>)
        : undefined);
      results.push({
        id,
        name: id,
        provider,
        parameterSize:
          typeof details?.parameter_size === 'string' ? details.parameter_size : undefined,
        quantization:
          typeof details?.quantization_level === 'string'
            ? details.quantization_level
            : undefined,
        family: typeof details?.family === 'string' ? details.family : undefined,
        sizeBytes: typeof m.size === 'number' ? m.size : undefined,
      });
    }
  } else if (Array.isArray(obj.data)) {
    for (const item of obj.data) {
      if (!item || typeof item !== 'object') continue;
      const m = item as Record<string, unknown>;
      const id = String(m.id ?? m.name ?? '').trim();
      if (!id) continue;
      results.push({
        id,
        name: id,
        provider,
      });
    }
  }

  // Deduplicate by id while preserving order
  const seen = new Set<string>();
  return results.filter((m) => {
    if (seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  });
}

/**
 * Separates DeepSeek-R1 / QwQ <think>...</think> reasoning blocks from final visible reply text.
 */
export function extractThinkBlocks(rawText: string): {
  cleanText: string;
  thinkingTrace?: string;
} {
  if (!rawText) return { cleanText: '' };
  const thoughts: string[] = [];
  const cleaned = rawText
    .replace(/<think>([\s\S]*?)<\/think>/gi, (_match, inner: string) => {
      const trimmed = inner.trim();
      if (trimmed) thoughts.push(trimmed);
      return '';
    })
    .trim();

  return {
    cleanText: cleaned,
    thinkingTrace: thoughts.length > 0 ? thoughts.join('\n\n') : undefined,
  };
}

export interface ParsedToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

/**
 * Cline / OpenCode-style fallback parser for quantized local models that emit tool calls
 * inside ```kova_tool ... ``` fences or <tool_call>...</tool_call> tags instead of native OpenAI tool_calls.
 */
export function parseFallbackToolCalls(
  rawText: string,
  allowedToolNames: Set<string>,
): { toolCalls: ParsedToolCall[]; remainingText: string } {
  const toolCalls: ParsedToolCall[] = [];
  let remaining = rawText;
  let seq = 1;

  const tryParseToolObj = (candidate: string): boolean => {
    try {
      const parsed = JSON.parse(candidate.trim()) as Record<string, unknown>;
      const name = String(parsed.tool ?? parsed.name ?? '').trim();
      if (!name || !allowedToolNames.has(name)) return false;
      const rawArgs = parsed.args ?? parsed.arguments ?? parsed.parameters ?? {};
      const args =
        rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)
          ? (rawArgs as Record<string, unknown>)
          : {};
      toolCalls.push({
        id: `local_call_${seq++}`,
        name,
        args,
      });
      return true;
    } catch {
      return false;
    }
  };

  // Pattern 1: ```kova_tool { ... } ``` or ```json { "tool": "..." } ```
  remaining = remaining.replace(
    /```(?:kova_tool|tool_call|json)?\s*\n?(\{[\s\S]*?\})\s*\n?```/gi,
    (fullMatch, jsonBody: string) => {
      return tryParseToolObj(jsonBody) ? '' : fullMatch;
    },
  );

  // Pattern 2: <tool_call> { ... } </tool_call> (Qwen / Hermes format)
  remaining = remaining.replace(
    /<tool_call>\s*(\{[\s\S]*?\})\s*<\/tool_call>/gi,
    (fullMatch, jsonBody: string) => {
      return tryParseToolObj(jsonBody) ? '' : fullMatch;
    },
  );

  return {
    toolCalls,
    remainingText: remaining.trim(),
  };
}

/**
 * Produces an actionable, user-friendly connection troubleshooting message for local LLM errors.
 */
export function formatLocalLlmConnectionHint(
  provider: LocalLlmProviderId,
  baseUrl: string,
  errorMessage: string,
  options?: {
    diagnosisKind?: LocalConnectionDiagnosisKind;
    env?: BrowserEnvInfo;
    installedModels?: string[];
  },
): string {
  const preset = getProviderPreset(provider);
  const lower = errorMessage.toLowerCase();
  const kind = options?.diagnosisKind;
  const env = options?.env;

  if (kind === 'local_network_permission_blocked') {
    return `Your browser blocked this HTTPS site from accessing ${baseUrl} (Local Network Access permission). Click the tune/lock icon left of the URL bar → turn ON "Local network access" → reload (or click "Allow Local Network & Retry" below).`;
  }

  if (kind === 'cors_blocked') {
    if (provider === 'ollama') {
      return `Ollama IS running at ${baseUrl}, but it blocked browser requests (CORS). Run Fix-Ollama-For-Kova.cmd below to quit the tray app and restart with OLLAMA_ORIGINS="*", or switch to Gemini 4 Cloud.`;
    }
    return `${preset.name} IS running at ${baseUrl}, but CORS blocked browser access. Enable CORS in ${preset.name} and restart it.`;
  }

  if (kind === 'firefox_https_blocked') {
    return `Firefox blocked this HTTPS page from reaching ${baseUrl} (or Ollama CORS is not active). Run Fix-Ollama-For-Kova.cmd, turn off Firefox HTTPS-Only / Tracking Protection for this site, or open Kova in Edge/Chrome or switch to Gemini 4 Cloud.`;
  }

  if (kind === 'iframe_blocked') {
    return `This embedded preview frame blocked localhost access to ${baseUrl}. Open Kova in its own browser tab or switch to Gemini 4 Cloud.`;
  }

  if (kind === 'model_not_found' || lower.includes('404') || lower.includes('not found')) {
    if (options?.installedModels && options.installedModels.length === 0) {
      return `${preset.name} IS connected at ${baseUrl}, but no models are downloaded yet. Click "Pull qwen2.5-coder:3b (1.9 GB)" below or run "ollama pull qwen2.5-coder:3b" in your terminal.`;
    }
    const installedNote =
      options?.installedModels && options.installedModels.length > 0
        ? ` Installed models found: ${options.installedModels.slice(0, 5).join(', ')}.`
        : ' Click "Pull qwen2.5-coder:3b (1.9 GB)" below, or open Model Engine → Scan Models to pick an installed model.';
    return `${preset.name} IS connected at ${baseUrl}, but the selected model is not downloaded yet.${installedNote}`;
  }

  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('load failed') ||
    kind === 'server_offline'
  ) {
    if (provider === 'ollama') {
      const browserTip =
        env?.browserName === 'firefox' && env?.isHttpsOrigin
          ? ' In Firefox on HTTPS, also check the shield/lock icon (HTTPS-Only Mode & Tracking Protection) or use Edge/Chrome.'
          : '';
      return `Could not reach Ollama at ${baseUrl}. Quit the Ollama tray icon and run Fix-Ollama-For-Kova.cmd to restart with OLLAMA_ORIGINS="*".${browserTip}`;
    }
    if (provider === 'lmstudio') {
      return `Could not reach ${baseUrl}. In LM Studio, open Developer → Server Settings, turn ON "Enable CORS", start the server on port 1234, and click Scan Models.`;
    }
    if (provider === 'ergo') {
      return `Could not reach Amazon Ergo at ${baseUrl}. Start your DIY server first — LiteLLM Bedrock bridge on localhost:4000/v1, vLLM (--allowed-origins '["*"]') on localhost:8000/v1, or SGLang on localhost:30000/v1 — then click Scan Models.`;
    }
    return `Could not reach ${preset.name} at ${baseUrl}. Confirm the local server is running and allows browser CORS requests.`;
  }

  if (lower.includes('timeout') || lower.includes('abort')) {
    return `${preset.name} timed out at ${baseUrl}. Check that the model finished loading into RAM/VRAM and retry.`;
  }

  return `${preset.name} error: ${errorMessage}`;
}

export function formatActiveModelBadge(config: LlmRuntimeConfig): string {
  if (config.engine === 'cloud_gemini') {
    return 'Gemini 4 Cloud';
  }
  if (config.engine === 'cloud_open') {
    const provLabel =
      config.cloudProvider === 'nvidia'
        ? 'NIM'
        : config.cloudProvider === 'openrouter'
          ? 'OpenRouter'
          : config.cloudProvider === 'groq'
            ? 'Groq'
            : 'HF';
    const raw = (config.cloudModel || 'NVIDIA Nemotron').trim();
    const compact = raw.replace(/^nvidia\/(NVIDIA-)?/i, '');
    const shortModel = compact.length > 22 ? `${compact.slice(0, 20)}…` : compact;
    return `${provLabel} · ${shortModel}`;
  }
  const preset = getProviderPreset(config.provider);
  const shortModel = config.model.length > 22 ? `${config.model.slice(0, 20)}…` : config.model;
  return `${preset.shortName} · ${shortModel || 'No model'}`;
}

export interface LocalStreamChunk {
  contentDelta: string;
  thinkingDelta: string;
  done: boolean;
  promptTokens?: number;
  outputTokens?: number;
  evalDurationNs?: number;
}

/**
 * Parses one NDJSON line emitted by Ollama's streaming `POST /api/chat` (`stream: true`).
 */
export function parseOllamaStreamLine(rawLine: string): LocalStreamChunk | null {
  const line = rawLine.trim();
  if (!line) return null;
  try {
    const obj = JSON.parse(line) as {
      message?: { content?: unknown; thinking?: unknown };
      response?: unknown;
      done?: unknown;
      prompt_eval_count?: unknown;
      eval_count?: unknown;
      eval_duration?: unknown;
    };
    const contentDelta =
      typeof obj.message?.content === 'string'
        ? obj.message.content
        : typeof obj.response === 'string'
          ? obj.response
          : '';
    const thinkingDelta =
      typeof obj.message?.thinking === 'string' ? obj.message.thinking : '';
    return {
      contentDelta,
      thinkingDelta,
      done: Boolean(obj.done),
      promptTokens:
        typeof obj.prompt_eval_count === 'number' ? obj.prompt_eval_count : undefined,
      outputTokens: typeof obj.eval_count === 'number' ? obj.eval_count : undefined,
      evalDurationNs: typeof obj.eval_duration === 'number' ? obj.eval_duration : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Parses one SSE line (`data: ...`) emitted by OpenAI-compatible `/v1/chat/completions` (`stream: true`).
 */
export function parseOpenAiSseLine(rawLine: string): LocalStreamChunk | null {
  const line = rawLine.trim();
  if (!line || !line.startsWith('data:')) return null;
  const payload = line.slice(5).trim();
  if (!payload) return null;
  if (payload === '[DONE]') {
    return { contentDelta: '', thinkingDelta: '', done: true };
  }
  try {
    const obj = JSON.parse(payload) as {
      choices?: Array<{
        delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown };
        finish_reason?: unknown;
      }>;
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
    };
    const choice = obj.choices?.[0];
    const contentDelta = typeof choice?.delta?.content === 'string' ? choice.delta.content : '';
    const thinkingDelta =
      typeof choice?.delta?.reasoning_content === 'string'
        ? choice.delta.reasoning_content
        : typeof choice?.delta?.reasoning === 'string'
          ? choice.delta.reasoning
          : '';
    return {
      contentDelta,
      thinkingDelta,
      done: Boolean(choice?.finish_reason),
      promptTokens:
        typeof obj.usage?.prompt_tokens === 'number' ? obj.usage.prompt_tokens : undefined,
      outputTokens:
        typeof obj.usage?.completion_tokens === 'number' ? obj.usage.completion_tokens : undefined,
    };
  } catch {
    return null;
  }
}

export interface CompactLocalPromptOptions {
  soulMarkdown: string;
  prompt: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  contextBrief?: string;
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH' | 'MAX' | string;
  maxTokens?: number;
}

export interface CompactLocalPromptResult {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  numCtx: number;
  numPredict: number;
  keepAlive: string;
}

/**
 * Compacts system prompt & chat history and selects tight Ollama `num_ctx`/`num_predict`
 * budgets so 3B–14B local models prefill in ~1–3s instead of stalling on huge prompts.
 */
export function buildCompactLocalChatMessages(
  params: CompactLocalPromptOptions,
): CompactLocalPromptResult {
  const compactSoul = params.soulMarkdown.replace(/\s+\n/g, '\n').trim().slice(0, 850);
  const compactBrief = params.contextBrief ? params.contextBrief.trim().slice(0, 1200) : '';
  const systemText = [
    compactSoul || 'You are Kova, a concise, accurate autonomous AI assistant.',
    compactBrief ? `Additional Context:\n${compactBrief}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const recentHistory = params.history.slice(-6).map((m) => ({
    role: m.role,
    content:
      m.content.length > 1400
        ? `${m.content.slice(0, 1360)}\n…[truncated for fast local inference]`
        : m.content,
  }));

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: systemText },
    ...recentHistory,
    { role: 'user', content: params.prompt },
  ];

  const totalChars = messages.reduce((sum, m) => sum + m.content.length, 0);
  const numCtx = totalChars > 6000 ? 8192 : 4096;

  const level = (params.thinkingLevel ?? 'MEDIUM').toUpperCase();
  const depthPredict =
    level === 'LOW' ? 512 : level === 'MEDIUM' ? 1280 : level === 'MAX' ? 3072 : 2048;
  const maxConfigured =
    typeof params.maxTokens === 'number' && params.maxTokens > 0 ? params.maxTokens : 4096;
  const numPredict = Math.min(depthPredict, maxConfigured);

  return {
    messages,
    numCtx,
    numPredict,
    keepAlive: '30m',
  };
}

