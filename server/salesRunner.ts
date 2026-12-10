import { ThinkingLevel, type GenerateContentResponse } from '@google/genai';
import { sanitizeExternalUrl } from '../src/lib/agentEngine.ts';
import {
  extractJsonFromModelText,
  normalizeObjections,
  normalizeOutreachSequence,
  normalizeSalesDossier,
  sanitizeEmailAddress,
  validatePublicWebsiteUrl,
} from '../src/lib/salesEngine.ts';
import type {
  CitationLink,
  SalesLead,
  SalesOfferProfile,
  SalesRunAction,
  SalesRunResponse,
} from '../src/lib/types.ts';
import {
  extractUsageMetadata,
  getGeminiClient,
  PRIMARY_FREE_MODEL,
} from './agentRunner.ts';
import { assertWithinBudget, recordGeminiUsage } from './budgetGuard.ts';

export interface SalesRunRequest {
  action: SalesRunAction;
  offer: SalesOfferProfile;
  query?: string;
  websiteUrl?: string;
  lead?: Partial<SalesLead>;
  tone?: 'consultative' | 'direct' | 'executive' | 'friendly';
  maxLeads?: number;
}

function extractGroundingCitations(response: GenerateContentResponse): CitationLink[] {
  const candidates = response.candidates as
    | Array<{
        groundingMetadata?: {
          groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
        };
      }>
    | undefined;
  const chunks = candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const seen = new Set<string>();
  const citations: CitationLink[] = [];
  for (const chunk of chunks) {
    const uri = sanitizeExternalUrl(chunk.web?.uri ?? '');
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    citations.push({
      title: (chunk.web?.title || uri).trim().slice(0, 140),
      uri,
    });
  }
  return citations.slice(0, 12);
}

