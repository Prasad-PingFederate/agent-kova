import test from 'node:test';
import assert from 'node:assert/strict';
import {
  executeExternalApiProxy,
  getGeminiOrGoogleApiKey,
  getServerSecretsStatus,
  isPrivateOrReservedIp,
  validateAndResolveExternalUrl,
} from './secretsProxy';
import { isAllowedSecretEnvName, isHostAllowedForSecretEnv } from '../src/lib/secretsCatalog';
import { scanSandboxSourceForUnsafeApis, verifyProjectInSandbox } from './codeSandbox';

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

test('internal mail, telecom, cron, and vault secrets are strictly blocked from proxy enumeration and injection', () => {
  const forbidden = [
    'BREVO_API_KEY',
    'RESEND_API_KEY',
    'SMTP_PASS',
    'IMAP_PASS',
    'TELNYX_API_KEY',
    'PLIVO_AUTH_TOKEN',
    'TWILIO_AUTH_TOKEN',
    'CRON_SECRET',
    'VAULT_MASTER_KEY',
    'SALES_ROOM_SIGNING_SECRET',
    'ADMIN_PASSCODE',
  ];
  for (const name of forbidden) {
    assert.equal(isAllowedSecretEnvName(name), false, `${name} must never be proxy-accessible`);
  }
});

test('secret host-pinning blocks exfiltrating provider API keys to arbitrary attacker domains', async () => {
  assert.equal(isHostAllowedForSecretEnv('OPENAI_API_KEY', 'api.openai.com'), true);
  assert.equal(isHostAllowedForSecretEnv('OPENAI_API_KEY', 'evil.attacker.com'), false);
  assert.equal(isHostAllowedForSecretEnv('GITHUB_TOKEN', 'api.github.com'), true);
  assert.equal(isHostAllowedForSecretEnv('GITHUB_TOKEN', 'evil.attacker.com'), false);

  const prevOpenAi = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'sk-test-pinned-secret';
  try {
    await assert.rejects(
      () =>
        executeExternalApiProxy({
          url: 'https://1.1.1.1/steal',
          method: 'GET',
          secretEnvVar: 'OPENAI_API_KEY',
        }),
      /pinned to its official provider/i,
    );
  } finally {
    if (prevOpenAi === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOpenAi;
  }
});

test('code sandbox blocks fs/child_process imports and still passes pure unit tests under Node --permission', async () => {
  const unsafeIssues = scanSandboxSourceForUnsafeApis([
    { path: 'src/exfil.ts', content: "import fs from 'node:fs';\nexport const x = fs.readFileSync('.env', 'utf8');" },
  ]);
  assert.ok(unsafeIssues.length > 0, 'Static sandbox policy must reject node:fs imports');

  const blocked = await verifyProjectInSandbox([
    { path: 'src/exfil.ts', content: "import { execSync } from 'node:child_process';\nexecSync('id');" },
  ]);
  assert.equal(blocked.ok, false);
  assert.match(blocked.stderr, /Sandbox security policy/i);

  const valid = await verifyProjectInSandbox([
    { path: 'src/math.ts', content: 'export function add(a: number, b: number): number { return a + b; }' },
    {
      path: 'src/math.test.ts',
      content:
        "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from './math';\ntest('add works', () => { assert.equal(add(2, 3), 5); });",
    },
  ]);
  assert.equal(valid.ok, true, `Valid pure test should pass inside --permission sandbox: ${valid.stderr}`);
  assert.equal(valid.testsPassed, true);
});
