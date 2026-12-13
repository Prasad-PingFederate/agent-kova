import type {
  CitationLink,
  DiscoveredBusinessEmail,
  SalesCallPlaybook,
  SalesEmailLogEntry,
  SalesLead,
  SalesMutualActionStep,
  SalesObjectionCounter,
  SalesOfferProfile,
  SalesOutreachTouch,
  SalesProposalDoc,
  SalesQualificationScorecard,
  SalesReplyAnalysis,
  SalesReplyIntent,
  SalesResearchDossier,
  SalesStage,
} from './types.ts';
import type { GmailMessageSummary } from './googleWorkspace.ts';

export const SALES_STAGES: Array<{ id: SalesStage; label: string }> = [
  { id: 'new', label: 'New Lead' },
  { id: 'researched', label: 'Researched' },
  { id: 'contacted', label: 'Contacted' },
  { id: 'replied', label: 'Replied' },
  { id: 'followup', label: 'Follow-Up' },
  { id: 'meeting', label: 'Meeting Booked' },
  { id: 'won', label: 'Closed Won' },
  { id: 'lost', label: 'Disqualified' },
];

export const DEFAULT_SALES_OFFER: SalesOfferProfile = {
  productName: 'Your Product or Service',
  productUrl: '',
  valueProposition:
    'Describe what your product does, the customer pain it removes, and why businesses buy from your site.',
  targetIcp: 'B2B companies and growing teams (10–250 employees)',
  geography: 'Global',
  pricePoint: 'Custom / Monthly Plan',
  senderName: '',
  senderRole: '',
  bookingLink: '',
};

const PRIVATE_HOST_PATTERNS: RegExp[] = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\.0\.0\.0$/,
  /^::1$/,
  /^\[::1\]$/,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /\.local$/i,
  /\.internal$/i,
];

const IGNORED_EMAIL_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'domain.com',
  'yourdomain.com',
  'company.com',
  'email.com',
  'test.com',
  'sentry.io',
  'sentry.wixpress.com',
  'wixpress.com',
  'wix.com',
  'shopify.com',
  'myshopify.com',
  'wordpress.org',
  'w3.org',
  'schema.org',
  'googleapis.com',
  'gstatic.com',
  'cloudflare.com',
  'github.com',
  'jquery.com',
  'fontawesome.com',
]);

const IGNORED_EMAIL_LOCAL_PREFIXES = [
  'noreply',
  'no-reply',
  'donotreply',
  'do-not-reply',
  'mailer-daemon',
  'postmaster',
  'abuse',
  'webmaster',
  'privacy',
  'dpo',
  'dmca',
  'legal',
  'security',
  'unsubscribe',
];

const HIGH_VALUE_LOCAL_PREFIXES = [
  'sales',
  'partnerships',
  'partner',
  'bizdev',
  'business',
  'hello',
  'contact',
  'founders',
  'founder',
  'ceo',
  'growth',
  'enterprise',
  'demo',
  'team',
  'info',
  'hi',
];

const VALID_REPLY_INTENTS = new Set<SalesReplyIntent>([
  'hot_deal',
  'interested',
  'question',
  'objection',
  'referral',
  'out_of_office',
  'not_interested',
]);

const VALID_SALES_STAGES = new Set<SalesStage>(SALES_STAGES.map((s) => s.id));

/**
 * Validates and normalizes a public prospect website URL.
 * Blocks javascript:/data: schemes, embedded credentials, and loopback/private network hosts.
 */
export function validatePublicWebsiteUrl(
  rawUrl: string,
): { ok: true; url: string; domain: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'Website URL is required.' };
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, error: 'Enter a valid public website URL (e.g. https://stripe.com).' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only public http:// and https:// URLs are allowed.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URLs with embedded credentials are not allowed.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (!host.includes('.') || PRIVATE_HOST_PATTERNS.some((re) => re.test(host))) {
    return { ok: false, error: 'Enter a public company domain (private or local addresses are blocked).' };
  }
  return {
    ok: true,
    url: parsed.toString().replace(/\/+$/, ''),
    domain: host.replace(/^www\./, ''),
  };
}

/**
 * Sanitizes an email recipient string before constructing mailto:, Gmail compose, or Gmail API requests.
 */
export function sanitizeEmailAddress(raw?: string): string {
  const trimmed = (raw ?? '')
    .trim()
    .replace(/^mailto:/i, '')
    .split('?')[0]
    .replace(/^[<("'`]+|[>)"'`.,;:]+$/g, '')
    .trim()
    .toLowerCase();
  if (!trimmed || trimmed.length > 254) return '';
  if (/[\r\n\s]/.test(trimmed)) return '';
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}$/i.test(trimmed)) {
    return '';
  }
  if (/\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|woff|woff2|pdf)$/i.test(trimmed)) {
    return '';
  }
  return trimmed;
}

/**
 * Extracts a clean email address from a raw RFC 2822 header like "Alex Rivera <alex@acme.io>".
 */
export function extractSenderEmail(rawHeader?: string): string {
  const raw = (rawHeader ?? '').trim();
  if (!raw) return '';
  const angleMatch = raw.match(/<([^<>@\s]+@[^<>@\s]+)>/);
  if (angleMatch) {
    return sanitizeEmailAddress(angleMatch[1]);
  }
  const tokenMatch = raw.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,24}/);
  return tokenMatch ? sanitizeEmailAddress(tokenMatch[0]) : '';
}

function scoreBusinessEmail(email: string, sourceType: DiscoveredBusinessEmail['sourceType'], targetDomain?: string): number {
  const [local = '', domain = ''] = email.split('@');
  let score = 0;

  if (targetDomain && (domain === targetDomain || domain.endsWith(`.${targetDomain}`))) {
    score += 50;
  }
  if (sourceType === 'mailto') score += 20;
  if (sourceType === 'jsonld') score += 18;
  if (sourceType === 'webpage') score += 10;
  if (sourceType === 'search') score += 8;

  const prefixIdx = HIGH_VALUE_LOCAL_PREFIXES.findIndex(
    (p) => local === p || local.startsWith(`${p}.`) || local.startsWith(`${p}_`) || local.startsWith(`${p}-`),
  );
  if (prefixIdx >= 0) {
    score += Math.max(8, 28 - prefixIdx);
  }
  if (local.includes('.') && !local.startsWith('support')) {
    // Likely a named decision maker like jane.doe@company.com
    score += 12;
  }
  if (IGNORED_EMAIL_LOCAL_PREFIXES.some((p) => local.startsWith(p))) {
    score -= 40;
  }
  return score;
}

