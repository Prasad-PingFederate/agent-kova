import { sanitizeEmailAddress, validatePublicWebsiteUrl } from './salesEngine.ts';
import type { SalesOfferProfile } from './types.ts';

export interface SalesAutopilotConfig {
  enabled: boolean;
  platformName: string;
  platformUrl: string;
  senderName: string;
  senderRole: string;
  geography: string;
  valueProposition: string;
  partnershipOffer: string;
  bookingLink: string;
  dailyLimit: number;
  categories: string[];
  autoSendOnSchedule: boolean;
  lastRunDateIso?: string;
  dayCursor: number;
}

export type AutopilotSellerStatus =
  | 'sent'
  | 'draft_ready'
  | 'skipped_no_email'
  | 'skipped_duplicate'
  | 'failed';

export interface AutopilotSellerResult {
  id: string;
  companyName: string;
  websiteUrl: string;
  domain: string;
  category: string;
  marketplaceSignal: string;
  contactEmail: string;
  emailSource: 'website_crawl' | 'google_search' | 'none';
  contactPageUrl?: string;
  subject: string;
  body: string;
  status: AutopilotSellerStatus;
  messageId?: string;
  provider?: string;
  error?: string;
}

export interface AutopilotRunRecord {
  id: string;
  ranAt: string;
  dryRun: boolean;
  categoryQuery: string;
  discoveredCount: number;
  emailsFoundCount: number;
  sentCount: number;
  draftCount: number;
  skippedCount: number;
  failedCount: number;
  durationMs: number;
  results: AutopilotSellerResult[];
}

export const UNIVERSAL_TARGET_CATEGORIES: string[] = [
  'Fast-growing B2B SaaS and software companies hiring sales or operations teams',
  'Growing e-commerce and D2C consumer brands actively investing in customer acquisition',
  'Independent digital marketing, SEO, and performance agencies serving SMB clients',
  'Mid-market service providers, clinics, and regional businesses modernizing operations',
  'Creator-led consumer brands and subscription businesses looking for growth partners',
];

export const UNIVERSAL_AUTOPILOT_DEFAULTS: SalesAutopilotConfig = {
  enabled: true,
  platformName: 'Your Company',
  platformUrl: '',
  senderName: 'Sales Team',
  senderRole: 'Growth & Partnerships',
  geography: 'Global',
  valueProposition:
    'We help growing businesses acquire qualified customers and streamline operations with measurable ROI.',
  partnershipOffer:
    'We would love to share a tailored idea on how our solution can help your team grow faster with zero upfront commitment.',
  bookingLink: '',
  dailyLimit: 5,
  categories: [...UNIVERSAL_TARGET_CATEGORIES],
  autoSendOnSchedule: false,
  dayCursor: 0,
};

export const BHARATBAZARO_SELLER_CATEGORIES: string[] = [
  'Mid-level Indian D2C audio, earbuds & gadget brands selling on Amazon India',
  'Mid-level Indian home & kitchen appliance brands selling on Amazon.in and Flipkart',
  'Growing Indian smartwatch, mobile accessories & desk gadget brands on Amazon India',
  'Mid-size Indian skincare, grooming & personal care D2C brands selling on Amazon India',
  'Emerging Indian bags, travel gear, footwear & watch D2C brands on Amazon.in',
  'Mid-level Indian fitness, nutrition & wellness D2C brands selling on Amazon India',
  'Growing Indian home decor, lighting & smart home D2C brands on Amazon India',
];

export const BHARATBAZARO_PARTNERSHIP_PRESET: SalesAutopilotConfig = {
  enabled: true,
  platformName: 'BharatBazaro',
  platformUrl: 'https://www.bharatbazaro.com',
  senderName: 'Prasad',
  senderRole: 'Partnerships Team, BharatBazaro.com',
  geography: 'India',
  valueProposition:
    'BharatBazaro.com is an Indian deals and product discovery platform connecting high-intent shoppers directly to verified Amazon.in, Flipkart, and D2C brand offers.',
  partnershipOffer:
    'We feature your top products and direct Amazon.in / official store links on BharatBazaro.com at zero upfront cost—driving real buyer clicks and incremental orders. In return, we look for your best-selling product links, any active deals or exclusive coupon codes, and an affiliate/commission collaboration so both sides grow together.',
  bookingLink: 'https://www.bharatbazaro.com',
  dailyLimit: 5,
  categories: [...BHARATBAZARO_SELLER_CATEGORIES],
  autoSendOnSchedule: false,
  dayCursor: 0,
};

export const BHARATBAZARO_OFFER_PROFILE: SalesOfferProfile = {
  productName: 'BharatBazaro',
  productUrl: 'https://www.bharatbazaro.com',
  valueProposition:
    'BharatBazaro.com connects high-intent Indian online shoppers with verified deals and direct product links from Amazon India and D2C sellers—driving incremental orders with zero upfront listing fees.',
  targetIcp: 'Indian D2C brands, Amazon.in sellers, and online product makers looking for extra sales volume',
  geography: 'India',
  pricePoint: 'Zero upfront cost — win-win affiliate / direct product link partnership',
  senderName: 'Prasad',
  senderRole: 'Founder',
  bookingLink: 'https://www.bharatbazaro.com',
};

