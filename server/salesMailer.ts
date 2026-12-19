import { promises as dns } from 'node:dns';
import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import {
  buildMergedSpfRecord,
  buildRecommendedDmarcRecord,
  detectInboxProviderFromMx,
  extractValidPublicDomain,
  getCustomMailProvider,
  inferSpfIncludeForMx,
  isDomainAllowedForSenderOverride,
  type DomainDnsCheckResult,
} from '../src/lib/customDomainMail.ts';
import { sanitizeEmailAddress } from '../src/lib/salesEngine.ts';
import {
  isPrivateIpAddress,
  validateSafeMailHost,
} from '../src/lib/autonomousSalesLoopEngine.ts';
import {
  extractPlainTextFromRawEmail,
  formatSenderHeader,
  parseSafePort,
  validateOutboundMailPayload,
  type SalesMailStatus,
} from '../src/lib/salesMailEngine.ts';
import type { GmailMessageSummary } from '../src/lib/googleWorkspace.ts';

export interface CustomMailTransportOverride {
  provider?: 'brevo' | 'resend' | 'smtp';
  brevoApiKey?: string;
  resendApiKey?: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpUser?: string;
  smtpPass?: string;
  fromAddress?: string;
  imapHost?: string;
  imapPort?: number;
  imapUser?: string;
  imapPass?: string;
}

export interface MailConnectionTestResult {
  ok: boolean;
  checkedAt: string;
  outbound: {
    tested: boolean;
    ok: boolean;
    provider: string;
    detail: string;
  };
  inbound: {
    tested: boolean;
    ok: boolean;
    provider: string;
    detail: string;
    inboxCount?: number;
  };
}

export async function assertSafeMailHostResolved(rawHost: string): Promise<string> {
  const checked = validateSafeMailHost(rawHost);
  if (!checked.ok) {
    throw new Error(checked.error);
  }
  const records = await dns.lookup(checked.host, { all: true }).catch(() => null);
  if (!records || records.length === 0) {
    throw new Error(`Could not resolve DNS for mail host "${checked.host}". Check the hostname spelling.`);
  }
  for (const rec of records) {
    if (isPrivateIpAddress(rec.address)) {
      throw new Error(`Mail host "${checked.host}" resolves to a private or loopback network address and is blocked.`);
    }
  }
  return checked.host;
}

function readMailEnv() {
  const smtpHost = (process.env.SMTP_HOST ?? '').trim();
  const smtpPort = parseSafePort(process.env.SMTP_PORT, 587);
  const smtpUser = (process.env.SMTP_USER ?? '').trim();
  const smtpPass = (process.env.SMTP_PASS ?? '').trim();
  const smtpFrom = (process.env.SMTP_FROM ?? smtpUser).trim();
  const allowedSenderDomainsEnv = (process.env.ALLOWED_SENDER_DOMAINS ?? '').trim();

  const brevoApiKey = (process.env.BREVO_API_KEY ?? '').trim();
  const resendApiKey = (process.env.RESEND_API_KEY ?? '').trim();

  const imapHost = (process.env.IMAP_HOST ?? '').trim();
  const imapPort = parseSafePort(process.env.IMAP_PORT, 993);
  const imapUser = (process.env.IMAP_USER ?? smtpUser).trim();
  const imapPass = (process.env.IMAP_PASS ?? smtpPass).trim();

  const allowedDomainSet = new Set<string>();
  const defaultDomain = extractValidPublicDomain(smtpFrom);
  if (defaultDomain) allowedDomainSet.add(defaultDomain);
  for (const part of allowedSenderDomainsEnv.split(/[,;\s]+/)) {
    const parsed = extractValidPublicDomain(part);
    if (parsed) allowedDomainSet.add(parsed);
  }

  return {
    smtpHost,
    smtpPort,
    smtpUser,
    smtpPass,
    smtpFrom,
    allowedSenderDomainsEnv,
    allowedDomains: Array.from(allowedDomainSet),
    brevoApiKey,
    resendApiKey,
    imapHost,
    imapPort,
    imapUser,
    imapPass,
  };
}

