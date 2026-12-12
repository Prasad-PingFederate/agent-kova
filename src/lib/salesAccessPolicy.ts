export const DEFAULT_OWNER_TESTER_EMAIL = 'prasadpc2512@gmail.com';

export interface SalesOutboundAccessPolicy {
  publicOutboundEnabled: boolean;
  allowedEmails: string[];
}

export interface SalesAccessDecision {
  allowed: boolean;
  status: 200 | 401 | 403;
  reason?: string;
}

/**
 * Builds the server-side access policy for paid / credentialed sales outbound
 * capabilities (Telnyx/Plivo/Twilio PSTN calling, SMTP/Brevo/Resend mailing,
 * IMAP reply syncing, and shareable WebRTC/AI call room creation).
 *
 * Fail-closed by default: unless SALES_PUBLIC_OUTBOUND_ACCESS is explicitly
 * set to "true", only verified emails in the allowlist (always including the
 * owner email unless overridden via explicit list) can invoke these routes.
 */
export function parseSalesOutboundAccessPolicy(env: {
  SALES_PUBLIC_OUTBOUND_ACCESS?: string;
  SALES_ALLOWED_EMAILS?: string;
}): SalesOutboundAccessPolicy {
  const publicOutboundEnabled = (env.SALES_PUBLIC_OUTBOUND_ACCESS ?? '').trim().toLowerCase() === 'true';

  const parsed = (env.SALES_ALLOWED_EMAILS ?? '')
    .split(/[\s,;]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry));

  const unique = new Set<string>([DEFAULT_OWNER_TESTER_EMAIL.toLowerCase(), ...parsed]);

  return {
    publicOutboundEnabled,
    allowedEmails: Array.from(unique),
  };
}

export function evaluateSalesTesterAccess(
  policy: SalesOutboundAccessPolicy,
  caller: { email?: string | null; emailVerified?: boolean } | null,
): SalesAccessDecision {
  if (policy.publicOutboundEnabled) {
    return { allowed: true, status: 200 };
  }

  if (!caller || !caller.email) {
    return {
      allowed: false,
      status: 401,
      reason:
        'Private testing lock is active. Sign in with your approved owner/tester Google account before using carrier calling, server mailing, or creating call links.',
    };
  }

  if (caller.emailVerified === false) {
    return {
      allowed: false,
      status: 403,
      reason: 'A verified email address is required to access protected sales calling and mailing tools.',
    };
  }

  const normalized = caller.email.trim().toLowerCase();
  if (!policy.allowedEmails.includes(normalized)) {
    return {
      allowed: false,
      status: 403,
      reason:
        'Testing lock active: this account is not on the approved tester list for outbound calling and mailing.',
    };
  }

  return { allowed: true, status: 200 };
}

export function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) return null;
  const trimmed = authorizationHeader.trim();
  if (!/^Bearer\s+/i.test(trimmed)) return null;
  const token = trimmed.replace(/^Bearer\s+/i, '').trim();
  return token.length >= 20 ? token : null;
}
