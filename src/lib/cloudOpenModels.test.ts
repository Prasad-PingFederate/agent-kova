import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOUD_OPEN_PROVIDERS,
  CURATED_NVIDIA_AND_FREE_MODELS,
  detectCloudProviderFromApiKey,
  formatCloudOpenErrorHint,
  getCloudOpenProviderSpec,
  isFreeCloudModelId,
  isNvidiaModelId,
  mapHfModelToNvidiaNimId,
  mergeAndRankCloudModels,
  normalizeHfHubNvidiaModels,
  normalizeOpenAiModelsResponse,
  resolveHfRoutedModelId,
  validateCloudModelId,
} from './cloudOpenModels.ts';

describe('cloudOpenModels catalog and helpers', () => {
  it('defines host-pinned HTTPS endpoints for Hugging Face, NVIDIA NIM, OpenRouter, and Groq', () => {
    const ids = CLOUD_OPEN_PROVIDERS.map((p) => p.id);
    assert.deepEqual(ids, ['huggingface', 'nvidia', 'openrouter', 'groq']);

    const hf = getCloudOpenProviderSpec('huggingface');
    assert.equal(hf.envVar, 'HF_TOKEN');
    assert.equal(hf.allowedHost, 'router.huggingface.co');
    assert.equal(hf.chatCompletionsUrl, 'https://router.huggingface.co/v1/chat/completions');

    const nv = getCloudOpenProviderSpec('nvidia');
    assert.equal(nv.envVar, 'NVIDIA_API_KEY');
    assert.equal(nv.allowedHost, 'integrate.api.nvidia.com');
    assert.equal(nv.defaultModel, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  });

  it('includes NVIDIA Nemotron 3.5 Super VL and Nemotron v3 curated models', () => {
    const vl = CURATED_NVIDIA_AND_FREE_MODELS.find(
      (m) => m.id === 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16',
    );
    assert.ok(vl);
    assert.equal(vl.isNvidia, true);
    assert.equal(vl.modality, 'vision-language');

    const nimVl = CURATED_NVIDIA_AND_FREE_MODELS.find(
      (m) => m.id === 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    );
    assert.ok(nimVl);
    assert.equal(nimVl.provider, 'nvidia');
    assert.equal(nimVl.supportsChat, true);

    const orFree = CURATED_NVIDIA_AND_FREE_MODELS.find(
      (m) => m.id === 'nvidia/nemotron-3-super-120b-a12b:free',
    );
    assert.ok(orFree);
    assert.equal(orFree.provider, 'openrouter');
    assert.equal(orFree.isFreeTier, true);
  });

  it('detects provider from key prefix and maps HF Nemotron IDs to live NVIDIA NIM IDs', () => {
    assert.equal(detectCloudProviderFromApiKey('nvapi-xyz123'), 'nvidia');
    assert.equal(detectCloudProviderFromApiKey('hf_xyz123'), 'huggingface');
    assert.equal(detectCloudProviderFromApiKey('sk-or-v1-xyz123'), 'openrouter');
    assert.equal(detectCloudProviderFromApiKey('gsk_xyz123'), 'groq');
    assert.equal(detectCloudProviderFromApiKey('unknown-token'), null);

    assert.equal(
      mapHfModelToNvidiaNimId('nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16'),
      'nvidia/nemotron-3.5-super-vl-120b-a12b',
    );
    assert.equal(
      mapHfModelToNvidiaNimId('nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4:fastest'),
      'nvidia/nemotron-3.5-super-vl-120b-a12b',
    );
    assert.equal(
      mapHfModelToNvidiaNimId('nvidia/nemotron-3.5-lightning-30b-a3b'),
      'nvidia/nemotron-3.5-lightning-30b-a3b',
    );
    assert.equal(
      mapHfModelToNvidiaNimId('nvidia/cosmos-reason2-8b'),
      'nvidia/cosmos-reason2-8b',
    );
  });

  it('detects NVIDIA and free-tier model IDs accurately', () => {
    assert.equal(isNvidiaModelId('nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4'), true);
    assert.equal(isNvidiaModelId('qwen/qwen3-coder:free'), false);

    assert.equal(isFreeCloudModelId('nvidia/nemotron-3-super-120b-a12b:free'), true);
    assert.equal(isFreeCloudModelId('custom/model', { prompt: '0', completion: '0' }), true);
    assert.equal(isFreeCloudModelId('openai/gpt-4o', { prompt: '0.005', completion: '0.015' }), false);
  });

  it('validates cloud model IDs and appends Hugging Face routing preference cleanly', () => {
    assert.equal(validateCloudModelId('').ok, false);
    assert.equal(validateCloudModelId('bad model/../../x').ok, false);
    const valid = validateCloudModelId('nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16');
    assert.equal(valid.ok, true);

    assert.equal(
      resolveHfRoutedModelId('nvidia/NVIDIA-Nemotron-3-Super-120B-A12B', 'fastest'),
      'nvidia/NVIDIA-Nemotron-3-Super-120B-A12B:fastest',
    );
    assert.equal(
      resolveHfRoutedModelId('nvidia/NVIDIA-Nemotron-3-Super-120B-A12B:together', 'fastest'),
      'nvidia/NVIDIA-Nemotron-3-Super-120B-A12B:together',
    );
  });

  it('normalizes OpenRouter / NIM /v1/models payloads and Hugging Face Hub author=nvidia lists', () => {
    const openAiModels = normalizeOpenAiModelsResponse('openrouter', {
      data: [
        {
          id: 'nvidia/nemotron-3-super-120b-a12b:free',
          name: 'NVIDIA Nemotron 3 Super (free)',
          context_length: 262144,
          pricing: { prompt: '0', completion: '0' },
        },
        {
          id: 'anthropic/claude-opus-4',
          pricing: { prompt: '0.015', completion: '0.075' },
        },
      ],
    });
    assert.equal(openAiModels.length, 2);
    assert.equal(openAiModels[0].isNvidia, true);
    assert.equal(openAiModels[0].isFreeTier, true);
    assert.equal(openAiModels[1].isFreeTier, false);

    const nimModels = normalizeOpenAiModelsResponse('nvidia', {
      data: [
        {
          id: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
          context_window: 131072,
        },
        {
          id: 'nvidia/nemotron-3.5-decision-8b',
          supported_endpoints: ['/v1/decisions', '/v1/systemone'],
        },
        {
          id: 'nvidia/nvclip',
        },
        {
          id: 'qwen/qwen4-35b-a3b',
          context_window: 1048576,
        },
      ],
    });
    assert.equal(nimModels.length, 4);
    assert.equal(nimModels[0].supportsChat, true);
    assert.equal(nimModels[0].contextLength, 131072);
    assert.equal(nimModels[1].supportsChat, false);
    assert.equal(nimModels[1].modality, 'decision');
    assert.equal(nimModels[2].supportsChat, false);
    assert.equal(nimModels[3].supportsChat, true);
    assert.equal(nimModels[3].contextLength, 1048576);

    const hfHub = normalizeHfHubNvidiaModels([
      {
        id: 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16',
        pipeline_tag: 'image-text-to-text',
        likes: 151,
        downloads: 92900,
        inferenceProviderMapping: [{ provider: 'novita' }],
      },
      {
        id: 'nvidia/NVIDIA-Nemotron-3.5-Embed-1B-v1',
        pipeline_tag: 'feature-extraction',
        likes: 40,
      },
    ]);
    assert.equal(hfHub.length, 2);
    assert.equal(hfHub[0].modality, 'vision-language');
    assert.equal(hfHub[0].inferenceReady, true);
    assert.equal(hfHub[1].supportsChat, false);
  });

  it('merges curated + live models, pins NVIDIA chat-ready models first, and supports filters', () => {
    const inferenceDiscovered = normalizeHfHubNvidiaModels(
      [
        {
          id: 'nvidia/Nemotron-Custom-Test-30B',
          pipeline_tag: 'text-generation',
          likes: 99,
        },
      ],
      { fromInferenceProviderQuery: true },
    );
    const generalDiscovered = normalizeHfHubNvidiaModels([
      {
        id: 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16',
        pipeline_tag: 'image-text-to-text',
        likes: 151,
      },
      {
        id: 'nvidia/Unregistered-Weight-Only-30B',
        pipeline_tag: 'text-generation',
        likes: 900,
      },
    ]);
    const ranked = mergeAndRankCloudModels(
      'huggingface',
      CURATED_NVIDIA_AND_FREE_MODELS,
      [...inferenceDiscovered, ...generalDiscovered],
      { nvidiaOnly: true },
    );
    assert.ok(ranked.length >= 8);
    assert.ok(ranked.every((m) => m.isNvidia));
    const customLive = ranked.find((m) => m.id === 'nvidia/Nemotron-Custom-Test-30B');
    assert.equal(customLive?.inferenceReady, true);
    const superVl = ranked.find((m) => m.id === 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16');
    assert.equal(superVl?.inferenceReady, true);
    const superVlIdx = ranked.findIndex((m) => m.id === 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16');
    const weightOnlyIdx = ranked.findIndex((m) => m.id === 'nvidia/Unregistered-Weight-Only-30B');
    assert.ok(superVlIdx < weightOnlyIdx);
  });

  it('formats actionable HF and NVIDIA error hints', () => {
    const hf403 = formatCloudOpenErrorHint(
      'huggingface',
      403,
      'Forbidden',
      'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16',
    );
    assert.ok(hf403.includes('Make calls to Inference Providers'));

    const nim401 = formatCloudOpenErrorHint(
      'nvidia',
      401,
      'Unauthorized',
      'nvidia/nemotron-3-super-120b-a12b',
    );
    assert.ok(nim401.includes('NVIDIA_API_KEY'));
  });
});