function formatOfferBrief(offer: SalesOfferProfile): string {
  return [
    `Product / Service: ${offer.productName.slice(0, 160)}`,
    `Value Proposition: ${offer.valueProposition.slice(0, 500)}`,
    `Target ICP: ${offer.targetIcp.slice(0, 300)}`,
    `Geography: ${offer.geography.slice(0, 120)}`,
    offer.pricePoint ? `Price Point: ${offer.pricePoint.slice(0, 120)}` : '',
    offer.senderName ? `Sender: ${offer.senderName.slice(0, 80)} (${offer.senderRole.slice(0, 80)})` : '',
    offer.bookingLink ? `Booking Link: ${offer.bookingLink.slice(0, 200)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export async function runSalesAgentAction(req: SalesRunRequest): Promise<SalesRunResponse> {
  const startedAt = Date.now();
  assertWithinBudget();
  const ai = getGeminiClient();

  if (req.action === 'prospect') {
    const count = Math.max(2, Math.min(8, Math.round(Number(req.maxLeads) || 5)));
    const searchQuery = (req.query || req.offer.targetIcp || '').trim().slice(0, 400);
    if (!searchQuery) {
      throw new Error('Provide a target market, industry, or product search query to find real leads.');
    }

    const systemInstruction = [
      'You are Kova Sales Agent — a live web-grounded B2B/B2C revenue prospecting analyst.',
      'CRITICAL TRUTHFULNESS RULES:',
      '1. Use live Google Search to identify REAL, currently operating companies matching the user offer and query.',
      '2. NEVER fabricate company names, fake domains, fake personal emails, or fake funding numbers.',
      '3. Only populate "contactEmail" if a public business email (e.g. sales@, hello@, info@, press@) actually appears in search results. Otherwise leave "contactEmail" as "" and provide the real public "contactPageUrl" (e.g. /contact or /about).',
      '4. Return ONLY valid JSON matching the exact schema below with no extra commentary.',
    ].join('\n');

    const prompt = [
      'OUR OFFER PROFILE:',
      formatOfferBrief(req.offer),
      '',
      `PROSPECTING SEARCH QUERY: ${searchQuery}`,
      `Find ${count} real, verifiable target companies that genuinely fit this offer.`,
      '',
      'Return strict JSON with this exact shape:',
      '{',
      '  "leads": [',
      '    {',
      '      "companyName": "Real Company Name",',
      '      "websiteUrl": "https://official-domain.com",',
      '      "industry": "Industry / Vertical",',
      '      "location": "City, Country",',
      '      "fitScore": 85,',
      '      "contactRole": "Target buyer persona (e.g. VP Engineering / Head of Growth)",',
      '      "contactEmail": "Only if publicly listed, else empty string",',
      '      "contactPageUrl": "https://official-domain.com/contact",',
      '      "buyingSignalSummary": "Concrete real-world signal found via search explaining why they need this offer right now"',
      '    }',
      '  ]',
      '}',
    ].join('\n');

    const response = await ai.models.generateContent({
      model: PRIMARY_FREE_MODEL,
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        tools: [{ googleSearch: {} }],
      },
    });

    const usage = extractUsageMetadata(response);
    recordGeminiUsage({
      model: PRIMARY_FREE_MODEL,
      promptTokens: usage.promptTokens,
      outputTokens: usage.outputTokens,
      thoughtTokens: usage.thoughtTokens,
    });

    const sources = extractGroundingCitations(response);
    const parsed = extractJsonFromModelText(response.text ?? '') as {
      leads?: Array<Record<string, unknown>>;
    } | null;

    const rawLeads = Array.isArray(parsed?.leads) ? parsed.leads : [];
    const leads: NonNullable<SalesRunResponse['leads']> = [];

    for (const item of rawLeads.slice(0, count)) {
      const companyName = String(item.companyName ?? '').trim();
      const urlCheck = validatePublicWebsiteUrl(String(item.websiteUrl ?? ''));
      if (!companyName || !urlCheck.ok) continue;

      const contactPageRaw = String(item.contactPageUrl ?? '').trim();
      const contactPageCheck = contactPageRaw ? validatePublicWebsiteUrl(contactPageRaw) : null;

      leads.push({
        companyName: companyName.slice(0, 120),
        websiteUrl: urlCheck.url,
        industry: String(item.industry ?? 'Technology').trim().slice(0, 80),
        location: String(item.location ?? req.offer.geography).trim().slice(0, 80),
        fitScore: Math.max(1, Math.min(100, Math.round(Number(item.fitScore) || 75))),
        contactRole: String(item.contactRole ?? '').trim().slice(0, 80) || undefined,
        contactEmail: sanitizeEmailAddress(String(item.contactEmail ?? '')) || undefined,
        contactPageUrl: contactPageCheck?.ok ? contactPageCheck.url : undefined,
        buyingSignalSummary:
          String(item.buyingSignalSummary ?? '').trim().slice(0, 400) ||
          'Matches ICP profile from live web discovery.',
        sources,
      });
    }

    return {
      action: 'prospect',
      leads,
      sources,
      modelUsed: PRIMARY_FREE_MODEL,
      durationMs: Date.now() - startedAt,
      tokenUsage: usage,
    };
  }

  if (req.action === 'research') {
    const rawUrl = (req.websiteUrl || req.lead?.websiteUrl || '').trim();
    const checked = validatePublicWebsiteUrl(rawUrl);
    if (!checked.ok) {
      throw new Error(checked.error);
    }
    const companyName = (req.lead?.companyName || checked.domain).trim().slice(0, 120);

    const systemInstruction = [
      'You are Kova Sales Intelligence Analyst — researching a real company website and public market presence before outreach.',
      'Use live URL Context + Google Search to inspect the actual website, product positioning, public reviews, pricing, and competitor landscape.',
      'Write crisp, honest, evidence-backed notes separating GOOD POINTS (Strengths / Pros to authentically compliment) vs GAPS & PAIN POINTS (Cons / opportunities where our offer creates ROI).',
      'Return ONLY valid JSON matching the exact schema requested.',
    ].join('\n');

    const prompt = [
      'OUR OFFER PROFILE:',
      formatOfferBrief(req.offer),
      '',
      `TARGET COMPANY: ${companyName}`,
      `TARGET WEBSITE URL: ${checked.url}`,
      '',
      'Inspect the target website and live web sources, then return strict JSON:',
      '{',
      '  "summary": "2-3 sentence executive summary of what they sell, who they serve, and current momentum.",',
      '  "goodPoints": ["Specific genuine strength / pro observed on their site or product (4-6 bullets)"],',
      '  "gapsAndCons": ["Concrete gap, friction point, missing capability, or scaling pain relevant to our offer (4-6 bullets)"],',
      '  "buyingSignals": ["Hiring, launch, funding, compliance, or growth signals found online (2-4 bullets)"],',
      '  "techAndPricingNotes": ["Observed pricing model, target segment, or stack clues (2-4 bullets)"],',
      '  "recommendedHook": "Single sharpest personalized 1-sentence opening angle connecting a real Good Point to a Gap our offer solves",',
      '  "objections": [',
      '    { "objection": "Likely buyer objection #1", "rebuttal": "Crisp evidence-based counter #1" },',
      '    { "objection": "Likely buyer objection #2", "rebuttal": "Crisp evidence-based counter #2" },',
      '    { "objection": "Likely buyer objection #3", "rebuttal": "Crisp evidence-based counter #3" }',
      '  ]',
      '}',
    ].join('\n');

    const response = await ai.models.generateContent({
      model: PRIMARY_FREE_MODEL,
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        tools: [{ urlContext: {} }, { googleSearch: {} }],
      },
    });

    const usage = extractUsageMetadata(response);
    recordGeminiUsage({
      model: PRIMARY_FREE_MODEL,
      promptTokens: usage.promptTokens,
      outputTokens: usage.outputTokens,
      thoughtTokens: usage.thoughtTokens,
    });

    const sources = extractGroundingCitations(response);
    const parsed = extractJsonFromModelText(response.text ?? '');
    const dossier = normalizeSalesDossier(parsed, sources, response.text ?? '');

    return {
      action: 'research',
      dossier,
      sources,
      modelUsed: PRIMARY_FREE_MODEL,
      durationMs: Date.now() - startedAt,
      tokenUsage: usage,
    };
  }

  if (req.action === 'outreach') {
    const lead = req.lead;
    if (!lead?.companyName) {
      throw new Error('Select a lead first to generate a personalized outreach & follow-up sequence.');
    }
    const tone = req.tone || 'consultative';

    const dossierContext = lead.dossier
      ? [
          `Research Summary: ${lead.dossier.summary}`,
          `Good Points (Pros): ${lead.dossier.goodPoints.join('; ')}`,
          `Gaps & Pain Points (Cons): ${lead.dossier.gapsAndCons.join('; ')}`,
          `Buying Signals: ${lead.dossier.buyingSignals.join('; ')}`,
          `Recommended Hook: ${lead.dossier.recommendedHook}`,
        ].join('\n')
      : `Buying Signal: ${lead.buyingSignalSummary || 'ICP match'}\nWebsite: ${lead.websiteUrl || ''}`;

    const systemInstruction = [
      'You are an elite B2B outbound sales copywriter (inspired by top SDR frameworks: concise, human, zero spammy buzzwords).',
      'RULES:',
      '- Cold emails MUST be under 115 words, plain text, natural human voice, referencing a SPECIFIC real Good Point + Gap from the research dossier.',
      '- Never use fake metrics or pushy clichés ("I hope this email finds you well", "synergy", "revolutionary").',
      '- Use low-friction CTAs (e.g., asking if they are open to a 10-minute walkthrough or short Loom/demo).',
      '- Return ONLY valid JSON.',
    ].join('\n');

    const prompt = [
      'OUR OFFER PROFILE:',
      formatOfferBrief(req.offer),
      '',
      `PROSPECT: ${lead.companyName} (${lead.websiteUrl || 'N/A'})`,
      `Target Persona: ${lead.contactRole || 'Decision Maker'}${lead.contactName ? ` (${lead.contactName})` : ''}`,
      `Tone: ${tone}`,
      lead.notes ? `Rep Notes: ${lead.notes.slice(0, 600)}` : '',
      '',
      'PROSPECT RESEARCH DOSSIER:',
      dossierContext,
      '',
      'Generate a complete 5-touch multi-channel outreach & follow-up sequence in strict JSON:',
      '{',
      '  "sequence": [',
      '    { "channel": "email", "label": "Touch 1 · Cold Email (Day 0)", "dayOffset": 0, "subject": "Short 3-6 word subject", "body": "Personalized initial email under 115 words" },',
      '    { "channel": "followup_1", "label": "Touch 2 · Value Follow-Up (Day 3)", "dayOffset": 3, "subject": "Re: same subject", "body": "Concise Day 3 follow-up adding a concrete angle/pro-vs-con insight (<85 words)" },',
      '    { "channel": "followup_2", "label": "Touch 3 · Breakup Check-In (Day 7)", "dayOffset": 7, "subject": "Re: same subject", "body": "Respectful, low-pressure closing follow-up (<65 words)" },',
      '    { "channel": "linkedin", "label": "Touch 4 · LinkedIn Connection & DM (Day 2)", "dayOffset": 2, "subject": "LinkedIn DM", "body": "Short 2-3 sentence LinkedIn note (<280 chars)" },',
      '    { "channel": "call_script", "label": "Touch 5 · 30s Cold Call Opener & Discovery", "dayOffset": 4, "subject": "Call Script", "body": "Permission-based opener + 3 sharp discovery questions" }',
      '  ]',
      '}',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await ai.models.generateContent({
      model: PRIMARY_FREE_MODEL,
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const usage = extractUsageMetadata(response);
    recordGeminiUsage({
      model: PRIMARY_FREE_MODEL,
      promptTokens: usage.promptTokens,
      outputTokens: usage.outputTokens,
      thoughtTokens: usage.thoughtTokens,
    });

    const parsed = extractJsonFromModelText(response.text ?? '');
    const outreachSequence = normalizeOutreachSequence(parsed);

    return {
      action: 'outreach',
      outreachSequence,
      sources: [],
      modelUsed: PRIMARY_FREE_MODEL,
      durationMs: Date.now() - startedAt,
      tokenUsage: usage,
    };
  }

  // action === 'objections'
  const prompt = [
    'OUR OFFER PROFILE:',
    formatOfferBrief(req.offer),
    req.lead?.companyName ? `PROSPECT: ${req.lead.companyName} (${req.lead.industry ?? ''})` : '',
    req.query ? `SPECIFIC BUYER OBJECTION / SCENARIO: ${req.query.slice(0, 400)}` : '',
    '',
    'Return strict JSON with 5 battle-tested sales objections and calm, consultative rebuttals:',
    '{ "objections": [ { "objection": "...", "rebuttal": "..." } ] }',
  ]
    .filter(Boolean)
    .join('\n');

  const response = await ai.models.generateContent({
    model: PRIMARY_FREE_MODEL,
    contents: prompt,
    config: {
      systemInstruction:
        'You are a top enterprise sales coach. Provide practical, non-pushy objection counters grounded in ROI and risk reduction. Return ONLY valid JSON.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const usage = extractUsageMetadata(response);
  recordGeminiUsage({
    model: PRIMARY_FREE_MODEL,
    promptTokens: usage.promptTokens,
    outputTokens: usage.outputTokens,
    thoughtTokens: usage.thoughtTokens,
  });

  const parsed = extractJsonFromModelText(response.text ?? '') as {
    objections?: unknown;
  } | null;

  return {
    action: 'objections',
    objections: normalizeObjections(parsed?.objections ?? parsed),
    sources: [],
    modelUsed: PRIMARY_FREE_MODEL,
    durationMs: Date.now() - startedAt,
    tokenUsage: usage,
  };
}
