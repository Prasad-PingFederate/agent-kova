import { ThinkingLevel } from '@google/genai';
import {
  BHARATBAZARO_PARTNERSHIP_PRESET,
  buildFallbackSellerPartnershipEmail,
  normalizeAutopilotConfig,
} from '../src/lib/salesAutopilotEngine.ts';
import {
  extractJsonFromModelText,
  sanitizeEmailAddress,
  validatePublicWebsiteUrl,
} from '../src/lib/salesEngine.ts';
import {
  rankAllDiscoveredEmails,
  scoreSellerTargetFit,
  type CompleteMarketResearchReport,
  type ProductCategoryOpportunity,
  type RawEmailCandidate,
  type ResearchedTargetCompany,
} from '../src/lib/salesResearchEngine.ts';
import {
  extractUsageMetadata,
  getGeminiClient,
  PRIMARY_FREE_MODEL,
} from './agentRunner.ts';
import { assertWithinBudget, recordGeminiUsage } from './budgetGuard.ts';
import { crawlCompanyBusinessEmails } from './salesEmailFinder.ts';

const EXCLUDED_MARKETPLACE_DOMAINS = new Set([
  'amazon.in',
  'amazon.com',
  'flipkart.com',
  'myntra.com',
  'ajio.com',
  'nykaa.com',
  'meesho.com',
  'snapdeal.com',
  'indiamart.com',
  'justdial.com',
  'tradeindia.com',
  'wikipedia.org',
  'youtube.com',
  'instagram.com',
  'facebook.com',
  'linkedin.com',
  'twitter.com',
  'x.com',
  'reddit.com',
  'quora.com',
  'medium.com',
  'forbes.com',
  'economictimes.indiatimes.com',
  'yourstory.com',
  'inc42.com',
  // Global conglomerates that use closed ticket forms instead of public D2C partnership emails
  'apple.com',
  'beatsbydre.com',
  'bose.com',
  'jbl.com',
  'jabra.com',
  'logitech.com',
  'logitechindia.com',
  'sony.com',
  'sony.co.in',
  'samsung.com',
  'lg.com',
  'philips.com',
  'philips.co.in',
  'sennheiser.com',
  'skullcandy.com',
  'nike.com',
  'adidas.com',
  'puma.com',
  'hp.com',
  'dell.com',
  'lenovo.com',
  'canon.com',
  'nikon.com',
  'microsoft.com',
  'google.com',
]);

interface RawResearchedCompany {
  companyName: string;
  websiteUrl: string;
  domain: string;
  category: string;
  heroProducts: string[];
  marketplacePresence: string;
  whyTarget: string;
  idealContactRole: string;
  partnershipAngle: string;
  searchEmails: string[];
  contactPageUrl?: string;
}

export interface PreDiscoveredResearchCompanyInput {
  companyName: string;
  websiteUrl: string;
  category?: string;
  heroProducts?: string[];
  marketplacePresence?: string;
  whyTarget?: string;
  idealContactRole?: string;
  partnershipAngle?: string;
  searchEmails?: string[];
  contactPageUrl?: string;
}

export interface CompleteResearchInput {
  platformName?: string;
  platformUrl?: string;
  senderName?: string;
  senderRole?: string;
  valueProposition?: string;
  partnershipOffer?: string;
  nicheQuery?: string;
  geography?: string;
  targetCount?: number;
  excludeDomains?: string[];
  preDiscoveredCompanies?: PreDiscoveredResearchCompanyInput[];
  executiveSummaryOverride?: string;
  productOpportunitiesOverride?: ProductCategoryOpportunity[];
  skipAiDrafts?: boolean;
}

