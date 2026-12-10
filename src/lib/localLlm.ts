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
      'qwen2.5-coder:14b',
      'qwen2.5-coder:7b',
      'deepseek-r1:14b',
      'devstral:24b',
      'llama3.3:latest',
      'gemma3:12b',
      'codestral:22b',
      'phi4:14b',
    ],
    modelDownloadCatalog: [
      {
        id: 'qwen2.5-coder:14b',
        sizeLabel: '9.0 GB',
        downloadUrl: 'https://ollama.com/library/qwen2.5-coder:14b',
        pullCommand: 'ollama pull qwen2.5-coder:14b',
      },
      {
        id: 'qwen2.5-coder:7b',
        sizeLabel: '4.7 GB',
        downloadUrl: 'https://ollama.com/library/qwen2.5-coder:7b',
        pullCommand: 'ollama pull qwen2.5-coder:7b',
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
  | 'model_not_found'
  | 'unknown';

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
      headline: 'Firefox Blocked HTTPS → Localhost Connection (or CORS Not Restarted)',
      summary:
        'When opening an HTTPS site in Firefox, Firefox frequently blocks http://localhost requests or strict privacy shields reject local ports even while Ollama is running.',
      steps: [
        {
          title: '1. Run Fix-Ollama-For-Kova.cmd (sets OLLAMA_ORIGINS="*" & restarts tray app)',
          detail: 'First make sure Ollama itself allows requests from https://www.agentkova.com.',
          command: preset.corsHelpWin,
        },
        {
          title: '2. Best Fix for Windows: Use Microsoft Edge, Chrome, or Kova Desktop App',
          detail:
            'Edge, Chrome, and Kova Desktop treat http://127.0.0.1 and http://localhost as trusted local endpoints from HTTPS sites without Mixed-Content blocks.',
        },
        {
          title: '3. If staying in Firefox: try http://127.0.0.1:11434 or allow Mixed Content',
          detail:
            'Click the shield/lock icon in Firefox’s address bar and disable Enhanced Tracking Protection for this site, then click "Test 127.0.0.1".',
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
        title: `1. Restart ${preset.name} with CORS Enabled (Fixes 80% of issues)`,
        detail:
          params.provider === 'ollama'
            ? 'Double-click Fix-Ollama-For-Kova.cmd below (or run this PowerShell command — it stops the old tray app first so port 11434 does not conflict):'
            : preset.corsHelpWin,
        command: params.provider === 'ollama' ? preset.corsHelpWin : undefined,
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

  if (modelId.includes('/')) {
    const repoPart = modelId.split(':')[0];
    return {
      id: modelId,
      sizeLabel: provider === 'vllm' ? 'Hugging Face' : 'GGUF / HF',
      downloadUrl: `https://huggingface.co/${repoPart}`,
      pullCommand:
        provider === 'vllm'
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
): string {
  const preset = getProviderPreset(provider);
  const lower = errorMessage.toLowerCase();

  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('load failed')) {
    if (provider === 'ollama') {
      return `Could not reach ${baseUrl}. Even if Ollama is running, quit the Ollama tray icon first and restart with OLLAMA_ORIGINS="*" (or open Model Engine → download Fix-Ollama-For-Kova.cmd, and try Edge/Chrome or http://127.0.0.1:11434 if using Firefox).`;
    }
    if (provider === 'lmstudio') {
      return `Could not reach ${baseUrl}. In LM Studio, open Developer → Server Settings, turn ON "Enable CORS", start the server on port 1234, and click Scan Models.`;
    }
    return `Could not reach ${preset.name} at ${baseUrl}. Confirm the local server is running and allows browser CORS requests.`;
  }

  if (lower.includes('404') || lower.includes('not found')) {
    return `${preset.name} responded with 404 at ${baseUrl}. Verify the selected model is pulled/loaded (e.g. "ollama pull qwen2.5-coder:7b") and the endpoint path is right.`;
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
  const preset = getProviderPreset(config.provider);
  const shortModel = config.model.length > 22 ? `${config.model.slice(0, 20)}…` : config.model;
  return `${preset.shortName} · ${shortModel || 'No model'}`;
}
