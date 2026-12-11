export type ErgoDeploymentRouteId = 'vllm' | 'sglang' | 'bedrock_litellm';

export interface ErgoDiyStep {
  stepNumber: number;
  title: string;
  detail: string;
  command?: string;
  windowsCommand?: string;
  note?: string;
}

export interface ErgoDeploymentRoute {
  id: ErgoDeploymentRouteId;
  shortTitle: string;
  title: string;
  defaultBaseUrl: string;
  defaultModelId: string;
  hardwareRequirement: string;
  summary: string;
  configFilename: string;
  steps: ErgoDiyStep[];
}

export interface ErgoScriptOptions {
  modelId?: string;
  tpSize?: number;
  port?: number;
  region?: string;
  includeSpeculativeDraft?: boolean;
}

export const ERGO_PRODUCT_URL = 'https://aws.amazon.com/products/ergo/';
export const ERGO_HUGGINGFACE_URL = 'https://huggingface.co/Amazon-FMR/Ergo';

export const ERGO_SPECS = {
  name: 'Amazon Ergo 1.0',
  totalParams: '1.1T MoE',
  activeParams: '55B active / token',
  experts: '256 routed + 1 shared expert',
  contextWindowTokens: 1_048_576,
  maxOutputTokens: 131_072,
  weightsFootprintMxfp4: '~626 GB (MXFP4)',
  weightsFootprintMxfp8: '~1.17 TB (MXFP8)',
  weightsFootprintBf16: '~2.22 TB (BF16)',
  bedrockPricing: '$1 / 1M input · $3 / 1M output · $0.03 / 1M cached',
} as const;

const SAFE_MODEL_ID_RE = /^[A-Za-z0-9._:/-]{2,120}$/;
const SAFE_REGION_RE = /^[a-z]{2}-[a-z]+-\d+$/;

export function sanitizeErgoConfigOptions(options?: ErgoScriptOptions): {
  modelId: string;
  tpSize: number;
  port: number;
  region: string;
  includeSpeculativeDraft: boolean;
} {
  const rawModel = options?.modelId?.trim() ?? '';
  const modelId = SAFE_MODEL_ID_RE.test(rawModel) ? rawModel : 'Amazon-FMR/Ergo';
  const rawTp = Number(options?.tpSize);
  const tpSize = Number.isInteger(rawTp) && rawTp >= 1 && rawTp <= 64 ? rawTp : 8;
  const rawPort = Number(options?.port);
  const port = Number.isInteger(rawPort) && rawPort >= 1024 && rawPort <= 65535 ? rawPort : 8000;
  const rawRegion = options?.region?.trim().toLowerCase() ?? '';
  const region = SAFE_REGION_RE.test(rawRegion) ? rawRegion : 'us-west-2';
  return {
    modelId,
    tpSize,
    port,
    region,
    includeSpeculativeDraft: Boolean(options?.includeSpeculativeDraft),
  };
}

export function buildErgoLiteLlmConfigYaml(options?: ErgoScriptOptions): string {
  const safe = sanitizeErgoConfigOptions(options);
  return [
    '# LiteLLM local proxy configuration for Amazon Ergo 1.0 on Amazon Bedrock',
    '# Run: litellm --config ergo-litellm.yaml --port 4000 --host 127.0.0.1',
    'model_list:',
    '  - model_name: global.amazon.ergo-1.0',
    '    litellm_params:',
    '      model: bedrock/global.amazon.ergo-1.0',
    `      aws_region_name: ${safe.region}`,
    '  - model_name: us.amazon.ergo-1.0',
    '    litellm_params:',
    '      model: bedrock/us.amazon.ergo-1.0',
    `      aws_region_name: ${safe.region}`,
    '',
    'litellm_settings:',
    '  drop_params: true',
    '',
    'general_settings:',
    '  allow_credentials: true',
    '  # Enable CORS so Kova can connect directly from any browser tab',
    '  allowed_origins:',
    '    - "*"',
    '',
  ].join('\n');
}

export function buildErgoVllmLaunchScript(options?: ErgoScriptOptions): string {
  const safe = sanitizeErgoConfigOptions({ port: 8000, ...options });
  const speculativeBlock = safe.includeSpeculativeDraft
    ? `  --speculative-config '{"method":"dspark","model":"Amazon-FMR/Ergo-dspark","num_speculative_tokens":8,"attention_backend":"FLASH_ATTN"}' \\`
    : '';
  const lines = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    '',
    `# Amazon Ergo 1.0 open-weights local OpenAI server via vLLM (${safe.modelId})`,
    '# Requires HF access & multi-GPU node (e.g. 8x H100/H200/B200 for ~626 GB MXFP4)',
    'export VLLM_USE_RUST_FRONTEND=1',
    '',
    `vllm serve "${safe.modelId}" \\`,
    `  --host 127.0.0.1 \\`,
    `  --port ${safe.port} \\`,
    `  --tensor-parallel-size ${safe.tpSize} \\`,
    '  --enable-expert-parallel \\',
    '  --max-model-len 1048576 \\',
    '  --enable-prefix-caching \\',
    '  --enable-auto-tool-choice \\',
    '  --tool-call-parser ergo \\',
    '  --reasoning-parser ergo \\',
    ...(speculativeBlock ? [speculativeBlock] : []),
    `  --allowed-origins '["*"]'`,
    '',
  ];
  return lines.join('\n');
}

