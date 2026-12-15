/**
 * Multi-User Daily Growth & Niche Automation Engine for AgentKova (agentkova.com)
 * Pure, deterministic TypeScript logic shared between client UI, Firestore sync, and server cron.
 *
 * Supports EVERY signed-in agentkova.com user with:
 *  - Their own website URL, brand name, custom niche, currency (INR / USD), price cap, and optional affiliate tag
 *  - Per-user mail delivery mode (Platform Digest via Brevo/Resend/SES, user's Gmail OAuth, Custom SMTP, or Webhook-only)
 *  - Daily schedule due-check (`isDailyRunDue`), Validation Synchronicity sanitizers, HTML digest email builder,
 *    and Activepieces/Slack/Telegram/Make webhook payload builder.
 */

import type {
  ImpulseCategory,
  ImpulseDealItem,
  SiteConversionAuditReport,
} from './bharatBazaroEngine.ts';

export type GrowthCategory = ImpulseCategory | 'custom_niche';
export type GrowthCurrency = 'INR' | 'USD';
export type GrowthMailDeliveryMode =
  | 'platform_digest'
  | 'gmail_oauth'
  | 'custom_smtp'
  | 'webhook_only';
export type GrowthRunTrigger = 'manual' | 'auto_catchup' | 'server_cron';
export type GrowthRunStatus = 'completed' | 'partial' | 'failed';
export type DeliveryDispatchStatus = 'sent' | 'skipped' | 'failed';

export interface GrowthAutomationProfile {
  id: string; // 'default'
  brandName: string;
  siteUrl: string;
  niche: string;
  category: GrowthCategory;
  currency: GrowthCurrency;
  maxPrice: number;
  affiliateTag: string;
  whatsappGroupUrl: string;
  telegramChannelUrl: string;
  instagramHandle: string;
  webhookUrl: string;
  mailDeliveryMode: GrowthMailDeliveryMode;
  dailyDigestEmail: string;
  sendDailyEmailDigest: boolean;
  dailyAutomationEnabled: boolean;
  scheduleHourUtc: number; // 0..23 (default 3 = 03:00 UTC / 08:30 AM IST)
  lastRunDateKey: string; // '' or 'YYYY-MM-DD'
  totalRuns: number;
  updatedAt?: string;
}

export interface GrowthDailyRunRecord {
  id: string;
  dateKey: string; // YYYY-MM-DD
  trigger: GrowthRunTrigger;
  status: GrowthRunStatus;
  siteUrl: string;
  niche: string;
  criticalIssuesCount: number;
  dealsDiscoveredCount: number;
  emailDigestStatus: DeliveryDispatchStatus;
  webhookStatus: DeliveryDispatchStatus;
  summary: string;
  createdAt: string;
}

export interface MailProviderRecommendation {
  id: string;
  name: string;
  bestFor: string;
  freeTier: string;
  paidScale: string;
  setupMode: GrowthMailDeliveryMode;
  envHint: string;
}

export const GROWTH_BLUEPRINT_LIMITS = {
  BRAND_NAME_MAX: 80,
  SITE_URL_MAX: 300,
  NICHE_MAX: 120,
  AFFILIATE_TAG_MAX: 64,
  SOCIAL_URL_MAX: 300,
  HANDLE_MAX: 80,
  WEBHOOK_URL_MAX: 300,
  EMAIL_MAX: 160,
  DATE_KEY_MAX: 10,
  RUN_SUMMARY_MAX: 1000,
} as const;

export const GROWTH_PROFILE_STORAGE_KEY = 'kova_growth_autopilot_profile_v1';
export const GROWTH_RUNS_STORAGE_KEY = 'kova_growth_autopilot_runs_v1';

export const ALLOWED_GROWTH_CATEGORIES: readonly GrowthCategory[] = [
  'chargers_cables',
  'earbuds_audio',
  'kitchen_home',
  'grooming_fitness',
  'daily_essentials',
  'custom_niche',
] as const;

export const ALLOWED_MAIL_MODES: readonly GrowthMailDeliveryMode[] = [
  'platform_digest',
  'gmail_oauth',
  'custom_smtp',
  'webhook_only',
] as const;