/**
 * Decodes Cloudflare's XOR-obfuscated `data-cfemail` hex strings used on many D2C storefronts.
 */
export function decodeCloudflareEmailHex(hex: string): string {
  const clean = hex.trim();
  if (clean.length < 6 || clean.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(clean)) {
    return '';
  }
  const key = parseInt(clean.slice(0, 2), 16);
  if (Number.isNaN(key)) return '';
  let decoded = '';
  for (let i = 2; i < clean.length; i += 2) {
    const byte = parseInt(clean.slice(i, i + 2), 16);
    if (Number.isNaN(byte)) return '';
    decoded += String.fromCharCode(byte ^ key);
  }
  return decoded;
}

function decodeEmailEntities(text: string): string {
  return text
    .replace(/&#0*64;|&#x0*40;|&commat;|%40/gi, '@')
    .replace(/&#0*46;|&#x0*2e;|%2e/gi, '.')
    .replace(/&amp;/gi, '&');
}

/**
 * Extracts, deduplicates, filters, and ranks real public business emails from an HTML page.
 */
export function extractBusinessEmailsFromHtml(
  html: string,
  sourceUrl: string,
  targetDomain?: string,
): DiscoveredBusinessEmail[] {
  if (!html) return [];
  const normalizedTarget = targetDomain?.toLowerCase().replace(/^www\./, '');
  const found = new Map<string, DiscoveredBusinessEmail>();

  const register = (
    rawEmail: string,
    sourceType: DiscoveredBusinessEmail['sourceType'],
    label?: string,
  ) => {
    const email = sanitizeEmailAddress(decodeEmailEntities(rawEmail));
    if (!email) return;
    const [local = '', domain = ''] = email.split('@');
    if (IGNORED_EMAIL_DOMAINS.has(domain)) return;
    if (IGNORED_EMAIL_LOCAL_PREFIXES.some((p) => local === p || local.startsWith(`${p}@`))) return;
    if (/^[0-9a-f]{16,}$/i.test(local)) return; // Skip hash-like tracking strings

    const domainMatches = Boolean(
      normalizedTarget && (domain === normalizedTarget || domain.endsWith(`.${normalizedTarget}`)),
    );
    const confidence: 'high' | 'medium' =
      domainMatches || sourceType === 'mailto' || sourceType === 'jsonld' ? 'high' : 'medium';

    const existing = found.get(email);
    if (!existing || scoreBusinessEmail(email, sourceType, normalizedTarget) > scoreBusinessEmail(existing.email, existing.sourceType, normalizedTarget)) {
      found.set(email, {
        email,
        sourceUrl,
        sourceType,
        label: label?.trim().slice(0, 60) || undefined,
        confidence,
      });
    }
  };

  // 1. mailto: links (highest signal, including %40 and HTML entity encoded addresses)
  const mailtoRegex = /href=["']mailto:([^"'?#\s]+)(?:[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let mm: RegExpExecArray | null;
  while ((mm = mailtoRegex.exec(html)) !== null) {
    const anchorText = mm[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    register(mm[1], 'mailto', anchorText && !anchorText.includes('@') ? anchorText : undefined);
  }
  const bareMailtoRegex = /mailto:([a-zA-Z0-9._%+-]+(?:@|%40|&#64;|&#x40;)[a-zA-Z0-9.-]+\.[a-zA-Z]{2,24})/gi;
  while ((mm = bareMailtoRegex.exec(html)) !== null) {
    register(mm[1], 'mailto');
  }

  // 2. Cloudflare data-cfemail obfuscated addresses
  const cfEmailRegex = /data-cfemail=["']([0-9a-fA-F]{6,200})["']/gi;
  while ((mm = cfEmailRegex.exec(html)) !== null) {
    const decoded = decodeCloudflareEmailHex(mm[1]);
    if (decoded) register(decoded, 'webpage', 'Protected contact');
  }

  // 3. JSON-LD & structured contactPoint / Shopify settings email fields
  const jsonLdEmailRegex = /"(?:email|contactEmail|supportEmail|businessEmail|customerEmail)"\s*:\s*"([^"]{3,200})"/gi;
  while ((mm = jsonLdEmailRegex.exec(html)) !== null) {
    register(mm[1], 'jsonld', 'Structured contact');
  }

  // 4. Visible webpage text (strip script/style tags and collapse whitespace first to prevent regex backtracking on indented HTML)
  const visibleText = decodeEmailEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .replace(/ ?\[at\] ?/gi, '@')
    .replace(/ ?\(at\) ?/gi, '@')
    .replace(/ ?\[dot\] ?/gi, '.')
    .replace(/ ?\(dot\) ?/gi, '.');

  const textEmailRegex = /\b([a-zA-Z0-9._%+-]{1,64}@[a-zA-Z0-9.-]{1,180}\.[a-zA-Z]{2,24})\b/g;
  while ((mm = textEmailRegex.exec(visibleText)) !== null) {
    register(mm[1], 'webpage');
  }

  return Array.from(found.values())
    .sort(
      (a, b) =>
        scoreBusinessEmail(b.email, b.sourceType, normalizedTarget) -
        scoreBusinessEmail(a.email, a.sourceType, normalizedTarget),
    )
    .slice(0, 12);
}

const NON_CONTACT_PATH_RE =
  /^\/(?:products?|collections?|categor(?:y|ies)|cart|checkout|account|login|register|signup|blogs?|news|articles?|search|tags?|wishlist|orders?|track(?:ing)?|cdn|assets)(\/|$)/i;

/**
 * Discovers up to 6 same-origin contact/partnership/about/policy pages from homepage HTML for deep email extraction.
 */
export function discoverContactSubpageUrls(html: string, baseUrl: string): string[] {
  const baseCheck = validatePublicWebsiteUrl(baseUrl);
  if (!baseCheck.ok) return [];
  const baseOrigin = new URL(baseCheck.url).origin;

  const priorityKeywords = [
    { re: /\b(?:affiliate|affiliates|partner|partners|partnership|partnerships|collab|collaborate|influencer|brand[-_]?partner)\b/i, score: 36 },
    { re: /\b(?:contact|contact[-_]?us|reach[-_]?us|get[-_]?in[-_]?touch)\b/i, score: 32 },
    { re: /\b(?:wholesale|bulk|corporate|corporate[-_]?gifting|b2b|trade|distributor|reseller)\b/i, score: 26 },
    { re: /\b(?:sales|business|enquir\w*|inquir\w*)\b/i, score: 22 },
    { re: /\b(?:about|about[-_]?us|team|company|leadership|press|media[-_]?kit)\b/i, score: 16 },
    { re: /\b(?:support|help|customer[-_]?care)\b/i, score: 12 },
    { re: /\/policies\/(?:contact-information|terms-of-service|privacy-policy|refund-policy)/i, score: 10 },
  ];

  const scored = new Map<string, number>();
  const anchorRegex = /<a\b[^>]*href=["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = anchorRegex.exec(html)) !== null) {
    const rawHref = match[1].trim();
    const text = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!rawHref || /^(mailto:|tel:|javascript:|data:)/i.test(rawHref)) continue;
    try {
      const resolved = new URL(rawHref, baseCheck.url);
      if (resolved.origin !== baseOrigin) continue;
      const pathname = resolved.pathname.replace(/\/+$/, '') || '/';
      if (
        pathname === '/' ||
        NON_CONTACT_PATH_RE.test(pathname) ||
        /\.(pdf|png|jpg|jpeg|webp|svg|zip|mp4|xml|json)$/i.test(pathname)
      ) {
        continue;
      }
      const cleanUrl = `${resolved.origin}${pathname}`;
      let score = 0;
      for (const kw of priorityKeywords) {
        if (kw.re.test(pathname) || kw.re.test(text)) {
          score += kw.score;
        }
      }
      if (score > 0 && (scored.get(cleanUrl) ?? 0) < score) {
        scored.set(cleanUrl, score);
      }
    } catch {
      // Ignore invalid relative URLs
    }
  }

  const results = Array.from(scored.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([url]) => url)
    .slice(0, 6);

  if (!results.some((u) => /contact/i.test(u))) {
    results.push(`${baseOrigin}/contact`);
  }
  return Array.from(new Set(results)).slice(0, 6);
}

/**
 * Builds a pre-filled Gmail Web Compose URL (fallback when Gmail API isn't connected).
 */
export function buildGmailComposeUrl(params: {
  to?: string;
  subject: string;
  body: string;
}): string {
  const to = sanitizeEmailAddress(params.to);
  const query = new URLSearchParams({
    view: 'cm',
    fs: '1',
    su: params.subject.slice(0, 240),
    body: params.body.slice(0, 6000),
  });
  if (to) query.set('to', to);
  return `https://mail.google.com/mail/?${query.toString()}`;
}

/**
 * Builds an RFC-safe mailto: URI for Outlook, Apple Mail, or Windows Mail.
 */
export function buildMailtoUrl(params: {
  to?: string;
  subject: string;
  body: string;
}): string {
  const to = sanitizeEmailAddress(params.to);
  const subject = encodeURIComponent(params.subject.slice(0, 240));
  const body = encodeURIComponent(params.body.slice(0, 6000));
  return `mailto:${to}?subject=${subject}&body=${body}`;
}

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) and quotes RFC 4180 CSV cells.
 */
export function escapeCsvCell(raw: unknown): string {
  let str = String(raw ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (/^[=+\-@\t]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Exports CRM leads with discovered business emails, pros/cons, and reply intent into a safe CSV string.
 */
export function exportSalesLeadsToCsv(leads: SalesLead[]): string {
  const headers = [
    'Company',
    'Website',
    'Industry',
    'Location',
    'Stage',
    'Fit Score',
    'Deal Value',
    'Contact Email',
    'All Found Emails',
    'Contact Page',
    'Reply Intent',
    'Buying Signal',
    'Good Points (Pros)',
    'Gaps & Pain Points (Cons)',
    'Next Follow-Up',
    'Notes',
  ];
  const rows = leads.map((lead) => [
    lead.companyName,
    lead.websiteUrl,
    lead.industry,
    lead.location,
    lead.stage,
    lead.fitScore,
    lead.estimatedDealValue ?? '',
    lead.contactEmail ?? '',
    (lead.discoveredEmails ?? []).map((e) => e.email).join(' | '),
    lead.contactPageUrl ?? '',
    lead.latestReplyAnalysis?.intent ?? '',
    lead.buyingSignalSummary,
    lead.dossier?.goodPoints.join(' | ') ?? '',
    lead.dossier?.gapsAndCons.join(' | ') ?? '',
    lead.nextFollowUpDate ?? '',
    lead.notes,
  ]);
  return [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ].join('\n');
}

/**
 * Extracts a JSON object/array safely from a Gemini response that may include markdown fences.
 */
export function extractJsonFromModelText(rawText: string): unknown | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  try {
    return JSON.parse(candidate);
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function normalizeStringList(raw: unknown, maxItems = 8): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => String(item ?? '').trim())
    .filter((s) => s.length > 0)
    .slice(0, maxItems);
}

export function normalizeObjections(raw: unknown): SalesObjectionCounter[] {
  if (!Array.isArray(raw)) return [];
  const list: SalesObjectionCounter[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const objection = String(rec.objection ?? '').trim();
    const rebuttal = String(rec.rebuttal ?? '').trim();
    if (objection && rebuttal) {
      list.push({ objection, rebuttal });
    }
  }
  return list.slice(0, 6);
}

export function normalizeSalesDossier(
  raw: unknown,
  sources: CitationLink[],
  fallbackText?: string,
): SalesResearchDossier {
  const rec = (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}) as Record<
    string,
    unknown
  >;
  return {
    summary:
      String(rec.summary ?? '').trim() ||
      (fallbackText ? fallbackText.slice(0, 600) : 'Research complete.'),
    howWeHelp: String(rec.howWeHelp ?? '').trim() || undefined,
    goodPoints: normalizeStringList(rec.goodPoints, 8),
    gapsAndCons: normalizeStringList(rec.gapsAndCons, 8),
    buyingSignals: normalizeStringList(rec.buyingSignals, 6),
    techAndPricingNotes: normalizeStringList(rec.techAndPricingNotes, 6),
    recommendedHook: String(rec.recommendedHook ?? '').trim(),
    objections: normalizeObjections(rec.objections),
    sources,
    researchedAt: new Date().toISOString(),
  };
}

export function normalizeOutreachSequence(raw: unknown): SalesOutreachTouch[] {
  const validChannels = new Set(['email', 'followup_1', 'followup_2', 'linkedin', 'call_script']);
  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).sequence)
      ? ((raw as Record<string, unknown>).sequence as unknown[])
      : [];

  const result: SalesOutreachTouch[] = [];
  arr.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const rec = item as Record<string, unknown>;
    const rawChannel = String(rec.channel ?? 'email').trim();
    const channel = (validChannels.has(rawChannel)
      ? rawChannel
      : idx === 0
        ? 'email'
        : idx === 1
          ? 'followup_1'
          : idx === 2
            ? 'followup_2'
            : idx === 3
              ? 'linkedin'
              : 'call_script') as SalesOutreachTouch['channel'];
    const body = String(rec.body ?? '').trim();
    if (!body) return;
    result.push({
      id: `touch_${idx + 1}_${Date.now()}`,
      channel,
      label: String(rec.label ?? `Touch ${idx + 1}`).trim(),
      dayOffset: Math.max(0, Math.min(60, Math.round(Number(rec.dayOffset ?? idx * 3) || 0))),
      subject: String(rec.subject ?? '').trim(),
      body,
    });
  });

  return result.slice(0, 6);
}

