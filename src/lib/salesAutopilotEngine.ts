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
  const base = BHARATBAZARO_PARTNERSHIP_PRESET;
  const rawCategories = Array.isArray(raw?.categories)
    ? raw.categories
        .map((c) => String(c ?? '').trim().slice(0, 180))
        .filter(Boolean)
        .slice(0, 20)
    : [];

  const rawUrl = (raw?.platformUrl ?? base.platformUrl).trim();
  const checkedUrl = validatePublicWebsiteUrl(rawUrl);

  return {
    enabled: raw?.enabled !== false,
    platformName: (raw?.platformName ?? base.platformName).trim().slice(0, 100) || base.platformName,
    platformUrl: checkedUrl.ok ? checkedUrl.url : base.platformUrl,
    senderName: (raw?.senderName ?? base.senderName).trim().slice(0, 80) || base.senderName,
    senderRole: (raw?.senderRole ?? base.senderRole).trim().slice(0, 100) || base.senderRole,
    geography: (raw?.geography ?? base.geography).trim().slice(0, 80) || 'India',
    valueProposition:
      (raw?.valueProposition ?? base.valueProposition).trim().slice(0, 500) || base.valueProposition,
    partnershipOffer:
      (raw?.partnershipOffer ?? base.partnershipOffer).trim().slice(0, 500) || base.partnershipOffer,
    bookingLink: (raw?.bookingLink ?? checkedUrl.ok ? (raw?.bookingLink ?? base.bookingLink) : base.bookingLink)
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
    return BHARATBAZARO_SELLER_CATEGORIES[0];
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
  const brand = params.sellerName.trim() || 'your brand';
  const focus = params.productFocus.trim() || 'your products';
  const platform = params.config.platformName.trim() || 'BharatBazaro';
  const url = params.config.platformUrl.trim() || 'https://www.bharatbazaro.com';
  const sender = params.config.senderName.trim() || 'Prasad';
  const role = params.config.senderRole.trim() || `Founder, ${platform}`;

  const subject = `Feature ${brand} deals & Amazon links on ${platform} (zero upfront cost)`;
  const body = [
    `Hi ${brand} Team,`,
    '',
    `I came across ${brand} while reviewing fast-growing ${focus} brands selling in ${params.config.geography}, and your products are a great fit for our audience.`,
    '',
    `We run ${platform} (${url}), where Indian shoppers actively browse verified deals and top product picks. We would love to feature ${brand} on ${url} at zero upfront cost—sending buyers straight to your Amazon.in or official store listings to drive extra sales for you.`,
    '',
    `To get started, could you share:`,
    `1. Your top 3–5 Amazon.in or official store product links you want promoted`,
    `2. Any live offers or an exclusive coupon code for ${platform} shoppers`,
    `3. Whether you have an affiliate/commission program or partnerships contact we can coordinate with`,
    '',
    `Warm regards,`,
    sender,
    role,
    url,
    '',
    `P.S. If brand partnerships aren't a priority right now, just reply "no thanks" and I won't follow up.`,
  ].join('\n');

  return { subject, body };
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
