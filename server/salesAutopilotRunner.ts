import { ThinkingLevel } from '@google/genai';
import {
  BHARATBAZARO_PARTNERSHIP_PRESET,
  buildFallbackSellerPartnershipEmail,
  filterUnsentSellerCandidates,
  isDeliverableSellerEmail,
  normalizeAutopilotConfig,
  pickDailyCategoryQuery,
  type AutopilotRunRecord,
  type AutopilotSellerResult,
  type SalesAutopilotConfig,
} from '../src/lib/salesAutopilotEngine.ts';
import {
  extractJsonFromModelText,
  sanitizeEmailAddress,
  validatePublicWebsiteUrl,
} from '../src/lib/salesEngine.ts';
import {
  extractUsageMetadata,
  getGeminiClient,
  PRIMARY_FREE_MODEL,
} from './agentRunner.ts';
import { assertWithinBudget, recordGeminiUsage } from './budgetGuard.ts';
import { crawlCompanyBusinessEmails } from './salesEmailFinder.ts';
import { getSalesMailStatus, sendSalesServerEmail } from './salesMailer.ts';

// Marketplace / directory domains to exclude when discovering actual seller brand websites
const NON_SELLER_DOMAINS = new Set([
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

// Process-level memory suppression set for unattended cron runs
const processContactedEmails = new Set<string>();
const processContactedDomains = new Set<string>();

interface RawDiscoveredSeller {
  companyName: string;
  websiteUrl: string;
  domain: string;
  category: string;
  marketplaceSignal: string;
  searchEmail?: string;
  contactPageUrl?: string;
  skipCrawlIfEmailPresent?: boolean;
}

export interface PreDiscoveredSellerInput {
  companyName: string;
  websiteUrl: string;
  category?: string;
  marketplaceSignal?: string;
  contactEmail?: string;
  contactPageUrl?: string;
  skipCrawlIfEmailPresent?: boolean;
}

async function withDeadline<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new Error(
              `${label} exceeded ${Math.round(ms / 1000)}s limit. Keep Local Ollama active or reduce Sellers Per Daily Batch to 3-5 and try again.`,
            ),
          );
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function normalizePreDiscoveredSellers(
  rawList: PreDiscoveredSellerInput[] | undefined,
  defaultCategory: string,
): RawDiscoveredSeller[] {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];
  const deduped = new Map<string, RawDiscoveredSeller>();
  for (const item of rawList.slice(0, 20)) {
    const companyName = String(item?.companyName ?? '').trim().slice(0, 120);
    const checked = validatePublicWebsiteUrl(String(item?.websiteUrl ?? ''));
    if (!companyName || !checked.ok) continue;
    const domain = checked.domain.toLowerCase();
    if (
      NON_SELLER_DOMAINS.has(domain) ||
      Array.from(NON_SELLER_DOMAINS).some((blocked) => domain.endsWith(`.${blocked}`))
    ) {
      continue;
    }
    if (deduped.has(domain)) continue;

    const cleanEmail = sanitizeEmailAddress(String(item?.contactEmail ?? ''));
    const contactPageChecked = validatePublicWebsiteUrl(String(item?.contactPageUrl ?? ''));

    deduped.set(domain, {
      companyName,
      websiteUrl: checked.url,
      domain,
      category: String(item?.category ?? defaultCategory).trim().slice(0, 90) || defaultCategory,
      marketplaceSignal:
        String(item?.marketplaceSignal ?? 'Online D2C / marketplace seller').trim().slice(0, 220),
      searchEmail: cleanEmail && isDeliverableSellerEmail(cleanEmail) ? cleanEmail : undefined,
      contactPageUrl: contactPageChecked.ok ? contactPageChecked.url : undefined,
      skipCrawlIfEmailPresent: item?.skipCrawlIfEmailPresent === true,
    });
  }
  return Array.from(deduped.values());
}

export function getAutopilotCronStatus() {
  const mail = getSalesMailStatus();
  const enabled = (process.env.AUTOPILOT_ENABLED ?? '').trim().toLowerCase() === 'true';
  const cronSecretConfigured = Boolean((process.env.CRON_SECRET ?? '').trim());
  const config = buildEnvAutopilotConfig();
  return {
    cronEnabled: enabled,
    cronSecretConfigured,
    mailConfigured: mail.configured,
    mailProviderLabel: mail.providerLabel,
    mailFromAddress: mail.fromAddress,
    scheduleLabel: 'Daily 9:30 AM IST (04:00 UTC)',
    platformName: config.platformName,
    platformUrl: config.platformUrl,
    dailyLimit: config.dailyLimit,
  };
}