export function getSalesMailStatus(): SalesMailStatus {
  const env = readMailEnv();
  const smtpReady = Boolean(env.smtpHost && env.smtpUser && env.smtpPass && env.smtpFrom);
  const brevoReady = Boolean(env.brevoApiKey && env.smtpFrom);
  const resendReady = Boolean(env.resendApiKey && env.smtpFrom);
  const imapReady = Boolean(env.imapHost && env.imapUser && env.imapPass);

  if (smtpReady) {
    return {
      configured: true,
      provider: 'smtp',
      providerLabel: `SMTP (${env.smtpHost})`,
      fromAddress: env.smtpFrom,
      allowedDomains: env.allowedDomains,
      imapConfigured: imapReady,
      imapHostLabel: imapReady ? env.imapHost : null,
    };
  }
  if (brevoReady) {
    return {
      configured: true,
      provider: 'brevo',
      providerLabel: 'Brevo API (300/day Free)',
      fromAddress: env.smtpFrom,
      allowedDomains: env.allowedDomains,
      imapConfigured: imapReady,
      imapHostLabel: imapReady ? env.imapHost : null,
    };
  }
  if (resendReady) {
    return {
      configured: true,
      provider: 'resend',
      providerLabel: 'Resend API (100/day Free)',
      fromAddress: env.smtpFrom,
      allowedDomains: env.allowedDomains,
      imapConfigured: imapReady,
      imapHostLabel: imapReady ? env.imapHost : null,
    };
  }
  return {
    configured: false,
    provider: 'none',
    providerLabel: 'Not configured',
    fromAddress: null,
    allowedDomains: env.allowedDomains,
    imapConfigured: imapReady,
    imapHostLabel: imapReady ? env.imapHost : null,
  };
}

export function formatBrevoApiError(rawMessage: string | undefined, status: number): string {
  const msg = (rawMessage ?? '').trim();
  if (/unrecogni[sz]ed\s+ip\s+address|authori[sz]ed_ips/i.test(msg)) {
    return 'Brevo blocked this cloud server IP because Vercel rotates IPs. Open https://app.brevo.com/security/authorised_ips and click "Deactivate blocking" (do not just whitelist one IP), then retry sending.';
  }
  return msg || `Brevo email send failed (HTTP ${status}).`;
}

