import { extractValidPublicDomain } from './customDomainMail';
import type { GmailMessageSummary } from './googleWorkspace';
import { extractSenderEmail, sanitizeEmailAddress } from './salesEngine';
import type { SalesLead, SalesOfferProfile, SalesReplyIntent, SalesStage } from './types';

export type AutonomousLoopMode = 'auto_draft' | 'full_autopilot';

export type AutonomousReplyIntent =
  | 'interested_d2c_partner'
  | 'interested_buyer'
  | 'meeting_requested'
  | 'needs_info'
  | 'referral_forwarded'
  | 'not_interested_optout'
  | 'out_of_office'
  | 'bounce';

export type AutonomousReplyActionType =
  | 'auto_reply_sent'
  | 'draft_reply_ready'
  | 'suppress_no_reply'
  | 'pause_followups'
  | 'import_referral_and_reply';

export interface ExtractedD2CAssets {
  productUrls: string[];
  couponCodes: string[];
  commissionRates: string[];
  referralEmails: string[];
  proposedMeetingTimes: string[];
}

export interface InboundReplyClassification {
  intent: AutonomousReplyIntent;
  crmIntent: SalesReplyIntent;
  confidence: number;
  dealTemperature: 'hot' | 'warm' | 'cold';
  recommendedStage: SalesStage;
  shouldSuppress: boolean;
  shouldPauseFollowUps: boolean;
  summary: string;
  nextBestAction: string;
  assets: ExtractedD2CAssets;
}

export interface AutonomousMailStackPreset {
  id: 'brevo_zoho_hybrid' | 'zoho_india' | 'zoho_global' | 'brevo_webhook' | 'gmail_oauth';
  name: string;
  tag: string;
  recommended?: boolean;
  outboundChannel: string;
  inboundChannel: string;
  dailyCapacity: string;
  monthlyCost: string;
  bestFor: string;
  smtpHost?: string;
  smtpPort?: number;
  imapHost?: string;
  imapPort?: number;
  envSnippet: string;
}

export interface AutonomousCycleConfig {
  mode: AutonomousLoopMode;
  autoExtractD2CAssets: boolean;
  autoSuppressOptOuts: boolean;
  autoImportReferrals: boolean;
  enableAutoFollowUps: boolean;
  firstFollowUpDelayDays: number;
  secondFollowUpDelayDays: number;
  maxFollowUpsPerLead: number;
  maxRepliesPerCycle: number;
  maxFollowUpsPerCycle: number;
  bookingLink: string;
  platformName: string;
  platformUrl: string;
  senderName: string;
  senderRole: string;
  valueProposition: string;
  alertWebhookUrl?: string;
}

export interface AutonomousProcessedReply {
  id: string;
  messageId: string;
  fromEmail: string;
  fromDisplay: string;
  subject: string;
  receivedAt: string;
  snippet: string;
  matchedLeadId?: string;
  companyName: string;
  classification: InboundReplyClassification;
  actionTaken: AutonomousReplyActionType;
  replySubject?: string;
  replyBody?: string;
  sentMessageId?: string;
  sentProvider?: string;
  deliveryError?: string;
}

export interface AutonomousFollowUpAction {
  id: string;
  leadId: string;
  companyName: string;
  contactEmail: string;
  touchNumber: number;
  daysSinceLastOutbound: number;
  subject: string;
  body: string;
  status: 'sent' | 'draft_ready' | 'failed';
  messageId?: string;
  provider?: string;
  error?: string;
}

export interface AutonomousCycleResult {
  id: string;
  startedAt: string;
  completedAt: string;
  mode: AutonomousLoopMode;
  simulationMode: boolean;
  inboxSource: 'zoho_imap' | 'brevo_webhook' | 'gmail' | 'hybrid' | 'simulation';
  scannedInboxCount: number;
  processedReplies: AutonomousProcessedReply[];
  followUps: AutonomousFollowUpAction[];
  suppressedEmails: string[];
  importedReferrals: Array<{
    email: string;
    referredByCompany: string;
    sourceMessageId: string;
  }>;
  summary: {
    hotDealsCount: number;
    d2cAssetsExtractedCount: number;
    repliesSentCount: number;
    repliesDraftedCount: number;
    followUpsSentCount: number;
    followUpsDraftedCount: number;
    optOutsSuppressedCount: number;
    referralsImportedCount: number;
  };
  warnings: string[];
}

