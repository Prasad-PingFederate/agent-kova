import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptClientVaultPayload,
  encryptClientVaultPayload,
  runClientCryptoSelfTest,
} from './clientCryptoVault';

test('Web Crypto client vault encrypts with AES-256-GCM + PBKDF2-SHA256 and blocks wrong passphrase or tampering', async () => {
  const payload = { leads: ['acme.com'], note: 'confidential pricing' };
  const env = await encryptClientVaultPayload(payload, 'StrongPass!2026', 'vault:user1');
  assert.equal(env.alg, 'AES-GCM-256');
  assert.equal(env.kdf, 'PBKDF2-SHA256');
  assert.ok(!env.ct.includes('confidential'));

  const decrypted = await decryptClientVaultPayload<typeof payload>(env, 'StrongPass!2026', 'vault:user1');
  assert.deepEqual(decrypted, payload);

  await assert.rejects(() => decryptClientVaultPayload(env, 'WrongPass!2026', 'vault:user1'));
  await assert.rejects(() => decryptClientVaultPayload(env, 'StrongPass!2026', 'vault:user2'));
});

test('runClientCryptoSelfTest verifies live SubtleCrypto round-trip', async () => {
  const res = await runClientCryptoSelfTest();
  assert.equal(res.ok, true);
  assert.match(res.algorithm, /AES-256-GCM/);
});
