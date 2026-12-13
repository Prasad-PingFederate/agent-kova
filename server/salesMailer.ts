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
  extractPlainTextFromRawEmail,
  formatSenderHeader,
  parseSafePort,
  validateOutboundMailPayload,
  type SalesMailStatus,
} from '../src/lib/salesMailEngine.ts';
import type { GmailMessageSummary } from '../src/lib/googleWorkspace.ts';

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
}): Promise<{
  id: string;
  provider: string;
  from: string;
}> {
  const validated = validateOutboundMailPayload(input);
  if (!validated.ok) {
    throw new Error(validated.error);
  }

  const env = readMailEnv();
  const requestedFrom = sanitizeEmailAddress(input.fromAddress);
  const effectiveFrom =
    requestedFrom &&
    isDomainAllowedForSenderOverride({
      requestedFromEmail: requestedFrom,
      defaultFromEmail: env.smtpFrom,
      allowedDomainsEnv: env.allowedSenderDomainsEnv,
    })
      ? requestedFrom
      : env.smtpFrom;
  const cleanReplyTo = sanitizeEmailAddress(input.replyTo) || undefined;

  // 1. Primary open-source path: Nodemailer SMTP (works with Brevo SMTP, Resend SMTP, Zoho, Google Workspace, M365, Hostinger, AWS SES)
  if (env.smtpHost && env.smtpUser && env.smtpPass && effectiveFrom) {
    const transporter = nodemailer.createTransport({
      host: env.smtpHost,
      port: env.smtpPort,
      secure: env.smtpPort === 465,
      auth: {
        user: env.smtpUser,
        pass: env.smtpPass,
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
      provider: `SMTP (${env.smtpHost})`,
      from: effectiveFrom,
    };
  }

  // 2. Brevo Transactional REST API (300 emails/day free)
  if (env.brevoApiKey && effectiveFrom) {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': env.brevoApiKey,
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
      if (!(isBrevoIpBlock && env.resendApiKey)) {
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
  if (env.resendApiKey && effectiveFrom) {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.resendApiKey}`,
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

export async function syncSalesImapReplies(maxMessages = 25): Promise<{
  messages: GmailMessageSummary[];
  mailbox: string;
}> {
  const env = readMailEnv();
  if (!env.imapHost || !env.imapUser || !env.imapPass) {
    throw new Error(
      'IMAP inbox sync is not configured. Add IMAP_HOST, IMAP_PORT (993), IMAP_USER, and IMAP_PASS in Settings > Secrets to read replies without Google OAuth.',
    );
  }

  const client = new ImapFlow({
    host: env.imapHost,
    port: env.imapPort,
    secure: env.imapPort === 993,
    auth: {
      user: env.imapUser,
      pass: env.imapPass,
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
          const toStr = toEntry?.address ?? env.imapUser;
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
    mailbox: env.imapUser,
  };
}