export function buildEnvAutopilotConfig(): SalesAutopilotConfig {
  const rawCats = (process.env.AUTOPILOT_CATEGORIES ?? '')
    .split(/[|\n;]+/)
    .map((c) => c.trim())
    .filter(Boolean);

  const dayCursor = Math.floor(Date.now() / 86_400_000);

  return normalizeAutopilotConfig({
    enabled: (process.env.AUTOPILOT_ENABLED ?? '').trim().toLowerCase() === 'true',
    platformName:
      (process.env.AUTOPILOT_PLATFORM_NAME ?? '').trim() ||
      BHARATBAZARO_PARTNERSHIP_PRESET.platformName,
    platformUrl:
      (process.env.AUTOPILOT_PLATFORM_URL ?? '').trim() ||
      BHARATBAZARO_PARTNERSHIP_PRESET.platformUrl,
    senderName:
      (process.env.AUTOPILOT_SENDER_NAME ?? '').trim() ||
      BHARATBAZARO_PARTNERSHIP_PRESET.senderName,
    senderRole:
      (process.env.AUTOPILOT_SENDER_ROLE ?? '').trim() ||
      BHARATBAZARO_PARTNERSHIP_PRESET.senderRole,
    geography:
      (process.env.AUTOPILOT_GEOGRAPHY ?? '').trim() || BHARATBAZARO_PARTNERSHIP_PRESET.geography,
    valueProposition:
      (process.env.AUTOPILOT_VALUE_PROP ?? '').trim() ||
      BHARATBAZARO_PARTNERSHIP_PRESET.valueProposition,
    partnershipOffer:
      (process.env.AUTOPILOT_PARTNERSHIP_OFFER ?? '').trim() ||
      BHARATBAZARO_PARTNERSHIP_PRESET.partnershipOffer,
    bookingLink:
      (process.env.AUTOPILOT_PLATFORM_URL ?? '').trim() ||
      BHARATBAZARO_PARTNERSHIP_PRESET.bookingLink,
    dailyLimit: process.env.AUTOPILOT_DAILY_LIMIT
      ? Number(process.env.AUTOPILOT_DAILY_LIMIT)
      : BHARATBAZARO_PARTNERSHIP_PRESET.dailyLimit,
    categories: rawCats.length > 0 ? rawCats : BHARATBAZARO_PARTNERSHIP_PRESET.categories,
    dayCursor,
  });
}

async function discoverSellersViaGoogleSearch(params: {
  categoryQuery: string;
  config: SalesAutopilotConfig;
  targetCount: number;
  excludeDomains: string[];
}): Promise<RawDiscoveredSeller[]> {
  assertWithinBudget();
  const ai = getGeminiClient();

  const requestCount = Math.min(12, Math.max(params.targetCount + 3, 6));
  const excludeList = params.excludeDomains.slice(0, 35).join(', ');

  const prompt = [
    `Find ${requestCount} REAL, mid-level and fast-growing product brands / online sellers matching: "${params.categoryQuery}" in ${params.config.geography}.`,
    'PRIORITIZE approachable mid-size Indian D2C & Amazon.in/Flipkart brands (where founders or marketing teams actually reply to deal partnerships) — AVOID giant global conglomerates like Samsung, Sony, Apple, LG, Philips, or Nike.',
    excludeList ? `DO NOT include any of these already-contacted domains: ${excludeList}` : '',
    'CRITICAL RULES:',
    '1. Return each brand’s OFFICIAL company website URL (NOT amazon.in, flipkart.com, instagram.com, linkedin.com, or news articles).',
    '2. Include "contactEmail" ONLY if a real public business email (partnerships@, sales@, marketing@, hello@, contact@, support@, info@) is visibly published in search results; otherwise leave "".',
    '3. NEVER invent fake company names, fake domains, or guessed emails.',
    '',
    'Return ONLY strict JSON:',
    '{',
    '  "sellers": [',
    '    {',
    '      "companyName": "Brand Name",',
    '      "websiteUrl": "https://officialbrand.in",',
    '      "category": "Audio / Electronics",',
    '      "marketplaceSignal": "Sells wireless earbuds & power banks on Amazon.in and official D2C store",',
    '      "contactEmail": "partnerships@officialbrand.in or empty string",',
    '      "contactPageUrl": "https://officialbrand.in/pages/contact"',
    '    }',
    '  ]',
    '}',
  ]
    .filter(Boolean)
    .join('\n');

  const response = await withDeadline(
    ai.models.generateContent({
      model: PRIMARY_FREE_MODEL,
      contents: prompt,
      config: {
        systemInstruction:
          'You are a partnership scout discovering real, verifiable product brands and Amazon/D2C sellers via live Google Search. Return ONLY strict valid JSON.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        tools: [{ googleSearch: {} }],
      },
    }),
    20_000,
    'Seller discovery search',
  );

  const usage = extractUsageMetadata(response);
  recordGeminiUsage({
    model: PRIMARY_FREE_MODEL,
    promptTokens: usage.promptTokens,
    outputTokens: usage.outputTokens,
    thoughtTokens: usage.thoughtTokens,
  });

  const parsed = extractJsonFromModelText(response.text ?? '{}') as {
    sellers?: Array<Record<string, unknown>>;
  } | null;
  const rawSellers = Array.isArray(parsed?.sellers) ? parsed.sellers : [];

  const deduped = new Map<string, RawDiscoveredSeller>();
  for (const item of rawSellers) {
    const companyName = String(item.companyName ?? '').trim().slice(0, 120);
    const checked = validatePublicWebsiteUrl(String(item.websiteUrl ?? ''));
    if (!companyName || !checked.ok) continue;
    const domain = checked.domain.toLowerCase();
    if (
      NON_SELLER_DOMAINS.has(domain) ||
      Array.from(NON_SELLER_DOMAINS).some((blocked) => domain.endsWith(`.${blocked}`))
    ) {
      continue;
    }
    if (deduped.has(domain)) continue;

    const cleanSearchEmail = sanitizeEmailAddress(String(item.contactEmail ?? ''));
    const contactPageChecked = validatePublicWebsiteUrl(String(item.contactPageUrl ?? ''));

    deduped.set(domain, {
      companyName,
      websiteUrl: checked.url,
      domain,
      category: String(item.category ?? params.categoryQuery).trim().slice(0, 90),
      marketplaceSignal:
        String(item.marketplaceSignal ?? 'Online D2C / marketplace seller').trim().slice(0, 220),
      searchEmail: cleanSearchEmail && isDeliverableSellerEmail(cleanSearchEmail) ? cleanSearchEmail : undefined,
      contactPageUrl: contactPageChecked.ok ? contactPageChecked.url : undefined,
    });
  }

  return Array.from(deduped.values());
}