const BLOCKED_AUTOPILOT_PREFIXES = [
  'noreply',
  'no-reply',
  'donotreply',
  'do-not-reply',
  'mailer-daemon',
  'postmaster',
  'abuse',
  'privacy',
  'legal',
  'dmca',
  'unsubscribe',
  'security',
  'grievance',
];

export function clampDailyAutopilotLimit(raw: unknown, fallback = 5): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(25, Math.round(num)));
}

export function normalizeAutopilotConfig(
  raw: Partial<SalesAutopilotConfig> | null | undefined,
): SalesAutopilotConfig {
  const base = UNIVERSAL_AUTOPILOT_DEFAULTS;
  const rawCategories = Array.isArray(raw?.categories)
    ? raw.categories
        .map((c) => String(c ?? '').trim().slice(0, 180))
        .filter(Boolean)
        .slice(0, 20)
    : [];

  const rawUrl = (raw?.platformUrl ?? base.platformUrl).trim();
  const checkedUrl = rawUrl ? validatePublicWebsiteUrl(rawUrl) : { ok: false as const, url: '' };
  const rawBooking = (raw?.bookingLink ?? '').trim();
  const checkedBooking = rawBooking
    ? validatePublicWebsiteUrl(rawBooking)
    : { ok: false as const, url: '' };

  return {
    enabled: raw?.enabled !== false,
    platformName: (raw?.platformName ?? base.platformName).trim().slice(0, 100) || base.platformName,
    platformUrl: checkedUrl.ok ? checkedUrl.url : '',
    senderName: (raw?.senderName ?? base.senderName).trim().slice(0, 80) || base.senderName,
    senderRole: (raw?.senderRole ?? base.senderRole).trim().slice(0, 100) || base.senderRole,
    geography: (raw?.geography ?? base.geography).trim().slice(0, 80) || base.geography,
    valueProposition:
      (raw?.valueProposition ?? base.valueProposition).trim().slice(0, 500) || base.valueProposition,
    partnershipOffer:
      (raw?.partnershipOffer ?? base.partnershipOffer).trim().slice(0, 500) || base.partnershipOffer,
    bookingLink: (checkedBooking.ok ? checkedBooking.url : checkedUrl.ok ? checkedUrl.url : '')
      .trim()
      .slice(0, 240),
    dailyLimit: clampDailyAutopilotLimit(raw?.dailyLimit, base.dailyLimit),
    categories: rawCategories.length > 0 ? rawCategories : [...base.categories],
    autoSendOnSchedule: raw?.autoSendOnSchedule === true,
    lastRunDateIso: typeof raw?.lastRunDateIso === 'string' ? raw.lastRunDateIso.slice(0, 32) : undefined,
    dayCursor:
      typeof raw?.dayCursor === 'number' && Number.isFinite(raw.dayCursor) && raw.dayCursor >= 0
        ? Math.floor(raw.dayCursor)
        : 0,
  };
}

export function pickDailyCategoryQuery(categories: string[], dayIndex: number): string {
  const clean = categories.map((c) => c.trim()).filter(Boolean);
  if (clean.length === 0) {
    return UNIVERSAL_TARGET_CATEGORIES[0];
  }
  const safeIdx = Math.abs(Math.floor(Number.isFinite(dayIndex) ? dayIndex : 0)) % clean.length;
  return clean[safeIdx];
}

export function isDeliverableSellerEmail(rawEmail: string): boolean {
  const clean = sanitizeEmailAddress(rawEmail);
  if (!clean) return false;
  const [local = ''] = clean.split('@');
  if (BLOCKED_AUTOPILOT_PREFIXES.some((prefix) => local === prefix || local.startsWith(`${prefix}.`) || local.startsWith(`${prefix}-`))) {
    return false;
  }
  return true;
}

export interface SellerCandidateInput {
  companyName: string;
  websiteUrl: string;
  domain: string;
  contactEmail?: string;
  category?: string;
  marketplaceSignal?: string;
}