export const MAIL_PROVIDER_GUIDE: readonly MailProviderRecommendation[] = [
  {
    id: 'brevo',
    name: 'Brevo (Recommended Starter for All Users)',
    bestFor: 'Sending daily automated growth briefs & outreach across all agentkova.com users',
    freeTier: '300 emails/day free (no credit card required)',
    paidScale: '~$9/mo for 5,000+ emails/month',
    setupMode: 'platform_digest',
    envHint: 'BREVO_API_KEY + SMTP_FROM=digest@agentkova.com',
  },
  {
    id: 'resend',
    name: 'Resend (Fastest Developer Setup)',
    bestFor: 'Clean HTML daily digests with verified agentkova.com domain (DKIM/SPF)',
    freeTier: '100 emails/day free (3,000/month)',
    paidScale: '$20/mo for 50,000 emails/month',
    setupMode: 'platform_digest',
    envHint: 'RESEND_API_KEY + SMTP_FROM=digest@agentkova.com',
  },
  {
    id: 'amazon_ses',
    name: 'Amazon SES (Best at 1,000+ Users)',
    bestFor: 'High-volume multi-tenant daily digests via standard SMTP',
    freeTier: 'Pay-as-you-go',
    paidScale: '$0.10 per 1,000 emails (~₹8.50 per 1,000)',
    setupMode: 'custom_smtp',
    envHint: 'SMTP_HOST=email-smtp.*.amazonaws.com + SMTP_USER + SMTP_PASS',
  },
  {
    id: 'gmail_oauth',
    name: 'User’s Own Gmail (Zero Cost per User)',
    bestFor: 'Each user sends outreach directly from their own Google account with zero server keys',
    freeTier: 'Built into Google Sign-In (up to 500/day per Gmail)',
    paidScale: 'Free with user’s Google Workspace / Gmail',
    setupMode: 'gmail_oauth',
    envHint: 'Connected per-user via Sign in with Google',
  },
] as const;

export function getUtcDateKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function formatScheduleLabel(scheduleHourUtc: number): string {
  const clamped = Math.max(0, Math.min(23, Math.round(scheduleHourUtc)));
  const utcStr = `${String(clamped).padStart(2, '0')}:00 UTC`;
  // Convert to IST (+05:30) for quick display
  const istTotalMins = (clamped * 60 + 330) % (24 * 60);
  const istH = Math.floor(istTotalMins / 60);
  const istM = istTotalMins % 60;
  const period = istH >= 12 ? 'PM' : 'AM';
  const hour12 = istH % 12 === 0 ? 12 : istH % 12;
  const istStr = `${hour12}:${String(istM).padStart(2, '0')} ${period} IST`;
  return `Daily ${utcStr} (${istStr})`;
}

export function formatCurrencyPrice(amount: number, currency: GrowthCurrency): string {
  const safe = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  if (currency === 'USD') {
    return `$${safe.toLocaleString('en-US')}`;
  }
  return `₹${safe.toLocaleString('en-IN')}`;
}

export function createBharatBazaroPresetProfile(userEmail = ''): GrowthAutomationProfile {
  return {
    id: 'default',
    brandName: 'BharatBazaro',
    siteUrl: 'https://bharatbazaro.com',
    niche: 'Amazon India sub-₹999 fast chargers, cables, earbuds & daily impulse deals',
    category: 'chargers_cables',
    currency: 'INR',
    maxPrice: 999,
    affiliateTag: 'dammaiprasad-21',
    whatsappGroupUrl: 'https://chat.whatsapp.com/GspHsCGTRm29orUszbuvh3',
    telegramChannelUrl: 'https://t.me/Flash_Deals_Flipkart_Amazon',
    instagramHandle: '@bharatbazaro',
    webhookUrl: '',
    mailDeliveryMode: 'platform_digest',
    dailyDigestEmail: userEmail.trim().toLowerCase().slice(0, GROWTH_BLUEPRINT_LIMITS.EMAIL_MAX),
    sendDailyEmailDigest: Boolean(userEmail.trim()),
    dailyAutomationEnabled: true,
    scheduleHourUtc: 3, // 03:00 UTC = 8:30 AM IST
    lastRunDateKey: '',
    totalRuns: 0,
  };
}

export function createDefaultUserGrowthProfile(userEmail = ''): GrowthAutomationProfile {
  const cleanEmail = userEmail.trim().toLowerCase();
  if (cleanEmail === 'prasadpc2512@gmail.com') {
    return createBharatBazaroPresetProfile(cleanEmail);
  }
  return {
    id: 'default',
    brandName: 'My Store / Brand',
    siteUrl: 'https://example.com',
    niche: 'Everyday high-converting gadgets, home essentials & digital offers',
    category: 'custom_niche',
    currency: 'USD',
    maxPrice: 49,
    affiliateTag: '',
    whatsappGroupUrl: '',
    telegramChannelUrl: '',
    instagramHandle: '',
    webhookUrl: '',
    mailDeliveryMode: 'platform_digest',
    dailyDigestEmail: cleanEmail.slice(0, GROWTH_BLUEPRINT_LIMITS.EMAIL_MAX),
    sendDailyEmailDigest: Boolean(cleanEmail),
    dailyAutomationEnabled: false,
    scheduleHourUtc: 3,
    lastRunDateKey: '',
    totalRuns: 0,
  };
}

