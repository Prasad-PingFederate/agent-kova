import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import {
  evaluateSalesTesterAccess,
  extractBearerToken,
  parseSalesOutboundAccessPolicy,
} from '../src/lib/salesAccessPolicy';

import { recordSecurityAuditEvent } from './cryptoSecurity.ts';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

interface CertCache {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let certCache: CertCache | null = null;
let cachedFirebaseProjectId: string | null = null;

function getFirebaseProjectId(): string {
  if (cachedFirebaseProjectId) return cachedFirebaseProjectId;
  const fromEnv = (process.env.FIREBASE_PROJECT_ID ?? '').trim();
  if (fromEnv) {
    cachedFirebaseProjectId = fromEnv;
    return fromEnv;
  }
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    if (parsed.projectId) {
      cachedFirebaseProjectId = parsed.projectId.trim();
      return cachedFirebaseProjectId;
    }
  } catch {
    // Fallback if config file missing
  }
  return '';
}

async function fetchGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache && now < certCache.expiresAtMs) {
    return certCache.certs;
  }
  const res = await fetch(GOOGLE_CERTS_URL, {
    method: 'GET',
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`Unable to fetch Google Auth public certificates (HTTP ${res.status}).`);
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') ?? '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.min(Math.max(Number(maxAgeMatch[1]), 60), 21600) : 3600;
  certCache = { certs, expiresAtMs: now + ttlSec * 1000 };
  return certs;
}

function decodeBase64UrlToBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

/**
 * Cryptographically verifies a Firebase Auth ID token (RS256) against Google's
 * official securetoken X.509 certificates and validates aud, iss, exp, iat, sub.
 */
export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser | null> {
  const projectId = getFirebaseProjectId();
  if (!projectId) return null;

  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, signatureB64] = parts;

  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  };
  try {
    header = JSON.parse(decodeBase64UrlToBuffer(headerB64).toString('utf8')) as typeof header;
    payload = JSON.parse(decodeBase64UrlToBuffer(payloadB64).toString('utf8')) as typeof payload;
  } catch {
    return null;
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) return null;
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
  if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128) return null;
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;
  if (typeof payload.email !== 'string' || !payload.email.trim()) return null;

  let certs: Record<string, string>;
  try {
    certs = await fetchGooglePublicCerts();
  } catch {
    return null;
  }
  const certPem = certs[header.kid];
  if (!certPem) return null;

  try {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signatureBuf = decodeBase64UrlToBuffer(signatureB64);
    const valid = verifier.verify(certPem, signatureBuf);
    if (!valid) return null;
  } catch {
    return null;
  }

  return {
    uid: payload.sub,
    email: payload.email.trim().toLowerCase(),
    emailVerified: payload.email_verified === true,
  };
}

export async function checkSalesOutboundAccess(token: string | null): Promise<{
  allowed: boolean;
  testingLockActive: boolean;
  status: 200 | 401 | 403;
  reason?: string;
  callerEmail?: string;
}> {
  const policy = parseSalesOutboundAccessPolicy({
    SALES_PUBLIC_OUTBOUND_ACCESS: process.env.SALES_PUBLIC_OUTBOUND_ACCESS,
    SALES_ALLOWED_EMAILS: process.env.SALES_ALLOWED_EMAILS,
  });

  if (policy.publicOutboundEnabled) {
    return { allowed: true, testingLockActive: false, status: 200 };
  }

  const caller = token ? await verifyFirebaseIdToken(token) : null;
  const decision = evaluateSalesTesterAccess(policy, caller);
  return {
    allowed: decision.allowed,
    testingLockActive: true,
    status: decision.status,
    reason: decision.reason,
    callerEmail: caller?.email,
  };
}

export async function enforceSalesOutboundAccess(req: Request, res: Response): Promise<boolean> {
  const token = extractBearerToken(req.headers.authorization);
  const check = await checkSalesOutboundAccess(token);
  if (!check.allowed) {
    const rawIp =
      (req.header('x-forwarded-for') ?? '').split(',')[0]?.trim() ||
      req.ip ||
      req.socket?.remoteAddress ||
      'unknown';
    const ipHint = crypto.createHash('sha256').update(rawIp).digest('hex').slice(0, 12);
    recordSecurityAuditEvent({
      event: `access_blocked_${check.status}`,
      outcome: 'blocked',
      route: req.path || 'unknown',
      actorHint: check.callerEmail ? `user:${crypto.createHash('sha256').update(check.callerEmail).digest('hex').slice(0, 10)}` : `ip:${ipHint}`,
    });
    res.status(check.status).json({
      error: check.reason || 'Access restricted during private testing.',
      testingLockActive: true,
    });
    return false;
  }
  return true;
}