export async function sendSalesServerEmail(input: {
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string;
  senderName?: string;
  fromAddress?: string;
  replyTo?: string;
  customTransport?: CustomMailTransportOverride;
}): Promise<{
  id: string;
  provider: string;
  from: string;
}> {
  const validated = validateOutboundMailPayload(input);
  if (!validated.ok) {
    throw new Error(validated.error);
  }

  const hasCustom = Boolean(
    input.customTransport &&
      (input.customTransport.brevoApiKey?.trim() ||
        input.customTransport.resendApiKey?.trim() ||
        (input.customTransport.smtpHost?.trim() &&
          input.customTransport.smtpUser?.trim() &&
          input.customTransport.smtpPass?.trim())),
  );

  const env = readMailEnv();
  const effectiveSmtpHost = hasCustom
    ? (input.customTransport?.smtpHost ?? '').trim()
    : env.smtpHost;
  const effectiveSmtpPort = hasCustom
    ? parseSafePort(String(input.customTransport?.smtpPort ?? 465), 465)
    : env.smtpPort;
  const effectiveSmtpUser = hasCustom
    ? (input.customTransport?.smtpUser ?? '').trim()
    : env.smtpUser;
  const effectiveSmtpPass = hasCustom
    ? (input.customTransport?.smtpPass ?? '').trim()
    : env.smtpPass;
  const effectiveBrevoKey = hasCustom
    ? (input.customTransport?.brevoApiKey ?? '').trim()
    : env.brevoApiKey;
  const effectiveResendKey = hasCustom
    ? (input.customTransport?.resendApiKey ?? '').trim()
    : env.resendApiKey;

  const requestedFrom = sanitizeEmailAddress(
    input.customTransport?.fromAddress || input.fromAddress,
  );
  const effectiveFrom = hasCustom
    ? requestedFrom || sanitizeEmailAddress(effectiveSmtpUser) || ''
    : requestedFrom &&
        isDomainAllowedForSenderOverride({
          requestedFromEmail: requestedFrom,
          defaultFromEmail: env.smtpFrom,
          allowedDomainsEnv: env.allowedSenderDomainsEnv,
        })
      ? requestedFrom
      : env.smtpFrom;
  const cleanReplyTo = sanitizeEmailAddress(input.replyTo) || undefined;

  // 1. Primary open-source path: Nodemailer SMTP (Zoho Mail, Brevo SMTP, Google Workspace, M365, Hostinger, AWS SES)
  if (effectiveSmtpHost && effectiveSmtpUser && effectiveSmtpPass && effectiveFrom) {
    const safeHost = hasCustom ? await assertSafeMailHostResolved(effectiveSmtpHost) : effectiveSmtpHost;
    const transporter = nodemailer.createTransport({
      host: safeHost,
      port: effectiveSmtpPort,
      secure: effectiveSmtpPort === 465,
      auth: {
        user: effectiveSmtpUser,
        pass: effectiveSmtpPass,
      },
      connectionTimeout: 12_000,
      greetingTimeout: 10_000,
    });

    const fromHeader = formatSenderHeader(effectiveFrom, validated.senderName);
    const info = await transporter.sendMail({
      from: fromHeader,
      to: validated.to,
      subject: validated.subject,
      text: validated.body,
      ...(cleanReplyTo ? { replyTo: cleanReplyTo } : {}),
      ...(validated.inReplyTo
        ? { inReplyTo: validated.inReplyTo, references: validated.inReplyTo }
        : {}),
    });

    return {
      id: String(info.messageId || `smtp_${Date.now()}`),
      provider: `SMTP (${safeHost})`,
      from: effectiveFrom,
    };
  }

  // 2. Brevo Transactional REST API (300 emails/day free)
  if (effectiveBrevoKey && effectiveFrom) {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': effectiveBrevoKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: {
          email: effectiveFrom,
          ...(validated.senderName ? { name: validated.senderName } : {}),
        },
        ...(cleanReplyTo ? { replyTo: { email: cleanReplyTo } } : {}),
        to: [{ email: validated.to }],
        subject: validated.subject,
        textContent: validated.body,
        ...(validated.inReplyTo
          ? { headers: { 'In-Reply-To': validated.inReplyTo, References: validated.inReplyTo } }
          : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await response.json().catch(() => ({}))) as {
      messageId?: string;
      message?: string;
    };
    if (!response.ok) {
      const formattedErr = formatBrevoApiError(data.message, response.status);
      const isBrevoIpBlock = /unrecogni[sz]ed\s+ip\s+address|authori[sz]ed_ips/i.test(
        data.message ?? '',
      );
      if (!(isBrevoIpBlock && effectiveResendKey)) {
        throw new Error(formattedErr);
      }
    } else {
      return {
        id: data.messageId || `brevo_${Date.now()}`,
        provider: 'Brevo API',
        from: effectiveFrom,
      };
    }
  }

  // 3. Resend REST API (100 emails/day free)
  if (effectiveResendKey && effectiveFrom) {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${effectiveResendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: formatSenderHeader(effectiveFrom, validated.senderName),
        ...(cleanReplyTo ? { reply_to: cleanReplyTo } : {}),
        to: [validated.to],
        subject: validated.subject,
        text: validated.body,
        ...(validated.inReplyTo
          ? { headers: { 'In-Reply-To': validated.inReplyTo, References: validated.inReplyTo } }
          : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await response.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
    };
    if (!response.ok) {
      throw new Error(data.message || `Resend email send failed (HTTP ${response.status}).`);
    }
    return {
      id: data.id || `resend_${Date.now()}`,
      provider: 'Resend API',
      from: effectiveFrom,
    };
  }

  throw new Error(
    'Server mailing is not configured yet. Add SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and SMTP_FROM (or BREVO_API_KEY / RESEND_API_KEY + SMTP_FROM) in Settings > Secrets.',
  );
}

async function resolveWithTimeout<T>(promise: Promise<T>, timeoutMs = 4500): Promise<T | null> {
  return Promise.race([
    promise.catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]);
}