export function sanitizeGrowthProfile(
  raw: Partial<GrowthAutomationProfile>,
  fallbackEmail = '',
): GrowthAutomationProfile {
  const base = createDefaultUserGrowthProfile(fallbackEmail);
  const category: GrowthCategory =
    raw.category && ALLOWED_GROWTH_CATEGORIES.includes(raw.category)
      ? raw.category
      : base.category;
  const currency: GrowthCurrency = raw.currency === 'USD' || raw.currency === 'INR' ? raw.currency : base.currency;
  const mailDeliveryMode: GrowthMailDeliveryMode =
    raw.mailDeliveryMode && ALLOWED_MAIL_MODES.includes(raw.mailDeliveryMode)
      ? raw.mailDeliveryMode
      : base.mailDeliveryMode;

  const brandName = (raw.brandName ?? base.brandName)
    .toString()
    .trim()
    .slice(0, GROWTH_BLUEPRINT_LIMITS.BRAND_NAME_MAX) || base.brandName;
  const siteUrl = (raw.siteUrl ?? base.siteUrl)
    .toString()
    .trim()
    .slice(0, GROWTH_BLUEPRINT_LIMITS.SITE_URL_MAX) || base.siteUrl;
  const niche = (raw.niche ?? base.niche)
    .toString()
    .trim()
    .slice(0, GROWTH_BLUEPRINT_LIMITS.NICHE_MAX) || base.niche;
  const affiliateTag = (raw.affiliateTag ?? base.affiliateTag)
    .toString()
    .trim()
    .replace(/[^a-zA-Z0-9_.\-]/g, '')
    .slice(0, GROWTH_BLUEPRINT_LIMITS.AFFILIATE_TAG_MAX);

  const rawMax = Number(raw.maxPrice);
  const maxPrice = Number.isFinite(rawMax)
    ? Math.max(1, Math.min(100_000, Math.round(rawMax)))
    : base.maxPrice;

  const rawHour = Number(raw.scheduleHourUtc);
  const scheduleHourUtc = Number.isFinite(rawHour)
    ? Math.max(0, Math.min(23, Math.round(rawHour)))
    : base.scheduleHourUtc;

  const rawLastDate = typeof raw.lastRunDateKey === 'string' ? raw.lastRunDateKey.trim() : '';
  const lastRunDateKey = /^\d{4}-\d{2}-\d{2}$/.test(rawLastDate) ? rawLastDate : '';

  const rawTotalRuns = Number(raw.totalRuns);
  const totalRuns = Number.isFinite(rawTotalRuns)
    ? Math.max(0, Math.min(100_000, Math.round(rawTotalRuns)))
    : 0;

  return {
    id: 'default',
    brandName,
    siteUrl,
    niche,
    category,
    currency,
    maxPrice,
    affiliateTag,
    whatsappGroupUrl: (raw.whatsappGroupUrl ?? '')
      .toString()
      .trim()
      .slice(0, GROWTH_BLUEPRINT_LIMITS.SOCIAL_URL_MAX),
    telegramChannelUrl: (raw.telegramChannelUrl ?? '')
      .toString()
      .trim()
      .slice(0, GROWTH_BLUEPRINT_LIMITS.SOCIAL_URL_MAX),
    instagramHandle: (raw.instagramHandle ?? '')
      .toString()
      .trim()
      .slice(0, GROWTH_BLUEPRINT_LIMITS.HANDLE_MAX),
    webhookUrl: (raw.webhookUrl ?? '')
      .toString()
      .trim()
      .slice(0, GROWTH_BLUEPRINT_LIMITS.WEBHOOK_URL_MAX),
    mailDeliveryMode,
    dailyDigestEmail: (raw.dailyDigestEmail ?? base.dailyDigestEmail)
      .toString()
      .trim()
      .toLowerCase()
      .slice(0, GROWTH_BLUEPRINT_LIMITS.EMAIL_MAX),
    sendDailyEmailDigest:
      typeof raw.sendDailyEmailDigest === 'boolean'
        ? raw.sendDailyEmailDigest
        : base.sendDailyEmailDigest,
    dailyAutomationEnabled:
      typeof raw.dailyAutomationEnabled === 'boolean'
        ? raw.dailyAutomationEnabled
        : base.dailyAutomationEnabled,
    scheduleHourUtc,
    lastRunDateKey,
    totalRuns,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
  };
}