async function withResearchDeadline<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new Error(
              `${label} exceeded ${Math.round(ms / 1000)}s limit. Keep Local Ollama active or reduce Target Companies to 5 and retry.`,
            ),
          );
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function normalizePreDiscoveredCompanies(
  rawList: PreDiscoveredResearchCompanyInput[] | undefined,
  nicheQuery: string,
  platformUrl: string,
): RawResearchedCompany[] {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];
  const deduped = new Map<string, RawResearchedCompany>();
  for (const item of rawList.slice(0, 20)) {
    const companyName = String(item?.companyName ?? '').trim().slice(0, 120);
    const checked = validatePublicWebsiteUrl(String(item?.websiteUrl ?? ''));
    if (!companyName || !checked.ok) continue;
    const domain = checked.domain.toLowerCase();
    if (
      EXCLUDED_MARKETPLACE_DOMAINS.has(domain) ||
      Array.from(EXCLUDED_MARKETPLACE_DOMAINS).some((blocked) => domain.endsWith(`.${blocked}`))
    ) {
      continue;
    }
    if (deduped.has(domain)) continue;

    const searchEmails = Array.isArray(item?.searchEmails)
      ? item.searchEmails.map((e) => sanitizeEmailAddress(String(e ?? ''))).filter(Boolean)
      : [];
    const contactPageChecked = validatePublicWebsiteUrl(String(item?.contactPageUrl ?? ''));
    const heroProducts = Array.isArray(item?.heroProducts)
      ? item.heroProducts.map((p) => String(p ?? '').trim().slice(0, 70)).filter(Boolean).slice(0, 5)
      : [];

    deduped.set(domain, {
      companyName,
      websiteUrl: checked.url,
      domain,
      category: String(item?.category ?? nicheQuery).trim().slice(0, 90) || nicheQuery,
      heroProducts: heroProducts.length > 0 ? heroProducts : [String(item?.category ?? 'Online Products').slice(0, 60)],
      marketplacePresence: String(item?.marketplacePresence ?? 'Online D2C & Amazon India seller')
        .trim()
        .slice(0, 220),
      whyTarget: String(item?.whyTarget ?? 'Strong fit for direct product link promotion and deal discovery')
        .trim()
        .slice(0, 260),
      idealContactRole: String(item?.idealContactRole ?? 'Brand Partnerships / Marketing Manager')
        .trim()
        .slice(0, 100),
      partnershipAngle: String(
        item?.partnershipAngle ?? `Feature their bestselling product links directly on ${platformUrl}`,
      )
        .trim()
        .slice(0, 240),
      searchEmails,
      contactPageUrl: contactPageChecked.ok ? contactPageChecked.url : undefined,
    });
  }
  return Array.from(deduped.values());
}

