/**
 * BharatBazaro Growth & Affiliate Sales Engine
 * Pure, deterministic, zero-eval TypeScript primitives for:
 *  - Live affiliate site conversion auditing (meta description, empty-grid first paint, hero price, Amazon tag)
 *  - Clean Amazon.in ASIN extraction & Associates link builder (prevents &amp; encoding issues)
 *  - Ready-to-post WhatsApp, Telegram, and 15-second Reel/Short script generators
 *  - Drop-in SEO <head> + sub-₹999 Homepage Deal Cards HTML/JSON fix kit
 *  - Mid-size Indian D2C brand outreach pack (high reply rate, zero-upfront-fee buyer-guide pitch)
 */

import type { SalesLead, SalesOutreachTouch } from './types.ts';

export interface GrowthSiteConfig {
  siteUrl: string;
  siteName: string;
  amazonTag: string;
  whatsappGroupUrl: string;
  telegramChannelUrl: string;
  instagramHandle: string;
}

export type ImpulseCategory =
  | 'chargers_cables'
  | 'earbuds_audio'
  | 'kitchen_home'
  | 'grooming_fitness'
  | 'daily_essentials';

export interface ImpulseDealItem {
  id: string;
  title: string;
  asin: string;
  sourceUrl: string;
  trackedUrl: string;
  category: ImpulseCategory;
  priceInr: number;
  mrpInr: number;
  discountPct: number;
  hookNote: string;
  addedAt: string;
}

export type AuditSeverity = 'critical' | 'warning' | 'pass';

export interface SiteAuditCheck {
  id: string;
  label: string;
  severity: AuditSeverity;
  observed: string;
  recommendation: string;
}

export interface SiteConversionAuditReport {
  url: string;
  httpStatus: number;
  checkedAt: string;
  title: string;
  metaDescription: string;
  amazonLinkCount: number;
  trackedLinkCount: number;
  sub999PriceCount: number;
  detectedPricesInr: number[];
  hasEmptyGridMessage: boolean;
  hasWhatsAppLink: boolean;
  hasTelegramLink: boolean;
  checks: SiteAuditCheck[];
}

export interface DailySprintProgress {
  dateKey: string; // YYYY-MM-DD
  whatsappBlastsSent: number;
  telegramPostsSent: number;
  reelsScripted: number;
  d2cBrandsPitched: number;
  amazonTagTested: boolean;
  siteFixesCopied: boolean;
}

export interface IndianD2CBrandTarget {
  id: string;
  companyName: string;
  websiteUrl: string;
  industry: string;
  location: string;
  heroCategory: string;
  typicalPriceBand: string;
  contactHint: string;
  pitchHook: string;
}

export interface BharatBazaroGrowthStore {
  version: 1;
  config: GrowthSiteConfig;
  deals: ImpulseDealItem[];
  sprint: DailySprintProgress;
  lastAudit: SiteConversionAuditReport | null;
}

export const BHARATBAZARO_GROWTH_STORAGE_KEY = 'kova_bharatbazaro_growth_v1';

export const DEFAULT_GROWTH_CONFIG: GrowthSiteConfig = {
  siteUrl: 'https://bharatbazaro.com',
  siteName: 'BharatBazaro',
  amazonTag: 'dammaiprasad-21',
  whatsappGroupUrl: 'https://chat.whatsapp.com/GspHsCGTRm29orUszbuvh3',
  telegramChannelUrl: 'https://t.me/Flash_Deals_Flipkart_Amazon',
  instagramHandle: '@bharatbazaro',
};

