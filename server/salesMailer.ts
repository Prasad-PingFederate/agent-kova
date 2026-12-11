import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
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

  const brevoApiKey = (process.env.BREVO_API_KEY ?? '').trim();
  const resendApiKey = (process.env.RESEND_API_KEY ?? '').trim();

  const imapHost = (process.env.IMAP_HOST ?? '').trim();
  const imapPort = parseSafePort(process.env.IMAP_PORT, 993);
  const imapUser = (process.env.IMAP_USER ?? smtpUser).trim();
  const imapPass = (process.env.IMAP_PASS ?? smtpPass).trim();

  return {
    smtpHost,
    smtpPort,
    smtpUser,
    smtpPass,
    smtpFrom,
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
      imapConfigured: imapReady,
      imapHostLabel: imapReady ? env.imapHost : null,
    };
  }
  return {
    configured: false,
    provider: 'none',
    providerLabel: 'Not configured',
    fromAddress: null,
    imapConfigured: imapReady,
    imapHostLabel: imapReady ? env.imapHost : null,
  };
}

export async function sendSalesServerEmail(input: {
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string;
  senderName?: string;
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

  // 1. Primary open-source path: Nodemailer SMTP (works with Brevo SMTP, Resend SMTP, Gmail/Zoho App Password, AWS SES)
  if (env.smtpHost && env.smtpUser && env.smtpPass && env.smtpFrom) {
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

    const fromHeader = formatSenderHeader(env.smtpFrom, validated.senderName);
    const info = await transporter.sendMail({
      from: fromHeader,
      to: validated.to,
      subject: validated.subject,
      text: validated.body,
      ...(validated.inReplyTo
        ? { inReplyTo: validated.inReplyTo, references: validated.inReplyTo }
        : {}),
    });

    return {
      id: String(info.messageId || `smtp_${Date.now()}`),
      provider: `SMTP (${env.smtpHost})`,
      from: env.smtpFrom,
    };
  }

  // 2. Brevo Transactional REST API (300 emails/day free)
  if (env.brevoApiKey && env.smtpFrom) {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': env.brevoApiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: {
          email: env.smtpFrom,
          ...(validated.senderName ? { name: validated.senderName } : {}),
        },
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
      throw new Error(data.message || `Brevo email send failed (HTTP ${response.status}).`);
    }
    return {
      id: data.messageId || `brevo_${Date.now()}`,
      provider: 'Brevo API',
      from: env.smtpFrom,
    };
  }

  // 3. Resend REST API (100 emails/day free)
  if (env.resendApiKey && env.smtpFrom) {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: formatSenderHeader(env.smtpFrom, validated.senderName),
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
      from: env.smtpFrom,
    };
  }

  throw new Error(
    'Server mailing is not configured yet. Add SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and SMTP_FROM (or BREVO_API_KEY / RESEND_API_KEY + SMTP_FROM) in Settings > Secrets.',
  );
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
