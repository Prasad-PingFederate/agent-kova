import { sanitizeEmailAddress } from './salesEngine';

export type MailTransportProvider = 'smtp' | 'brevo' | 'resend' | 'none';

export interface SalesMailStatus {
  configured: boolean;
  provider: MailTransportProvider;
  providerLabel: string;
  fromAddress: string | null;
  allowedDomains?: string[];
  imapConfigured: boolean;
  imapHostLabel: string | null;
  testingLockActive?: boolean;
  callerAuthorized?: boolean;
}

export function sanitizeHeaderValue(value: string, maxLength = 240): string {
  return value.replace(/[\r\n\0]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

export function parseSafePort(raw: string | undefined, fallback: number): number {
  const num = Number.parseInt((raw ?? '').trim(), 10);
  if (!Number.isFinite(num) || num < 1 || num > 65535) return fallback;
  return num;
}

export function validateOutboundMailPayload(input: {
  to?: string;
  subject?: string;
  body?: string;
  inReplyTo?: string;
  senderName?: string;
}):
  | {
      ok: true;
      to: string;
      subject: string;
      body: string;
      inReplyTo?: string;
      senderName?: string;
    }
  | { ok: false; error: string } {
  const to = sanitizeEmailAddress(input.to);
  if (!to) {
    return { ok: false, error: 'Enter a valid recipient email address.' };
  }
  const subject = sanitizeHeaderValue(input.subject ?? '', 220);
  if (!subject) {
    return { ok: false, error: 'Email subject is required.' };
  }
  const body = (input.body ?? '').replace(/\0/g, '').trim().slice(0, 20_000);
  if (!body) {
    return { ok: false, error: 'Email body is required.' };
  }
  const inReplyTo = input.inReplyTo ? sanitizeHeaderValue(input.inReplyTo, 200) : undefined;
  const senderName = input.senderName ? sanitizeHeaderValue(input.senderName, 90) : undefined;
  return { ok: true, to, subject, body, inReplyTo, senderName };
}

export function formatSenderHeader(fromAddress: string, senderName?: string): string {
  const cleanEmail = sanitizeEmailAddress(fromAddress) ?? fromAddress.trim();
  const cleanName = sanitizeHeaderValue(senderName ?? '', 80).replace(/["<>]/g, '');
  if (!cleanName) return cleanEmail;
  return `"${cleanName}" <${cleanEmail}>`;
}

export function extractPlainTextFromRawEmail(rawSource: string): string {
  if (!rawSource) return '';
  const bodyStart = rawSource.indexOf('\r\n\r\n');
  const altStart = rawSource.indexOf('\n\n');
  const splitIndex = bodyStart !== -1 ? bodyStart + 4 : altStart !== -1 ? altStart + 2 : 0;
  let body = rawSource.slice(splitIndex);

  // If multipart, prefer text/plain part
  const plainMatch = body.match(
    /Content-Type:\s*text\/plain[^\r\n]*\r?\n(?:[^\r\n]+\r?\n)*\r?\n([\s\S]*?)(?:\r?\n--[a-zA-Z0-9'()+_,\-./:=?]+|$)/i,
  );
  if (plainMatch?.[1]) {
    body = plainMatch[1];
  }

  // Decode quoted-printable soft line breaks & simple hex escapes
  body = body
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-F]{2})/gi, (_, hex: string) => {
      try {
        return String.fromCharCode(parseInt(hex, 16));
      } catch {
        return '';
      }
    })
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return body.slice(0, 4000);
}

export function buildCallLinkEmailInviteSnippet(params: {
  callUrl: string;
  productName: string;
  companyName?: string;
}): string {
  const target = params.companyName?.trim() ? ` tailored for ${params.companyName.trim()}` : '';
  const cleanProduct = params.productName.trim();
  const deskLabel =
    !cleanProduct || /^your product/i.test(cleanProduct) ? 'our' : `our ${cleanProduct}`;
  return [
    '',
    `Want to skip email back-and-forth? Join our free instant browser voice line${target} anytime:`,
    params.callUrl,
    `(No downloads or phone charges — speak live with ${deskLabel} voice desk right in your browser.)`,
  ].join('\n');
}

export interface ActiveMailSenderSummary {
  mode: 'custom_domain' | 'gmail' | 'none';
  shortLabel: string;
  senderAddress: string | null;
  providerLabel: string;
  isReady: boolean;
}

export function describeActiveMailSender(params: {
  mailStatus: SalesMailStatus | null;
  mailTransport: 'server_smtp' | 'gmail';
  gmailConnected: boolean;
  userEmail?: string;
}): ActiveMailSenderSummary {
  const serverReady = Boolean(params.mailStatus?.configured);
  const serverFrom = params.mailStatus?.fromAddress?.trim() || null;
  const serverProvider = params.mailStatus?.providerLabel?.trim() || 'Custom Mail';
  const gmailAddress = params.userEmail?.trim() || null;

  if (serverReady && (params.mailTransport === 'server_smtp' || !params.gmailConnected)) {
    return {
      mode: 'custom_domain',
      shortLabel: serverFrom || serverProvider,
      senderAddress: serverFrom,
      providerLabel: serverProvider,
      isReady: true,
    };
  }

  if (params.gmailConnected) {
    return {
      mode: 'gmail',
      shortLabel: gmailAddress || 'Connected Gmail',
      senderAddress: gmailAddress,
      providerLabel: 'Gmail OAuth',
      isReady: true,
    };
  }

  return {
    mode: 'none',
    shortLabel: 'Custom Email',
    senderAddress: null,
    providerLabel: 'Not configured',
    isReady: false,
  };
}

