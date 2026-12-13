import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearSecurityAuditForTest,
  deriveDomainKey,
  generateCsprngId,
  recordSecurityAuditEvent,
  sealPayloadAes256Gcm,
  signCapabilityToken,
  unsealPayloadAes256Gcm,
  verifyAuditChainIntegrity,
  verifyCapabilityToken,
} from './cryptoSecurity';

test('HKDF-SHA256 derives distinct 256-bit keys per cryptographic domain', () => {
  const k1 = deriveDomainKey('vault-aes256gcm-v1');
  const k2 = deriveDomainKey('call-room-hmac-v1');
  const k3 = deriveDomainKey('run-capability-v1');
  assert.equal(k1.length, 32);
  assert.equal(k2.length, 32);
  assert.notEqual(k1.toString('hex'), k2.toString('hex'));
  assert.notEqual(k2.toString('hex'), k3.toString('hex'));
});

test('AES-256-GCM seals, unseals, and rejects tampered ciphertext or wrong AAD', () => {
  const secretData = { email: 'owner@example.com', quota: 300 };
  const sealed = sealPayloadAes256Gcm(secretData, 'tenant:uid-123');
  assert.equal(sealed.alg, 'AES-256-GCM');
  assert.ok(!sealed.ct.includes('owner@example.com'));

  const opened = unsealPayloadAes256Gcm<typeof secretData>(sealed, 'tenant:uid-123');
  assert.deepEqual(opened, secretData);

  // Wrong AAD must fail authentication tag check
  assert.throws(() => unsealPayloadAes256Gcm(sealed, 'tenant:uid-999'));

  // Bit-flipped ciphertext must fail authentication tag check
  const tampered = {
    ...sealed,
    ct: sealed.ct.slice(0, -2) + (sealed.ct.endsWith('AA') ? 'BB' : 'AA'),
  };
  assert.throws(() => unsealPayloadAes256Gcm(tampered, 'tenant:uid-123'));
});

test('HMAC-SHA256 capability tokens enforce subject binding and expiration', () => {
  const token = signCapabilityToken('run_abc123', 60_000);
  assert.equal(verifyCapabilityToken(token, 'run_abc123'), true);
  assert.equal(verifyCapabilityToken(token, 'run_other'), false);
  assert.equal(verifyCapabilityToken(`${token}x`, 'run_abc123'), false);

  const id = generateCsprngId('run');
  assert.ok(id.startsWith('run_'));
  assert.ok(id.length >= 34);
});

test('SHA-256 hash-chained audit ledger detects tampering', () => {
  clearSecurityAuditForTest();
  const e1 = recordSecurityAuditEvent({
    event: 'owner_mail_send',
    outcome: 'allowed',
    route: '/api/sales/mail/send',
    actorHint: 'owner',
  });
  const e2 = recordSecurityAuditEvent({
    event: 'proxy_denied',
    outcome: 'blocked',
    route: '/api/integrations/proxy',
    actorHint: 'anonymous',
  });

  const intact = verifyAuditChainIntegrity([e1, e2]);
  assert.equal(intact.valid, true);
  assert.equal(intact.checkedCount, 2);

  // Mutating an entry must break the SHA-256 chain
  const forged = [{ ...e1, outcome: 'blocked' as const }, e2];
  const broken = verifyAuditChainIntegrity(forged);
  assert.equal(broken.valid, false);
});