export function buildErgoSglangLaunchScript(options?: ErgoScriptOptions): string {
  const safe = sanitizeErgoConfigOptions({ port: 30000, ...options });
  return [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    '',
    `# Amazon Ergo 1.0 day-one native server via SGLang (${safe.modelId})`,
    `python3 -m sglang.launch_server \\`,
    `  --model-path "${safe.modelId}" \\`,
    `  --tp ${safe.tpSize} \\`,
    `  --host 127.0.0.1 \\`,
    `  --port ${safe.port} \\`,
    `  --allowed-origins '*'`,
    '',
  ].join('\n');
}

export const ERGO_DIY_ROUTES: ErgoDeploymentRoute[] = [
  {
    id: 'bedrock_litellm',
    shortTitle: 'Bedrock Local Bridge (Any PC)',
    title: 'DIY Local Bridge → Amazon Bedrock (No 626 GB GPU Needed)',
    defaultBaseUrl: 'http://localhost:4000/v1',
    defaultModelId: 'global.amazon.ergo-1.0',
    hardwareRequirement: 'Any Windows, macOS, or Linux PC · ~100 MB RAM · AWS Bedrock pay-per-token',
    summary:
      'Recommended for laptops & desktops: run a lightweight local LiteLLM OpenAI proxy on localhost:4000 that forwards Kova requests securely to Amazon Ergo 1.0 on Bedrock with zero CORS issues.',
    configFilename: 'ergo-litellm.yaml',
    steps: [
      {
        stepNumber: 1,
        title: '1. Enable Amazon Ergo 1.0 in AWS Bedrock',
        detail:
          'Open AWS Console → Amazon Bedrock → Model access (or API Keys) in us-west-2 / global inference, enable Amazon Ergo 1.0, and copy your AWS_BEARER_TOKEN_BEDROCK or IAM credentials.',
      },
      {
        stepNumber: 2,
        title: '2. Install LiteLLM Proxy & Boto3 locally',
        detail: 'Requires Python 3.10+. Installs the OpenAI-compatible local proxy and AWS SDK.',
        command: 'pip install -U "litellm[proxy]" boto3',
      },
      {
        stepNumber: 3,
        title: '3. Download ergo-litellm.yaml & launch the bridge',
        detail:
          'Click "Download ergo-litellm.yaml" below, set your Bedrock key in your terminal, and start the local bridge on port 4000.',
        command:
          'export AWS_BEARER_TOKEN_BEDROCK="YOUR_AWS_KEY" && litellm --config ergo-litellm.yaml --port 4000 --host 127.0.0.1',
        windowsCommand:
          '$env:AWS_BEARER_TOKEN_BEDROCK="YOUR_AWS_KEY"; litellm --config ergo-litellm.yaml --port 4000 --host 127.0.0.1',
      },
      {
        stepNumber: 4,
        title: '4. Apply http://localhost:4000/v1 & Scan Models in Kova',
        detail:
          'Click "Use This Route" below, then click "Scan Models" above and "Save & Activate". Kova will route Code Agent, Workspace, and /compact straight through your local Ergo bridge.',
      },
    ],
  },
  {
    id: 'vllm',
    shortTitle: 'vLLM Self-Host (GPU Node)',
    title: 'DIY Open-Weights Self-Host with vLLM (OpenAI Server)',
    defaultBaseUrl: 'http://localhost:8000/v1',
    defaultModelId: 'Amazon-FMR/Ergo',
    hardwareRequirement: '626 GB+ VRAM (8× H100/H200/B200/MI300X cluster or rented EC2 P5e/P6 GPU node)',
    summary:
      'Run Amazon-FMR/Ergo open weights on your own multi-GPU workstation, homelab, or rented cloud GPU node. Requires Ergo native parser flags so reasoning and tool calls work cleanly.',
    configFilename: 'start-ergo-vllm.sh',
    steps: [
      {
        stepNumber: 1,
        title: '1. Install vLLM & authenticate Hugging Face CLI',
        detail:
          'Amazon-FMR/Ergo weights (626 GB MXFP4 / 1.17 TB MXFP8 / 2.22 TB BF16) are hosted on Hugging Face.',
        command: 'pip install -U vllm huggingface_hub && hf auth login',
      },
      {
        stepNumber: 2,
        title: '2. Start vLLM with --tool-call-parser ergo & --reasoning-parser ergo',
        detail:
          'CRITICAL: Both Ergo parsers and --allowed-origins \'["*"]\' must be enabled so tool calls do not leak as raw text and browser requests succeed.',
        command:
          'VLLM_USE_RUST_FRONTEND=1 vllm serve Amazon-FMR/Ergo --host 127.0.0.1 --port 8000 --tensor-parallel-size 8 --enable-expert-parallel --max-model-len 1048576 --enable-auto-tool-choice --tool-call-parser ergo --reasoning-parser ergo --allowed-origins \'["*"]\'',
        note: 'Optional Docker image: docker run --gpus all --ipc=host -p 8000:8000 -e VLLM_USE_RUST_FRONTEND=1 vllm/vllm-openai:amazon-fmr-ergo Amazon-FMR/Ergo --enable-auto-tool-choice --tool-call-parser ergo --reasoning-parser ergo --allowed-origins \'["*"]\'',
      },
      {
        stepNumber: 3,
        title: '3. Tunnel remote GPU node to localhost (skip if running locally)',
        detail:
          'If your GPU cluster is on EC2, RunPod, or Lambda, forward port 8000 over SSH to keep the endpoint private on your PC.',
        command: 'ssh -N -L 8000:127.0.0.1:8000 ubuntu@YOUR_GPU_SERVER_IP',
      },
      {
        stepNumber: 4,
        title: '4. Apply http://localhost:8000/v1 & Scan Models in Kova',
        detail:
          'Click "Use This Route", click "Scan Models" to detect Amazon-FMR/Ergo, then click "Save & Activate".',
      },
    ],
  },
  {
    id: 'sglang',
    shortTitle: 'SGLang Self-Host (Native)',
    title: 'DIY Open-Weights Self-Host with SGLang (Day-One Native)',
    defaultBaseUrl: 'http://localhost:30000/v1',
    defaultModelId: 'Amazon-FMR/Ergo',
    hardwareRequirement: '626 GB+ VRAM (8× H100/H200/B200/MI300X multi-GPU node)',
    summary:
      'SGLang ships day-one support for Amazon-FMR/Ergo architecture, reasoning blocks, and high-throughput multi-GPU serving on port 30000.',
    configFilename: 'start-ergo-sglang.sh',
    steps: [
      {
        stepNumber: 1,
        title: '1. Install SGLang & log in to Hugging Face',
        detail: 'Install SGLang with CUDA kernels and authenticate to pull Amazon-FMR/Ergo.',
        command: 'pip install -U sglang huggingface_hub && hf auth login',
      },
      {
        stepNumber: 2,
        title: '2. Launch SGLang OpenAI server with CORS allowed',
        detail: 'SGLang automatically loads Ergo tokenizer, reasoning, and tool-calling presets.',
        command:
          'python3 -m sglang.launch_server --model-path Amazon-FMR/Ergo --tp 8 --host 127.0.0.1 --port 30000 --allowed-origins \'*\'',
      },
      {
        stepNumber: 3,
        title: '3. Forward port 30000 via SSH (if on a remote GPU node)',
        detail: 'Bind remote port 30000 cleanly to your local machine.',
        command: 'ssh -N -L 30000:127.0.0.1:30000 ubuntu@YOUR_GPU_SERVER_IP',
      },
      {
        stepNumber: 4,
        title: '4. Apply http://localhost:30000/v1 & Scan Models in Kova',
        detail:
          'Click "Use This Route", click "Scan Models" above, and click "Save & Activate".',
      },
    ],
  },
];

export function getErgoRoute(routeId: ErgoDeploymentRouteId): ErgoDeploymentRoute {
  return ERGO_DIY_ROUTES.find((r) => r.id === routeId) ?? ERGO_DIY_ROUTES[0];
}

export function getErgoScriptForRoute(
  routeId: ErgoDeploymentRouteId,
  options?: ErgoScriptOptions,
): { filename: string; content: string } {
  if (routeId === 'vllm') {
    return {
      filename: 'start-ergo-vllm.sh',
      content: buildErgoVllmLaunchScript(options),
    };
  }
  if (routeId === 'sglang') {
    return {
      filename: 'start-ergo-sglang.sh',
      content: buildErgoSglangLaunchScript(options),
    };
  }
  return {
    filename: 'ergo-litellm.yaml',
    content: buildErgoLiteLlmConfigYaml(options),
  };
}