export const INDIAN_D2C_IMPULSE_BRANDS: IndianD2CBrandTarget[] = [
  {
    id: 'd2c_portronics',
    companyName: 'Portronics',
    websiteUrl: 'https://www.portronics.com',
    industry: 'India D2C Consumer Electronics & Chargers',
    location: 'New Delhi, India',
    heroCategory: '20W/33W GaN Chargers, Braided Cables, Mini Speakers',
    typicalPriceBand: '₹249 – ₹999',
    contactHint: 'marketing@portronics.com / Partnerships page',
    pitchHook: 'High-volume sub-₹999 chargers & desk accessories that convert fast on Amazon India.',
  },
  {
    id: 'd2c_ambrane',
    companyName: 'Ambrane India',
    websiteUrl: 'https://ambraneindia.com',
    industry: 'Power Banks, Cables & Mobile Accessories',
    location: 'Kundli, Haryana, India',
    heroCategory: '10000mAh Power Banks, Fast Charging Cables, Adapters',
    typicalPriceBand: '₹199 – ₹999',
    contactHint: 'care@ambraneindia.com / Marketing & Affiliates',
    pitchHook: 'Best-selling Made-in-India power banks and adapters with strong daily impulse demand.',
  },
  {
    id: 'd2c_hammer',
    companyName: 'Hammer Audio',
    websiteUrl: 'https://hammeronline.in',
    industry: 'D2C Audio, Earbuds & Grooming',
    location: 'Panipat, Haryana, India',
    heroCategory: 'TWS Earbuds, Electric Toothbrushes, Neckbands',
    typicalPriceBand: '₹499 – ₹1,299',
    contactHint: 'info@hammeronline.in / Brand Collabs',
    pitchHook: 'Shark Tank India D2C brand actively partnering with Indian deal curators & creators.',
  },
  {
    id: 'd2c_crossbeats',
    companyName: 'Crossbeats',
    websiteUrl: 'https://crossbeats.com',
    industry: 'D2C Audio & Smart Wearables',
    location: 'Bengaluru, India',
    heroCategory: 'ANC Earbuds, Neckbands, Smartwatches',
    typicalPriceBand: '₹799 – ₹1,499',
    contactHint: 'support@crossbeats.com / Affiliate Program',
    pitchHook: 'Bengaluru D2C audio brand known for responsive creator & deal-site affiliate campaigns.',
  },
  {
    id: 'd2c_lifelong',
    companyName: 'Lifelong Online',
    websiteUrl: 'https://www.lifelongonline.com',
    industry: 'Home, Kitchen & Grooming Appliances',
    location: 'Gurugram, India',
    heroCategory: 'Beard Trimmers, Kettles, Choppers, Massagers',
    typicalPriceBand: '₹499 – ₹999',
    contactHint: 'customercare@lifelongonline.com / Partnerships',
    pitchHook: 'Everyday Indian household & kitchen essentials with high repeat cart size on Amazon.',
  },
  {
    id: 'd2c_ptron',
    companyName: 'pTron India',
    websiteUrl: 'https://ptron.in',
    industry: 'Budget Audio & Charging Accessories',
    location: 'Hyderabad, India',
    heroCategory: 'Bassbuds TWS, 20W Chargers, Braided USB-C Cables',
    typicalPriceBand: '₹199 – ₹899',
    contactHint: 'support@ptron.in / Affiliate & Creator Desk',
    pitchHook: 'Ultra-affordable Hyderabad brand whose ₹499–₹799 earbuds convert heavily in WhatsApp deal groups.',
  },
  {
    id: 'd2c_stuffcool',
    companyName: 'Stuffcool',
    websiteUrl: 'https://www.stuffcool.com',
    industry: 'Premium Fast Chargers & Cables (Made in India)',
    location: 'Mumbai, India',
    heroCategory: 'GaN Fast Chargers, Type-C Cables, Car Chargers',
    typicalPriceBand: '₹399 – ₹1,299',
    contactHint: 'care@stuffcool.com / Marketing',
    pitchHook: 'Trusted Indian fast-charging brand ideal for "Best Chargers Under ₹999" buying guides.',
  },
  {
    id: 'd2c_urbn',
    companyName: 'URBN World',
    websiteUrl: 'https://urbnworld.com',
    industry: 'Compact Power Banks & GaN Adapters',
    location: 'Mumbai, India',
    heroCategory: 'Nano Power Banks, 35W Chargers, Magnetic Cables',
    typicalPriceBand: '₹499 – ₹1,199',
    contactHint: 'support@urbnworld.com / Brand Marketing',
    pitchHook: 'Eye-catching pocket power banks that perform strongly in 15-second Instagram Reels & Shorts.',
  },
];

// ---------------------------------------------------------------------------
// 1. Amazon ASIN Extractor & Clean Verified Affiliate Link Builder
// ---------------------------------------------------------------------------