async function discoverMarketStrategyAndCompanies(params: {
  platformName: string;
  platformUrl: string;
  partnershipOffer: string;
  nicheQuery: string;
  geography: string;
  targetCount: number;
  excludeDomains: string[];
}): Promise<{
  executiveSummary: string;
  productOpportunities: ProductCategoryOpportunity[];
  companies: RawResearchedCompany[];
}> {
  assertWithinBudget();
  const ai = getGeminiClient();

  const requestCount = Math.min(12, Math.max(params.targetCount + 2, 6));
  const excludeList = params.excludeDomains.slice(0, 35).join(', ');

  const prompt = [
    `You are a senior B2B & e-commerce market strategist and lead researcher for ${params.platformName}${params.platformUrl ? ` (${params.platformUrl})` : ''}.`,
    `OFFER / VALUE PROPOSITION: ${params.partnershipOffer}`,
    `RESEARCH FOCUS: "${params.nicheQuery}" in ${params.geography}.`,
    excludeList ? `DO NOT include these already-contacted domains: ${excludeList}` : '',
    '',
    'Perform live Google Search research to answer ALL THREE questions tailored strictly to the user\'s product, offer, and target geography:',
    '1. WHICH SEGMENTS / PRODUCT CATEGORIES TO TARGET: Identify 4-5 winning buyer segments or product categories that convert best for this offer in the specified geography.',
    `2. WHICH COMPANIES TO SELECT: Find ${requestCount} REAL, active, approachable target companies or brands in ${params.geography} that match this research focus.`,
    '3. WHOM TO CONTACT & PUBLIC EMAILS: Identify the best decision-maker role for each company and include any real publicly published business emails (partnerships@, sales@, marketing@, business@, hello@, contact@, support@) visible in search results.',
    '',
    'STRICT ACCURACY RULES:',
    '- Return each company\'s OFFICIAL website URL (NEVER marketplaces like amazon.*, flipkart.com, social profiles like instagram.com, linkedin.com, youtube.com, or news articles).',
    '- NEVER fabricate company names, domains, or email addresses. If no email is visible in search results, set "searchEmails": [].',
    `- Focus STRICTLY on approachable, mid-market and fast-growing companies in ${params.geography} where founders, heads of growth, or partnership managers actually reply — AVOID giant global conglomerates like Samsung, Sony, Apple, Microsoft, or Unilever unless specifically requested.`,
    '',
    'Return ONLY strict valid JSON:',
    '{',
    '  "executiveSummary": "2-sentence strategic recommendation tailored to this product, target market, and geography.",',
    '  "productOpportunities": [',
    '    {',
    '      "categoryName": "High-Fit Target Segment or Category",',
    '      "whyItSellsWell": "Clear explanation of why this segment buys or partners readily.",',
    '      "typicalPriceRangeInr": "Typical deal size or price band in local currency",',
    '      "dealConversionPotential": "very_high",',
    '      "idealSellerProfile": "Approachable mid-market company profile with active growth needs",',
    '      "exampleProducts": ["Offering 1", "Offering 2", "Offering 3"],',
    '      "searchFocusQuery": "Specific search query for finding more companies in this segment"',
    '    }',
    '  ],',
    '  "companies": [',
    '    {',
    '      "companyName": "Company Name",',
    '      "websiteUrl": "https://officialcompany.com",',
    '      "category": "Segment / Industry",',
    '      "heroProducts": ["Primary Product or Service 1", "Primary Product or Service 2"],',
    '      "marketplacePresence": "Active online presence / channel signal relevant to the user offer",',
    '      "whyTarget": "Specific reason this company is a strong match for the user offer",',
    '      "idealContactRole": "Relevant Decision-Maker Role (e.g. Head of Growth, Partnerships Manager, Founder)",',
    `      "partnershipAngle": "Tailored pitch angle explaining how ${params.platformName} helps this specific company",`,
    '      "searchEmails": ["hello@officialcompany.com"],',
    '      "contactPageUrl": "https://officialcompany.com/contact"',
    '    }',
    '  ]',
    '}',
  ]
    .filter(Boolean)
    .join('\n');

  const response = await withResearchDeadline(
    ai.models.generateContent({
      model: PRIMARY_FREE_MODEL,
      contents: prompt,
      config: {
        systemInstruction:
          'You are a B2B market research analyst discovering real, verifiable brands, product categories, and public business emails via live Google Search. Return ONLY strict valid JSON.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        tools: [{ googleSearch: {} }],
      },
    }),
    22_000,
    'Market research discovery',
  );

  const usage = extractUsageMetadata(response);
  recordGeminiUsage({
    model: PRIMARY_FREE_MODEL,
    promptTokens: usage.promptTokens,
    outputTokens: usage.outputTokens,
    thoughtTokens: usage.thoughtTokens,
  });

  const parsed = extractJsonFromModelText(response.text ?? '{}') as {
    executiveSummary?: unknown;
    productOpportunities?: Array<Record<string, unknown>>;
    companies?: Array<Record<string, unknown>>;
  } | null;

  const executiveSummary =
    typeof parsed?.executiveSummary === 'string' && parsed.executiveSummary.trim()
      ? parsed.executiveSummary.trim().slice(0, 600)
      : `Prioritize high-velocity ${params.geography} D2C and Amazon.in brands with strong review ratings and direct partnership or marketing contacts so ${params.platformName} can drive immediate sales via direct product links.`;

  const rawOpps = Array.isArray(parsed?.productOpportunities) ? parsed.productOpportunities : [];
  const productOpportunities: ProductCategoryOpportunity[] = rawOpps
    .slice(0, 6)
    .map((item, idx) => {
      const potRaw = String(item.dealConversionPotential ?? 'high').toLowerCase();
      const dealConversionPotential: ProductCategoryOpportunity['dealConversionPotential'] =
        potRaw === 'very_high' || potRaw === 'high' || potRaw === 'medium' ? potRaw : 'high';
      const exampleProducts = Array.isArray(item.exampleProducts)
        ? item.exampleProducts.map((p) => String(p ?? '').trim()).filter(Boolean).slice(0, 5)
        : [];
      const categoryName = String(item.categoryName ?? '').trim().slice(0, 100);
      if (!categoryName) return null;
      return {
        id: `opp_${idx + 1}`,
        categoryName,
        whyItSellsWell: String(item.whyItSellsWell ?? '').trim().slice(0, 260),
        typicalPriceRangeInr: String(item.typicalPriceRangeInr ?? '₹499 – ₹4,999').trim().slice(0, 60),
        dealConversionPotential,
        idealSellerProfile: String(item.idealSellerProfile ?? '').trim().slice(0, 200),
        exampleProducts,
        searchFocusQuery:
          String(item.searchFocusQuery ?? '').trim().slice(0, 180) ||
          `Indian D2C ${categoryName} brands selling on Amazon India`,
      };
    })
    .filter((x): x is ProductCategoryOpportunity => x !== null);

  const rawCompanies = Array.isArray(parsed?.companies) ? parsed.companies : [];
  const deduped = new Map<string, RawResearchedCompany>();

  for (const item of rawCompanies) {
    const companyName = String(item.companyName ?? '').trim().slice(0, 120);
    const checked = validatePublicWebsiteUrl(String(item.websiteUrl ?? ''));
    if (!companyName || !checked.ok) continue;
    const domain = checked.domain.toLowerCase();
    if (
      EXCLUDED_MARKETPLACE_DOMAINS.has(domain) ||
      Array.from(EXCLUDED_MARKETPLACE_DOMAINS).some((blocked) => domain.endsWith(`.${blocked}`))
    ) {
      continue;
    }
    if (deduped.has(domain)) continue;

    const searchEmails = Array.isArray(item.searchEmails)
      ? item.searchEmails.map((e) => sanitizeEmailAddress(String(e ?? ''))).filter(Boolean)
      : [];
    const contactPageChecked = validatePublicWebsiteUrl(String(item.contactPageUrl ?? ''));
    const heroProducts = Array.isArray(item.heroProducts)
      ? item.heroProducts.map((p) => String(p ?? '').trim().slice(0, 70)).filter(Boolean).slice(0, 5)
      : [];

    deduped.set(domain, {
      companyName,
      websiteUrl: checked.url,
      domain,
      category: String(item.category ?? params.nicheQuery).trim().slice(0, 90),
      heroProducts: heroProducts.length > 0 ? heroProducts : [String(item.category ?? 'Online Products').slice(0, 60)],
      marketplacePresence: String(item.marketplacePresence ?? 'Online D2C & Amazon India seller')
        .trim()
        .slice(0, 220),
      whyTarget: String(item.whyTarget ?? 'Strong fit for direct product link promotion and deal discovery')
        .trim()
        .slice(0, 260),
      idealContactRole: String(item.idealContactRole ?? 'Brand Partnerships / Marketing Manager')
        .trim()
        .slice(0, 100),
      partnershipAngle: String(
        item.partnershipAngle ?? `Feature their bestselling product links directly on ${params.platformUrl}`,
      )
        .trim()
        .slice(0, 240),
      searchEmails,
      contactPageUrl: contactPageChecked.ok ? contactPageChecked.url : undefined,
    });
  }

  return {
    executiveSummary,
    productOpportunities,
    companies: Array.from(deduped.values()),
  };
}

