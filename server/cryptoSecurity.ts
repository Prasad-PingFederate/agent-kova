import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

/**
 * Cryptographic Security Engine for Agent Kova
 * - HKDF-SHA256 domain-separated key derivation (RFC 5869)
 * - AES-256-GCM authenticated encryption with 96-bit CSPRNG IV & AAD binding
 * - HMAC-SHA256 signed capability tokens with constant-time verification
 * - SHA-256 hash-chained tamper-evident security audit ledger
 * - Strict HTTP security headers & sliding-window rate limiter
 */

// Ephemeral 256-bit CSPRNG process master key fallback (never a static hardcoded string)
const EPHEMERAL_PROCESS_KEY = crypto.randomBytes(32);

export type CryptoKeyDomain =
  | 'vault-aes256gcm-v1'
  | 'call-room-hmac-v1'
  | 'run-capability-v1'
  | 'audit-chain-v1';

function resolveMasterKeyMaterial(): Buffer {
  const configured = (process.env.VAULT_MASTER_KEY ?? '').trim();
  if (configured.length >= 16) {
    return crypto.createHash('sha256').update(configured, 'utf8').digest();
  }
  const roomFallback = (process.env.SALES_ROOM_SIGNING_SECRET ?? '').trim();
  if (roomFallback.length >= 16) {
    return crypto.createHash('sha256').update(roomFallback, 'utf8').digest();
  }
  return EPHEMERAL_PROCESS_KEY;
}

/**
 * Derives a dedicated 256-bit subkey per cryptographic domain using HKDF-SHA256.
 * Prevents cross-protocol key reuse even if derived from the same master secret.
 */
export function deriveDomainKey(domain: CryptoKeyDomain, salt = 'agentkova-hkdf-salt-v1'): Buffer {
  const ikm = resolveMasterKeyMaterial();
  const derived = crypto.hkdfSync(
    'sha256',
    ikm,
    Buffer.from(salt, 'utf8'),
    Buffer.from(`kova:${domain}`, 'utf8'),
    32,
  );
  return Buffer.from(derived);
}

export interface SealedCiphertextEnvelope {
  v: 1;
  alg: 'AES-256-GCM';
  iv: string;
  tag: string;
  ct: string;
}

/**
 * Encrypts a JSON-serializable payload with AES-256-GCM + AAD domain binding.
 */
export function sealPayloadAes256Gcm(
  payload: unknown,
  aadContext: string,
  domain: CryptoKeyDomain = 'vault-aes256gcm-v1',
): SealedCiphertextEnvelope {
  const key = deriveDomainKey(domain);
  const iv = crypto.randomBytes(12); // 96-bit NIST-recommended GCM nonce
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aadContext, 'utf8'));
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    alg: 'AES-256-GCM',
    iv: iv.toString('base64url'),
    tag: tag.toString('base64url'),
    ct: encrypted.toString('base64url'),
  };
}

/**
 * Decrypts and verifies an AES-256-GCM envelope. Throws if ciphertext, tag, IV, or AAD is altered.
 */
export function unsealPayloadAes256Gcm<T = unknown>(
  envelope: SealedCiphertextEnvelope,
  aadContext: string,
  domain: CryptoKeyDomain = 'vault-aes256gcm-v1',
): T {
  if (!envelope || envelope.v !== 1 || envelope.alg !== 'AES-256-GCM') {
    throw new Error('Unsupported or malformed ciphertext envelope.');
  }
  const key = deriveDomainKey(domain);
  const iv = Buffer.from(envelope.iv, 'base64url');
  const tag = Buffer.from(envelope.tag, 'base64url');
  const ct = Buffer.from(envelope.ct, 'base64url');
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error('Invalid AES-256-GCM IV or authentication tag length.');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(aadContext, 'utf8'));
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  return JSON.parse(plaintext) as T;
}

/**
 * Signs a short-lived capability token (e.g., for SSE run subscriptions) with HMAC-SHA256.
 */
