/**
 * Zero-Knowledge Browser Crypto Vault (Web Crypto API)
 * - Uses PBKDF2-SHA256 (210,000 iterations) to derive a non-extractable AES-256-GCM key
 * - Encrypts sensitive local data with fresh 96-bit random IVs and AAD binding
 * - Works natively in all modern browsers and Node.js 22 (globalThis.crypto.subtle)
 */

export interface ClientEncryptedEnvelope {
  v: 1;
  alg: 'AES-GCM-256';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ct: string;
}

const PBKDF2_ITERATIONS = 210_000;

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API (SubtleCrypto) is unavailable in this environment.');
  }
  return subtle;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveAesGcmKey(
  passphrase: string,
  salt: Uint8Array,
  iterations = PBKDF2_ITERATIONS,
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const encoder = new TextEncoder();
  const baseKey = await subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false, // Non-extractable CryptoKey — raw key bytes cannot be read back by JS
    ['encrypt', 'decrypt'],
  );
}

export async function encryptClientVaultPayload(
  payload: unknown,
  passphrase: string,
  aadContext = 'kova-client-vault-v1',
): Promise<ClientEncryptedEnvelope> {
  if (!passphrase || passphrase.length < 6) {
    throw new Error('Vault passphrase must be at least 6 characters.');
  }
  const subtle = getSubtle();
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesGcmKey(passphrase, salt, PBKDF2_ITERATIONS);
  const encoder = new TextEncoder();
  const plaintext = encoder.encode(JSON.stringify(payload));
  const ciphertext = await subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv as BufferSource,
      additionalData: encoder.encode(aadContext) as BufferSource,
      tagLength: 128,
    },
    key,
    plaintext,
  );
  return {
    v: 1,
    alg: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ct: toBase64(new Uint8Array(ciphertext)),
  };
}

export async function decryptClientVaultPayload<T = unknown>(
  envelope: ClientEncryptedEnvelope,
  passphrase: string,
  aadContext = 'kova-client-vault-v1',
): Promise<T> {
  if (!envelope || envelope.v !== 1 || envelope.alg !== 'AES-GCM-256') {
    throw new Error('Invalid encrypted vault format.');
  }
  const subtle = getSubtle();
  const salt = fromBase64(envelope.salt);
  const iv = fromBase64(envelope.iv);
  const ct = fromBase64(envelope.ct);
  const iterations = Math.max(100_000, Math.min(600_000, Number(envelope.iterations) || PBKDF2_ITERATIONS));
  const key = await deriveAesGcmKey(passphrase, salt, iterations);
  const encoder = new TextEncoder();
  const decrypted = await subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: iv as BufferSource,
      additionalData: encoder.encode(aadContext) as BufferSource,
      tagLength: 128,
    },
    key,
    ct as BufferSource,
  );
  const text = new TextDecoder().decode(decrypted);
  return JSON.parse(text) as T;
}

export async function runClientCryptoSelfTest(): Promise<{
  ok: boolean;
  durationMs: number;
  algorithm: string;
  keyDerivation: string;
}> {
  const started = Date.now();
  const testSecret = { check: 'kova-zero-knowledge-ok', ts: started };
  const passphrase = `kova-selftest-${started}`;
  const sealed = await encryptClientVaultPayload(testSecret, passphrase, 'selftest-aad');
  const opened = await decryptClientVaultPayload<typeof testSecret>(sealed, passphrase, 'selftest-aad');
  const ok = opened.check === testSecret.check && opened.ts === testSecret.ts;
  return {
    ok,
    durationMs: Math.max(1, Date.now() - started),
    algorithm: 'AES-256-GCM (128-bit Auth Tag)',
    keyDerivation: 'PBKDF2-SHA256 (210,000 rounds, non-extractable CryptoKey)',
  };
}