async function draftResearchedCompanyPitchesBatch(params: {
  companies: Array<{
    domain: string;
    companyName: string;
    category: string;
    heroProducts: string[];
    partnershipAngle: string;
    primaryEmailRole: string;
  }>;
  config: ReturnType<typeof normalizeAutopilotConfig>;
  skipAi?: boolean;
}): Promise<Map<string, { subject: string; body: string }>> {
  const drafts = new Map<string, { subject: string; body: string }>();
  for (const c of params.companies) {
    drafts.set(
      c.domain,
      buildFallbackSellerPartnershipEmail({
        sellerName: c.companyName,
        productFocus: c.heroProducts.slice(0, 2).join(' & ') || c.category,
        config: params.config,
      }),
    );
  }
  if (params.companies.length === 0 || params.skipAi) return drafts;

  try {
    assertWithinBudget();
    const ai = getGeminiClient();

    const listText = params.companies
      .map(
        (c, idx) =>
          `${idx + 1}. domain="${c.domain}" | brand="${c.companyName}" | products="${c.heroProducts.join(', ')}" | angle="${c.partnershipAngle}" | inboxRole="${c.primaryEmailRole}"`,
      )
      .join('\n');

    const prompt = [
      `Draft personalized, warm, high-reply-rate B2B outreach emails from ${params.config.senderName} (${params.config.senderRole}) at ${params.config.platformName}${params.config.platformUrl ? ` (${params.config.platformUrl})` : ''} to each researched target company below.`,
      `OUR VALUE PROPOSITION: ${params.config.valueProposition}`,
      `OUR OFFER / CALL TO ACTION: ${params.config.partnershipOffer}`,
      params.config.bookingLink ? `BOOKING / REFERENCE LINK: ${params.config.bookingLink}` : '',
      '',
      'TARGET COMPANIES:',
      listText,
      '',
      'RULES:',
      '- Keep each email 90–135 words, authentic, founder-to-decision-maker, with zero spammy hype.',
      '- Mention each company name and 1–2 of their specific products/services naturally.',
      '- Pitch STRICTLY our value proposition and offer above — NEVER invent claims or mention unrelated marketplaces/platforms unless they appear in our offer.',
      '- End with one clear, low-friction next step (a quick reply, sharing details, or booking a short call).',
      '- If inboxRole contains "Customer Care", include a polite 1-line note asking them to forward this to the right Partnerships, Marketing, or Sales contact.',
      '- End with a polite 1-line opt-out P.S.',
      '- Return ONLY strict JSON: { "drafts": [ { "domain": "...", "subject": "...", "body": "..." } ] }',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await withResearchDeadline(
      ai.models.generateContent({
        model: PRIMARY_FREE_MODEL,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
      10_000,
      'Research pitch drafting',
    );

    const usage = extractUsageMetadata(response);
    recordGeminiUsage({
      model: PRIMARY_FREE_MODEL,
      promptTokens: usage.promptTokens,
      outputTokens: usage.outputTokens,
      thoughtTokens: usage.thoughtTokens,
    });

    const parsed = extractJsonFromModelText(response.text ?? '{}') as {
      drafts?: Array<{ domain?: string; subject?: string; body?: string }>;
    } | null;

    if (Array.isArray(parsed?.drafts)) {
      for (const item of parsed.drafts) {
        const key = String(item?.domain ?? '').trim().toLowerCase().replace(/^www\./, '');
        const subject = typeof item?.subject === 'string' ? item.subject.trim().slice(0, 180) : '';
        const body = typeof item?.body === 'string' ? item.body.trim().slice(0, 3500) : '';
        if (key && drafts.has(key) && subject.length >= 8 && body.length >= 60) {
          drafts.set(key, { subject, body });
        }
      }
    }
  } catch {
    // Keep high-converting deterministic fallback pitches
  }

  return drafts;
}

export async function runCompleteSellerResearch(
  input: CompleteResearchInput,
): Promise<CompleteMarketResearchReport> {
  const startedAt = Date.now();
  const config = normalizeAutopilotConfig({
    platformName: input.platformName || BHARATBAZARO_PARTNERSHIP_PRESET.platformName,
    platformUrl: input.platformUrl || BHARATBAZARO_PARTNERSHIP_PRESET.platformUrl,
    senderName: input.senderName || BHARATBAZARO_PARTNERSHIP_PRESET.senderName,
    senderRole: input.senderRole || BHARATBAZARO_PARTNERSHIP_PRESET.senderRole,
    valueProposition: input.valueProposition || BHARATBAZARO_PARTNERSHIP_PRESET.valueProposition,
    partnershipOffer: input.partnershipOffer || BHARATBAZARO_PARTNERSHIP_PRESET.partnershipOffer,
    geography: input.geography || BHARATBAZARO_PARTNERSHIP_PRESET.geography,
  });

  const targetCount = Math.max(3, Math.min(12, Math.round(Number(input.targetCount) || 8)));
  const nicheQuery =
    (input.nicheQuery ?? '').trim().slice(0, 260) ||
    'Fast-growing target companies and decision-makers matching our product offering';
  const excludeDomains = Array.isArray(input.excludeDomains)
    ? input.excludeDomains.map((d) => String(d ?? '').trim().toLowerCase()).filter(Boolean)
    : [];

  // Phase 1: Use Local-LLM pre-discovered companies when provided, otherwise run deadline-capped Google Search
  const preDiscovered = normalizePreDiscoveredCompanies(
    input.preDiscoveredCompanies,
    nicheQuery,
    config.platformUrl,
  );
  const discovery =
    preDiscovered.length > 0
      ? {
          executiveSummary:
            (input.executiveSummaryOverride ?? '').trim().slice(0, 600) ||
            `Local AI selected ${preDiscovered.length} high-fit ${config.geography} target companies for ${config.platformName}; live website crawling verified their public business emails.`,
          productOpportunities: Array.isArray(input.productOpportunitiesOverride)
            ? input.productOpportunitiesOverride.slice(0, 6)
            : [],
          companies: preDiscovered,
        }
      : await discoverMarketStrategyAndCompanies({
          platformName: config.platformName,
          platformUrl: config.platformUrl,
          partnershipOffer: config.partnershipOffer,
          nicheQuery,
          geography: config.geography,
          targetCount,
          excludeDomains,
        });

  // Phase 2: Crawl every discovered company's official website & partnership/contact pages in parallel
  const crawlPool = discovery.companies.slice(0, Math.min(discovery.companies.length, targetCount + 2));
  const crawlOutcomes = await Promise.allSettled(
    crawlPool.map(async (company) => {
      const searchCandidates: RawEmailCandidate[] = company.searchEmails.map((email) => ({
        email,
        source: 'search',
        sourceUrl: company.contactPageUrl || company.websiteUrl,
      }));

      const fallback = {
        company,
        allEmails: rankAllDiscoveredEmails(searchCandidates, company.domain),
        contactPageUrl: company.contactPageUrl,
        crawledPagesCount: 0,
      };

      const crawlWork = (async () => {
        try {
          const crawl = await crawlCompanyBusinessEmails(company.websiteUrl, {
            homeTimeoutMs: 3200,
            subpageTimeoutMs: 2400,
            maxSubpages: 3,
            stopOnFirstEmail: true,
          });
          const mergedCandidates: RawEmailCandidate[] = [
            ...crawl.emails.map((e) => ({
              email: e.email,
              source: e.sourceType,
              sourceUrl: e.sourceUrl,
            })),
            ...searchCandidates,
          ];
          return {
            company,
            allEmails: rankAllDiscoveredEmails(mergedCandidates, company.domain),
            contactPageUrl: crawl.contactPageUrl || company.contactPageUrl,
            crawledPagesCount: crawl.crawledPages.length,
          };
        } catch {
          return fallback;
        }
      })();

      const timeoutGuard = new Promise<typeof fallback>((resolve) =>
        setTimeout(() => resolve(fallback), 7000),
      );
      return Promise.race([crawlWork, timeoutGuard]);
    }),
  );

  const enrichedRows: Array<{
    company: RawResearchedCompany;
    allEmails: ReturnType<typeof rankAllDiscoveredEmails>;
    contactPageUrl: string | undefined;
    crawledPagesCount: number;
  }> = [];
  for (const outcome of crawlOutcomes) {
    if (outcome.status === 'fulfilled') {
      enrichedRows.push(outcome.value);
    }
  }

  // Score every company and keep top `targetCount`, prioritizing companies with verified partnership emails
  const scoredRows = enrichedRows
    .map((row) => {
      const primary = row.allEmails[0];
      const fit = scoreSellerTargetFit({
        allEmails: row.allEmails,
        heroProducts: row.company.heroProducts,
        marketplacePresence: row.company.marketplacePresence,
        hasContactPage: Boolean(row.contactPageUrl),
      });
      return {
        ...row,
        primaryEmail: primary?.email || '',
        primaryEmailRole: primary?.roleLabel || 'No public email found',
        ...fit,
      };
    })
    .sort((a, b) => b.fitScore - a.fitScore)
    .slice(0, targetCount);

  // Phase 3: Draft personalized emails (skip Gemini if Local LLM will draft or elapsed time is tight)
  const skipAiDrafts = input.skipAiDrafts === true || Date.now() - startedAt > 30_000;
  const draftsByDomain = await draftResearchedCompanyPitchesBatch({
    companies: scoredRows.map((r) => ({
      domain: r.company.domain,
      companyName: r.company.companyName,
      category: r.company.category,
      heroProducts: r.company.heroProducts,
      partnershipAngle: r.company.partnershipAngle,
      primaryEmailRole: r.primaryEmailRole,
    })),
    config,
    skipAi: skipAiDrafts,
  });

  const companies: ResearchedTargetCompany[] = scoredRows.map((r, idx) => {
    const pitch =
      draftsByDomain.get(r.company.domain) ??
      buildFallbackSellerPartnershipEmail({
        sellerName: r.company.companyName,
        productFocus: r.company.heroProducts[0] || r.company.category,
        config,
      });
    return {
      id: `rc_${Date.now()}_${idx}`,
      companyName: r.company.companyName,
      websiteUrl: r.company.websiteUrl,
      domain: r.company.domain,
      category: r.company.category,
      heroProducts: r.company.heroProducts,
      marketplacePresence: r.company.marketplacePresence,
      whyTarget: r.company.whyTarget,
      idealContactRole: r.company.idealContactRole,
      partnershipAngle: r.company.partnershipAngle,
      contactPageUrl: r.contactPageUrl,
      crawledPagesCount: r.crawledPagesCount,
      allEmails: r.allEmails,
      primaryEmail: r.primaryEmail,
      primaryEmailRole: r.primaryEmailRole,
      fitScore: r.fitScore,
      fitTier: r.fitTier,
      selectionReason: r.selectionReason,
      pitchSubject: pitch.subject,
      pitchBody: pitch.body,
    };
  });

  const companiesWithVerifiedEmails = companies.filter((c) => c.allEmails.length > 0).length;
  const totalVerifiedEmailsFound = companies.reduce((sum, c) => sum + c.allEmails.length, 0);

  return {
    id: `mkt_${Date.now()}`,
    generatedAt: new Date().toISOString(),
    platformName: config.platformName,
    platformUrl: config.platformUrl,
    geography: config.geography,
    nicheQuery,
    executiveSummary: discovery.executiveSummary,
    productOpportunities: discovery.productOpportunities,
    companies,
    totalCompaniesFound: companies.length,
    companiesWithVerifiedEmails,
    totalVerifiedEmailsFound,
    durationMs: Date.now() - startedAt,
  };
}