export function normalizeReplyAnalysis(
  raw: unknown,
  fallbackSubject = 'Following up on your reply',
): SalesReplyAnalysis {
  const rec = (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}) as Record<
    string,
    unknown
  >;
  const rawIntent = String(rec.intent ?? 'interested').trim().toLowerCase() as SalesReplyIntent;
  const intent: SalesReplyIntent = VALID_REPLY_INTENTS.has(rawIntent) ? rawIntent : 'interested';

  const rawTemp = String(rec.dealTemperature ?? '').trim().toLowerCase();
  const dealTemperature: 'hot' | 'warm' | 'cold' =
    rawTemp === 'hot' || rawTemp === 'warm' || rawTemp === 'cold'
      ? rawTemp
      : intent === 'hot_deal'
        ? 'hot'
        : intent === 'interested' || intent === 'question' || intent === 'referral'
          ? 'warm'
          : 'cold';

  const rawStage = String(rec.recommendedStage ?? '').trim().toLowerCase() as SalesStage;
  const recommendedStage: SalesStage = VALID_SALES_STAGES.has(rawStage)
    ? rawStage
    : intent === 'hot_deal'
      ? 'meeting'
      : intent === 'not_interested'
        ? 'lost'
        : 'replied';

  const confidenceRaw = Number(rec.confidence);
  const confidence = Number.isFinite(confidenceRaw)
    ? Math.max(1, Math.min(100, Math.round(confidenceRaw)))
    : 82;

  const subject = String(rec.suggestedSubject ?? '').trim() || fallbackSubject;
  return {
    intent,
    dealTemperature,
    confidence,
    summary: String(rec.summary ?? '').trim() || 'Prospect replied to outreach.',
    buyerNeeds: normalizeStringList(rec.buyerNeeds, 5),
    recommendedStage,
    nextBestAction:
      String(rec.nextBestAction ?? '').trim() || 'Send tailored reply with product link and next step.',
    suggestedSubject: subject.slice(0, 220),
    suggestedReplyBody: String(rec.suggestedReplyBody ?? '').trim(),
    analyzedAt: new Date().toISOString(),
  };
}