export function signCapabilityToken(
  subject: string,
  ttlMs: number,
  domain: CryptoKeyDomain = 'run-capability-v1',
): string {
  const exp = Date.now() + Math.max(1000, ttlMs);
  const payload = Buffer.from(JSON.stringify({ sub: subject, exp }), 'utf8').toString('base64url');
  const key = deriveDomainKey(domain);
  const sig = crypto.createHmac('sha256', key).update(payload).digest('base64url');
  return `kcap1.${payload}.${sig}`;
}

/**
 * Constant-time verification of an HMAC-SHA256 capability token against expected subject & expiry.
 */
export function verifyCapabilityToken(
  token: string | undefined | null,
  expectedSubject: string,
  domain: CryptoKeyDomain = 'run-capability-v1',
): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'kcap1') return false;
  const [, payload, sig] = parts;
  if (!payload || !sig) return false;
  const key = deriveDomainKey(domain);
  const expectedSig = crypto.createHmac('sha256', key).update(payload).digest();
  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sig, 'base64url');
  } catch {
    return false;
  }
  if (providedSig.length !== expectedSig.length || !crypto.timingSafeEqual(providedSig, expectedSig)) {
    return false;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      exp?: number;
    };
    if (parsed.sub !== expectedSubject) return false;
    if (typeof parsed.exp !== 'number' || Date.now() >= parsed.exp) return false;
    return true;
  } catch {
    return false;
  }
}

export function generateCsprngId(prefix: string, bytes = 24): string {
  return `${prefix}_${crypto.randomBytes(bytes).toString('base64url')}`;
}

// --- Tamper-Evident SHA-256 Hash-Chained Security Audit Ledger ---

export interface SecurityAuditEntry {
  seq: number;
  timestamp: string;
  event: string;
  outcome: 'allowed' | 'blocked' | 'info';
  route: string;
  actorHint: string;
  prevHash: string;
  hash: string;
}

const MAX_AUDIT_ENTRIES = 120;
const auditLedger: SecurityAuditEntry[] = [];
const GENESIS_HASH = '0'.repeat(64);

