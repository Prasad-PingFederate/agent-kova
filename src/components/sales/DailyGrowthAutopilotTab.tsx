import React, { useEffect, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Cloud,
  Loader2,
  Mail,
  Play,
  Save,
  Sparkles,
  Trash2,
  Webhook,
} from 'lucide-react';
import {
  createBharatBazaroPresetProfile,
  formatCurrencyPrice,
  formatScheduleLabel,
  MAIL_PROVIDER_GUIDE,
  type GrowthAutomationProfile,
  type GrowthCategory,
  type GrowthCurrency,
  type GrowthDailyRunRecord,
  type GrowthMailDeliveryMode,
} from '../../lib/growthAutomationEngine.ts';

interface ServerGrowthStatus {
  mailConfigured: boolean;
  mailProvider: string | null;
  mailFrom: string | null;
  cronScheduleUtc: string;
  registeredProfilesCount: number;
  envProfilesConfigured: boolean;
}

interface DailyGrowthAutopilotTabProps {
  profile: GrowthAutomationProfile;
  runs: GrowthDailyRunRecord[];
  userId?: string;
  userEmail?: string;
  isOwnerAccount?: boolean;
  runningDaily: boolean;
  savingProfile: boolean;
  onChangeProfile: (updater: (prev: GrowthAutomationProfile) => GrowthAutomationProfile) => void;
  onSaveProfile: (nextProfile?: GrowthAutomationProfile) => Promise<void>;
  onRunDailyNow: () => Promise<void>;
  onDeleteRun: (runId: string) => void;
  onOpenCustomMailModal?: () => void;
}

const CATEGORY_OPTIONS: Array<{ value: GrowthCategory; label: string }> = [
  { value: 'custom_niche', label: 'Any Custom Niche (Universal)' },
  { value: 'chargers_cables', label: 'Chargers & Tech Accessories' },
  { value: 'earbuds_audio', label: 'Earbuds & Audio' },
  { value: 'kitchen_home', label: 'Kitchen & Home Essentials' },
  { value: 'grooming_fitness', label: 'Grooming & Fitness' },
  { value: 'daily_essentials', label: 'Everyday Deals & Essentials' },
];

const MAIL_MODE_OPTIONS: Array<{ value: GrowthMailDeliveryMode; label: string }> = [
  { value: 'platform_digest', label: 'Platform Daily Digest (Brevo / Resend / SES)' },
  { value: 'gmail_oauth', label: 'User’s Own Gmail (Google Sign-In)' },
  { value: 'custom_smtp', label: 'Custom Domain SMTP / Zoho / SES' },
  { value: 'webhook_only', label: 'Webhook Only (Activepieces / Slack / Telegram)' },
];

const SCHEDULE_HOURS = Array.from({ length: 24 }, (_, hour) => ({
  hour,
  label: formatScheduleLabel(hour),
}));