export function extractAmazonAsin(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Raw 10-character Amazon ASIN (typically starts with B0 or 10 alphanumerics)
  if (/^[A-Z0-9]{10}$/i.test(trimmed) && /[A-Z]/i.test(trimmed) && /\d/.test(trimmed)) {
    return trimmed.toUpperCase();
  }

  const patterns = [
    /\/dp\/([A-Z0-9]{10})(?:[/?#]|$)/i,
    /\/gp\/product\/([A-Z0-9]{10})(?:[/?#]|$)/i,
    /\/product\/([A-Z0-9]{10})(?:[/?#]|$)/i,
    /[?&]asin=([A-Z0-9]{10})(?:&|$)/i,
  ];

  for (const re of patterns) {
    const m = trimmed.match(re);
    if (m?.[1]) return m[1].toUpperCase();
  }

  return null;
}

export function buildTrackedAmazonUrl(params: {
  asinOrUrl: string;
  associateTag: string;
  subtag?: string;
}): { asin: string | null; url: string } {
  const cleanTag = params.associateTag.trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'dammaiprasad-21';
  const cleanSubtag = (params.subtag || 'bb-impulse')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 32);

  const asin = extractAmazonAsin(params.asinOrUrl);
  if (asin) {
    const u = new URL(`https://www.amazon.in/dp/${asin}`);
    u.searchParams.set('tag', cleanTag);
    u.searchParams.set('linkCode', 'll1');
    if (cleanSubtag) u.searchParams.set('ascsubtag', cleanSubtag);
    return { asin, url: u.toString() };
  }

  // Fallback: if user pasted a valid amazon.in search/category URL, append tag cleanly
  try {
    const parsed = new URL(
      params.asinOrUrl.startsWith('http') ? params.asinOrUrl : `https://www.amazon.in/s?k=${encodeURIComponent(params.asinOrUrl)}`,
    );
    if (/amazon\.in$/i.test(parsed.hostname)) {
      parsed.searchParams.set('tag', cleanTag);
      parsed.searchParams.set('linkCode', 'll1');
      if (cleanSubtag) parsed.searchParams.set('ascsubtag', cleanSubtag);
      return { asin: null, url: parsed.toString() };
    }
  } catch {
    // fallback below
  }

  const fallback = new URL('https://www.amazon.in/s');
  fallback.searchParams.set('k', params.asinOrUrl.trim() || 'deals under 499');
  fallback.searchParams.set('tag', cleanTag);
  return { asin: null, url: fallback.toString() };
}

export function computeDiscountPct(priceInr: number, mrpInr: number): number {
  if (!Number.isFinite(priceInr) || !Number.isFinite(mrpInr) || mrpInr <= 0 || priceInr >= mrpInr) {
    return 0;
  }
  return Math.min(95, Math.max(1, Math.round(((mrpInr - priceInr) / mrpInr) * 100)));
}

// ---------------------------------------------------------------------------
// 2. Live Website Conversion Auditor (Pure HTML Analysis)
// ---------------------------------------------------------------------------

function decodeSimpleEntities(str: string): string {
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#8377;|&#x20b9;/gi, '₹')
    .replace(/\s+/g, ' ')
    .trim();
}

export function analyzeLiveSiteConversionHtml(params: {
  html: string;
  url: string;
  httpStatus?: number;
  expectedTag: string;
}): SiteConversionAuditReport {
  const { html, url, expectedTag } = params;
  const httpStatus = params.httpStatus ?? 200;
  const cleanTag = expectedTag.trim().toLowerCase();

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeSimpleEntities(titleMatch[1].replace(/<[^>]+>/g, '')) : '';

  // Match meta description supporting single or double quotes
  const metaMatch =
    html.match(/<meta\b[^>]*name=["']description["'][^>]*content="([^"]*)"/i) ??
    html.match(/<meta\b[^>]*name=["']description["'][^>]*content='([^']*)'/i) ??
    html.match(/<meta\b[^>]*content="([^"]*)"[^>]*name=["']description["']/i) ??
    html.match(/<meta\b[^>]*content='([^']*)'[^>]*name=["']description["']/i);
  const metaDescription = metaMatch ? decodeSimpleEntities(metaMatch[1]) : '';

  // Detect empty-state message in initial HTML
  const hasEmptyGridMessage =
    /no deals found matching your criteria|no products found|0 deals found/i.test(html);

  // Extract all Amazon links & check Associate tag
  const hrefMatches = Array.from(html.matchAll(/href=["']([^"']+)["']/gi)).map((m) => m[1]);
  const amazonLinks = hrefMatches.filter((h) => /amazon\.in|amzn\.to/i.test(h));
  const trackedLinks = amazonLinks.filter((h) => {
    const decoded = h.replace(/&amp;/gi, '&').toLowerCase();
    return cleanTag ? decoded.includes(`tag=${cleanTag}`) : /tag=[a-z0-9_-]+/i.test(decoded);
  });

  // Extract INR prices from visible body text
  const strippedText = decodeSimpleEntities(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  );
  const priceMatches = Array.from(
    strippedText.matchAll(/(?:₹|Rs\.?\s?|INR\s?)([0-9][0-9,]{1,6})/gi),
  );
  const detectedPricesInr = priceMatches
    .map((m) => Number(m[1].replace(/,/g, '')))
    .filter((n) => Number.isFinite(n) && n >= 49 && n <= 250_000)
    .slice(0, 30);

  const sub999PriceCount = detectedPricesInr.filter((p) => p <= 999).length;
  const firstPrice = detectedPricesInr[0] ?? null;

  const hasWhatsAppLink = /chat\.whatsapp\.com|wa\.me/i.test(html);
  const hasTelegramLink = /t\.me\//i.test(html);

  const checks: SiteAuditCheck[] = [];

  // Check 1: Meta Description
  if (!metaDescription || metaDescription.length < 40) {
    checks.push({
      id: 'meta_description',
      label: 'Google Search Meta Description',
      severity: 'critical',
      observed: metaDescription ? `Truncated to "${metaDescription}" (${metaDescription.length} chars)` : 'Missing meta description',
      recommendation:
        'Replace with a 140–155 char description using double quotes (avoid unescaped apostrophes in single-quoted attributes) so Google click-through rates recover.',
    });
  } else {
    checks.push({
      id: 'meta_description',
      label: 'Google Search Meta Description',
      severity: 'pass',
      observed: `${metaDescription.length} chars: "${metaDescription.slice(0, 90)}${metaDescription.length > 90 ? '…' : ''}"`,
      recommendation: 'Healthy length for Google search snippets.',
    });
  }

  // Check 2: Empty Grid First Paint
  if (hasEmptyGridMessage) {
    checks.push({
      id: 'first_paint_grid',
      label: 'Homepage Deal Grid on First Paint',
      severity: 'critical',
      observed: 'Detected "No deals found matching your criteria" in initial HTML.',
      recommendation:
        'Render at least 8–12 verified sub-₹999 deals immediately in the initial HTML/default filter state so mobile visitors never see an empty grid.',
    });
  } else {
    checks.push({
      id: 'first_paint_grid',
      label: 'Homepage Deal Grid on First Paint',
      severity: 'pass',
      observed: 'No empty-state message detected in initial HTML.',
      recommendation: 'Keep default homepage filters set to "All Deals" with active items.',
    });
  }

  // Check 3: Sub-₹999 Impulse Hero Pricing
  if (firstPrice !== null && firstPrice > 1499) {
    checks.push({
      id: 'impulse_pricing',
      label: 'Hero Impulse Price Point (Sub-₹999 Rule)',
      severity: 'warning',
      observed: `Top detected price is ₹${firstPrice.toLocaleString('en-IN')} (${sub999PriceCount} sub-₹999 prices detected).`,
      recommendation:
        'Lead the homepage hero with ₹199–₹999 impulse items (fast chargers, cables, earbuds, kitchen organizers) to trigger Amazon’s 24-hour full-cart commission cookie.',
    });
  } else if (sub999PriceCount >= 3) {
    checks.push({
      id: 'impulse_pricing',
      label: 'Hero Impulse Price Point (Sub-₹999 Rule)',
      severity: 'pass',
      observed: `${sub999PriceCount} sub-₹999 impulse deals detected on page.`,
      recommendation: 'Strong impulse mix for first-time shoppers.',
    });
  } else {
    checks.push({
      id: 'impulse_pricing',
      label: 'Hero Impulse Price Point (Sub-₹999 Rule)',
      severity: 'warning',
      observed: `Only ${sub999PriceCount} sub-₹999 prices detected in initial HTML.`,
      recommendation: 'Feature at least 5 everyday sub-₹999 products above the fold.',
    });
  }

  // Check 4: Amazon Associates Tracking Tag
  if (amazonLinks.length === 0) {
    checks.push({
      id: 'amazon_tag',
      label: 'Amazon Associates Tracking Links',
      severity: 'critical',
      observed: '0 Amazon.in affiliate links found in initial HTML.',
      recommendation: `Add clean tracked links using ?tag=${expectedTag}&linkCode=ll1 directly on visible deal buttons.`,
    });
  } else if (trackedLinks.length < amazonLinks.length) {
    checks.push({
      id: 'amazon_tag',
      label: 'Amazon Associates Tracking Links',
      severity: 'warning',
      observed: `${trackedLinks.length} of ${amazonLinks.length} Amazon links contain tag=${expectedTag}.`,
      recommendation: `Ensure 100% of outbound Amazon links include tag=${expectedTag} so no clicks leak untracked.`,
    });
  } else {
    checks.push({
      id: 'amazon_tag',
      label: 'Amazon Associates Tracking Links',
      severity: 'pass',
      observed: `All ${trackedLinks.length} detected Amazon links include tag=${expectedTag}.`,
      recommendation: 'Click one live link on mobile and confirm it registers in Amazon Associates Central reports tomorrow.',
    });
  }

  // Check 5: WhatsApp + Telegram Distribution Capture
  if (hasWhatsAppLink && hasTelegramLink) {
    checks.push({
      id: 'community_capture',
      label: 'WhatsApp & Telegram Repeat-Buyer Capture',
      severity: 'pass',
      observed: 'Both WhatsApp and Telegram join links detected.',
      recommendation: 'Post 5–8 sub-₹999 deals daily into both channels to drive repeat clicks.',
    });
  } else {
    checks.push({
      id: 'community_capture',
      label: 'WhatsApp & Telegram Repeat-Buyer Capture',
      severity: 'warning',
      observed: `WhatsApp: ${hasWhatsAppLink ? 'Found' : 'Missing'} · Telegram: ${hasTelegramLink ? 'Found' : 'Missing'}.`,
      recommendation: 'Keep sticky WhatsApp + Telegram join buttons above the fold to retain visitors.',
    });
  }

  return {
    url,
    httpStatus,
    checkedAt: new Date().toISOString(),
    title,
    metaDescription,
    amazonLinkCount: amazonLinks.length,
    trackedLinkCount: trackedLinks.length,
    sub999PriceCount,
    detectedPricesInr,
    hasEmptyGridMessage,
    hasWhatsAppLink,
    hasTelegramLink,
    checks,
  };
}

// ---------------------------------------------------------------------------
// 3. Copy-Paste Distribution Generators (WhatsApp, Telegram, Reels, HTML Fix Kit)
// ---------------------------------------------------------------------------

export function generateWhatsAppDealBlast(deal: ImpulseDealItem, config: GrowthSiteConfig): string {
  const discLine = deal.discountPct > 0 ? ` (${deal.discountPct}% OFF · MRP ₹${deal.mrpInr.toLocaleString('en-IN')})` : '';
  return [
    `*LOOT DROP: ₹${deal.priceInr.toLocaleString('en-IN')}*${discLine}`,
    `${deal.title}`,
    deal.hookNote ? `Why grab it: ${deal.hookNote}` : '',
    '',
    `Grab on Amazon: ${deal.trackedUrl}`,
    '',
    `More verified deals under ₹999: ${config.siteUrl}`,
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n');
}

export function generateTelegramDealPost(deal: ImpulseDealItem, config: GrowthSiteConfig): {
  text: string;
  shareUrl: string;
} {
  const discLine = deal.discountPct > 0 ? ` — ${deal.discountPct}% OFF (MRP ₹${deal.mrpInr.toLocaleString('en-IN')})` : '';
  const text = [
    `Price Drop Alert: ₹${deal.priceInr.toLocaleString('en-IN')}${discLine}`,
    `${deal.title}`,
    deal.hookNote ? `Highlight: ${deal.hookNote}` : '',
    `Buy on Amazon India: ${deal.trackedUrl}`,
    `All Live Drops: ${config.siteUrl}`,
  ]
    .filter(Boolean)
    .join('\n');

  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(deal.trackedUrl)}&text=${encodeURIComponent(text)}`;
  return { text, shareUrl };
}

export function generateShortVideoScript(deals: ImpulseDealItem[], config: GrowthSiteConfig): string {
  const top3 = deals.slice(0, 3);
  const maxPrice = top3.length > 0 ? Math.max(...top3.map((d) => d.priceInr)) : 999;
  const priceCap = maxPrice <= 499 ? '₹499' : '₹999';

  const dealBeats =
    top3.length > 0
      ? top3
          .map(
            (d, i) =>
              `[${3 + i * 3}–${6 + i * 3}s] Deal #${i + 1}: "${d.title}" — dropped to ₹${d.priceInr.toLocaleString('en-IN')}${d.discountPct > 0 ? ` (${d.discountPct}% off)` : ''}. Show product screen recording + highlight price.`,
          )
          .join('\n')
      : '[3–12s] Show 3 verified Amazon India price drops under ₹499 (fast charger, braided cable, earbuds).';

  return [
    `TITLE: 3 Crazy Amazon India Price Drops Under ${priceCap} Today`,
    '',
    `[0–3s] HOOK (Fast cut, show Amazon price tag):`,
    `"Stop paying full price on Amazon — here are 3 verified drops under ${priceCap} live right now."`,
    '',
    `[3–12s] THE 3 IMPULSE DROPS:`,
    dealBeats,
    '',
    `[12–15s] CALL TO ACTION:`,
    `"All direct Amazon links are live at ${config.siteUrl.replace(/^https?:\/\//, '')} — link in bio, or join our Telegram/WhatsApp alerts before prices jump back up!"`,
    '',
    `CAPTION:`,
    `Today's 3 verified Amazon India drops under ${priceCap}. Direct links live on ${config.siteUrl} (Link in Bio). Comment "DEALS" for our daily WhatsApp alert link!`,
    '',
    `HASHTAGS:`,
    `#AmazonIndiaDeals #LootDealsIndia #DealsUnder999 #OnlineShoppingIndia #BharatBazaro #BudgetGadgetsIndia`,
  ].join('\n');
}

export function generateSeoHeadFixSnippet(config: GrowthSiteConfig): string {
  const cleanSite = config.siteUrl.replace(/\/+$/, '');
  return [
    `<!-- Paste inside <head> on ${cleanSite} to fix the truncated "Today" meta description -->`,
    `<title>${config.siteName} — Verified Amazon India Deals & Price Drops Under ₹999</title>`,
    `<meta name="description" content="Daily verified Amazon India price drops, loot deals under ₹499 & ₹999, fast chargers, earbuds, and home essentials updated live on ${config.siteName}." />`,
    `<meta property="og:title" content="${config.siteName} — Today&apos;s Verified Amazon India Deals Under ₹999" />`,
    `<meta property="og:description" content="Grab verified Amazon India price drops under ₹999 with direct links and instant WhatsApp & Telegram alerts." />`,
    `<meta property="og:url" content="${cleanSite}/" />`,
    `<meta property="og:type" content="website" />`,
  ].join('\n');
}

export function generateHomepageDealCardsHtml(deals: ImpulseDealItem[], config: GrowthSiteConfig): string {
  const items = deals.slice(0, 6);
  const cards = items
    .map((d) => {
      const safeTitle = d.title.replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const safeHref = d.trackedUrl.replace(/&/g, '&amp;');
      return `  <article style="border:1px solid #e2e8f0;border-radius:12px;padding:16px;background:#fff;">
    <div style="font-size:12px;color:#059669;font-weight:600;">${d.discountPct > 0 ? `${d.discountPct}% OFF · ` : ''}Verified Drop</div>
    <h3 style="margin:6px 0 8px;font-size:16px;color:#0f172a;">${safeTitle}</h3>
    <div style="margin-bottom:12px;font-size:20px;font-weight:700;color:#0f172a;">₹${d.priceInr.toLocaleString('en-IN')} ${d.mrpInr > d.priceInr ? `<span style="font-size:13px;color:#64748b;text-decoration:line-through;font-weight:400;">₹${d.mrpInr.toLocaleString('en-IN')}</span>` : ''}</div>
    <a href="${safeHref}" target="_blank" rel="nofollow sponsored noopener noreferrer" style="display:inline-block;padding:10px 14px;background:#1d4ed8;color:#fff;border-radius:8px;text-decoration:none;font-size:13px;font-weight:600;">Grab Deal on Amazon.in</a>
  </article>`;
    })
    .join('\n');

  return `<section aria-label="Today's Verified Sub-₹999 Impulse Deals" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:16px;">\n${cards}\n</section>\n<!-- All links tracked with tag=${config.amazonTag} -->`;
}

// ---------------------------------------------------------------------------
// 4. Mid-Size Indian D2C Lead Builder (Directly Imports into Sales CRM)
// ---------------------------------------------------------------------------

export function buildD2CSalesLeadFromTarget(
  target: IndianD2CBrandTarget,
  config: GrowthSiteConfig,
  senderName = 'Prasad',
): SalesLead {
  const now = new Date().toISOString();
  const subject = `Free featured buyer-guide placement for ${target.companyName} on ${config.siteName}`;
  const body = [
    `Hi ${target.companyName} Partnerships Team,`,
    '',
    `I'm ${senderName}, founder of ${config.siteName} (${config.siteUrl}), where we share verified Amazon India & D2C deals under ₹999 via our website, WhatsApp deal group, and Telegram alerts.`,
    '',
    `We are putting together our upcoming roundup for "${target.heroCategory}" (${target.typicalPriceBand}) and would love to feature ${target.companyName} at zero upfront cost—linking high-intent Indian shoppers straight to your Amazon.in or official store listings.`,
    '',
    `Could you share:`,
    `1. Your top 2–3 hero products under ₹999–₹1,499 right now`,
    `2. Any active discount code or upcoming sale offer`,
    `3. The right contact for ongoing affiliate/deal collaborations`,
    '',
    `Best regards,`,
    `${senderName}`,
    `${config.siteName} · ${config.siteUrl}`,
  ].join('\n');

  const initialTouch: SalesOutreachTouch = {
    id: `d2c_touch_${target.id}_${Date.now().toString(36)}`,
    channel: 'email',
    label: 'Free Feature Partnership Pitch',
    dayOffset: 0,
    subject,
    body,
  };

  return {
    id: `lead_${target.id}`,
    companyName: target.companyName,
    websiteUrl: target.websiteUrl,
    industry: target.industry,
    location: target.location,
    stage: 'new',
    fitScore: 86,
    estimatedValueInr: 20000,
    contactName: `${target.companyName} Partnerships Team`,
    buyingSignalSummary: target.pitchHook,
    notes: `Hero focus: ${target.heroCategory} (${target.typicalPriceBand}). Contact hint: ${target.contactHint}.`,
    discoveredEmails: [],
    outreachSequence: [initialTouch],
    sources: [{ title: target.companyName, uri: target.websiteUrl }],
    createdAt: now,
    updatedAt: now,
  };
}

// ---------------------------------------------------------------------------
// 5. Persistent Store (`localStorage`) + Seed Sub-₹999 Impulse Templates
// ---------------------------------------------------------------------------

export function getTodayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function createSeedImpulseDeals(tag: string): ImpulseDealItem[] {
  const now = new Date().toISOString();
  const seeds: Array<{
    id: string;
    title: string;
    asinOrQuery: string;
    category: ImpulseCategory;
    priceInr: number;
    mrpInr: number;
    hookNote: string;
  }> = [
    {
      id: 'imp_seed_charger',
      title: 'Portronics Adapto 20W Type-C PD Fast Charger (Made in India)',
      asinOrQuery: 'https://www.amazon.in/s?k=Portronics+Adapto+20W+Type+C+Fast+Charger',
      category: 'chargers_cables',
      priceInr: 399,
      mrpInr: 999,
      hookNote: 'Everyday impulse essential — triggers 24h full-cart Amazon commission.',
    },
    {
      id: 'imp_seed_cable',
      title: 'Ambrane 60W Braided Type-C to Type-C Fast Charging Cable (1.5m)',
      asinOrQuery: 'https://www.amazon.in/s?k=Ambrane+60W+Braided+Type+C+Cable',
      category: 'chargers_cables',
      priceInr: 199,
      mrpInr: 599,
      hookNote: 'Sub-₹200 no-brainer add-on that WhatsApp groups click immediately.',
    },
    {
      id: 'imp_seed_earbuds',
      title: 'pTron Bassbuds / boAt Airdopes Budget TWS Earbuds (40H Playtime)',
      asinOrQuery: 'https://www.amazon.in/s?k=TWS+earbuds+under+799+India',
      category: 'earbuds_audio',
      priceInr: 699,
      mrpInr: 2499,
      hookNote: 'Top-converting India impulse electronics category under ₹799.',
    },
    {
      id: 'imp_seed_trimmer',
      title: 'Lifelong / Philips Daily Beard & Hair Trimmer (USB Fast Charge)',
      asinOrQuery: 'https://www.amazon.in/s?k=beard+trimmer+under+799',
      category: 'grooming_fitness',
      priceInr: 599,
      mrpInr: 1499,
      hookNote: 'High repeat buyer intent across men’s grooming searches.',
    },
    {
      id: 'imp_seed_kitchen',
      title: 'Stainless Steel Vacuum Insulated Water Bottle 1L + Kitchen Chopper Combo',
      asinOrQuery: 'https://www.amazon.in/s?k=stainless+steel+water+bottle+1+litre+under+499',
      category: 'kitchen_home',
      priceInr: 449,
      mrpInr: 1199,
      hookNote: 'Broad household appeal — shoppers often add ₹2,000+ groceries to the same cart.',
    },
  ];

  return seeds.map((s) => {
    const built = buildTrackedAmazonUrl({
      asinOrUrl: s.asinOrQuery,
      associateTag: tag,
      subtag: `bb-${s.category}`,
    });
    return {
      id: s.id,
      title: s.title,
      asin: built.asin || '',
      sourceUrl: s.asinOrQuery,
      trackedUrl: built.url,
      category: s.category,
      priceInr: s.priceInr,
      mrpInr: s.mrpInr,
      discountPct: computeDiscountPct(s.priceInr, s.mrpInr),
      hookNote: s.hookNote,
      addedAt: now,
    };
  });
}

export function createDefaultGrowthStore(): BharatBazaroGrowthStore {
  return {
    version: 1,
    config: { ...DEFAULT_GROWTH_CONFIG },
    deals: createSeedImpulseDeals(DEFAULT_GROWTH_CONFIG.amazonTag),
    sprint: {
      dateKey: getTodayDateKey(),
      whatsappBlastsSent: 0,
      telegramPostsSent: 0,
      reelsScripted: 0,
      d2cBrandsPitched: 0,
      amazonTagTested: false,
      siteFixesCopied: false,
    },
    lastAudit: null,
  };
}

export function loadGrowthStore(): BharatBazaroGrowthStore {
  if (typeof window === 'undefined') return createDefaultGrowthStore();
  try {
    const raw = window.localStorage.getItem(BHARATBAZARO_GROWTH_STORAGE_KEY);
    if (!raw) return createDefaultGrowthStore();
    const parsed = JSON.parse(raw) as Partial<BharatBazaroGrowthStore>;
    const defaults = createDefaultGrowthStore();
    const today = getTodayDateKey();
    const savedSprint = parsed.sprint;
    // Reset daily counters automatically on a new day while preserving siteFixesCopied/amazonTagTested
    const sprint: DailySprintProgress =
      savedSprint && savedSprint.dateKey === today
        ? { ...defaults.sprint, ...savedSprint }
        : {
            ...defaults.sprint,
            amazonTagTested: Boolean(savedSprint?.amazonTagTested),
            siteFixesCopied: Boolean(savedSprint?.siteFixesCopied),
          };
    return {
      version: 1,
      config: { ...defaults.config, ...(parsed.config ?? {}) },
      deals: Array.isArray(parsed.deals) && parsed.deals.length > 0 ? parsed.deals : defaults.deals,
      sprint,
      lastAudit: parsed.lastAudit ?? null,
    };
  } catch {
    return createDefaultGrowthStore();
  }
}

export function saveGrowthStore(store: BharatBazaroGrowthStore): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BHARATBAZARO_GROWTH_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore quota errors
  }
}