export function normalizeOfferFromSite(
  raw: unknown,
  siteUrl?: string,
): Partial<SalesOfferProfile> {
  const rec = (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}) as Record<
    string,
    unknown
  >;
  const urlCheck = siteUrl ? validatePublicWebsiteUrl(siteUrl) : null;
  const bookingRaw = String(rec.bookingLink ?? '').trim();
  const bookingCheck = bookingRaw ? validatePublicWebsiteUrl(bookingRaw) : null;

  return {
    productName: String(rec.productName ?? '').trim().slice(0, 160) || undefined,
    productUrl: urlCheck?.ok ? urlCheck.url : undefined,
    valueProposition: String(rec.valueProposition ?? '').trim().slice(0, 500) || undefined,
    targetIcp: String(rec.targetIcp ?? '').trim().slice(0, 300) || undefined,
    geography: String(rec.geography ?? '').trim().slice(0, 120) || undefined,
    pricePoint: String(rec.pricePoint ?? '').trim().slice(0, 120) || undefined,
    bookingLink: bookingCheck?.ok ? bookingCheck.url : urlCheck?.ok ? urlCheck.url : undefined,
  };
}

export interface MatchedGmailReplyResult {
  updatedLeads: SalesLead[];
  matchedLeadIds: string[];
  newInboundCount: number;
  unmatchedInboxMessages: GmailMessageSummary[];
}

/**
 * Matches fetched Gmail messages to CRM leads via threadId, exact contactEmail, or company domain.
 * Appends unseen messages to lead.emailHistory and marks inbound prospect replies cleanly.
 */