export const AUTONOMOUS_MAIL_STACK_PRESETS: AutonomousMailStackPreset[] = [
  {
    id: 'brevo_zoho_hybrid',
    name: 'Brevo API + Zoho Mail Inbox',
    tag: 'Recommended Best',
    recommended: true,
    outboundChannel: 'Brevo REST API (300/day free, clean DKIM)',
    inboundChannel: 'Zoho Mail IMAP + Brevo Inbound Webhook',
    dailyCapacity: '300 outbound/day + unlimited replies',
    monthlyCost: '$0–$1/mo (Zoho Lite for IMAP)',
    bestFor: 'Best production stack for D2C & B2B outreach: high inbox deliverability via Brevo + reliable custom-domain inbox & instant reply sync via Zoho.',
    smtpHost: 'smtp-relay.brevo.com',
    smtpPort: 587,
    imapHost: 'imappro.zoho.in',
    imapPort: 993,
    envSnippet: [
      '# Recommended Hybrid: Brevo API (Send) + Zoho Mail IMAP (Receive)',
      'BREVO_API_KEY=xkeysib-your-brevo-key',
      'SMTP_FROM=partnerships@yourdomain.com',
      'IMAP_HOST=imappro.zoho.in   # or imappro.zoho.com for Global',
      'IMAP_PORT=993',
      'IMAP_USER=partnerships@yourdomain.com',
      'IMAP_PASS=your-zoho-app-password',
      'BREVO_INBOUND_SECRET=your-long-random-webhook-secret',
    ].join('\n'),
  },
  {
    id: 'zoho_india',
    name: 'Zoho Mail India (.in) All-in-One',
    tag: 'SMTP + IMAP',
    outboundChannel: 'Zoho SMTP (smtppro.zoho.in:465)',
    inboundChannel: 'Zoho IMAP (imappro.zoho.in:993)',
    dailyCapacity: '50–150 warm emails/day',
    monthlyCost: '₹59/user/mo (Zoho Mail Lite)',
    bestFor: 'Simplest single-vendor setup for Indian founders & D2C outreach with native Sent folder history and 2-way threading.',
    smtpHost: 'smtppro.zoho.in',
    smtpPort: 465,
    imapHost: 'imappro.zoho.in',
    imapPort: 993,
    envSnippet: [
      '# Zoho Mail India (.in) — Full 2-Way SMTP + IMAP',
      'SMTP_HOST=smtppro.zoho.in',
      'SMTP_PORT=465',
      'SMTP_USER=partnerships@yourdomain.com',
      'SMTP_PASS=your-zoho-app-password',
      'SMTP_FROM=partnerships@yourdomain.com',
      'IMAP_HOST=imappro.zoho.in',
      'IMAP_PORT=993',
      'IMAP_USER=partnerships@yourdomain.com',
      'IMAP_PASS=your-zoho-app-password',
    ].join('\n'),
  },
  {
    id: 'zoho_global',
    name: 'Zoho Mail Global (.com) All-in-One',
    tag: 'SMTP + IMAP',
    outboundChannel: 'Zoho SMTP (smtppro.zoho.com:465)',
    inboundChannel: 'Zoho IMAP (imappro.zoho.com:993)',
    dailyCapacity: '50–150 warm emails/day',
    monthlyCost: '$1/user/mo (Zoho Mail Lite)',
    bestFor: 'Global US/EU businesses using Zoho.com mailboxes for 2-way autonomous send & receive.',
    smtpHost: 'smtppro.zoho.com',
    smtpPort: 465,
    imapHost: 'imappro.zoho.com',
    imapPort: 993,
    envSnippet: [
      '# Zoho Mail Global (.com) — Full 2-Way SMTP + IMAP',
      'SMTP_HOST=smtppro.zoho.com',
      'SMTP_PORT=465',
      'SMTP_USER=sales@yourdomain.com',
      'SMTP_PASS=your-zoho-app-password',
      'SMTP_FROM=sales@yourdomain.com',
      'IMAP_HOST=imappro.zoho.com',
      'IMAP_PORT=993',
      'IMAP_USER=sales@yourdomain.com',
      'IMAP_PASS=your-zoho-app-password',
    ].join('\n'),
  },
  {
    id: 'brevo_webhook',
    name: 'Brevo API + Real-Time Inbound Webhook',
    tag: 'Zero Polling',
    outboundChannel: 'Brevo REST API (300/day free)',
    inboundChannel: 'Brevo Inbound Parse -> /api/sales/mail/inbound/brevo',
    dailyCapacity: '300 outbound/day + real-time push replies',
    monthlyCost: '$0/mo (Brevo Free Tier)',
    bestFor: 'Instant reply processing without IMAP polling: replies hit your Agent Kova webhook within seconds.',
    smtpHost: 'smtp-relay.brevo.com',
    smtpPort: 587,
    envSnippet: [
      '# Brevo API + Real-Time Inbound Parsing Webhook ($0/mo)',
      'BREVO_API_KEY=xkeysib-your-brevo-key',
      'SMTP_FROM=partnerships@yourdomain.com',
      'BREVO_INBOUND_SECRET=your-long-random-webhook-secret',
    ].join('\n'),
  },
  {
    id: 'gmail_oauth',
    name: 'Gmail / Google Workspace OAuth',
    tag: '1-Click Public',
    outboundChannel: 'Gmail API (via Google Sign-In)',
    inboundChannel: 'Gmail Inbox Thread Sync',
    dailyCapacity: '100–500 emails/day',
    monthlyCost: '$0/mo (your existing Gmail)',
    bestFor: 'Fastest zero-DNS setup for public Agent Kova users who want to test autonomous send + receive immediately.',
    envSnippet: '# No server env vars needed — click "Connect Gmail" in the top bar.',
  },
];

