import type {
  CitationLink,
  SalesLead,
  SalesObjectionCounter,
  SalesOfferProfile,
  SalesOutreachTouch,
  SalesResearchDossier,
  SalesStage,
} from './types.ts';

export const SALES_STAGES: Array<{ id: SalesStage; label: string }> = [
  { id: 'new', label: 'New Lead' },
  { id: 'researched', label: 'Researched' },
  { id: 'contacted', label: 'Contacted' },
  { id: 'followup', label: 'Follow-Up' },
  { id: 'meeting', label: 'Meeting Booked' },
  { id: 'won', label: 'Closed Won' },
  { id: 'lost', label: 'Disqualified' },
];

export const DEFAULT_SALES_OFFER: SalesOfferProfile = {
  productName: 'Kova Autonomous AI Engineering & Ops Suite',
  valueProposition:
    'Cuts software delivery, QA defect resolution, and manual research cycles by 60% with grounded AI agents and local LLM privacy.',
  targetIcp: 'B2B SaaS, fintech, and IT engineering teams (15–300 employees) scaling fast',
  geography: 'India, US & Europe',
  pricePoint: '₹25,000–₹1,20,000 / month',
  senderName: 'Prasad',
  senderRole: 'Founder',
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
 * Sanitizes an email recipient string before constructing mailto: or Gmail compose links.
 */
export function sanitizeEmailAddress(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || trimmed.length > 254) return '';
  if (!/^[^\s@<>",;()]+@[^\s@<>",;()]+\.[^\s@<>",;()]{2,}$/.test(trimmed)) {
    return '';
  }
  return trimmed;
}

/**
 * Builds a pre-filled Gmail Web Compose URL (safe for 1-click outreach with zero extra OAuth scopes).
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
 * Builds a RFC-safe mailto: URI for Outlook, Apple Mail, or Windows Mail.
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
 * Exports CRM leads with pros/cons research notes into an Excel/HubSpot-ready CSV string.
 */
export function exportSalesLeadsToCsv(leads: SalesLead[]): string {
  const headers = [
    'Company',
    'Website',
    'Industry',
    'Location',
    'Stage',
    'Fit Score',
    'Contact Email',
    'Contact Page',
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
    lead.contactEmail ?? '',
    lead.contactPageUrl ?? '',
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

export function computePipelineMetrics(leads: SalesLead[]): {
  total: number;
  researched: number;
  activeOutreach: number;
  meetings: number;
  won: number;
  avgFitScore: number;
} {
  const total = leads.length;
  const researched = leads.filter((l) => Boolean(l.dossier)).length;
  const activeOutreach = leads.filter(
    (l) => l.stage === 'contacted' || l.stage === 'followup',
  ).length;
  const meetings = leads.filter((l) => l.stage === 'meeting').length;
  const won = leads.filter((l) => l.stage === 'won').length;
  const avgFitScore =
    total > 0 ? Math.round(leads.reduce((sum, l) => sum + (l.fitScore || 0), 0) / total) : 0;
  return { total, researched, activeOutreach, meetings, won, avgFitScore };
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

    added.push({
      id: `lead_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      companyName: item.companyName.trim().slice(0, 120),
      websiteUrl: urlCheck.url,
      industry: (item.industry || 'Software / Technology').trim().slice(0, 80),
      location: (item.location || 'Global').trim().slice(0, 80),
      stage: 'new',
      fitScore: Math.max(1, Math.min(100, Math.round(Number(item.fitScore) || 70))),
      contactName: item.contactName?.trim().slice(0, 80),
      contactRole: item.contactRole?.trim().slice(0, 80),
      contactEmail: sanitizeEmailAddress(item.contactEmail) || undefined,
      contactPageUrl:
        item.contactPageUrl && validatePublicWebsiteUrl(item.contactPageUrl).ok
          ? (validatePublicWebsiteUrl(item.contactPageUrl) as { ok: true; url: string }).url
          : undefined,
      buyingSignalSummary: item.buyingSignalSummary.trim().slice(0, 400),
      notes: '',
      outreachSequence: [],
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