export function matchGmailMessagesToLeads(
  leads: SalesLead[],
  messages: GmailMessageSummary[],
  myEmail?: string,
): MatchedGmailReplyResult {
  const myClean = sanitizeEmailAddress(myEmail);
  const matchedLeadIds = new Set<string>();
  let newInboundCount = 0;
  const matchedMessageIds = new Set<string>();

  const updatedLeads = leads.map((lead) => {
    const leadEmail = sanitizeEmailAddress(lead.contactEmail);
    const allLeadEmails = new Set(
      [leadEmail, ...(lead.discoveredEmails ?? []).map((e) => sanitizeEmailAddress(e.email))].filter(
        Boolean,
      ),
    );
    const domainCheck = validatePublicWebsiteUrl(lead.websiteUrl);
    const leadDomain = domainCheck.ok ? domainCheck.domain : '';

    const knownThreadIds = new Set<string>(
      [
        lead.lastGmailThreadId,
        ...(lead.emailHistory ?? []).map((h) => h.gmailThreadId),
        ...lead.outreachSequence.map((t) => t.gmailThreadId),
      ].filter((id): id is string => Boolean(id)),
    );

    const existingMessageIds = new Set<string>(
      (lead.emailHistory ?? [])
        .map((h) => h.gmailMessageId)
        .filter((id): id is string => Boolean(id)),
    );

    const leadMatches = messages.filter((msg) => {
      if (knownThreadIds.has(msg.threadId)) return true;
      const fromEmail = extractSenderEmail(msg.from);
      const toEmail = extractSenderEmail(msg.to);
      if (fromEmail && allLeadEmails.has(fromEmail)) return true;
      if (toEmail && allLeadEmails.has(toEmail)) return true;
      if (
        leadDomain &&
        ((fromEmail && fromEmail.endsWith(`@${leadDomain}`)) ||
          (toEmail && toEmail.endsWith(`@${leadDomain}`)))
      ) {
        return true;
      }
      return false;
    });

    if (leadMatches.length === 0) return lead;

    const addedEntries: SalesEmailLogEntry[] = [];
    let latestThreadId = lead.lastGmailThreadId;
    let sawNewInbound = false;
    let discoveredSenderEmail = lead.contactEmail;

    for (const msg of leadMatches) {
      matchedMessageIds.add(msg.id);
      if (existingMessageIds.has(msg.id)) continue;
      existingMessageIds.add(msg.id);

      const fromEmail = extractSenderEmail(msg.from);
      const isOutbound = Boolean(msg.isSent) || (Boolean(myClean) && fromEmail === myClean);
      const direction: 'outbound' | 'inbound' = isOutbound ? 'outbound' : 'inbound';

      if (direction === 'inbound') {
        sawNewInbound = true;
        newInboundCount += 1;
        if (!discoveredSenderEmail && fromEmail) {
          discoveredSenderEmail = fromEmail;
        }
      }
      latestThreadId = msg.threadId || latestThreadId;

      addedEntries.push({
        id: `gmail_${msg.id}`,
        direction,
        from: msg.from,
        to: msg.to,
        subject: msg.subject,
        body: msg.bodyText || msg.snippet,
        snippet: msg.snippet,
        timestamp: msg.date ? new Date(msg.date).toISOString() : new Date().toISOString(),
        gmailMessageId: msg.id,
        gmailThreadId: msg.threadId,
        rfcMessageId: msg.rfcMessageId,
      });
    }

    if (addedEntries.length === 0) return lead;
    matchedLeadIds.add(lead.id);

    const mergedHistory = [...(lead.emailHistory ?? []), ...addedEntries].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
    );

    const nextStage: SalesStage =
      sawNewInbound && (lead.stage === 'new' || lead.stage === 'researched' || lead.stage === 'contacted' || lead.stage === 'followup')
        ? 'replied'
        : lead.stage;

    return {
      ...lead,
      contactEmail: discoveredSenderEmail,
      stage: nextStage,
      emailHistory: mergedHistory,
      lastGmailThreadId: latestThreadId,
      hasUnreadReply: lead.hasUnreadReply || sawNewInbound,
      updatedAt: new Date().toISOString(),
    };
  });

  const unmatchedInboxMessages = messages.filter(
    (msg) => !matchedMessageIds.has(msg.id) && !msg.isSent && extractSenderEmail(msg.from) !== myClean,
  );

  return {
    updatedLeads,
    matchedLeadIds: Array.from(matchedLeadIds),
    newInboundCount,
    unmatchedInboxMessages,
  };
}

/**
 * Ranks leads by deal quality: hot replies first, then warm replies/meetings, then high-fit researched prospects.
 */
export function rankGoodDeals(leads: SalesLead[]): SalesLead[] {
  const scoreLead = (lead: SalesLead): number => {
    let score = lead.fitScore || 0;
    if (lead.stage === 'won') score += 40;
    if (lead.stage === 'meeting') score += 85;
    if (lead.stage === 'replied') score += 60;
    if (lead.latestReplyAnalysis?.intent === 'hot_deal') score += 120;
    else if (lead.latestReplyAnalysis?.intent === 'interested') score += 75;
    else if (lead.latestReplyAnalysis?.intent === 'question') score += 50;
    else if (lead.latestReplyAnalysis?.intent === 'not_interested') score -= 120;
    if (lead.contactEmail) score += 15;
    if (lead.dossier) score += 10;
    if (lead.stage === 'lost') score -= 200;
    return score;
  };

  return [...leads]
    .filter((l) => l.stage !== 'lost')
    .sort((a, b) => scoreLead(b) - scoreLead(a));
}

export function computePipelineMetrics(leads: SalesLead[]): {
  total: number;
  emailsFound: number;
  researched: number;
  activeOutreach: number;
  replied: number;
  hotDeals: number;
  meetings: number;
  won: number;
  avgFitScore: number;
} {
  const total = leads.length;
  const emailsFound = leads.filter((l) => Boolean(l.contactEmail)).length;
  const researched = leads.filter((l) => Boolean(l.dossier)).length;
  const activeOutreach = leads.filter(
    (l) => l.stage === 'contacted' || l.stage === 'followup',
  ).length;
  const replied = leads.filter(
    (l) => l.stage === 'replied' || (l.emailHistory ?? []).some((e) => e.direction === 'inbound'),
  ).length;
  const hotDeals = leads.filter(
    (l) =>
      l.stage === 'meeting' ||
      l.stage === 'won' ||
      l.latestReplyAnalysis?.dealTemperature === 'hot' ||
      (l.fitScore >= 85 && Boolean(l.contactEmail) && l.stage !== 'lost'),
  ).length;
  const meetings = leads.filter((l) => l.stage === 'meeting').length;
  const won = leads.filter((l) => l.stage === 'won').length;
  const avgFitScore =
    total > 0 ? Math.round(leads.reduce((sum, l) => sum + (l.fitScore || 0), 0) / total) : 0;
  return {
    total,
    emailsFound,
    researched,
    activeOutreach,
    replied,
    hotDeals,
    meetings,
    won,
    avgFitScore,
  };
}