export const DEFAULT_AUTONOMOUS_CYCLE_CONFIG: AutonomousCycleConfig = {
  mode: 'auto_draft',
  autoExtractD2CAssets: true,
  autoSuppressOptOuts: true,
  autoImportReferrals: true,
  enableAutoFollowUps: true,
  firstFollowUpDelayDays: 3,
  secondFollowUpDelayDays: 7,
  maxFollowUpsPerLead: 2,
  maxRepliesPerCycle: 15,
  maxFollowUpsPerCycle: 10,
  bookingLink: '',
  platformName: '',
  platformUrl: '',
  senderName: '',
  senderRole: '',
  valueProposition: '',
  alertWebhookUrl: '',
};

const PRIVATE_IPV4_PATTERNS = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^192\.168\./,
  /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./,
];

/**
 * Validates that an SMTP/IMAP hostname is a safe public domain name
 * and cannot target loopback, cloud metadata, or private RFC1918 networks.
 */
export function validateSafeMailHost(rawHost: string | undefined): {
  ok: true;
  host: string;
} | {
  ok: false;
  error: string;
} {
  const trimmed = (rawHost ?? '').trim().toLowerCase();
  if (!trimmed || trimmed.length > 253) {
    return { ok: false, error: 'Enter a valid public mail server hostname (e.g. smtppro.zoho.in).' };
  }
  if (/[\s/\\:@?#]/.test(trimmed)) {
    return { ok: false, error: 'Mail hostname must not contain spaces, schemes, ports, or paths.' };
  }
  if (
    trimmed === 'localhost' ||
    trimmed.endsWith('.localhost') ||
    trimmed === '::1' ||
    trimmed.startsWith('[') ||
    trimmed.includes(':')
  ) {
    return { ok: false, error: 'Localhost and raw IPv6 literals are not allowed for mail hosts.' };
  }
  if (/^\d+(?:\.\d+){3}$/.test(trimmed)) {
    return { ok: false, error: 'Raw IP addresses are not allowed. Use your provider’s public mail hostname.' };
  }
  for (const pattern of PRIVATE_IPV4_PATTERNS) {
    if (pattern.test(trimmed)) {
      return { ok: false, error: 'Private network addresses are not allowed for mail hosts.' };
    }
  }
  const publicDomain = extractValidPublicDomain(trimmed);
  if (!publicDomain || publicDomain !== trimmed) {
    return {
      ok: false,
      error: `Invalid or internal mail hostname "${trimmed}". Use a public domain like smtppro.zoho.com or imappro.zoho.in.`,
    };
  }
  return { ok: true, host: publicDomain };
}

export function isPrivateIpAddress(ip: string): boolean {
  const clean = ip.trim().toLowerCase();
  if (!clean) return true;
  if (clean === '::1' || clean === '::' || clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) {
    return true;
  }
  const normalizedV4 = clean.startsWith('::ffff:') ? clean.slice(7) : clean;
  return PRIVATE_IPV4_PATTERNS.some((rx) => rx.test(normalizedV4));
}

function uniqueStrings(items: string[], max = 8): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = item.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= max) break;
  }
  return out;
}

const SKIP_URL_HOST_PATTERNS = [
  /unsubscribe/i,
  /mailto:/i,
  /w3\.org/i,
  /fonts\.googleapis/i,
  /linkedin\.com\/in\//i,
  /facebook\.com/i,
  /instagram\.com/i,
  /twitter\.com/i,
  /x\.com/i,
  /cal\.com/i,
  /calendly\.com/i,
];

/**
 * Extracts D2C & B2B deal artifacts from an inbound email body:
 * product/store URLs, coupon/promo codes, commission rates, referral emails, and proposed times.
 */