export async function checkCustomDomainMailDns(input: {
  domainOrEmail: string;
  providerId?: string;
}): Promise<DomainDnsCheckResult> {
  const domain = extractValidPublicDomain(input.domainOrEmail);
  if (!domain) {
    throw new Error('Enter a valid public custom email or domain (e.g. sales@yourcompany.com).');
  }

  const preset = getCustomMailProvider(input.providerId);
  const [rawMx, rawTxt, rawDmarcTxt] = await Promise.all([
    resolveWithTimeout(dns.resolveMx(domain)),
    resolveWithTimeout(dns.resolveTxt(domain)),
    resolveWithTimeout(dns.resolveTxt(`_dmarc.${domain}`)),
  ]);

  const mxRecords = Array.isArray(rawMx)
    ? rawMx
        .map((m) => ({
          exchange: String(m.exchange ?? '').replace(/\.$/, '').toLowerCase(),
          priority: Number(m.priority ?? 10),
        }))
        .filter((m) => Boolean(m.exchange))
        .sort((a, b) => a.priority - b.priority)
        .slice(0, 10)
    : [];

  const txtLines = Array.isArray(rawTxt)
    ? rawTxt.map((chunks) => chunks.join('').trim()).filter(Boolean)
    : [];
  const dmarcLines = Array.isArray(rawDmarcTxt)
    ? rawDmarcTxt.map((chunks) => chunks.join('').trim()).filter(Boolean)
    : [];

  const spfRecord = txtLines.find((line) => /^v=spf1\b/i.test(line)) ?? null;
  const dmarcRecord = dmarcLines.find((line) => /^v=dmarc1\b/i.test(line)) ?? null;
  const detectedInboxProvider = detectInboxProviderFromMx(mxRecords);
  const mxSpfInclude = inferSpfIncludeForMx(mxRecords);
  const hasMx = mxRecords.length > 0;

  const providerIncludeToken = preset.spfInclude.toLowerCase();
  const spfIncludesProvider = Boolean(
    spfRecord &&
      (providerIncludeToken === 'mx'
        ? /\bmx\b/i.test(spfRecord)
        : spfRecord.toLowerCase().includes(providerIncludeToken)),
  );

  const recommendedMergedSpf = buildMergedSpfRecord({
    existingSpf: spfRecord,
    providerInclude: preset.spfInclude,
    mxInclude: mxSpfInclude,
  });

  const cleanEmailInput = sanitizeEmailAddress(input.domainOrEmail) || undefined;
  const recommendedDmarc = buildRecommendedDmarcRecord(domain, cleanEmailInput);

  const issues: string[] = [];
  let score = 0;

  if (hasMx) {
    score += 40;
  } else {
    issues.push(
      `No MX records found on ${domain}. Add your inbox provider’s MX records (e.g. Zoho, Google Workspace, or Cloudflare) so replies can be delivered.`,
    );
  }

  if (spfRecord && spfIncludesProvider) {
    score += 35;
  } else if (spfRecord) {
    score += 15;
    issues.push(
      `Your existing SPF record does not yet authorize ${preset.name} (${preset.spfInclude}). Update your single SPF TXT record to the merged value below.`,
    );
  } else {
    issues.push(
      `No SPF TXT record found on ${domain}. Add the recommended SPF record below to keep outreach out of spam.`,
    );
  }

  if (dmarcRecord) {
    score += 25;
  } else {
    issues.push(
      `No DMARC record found at _dmarc.${domain}. Adding the recommended DMARC TXT record boosts Gmail/Outlook inbox placement.`,
    );
  }

  const statusLabel: DomainDnsCheckResult['statusLabel'] =
    score >= 85 ? 'ready' : score >= 40 ? 'partial' : 'needs_dns';

  return {
    domain,
    checkedAt: new Date().toISOString(),
    mxRecords,
    detectedInboxProvider,
    hasMx,
    spfRecord,
    spfIncludesProvider,
    recommendedMergedSpf,
    dmarcRecord,
    recommendedDmarc,
    readinessScore: score,
    statusLabel,
    issues,
  };
}

