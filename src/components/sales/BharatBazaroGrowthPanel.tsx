import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Film,
  Globe,
  Loader2,
  Plus,
  Search,
  Send,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import {
  buildD2CSalesLeadFromTarget,
  buildTrackedAmazonUrl,
  computeDiscountPct,
  generateHomepageDealCardsHtml,
  generateSeoHeadFixSnippet,
  generateShortVideoScript,
  generateTelegramDealPost,
  generateWhatsAppDealBlast,
  INDIAN_D2C_IMPULSE_BRANDS,
  type BharatBazaroGrowthStore,
  type ImpulseCategory,
  type ImpulseDealItem,
  type IndianD2CBrandTarget,
  type SiteConversionAuditReport,
} from '../../lib/bharatBazaroEngine.ts';
import {
  formatCurrencyPrice,
  type GrowthAutomationProfile,
  type GrowthDailyRunRecord,
} from '../../lib/growthAutomationEngine.ts';
import { buildWhatsAppDeepLink } from '../../lib/salesOsEngine.ts';
import type { SalesLead } from '../../lib/types.ts';
import { DailyGrowthAutopilotTab } from './DailyGrowthAutopilotTab.tsx';

interface BharatBazaroGrowthPanelProps {
  store: BharatBazaroGrowthStore;
  profile: GrowthAutomationProfile;
  runs: GrowthDailyRunRecord[];
  userId?: string;
  userEmail?: string;
  isOwnerAccount?: boolean;
  runningDaily: boolean;
  savingProfile: boolean;
  existingLeads: SalesLead[];
  senderName: string;
  onUpdateStore: (updater: (prev: BharatBazaroGrowthStore) => BharatBazaroGrowthStore) => void;
  onChangeProfile: (updater: (prev: GrowthAutomationProfile) => GrowthAutomationProfile) => void;
  onSaveProfile: (nextProfile?: GrowthAutomationProfile) => Promise<void>;
  onRunDailyNow: () => Promise<void>;
  onDeleteRun: (runId: string) => void;
  onOpenCustomMailModal?: () => void;
  onImportD2CLeads: (newLeads: SalesLead[]) => number;
  onNotify: (notice: { ok: boolean; text: string }) => void;
}

type GrowthSubTab = 'autopilot' | 'audit' | 'deals' | 'reels' | 'd2c';

const CATEGORY_LABELS: Record<ImpulseCategory, string> = {
  chargers_cables: 'Chargers & Cables',
  earbuds_audio: 'Earbuds & Audio',
  kitchen_home: 'Kitchen & Home',
  grooming_fitness: 'Grooming & Fitness',
  daily_essentials: 'Daily Essentials',
};

