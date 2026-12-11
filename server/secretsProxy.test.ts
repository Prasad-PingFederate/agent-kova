import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getGeminiOrGoogleApiKey,
  getServerSecretsStatus,
  isPrivateOrReservedIp,
  validateAndResolveExternalUrl,
} from './secretsProxy';

test('isPrivateOrReservedIp blocks loopback, RFC1918, metadata, CGNAT, and IPv6 local/multicast', () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('10.0.0.5'), true);
  assert.equal(isPrivateOrReservedIp('172.16.0.1'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('100.64.0.1'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('fe80::1'), true);
  assert.equal(isPrivateOrReservedIp('fc00::1'), true);
  assert.equal(isPrivateOrReservedIp('ff02::1'), true);

  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
  assert.equal(isPrivateOrReservedIp('1.1.1.1'), false);
});

test('validateAndResolveExternalUrl rejects non-https, localhost, metadata IPs, and embedded credentials', async () => {
  await assert.rejects(() => validateAndResolveExternalUrl('http://api.github.com/zen'));
  await assert.rejects(() => validateAndResolveExternalUrl('https://localhost:3000/api'));
  await assert.rejects(() => validateAndResolveExternalUrl('https://127.0.0.1/secret'));
  await assert.rejects(() => validateAndResolveExternalUrl('https://169.254.169.254/latest/meta-data/'));
  await assert.rejects(() => validateAndResolveExternalUrl('https://user:pass@api.github.com/zen'));

  const valid = await validateAndResolveExternalUrl('https://1.1.1.1/cdn-cgi/trace');
  assert.equal(valid.protocol, 'https:');
  assert.equal(valid.hostname, '1.1.1.1');
});

test('getGeminiOrGoogleApiKey falls back from GEMINI_API_KEY to GOOGLE_API_KEY', () => {
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevGoogle = process.env.GOOGLE_API_KEY;
  try {
    delete process.env.GEMINI_API_KEY;
    process.env.GOOGLE_API_KEY = 'google-fallback-test-key';
    assert.equal(getGeminiOrGoogleApiKey(), 'google-fallback-test-key');

    process.env.GEMINI_API_KEY = 'gemini-primary-test-key';
    assert.equal(getGeminiOrGoogleApiKey(), 'gemini-primary-test-key');
  } finally {
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
    if (prevGoogle === undefined) delete process.env.GOOGLE_API_KEY;
    else process.env.GOOGLE_API_KEY = prevGoogle;
  }
});

test('getServerSecretsStatus reports custom KOVA_SECRET_* without exposing raw secret values', () => {
  const prevCustom = process.env.KOVA_SECRET_ACME_DEMO;
  const sentinel = 'super-secret-value-never-leak-12345';
  try {
    process.env.KOVA_SECRET_ACME_DEMO = sentinel;
    const status = getServerSecretsStatus();
    const serialized = JSON.stringify(status);
    assert.ok(!serialized.includes(sentinel));
    const entry = status.secrets.find((s) => s.envVar === 'KOVA_SECRET_ACME_DEMO');
    assert.ok(entry);
    assert.equal(entry.configured, true);
    assert.equal(entry.detectedCustom, true);
  } finally {
    if (prevCustom === undefined) delete process.env.KOVA_SECRET_ACME_DEMO;
    else process.env.KOVA_SECRET_ACME_DEMO = prevCustom;
  }
});