export async function syncSalesImapReplies(
  maxMessages = 25,
  customTransport?: CustomMailTransportOverride,
): Promise<{
  messages: GmailMessageSummary[];
  mailbox: string;
}> {
  const env = readMailEnv();
  const hasCustomImap = Boolean(
    customTransport?.imapHost?.trim() &&
      customTransport?.imapUser?.trim() &&
      customTransport?.imapPass?.trim(),
  );
  const imapHost = hasCustomImap ? (customTransport?.imapHost ?? '').trim() : env.imapHost;
  const imapPort = hasCustomImap
    ? parseSafePort(String(customTransport?.imapPort ?? 993), 993)
    : env.imapPort;
  const imapUser = hasCustomImap ? (customTransport?.imapUser ?? '').trim() : env.imapUser;
  const imapPass = hasCustomImap ? (customTransport?.imapPass ?? '').trim() : env.imapPass;

  if (!imapHost || !imapUser || !imapPass) {
    throw new Error(
      'IMAP inbox sync is not configured. Add IMAP_HOST, IMAP_PORT (993), IMAP_USER, and IMAP_PASS in Settings > Secrets (or enter your Zoho IMAP credentials in the Mail Connector) to read replies.',
    );
  }

  const safeImapHost = hasCustomImap ? await assertSafeMailHostResolved(imapHost) : imapHost;

  const client = new ImapFlow({
    host: safeImapHost,
    port: imapPort,
    secure: imapPort === 993,
    auth: {
      user: imapUser,
      pass: imapPass,
    },
    logger: false,
  });

  const messages: GmailMessageSummary[] = [];
  await client.connect();
  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      const total = typeof client.mailbox === 'object' && client.mailbox ? client.mailbox.exists : 0;
      if (total > 0) {
        const limitCount = Math.min(Math.max(1, maxMessages), 30);
        const startSeq = Math.max(1, total - limitCount + 1);
        for await (const msg of client.fetch(`${startSeq}:${total}`, {
          envelope: true,
          source: true,
          flags: true,
          uid: true,
        })) {
          const fromEntry = msg.envelope?.from?.[0];
          const toEntry = msg.envelope?.to?.[0];
          const fromStr = fromEntry
            ? fromEntry.name
              ? `${fromEntry.name} <${fromEntry.address ?? ''}>`
              : fromEntry.address ?? ''
            : '';
          const toStr = toEntry?.address ?? imapUser;
          const rawText = msg.source ? extractPlainTextFromRawEmail(msg.source.toString('utf8')) : '';
          const snippet = rawText.replace(/\s+/g, ' ').slice(0, 180);
          messages.push({
            id: `imap_${msg.uid}`,
            threadId: msg.envelope?.inReplyTo || msg.envelope?.messageId || `imap_t_${msg.uid}`,
            subject: msg.envelope?.subject || '(No subject)',
            from: fromStr,
            to: toStr,
            date: msg.envelope?.date ? new Date(msg.envelope.date).toISOString() : new Date().toISOString(),
            snippet,
            bodyText: rawText,
            unread: !msg.flags?.has('\\Seen'),
            rfcMessageId: msg.envelope?.messageId || undefined,
          });
        }
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }

  messages.reverse();
  return {
    messages,
    mailbox: imapUser,
  };
}