export const BharatBazaroGrowthPanel: React.FC<BharatBazaroGrowthPanelProps> = ({
  store,
  profile,
  runs,
  userId,
  userEmail,
  isOwnerAccount = false,
  runningDaily,
  savingProfile,
  existingLeads,
  senderName,
  onUpdateStore,
  onChangeProfile,
  onSaveProfile,
  onRunDailyNow,
  onDeleteRun,
  onOpenCustomMailModal,
  onImportD2CLeads,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<GrowthSubTab>('autopilot');
  const [auditing, setAuditing] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Add manual impulse deal form
  const [dealTitle, setDealTitle] = useState('');
  const [dealUrlOrAsin, setDealUrlOrAsin] = useState('');
  const [dealPrice, setDealPrice] = useState('399');
  const [dealMrp, setDealMrp] = useState('999');
  const [dealCategory, setDealCategory] = useState<ImpulseCategory>('chargers_cables');
  const [dealHook, setDealHook] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Live Gemini sub-₹999 search
  const [findingDeals, setFindingDeals] = useState(false);
  const [findCategory, setFindCategory] = useState<ImpulseCategory>('chargers_cables');

  const copyText = async (key: string, text: string) => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800);
    } else {
      onNotify({ ok: false, text: 'Could not copy automatically — select and copy from the preview box.' });
    }
  };

  const handleRunLiveAudit = async () => {
    if (auditing) return;
    setAuditing(true);
    setAuditError(null);
    try {
      const res = await fetch('/api/sales/bharatbazaro-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: store.config.siteUrl,
          expectedTag: store.config.amazonTag,
        }),
      });
      const data = (await res.json()) as SiteConversionAuditReport & { error?: string };
      if (!res.ok || !Array.isArray(data.checks)) {
        throw new Error(data.error || 'Unable to run live conversion audit.');
      }
      onUpdateStore((prev) => ({ ...prev, lastAudit: data }));
      const criticals = data.checks.filter((c) => c.severity === 'critical').length;
      onNotify({
        ok: criticals === 0,
        text:
          criticals > 0
            ? `Live audit finished on ${data.url}: found ${criticals} critical conversion issue(s). Copy the Fix Kit below.`
            : `Live audit passed on ${data.url} with zero critical issues.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Live audit failed.';
      setAuditError(msg);
    } finally {
      setAuditing(false);
    }
  };

  const handleAddManualDeal = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = dealTitle.trim();
    const cleanTarget = dealUrlOrAsin.trim();
    const priceInr = Math.round(Number(dealPrice));
    const mrpInr = Math.round(Number(dealMrp)) || Math.round(priceInr * 1.8);

    if (!cleanTitle || !cleanTarget) {
      setFormError('Enter both a product title and an Amazon.in link or 10-character ASIN.');
      return;
    }
    if (!Number.isFinite(priceInr) || priceInr <= 0) {
      setFormError('Enter a valid selling price in INR (e.g. 399).');
      return;
    }

    setFormError(null);
    const built = buildTrackedAmazonUrl({
      asinOrUrl: cleanTarget,
      associateTag: store.config.amazonTag,
      subtag: `bb-${dealCategory}`,
    });

    const newItem: ImpulseDealItem = {
      id: `imp_${Date.now().toString(36)}`,
      title: cleanTitle,
      asin: built.asin || '',
      sourceUrl: cleanTarget,
      trackedUrl: built.url,
      category: dealCategory,
      priceInr,
      mrpInr: Math.max(mrpInr, priceInr),
      discountPct: computeDiscountPct(priceInr, Math.max(mrpInr, priceInr)),
      hookNote: dealHook.trim() || 'Everyday sub-₹999 impulse buy that activates 24h Amazon cart commission.',
      addedAt: new Date().toISOString(),
    };

    onUpdateStore((prev) => ({
      ...prev,
      deals: [newItem, ...prev.deals].slice(0, 40),
    }));
    setDealTitle('');
    setDealUrlOrAsin('');
    setDealHook('');
    onNotify({
      ok: true,
      text: `Added tracked deal (${newItem.title}) with tag=${store.config.amazonTag}.`,
    });
  };

  const handleFindLiveImpulseDeals = async () => {
    if (findingDeals) return;
    setFindingDeals(true);
    try {
      const res = await fetch('/api/sales/impulse-deals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: findCategory,
          associateTag: store.config.amazonTag,
          maxPriceInr: 999,
        }),
      });
      const data = (await res.json()) as { deals?: ImpulseDealItem[]; error?: string };
      if (!res.ok || !Array.isArray(data.deals) || data.deals.length === 0) {
        throw new Error(data.error || 'Could not fetch live sub-₹999 deals right now.');
      }
      onUpdateStore((prev) => ({
        ...prev,
        deals: [...data.deals!, ...prev.deals].slice(0, 40),
      }));
      onNotify({
        ok: true,
        text: `Loaded ${data.deals.length} live sub-₹999 ${CATEGORY_LABELS[findCategory]} deals tracked with tag=${store.config.amazonTag}.`,
      });
    } catch (err) {
      onNotify({
        ok: false,
        text: err instanceof Error ? err.message : 'Live deal discovery failed.',
      });
    } finally {
      setFindingDeals(false);
    }
  };

  const handleDeleteDeal = (id: string) => {
    onUpdateStore((prev) => ({
      ...prev,
      deals: prev.deals.filter((d) => d.id !== id),
    }));
  };

  const incrementWhatsAppCount = () => {
    onUpdateStore((prev) => ({
      ...prev,
      sprint: { ...prev.sprint, whatsappBlastsSent: prev.sprint.whatsappBlastsSent + 1 },
    }));
  };

  const incrementTelegramCount = () => {
    onUpdateStore((prev) => ({
      ...prev,
      sprint: { ...prev.sprint, telegramPostsSent: prev.sprint.telegramPostsSent + 1 },
    }));
  };

  const seoHeadSnippet = useMemo(() => generateSeoHeadFixSnippet(store.config), [store.config]);
  const homepageCardsHtml = useMemo(
    () => generateHomepageDealCardsHtml(store.deals, store.config),
    [store.deals, store.config],
  );
  const shortVideoScript = useMemo(
    () => generateShortVideoScript(store.deals, store.config),
    [store.deals, store.config],
  );
  const amazonTagTestUrl = useMemo(
    () =>
      buildTrackedAmazonUrl({
        asinOrUrl: store.deals[0]?.trackedUrl || 'deals under 499',
        associateTag: store.config.amazonTag,
        subtag: 'bb-tag-check',
      }).url,
    [store.deals, store.config.amazonTag],
  );

  const importedDomains = useMemo(() => {
    const set = new Set<string>();
    for (const l of existingLeads) {
      try {
        set.add(new URL(l.websiteUrl).hostname.toLowerCase().replace(/^www\./, ''));
      } catch {
        set.add(l.companyName.toLowerCase());
      }
    }
    return set;
  }, [existingLeads]);

  const handleImportTargets = (targets: IndianD2CBrandTarget[]) => {
    const built = targets.map((t) =>
      buildD2CSalesLeadFromTarget(t, store.config, senderName || profile.brandName || 'Team'),
    );
    const addedCount = onImportD2CLeads(built);
    onUpdateStore((prev) => ({
      ...prev,
      sprint: {
        ...prev.sprint,
        d2cBrandsPitched: prev.sprint.d2cBrandsPitched + Math.max(addedCount, 0),
      },
    }));
    onNotify({
      ok: true,
      text:
        addedCount > 0
          ? `Added ${addedCount} Indian D2C brand(s) to your Sales CRM with pre-drafted zero-fee pitches. Click "Scan" or open Email Outreach to send.`
          : 'All selected Indian D2C brands are already in your CRM pipeline.',
    });
  };

  const subTabs: Array<{ id: GrowthSubTab; label: string; icon: React.ReactNode }> = [
    {
      id: 'autopilot',
      label: `Daily Autopilot (${runs.length})`,
      icon: <CalendarClock className="w-3.5 h-3.5" />,
    },
    { id: 'audit', label: 'Site Audit & Fix Kit', icon: <Globe className="w-3.5 h-3.5" /> },
    {
      id: 'deals',
      label: `Daily Offers (${store.deals.length})`,
      icon: <ShoppingBag className="w-3.5 h-3.5" />,
    },
    { id: 'reels', label: 'Reels / Shorts Script', icon: <Film className="w-3.5 h-3.5" /> },
    {
      id: 'd2c',
      label: `D2C Partner Brands (${INDIAN_D2C_IMPULSE_BRANDS.length})`,
      icon: <Building2 className="w-3.5 h-3.5" />,
    },
  ];

  return (
    <div className="space-y-4 max-w-5xl">
      {/* Daily Growth Execution Strip */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            {profile.brandName} · Daily Sales Growth Engine · {store.sprint.dateKey}
          </h2>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
            <span>
              Niche:{' '}
              <strong className="text-slate-900 dark:text-slate-100 font-sans">
                {profile.niche.length > 42 ? `${profile.niche.slice(0, 42).trim()}…` : profile.niche}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Cap: <strong className="text-slate-900 dark:text-slate-100">{formatCurrencyPrice(profile.maxPrice, profile.currency)}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              WhatsApp: <strong className="text-slate-900 dark:text-slate-100">{store.sprint.whatsappBlastsSent}/5</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Telegram: <strong className="text-slate-900 dark:text-slate-100">{store.sprint.telegramPostsSent}/5</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Reels: <strong className="text-slate-900 dark:text-slate-100">{store.sprint.reelsScripted}/1</strong>
            </span>
          </div>
        </div>

        <button
          type="button"
          disabled={auditing}
          onClick={() => void handleRunLiveAudit()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
        >
          {auditing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Globe className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          {auditing ? 'Auditing Live Site…' : 'Run Live Site Audit'}
        </button>
      </div>

      {/* Sub-navigation Tabs */}
      <div
        role="tablist"
        aria-label="Growth and daily automation modules"
        className="flex items-center gap-1 pb-2.5 border-b border-slate-200 dark:border-slate-800 overflow-x-auto"
      >
        {subTabs.map((t) => {
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-slate-900 dark:bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 0: Multi-User Daily Autopilot (All agentkova.com Users) */}
      {subTab === 'autopilot' && (
        <DailyGrowthAutopilotTab
          profile={profile}
          runs={runs}
          userId={userId}
          userEmail={userEmail}
          isOwnerAccount={isOwnerAccount}
          runningDaily={runningDaily}
          savingProfile={savingProfile}
          onChangeProfile={onChangeProfile}
          onSaveProfile={onSaveProfile}
          onRunDailyNow={onRunDailyNow}
          onDeleteRun={onDeleteRun}
          onOpenCustomMailModal={onOpenCustomMailModal}
        />
      )}

      {/* TAB 1: Live Site Conversion Audit & Copy-Paste Fix Kit */}
      {subTab === 'audit' && (
        <div className="space-y-4">
          {/* Site & Associate Config */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label htmlFor="bb-site-url" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Website URL
              </label>
              <input
                id="bb-site-url"
                type="url"
                value={store.config.siteUrl}
                onChange={(e) =>
                  onUpdateStore((prev) => ({
                    ...prev,
                    config: { ...prev.config, siteUrl: e.target.value },
                  }))
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="bb-amazon-tag" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Amazon Associates Tag
              </label>
              <input
                id="bb-amazon-tag"
                type="text"
                value={store.config.amazonTag}
                onChange={(e) =>
                  onUpdateStore((prev) => ({
                    ...prev,
                    config: { ...prev.config, amazonTag: e.target.value },
                  }))
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="bb-wa-group" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                WhatsApp Group URL
              </label>
              <input
                id="bb-wa-group"
                type="url"
                value={store.config.whatsappGroupUrl}
                onChange={(e) =>
                  onUpdateStore((prev) => ({
                    ...prev,
                    config: { ...prev.config, whatsappGroupUrl: e.target.value },
                  }))
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="bb-tg-channel" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Telegram Channel URL
              </label>
              <input
                id="bb-tg-channel"
                type="url"
                value={store.config.telegramChannelUrl}
                onChange={(e) =>
                  onUpdateStore((prev) => ({
                    ...prev,
                    config: { ...prev.config, telegramChannelUrl: e.target.value },
                  }))
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {auditError && (
            <div role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
              {auditError}
            </div>
          )}

          {/* Live Audit Results */}
          {store.lastAudit ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] divide-y divide-slate-100 dark:divide-slate-800">
              <div className="p-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Live Conversion Report · {store.lastAudit.url}
                  </h3>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    HTTP {store.lastAudit.httpStatus} · {store.lastAudit.trackedLinkCount}/{store.lastAudit.amazonLinkCount} tracked Amazon links · {store.lastAudit.sub999PriceCount} sub-₹999 deals detected
                  </p>
                </div>
                <a
                  href={amazonTagTestUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    onUpdateStore((prev) => ({
                      ...prev,
                      sprint: { ...prev.sprint, amazonTagTested: true },
                    }))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  {store.sprint.amazonTagTested ? 'Tag Tested on Amazon' : 'Verify Tag Click on Amazon'}
                </a>
              </div>

              {store.lastAudit.checks.map((chk) => (
                <div key={chk.id} className="p-4 flex items-start justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      {chk.severity === 'pass' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                      ) : (
                        <AlertTriangle
                          className={`w-4 h-4 shrink-0 ${
                            chk.severity === 'critical'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                          aria-hidden="true"
                        />
                      )}
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {chk.label}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span
                        className={`font-mono text-[11px] font-semibold uppercase ${
                          chk.severity === 'critical'
                            ? 'text-red-600 dark:text-red-400'
                            : chk.severity === 'warning'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {chk.severity}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300">
                      Observed: {chk.observed}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Fix: {chk.recommendation}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Audit {store.config.siteUrl} Live Right Now
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Checks your live HTML for the truncated meta description, empty homepage deal grid, hero pricing over ₹1,499, and Amazon Associates tag tracking.
                </p>
              </div>
              <button
                type="button"
                disabled={auditing}
                onClick={() => void handleRunLiveAudit()}
                className="px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 hover:opacity-90 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                Scan Live Site
              </button>
            </div>
          )}

          {/* Copy-Paste Fix Kit for bharatbazaro.com */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Fix 1: Ready-to-Paste SEO &lt;head&gt; Tags
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Replaces missing or truncated meta description on {store.config.siteUrl || profile.siteUrl || 'your website'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void copyText('seo_head', seoHeadSnippet);
                    onUpdateStore((prev) => ({
                      ...prev,
                      sprint: { ...prev.sprint, siteFixesCopied: true },
                    }));
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                >
                  {copiedKey === 'seo_head' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {copiedKey === 'seo_head' ? 'Copied' : 'Copy HTML'}
                </button>
              </div>
              <pre className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-[11px] font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap overflow-x-auto max-h-56">
                {seoHeadSnippet}
              </pre>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Fix 2: High-Converting Homepage Offer Grid HTML
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Populates your homepage with {Math.min(6, store.deals.length)} ready-to-buy offers under {formatCurrencyPrice(profile.maxPrice, profile.currency)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void copyText('html_cards', homepageCardsHtml);
                    onUpdateStore((prev) => ({
                      ...prev,
                      sprint: { ...prev.sprint, siteFixesCopied: true },
                    }));
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                >
                  {copiedKey === 'html_cards' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {copiedKey === 'html_cards' ? 'Copied' : 'Copy Grid'}
                </button>
              </div>
              <pre className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-[11px] font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap overflow-x-auto max-h-56">
                {homepageCardsHtml}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Sub-₹999 Impulse Deal Builder + Live Deal Finder + WhatsApp/Telegram Blasts */}
      {subTab === 'deals' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-4">
            {/* Add Amazon.in Deal Form */}
            <form
              onSubmit={handleAddManualDeal}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3"
            >
              <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Add Sub-₹999 Amazon.in Deal (Auto-Tracks with tag={store.config.amazonTag})
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  aria-label="Deal product title"
                  value={dealTitle}
                  onChange={(e) => setDealTitle(e.target.value)}
                  placeholder="Product title (e.g. Portronics 20W Type-C Charger)"
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  aria-label="Amazon.in URL or ASIN"
                  value={dealUrlOrAsin}
                  onChange={(e) => setDealUrlOrAsin(e.target.value)}
                  placeholder="Paste Amazon.in URL or ASIN (e.g. B09G9BL5CP)"
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <input
                  type="number"
                  aria-label="Selling price INR"
                  value={dealPrice}
                  onChange={(e) => setDealPrice(e.target.value)}
                  min={49}
                  placeholder="Deal ₹"
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
                <input
                  type="number"
                  aria-label="MRP INR"
                  value={dealMrp}
                  onChange={(e) => setDealMrp(e.target.value)}
                  min={99}
                  placeholder="MRP ₹"
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
                <select
                  aria-label="Deal category"
                  value={dealCategory}
                  onChange={(e) => setDealCategory(e.target.value as ImpulseCategory)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                >
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Add Deal
                </button>
              </div>
              {formError && <p className="text-xs text-red-600 dark:text-red-400">{formError}</p>}
            </form>

            {/* Live AI Deal Discovery Box */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2.5 flex flex-col justify-between">
              <div className="space-y-1">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Find Live Sub-₹999 Amazon Deals
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Uses Google Search to pull 5 current high-converting Indian impulse products with your Associate tag attached.
                </p>
              </div>
              <div className="space-y-2">
                <select
                  aria-label="Live discovery category"
                  value={findCategory}
                  onChange={(e) => setFindCategory(e.target.value as ImpulseCategory)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                >
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={findingDeals}
                  onClick={() => void handleFindLiveImpulseDeals()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 hover:opacity-90 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  {findingDeals ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Search className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {findingDeals ? 'Searching Amazon India…' : 'Discover 5 Sub-₹999 Deals'}
                </button>
              </div>
            </div>
          </div>

          {/* Tracked Deals Queue with 1-Click WhatsApp & Telegram Distribution */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] divide-y divide-slate-100 dark:divide-slate-800">
            {store.deals.map((deal) => {
              const waText = generateWhatsAppDealBlast(deal, store.config);
              const waHref = buildWhatsAppDeepLink('', waText);
              const tg = generateTelegramDealPost(deal, store.config);

              return (
                <div key={deal.id} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {deal.title}
                      </span>
                      <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                        {formatCurrencyPrice(deal.priceInr, profile.currency)}
                      </span>
                      {deal.mrpInr > deal.priceInr && (
                        <span className="font-mono tabular-nums text-[11px] text-slate-400 line-through">
                          {formatCurrencyPrice(deal.mrpInr, profile.currency)}
                        </span>
                      )}
                      {deal.discountPct > 0 && (
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          · {deal.discountPct}% off
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {CATEGORY_LABELS[deal.category]} · {deal.hookNote}
                    </div>
                    <div className="text-[11px] font-mono text-blue-700 dark:text-blue-400 truncate max-w-2xl">
                      {deal.trackedUrl}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <a
                      href={waHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={incrementWhatsAppCount}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap"
                    >
                      <Send className="w-3 h-3" aria-hidden="true" />
                      WhatsApp
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        void copyText(`wa_${deal.id}`, waText);
                        incrementWhatsAppCount();
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                    >
                      {copiedKey === `wa_${deal.id}` ? (
                        <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3 h-3" aria-hidden="true" />
                      )}
                      {copiedKey === `wa_${deal.id}` ? 'Copied' : 'Copy Blast'}
                    </button>
                    <a
                      href={tg.shareUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={incrementTelegramCount}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      Telegram
                    </a>
                    <button
                      type="button"
                      onClick={() => handleDeleteDeal(deal.id)}
                      aria-label={`Remove ${deal.title}`}
                      className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: Daily 15-Second Instagram Reel / YouTube Short Script */}
      {subTab === 'reels' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                15-Second Reel / YouTube Short Script (Built from Your Top 3 Sub-₹999 Deals)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Record a 15-second screen capture of Amazon prices on your phone, read these 3 lines, and point viewers to {store.config.siteUrl}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                void copyText('reel_script', shortVideoScript);
                onUpdateStore((prev) => ({
                  ...prev,
                  sprint: { ...prev.sprint, reelsScripted: prev.sprint.reelsScripted + 1 },
                }));
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
            >
              {copiedKey === 'reel_script' ? (
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {copiedKey === 'reel_script' ? 'Script Copied' : 'Copy Reel Script'}
            </button>
          </div>
          <pre className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
            {shortVideoScript}
          </pre>
        </div>
      )}

      {/* TAB 4: Mid-Size Indian D2C Brand Pitch Pack */}
      {subTab === 'd2c' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Mid-Size Indian D2C Brands (High Reply Rate for Sub-₹999 Buyer Guides)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Unlike global portals (e.g. Anker SOLIX), these 8 Indian brands reply to emerging deal sites when offered free featured placement.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleImportTargets(INDIAN_D2C_IMPULSE_BRANDS)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Import All {INDIAN_D2C_IMPULSE_BRANDS.length} Brands to CRM
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] divide-y divide-slate-100 dark:divide-slate-800">
            {INDIAN_D2C_IMPULSE_BRANDS.map((brand) => {
              const host = new URL(brand.websiteUrl).hostname.toLowerCase().replace(/^www\./, '');
              const alreadyInCrm = importedDomains.has(host);
              return (
                <div key={brand.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {brand.companyName}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-mono text-slate-500 dark:text-slate-400">
                        {brand.typicalPriceBand}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="text-slate-500 dark:text-slate-400">{brand.location}</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Hero focus: {brand.heroCategory}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {brand.pitchHook}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={brand.websiteUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      Site
                    </a>
                    <button
                      type="button"
                      disabled={alreadyInCrm}
                      onClick={() => handleImportTargets([brand])}
                      className="px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-blue-700 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                    >
                      {alreadyInCrm ? 'In CRM' : 'Add & Draft Pitch'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
