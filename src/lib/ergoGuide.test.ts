import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildErgoLiteLlmConfigYaml,
  buildErgoSglangLaunchScript,
  buildErgoSnapshotDownloadCommand,
  buildErgoVllmLaunchScript,
  ERGO_DIY_ROUTES,
  ERGO_HUGGINGFACE_URL,
  ERGO_PRODUCT_URL,
  ERGO_WEIGHT_VARIANTS,
  getErgoRoute,
  getErgoScriptForRoute,
  sanitizeErgoConfigOptions,
} from './ergoGuide.ts';

test('sanitizeErgoConfigOptions validates bounds and rejects unsafe model/region strings', () => {
  const safe = sanitizeErgoConfigOptions({
    modelId: 'Amazon-FMR/Ergo; rm -rf /',
    tpSize: 999,
    port: 80,
    region: 'BAD REGION!!',
    includeSpeculativeDraft: true,
  });
  assert.equal(safe.modelId, 'Amazon-FMR/Ergo');
  assert.equal(safe.tpSize, 8);
  assert.equal(safe.port, 8000);
  assert.equal(safe.region, 'us-west-2');
  assert.equal(safe.includeSpeculativeDraft, true);

  const custom = sanitizeErgoConfigOptions({
    modelId: 'Amazon-FMR/Ergo-mxfp8',
    tpSize: 16,
    port: 8088,
    region: 'us-east-1',
  });
  assert.equal(custom.modelId, 'Amazon-FMR/Ergo-mxfp8');
  assert.equal(custom.tpSize, 16);
  assert.equal(custom.port, 8088);
  assert.equal(custom.region, 'us-east-1');
});

test('buildErgoLiteLlmConfigYaml generates valid Bedrock routes and CORS settings', () => {
  const yaml = buildErgoLiteLlmConfigYaml({ region: 'eu-west-1' });
  assert.ok(yaml.includes('model: bedrock/global.amazon.ergo-1.0'));
  assert.ok(yaml.includes('aws_region_name: eu-west-1'));
  assert.ok(yaml.includes('allowed_origins:'));
  assert.ok(yaml.includes('- "*"'));
});

test('buildErgoVllmLaunchScript and buildErgoSglangLaunchScript include Ergo parsers, CORS flags, and snapshot_download fallback', () => {
  const vllm = buildErgoVllmLaunchScript({
    modelId: 'Amazon-FMR/Ergo',
    tpSize: 8,
    port: 8000,
    includeSpeculativeDraft: true,
  });
  assert.ok(vllm.includes('VLLM_USE_RUST_FRONTEND=1'));
  assert.ok(vllm.includes('--tool-call-parser ergo'));
  assert.ok(vllm.includes('--reasoning-parser ergo'));
  assert.ok(vllm.includes('--allowed-origins \'["*"]\''));
  assert.ok(vllm.includes('Amazon-FMR/Ergo-dspark'));
  assert.ok(vllm.includes('snapshot_download('));

  const sglang = buildErgoSglangLaunchScript({ port: 30000, tpSize: 8 });
  assert.ok(sglang.includes('sglang.launch_server'));
  assert.ok(sglang.includes('--model-path "Amazon-FMR/Ergo"'));
  assert.ok(sglang.includes('--port 30000'));
  assert.ok(sglang.includes('--allowed-origins \'*\''));
  assert.ok(sglang.includes('snapshot_download('));
});

test('buildErgoSnapshotDownloadCommand supports huggingface_hub 2.x PowerShell and Unix invocations', () => {
  assert.equal(ERGO_WEIGHT_VARIANTS.length, 3);
  const psCmd = buildErgoSnapshotDownloadCommand({
    repoId: 'Amazon-FMR/Ergo-bf16',
    localDir: './Amazon-Ergo-BF16',
    shell: 'powershell',
    includeTokenEnv: true,
  });
  assert.ok(psCmd.includes('$env:HF_TOKEN='));
  assert.ok(psCmd.includes("snapshot_download(repo_id='Amazon-FMR/Ergo-bf16', local_dir='./Amazon-Ergo-BF16')"));

  const unsafeDirCmd = buildErgoSnapshotDownloadCommand({
    repoId: 'Amazon-FMR/Ergo',
    localDir: '../../etc/passwd',
    shell: 'unix',
  });
  assert.ok(unsafeDirCmd.includes("local_dir='./Amazon-Ergo'"));
});

test('ERGO_DIY_ROUTES covers Bedrock LiteLLM bridge, vLLM, and SGLang with downloadable files', () => {
  assert.equal(ERGO_PRODUCT_URL, 'https://aws.amazon.com/products/ergo/');
  assert.equal(ERGO_HUGGINGFACE_URL, 'https://huggingface.co/Amazon-FMR/Ergo');
  assert.equal(ERGO_DIY_ROUTES.length, 3);

  for (const route of ERGO_DIY_ROUTES) {
    assert.ok(route.steps.length >= 4, `${route.id} should have full step-by-step DIY instructions`);
    assert.ok(route.defaultBaseUrl.startsWith('http://localhost:'));
    const script = getErgoScriptForRoute(route.id);
    assert.equal(script.filename, route.configFilename);
    assert.ok(script.content.length > 80);
  }

  assert.equal(getErgoRoute('bedrock_litellm').defaultModelId, 'global.amazon.ergo-1.0');
  assert.equal(getErgoRoute('vllm').defaultBaseUrl, 'http://localhost:8000/v1');
  assert.equal(getErgoRoute('sglang').defaultBaseUrl, 'http://localhost:30000/v1');
});