export async function testSalesMailConnection(params: {
  useServerEnv?: boolean;
  customTransport?: CustomMailTransportOverride;
}): Promise<MailConnectionTestResult> {
  const checkedAt = new Date().toISOString();
  const env = readMailEnv();
  const custom = params.customTransport;
  const useEnv = Boolean(params.useServerEnv);

  const brevoApiKey = (custom?.brevoApiKey ?? (useEnv ? env.brevoApiKey : '')).trim();
  const resendApiKey = (custom?.resendApiKey ?? (useEnv ? env.resendApiKey : '')).trim();
  const smtpHost = (custom?.smtpHost ?? (useEnv ? env.smtpHost : '')).trim();
  const smtpPort = custom?.smtpHost
    ? parseSafePort(String(custom.smtpPort ?? 465), 465)
    : env.smtpPort;
  const smtpUser = (custom?.smtpUser ?? (useEnv ? env.smtpUser : '')).trim();
  const smtpPass = (custom?.smtpPass ?? (useEnv ? env.smtpPass : '')).trim();

  const imapHost = (custom?.imapHost ?? (useEnv ? env.imapHost : '')).trim();
  const imapPort = custom?.imapHost
    ? parseSafePort(String(custom.imapPort ?? 993), 993)
    : env.imapPort;
  const imapUser = (custom?.imapUser ?? (useEnv ? env.imapUser : '')).trim();
  const imapPass = (custom?.imapPass ?? (useEnv ? env.imapPass : '')).trim();

  let outbound: MailConnectionTestResult['outbound'] = {
    tested: false,
    ok: false,
    provider: 'None',
    detail: 'No outbound credentials provided to test.',
  };

  let inbound: MailConnectionTestResult['inbound'] = {
    tested: false,
    ok: false,
    provider: 'None',
    detail: 'No IMAP inbox credentials provided to test.',
  };

  // Validate SSRF hosts upfront before opening any socket
  if (smtpHost) {
    await assertSafeMailHostResolved(smtpHost);
  }
  if (imapHost) {
    await assertSafeMailHostResolved(imapHost);
  }

  // Test outbound: Brevo API > Resend API > SMTP
  if (brevoApiKey) {
    outbound = { tested: true, ok: false, provider: 'Brevo API', detail: '' };
    try {
      const res = await fetch('https://api.brevo.com/v3/account', {
        headers: { 'api-key': brevoApiKey, Accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      const data = (await res.json().catch(() => ({}))) as {
        email?: string;
        companyName?: string;
        message?: string;
      };
      if (!res.ok) {
        outbound.detail = formatBrevoApiError(data.message, res.status);
      } else {
        outbound.ok = true;
        outbound.detail = `Connected to Brevo account${data.email ? ` (${data.email})` : ''}. Ready for up to 300 free sends/day.`;
      }
    } catch (err) {
      outbound.detail = err instanceof Error ? err.message : 'Unable to reach Brevo API.';
    }
  } else if (resendApiKey) {
    outbound = { tested: true, ok: false, provider: 'Resend API', detail: '' };
    try {
      const res = await fetch('https://api.resend.com/domains', {
        headers: { Authorization: `Bearer ${resendApiKey}` },
        signal: AbortSignal.timeout(12_000),
      });
      const data = (await res.json().catch(() => ({}))) as {
        data?: Array<{ name?: string; status?: string }>;
        message?: string;
      };
      if (!res.ok) {
        outbound.detail = data.message || `Resend verification failed (HTTP ${res.status}).`;
      } else {
        const verified = (data.data ?? []).filter((d) => d.status === 'verified').length;
        outbound.ok = true;
        outbound.detail = `Connected to Resend API (${verified} verified domain${verified === 1 ? '' : 's'}).`;
      }
    } catch (err) {
      outbound.detail = err instanceof Error ? err.message : 'Unable to reach Resend API.';
    }
  } else if (smtpHost && smtpUser && smtpPass) {
    outbound = { tested: true, ok: false, provider: `SMTP (${smtpHost})`, detail: '' };
    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        auth: { user: smtpUser, pass: smtpPass },
        connectionTimeout: 10_000,
        greetingTimeout: 8_000,
      });
      await transporter.verify();
      outbound.ok = true;
      outbound.detail = `SMTP handshake & login succeeded on ${smtpHost}:${smtpPort}.`;
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'SMTP login failed.';
      outbound.detail = /zoho/i.test(smtpHost) && /535|auth/i.test(raw)
        ? 'Zoho SMTP rejected login. Generate a Zoho App Password (accounts.zoho.in/.com -> Security -> App Passwords) and ensure Zoho Mail Lite/Workplace is active.'
        : raw;
    }
  }

  // Test inbound IMAP (Zoho / Custom)
  if (imapHost && imapUser && imapPass) {
    inbound = { tested: true, ok: false, provider: `IMAP (${imapHost})`, detail: '' };
    const client = new ImapFlow({
      host: imapHost,
      port: imapPort,
      secure: imapPort === 993,
      auth: { user: imapUser, pass: imapPass },
      logger: false,
      connectionTimeout: 10_000,
      greetingTimeout: 8_000,
    });
    try {
      await client.connect();
      const lock = await client.getMailboxLock('INBOX');
      try {
        const exists = typeof client.mailbox === 'object' && client.mailbox ? client.mailbox.exists : 0;
        inbound.ok = true;
        inbound.inboxCount = exists;
        inbound.detail = `IMAP TLS login succeeded on ${imapHost}:${imapPort} (${exists} messages in INBOX).`;
      } finally {
        lock.release();
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'IMAP login failed.';
      inbound.detail = /zoho/i.test(imapHost) && /auth|invalid|disabled/i.test(raw)
        ? 'Zoho IMAP login failed. Enable IMAP Access in Zoho Mail Settings -> Mail Accounts and use an App Password.'
        : raw;
    } finally {
      await client.logout().catch(() => {});
    }
  }

  const anyTested = outbound.tested || inbound.tested;
  const allTestedOk =
    anyTested && (!outbound.tested || outbound.ok) && (!inbound.tested || inbound.ok);

  return {
    ok: allTestedOk,
    checkedAt,
    outbound,
    inbound,
  };
}

