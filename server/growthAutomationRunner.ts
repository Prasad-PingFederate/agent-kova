/**
 * Multi-User Daily Growth Automation Server Runner
 * Executes a complete daily growth cycle for ANY agentkova.com user's niche & website:
 *   1. Live DNS SSRF-hardened website conversion audit
 *   2. Live Gemini + Google Search niche offer / deal discovery (INR or USD, any custom niche)
 *   3. Ready-to-post WhatsApp, Telegram & 15-second Reel script generation
 *   4. Optional DNS SSRF-hardened webhook dispatch (Activepieces / Make / Zapier / Slack / Telegram bridge)
 *   5. Optional Daily Growth Digest email via configured platform mailer (Brevo / Resend / Amazon SES / SMTP)
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  analyzeLiveSiteConversionHtml,
  buildTrackedAmazonUrl,
  computeDiscountPct,
  generateShortVideoScript,
  type GrowthSiteConfig,
  type ImpulseCategory,
  type ImpulseDealItem,
  type SiteConversionAuditReport,
} from '../src/lib/bharatBazaroEngine.ts';
import {
  buildDailyGrowthDigestEmail,
  buildDailyWebhookPayload,
  createBharatBazaroPresetProfile,
  formatCurrencyPrice,
  getUtcDateKey,
  isDailyRunDue,
  sanitizeGrowthProfile,
  type DeliveryDispatchStatus,
  type GrowthAutomationProfile,
  type GrowthDailyRunRecord,
  type GrowthRunTrigger,
} from '../src/lib/growthAutomationEngine.ts';
import { validatePublicWebsiteUrl } from '../src/lib/salesEngine.ts';
import {
  extractUsageMetadata,
  getGeminiClient,
  PRIMARY_FREE_MODEL,
} from './agentRunner.ts';
import { assertWithinBudget, recordGeminiUsage } from './budgetGuard.ts';
import { getSalesMailStatus, sendSalesServerEmail } from './salesMailer.ts';
import { assertDnsPublicWebsiteUrl } from './webReader.ts';

interface StoredServerProfileEntry {
  ownerId: string;
  email: string;
  profile: GrowthAutomationProfile;
  updatedAt: string;
}

const RUNTIME_PROFILES_FILE = path.join('/tmp', 'kova_growth_autopilot_profiles_v1.json');
const runtimeProfilesMap = new Map<string, StoredServerProfileEntry>();

function loadRuntimeProfilesFromDisk(): void {
  if (runtimeProfilesMap.size > 0) return;
  try {
    if (!fs.existsSync(RUNTIME_PROFILES_FILE)) return;
    const raw = fs.readFileSync(RUNTIME_PROFILES_FILE, 'utf8');
    const parsed = JSON.parse(raw) as StoredServerProfileEntry[];
    if (Array.isArray(parsed)) {
      for (const entry of parsed.slice(0, 200)) {
        if (entry && typeof entry.ownerId === 'string' && entry.profile) {
          runtimeProfilesMap.set(entry.ownerId, {
            ownerId: entry.ownerId,
            email: typeof entry.email === 'string' ? entry.email : '',
            profile: sanitizeGrowthProfile(entry.profile, entry.email),
            updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : new Date().toISOString(),
          });
        }
      }
    }
  } catch {
    // Ephemeral /tmp may be empty on cold serverless start — safe to ignore
  }
}

function persistRuntimeProfilesToDisk(): void {
  try {
    const entries = Array.from(runtimeProfilesMap.values()).slice(0, 200);
    fs.writeFileSync(RUNTIME_PROFILES_FILE, JSON.stringify(entries), 'utf8');
  } catch {
    // Ignore read-only filesystem environments
  }
}

export function registerUserGrowthProfileForCron(params: {
  ownerId: string;
  email: string;
  profile: GrowthAutomationProfile;
}): void {
  loadRuntimeProfilesFromDisk();
  const clean = sanitizeGrowthProfile(params.profile, params.email);
  runtimeProfilesMap.set(params.ownerId, {
    ownerId: params.ownerId,
    email: params.email.trim().toLowerCase(),
    profile: clean,
    updatedAt: new Date().toISOString(),
  });
  persistRuntimeProfilesToDisk();
}

export function loadScheduledGrowthProfiles(): Array<{
  ownerId: string;
  email: string;
  profile: GrowthAutomationProfile;
}> {
  loadRuntimeProfilesFromDisk();
  const merged = new Map<string, { ownerId: string; email: string; profile: GrowthAutomationProfile }>();

  // 1. Runtime opted-in profiles (persisted on persistent Node / Cloud Run containers)
  for (const [ownerId, entry] of runtimeProfilesMap.entries()) {
    merged.set(ownerId, {
      ownerId,
      email: entry.email,
      profile: entry.profile,
    });
  }

  // 2. Multi-user JSON env configuration (works on stateless Vercel Serverless Cron with zero IAM)
  const rawEnvJson = (process.env.GROWTH_CRON_PROFILES_JSON ?? '').trim();
  if (rawEnvJson) {
    try {
      const parsed = JSON.parse(rawEnvJson);
      if (Array.isArray(parsed)) {
        parsed.slice(0, 50).forEach((item, idx) => {
          if (!item || typeof item !== 'object') return;
          const rec = item as Partial<GrowthAutomationProfile> & { ownerId?: string; email?: string };
          const email = (rec.email ?? rec.dailyDigestEmail ?? '').toString().trim().toLowerCase();
          const ownerId =
            typeof rec.ownerId === 'string' && rec.ownerId.trim()
              ? rec.ownerId.trim().slice(0, 64)
              : `env_user_${idx + 1}`;
          merged.set(ownerId, {
            ownerId,
            email,
            profile: sanitizeGrowthProfile({ ...rec, dailyAutomationEnabled: rec.dailyAutomationEnabled ?? true }, email),
          });
        });
      }
    } catch (err) {
      console.warn(
        '[Growth Cron] Invalid GROWTH_CRON_PROFILES_JSON:',
        err instanceof Error ? err.message : 'parse error',
      );
    }
  }

  // 3. Fallback default profile when GROWTH_CRON_ENABLED=true and no explicit profiles exist
  if (merged.size === 0 && (process.env.GROWTH_CRON_ENABLED ?? '').toLowerCase() === 'true') {
    const ownerEmail = (process.env.GROWTH_DEFAULT_DIGEST_EMAIL ?? '').trim().toLowerCase();
    merged.set('default_owner', {
      ownerId: 'default_owner',
      email: ownerEmail,
      profile: createBharatBazaroPresetProfile(ownerEmail),
    });
  }

  return Array.from(merged.values());
}

export function getGrowthAutomationServerStatus(): {
  mailConfigured: boolean;
  mailProvider: string | null;
  mailFrom: string | null;
  cronScheduleUtc: string;
  registeredProfilesCount: number;
  envProfilesConfigured: boolean;
} {
  const mail = getSalesMailStatus();
  const profiles = loadScheduledGrowthProfiles();
  return {
    mailConfigured: mail.configured,
    mailProvider: mail.provider ?? null,
    mailFrom: mail.fromAddress ?? null,
    cronScheduleUtc: '03:00 UTC (8:30 AM IST daily)',
    registeredProfilesCount: profiles.filter((p) => p.profile.dailyAutomationEnabled).length,
    envProfilesConfigured: Boolean((process.env.GROWTH_CRON_PROFILES_JSON ?? '').trim()),
  };
}

function buildUniversalTrackedUrl(params: {
  rawTarget: string;
  title: string;
  profile: GrowthAutomationProfile;
}): { asin: string; url: string } {
  const { rawTarget, title, profile } = params;
  const trimmed = rawTarget.trim();

  // If user configured an affiliate tag and currency is INR (Amazon.in) or target is Amazon.in
  if (profile.affiliateTag && (profile.currency === 'INR' || /amazon\.in/i.test(trimmed))) {
    const built = buildTrackedAmazonUrl({
      asinOrUrl: trimmed || title,
      associateTag: profile.affiliateTag,
      subtag: `kova-${profile.category}`,
    });
    return { asin: built.asin || '', url: built.url };
  }

  // If user configured an affiliate tag on Amazon.com (USD)
  if (profile.affiliateTag && /amazon\.com/i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      u.searchParams.set('tag', profile.affiliateTag);
      return { asin: '', url: u.toString() };
    } catch {
      // fall through
    }
  }

  // If rawTarget is already a valid https URL, keep it (appending affiliate ref if configured)
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      if (profile.affiliateTag && !u.searchParams.has('tag') && !u.searchParams.has('ref')) {
        u.searchParams.set('ref', profile.affiliateTag);
      }
      return { asin: '', url: u.toString() };
    } catch {
      // fall through
    }
  }

  // Fallback search link tailored to currency/market
  const searchBase =
    profile.currency === 'INR'
      ? `https://www.amazon.in/s?k=${encodeURIComponent(title)}`
      : `https://www.google.com/search?q=${encodeURIComponent(`${title} ${profile.niche}`)}`;
  if (profile.currency === 'INR' && profile.affiliateTag) {
    const u = new URL(searchBase);
    u.searchParams.set('tag', profile.affiliateTag);
    return { asin: '', url: u.toString() };
  }
  return { asin: '', url: searchBase };
}

export async function runLiveSiteAuditForProfile(
  profile: GrowthAutomationProfile,
): Promise<{ audit: SiteConversionAuditReport | null; auditError: string | null }> {
  const checked = validatePublicWebsiteUrl(profile.siteUrl);
  if (!checked.ok) {
    return { audit: null, auditError: checked.error || 'Invalid website URL.' };
  }

  try {
    const verifiedUrl = await assertDnsPublicWebsiteUrl(checked.url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const upstream = await fetch(verifiedUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (compatible; KovaDailyGrowthAuditor/1.0; +https://agentkova.com)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        },
      });
      clearTimeout(timer);
      const rawHtml = (await upstream.text()).slice(0, 450_000);
      const report = analyzeLiveSiteConversionHtml({
        html: rawHtml,
        url: upstream.url || verifiedUrl,
        httpStatus: upstream.status,
        expectedTag: profile.affiliateTag,
      });
      return { audit: report, auditError: null };
    } catch (fetchErr) {
      clearTimeout(timer);
      return {
        audit: null,
        auditError: fetchErr instanceof Error ? fetchErr.message : 'Unable to reach website.',
      };
    }
  } catch (ssrfErr) {
    return {
      audit: null,
      auditError: ssrfErr instanceof Error ? ssrfErr.message : 'Blocked non-public URL.',
    };
  }
}

export async function discoverNicheDealsForProfile(
  profile: GrowthAutomationProfile,
): Promise<{ deals: ImpulseDealItem[]; modelUsed: string; error?: string }> {
  assertWithinBudget();
  const ai = getGeminiClient();
  const priceCapStr = formatCurrencyPrice(profile.maxPrice, profile.currency);
  const marketHint =
    profile.currency === 'INR'
      ? 'India (Amazon.in / Indian D2C stores) in INR'
      : 'Global / US market (Amazon.com / direct brand stores) in USD';

  const categoryToImpulse: ImpulseCategory =
    profile.category === 'custom_niche' ? 'daily_essentials' : profile.category;

  const response = await ai.models.generateContent({
    model: PRIMARY_FREE_MODEL,
    contents: [
      `Find 5 real, popular, high-converting products or offers in this niche: "${profile.niche}".`,
      `Target market: ${marketHint}. Maximum selling price: ${priceCapStr}.`,
      `Brand / curator site context: ${profile.brandName} (${profile.siteUrl}).`,
      `Return ONLY a valid JSON array (no markdown fences) of 5 objects with keys:`,
      `- "title": exact concise product or offer title`,
      `- "asinOrUrl": real public product URL (prefer Amazon /dp/ASIN or official store URL) or clean product search query`,
      `- "price": realistic current selling price integer in ${profile.currency} (<= ${profile.maxPrice})`,
      `- "mrp": realistic regular/list price integer in ${profile.currency} (> price)`,
      `- "hookNote": 1 short compelling sentence explaining why shoppers in this niche buy this today`,
    ].join('\n'),
    config: {
      tools: [{ googleSearch: {} }],
      temperature: 0.35,
      maxOutputTokens: 1400,
    },
  });

  const usage = extractUsageMetadata(response);
  recordGeminiUsage({
    model: PRIMARY_FREE_MODEL,
    promptTokens: usage.promptTokens,
    outputTokens: usage.outputTokens,
  });

  const rawText = (response.text ?? '').trim();
  const jsonMatch = rawText.match(/\[[\s\S]*\]/);
  if (!jsonMatch) {
    return {
      deals: [],
      modelUsed: PRIMARY_FREE_MODEL,
      error: 'Could not parse structured niche offers from live search.',
    };
  }

  const parsed = JSON.parse(jsonMatch[0]) as Array<{
    title?: unknown;
    asinOrUrl?: unknown;
    price?: unknown;
    priceInr?: unknown;
    mrp?: unknown;
    mrpInr?: unknown;
    hookNote?: unknown;
  }>;

  const now = new Date().toISOString();
  const deals: ImpulseDealItem[] = parsed
    .slice(0, 5)
    .filter((item) => typeof item.title === 'string' && item.title.trim().length > 3)
    .map((item, idx) => {
      const title = String(item.title).trim().slice(0, 140);
      const rawTarget =
        typeof item.asinOrUrl === 'string' && item.asinOrUrl.trim() ? item.asinOrUrl.trim() : title;
      const built = buildUniversalTrackedUrl({ rawTarget, title, profile });
      const rawPrice = Number(item.price ?? item.priceInr);
      const price = Number.isFinite(rawPrice) && rawPrice > 0
        ? Math.min(profile.maxPrice, Math.max(1, Math.round(rawPrice)))
        : Math.max(1, Math.round(profile.maxPrice * 0.6));
      const rawMrp = Number(item.mrp ?? item.mrpInr);
      const mrp = Number.isFinite(rawMrp) && rawMrp > price
        ? Math.round(rawMrp)
        : Math.round(price * 1.45);
      return {
        id: `daily_${Date.now().toString(36)}_${idx}`,
        title,
        asin: built.asin,
        sourceUrl: rawTarget,
        trackedUrl: built.url,
        category: categoryToImpulse,
        priceInr: price,
        mrpInr: mrp,
        discountPct: computeDiscountPct(price, mrp),
        hookNote:
          typeof item.hookNote === 'string' && item.hookNote.trim()
            ? item.hookNote.trim().slice(0, 180)
            : `High-converting daily pick for ${profile.niche}.`,
        addedAt: now,
      };
    });

  return { deals, modelUsed: PRIMARY_FREE_MODEL };
}

export async function runDailyGrowthCycleForProfile(params: {
  profile: GrowthAutomationProfile;
  trigger: GrowthRunTrigger;
  authenticatedEmail?: string | null;
  dryRun?: boolean;
}): Promise<{
  runRecord: GrowthDailyRunRecord;
  audit: SiteConversionAuditReport | null;
  auditError: string | null;
  deals: ImpulseDealItem[];
  dealsError: string | null;
  reelScript: string;
  digestSubject: string;
  mailProviderConfigured: boolean;
  emailNote?: string;
  webhookNote?: string;
}> {
  const cleanProfile = sanitizeGrowthProfile(params.profile, params.authenticatedEmail ?? '');
  const dateKey = getUtcDateKey();
  const dryRun = params.dryRun === true;

  // 1. Live Site Audit + 2. Live Niche Deal Discovery in parallel
  const [auditOutcome, dealsOutcome] = await Promise.all([
    runLiveSiteAuditForProfile(cleanProfile),
    discoverNicheDealsForProfile(cleanProfile).catch((err) => ({
      deals: [] as ImpulseDealItem[],
      modelUsed: PRIMARY_FREE_MODEL,
      error: err instanceof Error ? err.message : 'Live niche discovery failed.',
    })),
  ]);

  const audit = auditOutcome.audit;
  const deals = dealsOutcome.deals;
  const criticalIssuesCount = audit
    ? audit.checks.filter((c) => c.severity === 'critical').length
    : 0;

  const siteConfig: GrowthSiteConfig = {
    siteUrl: cleanProfile.siteUrl,
    siteName: cleanProfile.brandName,
    amazonTag: cleanProfile.affiliateTag,
    whatsappGroupUrl: cleanProfile.whatsappGroupUrl,
    telegramChannelUrl: cleanProfile.telegramChannelUrl,
    instagramHandle: cleanProfile.instagramHandle,
  };
  const reelScript = generateShortVideoScript(deals, siteConfig);
  const digest = buildDailyGrowthDigestEmail({
    profile: cleanProfile,
    dateKey,
    audit,
    deals,
    reelScript,
  });

  // 3. Optional Webhook Dispatch (Activepieces / Make / Zapier / Slack / Telegram bridge)
  let webhookStatus: DeliveryDispatchStatus = 'skipped';
  let webhookNote: string | undefined;
  if (cleanProfile.webhookUrl && !dryRun) {
    const checkedHook = validatePublicWebsiteUrl(cleanProfile.webhookUrl);
    if (!checkedHook.ok) {
      webhookStatus = 'failed';
      webhookNote = checkedHook.error || 'Invalid webhook URL.';
    } else {
      try {
        const verifiedHookUrl = await assertDnsPublicWebsiteUrl(checkedHook.url);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const hookRes = await fetch(verifiedHookUrl, {
            method: 'POST',
            signal: controller.signal,
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': 'KovaDailyGrowthWebhook/1.0 (+https://agentkova.com)',
            },
            body: JSON.stringify(
              buildDailyWebhookPayload({
                profile: cleanProfile,
                dateKey,
                trigger: params.trigger,
                audit,
                deals,
                reelScript,
              }),
            ),
          });
          clearTimeout(timer);
          if (hookRes.ok) {
            webhookStatus = 'sent';
            webhookNote = `Delivered HTTP ${hookRes.status}`;
          } else {
            webhookStatus = 'failed';
            webhookNote = `Webhook returned HTTP ${hookRes.status}`;
          }
        } catch (err) {
          clearTimeout(timer);
          webhookStatus = 'failed';
          webhookNote = err instanceof Error ? err.message : 'Webhook request failed.';
        }
      } catch (err) {
        webhookStatus = 'failed';
        webhookNote = err instanceof Error ? err.message : 'Blocked non-public webhook URL.';
      }
    }
  }

  // 4. Optional Daily Growth Digest Email (Strict self-only recipient guard for user-triggered runs)
  const mailStatus = getSalesMailStatus();
  let emailDigestStatus: DeliveryDispatchStatus = 'skipped';
  let emailNote: string | undefined;

  if (cleanProfile.sendDailyEmailDigest && cleanProfile.dailyDigestEmail && !dryRun) {
    const targetEmail = cleanProfile.dailyDigestEmail.trim().toLowerCase();
    const verifiedCallerEmail = (params.authenticatedEmail ?? '').trim().toLowerCase();
    const recipientAuthorized =
      params.trigger === 'server_cron' ||
      (Boolean(verifiedCallerEmail) && verifiedCallerEmail === targetEmail);

    if (!mailStatus.configured) {
      emailDigestStatus = 'skipped';
      emailNote =
        'No server mail provider configured yet (add BREVO_API_KEY, RESEND_API_KEY, or SMTP_* in Vercel Env Vars).';
    } else if (!recipientAuthorized) {
      emailDigestStatus = 'skipped';
      emailNote =
        'Sign in with Google matching your digest email to send daily briefs directly to your inbox.';
    } else {
      try {
        await sendSalesServerEmail({
          to: targetEmail,
          subject: digest.subject,
          body: digest.text,
          senderName: `${cleanProfile.brandName} · AgentKova`,
        });
        emailDigestStatus = 'sent';
        emailNote = `Sent via ${mailStatus.provider ?? 'server mailer'} to ${targetEmail}`;
      } catch (err) {
        emailDigestStatus = 'failed';
        emailNote = err instanceof Error ? err.message : 'Digest email delivery failed.';
      }
    }
  }

  const runStatus =
    audit === null && deals.length === 0
      ? 'failed'
      : audit === null || deals.length === 0 || emailDigestStatus === 'failed' || webhookStatus === 'failed'
        ? 'partial'
        : 'completed';

  const summaryParts = [
    audit
      ? `Site HTTP ${audit.httpStatus} (${criticalIssuesCount} critical)`
      : `Audit skipped (${auditOutcome.auditError ?? 'unreachable'})`,
    deals.length > 0
      ? `${deals.length} fresh niche deal(s)`
      : `0 deals (${'error' in dealsOutcome && dealsOutcome.error ? dealsOutcome.error.slice(0, 120) : 'none returned'})`,
    `Digest: ${emailDigestStatus}`,
    cleanProfile.webhookUrl ? `Webhook: ${webhookStatus}` : null,
  ].filter(Boolean);

  const runRecord: GrowthDailyRunRecord = {
    id: `run_${dateKey.replace(/-/g, '')}_${Date.now().toString(36)}`,
    dateKey,
    trigger: params.trigger,
    status: runStatus,
    siteUrl: cleanProfile.siteUrl,
    niche: cleanProfile.niche,
    criticalIssuesCount,
    dealsDiscoveredCount: deals.length,
    emailDigestStatus,
    webhookStatus,
    summary: summaryParts.join(' · ').slice(0, 1000),
    createdAt: new Date().toISOString(),
  };

  return {
    runRecord,
    audit,
    auditError: auditOutcome.auditError,
    deals,
    dealsError: 'error' in dealsOutcome ? dealsOutcome.error ?? null : null,
    reelScript,
    digestSubject: digest.subject,
    mailProviderConfigured: mailStatus.configured,
    emailNote,
    webhookNote,
  };
}

export async function runMultiUserGrowthCronBatch(options?: {
  force?: boolean;
  dryRun?: boolean;
  maxUsers?: number;
}): Promise<{
  dateKey: string;
  evaluatedCount: number;
  executedCount: number;
  skippedCount: number;
  results: Array<{
    ownerId: string;
    brandName: string;
    niche: string;
    status: string;
    summary: string;
  }>;
}> {
  const now = new Date();
  const dateKey = getUtcDateKey(now);
  const profiles = loadScheduledGrowthProfiles();
  const maxUsers = Math.max(1, Math.min(15, options?.maxUsers ?? 10));
  const results: Array<{
    ownerId: string;
    brandName: string;
    niche: string;
    status: string;
    summary: string;
  }> = [];

  let executedCount = 0;
  let skippedCount = 0;

  for (const entry of profiles) {
    if (executedCount >= maxUsers) break;
    const due = options?.force
      ? entry.profile.dailyAutomationEnabled
      : isDailyRunDue(entry.profile, now);

    if (!due) {
      skippedCount += 1;
      continue;
    }

    try {
      const outcome = await runDailyGrowthCycleForProfile({
        profile: entry.profile,
        trigger: 'server_cron',
        authenticatedEmail: entry.email,
        dryRun: options?.dryRun,
      });
      executedCount += 1;
      // Update runtime registry lastRunDateKey to prevent double-runs on persistent servers
      if (!options?.dryRun && runtimeProfilesMap.has(entry.ownerId)) {
        const existing = runtimeProfilesMap.get(entry.ownerId)!;
        existing.profile = {
          ...existing.profile,
          lastRunDateKey: dateKey,
          totalRuns: existing.profile.totalRuns + 1,
        };
        persistRuntimeProfilesToDisk();
      }
      results.push({
        ownerId: entry.ownerId,
        brandName: entry.profile.brandName,
        niche: entry.profile.niche,
        status: outcome.runRecord.status,
        summary: outcome.runRecord.summary,
      });
    } catch (err) {
      results.push({
        ownerId: entry.ownerId,
        brandName: entry.profile.brandName,
        niche: entry.profile.niche,
        status: 'failed',
        summary: err instanceof Error ? err.message : 'Cron execution failed.',
      });
    }
  }

  return {
    dateKey,
    evaluatedCount: profiles.length,
    executedCount,
    skippedCount,
    results,
  };
}
