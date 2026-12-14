/**
 * Unified Sales OS Engine — distills the top 10 open-source AI Sales Agent ecosystems
 * (OpenClaw, Firecrawl, Mem0, Twenty, CrewAI, Cal.com, LangGraph, Activepieces, E2B, Lago)
 * into pure, deterministic, zero-eval TypeScript primitives usable in browser and server.
 */

import { evaluateExpression } from './safeMath.ts';
import type { SalesLead, SalesOfferProfile, SalesStage } from './types.ts';

// ---------------------------------------------------------------------------
// 1. Firecrawl-Style Clean HTML -> LLM-Ready Markdown Converter
// ---------------------------------------------------------------------------

export interface FirecrawlPageResult {
  url: string;
  title: string;
  markdown: string;
  wordCount: number;
  headings: string[];
  pricingSignals: string[];
  contactLinks: string[];
  pagesCrawled: string[];
  crawledAt: string;
}

function decodeBasicEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#8377;|&\#x20b9;/gi, '₹');
}

export function convertHtmlToCleanMarkdown(html: string, baseUrl: string): {
  title: string;
  markdown: string;
  wordCount: number;
  headings: string[];
  pricingSignals: string[];
  contactLinks: string[];
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch
    ? decodeBasicEntities(titleMatch[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 180)
    : baseUrl;

  // Strip noisy non-content elements first
  let body = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');

  // Extract headings
  const headings: string[] = [];
  const headingRe = /<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
  let hm: RegExpExecArray | null;
  while ((hm = headingRe.exec(body)) !== null && headings.length < 24) {
    const txt = decodeBasicEntities(hm[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    if (txt.length >= 2 && txt.length <= 160) headings.push(txt);
  }

  // Extract contact/partnership/pricing links
  const contactLinksSet = new Set<string>();
  const linkRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let lm: RegExpExecArray | null;
  while ((lm = linkRe.exec(body)) !== null && contactLinksSet.size < 20) {
    const href = lm[1].trim();
    const label = decodeBasicEntities(lm[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    if (
      /contact|partner|affiliate|pricing|about|dealer|wholesale|b2b|mailto:/i.test(`${href} ${label}`)
    ) {
      try {
        const resolved = href.startsWith('mailto:') ? href : new URL(href, baseUrl).toString();
        contactLinksSet.add(label ? `${label}: ${resolved}` : resolved);
      } catch {
        // ignore invalid href
      }
    }
  }

  // Convert structural HTML to Markdown
  body = body
    .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
    .replace(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
    .replace(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n')
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
    .replace(/<\/(p|div|section|article|tr|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const lines = decodeBasicEntities(body)
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter((l) => l.length > 1);

  // Deduplicate adjacent identical boilerplate lines
  const deduped: string[] = [];
  for (const line of lines) {
    if (deduped[deduped.length - 1] !== line) {
      deduped.push(line);
    }
    if (deduped.length >= 220) break;
  }

  const markdown = [`# ${title}`, `Source: ${baseUrl}`, '', ...deduped].join('\n').slice(0, 12_000);
  const words = markdown.split(/\s+/).filter(Boolean);

  // Extract pricing signals (₹ / Rs. / $ / % off)
  const pricingSignals = Array.from(
    new Set(
      (markdown.match(/(?:₹|Rs\.?\s?|INR\s?|\$)\s?[0-9,]+(?:\.[0-9]{1,2})?(?:\s*\/?\s*(?:mo|month|yr|year))?|\b\d{1,2}%\s*off\b/gi) ?? [])
        .map((m) => m.replace(/\s+/g, ' ').trim()),
    ),
  ).slice(0, 12);

  return {
    title,
    markdown,
    wordCount: words.length,
    headings,
    pricingSignals,
    contactLinks: Array.from(contactLinksSet),
  };
}

// ---------------------------------------------------------------------------
// 2. Mem0-Style Per-Prospect Persistent Sales Memory Layer
// ---------------------------------------------------------------------------

export type SalesMemoryKind =
  | 'preference'
  | 'objection'
  | 'past_pitch'
  | 'decision_maker'
  | 'budget_signal';

export interface SalesProspectMemory {
  id: string;
  leadId: string;
  companyName: string;
  kind: SalesMemoryKind;
  fact: string;
  source: 'manual' | 'firecrawl' | 'crew' | 'reply';
  salience: number; // 1..10
  createdAt: string;
}

export function searchProspectMemories(
  memories: SalesProspectMemory[],
  leadId: string,
  query?: string,
  limit = 6,
): SalesProspectMemory[] {
  const scoped = memories.filter((m) => m.leadId === leadId || m.leadId === 'global');
  if (!query?.trim()) {
    return [...scoped]
      .sort((a, b) => b.salience - a.salience || b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }
  const tokens = query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3);

  return scoped
    .map((m) => {
      const hay = `${m.kind} ${m.fact} ${m.companyName}`.toLowerCase();
      let hits = 0;
      for (const t of tokens) {
        if (hay.includes(t)) hits += 1;
      }
      const score = hits * 3 + m.salience * 0.4 + (m.leadId === leadId ? 2 : 0);
      return { m, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.m);
}

// ---------------------------------------------------------------------------
// 3. CrewAI + LangGraph Stateful 4-Agent SDR Squad
// ---------------------------------------------------------------------------

export type CrewAgentRole = 'researcher' | 'qualifier' | 'copywriter' | 'qa_critic';

export type QualificationRoute = 'HOT_DIRECT_PITCH' | 'WARM_VALUE_NURTURE' | 'TRAFFIC_FIRST_PLAYBOOK';

export interface CrewAgentStepResult {
  role: CrewAgentRole;
  agentName: string;
  status: 'completed' | 'error';
  durationMs: number;
  summary: string;
  output: string;
  engineUsed: string;
}

export interface CrewSquadRunResult {
  runId: string;
  leadId: string;
  companyName: string;
  route: QualificationRoute;
  qaScore: number; // 0..100
  emailSubject: string;
  emailBody: string;
  whatsappDraft: string;
  steps: CrewAgentStepResult[];
  createdAt: string;
}

/**
 * Deterministic LangGraph-style qualification state router.
 */
export function routeLeadQualificationState(params: {
  lead: SalesLead;
  memories: SalesProspectMemory[];
}): {
  route: QualificationRoute;
  score: number;
  reasons: string[];
} {
  const { lead, memories } = params;
  const reasons: string[] = [];
  let score = Math.min(Math.max(lead.fitScore || 60, 0), 100);

  if (lead.contactEmail) {
    score = Math.min(100, score + 10);
    reasons.push(`Verified business email (${lead.contactEmail})`);
  } else {
    score = Math.max(20, score - 15);
    reasons.push('No verified email yet — crawl or use LinkedIn/WhatsApp');
  }

  const hay = `${lead.companyName} ${lead.industry} ${lead.websiteUrl} ${lead.buyingSignalSummary || ''}`.toLowerCase();
  const isGlobalConglomerate =
    /\b(apple|samsung|sony|bose|jbl|logitech|beats|jabra|anker\s*solix|microsoft|amazon)\b/i.test(hay);

  if (isGlobalConglomerate) {
    reasons.push('Large global brand — affiliate portals typically require high site traffic first');
    return { route: 'TRAFFIC_FIRST_PLAYBOOK', score: Math.min(score, 58), reasons };
  }

  const leadMems = memories.filter((m) => m.leadId === lead.id);
  if (leadMems.some((m) => m.kind === 'budget_signal' || m.kind === 'decision_maker')) {
    score = Math.min(100, score + 8);
    reasons.push('Mem0 holds decision-maker or budget context');
  }

  if (score >= 72 && lead.contactEmail) {
    reasons.push('High-fit brand with direct contact channel — ready for immediate outreach');
    return { route: 'HOT_DIRECT_PITCH', score, reasons };
  }

  reasons.push('Medium fit or missing contact — use soft value-first nurture & social touchpoint');
  return { route: 'WARM_VALUE_NURTURE', score, reasons };
}

/**
 * Deterministic QA Critic that scores an outreach email draft (0..100) for deliverability & conversion.
 */
export function auditSalesDraftQuality(subject: string, body: string): {
  score: number;
  wordCount: number;
  warnings: string[];
  strengths: string[];
} {
  const warnings: string[] = [];
  const strengths: string[] = [];
  let score = 84;

  const cleanSub = subject.trim();
  const cleanBody = body.trim();
  const words = cleanBody.split(/\s+/).filter(Boolean);
  const wordCount = words.length;

  if (cleanSub.length >= 12 && cleanSub.length <= 68) {
    score += 6;
    strengths.push('Subject length fits mobile inbox preview');
  } else {
    score -= 8;
    warnings.push(cleanSub.length < 12 ? 'Subject is too short' : 'Subject may truncate on mobile (>68 chars)');
  }

  if (wordCount >= 55 && wordCount <= 155) {
    score += 6;
    strengths.push(`Concise body (${wordCount} words)`);
  } else if (wordCount > 180) {
    score -= 12;
    warnings.push(`Draft is long (${wordCount} words) — trim under 150 words for higher reply rate`);
  } else if (wordCount < 40) {
    score -= 10;
    warnings.push('Draft is very short — include clear mutual value');
  }

  const spamHits = cleanBody.match(/\b(100% free|act now|guaranteed|buy now|limited time|urgent!!!)\b/gi);
  if (spamHits && spamHits.length > 0) {
    score -= 14;
    warnings.push(`Remove spam-trigger phrasing: ${Array.from(new Set(spamHits)).join(', ')}`);
  } else {
    strengths.push('Clean deliverability (no spam trigger words)');
  }

  if (/\?/.test(cleanBody)) {
    score += 4;
    strengths.push('Ends with a low-friction question CTA');
  } else {
    score -= 6;
    warnings.push('Add a clear 1-line question CTA to invite a reply');
  }

  return {
    score: Math.min(100, Math.max(25, score)),
    wordCount,
    warnings,
    strengths,
  };
}

// ---------------------------------------------------------------------------
// 4. OpenClaw-Style Omnichannel Composer (WhatsApp / LinkedIn / SMS / Slack)
// ---------------------------------------------------------------------------

export type OmnichannelType = 'whatsapp' | 'linkedin' | 'sms' | 'slack';

export function buildWhatsAppDeepLink(phoneRaw: string, message: string): string {
  const digits = phoneRaw.replace(/[^\d]/g, '');
  const encoded = encodeURIComponent(message.trim());
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function buildOmnichannelMessage(params: {
  channel: OmnichannelType;
  lead: SalesLead;
  offer: SalesOfferProfile;
  bookingLink?: string;
  memoryHint?: string;
}): string {
  const sender = params.offer.senderName?.trim() || 'Prasad';
  const rawProd = params.offer.productName?.trim() || '';
  const company =
    rawProd && !/^your product or service$/i.test(rawProd) ? rawProd : 'BharatBazaro.com';
  const contact = params.lead.contactName?.trim() || `${params.lead.companyName} team`;
  const bookLine = params.bookingLink?.trim()
    ? `Happy to jump on a quick 15-min call here: ${params.bookingLink.trim()}`
    : 'Would you like me to share our feature slot details?';
  const memLine = params.memoryHint?.trim() ? ` (${params.memoryHint.trim()})` : '';

  switch (params.channel) {
    case 'whatsapp':
      return `Hi ${contact}, this is ${sender} from ${company}. We're curating a verified deals & buying guide featuring ${params.lead.companyName}${memLine} with zero upfront fees—shoppers click straight to your official/Amazon store. ${bookLine}`;
    case 'linkedin':
      return `Hi ${contact} — love what ${params.lead.companyName} is building. I run ${company} and we're putting together a featured comparison guide in your category${memLine}. Zero upfront cost; we drive high-intent buyers directly to your listings. Open to sharing your top 3 hero products?`;
    case 'sms':
      return `Hi ${contact}, ${sender} (${company}). Interested in free featured placement for ${params.lead.companyName} in our upcoming buyer guide? ${params.bookingLink?.trim() || 'Reply YES for details.'}`.slice(
        0,
        300,
      );
    case 'slack':
      return `*Hot Lead Ready:* *${params.lead.companyName}* (${params.lead.websiteUrl})\n• Stage: \`${params.lead.stage}\` · Fit: *${params.lead.fitScore}%*\n• Contact: ${params.lead.contactEmail || 'Needs enrichment'}\n• Next Step: ${bookLine}`;
  }
}

// ---------------------------------------------------------------------------
// 5. Cal.com-Style Scheduling & Booking Link Infrastructure
// ---------------------------------------------------------------------------

export interface CalSchedulerConfig {
  baseBookingUrl: string; // e.g. https://cal.com/bharatbazaro/15min
  meetingTitle: string;
  durationMinutes: 15 | 30 | 45;
  timezone: string;
}

export interface BookedSalesMeeting {
  id: string;
  leadId: string;
  companyName: string;
  attendeeEmail: string;
  scheduledFor: string;
  durationMinutes: number;
  bookingUrl: string;
  notes: string;
  createdAt: string;
}

export function buildPersonalizedBookingUrl(params: {
  config: CalSchedulerConfig;
  lead: SalesLead;
}): string {
  const raw = params.config.baseBookingUrl.trim() || 'https://cal.com/your-handle/15min';
  try {
    const u = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    if (params.lead.contactName) u.searchParams.set('name', params.lead.contactName);
    else if (params.lead.companyName) u.searchParams.set('name', params.lead.companyName);
    if (params.lead.contactEmail) u.searchParams.set('email', params.lead.contactEmail);
    u.searchParams.set('notes', `${params.config.meetingTitle} — ${params.lead.companyName}`);
    return u.toString();
  } catch {
    return raw;
  }
}

// ---------------------------------------------------------------------------
// 6. Activepieces-Style Sales Automation Webhooks
// ---------------------------------------------------------------------------

export type SalesWebhookEvent =
  | 'lead.created'
  | 'lead.stage_won'
  | 'reply.hot_deal'
  | 'meeting.booked'
  | 'crew.completed';

export interface SalesWebhookRule {
  id: string;
  name: string;
  event: SalesWebhookEvent;
  targetUrl: string;
  enabled: boolean;
  lastStatus?: string;
  lastFiredAt?: string;
}

// ---------------------------------------------------------------------------
// 7. E2B-Style Safe Deal Sheet & CSV Analytics Sandbox (Zero Eval)
// ---------------------------------------------------------------------------

export interface SandboxAnalyticsReport {
  rowCount: number;
  totalPipelineValue: number;
  weightedPipelineValue: number;
  averageDealValue: number;
  replyRatePct: number;
  winRatePct: number;
  customFormulaResult?: string;
  topSegments: Array<{ label: string; count: number; value: number }>;
  markdownSummary: string;
}

const STAGE_PROBABILITY: Record<SalesStage, number> = {
  new: 0.1,
  researched: 0.2,
  contacted: 0.3,
  replied: 0.55,
  followup: 0.45,
  meeting: 0.75,
  won: 1.0,
  lost: 0.0,
};

export function runSafeDealSheetSandbox(params: {
  leads: SalesLead[];
  csvOverride?: string;
  customFormula?: string;
}): SandboxAnalyticsReport {
  const rows: Array<{ company: string; segment: string; stage: SalesStage; value: number; replied: boolean }> = [];

  if (params.csvOverride?.trim()) {
    const lines = params.csvOverride
      .trim()
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const startIdx = /company|brand|deal|stage/i.test(lines[0] ?? '') ? 1 : 0;
    for (let i = startIdx; i < lines.length; i++) {
      const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      if (cols.length < 2) continue;
      const stageRaw = (cols[2] ?? 'new').toLowerCase() as SalesStage;
      const stage: SalesStage = stageRaw in STAGE_PROBABILITY ? stageRaw : 'new';
      const val = Number((cols[3] ?? '0').replace(/[^0-9.]/g, '')) || 0;
      rows.push({
        company: cols[0] || `Row ${i}`,
        segment: cols[1] || 'General',
        stage,
        value: val,
        replied: stage === 'replied' || stage === 'meeting' || stage === 'won',
      });
    }
  } else {
    for (const lead of params.leads) {
      const val = lead.estimatedValueInr && lead.estimatedValueInr > 0 ? lead.estimatedValueInr : 15000;
      rows.push({
        company: lead.companyName,
        segment: lead.industry || 'General',
        stage: lead.stage,
        value: val,
        replied:
          lead.stage === 'replied' ||
          lead.stage === 'meeting' ||
          lead.stage === 'won' ||
          Boolean(lead.hasUnreadReply),
      });
    }
  }

  const rowCount = rows.length;
  const totalPipelineValue = rows.reduce((acc, r) => acc + r.value, 0);
  const weightedPipelineValue = Math.round(
    rows.reduce((acc, r) => acc + r.value * (STAGE_PROBABILITY[r.stage] ?? 0.2), 0),
  );
  const averageDealValue = rowCount > 0 ? Math.round(totalPipelineValue / rowCount) : 0;
  const repliedCount = rows.filter((r) => r.replied).length;
  const wonCount = rows.filter((r) => r.stage === 'won').length;
  const replyRatePct = rowCount > 0 ? Math.round((repliedCount / rowCount) * 1000) / 10 : 0;
  const winRatePct = rowCount > 0 ? Math.round((wonCount / rowCount) * 1000) / 10 : 0;

  const segMap = new Map<string, { count: number; value: number }>();
  for (const r of rows) {
    const cur = segMap.get(r.segment) ?? { count: 0, value: 0 };
    cur.count += 1;
    cur.value += r.value;
    segMap.set(r.segment, cur);
  }
  const topSegments = Array.from(segMap.entries())
    .map(([label, stats]) => ({ label, ...stats }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 5);

  let customFormulaResult: string | undefined;
  if (params.customFormula?.trim()) {
    try {
      const substituted = params.customFormula
        .replace(/\btotal\b/gi, String(totalPipelineValue))
        .replace(/\bweighted\b/gi, String(weightedPipelineValue))
        .replace(/\bavg\b/gi, String(averageDealValue))
        .replace(/\bcount\b/gi, String(rowCount))
        .replace(/\breply_rate\b/gi, String(replyRatePct));
      customFormulaResult = evaluateExpression(substituted).formatted;
    } catch (err) {
      customFormulaResult = err instanceof Error ? `Formula error: ${err.message}` : 'Invalid formula';
    }
  }

  const markdownSummary = [
    `## Pipeline Analytics Report (${rowCount} accounts)`,
    `- Total Pipeline: ₹${totalPipelineValue.toLocaleString('en-IN')}`,
    `- Weighted Forecast: ₹${weightedPipelineValue.toLocaleString('en-IN')}`,
    `- Average Deal Value: ₹${averageDealValue.toLocaleString('en-IN')}`,
    `- Reply Rate: ${replyRatePct}% · Win Rate: ${winRatePct}%`,
    ...(customFormulaResult ? [`- Custom Formula Output: ${customFormulaResult}`] : []),
  ].join('\n');

  return {
    rowCount,
    totalPipelineValue,
    weightedPipelineValue,
    averageDealValue,
    replyRatePct,
    winRatePct,
    customFormulaResult,
    topSegments,
    markdownSummary,
  };
}

// ---------------------------------------------------------------------------
// 8. Lago-Style Usage-Based Billing & Revenue Metering Ledger
// ---------------------------------------------------------------------------

export type MeterMetricCode =
  | 'leads_enriched'
  | 'pages_crawled'
  | 'emails_sent'
  | 'crew_runs'
  | 'meetings_booked';

export interface LagoMeterRate {
  code: MeterMetricCode;
  label: string;
  unitPriceInr: number;
  includedFree: number;
}

export interface LagoUsageEvent {
  id: string;
  code: MeterMetricCode;
  quantity: number;
  label: string;
  timestamp: string;
}

export interface LagoBillingConfig {
  clientName: string;
  baseRetainerInr: number;
  currency: 'INR' | 'USD';
  rates: LagoMeterRate[];
}

export interface LagoInvoiceSummary {
  baseRetainer: number;
  usageSubtotal: number;
  grandTotal: number;
  currencySymbol: string;
  lineItems: Array<{
    code: MeterMetricCode;
    label: string;
    totalUnits: number;
    billableUnits: number;
    unitPrice: number;
    amount: number;
  }>;
}

export function computeLagoInvoice(
  config: LagoBillingConfig,
  events: LagoUsageEvent[],
): LagoInvoiceSummary {
  const totals = new Map<MeterMetricCode, number>();
  for (const ev of events) {
    totals.set(ev.code, (totals.get(ev.code) ?? 0) + Math.max(0, ev.quantity));
  }

  const divisor = config.currency === 'USD' ? 84 : 1;
  const roundAmt = (n: number) => Math.round((n / divisor) * 100) / 100;

  const lineItems = config.rates.map((rate) => {
    const totalUnits = totals.get(rate.code) ?? 0;
    const billableUnits = Math.max(0, totalUnits - rate.includedFree);
    const unitPrice = roundAmt(rate.unitPriceInr);
    const amount = Math.round(billableUnits * unitPrice * 100) / 100;
    return {
      code: rate.code,
      label: rate.label,
      totalUnits,
      billableUnits,
      unitPrice,
      amount,
    };
  });

  const baseRetainer = roundAmt(config.baseRetainerInr);
  const usageSubtotal =
    Math.round(lineItems.reduce((acc, item) => acc + item.amount, 0) * 100) / 100;

  return {
    baseRetainer,
    usageSubtotal,
    grandTotal: Math.round((baseRetainer + usageSubtotal) * 100) / 100,
    currencySymbol: config.currency === 'USD' ? '$' : '₹',
    lineItems,
  };
}

// ---------------------------------------------------------------------------
// 9. Persistent Sales OS Store (`localStorage`)
// ---------------------------------------------------------------------------

export interface SalesOsStore {
  version: 1;
  memories: SalesProspectMemory[];
  firecrawlCache: Record<string, FirecrawlPageResult>;
  crewRuns: CrewSquadRunResult[];
  calConfig: CalSchedulerConfig;
  meetings: BookedSalesMeeting[];
  webhooks: SalesWebhookRule[];
  lagoConfig: LagoBillingConfig;
  lagoEvents: LagoUsageEvent[];
}

export const SALES_OS_STORAGE_KEY = 'kova_sales_os_v1';

export function createDefaultSalesOsStore(): SalesOsStore {
  const now = new Date().toISOString();
  return {
    version: 1,
    memories: [
      {
        id: 'mem_seed_1',
        leadId: 'global',
        companyName: 'BharatBazaro Playbook',
        kind: 'preference',
        fact: 'Indian D2C audio & charger brands reply 3x faster when offered free featured buyer-guide placement with zero upfront fee.',
        source: 'manual',
        salience: 9,
        createdAt: now,
      },
      {
        id: 'mem_seed_2',
        leadId: 'global',
        companyName: 'BharatBazaro Playbook',
        kind: 'objection',
        fact: 'If a brand asks about site traffic, highlight targeted Indian buyer intent + direct Amazon.in/D2C checkout links and Telegram deal alerts.',
        source: 'manual',
        salience: 8,
        createdAt: now,
      },
    ],
    firecrawlCache: {},
    crewRuns: [],
    calConfig: {
      baseBookingUrl: 'https://cal.com/bharatbazaro/15min',
      meetingTitle: '15-Min Brand Partnership Intro',
      durationMinutes: 15,
      timezone: 'Asia/Kolkata',
    },
    meetings: [],
    webhooks: [
      {
        id: 'wh_default_slack',
        name: 'Hot Reply Alert (Slack / Activepieces)',
        event: 'reply.hot_deal',
        targetUrl: '',
        enabled: false,
      },
      {
        id: 'wh_default_crm',
        name: 'Meeting Booked Sync (Activepieces / Twenty)',
        event: 'meeting.booked',
        targetUrl: '',
        enabled: false,
      },
    ],
    lagoConfig: {
      clientName: 'BharatBazaro / AI SDR Agency Client',
      baseRetainerInr: 4999,
      currency: 'INR',
      rates: [
        { code: 'leads_enriched', label: 'Verified Leads Enriched', unitPriceInr: 25, includedFree: 20 },
        { code: 'pages_crawled', label: 'Firecrawl Deep Site Crawls', unitPriceInr: 15, includedFree: 15 },
        { code: 'emails_sent', label: 'Personalized Emails Sent', unitPriceInr: 10, includedFree: 50 },
        { code: 'crew_runs', label: 'CrewAI 4-Agent SDR Runs', unitPriceInr: 40, includedFree: 10 },
        { code: 'meetings_booked', label: 'Qualified Demos Booked', unitPriceInr: 500, includedFree: 0 },
      ],
    },
    lagoEvents: [
      { id: 'ev_seed_1', code: 'leads_enriched', quantity: 28, label: 'Initial India D2C batch', timestamp: now },
      { id: 'ev_seed_2', code: 'emails_sent', quantity: 12, label: 'Verified outreach sent', timestamp: now },
      { id: 'ev_seed_3', code: 'meetings_booked', quantity: 1, label: 'Partner intro booked', timestamp: now },
    ],
  };
}

export function loadSalesOsStore(): SalesOsStore {
  const defaults = createDefaultSalesOsStore();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(SALES_OS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<SalesOsStore>;
    return {
      version: 1,
      memories: Array.isArray(parsed.memories) ? parsed.memories : defaults.memories,
      firecrawlCache:
        parsed.firecrawlCache && typeof parsed.firecrawlCache === 'object'
          ? parsed.firecrawlCache
          : {},
      crewRuns: Array.isArray(parsed.crewRuns) ? parsed.crewRuns.slice(0, 30) : [],
      calConfig: parsed.calConfig ? { ...defaults.calConfig, ...parsed.calConfig } : defaults.calConfig,
      meetings: Array.isArray(parsed.meetings) ? parsed.meetings : [],
      webhooks: Array.isArray(parsed.webhooks) && parsed.webhooks.length > 0 ? parsed.webhooks : defaults.webhooks,
      lagoConfig: parsed.lagoConfig
        ? { ...defaults.lagoConfig, ...parsed.lagoConfig }
        : defaults.lagoConfig,
      lagoEvents: Array.isArray(parsed.lagoEvents) ? parsed.lagoEvents.slice(0, 200) : defaults.lagoEvents,
    };
  } catch {
    return defaults;
  }
}

export function saveSalesOsStore(store: SalesOsStore): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      SALES_OS_STORAGE_KEY,
      JSON.stringify({
        ...store,
        crewRuns: store.crewRuns.slice(0, 30),
        lagoEvents: store.lagoEvents.slice(0, 200),
      }),
    );
  } catch {
    // Ignore storage quota errors
  }
}