async function draftSellerPartnershipEmailsBatch(params: {
  sellers: RawDiscoveredSeller[];
  config: SalesAutopilotConfig;
  skipAi?: boolean;
}): Promise<Map<string, { subject: string; body: string }>> {
  const resultMap = new Map<string, { subject: string; body: string }>();
  for (const seller of params.sellers) {
    resultMap.set(
      seller.domain,
      buildFallbackSellerPartnershipEmail({
        sellerName: seller.companyName,
        productFocus: seller.category,
        config: params.config,
      }),
    );
  }
  if (params.sellers.length === 0 || params.skipAi) return resultMap;

  try {
    assertWithinBudget();
    const ai = getGeminiClient();

    const sellerListText = params.sellers
      .map(
        (s, idx) =>
          `${idx + 1}. domain="${s.domain}" | brand="${s.companyName}" | category="${s.category}" | signal="${s.marketplaceSignal}"`,
      )
      .join('\n');

    const prompt = [
      'Write short, warm, high-reply-rate B2B partnership outreach emails from a deals/discovery platform founder to each seller brand below.',
      `OUR PLATFORM: ${params.config.platformName} (${params.config.platformUrl})`,
      `OUR VALUE PROP: ${params.config.valueProposition}`,
      `PARTNERSHIP OFFER: ${params.config.partnershipOffer}`,
      `SENDER: ${params.config.senderName} (${params.config.senderRole})`,
      '',
      'TARGET SELLER BRANDS:',
      sellerListText,
      '',
      'RULES:',
      '- Keep each body crisp (95-140 words max), warm, founder-to-brand, and zero spammy hype.',
      '- Mention each brand name and product category naturally.',
      `- Explain clearly what they get: free featured placement on ${params.config.platformUrl} sending high-intent shoppers straight to their Amazon.in or official store listings with zero upfront fee.`,
      '- Clearly ask for 3 simple things to start collaborating: (1) their top 3-5 Amazon.in or official store product links, (2) any active deals or an exclusive promo code for our shoppers, and (3) their affiliate/commission program or partnerships contact so both sides benefit on every sale.',
      '- Include a polite 1-line opt-out P.S. ("If partnerships aren’t a priority right now, just reply no thanks and I won’t follow up.").',
      '- Return ONLY strict JSON: { "drafts": [ { "domain": "...", "subject": "...", "body": "..." } ] }',
    ].join('\n');

    const response = await withDeadline(
      ai.models.generateContent({
        model: PRIMARY_FREE_MODEL,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
      10_000,
      'Partnership email drafting',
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
        if (key && resultMap.has(key) && subject.length >= 8 && body.length >= 60) {
          resultMap.set(key, { subject, body });
        }
      }
    }
  } catch {
    // Gracefully keep deterministic high-converting BharatBazaro pitches
  }

  return resultMap;
}

export async function runDailySellerAutopilotBatch(input: {
  config?: Partial<SalesAutopilotConfig>;
  dryRun?: boolean;
  categoryOverride?: string;
  alreadyContactedEmails?: string[];
  alreadyContactedDomains?: string[];
  preDiscoveredSellers?: PreDiscoveredSellerInput[];
  skipAiDrafts?: boolean;
}): Promise<AutopilotRunRecord> {
  const startedAt = Date.now();
  const config = normalizeAutopilotConfig(input.config);
  const dryRun = input.dryRun === true;
  const categoryQuery =
    (input.categoryOverride ?? '').trim().slice(0, 180) ||
    pickDailyCategoryQuery(config.categories, config.dayCursor);

  const mailStatus = getSalesMailStatus();
  if (!dryRun && !mailStatus.configured) {
    throw new Error(
      'No outbound email provider configured yet. Add RESEND_API_KEY, BREVO_API_KEY, or SMTP_HOST/SMTP_USER/SMTP_PASS in Settings > Secrets (or Vercel Environment Variables), or run Preview Batch first.',
    );
  }

  const allContactedEmails = new Set<string>([
    ...processContactedEmails,
    ...(Array.isArray(input.alreadyContactedEmails) ? input.alreadyContactedEmails : []),
  ]);
  const allContactedDomains = new Set<string>([
    ...processContactedDomains,
    ...(Array.isArray(input.alreadyContactedDomains) ? input.alreadyContactedDomains : []),
  ]);

  // Step 1: Use Local-LLM pre-discovered sellers when provided (0s server discovery, avoids 504s!),
  // otherwise discover real sellers via deadline-capped Google Search.
  const preDiscovered = normalizePreDiscoveredSellers(input.preDiscoveredSellers, categoryQuery);
  const discovered =
    preDiscovered.length > 0
      ? preDiscovered
      : await discoverSellersViaGoogleSearch({
          categoryQuery,
          config,
          targetCount: config.dailyLimit,
          excludeDomains: Array.from(allContactedDomains),
        });

  // Step 2: Crawl each discovered seller website in parallel with strict 4.5s per-site cap and early-exit
  const enriched: Array<
    RawDiscoveredSeller & {
      contactEmail: string;
      emailSource: 'website_crawl' | 'google_search' | 'none';
      resolvedContactPage?: string;
    }
  > = [];

  const crawlPool = discovered.slice(0, Math.min(discovered.length, config.dailyLimit + 2));
  const crawlResults = await Promise.allSettled(
    crawlPool.map(async (seller) => {
      const fallbackResult = {
        ...seller,
        contactEmail:
          seller.searchEmail && isDeliverableSellerEmail(seller.searchEmail)
            ? seller.searchEmail
            : '',
        emailSource:
          seller.searchEmail && isDeliverableSellerEmail(seller.searchEmail)
            ? ('google_search' as const)
            : ('none' as const),
        resolvedContactPage: seller.contactPageUrl,
      };

      if (seller.skipCrawlIfEmailPresent && fallbackResult.contactEmail) {
        return fallbackResult;
      }

      const crawlPromise = (async () => {
        try {
          const crawl = await crawlCompanyBusinessEmails(seller.websiteUrl, {
            homeTimeoutMs: 3200,
            subpageTimeoutMs: 2400,
            maxSubpages: 3,
            stopOnFirstEmail: true,
          });
          const deliverable = crawl.emails.find((e) => isDeliverableSellerEmail(e.email));
          if (deliverable) {
            return {
              ...seller,
              contactEmail: deliverable.email,
              emailSource: 'website_crawl' as const,
              resolvedContactPage: crawl.contactPageUrl || seller.contactPageUrl,
            };
          }
          return {
            ...fallbackResult,
            resolvedContactPage: crawl.contactPageUrl || seller.contactPageUrl,
          };
        } catch {
          return fallbackResult;
        }
      })();

      const timeoutPromise = new Promise<typeof fallbackResult>((resolve) =>
        setTimeout(() => resolve(fallbackResult), 7000),
      );

      return Promise.race([crawlPromise, timeoutPromise]);
    }),
  );

  for (const res of crawlResults) {
    if (res.status === 'fulfilled') {
      enriched.push(res.value);
    }
  }

  // Step 3: Deduplicate & separate sellers with verified emails vs without public emails
  const withEmails = enriched.filter((s) => Boolean(s.contactEmail));
  const withoutEmails = enriched.filter((s) => !s.contactEmail);

  const { eligible, skippedDuplicates } = filterUnsentSellerCandidates(
    withEmails,
    allContactedEmails,
    allContactedDomains,
    config.dailyLimit,
  );

  const results: AutopilotSellerResult[] = [];
  let sentCount = 0;
  let draftCount = 0;
  let failedCount = 0;

  // Step 4: Draft tailored win-win partnership emails (skip Gemini if Local LLM will draft or budget time is tight)
  const skipAiDrafts = input.skipAiDrafts === true || Date.now() - startedAt > 28_000;
  const draftsByDomain = await draftSellerPartnershipEmailsBatch({
    sellers: eligible,
    config,
    skipAi: skipAiDrafts,
  });

  for (const seller of eligible) {
    const drafted =
      draftsByDomain.get(seller.domain) ??
      buildFallbackSellerPartnershipEmail({
        sellerName: seller.companyName,
        productFocus: seller.category,
        config,
      });
    const rowId = `ap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    if (dryRun) {
      draftCount += 1;
      results.push({
        id: rowId,
        companyName: seller.companyName,
        websiteUrl: seller.websiteUrl,
        domain: seller.domain,
        category: seller.category,
        marketplaceSignal: seller.marketplaceSignal,
        contactEmail: seller.contactEmail,
        emailSource: seller.emailSource,
        contactPageUrl: seller.resolvedContactPage,
        subject: drafted.subject,
        body: drafted.body,
        status: 'draft_ready',
      });
      continue;
    }

    try {
      const sent = await sendSalesServerEmail({
        to: seller.contactEmail,
        subject: drafted.subject,
        body: drafted.body,
        senderName: config.senderName,
      });
      processContactedEmails.add(seller.contactEmail);
      processContactedDomains.add(seller.domain);
      sentCount += 1;
      results.push({
        id: rowId,
        companyName: seller.companyName,
        websiteUrl: seller.websiteUrl,
        domain: seller.domain,
        category: seller.category,
        marketplaceSignal: seller.marketplaceSignal,
        contactEmail: seller.contactEmail,
        emailSource: seller.emailSource,
        contactPageUrl: seller.resolvedContactPage,
        subject: drafted.subject,
        body: drafted.body,
        status: 'sent',
        messageId: sent.id,
        provider: sent.provider,
      });
      // Brief stagger between sends for healthy sender reputation
      await new Promise((r) => setTimeout(r, 250));
    } catch (err) {
      failedCount += 1;
      results.push({
        id: rowId,
        companyName: seller.companyName,
        websiteUrl: seller.websiteUrl,
        domain: seller.domain,
        category: seller.category,
        marketplaceSignal: seller.marketplaceSignal,
        contactEmail: seller.contactEmail,
        emailSource: seller.emailSource,
        contactPageUrl: seller.resolvedContactPage,
        subject: drafted.subject,
        body: drafted.body,
        status: 'failed',
        error: err instanceof Error ? err.message : 'SMTP delivery failed',
      });
    }
  }

  for (const dup of skippedDuplicates) {
    results.push({
      id: `ap_dup_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      companyName: dup.companyName,
      websiteUrl: dup.websiteUrl,
      domain: dup.domain,
      category: dup.category,
      marketplaceSignal: dup.marketplaceSignal,
      contactEmail: dup.contactEmail,
      emailSource: dup.emailSource,
      contactPageUrl: dup.resolvedContactPage,
      subject: '',
      body: '',
      status: 'skipped_duplicate',
    });
  }

  for (const noMail of withoutEmails.slice(0, 6)) {
    results.push({
      id: `ap_nomail_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      companyName: noMail.companyName,
      websiteUrl: noMail.websiteUrl,
      domain: noMail.domain,
      category: noMail.category,
      marketplaceSignal: noMail.marketplaceSignal,
      contactEmail: '',
      emailSource: 'none',
      contactPageUrl: noMail.resolvedContactPage,
      subject: '',
      body: '',
      status: 'skipped_no_email',
    });
  }

  return {
    id: `run_${Date.now()}`,
    ranAt: new Date().toISOString(),
    dryRun,
    categoryQuery,
    discoveredCount: discovered.length,
    emailsFoundCount: withEmails.length,
    sentCount,
    draftCount,
    skippedCount: skippedDuplicates.length + Math.min(withoutEmails.length, 6),
    failedCount,
    durationMs: Date.now() - startedAt,
    results,
  };
}