export const DailyGrowthAutopilotTab: React.FC<DailyGrowthAutopilotTabProps> = ({
  profile,
  runs,
  userId,
  userEmail,
  isOwnerAccount = false,
  runningDaily,
  savingProfile,
  onChangeProfile,
  onSaveProfile,
  onRunDailyNow,
  onDeleteRun,
  onOpenCustomMailModal,
}) => {
  const [serverStatus, setServerStatus] = useState<ServerGrowthStatus | null>(null);
  const [showProviderGuide, setShowProviderGuide] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/sales/growth/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { status?: ServerGrowthStatus } | null) => {
        if (active && data?.status) {
          setServerStatus(data.status);
        }
      })
      .catch(() => {
        // Ignore transient status fetch failure
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLoadBharatBazaroPreset = () => {
    const preset = createBharatBazaroPresetProfile(userEmail || profile.dailyDigestEmail);
    onChangeProfile(() => preset);
    void onSaveProfile(preset);
  };

  return (
    <div className="space-y-4">
      {/* Top Status & Primary Actions Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <CalendarClock className="w-4 h-4 text-[#1D4ED8] dark:text-blue-400 shrink-0" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Multi-User Daily Growth Autopilot
              </h3>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span
                className={`font-mono text-[11px] font-semibold uppercase ${
                  profile.dailyAutomationEnabled
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {profile.dailyAutomationEnabled ? 'Daily Active' : 'Paused'}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Every signed-in <span className="font-mono">agentkova.com</span> user gets their own cloud-saved niche, live site audit, daily offers, Reel script, and email/webhook brief.
            </p>
          </div>

          <button
            type="button"
            disabled={runningDaily}
            onClick={() => void onRunDailyNow()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            {runningDaily ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {runningDaily ? 'Running Daily Cycle…' : "Run Today's Automation Now"}
          </button>
        </div>

        <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            <span>Schedule: {formatScheduleLabel(profile.scheduleHourUtc)}</span>
            <span aria-hidden="true">·</span>
            <span>Storage: {userId ? 'Cloud Synced (Firestore)' : 'Local Browser (Sign in for Cloud)'}</span>
            <span aria-hidden="true">·</span>
            <span>Runs: {profile.totalRuns}</span>
            {profile.lastRunDateKey && (
              <>
                <span aria-hidden="true">·</span>
                <span>Last run: {profile.lastRunDateKey}</span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isOwnerAccount && (
              <button
                type="button"
                onClick={handleLoadBharatBazaroPreset}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                Load BharatBazaro Preset
              </button>
            )}
            <button
              type="button"
              disabled={savingProfile}
              onClick={() => void onSaveProfile()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap cursor-pointer"
            >
              {savingProfile ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {userId ? 'Save to Cloud' : 'Save Schedule'}
            </button>
          </div>
        </div>
      </div>

      {/* Main 2-Column Configuration Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Card 1: User's Own Niche, Website & Schedule */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                1. Your Business, Website &amp; Niche
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Works for any store, affiliate site, SaaS, agency, or creator niche worldwide.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={profile.dailyAutomationEnabled}
                onChange={(e) =>
                  onChangeProfile((prev) => ({
                    ...prev,
                    dailyAutomationEnabled: e.target.checked,
                  }))
                }
                className="rounded border-slate-300 dark:border-slate-600 text-[#1D4ED8] focus:ring-[#1D4ED8]"
              />
              Enable Daily Run
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="growth-brand-name"
                className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
              >
                Brand / Store Name
              </label>
              <input
                id="growth-brand-name"
                type="text"
                value={profile.brandName}
                onChange={(e) =>
                  onChangeProfile((prev) => ({ ...prev, brandName: e.target.value }))
                }
                placeholder="e.g. Acme Gear, GlowStore, CloudPulse"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="growth-site-url"
                className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
              >
                Your Website URL
              </label>
              <input
                id="growth-site-url"
                type="url"
                value={profile.siteUrl}
                onChange={(e) =>
                  onChangeProfile((prev) => ({ ...prev, siteUrl: e.target.value }))
                }
                placeholder="https://yourdomain.com"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="growth-custom-niche"
              className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
            >
              Your Niche / Target Offer Focus
            </label>
            <input
              id="growth-custom-niche"
              type="text"
              value={profile.niche}
              onChange={(e) =>
                onChangeProfile((prev) => ({ ...prev, niche: e.target.value }))
              }
              placeholder="e.g. Home fitness bands under $40, B2B AI SaaS tools, organic skincare…"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="growth-category"
                className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
              >
                Preset Category
              </label>
              <select
                id="growth-category"
                value={profile.category}
                onChange={(e) =>
                  onChangeProfile((prev) => ({
                    ...prev,
                    category: e.target.value as GrowthCategory,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs text-slate-900 dark:text-slate-100"
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="growth-currency"
                className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
              >
                Market Currency
              </label>
              <select
                id="growth-currency"
                value={profile.currency}
                onChange={(e) => {
                  const nextCurrency = e.target.value as GrowthCurrency;
                  onChangeProfile((prev) => ({
                    ...prev,
                    currency: nextCurrency,
                    maxPrice:
                      nextCurrency === 'USD' && prev.maxPrice > 500
                        ? 49
                        : nextCurrency === 'INR' && prev.maxPrice < 100
                          ? 999
                          : prev.maxPrice,
                  }));
                }}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
              >
                <option value="INR">INR (₹ India)</option>
                <option value="USD">USD ($ Global / US)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="growth-max-price"
                className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
              >
                Max Offer Price ({profile.currency === 'USD' ? '$' : '₹'})
              </label>
              <input
                id="growth-max-price"
                type="number"
                min={1}
                max={100000}
                value={profile.maxPrice}
                onChange={(e) =>
                  onChangeProfile((prev) => ({
                    ...prev,
                    maxPrice: Math.max(1, Math.min(100000, Math.round(Number(e.target.value) || 1))),
                  }))
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="growth-affiliate-tag"
                className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
              >
                Affiliate / Referral Tag (Optional)
              </label>
              <input
                id="growth-affiliate-tag"
                type="text"
                value={profile.affiliateTag}
                onChange={(e) =>
                  onChangeProfile((prev) => ({ ...prev, affiliateTag: e.target.value }))
                }
                placeholder="Leave blank if non-affiliate"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="growth-schedule-hour"
                className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
              >
                Daily Run Time
              </label>
              <select
                id="growth-schedule-hour"
                value={profile.scheduleHourUtc}
                onChange={(e) =>
                  onChangeProfile((prev) => ({
                    ...prev,
                    scheduleHourUtc: Number(e.target.value),
                  }))
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
              >
                {SCHEDULE_HOURS.map((item) => (
                  <option key={item.hour} value={item.hour}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Card 2: Multi-User Mail & Webhook Delivery Setup */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-blue-400" aria-hidden="true" />
                2. Daily Mail &amp; Webhook Delivery (All Users)
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Receive your daily site audit, {formatCurrencyPrice(profile.maxPrice, profile.currency)} niche offers, and Reel script automatically.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowProviderGuide((v) => !v)}
              className="text-[11px] font-semibold text-[#1D4ED8] dark:text-blue-400 hover:underline whitespace-nowrap cursor-pointer"
            >
              {showProviderGuide ? 'Hide Mail Guide' : 'Which Mail Provider?'}
            </button>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
              <Cloud className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
              <span>
                Platform Mailer:{' '}
                <strong className="font-mono">
                  {serverStatus?.mailConfigured
                    ? `Active (${serverStatus.mailProvider ?? 'SMTP'})`
                    : 'Not set on server (add Brevo / Resend / SES key)'}
                </strong>
              </span>
            </div>
            {onOpenCustomMailModal && (
              <button
                type="button"
                onClick={onOpenCustomMailModal}
                className="text-[11px] font-semibold text-[#1D4ED8] dark:text-blue-400 hover:underline cursor-pointer"
              >
                Configure Custom Domain Mail
              </button>
            )}
          </div>

          <div>
            <label
              htmlFor="growth-mail-mode"
              className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
            >
              Mail Delivery Mode
            </label>
            <select
              id="growth-mail-mode"
              value={profile.mailDeliveryMode}
              onChange={(e) =>
                onChangeProfile((prev) => ({
                  ...prev,
                  mailDeliveryMode: e.target.value as GrowthMailDeliveryMode,
                }))
              }
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
            >
              {MAIL_MODE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] gap-2.5 items-end">
            <div>
              <label
                htmlFor="growth-digest-email"
                className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
              >
                Your Daily Brief Email {userEmail ? '(Verified Account)' : ''}
              </label>
              <input
                id="growth-digest-email"
                type="email"
                value={userEmail || profile.dailyDigestEmail}
                readOnly={Boolean(userEmail)}
                onChange={(e) =>
                  onChangeProfile((prev) => ({ ...prev, dailyDigestEmail: e.target.value }))
                }
                placeholder="you@yourdomain.com"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 read-only:bg-slate-50 dark:read-only:bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <label className="inline-flex items-center gap-2 pb-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={profile.sendDailyEmailDigest}
                onChange={(e) =>
                  onChangeProfile((prev) => ({
                    ...prev,
                    sendDailyEmailDigest: e.target.checked,
                  }))
                }
                className="rounded border-slate-300 dark:border-slate-600 text-[#1D4ED8] focus:ring-[#1D4ED8]"
              />
              Email Daily Brief
            </label>
          </div>

          <div>
            <label
              htmlFor="growth-webhook-url"
              className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
            >
              <Webhook className="w-3 h-3" aria-hidden="true" />
              Automation Webhook URL (Activepieces, Make, Zapier, Slack, Telegram Bridge — Optional)
            </label>
            <input
              id="growth-webhook-url"
              type="url"
              value={profile.webhookUrl}
              onChange={(e) =>
                onChangeProfile((prev) => ({ ...prev, webhookUrl: e.target.value }))
              }
              placeholder="https://cloud.activepieces.com/api/v1/webhooks/…"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>
      </div>

      {/* Collapsible Multi-User Mail Provider Guide */}
      {showProviderGuide && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
            <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Recommended Mail Setup for All agentkova.com Users
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Use one platform mailer (Brevo, Resend, or Amazon SES) for automated daily briefs, plus each user’s own Gmail or custom SMTP for direct outbound replies.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-[11px] text-slate-500 dark:text-slate-400">
                  <th className="py-2 px-4 font-semibold">Provider</th>
                  <th className="py-2 px-4 font-semibold">Free Tier</th>
                  <th className="py-2 px-4 font-semibold">Scale Cost</th>
                  <th className="py-2 px-4 font-semibold">Best For</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {MAIL_PROVIDER_GUIDE.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {item.name}
                      <div className="text-[10px] font-mono font-normal text-slate-500 dark:text-slate-400 mt-0.5">
                        {item.envHint}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">{item.freeTier}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {item.paidScale}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">{item.bestFor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Daily Run History Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Daily Automation Run History ({runs.length})
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Automatically runs once per day when due (via scheduled cron or automatic catch-up on sign-in).
            </p>
          </div>
        </div>

        {runs.length === 0 ? (
          <div className="p-6 text-center space-y-2">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              No daily runs recorded yet for <strong className="text-slate-900 dark:text-slate-100">{profile.brandName}</strong>.
            </p>
            <button
              type="button"
              disabled={runningDaily}
              onClick={() => void onRunDailyNow()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 hover:opacity-90 text-white text-xs font-semibold cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              Run First Daily Automation
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {runs.map((run) => (
              <div
                key={run.id}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <CheckCircle2
                      className={`w-3.5 h-3.5 shrink-0 ${
                        run.status === 'completed'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : run.status === 'partial'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-red-600 dark:text-red-400'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {run.dateKey}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                      {run.niche}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="font-mono text-[11px] uppercase text-slate-500 dark:text-slate-400">
                      {run.trigger.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                    {run.summary}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => onDeleteRun(run.id)}
                  aria-label={`Delete run log from ${run.dateKey}`}
                  className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 self-end sm:self-center cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