function computeAuditEntryHash(entry: Omit<SecurityAuditEntry, 'hash'>): string {
  const canonical = JSON.stringify({
    seq: entry.seq,
    timestamp: entry.timestamp,
    event: entry.event,
    outcome: entry.outcome,
    route: entry.route,
    actorHint: entry.actorHint,
    prevHash: entry.prevHash,
  });
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function recordSecurityAuditEvent(input: {
  event: string;
  outcome: 'allowed' | 'blocked' | 'info';
  route: string;
  actorHint?: string;
}): SecurityAuditEntry {
  const prev = auditLedger[auditLedger.length - 1];
  const base: Omit<SecurityAuditEntry, 'hash'> = {
    seq: prev ? prev.seq + 1 : 1,
    timestamp: new Date().toISOString(),
    event: input.event.slice(0, 80),
    outcome: input.outcome,
    route: input.route.slice(0, 120),
    actorHint: (input.actorHint || 'anonymous').slice(0, 48),
    prevHash: prev ? prev.hash : GENESIS_HASH,
  };
  const entry: SecurityAuditEntry = {
    ...base,
    hash: computeAuditEntryHash(base),
  };
  auditLedger.push(entry);
  if (auditLedger.length > MAX_AUDIT_ENTRIES) {
    auditLedger.shift();
  }
  return entry;
}

export function verifyAuditChainIntegrity(entries: SecurityAuditEntry[] = auditLedger): {
  valid: boolean;
  checkedCount: number;
  headHash: string;
} {
  if (entries.length === 0) {
    return { valid: true, checkedCount: 0, headHash: GENESIS_HASH };
  }
  for (let i = 0; i < entries.length; i += 1) {
    const curr = entries[i];
    const { hash, ...rest } = curr;
    const expectedHash = computeAuditEntryHash(rest);
    if (hash !== expectedHash) {
      return { valid: false, checkedCount: i + 1, headHash: curr.hash };
    }
    if (i > 0 && curr.prevHash !== entries[i - 1].hash) {
      return { valid: false, checkedCount: i + 1, headHash: curr.hash };
    }
  }
  return {
    valid: true,
    checkedCount: entries.length,
    headHash: entries[entries.length - 1].hash,
  };
}

export function getRecentSecurityAuditEntries(limit = 25): SecurityAuditEntry[] {
  return auditLedger.slice(-Math.max(1, Math.min(limit, MAX_AUDIT_ENTRIES))).reverse();
}

export function clearSecurityAuditForTest(): void {
  auditLedger.length = 0;
}

// --- Strict HTTP Security Headers Middleware ---

export function applySecurityHeadersMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  // Never emit X-Frame-Options so embedded preview iframes continue working cleanly
  res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  if (req.path.startsWith('/api')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
}

// --- Sliding-Window Per-IP Rate Limiter ---

interface RateBucket {
  timestamps: number[];
}

export function createRateLimitMiddleware(options: {
  windowMs: number;
  maxRequests: number;
  bucketLabel: string;
}) {
  const buckets = new Map<string, RateBucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const rawForwarded = (req.header('x-forwarded-for') ?? '').split(',')[0]?.trim();
    const clientKey = rawForwarded || req.ip || req.socket?.remoteAddress || 'unknown';

    // Periodic pruning to cap memory footprint
    if (buckets.size > 2000) {
      for (const [k, b] of buckets.entries()) {
        b.timestamps = b.timestamps.filter((t) => now - t < options.windowMs);
        if (b.timestamps.length === 0) buckets.delete(k);
      }
    }

    const bucket = buckets.get(clientKey) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((t) => now - t < options.windowMs);

    if (bucket.timestamps.length >= options.maxRequests) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((options.windowMs - (now - bucket.timestamps[0])) / 1000),
      );
      res.setHeader('Retry-After', String(retryAfterSec));
      recordSecurityAuditEvent({
        event: `rate_limit_${options.bucketLabel}`,
        outcome: 'blocked',
        route: req.path,
        actorHint: crypto.createHash('sha256').update(clientKey).digest('hex').slice(0, 12),
      });
      res.status(429).json({
        error: `Too many requests. Please wait ${retryAfterSec} seconds and try again.`,
      });
      return;
    }

    bucket.timestamps.push(now);
    buckets.set(clientKey, bucket);
    next();
  };
}

export function getCryptographicSecurityPosture(includeOwnerDetails: boolean) {
  const chain = verifyAuditChainIntegrity();
  const customMasterKeySet = (process.env.VAULT_MASTER_KEY ?? '').trim().length >= 16;

  return {
    encryptionCipher: 'AES-256-GCM (96-bit CSPRNG IV + 128-bit Auth Tag + AAD)',
    keyDerivation: 'HKDF-SHA256 (RFC 5869 domain-separated 256-bit keys)',
    authVerification: 'RS256 Firebase JWT verified against Google X.509 certificates',
    clientVault: 'Web Crypto API AES-GCM-256 + PBKDF2-SHA256 (210,000 iterations)',
    firestoreIsolation: 'Default-deny Zero-Trust rules (verified owner UID + strict schema allowlists)',
    ssrfProtection: 'Hop-by-hop DNS resolution + private/loopback/metadata IP blocklist',
    sandboxIsolation: 'Node.js --permission filesystem confinement + static dangerous-module guard',
    secretHostBinding: 'Per-provider destination host pinning + internal mail/infra secret blocklist',
    auditChainValid: chain.valid,
    auditEntryCount: chain.checkedCount,
    customMasterKeyConfigured: includeOwnerDetails ? customMasterKeySet : undefined,
    auditHeadHash: includeOwnerDetails ? chain.headHash : undefined,
    recentAuditEvents: includeOwnerDetails ? getRecentSecurityAuditEntries(20) : [],
  };
}