export function extractD2CDealAssets(params: {
  bodyText: string;
  senderEmail?: string;
  ownEmail?: string;
}): ExtractedD2CAssets {
  const text = params.bodyText ?? '';
  const senderLower = sanitizeEmailAddress(params.senderEmail)?.toLowerCase() ?? '';
  const ownLower = sanitizeEmailAddress(params.ownEmail)?.toLowerCase() ?? '';

  // 1. Product / marketplace / store URLs
  const rawUrls = text.match(/https?:\/\/[^\s<>()"'`,;]+/gi) ?? [];
  const productUrls = uniqueStrings(
    rawUrls
      .map((u) => u.replace(/[.)!,;]+$/, ''))
      .filter((u) => !SKIP_URL_HOST_PATTERNS.some((rx) => rx.test(u))),
    6,
  );

  // 2. Coupon / discount / promo codes
  const couponMatches: string[] = [];
  const couponPatterns = [
    /(?:coupon|promo|discount|voucher|offer|referral)\s*(?:code)?\s*(?:is|:|=|-|—)?\s*["'`]?([A-Z0-9][A-Z0-9_-]{3,20})["'`]?/gi,
    /\bcode\s*(?:is|:|=)\s*["'`]?([A-Z0-9][A-Z0-9_-]{3,20})["'`]?/gi,
    /\buse\s+["'`]([A-Z0-9][A-Z0-9_-]{3,20})["'`]\s+(?:for|at|to\s+get)/gi,
  ];
  const couponStopWords = new Set(['HERE', 'THIS', 'THAT', 'WITH', 'FROM', 'YOUR', 'CODE', 'OFFER', 'LINK', 'HTTPS', 'HTTP', 'NONE', 'FREE']);
  for (const rx of couponPatterns) {
    let match: RegExpExecArray | null;
    while ((match = rx.exec(text)) !== null) {
      const candidate = (match[1] ?? '').trim().toUpperCase();
      if (
        candidate.length >= 4 &&
        candidate.length <= 20 &&
        !couponStopWords.has(candidate) &&
        (/[0-9]/.test(candidate) || candidate.length >= 6)
      ) {
        couponMatches.push(candidate);
      }
    }
  }
  const couponCodes = uniqueStrings(couponMatches, 4);

  // 3. Commission / affiliate / discount %
  const commissionMatches: string[] = [];
  const commPatterns = [
    /(\d{1,2}(?:\.\d{1,2})?\s*%\s*(?:commission|affiliate|rev\s*share|revenue\s*share|margin|payout|kickback|cut|flat\s*off|discount))/gi,
    /((?:commission|affiliate|payout|margin)\s*(?:of|is|:|at|around)?\s*\d{1,2}(?:\.\d{1,2})?\s*%)/gi,
  ];
  for (const rx of commPatterns) {
    let match: RegExpExecArray | null;
    while ((match = rx.exec(text)) !== null) {
      if (match[1]) commissionMatches.push(match[1].replace(/\s+/g, ' ').trim());
    }
  }
  const commissionRates = uniqueStrings(commissionMatches, 3);

  // 4. Referral emails mentioned in body (excluding sender and own email)
  const rawEmails = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? [];
  const referralEmails = uniqueStrings(
    rawEmails
      .map((e) => sanitizeEmailAddress(e) ?? '')
      .filter((e) => {
        if (!e) return false;
        const lower = e.toLowerCase();
        if (lower === senderLower || lower === ownLower) return false;
        if (/^(noreply|no-reply|mailer-daemon|postmaster|bounce)@/i.test(lower)) return false;
        return true;
      }),
    4,
  );

  // 5. Proposed meeting time phrases
  const timeMatches =
    text.match(
      /\b(?:tomorrow|today|monday|tuesday|wednesday|thursday|friday|saturday|this week|next week)\s+(?:at\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm|ist|est|pst|gmt|utc)?/gi,
    ) ?? [];
  const proposedMeetingTimes = uniqueStrings(timeMatches, 3);

  return {
    productUrls,
    couponCodes,
    commissionRates,
    referralEmails,
    proposedMeetingTimes,
  };
}

/**
 * Classifies an inbound sales/D2C reply deterministically so the autonomous agent
 * can immediately update CRM stages, extract assets, suppress opt-outs, and draft/send replies.
 */
export function classifyInboundSalesReply(params: {
  from: string;
  subject: string;
  bodyText: string;
  ownEmail?: string;
}): InboundReplyClassification {
  const fromLower = (params.from ?? '').toLowerCase();
  const subjectLower = (params.subject ?? '').toLowerCase();
  const body = params.bodyText ?? '';
  const combined = `${params.subject ?? ''}\n${body}`.toLowerCase();
  const senderEmail = extractSenderEmail(params.from) ?? '';

  const assets = extractD2CDealAssets({
    bodyText: body,
    senderEmail,
    ownEmail: params.ownEmail,
  });

  // 1. Bounce / Mailer Daemon
  if (
    /mailer-daemon|postmaster@|mail delivery subsystem/i.test(fromLower) ||
    /undeliverable|delivery status notification|address not found|mailbox unavailable|550 5\.1\.1/i.test(
      combined,
    )
  ) {
    return {
      intent: 'bounce',
      crmIntent: 'not_interested',
      confidence: 98,
      dealTemperature: 'cold',
      recommendedStage: 'lost',
      shouldSuppress: true,
      shouldPauseFollowUps: true,
      summary: 'Email bounced or address was rejected by the recipient mail server.',
      nextBestAction: 'Suppress invalid email address and switch to an alternate verified contact.',
      assets,
    };
  }

  // 2. Out of Office / Auto-Responder
  if (
    /out of office|automatic reply|auto-reply|on vacation|away from my desk|currently out of the office|limited access to email/i.test(
      `${subjectLower} ${combined}`,
    )
  ) {
    return {
      intent: 'out_of_office',
      crmIntent: 'out_of_office',
      confidence: 95,
      dealTemperature: 'cold',
      recommendedStage: 'followup',
      shouldSuppress: false,
      shouldPauseFollowUps: true,
      summary: 'Automated Out-of-Office reply detected.',
      nextBestAction: 'Pause automated follow-ups for 7 days until the prospect returns.',
      assets,
    };
  }

  // 3. Opt-out / Not Interested (strict compliance — never reply or email again)
  if (
    /\b(unsubscribe|remove me|take me off|do not contact|don't contact|stop emailing|not interested|no thanks|no thank you|pass for now|not a fit|not looking|please remove)\b/i.test(
      combined,
    )
  ) {
    return {
      intent: 'not_interested_optout',
      crmIntent: 'not_interested',
      confidence: 94,
      dealTemperature: 'cold',
      recommendedStage: 'lost',
      shouldSuppress: true,
      shouldPauseFollowUps: true,
      summary: 'Prospect declined or requested opt-out.',
      nextBestAction: 'Permanently suppress email and stop all follow-ups immediately.',
      assets,
    };
  }

  // 4. Internal Referral (hands off to partnerships/marketing teammate)
  if (
    assets.referralEmails.length > 0 &&
    /\b(reach out to|contact|looping in|cc'd|ccing|forward(?:ed|ing)?|right person|handles partnerships|marketing manager|head of|connect with)\b/i.test(
      combined,
    )
  ) {
    return {
      intent: 'referral_forwarded',
      crmIntent: 'referral',
      confidence: 91,
      dealTemperature: 'warm',
      recommendedStage: 'replied',
      shouldSuppress: false,
      shouldPauseFollowUps: true,
      summary: `Prospect referred you to ${assets.referralEmails[0]}.`,
      nextBestAction: `Add ${assets.referralEmails[0]} to CRM and send a warm referred outreach pitch.`,
      assets,
    };
  }

  // 5. D2C Partner / Brand Sharing Links, Coupon Codes, Commission, or Onboarding Go-Ahead
  const hasD2CAssets =
    assets.productUrls.length > 0 ||
    assets.couponCodes.length > 0 ||
    assets.commissionRates.length > 0;
  const hasPartnerSignals =
    /\b(amazon|flipkart|shopify|catalog|catalogue|bestseller|product link|affiliate|coupon|promo code|commission|list our|feature our|onboard|go ahead|happy to partner|love to partner|send the listing|interested in partnering)\b/i.test(
      combined,
    );

  if (hasD2CAssets && hasPartnerSignals) {
    return {
      intent: 'interested_d2c_partner',
      crmIntent: 'hot_deal',
      confidence: 95,
      dealTemperature: 'hot',
      recommendedStage: 'won',
      shouldSuppress: false,
      shouldPauseFollowUps: true,
      summary: `Hot D2C partner reply with ${assets.productUrls.length} link(s), ${assets.couponCodes.length} coupon code(s), and ${assets.commissionRates.length} commission detail(s).`,
      nextBestAction:
        'Confirm receipt of their product links/coupon, publish listing, and reply with live preview & next steps.',
      assets,
    };
  }

  // 6. Meeting / Demo Requested
  if (
    /\b(jump on a call|quick call|book a call|schedule a call|schedule a demo|book a demo|let's talk|lets talk|can we meet|available (?:tomorrow|this week|monday|tuesday|wednesday|thursday|friday)|send (?:me )?your calendar|calendar link|zoom|google meet)\b/i.test(
      combined,
    ) ||
    assets.proposedMeetingTimes.length > 0
  ) {
    return {
      intent: 'meeting_requested',
      crmIntent: 'hot_deal',
      confidence: 92,
      dealTemperature: 'hot',
      recommendedStage: 'meeting',
      shouldSuppress: false,
      shouldPauseFollowUps: true,
      summary: 'Prospect requested a call or demo.',
      nextBestAction: 'Reply immediately with your booking link and confirm a convenient time slot.',
      assets,
    };
  }

  // 7. Strong Positive Interest (D2C or B2B)
  if (
    /\b(sounds great|interested|let's do it|lets do it|count us in|we'd love to|would love to|happy to explore|yes please|send (?:over )?details to get started|ready to proceed|sign us up)\b/i.test(
      combined,
    )
  ) {
    return {
      intent: hasPartnerSignals ? 'interested_d2c_partner' : 'interested_buyer',
      crmIntent: 'hot_deal',
      confidence: 89,
      dealTemperature: 'hot',
      recommendedStage: 'replied',
      shouldSuppress: false,
      shouldPauseFollowUps: true,
      summary: 'Strong positive interest detected in prospect reply.',
      nextBestAction:
        'Send concise onboarding checklist (or booking link) while momentum is high.',
      assets,
    };
  }

  // 8. Question / Needs Info (pricing, traffic, how it works, media kit)
  return {
    intent: 'needs_info',
    crmIntent: 'question',
    confidence: 80,
    dealTemperature: 'warm',
    recommendedStage: 'replied',
    shouldSuppress: false,
    shouldPauseFollowUps: true,
    summary: 'Prospect replied asking for more details, pricing, traffic, or onboarding terms.',
    nextBestAction: 'Answer their question clearly in 3-4 lines with a clear next step.',
    assets,
  };
}

/**
 * Generates a crisp, context-aware autonomous response based on classified intent & extracted D2C assets.
 */
export function buildAutonomousFollowUpReply(params: {
  companyName: string;
  contactName?: string;
  originalSubject: string;
  classification: InboundReplyClassification;
  config: Pick<
    AutonomousCycleConfig,
    'platformName' | 'platformUrl' | 'senderName' | 'senderRole' | 'bookingLink' | 'valueProposition'
  >;
}): {
  shouldReply: boolean;
  subject: string;
  body: string;
} {
  const { classification, config } = params;
  if (
    classification.intent === 'not_interested_optout' ||
    classification.intent === 'bounce' ||
    classification.intent === 'out_of_office'
  ) {
    return { shouldReply: false, subject: '', body: '' };
  }

  const subject = /^re:/i.test(params.originalSubject.trim())
    ? params.originalSubject.trim()
    : `Re: ${params.originalSubject.trim() || `Partnership with ${params.companyName}`}`;
  const greeting = params.contactName?.trim()
    ? `Hi ${params.contactName.trim().split(/\s+/)[0]},`
    : `Hi ${params.companyName} team,`;
  const brand = config.platformName.trim() || 'our team';
  const siteLine = config.platformUrl.trim() ? ` (${config.platformUrl.trim()})` : '';
  const bookingLine = config.bookingLink.trim()
    ? `If you prefer a quick 10-minute call, grab any slot here: ${config.bookingLink.trim()}`
    : 'Happy to jump on a quick 10-minute call whenever convenient.';
  const signature = [
    'Best,',
    config.senderName.trim() || 'Partnerships Team',
    config.senderRole.trim() || brand,
  ]
    .filter(Boolean)
    .join('\n');

  if (classification.intent === 'interested_d2c_partner') {
    const assetBullets: string[] = [];
    if (classification.assets.productUrls.length > 0) {
      assetBullets.push(`• Product link(s) received: ${classification.assets.productUrls.slice(0, 3).join(', ')}`);
    }
    if (classification.assets.couponCodes.length > 0) {
      assetBullets.push(`• Exclusive promo code noted: ${classification.assets.couponCodes.join(', ')}`);
    }
    if (classification.assets.commissionRates.length > 0) {
      assetBullets.push(`• Partner terms noted: ${classification.assets.commissionRates.join(', ')}`);
    }

    const missingChecklist =
      assetBullets.length > 0
        ? 'We are queuing your hero SKU(s) for listing now and will send over your live preview URL once published.'
        : 'To get you featured fast, just reply with your top 2-3 product URLs (store or Amazon/Flipkart) plus any optional shopper coupon code.';

    const body = [
      greeting,
      '',
      `Thanks so much for getting back to us — excited to feature ${params.companyName} on ${brand}${siteLine}!`,
      ...(assetBullets.length > 0 ? ['', ...assetBullets] : []),
      '',
      missingChecklist,
      bookingLine,
      '',
      signature,
    ].join('\n');
    return { shouldReply: true, subject, body };
  }

  if (classification.intent === 'meeting_requested') {
    const timeNote =
      classification.assets.proposedMeetingTimes.length > 0
        ? `Thanks for suggesting ${classification.assets.proposedMeetingTimes[0]} — that works great on our end.`
        : 'Would love to connect for a quick 10-minute walkthrough.';
    const body = [
      greeting,
      '',
      timeNote,
      bookingLine,
      '',
      `Looking forward to showing you how ${brand}${siteLine} can drive measurable results for ${params.companyName}.`,
      '',
      signature,
    ].join('\n');
    return { shouldReply: true, subject, body };
  }

  if (classification.intent === 'referral_forwarded') {
    const referred = classification.assets.referralEmails[0] ?? 'your colleague';
    const body = [
      greeting,
      '',
      `Thanks for pointing me in the right direction! I'll reach out to ${referred} directly and mention you connected us.`,
      '',
      signature,
    ].join('\n');
    return { shouldReply: true, subject, body };
  }

  if (classification.intent === 'interested_buyer') {
    const body = [
      greeting,
      '',
      `Glad to hear this resonates with ${params.companyName}!`,
      '',
      config.valueProposition.trim()
        ? `Quick recap: ${config.valueProposition.trim()}`
        : `We keep onboarding zero-friction so ${params.companyName} can see results in week one.`,
      '',
      bookingLine,
      '',
      signature,
    ].join('\n');
    return { shouldReply: true, subject, body };
  }

  // needs_info
  const body = [
    greeting,
    '',
    `Thanks for the quick reply! Here is how ${brand}${siteLine} works for ${params.companyName}:`,
    `• ${config.valueProposition.trim() || 'Zero upfront listing fee — we drive qualified buyers directly to your product pages and track performance transparently.'}`,
    '• Setup takes under 5 minutes: share your top product links (and any optional coupon code) and we handle the rest.',
    '',
    bookingLine,
    '',
    signature,
  ].join('\n');
  return { shouldReply: true, subject, body };
}

export interface LeadDueForFollowUp {
  lead: SalesLead;
  contactEmail: string;
  touchNumber: number;
  daysSinceLastOutbound: number;
  lastSubject: string;
}

/**
 * Selects contacted leads that have NOT replied, are NOT suppressed, and are due for Day-3 or Day-7 follow-up.
 */
export function selectLeadsDueForFollowUp(params: {
  leads: SalesLead[];
  suppressedEmails: Set<string>;
  config: Pick<
    AutonomousCycleConfig,
    'firstFollowUpDelayDays' | 'secondFollowUpDelayDays' | 'maxFollowUpsPerLead' | 'maxFollowUpsPerCycle'
  >;
  nowMs?: number;
}): LeadDueForFollowUp[] {
  const now = params.nowMs ?? Date.now();
  const maxFollowUps = Math.min(Math.max(0, params.config.maxFollowUpsPerLead), 3);
  if (maxFollowUps === 0) return [];

  const results: LeadDueForFollowUp[] = [];
  for (const lead of params.leads) {
    if (results.length >= params.config.maxFollowUpsPerCycle) break;
    // Never follow up if already replied, booked, won, lost, or new/uncontacted
    if (lead.stage !== 'contacted' && lead.stage !== 'followup') continue;
    const email = sanitizeEmailAddress(lead.contactEmail)?.toLowerCase();
    if (!email || params.suppressedEmails.has(email)) continue;

    const history = lead.emailHistory ?? [];
    const hasInbound = history.some((m) => m.direction === 'inbound');
    if (hasInbound) continue;

    const outbounds = history
      .filter((m) => m.direction === 'outbound')
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    if (outbounds.length === 0) continue;

    // Initial pitch = 1 outbound. Follow-up #1 = 2nd outbound, Follow-up #2 = 3rd outbound
    const followUpsSentSoFar = Math.max(0, outbounds.length - 1);
    if (followUpsSentSoFar >= maxFollowUps) continue;

    const lastOutbound = outbounds[0];
    const lastMs = new Date(lastOutbound.timestamp).getTime();
    if (!Number.isFinite(lastMs)) continue;

    const daysSinceLastOutbound = Math.floor((now - lastMs) / (1000 * 60 * 60 * 24));
    const requiredDelay =
      followUpsSentSoFar === 0
        ? Math.max(1, params.config.firstFollowUpDelayDays)
        : Math.max(2, params.config.secondFollowUpDelayDays);

    if (daysSinceLastOutbound < requiredDelay) continue;

    results.push({
      lead,
      contactEmail: email,
      touchNumber: followUpsSentSoFar + 1,
      daysSinceLastOutbound,
      lastSubject: lastOutbound.subject || `Quick idea for ${lead.companyName}`,
    });
  }

  return results;
}

export function buildScheduledFollowUpEmail(params: {
  due: LeadDueForFollowUp;
  config: Pick<
    AutonomousCycleConfig,
    'platformName' | 'platformUrl' | 'senderName' | 'senderRole' | 'bookingLink' | 'valueProposition'
  >;
}): { subject: string; body: string } {
  const { due, config } = params;
  const brand = config.platformName.trim() || 'our team';
  const site = config.platformUrl.trim() ? ` (${config.platformUrl.trim()})` : '';
  const subject = /^re:/i.test(due.lastSubject) ? due.lastSubject : `Re: ${due.lastSubject}`;
  const greeting = due.lead.contactName?.trim()
    ? `Hi ${due.lead.contactName.trim().split(/\s+/)[0]},`
    : `Hi ${due.lead.companyName} team,`;
  const signature = [
    config.senderName.trim() || 'Partnerships Team',
    config.senderRole.trim() || brand,
  ]
    .filter(Boolean)
    .join(' · ');

  if (due.touchNumber === 1) {
    return {
      subject,
      body: [
        greeting,
        '',
        `Quick bump in case my note earlier this week got buried — would love to feature ${due.lead.companyName} on ${brand}${site}.`,
        '',
        config.valueProposition.trim()
          ? config.valueProposition.trim()
          : 'Zero upfront cost, takes 2 minutes — just reply with your top product link (or the right person on your team to loop in).',
        '',
        `Best,\n${signature}`,
      ].join('\n'),
    };
  }

  // Final polite breakup follow-up (#2)
  return {
    subject,
    body: [
      greeting,
      '',
      `Last quick check-in so I don't clutter your inbox — if partnering with ${brand}${site} isn't a priority this quarter, no worries at all.`,
      '',
      config.bookingLink.trim()
        ? `If it is worth a 5-minute look, reply here or grab a quick slot: ${config.bookingLink.trim()}`
        : 'If you ever want to test it out later, just reply anytime and I will set everything up for you.',
      '',
      `Best,\n${signature}`,
    ].join('\n'),
  };
}

/**
 * Normalizes Brevo's Inbound Parsing webhook payload ({ items: [...] })
 * into Agent Kova's unified GmailMessageSummary shape.
 */
export function normalizeBrevoInboundWebhookPayload(payload: unknown): GmailMessageSummary[] {
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as Record<string, unknown>;
  const rawItems = Array.isArray(obj.items) ? obj.items : [obj];
  const out: GmailMessageSummary[] = [];

  for (const item of rawItems.slice(0, 25)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const fromObj = rec.From && typeof rec.From === 'object' ? (rec.From as Record<string, unknown>) : null;
    const fromAddr =
      (typeof fromObj?.Address === 'string' && fromObj.Address.trim()) ||
      (typeof rec.from === 'string' && rec.from.trim()) ||
      '';
    const fromName = typeof fromObj?.Name === 'string' ? fromObj.Name.trim() : '';
    const fromStr = fromName && fromAddr ? `${fromName} <${fromAddr}>` : fromAddr;
    if (!fromStr) continue;

    const toArr = Array.isArray(rec.To) ? rec.To : [];
    const firstTo = toArr[0] && typeof toArr[0] === 'object' ? (toArr[0] as Record<string, unknown>) : null;
    const toStr =
      (typeof firstTo?.Address === 'string' && firstTo.Address.trim()) ||
      (typeof rec.to === 'string' && rec.to.trim()) ||
      '';

    const subject =
      (typeof rec.Subject === 'string' && rec.Subject.trim()) ||
      (typeof rec.subject === 'string' && rec.subject.trim()) ||
      '(No subject)';

    const rawBody =
      (typeof rec.ExtractedMarkdownMessage === 'string' && rec.ExtractedMarkdownMessage.trim()) ||
      (typeof rec.RawTextBody === 'string' && rec.RawTextBody.trim()) ||
      (typeof rec.bodyText === 'string' && rec.bodyText.trim()) ||
      '';

    const cleanBody = rawBody.replace(/\0/g, '').trim().slice(0, 4000);
    const messageId =
      (typeof rec.MessageId === 'string' && rec.MessageId.trim()) ||
      (typeof rec.Uuid === 'string' && rec.Uuid.trim()) ||
      `brevo_in_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const inReplyTo =
      typeof rec.InReplyTo === 'string' && rec.InReplyTo.trim() ? rec.InReplyTo.trim() : undefined;
    const sentAt =
      (typeof rec.SentAtDate === 'string' && rec.SentAtDate.trim()) || new Date().toISOString();

    out.push({
      id: `brevo_${messageId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36)}`,
      threadId: inReplyTo || messageId,
      subject,
      from: fromStr,
      to: toStr,
      date: sentAt,
      snippet: cleanBody.replace(/\s+/g, ' ').slice(0, 180),
      bodyText: cleanBody,
      unread: true,
      rfcMessageId: messageId,
    });
  }

  return out;
}

/**
 * Generates realistic end-to-end D2C & B2B replies for 1-click live simulation testing.
 */
export function buildSimulatedInboundReplies(offer?: Partial<SalesOfferProfile>): GmailMessageSummary[] {
  const brand = offer?.productName?.trim() && !/^your product/i.test(offer.productName.trim())
    ? offer.productName.trim()
    : 'BharatBazaro';
  const now = Date.now();
  return [
    {
      id: `sim_d2c_hot_${now}`,
      threadId: `sim_thread_1_${now}`,
      subject: `Re: Featuring AuraSkin Botanicals on ${brand}`,
      from: 'Meera Nair <partnerships@auraskin.in>',
      to: 'partnerships@yourdomain.com',
      date: new Date(now - 1000 * 60 * 18).toISOString(),
      snippet: 'Hi! We would love to partner. Here are our top 2 hero SKUs, 12% affiliate commission, and exclusive coupon code SAVE20...',
      bodyText: [
        'Hi team,',
        '',
        `Thanks for reaching out — we would love to partner with ${brand} and feature our bestsellers!`,
        '',
        'Here are our top 2 hero product links:',
        '1. https://auraskin.in/products/vitamin-c-glow-serum',
        '2. https://www.amazon.in/dp/B0AURASKIN99',
        '',
        'You can share exclusive coupon code: BHARAT20 for 20% off, and we offer 12% commission on every tracked order.',
        'Please go ahead and list us, and send the live link once ready!',
        '',
        'Best,',
        'Meera Nair, Growth Lead @ AuraSkin Botanicals',
      ].join('\n'),
      unread: true,
      rfcMessageId: `<sim-d2c-1-${now}@auraskin.in>`,
    },
    {
      id: `sim_meeting_${now}`,
      threadId: `sim_thread_2_${now}`,
      subject: `Re: Quick partnership idea for VoltEdge Audio`,
      from: 'Rohan Kulkarni <rohan@voltedge.co>',
      to: 'partnerships@yourdomain.com',
      date: new Date(now - 1000 * 60 * 42).toISOString(),
      snippet: 'Looks interesting for our Q2 launch. Can we jump on a quick call tomorrow at 4pm IST? Please send your calendar link.',
      bodyText: [
        'Hi,',
        '',
        'This looks very relevant for our Q2 earbuds launch. What is your monthly buyer traffic and can we jump on a quick call tomorrow at 4pm IST? Please send your calendar link.',
        '',
        'Thanks,',
        'Rohan',
      ].join('\n'),
      unread: true,
      rfcMessageId: `<sim-meet-2-${now}@voltedge.co>`,
    },
    {
      id: `sim_referral_${now}`,
      threadId: `sim_thread_3_${now}`,
      subject: `Re: Partnering with PureBrew Coffee`,
      from: 'Vikram Rao <vikram@purebrew.in>',
      to: 'partnerships@yourdomain.com',
      date: new Date(now - 1000 * 60 * 75).toISOString(),
      snippet: 'I handle retail operations — please reach out to ananya.sharma@purebrew.in who handles partnerships and D2C growth.',
      bodyText: [
        'Hi,',
        '',
        'I handle offline retail — please reach out to ananya.sharma@purebrew.in who handles partnerships and affiliate channels for PureBrew.',
        '',
        'Cheers,',
        'Vikram',
      ].join('\n'),
      unread: true,
      rfcMessageId: `<sim-ref-3-${now}@purebrew.in>`,
    },
    {
      id: `sim_optout_${now}`,
      threadId: `sim_thread_4_${now}`,
      subject: `Re: Partnership inquiry for LegacyMart`,
      from: 'ops@legacymart.example',
      to: 'partnerships@yourdomain.com',
      date: new Date(now - 1000 * 60 * 110).toISOString(),
      snippet: 'No thanks, we are not interested at the moment. Please remove me from your list.',
      bodyText: 'No thanks, not interested right now. Please unsubscribe and remove me from your outreach list.',
      unread: true,
      rfcMessageId: `<sim-opt-4-${now}@legacymart.example>`,
    },
  ];
}
