import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCompactModelChip,
  formatMissionControlsLabel,
  formatModelAttributionLabel,
} from './workspaceControls.ts';
import type { LlmRuntimeConfig } from './types.ts';

const baseCloudConfig: LlmRuntimeConfig = {
  engine: 'cloud_gemini',
  provider: 'ollama',
  baseUrl: 'http://127.0.0.1:11434',
  model: 'qwen2.5-coder:7b',
  discoveredModels: [],
  contextWindow: 32768,
  temperature: 0.2,
  autoCompactEnabled: true,
  autoCompactThreshold: 0.85,
  toolCallingMode: 'auto',
};

describe('workspaceControls helpers', () => {
  it('formats standard mode concisely with depth and web', () => {
    assert.equal(
      formatMissionControlsLabel({
        executionMode: 'standard',
        thinkingLevel: 'HIGH',
        webSearchMode: 'live',
      }),
      'Deep · Web',
    );
  });

  it('includes non-default execution mode and deep web label', () => {
    assert.equal(
      formatMissionControlsLabel({
        executionMode: 'harness',
        thinkingLevel: 'XHIGH',
        webSearchMode: 'deep',
      }),
      'Harness² · Max · Deep Web',
    );
  });

  it('omits web label when web search is off', () => {
    assert.equal(
      formatMissionControlsLabel({
        executionMode: 'auto_decision',
        thinkingLevel: 'LOW',
        webSearchMode: 'off',
      }),
      'Auto Router · Fast',
    );
  });

  it('formats compact model chip accurately for cloud and local states', () => {
    assert.deepEqual(formatCompactModelChip(baseCloudConfig, 'idle'), {
      label: 'Gemini 4',
      tone: 'cloud',
    });

    assert.deepEqual(
      formatCompactModelChip({ ...baseCloudConfig, engine: 'local_llm' }, 'connected'),
      { label: 'qwen2.5-coder:7b', tone: 'ready' },
    );

    assert.deepEqual(
      formatCompactModelChip({ ...baseCloudConfig, engine: 'local_llm' }, 'offline'),
      { label: 'qwen2.5-coder:7b (Offline)', tone: 'warn' },
    );

    assert.deepEqual(
      formatCompactModelChip({ ...baseCloudConfig, engine: 'local_llm' }, 'no_models'),
      { label: 'Ollama · No model', tone: 'warn' },
    );

    assert.deepEqual(
      formatCompactModelChip(
        {
          ...baseCloudConfig,
          engine: 'cloud_open',
          cloudProvider: 'huggingface',
          cloudModel: 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16',
        },
        'idle',
      ),
      { label: 'HF · Nemotron 3.5 Super', tone: 'cloud' },
    );

    assert.deepEqual(
      formatCompactModelChip(
        {
          ...baseCloudConfig,
          engine: 'cloud_open',
          cloudProvider: 'nvidia',
          cloudModel: 'nvidia/nemotron-3.5-super-vl',
        },
        'idle',
      ),
      { label: 'NIM · Nemotron 3.5 Super', tone: 'cloud' },
    );

    assert.deepEqual(
      formatCompactModelChip(
        {
          ...baseCloudConfig,
          engine: 'cloud_open',
          cloudProvider: 'openrouter',
          cloudModel: 'openrouter/free',
        },
        'idle',
      ),
      { label: 'OpenRouter · Auto Free', tone: 'cloud' },
    );

    assert.deepEqual(
      formatCompactModelChip(
        {
          ...baseCloudConfig,
          engine: 'cloud_open',
          cloudProvider: 'openrouter',
          cloudModel: 'auto/coding:free',
        },
        'idle',
      ),
      { label: 'Auto · Coding', tone: 'cloud' },
    );
  });

  it('formats assistant reply model attribution labels cleanly', () => {
    assert.equal(formatModelAttributionLabel('auto/coding:free'), 'Auto · Coding');
    assert.equal(formatModelAttributionLabel('auto/reasoning:free'), 'Auto · Reasoning');
    assert.equal(formatModelAttributionLabel('gemini-4-hydrogen'), 'Gemini 4');
    assert.equal(formatModelAttributionLabel('gemini-2.5-flash'), 'Gemini Flash');
    assert.equal(formatModelAttributionLabel('nvidia/nemotron-3.5-super-vl'), 'Nemotron 3.5 Super');
    assert.equal(formatModelAttributionLabel('openrouter/free'), 'Auto Free');
    assert.equal(formatModelAttributionLabel(''), 'Gemini 4');
  });
});