export function filterUnsentSellerCandidates<T extends SellerCandidateInput>(
  candidates: T[],
  alreadyContactedEmails: Iterable<string>,
  alreadyContactedDomains: Iterable<string>,
  maxCount: number,
): { eligible: T[]; skippedDuplicates: T[] } {
  const sentEmails = new Set<string>();
  for (const e of alreadyContactedEmails) {
    const clean = sanitizeEmailAddress(e);
    if (clean) sentEmails.add(clean);
  }
  const sentDomains = new Set<string>();
  for (const d of alreadyContactedDomains) {
    const clean = d.trim().toLowerCase().replace(/^www\./, '');
    if (clean) sentDomains.add(clean);
  }

  const seenEmailsInBatch = new Set<string>();
  const seenDomainsInBatch = new Set<string>();
  const eligible: T[] = [];
  const skippedDuplicates: T[] = [];
  const cap = clampDailyAutopilotLimit(maxCount, 5);

  for (const item of candidates) {
    const cleanDomain = item.domain.trim().toLowerCase().replace(/^www\./, '');
    const cleanEmail = item.contactEmail ? sanitizeEmailAddress(item.contactEmail) : '';

    if (
      (cleanDomain && (sentDomains.has(cleanDomain) || seenDomainsInBatch.has(cleanDomain))) ||
      (cleanEmail && (sentEmails.has(cleanEmail) || seenEmailsInBatch.has(cleanEmail)))
    ) {
      skippedDuplicates.push(item);
      continue;
    }

    if (cleanEmail && !isDeliverableSellerEmail(cleanEmail)) {
      continue;
    }

    if (eligible.length < cap) {
      if (cleanDomain) seenDomainsInBatch.add(cleanDomain);
      if (cleanEmail) seenEmailsInBatch.add(cleanEmail);
      eligible.push({
        ...item,
        domain: cleanDomain,
        contactEmail: cleanEmail || item.contactEmail,
      });
    }
  }

  return { eligible, skippedDuplicates };
}

export function buildFallbackSellerPartnershipEmail(params: {
  sellerName: string;
  productFocus: string;
  config: SalesAutopilotConfig;
}): { subject: string; body: string } {
  const brand = params.sellerName.trim() || 'your team';
  const focus = params.productFocus.trim() || 'your offerings';
  const platform = params.config.platformName.trim() || 'Our Team';
  const url = params.config.platformUrl.trim();
  const sender = params.config.senderName.trim() || 'Sales Team';
  const role = params.config.senderRole.trim() || `Growth & Partnerships, ${platform}`;
  const geo = params.config.geography.trim() || 'your market';
  const valueProp =
    params.config.valueProposition.trim() ||
    UNIVERSAL_AUTOPILOT_DEFAULTS.valueProposition;
  const offer =
    params.config.partnershipOffer.trim() ||
    UNIVERSAL_AUTOPILOT_DEFAULTS.partnershipOffer;
  const booking = params.config.bookingLink.trim();

  const isDealsShowcase = /amazon|flipkart|deals|coupon|affiliate|feature your top/i.test(
    `${valueProp} ${offer}`,
  );

  const subject = isDealsShowcase
    ? `Feature ${brand} on ${platform} (zero upfront cost)`
    : `Quick idea for ${brand} × ${platform}`;

  const bodyLines = isDealsShowcase
    ? [
        `Hi ${brand} Team,`,
        '',
        `I came across ${brand} while researching fast-growing ${focus} companies in ${geo}, and your catalog looks like a great fit for our audience.`,
        '',
        `${valueProp}${url ? ` (${url})` : ''}`,
        '',
        offer,
        '',
        `Would you be open to sharing your top 2–3 priority products or connecting me with the right partnerships contact?`,
        '',
        `Best regards,`,
        sender,
        role,
        ...(url ? [url] : []),
        '',
        `P.S. If this isn't a priority right now, just reply "no thanks" and I won't follow up.`,
      ]
    : [
        `Hi ${brand} Team,`,
        '',
        `I came across ${brand} while researching leading ${focus} teams in ${geo} and wanted to reach out directly.`,
        '',
        `${valueProp}${url ? ` (${url})` : ''}`,
        '',
        offer,
        '',
        booking
          ? `Would you be open to a quick 15-minute intro this week? You can pick a time here: ${booking} — or simply reply to this email.`
          : `Would you be open to a quick 10-minute intro or seeing a tailored example for ${brand}?`,
        '',
        `Best regards,`,
        sender,
        role,
        ...(url ? [url] : []),
        '',
        `P.S. If this isn't relevant right now, just reply "no thanks" and I won't follow up.`,
      ];

  return { subject, body: bodyLines.join('\n') };
}

export function computeAutopilotAggregateStats(history: AutopilotRunRecord[]): {
  totalRuns: number;
  totalSellersFound: number;
  totalEmailsVerified: number;
  totalEmailsSent: number;
} {
  let totalSellersFound = 0;
  let totalEmailsVerified = 0;
  let totalEmailsSent = 0;
  for (const run of history) {
    totalSellersFound += run.discoveredCount;
    totalEmailsVerified += run.emailsFoundCount;
    totalEmailsSent += run.sentCount;
  }
  return {
    totalRuns: history.length,
    totalSellersFound,
    totalEmailsVerified,
    totalEmailsSent,
  };
}

export function shouldTriggerDailyBrowserAutopilot(
  config: SalesAutopilotConfig,
  nowIsoDate = new Date().toISOString().slice(0, 10),
): boolean {
  if (!config.enabled || !config.autoSendOnSchedule) return false;
  if (!config.lastRunDateIso) return true;
  return config.lastRunDateIso.slice(0, 10) < nowIsoDate;
}
