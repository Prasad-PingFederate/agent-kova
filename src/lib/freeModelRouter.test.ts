import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFreeRouteFallbackChain,
  candidateHealthKey,
  computeCooldownMs,
  formatAutoRouteBadge,
  isFreeAutoRouteAlias,
  isRetryableFallbackStatus,
  normalizeFreeAutoAlias,
} from './freeModelRouter.ts';

test('auto-route alias helpers detect and normalize all FreeAI-style aliases', () => {
  assert.equal(isFreeAutoRouteAlias('auto/coding:free'), true);
  assert.equal(isFreeAutoRouteAlias('auto/reasoning:free'), true);
  assert.equal(isFreeAutoRouteAlias('auto/chat:free'), true);
  assert.equal(isFreeAutoRouteAlias('auto/free'), true);
  assert.equal(isFreeAutoRouteAlias('auto'), true);
  assert.equal(isFreeAutoRouteAlias('gpt-4o'), false);

  assert.equal(normalizeFreeAutoAlias('AUTO/CODING:FREE'), 'auto/coding:free');
  assert.equal(normalizeFreeAutoAlias('auto'), 'auto/free');
  assert.equal(formatAutoRouteBadge('auto/coding:free'), 'Auto · Coding');
  assert.equal(formatAutoRouteBadge('nvidia/nemotron-3.5-super-vl-120b-a12b'), null);
});

test('buildFreeRouteFallbackChain filters to configured providers and prioritizes task strength', () => {
  const codingChain = buildFreeRouteFallbackChain({
    alias: 'auto/coding:free',
    configuredProviders: { huggingface: true, groq: true, nvidia: false, openrouter: false },
  });
  assert.equal(codingChain.length > 0, true);
  assert.equal(
    codingChain.every((c) => c.provider === 'huggingface' || c.provider === 'groq'),
    true,
  );
  assert.equal(codingChain[0].model, 'Qwen/Qwen2.5-Coder-32B-Instruct');

  const chatChain = buildFreeRouteFallbackChain({
    alias: 'auto/chat:free',
    configuredProviders: { huggingface: true, groq: true, nvidia: false, openrouter: false },
  });
  assert.equal(chatChain[0].provider, 'groq');
});

test('buildFreeRouteFallbackChain demotes cooled-down models behind healthy fallbacks', () => {
  const now = 1_700_000_000_000;
  const cooledKey = candidateHealthKey('huggingface', 'Qwen/Qwen2.5-Coder-32B-Instruct');
  const chain = buildFreeRouteFallbackChain({
    alias: 'auto/coding:free',
    configuredProviders: { huggingface: true, groq: true },
    nowMs: now,
    healthByKey: {
      [cooledKey]: {
        key: cooledKey,
        provider: 'huggingface',
        model: 'Qwen/Qwen2.5-Coder-32B-Instruct',
        successCount: 1,
        failureCount: 2,
        rateLimitCount: 2,
        avgLatencyMs: 900,
        cooldownUntilMs: now + 60_000,
      },
    },
  });

  assert.notEqual(chain[0].model, 'Qwen/Qwen2.5-Coder-32B-Instruct');
  assert.equal(
    chain[chain.length - 1].model,
    'Qwen/Qwen2.5-Coder-32B-Instruct',
  );
});

test('retryability and cooldown clamping behave safely', () => {
  assert.equal(isRetryableFallbackStatus(429), true);
  assert.equal(isRetryableFallbackStatus(503), true);
  assert.equal(isRetryableFallbackStatus(404), true);
  assert.equal(isRetryableFallbackStatus(400), false);
  assert.equal(isRetryableFallbackStatus(401), false);
  assert.equal(computeCooldownMs(429), 60_000);
  assert.equal(computeCooldownMs(429, 2), 10_000);
  assert.equal(computeCooldownMs(429, 999), 300_000);
});
