import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isAllowedSecretEnvName,
  isHostAllowedForSecretEnv,
  KNOWN_SECRET_PROVIDERS,
  maskSecretOccurrences,
  sanitizeProxyHeaderName,
} from './secretsCatalog.ts';

test('isAllowedSecretEnvName permits catalog/custom API secrets and blocks system vars & client prefixes', () => {
  assert.equal(isAllowedSecretEnvName('GEMINI_API_KEY'), true);
  assert.equal(isAllowedSecretEnvName('GOOGLE_API_KEY'), true);
  assert.equal(isAllowedSecretEnvName('OPENAI_API_KEY'), true);
  assert.equal(isAllowedSecretEnvName('HF_TOKEN'), true);
  assert.equal(isAllowedSecretEnvName('NVIDIA_API_KEY'), true);
  assert.equal(isAllowedSecretEnvName('KOVA_SECRET_CRM'), true);
  assert.equal(isAllowedSecretEnvName('STRIPE_API_KEY'), true);

  assert.equal(isAllowedSecretEnvName('PATH'), false);
  assert.equal(isAllowedSecretEnvName('NODE_ENV'), false);
  assert.equal(isAllowedSecretEnvName('DATABASE_URL'), false);
  assert.equal(isAllowedSecretEnvName('SESSION_SECRET'), false);
  assert.equal(isAllowedSecretEnvName('VITE_GEMINI_API_KEY'), false);
  assert.equal(isAllowedSecretEnvName('lowercase_key'), false);
  assert.equal(isAllowedSecretEnvName('BAD;ENV'), false);
});

test('maskSecretOccurrences redacts injected secrets from echoed API output', () => {
  const raw = '{"headers":{"Authorization":"Bearer sk-test-secret-987654"},"ok":true}';
  const masked = maskSecretOccurrences(raw, 'sk-test-secret-987654');
  assert.ok(!masked.includes('sk-test-secret-987654'));
  assert.ok(masked.includes('[REDACTED_SECRET]'));
});

test('sanitizeProxyHeaderName rejects hop-by-hop/host headers and preserves valid custom headers', () => {
  assert.equal(sanitizeProxyHeaderName('X-Custom-Auth'), 'X-Custom-Auth');
  assert.equal(sanitizeProxyHeaderName('Host'), 'X-API-Key');
  assert.equal(sanitizeProxyHeaderName('Cookie'), 'X-API-Key');
  assert.equal(sanitizeProxyHeaderName('Bad Header\r\n'), 'X-API-Key');
});

test('KNOWN_SECRET_PROVIDERS and host allowlists support HF Router and NVIDIA NIM', () => {
  assert.ok(KNOWN_SECRET_PROVIDERS.length >= 10);
  assert.ok(KNOWN_SECRET_PROVIDERS.some((p) => p.envVar === 'GOOGLE_API_KEY'));
  assert.ok(KNOWN_SECRET_PROVIDERS.some((p) => p.envVar === 'NVIDIA_API_KEY'));
  assert.ok(KNOWN_SECRET_PROVIDERS.some((p) => p.envVar === 'CUSTOM_API_KEY'));
  assert.equal(isHostAllowedForSecretEnv('HF_TOKEN', 'router.huggingface.co'), true);
  assert.equal(isHostAllowedForSecretEnv('HF_TOKEN', 'evil.example.com'), false);
  assert.equal(isHostAllowedForSecretEnv('NVIDIA_API_KEY', 'integrate.api.nvidia.com'), true);
});