export function mergeDiscoveredLeads(
  existing: SalesLead[],
  incoming: Array<Omit<SalesLead, 'id' | 'stage' | 'notes' | 'outreachSequence' | 'createdAt' | 'updatedAt'>>,
): { nextLeads: SalesLead[]; addedCount: number } {
  const seenDomains = new Set(
    existing.map((l) => {
      const check = validatePublicWebsiteUrl(l.websiteUrl);
      return check.ok ? check.domain : l.companyName.toLowerCase();
    }),
  );

  const now = new Date().toISOString();
  const added: SalesLead[] = [];

  for (const item of incoming) {
    const urlCheck = validatePublicWebsiteUrl(item.websiteUrl);
    if (!urlCheck.ok) continue;
    if (seenDomains.has(urlCheck.domain)) continue;
    seenDomains.add(urlCheck.domain);

    const cleanPrimary = sanitizeEmailAddress(item.contactEmail) || item.discoveredEmails?.[0]?.email || undefined;

    added.push({
      id: `lead_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      companyName: item.companyName.trim().slice(0, 120),
      websiteUrl: urlCheck.url,
      industry: (item.industry || 'Software / Technology').trim().slice(0, 80),
      location: (item.location || 'Global').trim().slice(0, 80),
      stage: 'new',
      fitScore: Math.max(1, Math.min(100, Math.round(Number(item.fitScore) || 70))),
      estimatedDealValue: item.estimatedDealValue?.trim().slice(0, 60) || undefined,
      contactName: item.contactName?.trim().slice(0, 80),
      contactRole: item.contactRole?.trim().slice(0, 80),
      contactEmail: cleanPrimary,
      discoveredEmails: item.discoveredEmails ?? (cleanPrimary ? [{
        email: cleanPrimary,
        sourceUrl: item.contactPageUrl || urlCheck.url,
        sourceType: 'search',
        confidence: 'medium',
      }] : []),
      contactPageUrl:
        item.contactPageUrl && validatePublicWebsiteUrl(item.contactPageUrl).ok
          ? (validatePublicWebsiteUrl(item.contactPageUrl) as { ok: true; url: string }).url
          : undefined,
      buyingSignalSummary: item.buyingSignalSummary.trim().slice(0, 400),
      notes: '',
      outreachSequence: [],
      emailHistory: [],
      sources: item.sources ?? [],
      createdAt: now,
      updatedAt: now,
    });
  }

  return {
    nextLeads: [...added, ...existing],
    addedCount: added.length,
  };
}

export interface IndustrySalesPlaybook {
  id: string;
  label: string;
  targetPersonas: string;
  buyingTriggers: string;
  searchTemplate: string;
}

export const INDUSTRY_SALES_PLAYBOOKS: IndustrySalesPlaybook[] = [
  {
    id: 'any',
    label: 'All Industries (Custom)',
    targetPersonas: 'Founder, CEO, Head of Operations, VP Growth',
    buyingTriggers: 'Hiring growth, new product launch, manual bottlenecks, cost optimization',
    searchTemplate: '',
  },
  {
    id: 'saas',
    label: 'B2B SaaS & Software',
    targetPersonas: 'CTO, VP Engineering, Head of Growth, CEO',
    buyingTriggers: 'Series A/B funding, enterprise expansion, scaling engineering or outbound',
    searchTemplate: 'Growing B2B SaaS companies (20-250 employees) hiring engineering or sales leaders',
  },
  {
    id: 'healthcare',
    label: 'Healthcare, Clinics & MedTech',
    targetPersonas: 'Medical Director, Practice Manager, COO, Head of Patient Ops',
    buyingTriggers: 'Multi-location clinic expansion, patient intake delays, compliance automation',
    searchTemplate: 'Multi-location healthcare clinics and medical practices scaling patient operations',
  },
  {
    id: 'manufacturing',
    label: 'Manufacturing & Industrial',
    targetPersonas: 'Plant Director, VP Supply Chain, Operations Head, Procurement Director',
    buyingTriggers: 'Supply chain digitization, factory automation, vendor lead-time pressure',
    searchTemplate: 'Mid-market industrial manufacturers and precision engineering firms modernizing operations',
  },
  {
    id: 'ecommerce',
    label: 'E-Commerce, Retail & D2C',
    targetPersonas: 'Founder, Head of E-Commerce, CMO, COO',
    buyingTriggers: 'High cart abandonment, rising ad CAC, multi-channel fulfillment scaling',
    searchTemplate: 'Fast-growing D2C e-commerce brands and specialty retailers optimizing conversion and ops',
  },
  {
    id: 'fintech',
    label: 'Financial Services, FinTech & Accounting',
    targetPersonas: 'CFO, Managing Partner, Head of Compliance, VP Operations',
    buyingTriggers: 'Audit readiness, client onboarding friction, regulatory reporting overhead',
    searchTemplate: 'Mid-sized financial advisory firms, accounting practices, and FinTech companies',
  },
  {
    id: 'realestate',
    label: 'Real Estate & Construction',
    targetPersonas: 'Managing Partner, Brokerage Principal, VP Development, Project Director',
    buyingTriggers: 'New property developments, lead response lag, contractor coordination delays',
    searchTemplate: 'Commercial real estate brokerages and construction firms managing active developments',
  },
  {
    id: 'logistics',
    label: 'Logistics, Freight & Supply Chain',
    targetPersonas: 'VP Operations, Fleet Director, Supply Chain Manager, Founder',
    buyingTriggers: 'Route inefficiency, manual dispatch & invoicing, cross-border freight growth',
    searchTemplate: 'Regional 3PL logistics providers, freight forwarders, and fleet operators',
  },
  {
    id: 'agencies',
    label: 'Agencies, Legal & Consulting',
    targetPersonas: 'Managing Partner, Agency Owner, Client Services Director',
    buyingTriggers: 'Margin pressure, manual client reporting, scaling retainer delivery',
    searchTemplate: 'Digital agencies, B2B consulting firms, and boutique law practices (15-150 staff)',
  },
  {
    id: 'hospitality',
    label: 'Hospitality, Travel & Food',
    targetPersonas: 'General Manager, Revenue Director, Operations VP, Founder',
    buyingTriggers: 'Direct booking growth, multi-site staffing efficiency, guest experience gaps',
    searchTemplate: 'Boutique hotel groups, restaurant chains, and corporate travel operators',
  },
  {
    id: 'energy',
    label: 'Energy, Solar & CleanTech',
    targetPersonas: 'Commercial Director, VP Projects, Head of Business Development',
    buyingTriggers: 'Commercial installations pipeline, utility incentives, site operations scaling',
    searchTemplate: 'Commercial solar installers, EV charging operators, and CleanTech companies',
  },
];

export const STAGE_WIN_PROBABILITY: Record<SalesStage, number> = {
  new: 0.05,
  researched: 0.1,
  contacted: 0.15,
  replied: 0.35,
  followup: 0.3,
  meeting: 0.6,
  won: 1,
  lost: 0,
};

/**
 * Parses human-entered deal value strings like "$2,400/mo", "15k/yr", "$500-$1,500", "₹45,000"
 * into a normalized numeric estimate for pipeline forecasting.
 */
export function parseDealValueEstimate(raw?: string): { amount: number; currency: string } {
  const text = (raw ?? '').trim();
  if (!text) return { amount: 0, currency: '$' };
  const currency = text.includes('₹') || /\binr\b/i.test(text)
    ? '₹'
    : text.includes('€') || /\beur\b/i.test(text)
      ? '€'
      : text.includes('£') || /\bgbp\b/i.test(text)
        ? '£'
        : '$';

  const matches = Array.from(text.matchAll(/(\d+(?:,\d{3})*(?:\.\d+)?)\s*([kKmM])?/g));
  if (matches.length === 0) return { amount: 0, currency };

  const values = matches
    .map((m) => {
      const base = Number(m[1].replace(/,/g, ''));
      if (!Number.isFinite(base)) return 0;
      const suffix = (m[2] ?? '').toLowerCase();
      if (suffix === 'k') return base * 1_000;
      if (suffix === 'm') return base * 1_000_000;
      return base;
    })
    .filter((v) => v > 0);

  if (values.length === 0) return { amount: 0, currency };
  // If a range like "$500-$1,500" is given, use midpoint
  const avg =
    values.length >= 2
      ? Math.round((values[0] + values[1]) / 2)
      : Math.round(values[0]);
  return { amount: avg, currency };
}

export interface RevenueForecastSummary {
  totalPipelineValue: number;
  weightedForecastValue: number;
  closedWonValue: number;
  currency: string;
  pricedDealCount: number;
}

export function computeRevenueForecast(leads: SalesLead[]): RevenueForecastSummary {
  let totalPipelineValue = 0;
  let weightedForecastValue = 0;
  let closedWonValue = 0;
  let pricedDealCount = 0;
  const currencyCounts = new Map<string, number>();

  for (const lead of leads) {
    if (lead.stage === 'lost') continue;
    const parsed = parseDealValueEstimate(lead.estimatedDealValue);
    if (parsed.amount <= 0) continue;
    pricedDealCount += 1;
    currencyCounts.set(parsed.currency, (currencyCounts.get(parsed.currency) ?? 0) + 1);
    const prob = STAGE_WIN_PROBABILITY[lead.stage] ?? 0.1;
    if (lead.stage === 'won') {
      closedWonValue += parsed.amount;
    } else {
      totalPipelineValue += parsed.amount;
    }
    weightedForecastValue += Math.round(parsed.amount * prob);
  }

  let primaryCurrency = '$';
  let maxCount = 0;
  for (const [curr, count] of currencyCounts.entries()) {
    if (count > maxCount) {
      maxCount = count;
      primaryCurrency = curr;
    }
  }

  return {
    totalPipelineValue,
    weightedForecastValue,
    closedWonValue,
    currency: primaryCurrency,
    pricedDealCount,
  };
}

export interface VeteranNextAction {
  id: string;
  leadId: string;
  companyName: string;
  priority: 'urgent' | 'high' | 'normal';
  category: 'reply' | 'followup' | 'proposal' | 'outreach' | 'research' | 'email';
  title: string;
  detail: string;
  targetTab: 'research' | 'outreach' | 'closing' | 'replies';
}

/**
 * Generates a prioritized daily execution queue like a 50-year veteran VP of Sales:
 * 1. Respond to Hot Deals / unread buyer replies immediately
 * 2. Advance Meeting Booked deals with a Proposal & Mutual Action Plan
 * 3. Execute due or overdue follow-ups
 * 4. Contact researched leads that already have a business email
 * 5. Extract missing business emails & run account research
 */
export function computeVeteranNextActions(
  leads: SalesLead[],
  todayIso = new Date().toISOString().slice(0, 10),
): VeteranNextAction[] {
  const actions: VeteranNextAction[] = [];

  for (const lead of leads) {
    if (lead.stage === 'won' || lead.stage === 'lost') continue;

    if (lead.hasUnreadReply || lead.latestReplyAnalysis?.intent === 'hot_deal') {
      actions.push({
        id: `act_reply_${lead.id}`,
        leadId: lead.id,
        companyName: lead.companyName,
        priority: 'urgent',
        category: 'reply',
        title: `Reply immediately to ${lead.companyName}`,
        detail:
          lead.latestReplyAnalysis?.nextBestAction ||
          'Hot buyer reply waiting in Gmail thread — respond while intent is peak.',
        targetTab: 'replies',
      });
      continue;
    }

    if (lead.stage === 'meeting' && !lead.proposal) {
      actions.push({
        id: `act_prop_${lead.id}`,
        leadId: lead.id,
        companyName: lead.companyName,
        priority: 'urgent',
        category: 'proposal',
        title: `Build Proposal & Mutual Action Plan for ${lead.companyName}`,
        detail: 'Lead is in Meeting stage — lock in ROI case, pricing tiers, and close dates.',
        targetTab: 'closing',
      });
      continue;
    }

    if (lead.nextFollowUpDate && lead.nextFollowUpDate <= todayIso) {
      actions.push({
        id: `act_fup_${lead.id}`,
        leadId: lead.id,
        companyName: lead.companyName,
        priority: 'high',
        category: 'followup',
        title: `Follow up with ${lead.companyName} (due ${lead.nextFollowUpDate})`,
        detail: lead.contactEmail
          ? `Send value-add follow-up to ${lead.contactEmail} to keep momentum alive.`
          : 'Follow-up date reached — find email or send next touch.',
        targetTab: 'outreach',
      });
      continue;
    }

    if (lead.contactEmail && (lead.stage === 'new' || lead.stage === 'researched')) {
      actions.push({
        id: `act_out_${lead.id}`,
        leadId: lead.id,
        companyName: lead.companyName,
        priority: 'high',
        category: 'outreach',
        title: `Send first personalized pitch to ${lead.companyName}`,
        detail: `Verified email ready (${lead.contactEmail}) — launch Touch 1 outreach.`,
        targetTab: 'outreach',
      });
      continue;
    }

    if (!lead.contactEmail) {
      actions.push({
        id: `act_email_${lead.id}`,
        leadId: lead.id,
        companyName: lead.companyName,
        priority: 'normal',
        category: 'email',
        title: `Find business email for ${lead.companyName}`,
        detail: `Crawl ${lead.websiteUrl} contact pages or add decision-maker email.`,
        targetTab: 'research',
      });
      continue;
    }

    if (!lead.qualification) {
      actions.push({
        id: `act_qual_${lead.id}`,
        leadId: lead.id,
        companyName: lead.companyName,
        priority: 'normal',
        category: 'research',
        title: `Run MEDDIC/BANT deal qualification on ${lead.companyName}`,
        detail: 'Score budget, authority, need, timeline, and deal risks before forecasting.',
        targetTab: 'closing',
      });
    }
  }

  const weight = { urgent: 3, high: 2, normal: 1 };
  return actions.sort((a, b) => weight[b.priority] - weight[a.priority]).slice(0, 10);
}

export function normalizeQualificationScorecard(raw: unknown): SalesQualificationScorecard {
  const rec = (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}) as Record<
    string,
    unknown
  >;
  const scoreRaw = Number(rec.overallScore);
  const overallScore = Number.isFinite(scoreRaw)
    ? Math.max(1, Math.min(100, Math.round(scoreRaw)))
    : 72;
  const rawVerdict = String(rec.verdict ?? '').trim().toLowerCase();
  const verdict: SalesQualificationScorecard['verdict'] =
    rawVerdict === 'pursue_now' || rawVerdict === 'nurture' || rawVerdict === 'disqualify'
      ? rawVerdict
      : overallScore >= 70
        ? 'pursue_now'
        : overallScore >= 45
          ? 'nurture'
          : 'disqualify';

  return {
    overallScore,
    verdict,
    painAndNeed: String(rec.painAndNeed ?? '').trim() || 'Operational friction identified on company site.',
    economicBuyer: String(rec.economicBuyer ?? '').trim() || 'Founder / Department VP',
    budgetAndRoi: String(rec.budgetAndRoi ?? '').trim() || 'Aligned with standard mid-market ROI payback.',
    timelineAndUrgency: String(rec.timelineAndUrgency ?? '').trim() || '30–60 day evaluation window.',
    championPath: String(rec.championPath ?? '').trim() || 'Start with operational lead who feels daily pain.',
    competitiveLandscape: String(rec.competitiveLandscape ?? '').trim() || 'Manual workflows or legacy tooling.',
    riskFlags: normalizeStringList(rec.riskFlags, 5),
    recommendedClosingMove:
      String(rec.recommendedClosingMove ?? '').trim() ||
      'Book a 15-minute diagnostic call to confirm pain and quantify ROI.',
    qualifiedAt: new Date().toISOString(),
  };
}

export function normalizeProposalDoc(raw: unknown, fallbackCompany = 'Prospect'): SalesProposalDoc {
  const rec = (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}) as Record<
    string,
    unknown
  >;
  const rawOptions = Array.isArray(rec.pricingOptions) ? rec.pricingOptions : [];
  const pricingOptions = rawOptions
    .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
    .map((o) => ({
      tierName: String(o.tierName ?? 'Standard Plan').trim().slice(0, 80),
      price: String(o.price ?? 'Custom').trim().slice(0, 80),
      deliverables: normalizeStringList(o.deliverables, 6),
    }))
    .filter((o) => o.tierName && o.deliverables.length > 0)
    .slice(0, 3);

  const rawMap = Array.isArray(rec.mutualActionPlan) ? rec.mutualActionPlan : [];
  const mutualActionPlan: SalesMutualActionStep[] = rawMap
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .map((s) => {
      const ownerRaw = String(s.owner ?? 'Joint').trim();
      const owner: SalesMutualActionStep['owner'] =
        ownerRaw === 'Seller' || ownerRaw === 'Buyer' ? ownerRaw : 'Joint';
      return {
        step: String(s.step ?? '').trim().slice(0, 180),
        owner,
        targetWindow: String(s.targetWindow ?? 'Week 1').trim().slice(0, 40),
        completed: Boolean(s.completed),
      };
    })
    .filter((s) => s.step.length > 0)
    .slice(0, 8);

  return {
    title:
      String(rec.title ?? '').trim().slice(0, 160) ||
      `Executive Growth & ROI Proposal for ${fallbackCompany}`,
    executiveSummary:
      String(rec.executiveSummary ?? '').trim() ||
      `Tailored implementation plan showing how our solution drives measurable ROI for ${fallbackCompany}.`,
    costOfInaction:
      String(rec.costOfInaction ?? '').trim() ||
      'Continuing with manual workflows compounds operational drag and missed revenue every quarter.',
    proposedSolution:
      String(rec.proposedSolution ?? '').trim() ||
      'Phased rollout aligned with your team workflow and measurable KPI milestones.',
    pricingOptions,
    expectedRoi:
      String(rec.expectedRoi ?? '').trim() || 'Target payback within 60–90 days of deployment.',
    implementationTimeline:
      String(rec.implementationTimeline ?? '').trim() || 'Week 1 Onboarding → Week 2 Live Pilot → Week 4 Full Rollout.',
    mutualActionPlan,
    negotiationGuardrails: normalizeStringList(rec.negotiationGuardrails, 6),
    closingEmailSubject:
      String(rec.closingEmailSubject ?? '').trim().slice(0, 180) ||
      `Proposal & rollout plan for ${fallbackCompany}`,
    closingEmailBody: String(rec.closingEmailBody ?? '').trim(),
    generatedAt: new Date().toISOString(),
  };
}

export function normalizeCallPlaybook(raw: unknown): SalesCallPlaybook {
  const rec = (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}) as Record<
    string,
    unknown
  >;
  return {
    callObjective:
      String(rec.callObjective ?? '').trim() ||
      'Uncover quantified pain, confirm decision process, and lock next step.',
    permissionOpener:
      String(rec.permissionOpener ?? '').trim() ||
      'Thanks for making time today — mind if I take 30 seconds to share why I reached out and see if it is even relevant?',
    discoveryQuestions: normalizeStringList(rec.discoveryQuestions, 8),
    valueProofPoints: normalizeStringList(rec.valueProofPoints, 5),
    demoTalkTrack: normalizeStringList(rec.demoTalkTrack, 6),
    trialCloseQuestions: normalizeStringList(rec.trialCloseQuestions, 5),
    nextStepLockIn:
      String(rec.nextStepLockIn ?? '').trim() ||
      'Before we wrap, let us put 15 minutes on the calendar next week with the economic buyer to review the proposal.',
    generatedAt: new Date().toISOString(),
  };
}

export function formatProposalAsMarkdown(proposal: SalesProposalDoc, companyName: string): string {
  const lines: string[] = [
    `# ${proposal.title}`,
    `**Prepared for:** ${companyName}`,
    '',
    '## Executive Summary',
    proposal.executiveSummary,
    '',
    '## Cost of Inaction',
    proposal.costOfInaction,
    '',
    '## Proposed Solution',
    proposal.proposedSolution,
    '',
    '## Expected ROI & Payback',
    proposal.expectedRoi,
    '',
    '## Implementation Timeline',
    proposal.implementationTimeline,
  ];
  if (proposal.pricingOptions.length > 0) {
    lines.push('', '## Investment Options');
    for (const opt of proposal.pricingOptions) {
      lines.push(`### ${opt.tierName} — ${opt.price}`);
      for (const d of opt.deliverables) {
        lines.push(`- ${d}`);
      }
    }
  }
  if (proposal.mutualActionPlan.length > 0) {
    lines.push('', '## Mutual Action Plan');
    for (const item of proposal.mutualActionPlan) {
      lines.push(`- [${item.completed ? 'x' : ' '}] **${item.targetWindow}** (${item.owner}): ${item.step}`);
    }
  }
  return lines.join('\n');
}