/**
 * Determines whether a user's daily automation is due to run right now.
 * Returns true if enabled, has not yet run today (UTC date key), and either:
 *  - `ignoreScheduleHour` is true (e.g. client catch-up or forced cron), OR
 *  - current UTC hour >= user's preferred `scheduleHourUtc`.
 */
export function isDailyRunDue(
  profile: GrowthAutomationProfile,
  now: Date = new Date(),
  options?: { ignoreScheduleHour?: boolean },
): boolean {
  if (!profile.dailyAutomationEnabled) return false;
  if (!profile.siteUrl || !/^https?:\/\//i.test(profile.siteUrl.trim())) return false;
  const todayKey = getUtcDateKey(now);
  if (profile.lastRunDateKey === todayKey) return false;
  if (options?.ignoreScheduleHour) return true;
  return now.getUTCHours() >= profile.scheduleHourUtc;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildDailyGrowthDigestEmail(params: {
  profile: GrowthAutomationProfile;
  dateKey: string;
  audit: SiteConversionAuditReport | null;
  deals: ImpulseDealItem[];
  reelScript: string;
}): { subject: string; text: string; html: string } {
  const { profile, dateKey, audit, deals, reelScript } = params;
  const criticalChecks = audit ? audit.checks.filter((c) => c.severity === 'critical') : [];
  const priceCapLabel = formatCurrencyPrice(profile.maxPrice, profile.currency);

  const subject = `[${profile.brandName}] Daily Growth Brief (${dateKey}) — ${deals.length} fresh ${profile.niche.slice(0, 36)} offers`;

  const dealLinesText = deals
    .slice(0, 5)
    .map(
      (d, idx) =>
        `${idx + 1}. ${d.title} — ${formatCurrencyPrice(d.priceInr, profile.currency)}${d.discountPct > 0 ? ` (${d.discountPct}% off)` : ''}\n   Link: ${d.trackedUrl}\n   Hook: ${d.hookNote}`,
    )
    .join('\n\n');

  const auditText = audit
    ? `Site Audit (${audit.url} · HTTP ${audit.httpStatus}): ${criticalChecks.length} critical issue(s) · ${audit.trackedLinkCount}/${audit.amazonLinkCount} tracked links.`
    : `Site Audit skipped or site unreachable.`;

  const text = [
    `${profile.brandName} — Daily Automated Growth Brief (${dateKey})`,
    `Niche: ${profile.niche} (Cap: ${priceCapLabel})`,
    '',
    auditText,
    ...(criticalChecks.length > 0
      ? criticalChecks.map((c) => `  ! ${c.label}: ${c.observed} -> Fix: ${c.recommendation}`)
      : []),
    '',
    `TOP ${Math.min(5, deals.length)} DAILY OFFERS TO BLAST ON WHATSAPP / TELEGRAM:`,
    dealLinesText || 'No deals returned in this run.',
    '',
    'TODAY’S 15-SECOND REEL / SHORT SCRIPT:',
    reelScript,
    '',
    'Automated by AgentKova (https://agentkova.com)',
  ].join('\n');

  const dealRowsHtml = deals
    .slice(0, 5)
    .map(
      (d) => `
      <tr>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">
          <div style="font-weight:600;color:#0f172a;font-size:14px;">${escapeHtml(d.title)}</div>
          <div style="color:#475569;font-size:12px;margin-top:2px;">${escapeHtml(d.hookNote)}</div>
          <div style="margin-top:6px;">
            <span style="font-weight:700;color:#059669;font-size:14px;">${escapeHtml(formatCurrencyPrice(d.priceInr, profile.currency))}</span>
            ${d.discountPct > 0 ? `<span style="color:#64748b;font-size:12px;margin-left:6px;">(${d.discountPct}% off)</span>` : ''}
            <a href="${escapeHtml(d.trackedUrl)}" style="margin-left:12px;color:#1d4ed8;font-size:12px;font-weight:600;text-decoration:none;">Open Tracked Link &rarr;</a>
          </div>
        </td>
      </tr>`,
    )
    .join('');

  const auditBannerHtml = audit
    ? `<div style="padding:12px 14px;border-radius:8px;background:${criticalChecks.length > 0 ? '#fef2f2' : '#ecfdf5'};border:1px solid ${criticalChecks.length > 0 ? '#fecaca' : '#a7f3d0'};margin-bottom:16px;font-size:13px;color:#0f172a;">
        <strong>Live Audit (${escapeHtml(audit.url)}):</strong> HTTP ${audit.httpStatus} &middot; ${criticalChecks.length} critical issue(s) &middot; ${audit.trackedLinkCount}/${audit.amazonLinkCount} tracked links.
        ${criticalChecks.map((c) => `<div style="margin-top:6px;color:#991b1b;">&bull; ${escapeHtml(c.label)}: ${escapeHtml(c.observed)}</div>`).join('')}
      </div>`
    : '';

  const html = `<!doctype html>
<html>
  <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f8fafc;margin:0;padding:20px;">
    <div style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:24px;">
      <h2 style="margin:0 0 4px;font-size:18px;color:#0f172a;">${escapeHtml(profile.brandName)} — Daily Growth Brief</h2>
      <p style="margin:0 0 16px;font-size:13px;color:#64748b;">${escapeHtml(dateKey)} &middot; Niche: ${escapeHtml(profile.niche)} &middot; Max ${escapeHtml(priceCapLabel)}</p>
      ${auditBannerHtml}
      <h3 style="margin:0 0 8px;font-size:14px;color:#0f172a;">Fresh Deals &amp; Offers Ready to Share</h3>
      <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;margin-bottom:18px;">
        ${dealRowsHtml || '<tr><td style="padding:12px;font-size:13px;color:#64748b;">No new offers found for this run.</td></tr>'}
      </table>
      <h3 style="margin:0 0 8px;font-size:14px;color:#0f172a;">15-Second Reel / YouTube Short Script</h3>
      <pre style="background:#f1f5f9;border:1px solid #e2e8f0;border-radius:8px;padding:12px;font-size:12px;white-space:pre-wrap;color:#1e293b;margin:0 0 16px;">${escapeHtml(reelScript)}</pre>
      <p style="margin:0;font-size:12px;color:#94a3b8;">Automated daily by <a href="https://agentkova.com" style="color:#1d4ed8;text-decoration:none;">AgentKova</a>. Update your niche or pause anytime in Growth &amp; Sales &rarr; Daily Autopilot.</p>
    </div>
  </body>
</html>`;

  return { subject, text, html };
}

export function buildDailyWebhookPayload(params: {
  profile: GrowthAutomationProfile;
  dateKey: string;
  trigger: GrowthRunTrigger;
  audit: SiteConversionAuditReport | null;
  deals: ImpulseDealItem[];
  reelScript: string;
}): Record<string, unknown> {
  const { profile, dateKey, trigger, audit, deals, reelScript } = params;
  return {
    event: 'kova.growth.daily_run',
    dateKey,
    trigger,
    brandName: profile.brandName,
    siteUrl: profile.siteUrl,
    niche: profile.niche,
    currency: profile.currency,
    maxPrice: profile.maxPrice,
    audit: audit
      ? {
          url: audit.url,
          httpStatus: audit.httpStatus,
          criticalCount: audit.checks.filter((c) => c.severity === 'critical').length,
          trackedLinkCount: audit.trackedLinkCount,
          amazonLinkCount: audit.amazonLinkCount,
        }
      : null,
    deals: deals.slice(0, 5).map((d) => ({
      title: d.title,
      price: d.priceInr,
      mrp: d.mrpInr,
      discountPct: d.discountPct,
      trackedUrl: d.trackedUrl,
      hookNote: d.hookNote,
    })),
    reelScript,
    generatedAt: new Date().toISOString(),
  };
}

export function loadLocalGrowthProfile(userEmail = ''): GrowthAutomationProfile {
  if (typeof window === 'undefined') return createDefaultUserGrowthProfile(userEmail);
  try {
    const raw = window.localStorage.getItem(GROWTH_PROFILE_STORAGE_KEY);
    if (!raw) return createDefaultUserGrowthProfile(userEmail);
    const parsed = JSON.parse(raw) as Partial<GrowthAutomationProfile>;
    return sanitizeGrowthProfile(parsed, userEmail);
  } catch {
    return createDefaultUserGrowthProfile(userEmail);
  }
}

export function saveLocalGrowthProfile(profile: GrowthAutomationProfile): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(GROWTH_PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage errors
  }
}

export function loadLocalGrowthRuns(): GrowthDailyRunRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(GROWTH_RUNS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as GrowthDailyRunRecord[]).slice(0, 30) : [];
  } catch {
    return [];
  }
}

export function saveLocalGrowthRuns(runs: GrowthDailyRunRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(GROWTH_RUNS_STORAGE_KEY, JSON.stringify(runs.slice(0, 30)));
  } catch {
    // ignore storage errors
  }
}
