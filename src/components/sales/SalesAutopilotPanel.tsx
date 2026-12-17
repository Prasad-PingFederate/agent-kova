import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Globe,
  Loader2,
  Mail,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Store,
  AlertTriangle,
} from 'lucide-react';
import { getFirebaseIdToken } from '../../lib/firebase';
import {
  runLocalSalesSellerDiscovery,
  runLocalSingleTestPitch,
} from '../../lib/localLlmClient';
import {
  BHARATBAZARO_OFFER_PROFILE,
  BHARATBAZARO_PARTNERSHIP_PRESET,
  UNIVERSAL_AUTOPILOT_DEFAULTS,
  buildFallbackSellerPartnershipEmail,
  computeAutopilotAggregateStats,
  normalizeAutopilotConfig,
  pickDailyCategoryQuery,
  shouldTriggerDailyBrowserAutopilot,
  type AutopilotRunRecord,
  type AutopilotSellerResult,
  type SalesAutopilotConfig,
} from '../../lib/salesAutopilotEngine';
import type { AutonomousCycleResult } from '../../lib/autonomousSalesLoopEngine';
import type { GmailMessageSummary } from '../../lib/googleWorkspace';
import type { LlmRuntimeConfig, SalesLead, SalesOfferProfile } from '../../lib/types';
import { AutonomousSalesLoopPanel } from './AutonomousSalesLoopPanel';
import { DetailHint } from './DetailHint';

const AUTOPILOT_CONFIG_KEY = 'kova_sales_autopilot_config_v1';
const AUTOPILOT_HISTORY_KEY = 'kova_sales_autopilot_history_v1';
const AUTOPILOT_CONTACTED_KEY = 'kova_sales_autopilot_contacted_v1';

interface AutopilotServerStatus {
  cronEnabled: boolean;
  cronSecretConfigured: boolean;
  mailConfigured: boolean;
  mailProviderLabel: string;
  mailFromAddress?: string;
  scheduleLabel: string;
  platformName: string;
  platformUrl: string;
  dailyLimit: number;
  testingLockActive: boolean;
  callerAuthorized: boolean;
}

interface ContactedSuppressionStore {
  emails: string[];
  domains: string[];
}

interface SalesAutopilotPanelProps {
  llmConfig?: LlmRuntimeConfig;
  offer: SalesOfferProfile;
  existingLeads: SalesLead[];
  userEmail?: string;
  gmailConnected?: boolean;
  isOwnerAccount?: boolean;
  onSendViaGmail?: (params: {
    to: string;
    subject: string;
    body: string;
    inReplyTo?: string;
  }) => Promise<{ ok: boolean; id?: string; error?: string }>;
  onFetchRecentGmailMessages?: () => Promise<GmailMessageSummary[]>;
  onOpenCustomMailModal?: () => void;
  onApplyAutonomousCycleToCrm?: (cycle: AutonomousCycleResult) => void;
  onApplyBharatBazaroOffer: (nextOffer: SalesOfferProfile) => void;
  onImportAutopilotResults: (results: AutopilotSellerResult[], dryRun: boolean) => void;
  onNotify: (notice: { ok: boolean; text: string }) => void;
}

const NEUTRAL_AUTOPILOT_DEFAULTS: SalesAutopilotConfig = {
  ...UNIVERSAL_AUTOPILOT_DEFAULTS,
  platformName: '',
  platformUrl: '',
  senderName: '',
  senderRole: '',
  bookingLink: '',
};

function loadStoredConfig(isOwnerAccount?: boolean): SalesAutopilotConfig {
  const fallback = isOwnerAccount ? BHARATBAZARO_PARTNERSHIP_PRESET : NEUTRAL_AUTOPILOT_DEFAULTS;
  try {
    const raw = window.localStorage.getItem(AUTOPILOT_CONFIG_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SalesAutopilotConfig>;
    // Avoid showing legacy cached owner preset to non-owner visitors unless they explicitly configured it
    if (
      !isOwnerAccount &&
      parsed.platformName === BHARATBAZARO_PARTNERSHIP_PRESET.platformName &&
      parsed.platformUrl === BHARATBAZARO_PARTNERSHIP_PRESET.platformUrl
    ) {
      return NEUTRAL_AUTOPILOT_DEFAULTS;
    }
    return normalizeAutopilotConfig(parsed);
  } catch {
    return fallback;
  }
}

function loadStoredHistory(): AutopilotRunRecord[] {
  try {
    const raw = window.localStorage.getItem(AUTOPILOT_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AutopilotRunRecord[]).slice(0, 20) : [];
  } catch {
    return [];
  }
}

function loadSuppressionStore(): ContactedSuppressionStore {
  try {
    const raw = window.localStorage.getItem(AUTOPILOT_CONTACTED_KEY);
    if (!raw) return { emails: [], domains: [] };
    const parsed = JSON.parse(raw) as Partial<ContactedSuppressionStore>;
    return {
      emails: Array.isArray(parsed.emails) ? parsed.emails.filter((x) => typeof x === 'string') : [],
      domains: Array.isArray(parsed.domains) ? parsed.domains.filter((x) => typeof x === 'string') : [],
    };
  } catch {
    return { emails: [], domains: [] };
  }
}

async function parseJsonResponseSafely<T>(res: Response): Promise<{ data: T | null; rawText: string }> {
  const rawText = await res.text().catch(() => '');
  if (!rawText) return { data: null, rawText: '' };
  try {
    return { data: JSON.parse(rawText) as T, rawText };
  } catch {
    return { data: null, rawText };
  }
}

function formatNonJsonHttpError(status: number, rawText: string, fallback: string): string {
  if (status === 504 || /timeout|FUNCTION_INVOCATION_TIMEOUT/i.test(rawText)) {
    return 'The seller discovery request timed out on the server (HTTP 504). Try setting Sellers Per Daily Batch to 3 or 5 and run again.';
  }
  if (status === 502 || status === 503 || /FUNCTION_INVOCATION_FAILED/i.test(rawText)) {
    return `The backend function returned HTTP ${status}. Please retry in a few seconds or redeploy the latest build to Vercel.`;
  }
  const cleanSnippet = rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
  return cleanSnippet ? `${fallback} (HTTP ${status}: ${cleanSnippet})` : `${fallback} (HTTP ${status})`;
}

export function SalesAutopilotPanel({
  llmConfig,
  offer,
  existingLeads,
  userEmail,
  gmailConnected,
  isOwnerAccount = false,
  onSendViaGmail,
  onFetchRecentGmailMessages,
  onOpenCustomMailModal,
  onApplyAutonomousCycleToCrm,
  onApplyBharatBazaroOffer,
  onImportAutopilotResults,
  onNotify,
}: SalesAutopilotPanelProps) {
  const [subView, setSubView] = useState<'autonomous_loop' | 'discovery_batch'>('autonomous_loop');
  const [config, setConfig] = useState<SalesAutopilotConfig>(() =>
    loadStoredConfig(isOwnerAccount),
  );
  const [categoriesText, setCategoriesText] = useState<string>(() =>
    loadStoredConfig(isOwnerAccount).categories.join('\n'),
  );
  const [history, setHistory] = useState<AutopilotRunRecord[]>(() => loadStoredHistory());
  const [suppression, setSuppression] = useState<ContactedSuppressionStore>(() =>
    loadSuppressionStore(),
  );
  const [serverStatus, setServerStatus] = useState<AutopilotServerStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [runningMode, setRunningMode] = useState<'preview' | 'live' | null>(null);
  const [runStageLabel, setRunStageLabel] = useState<string>('');
  const [sendingDraftIds, setSendingDraftIds] = useState<Record<string, boolean>>({});
  const [sendingAllDrafts, setSendingAllDrafts] = useState(false);
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [showCronGuide, setShowCronGuide] = useState(false);
  const [categoryOverride, setCategoryOverride] = useState('');
  const [testRecipient, setTestRecipient] = useState(userEmail || '');
  const [testSellerName, setTestSellerName] = useState(
    isOwnerAccount ? 'Apex Gadgets India' : 'Northstar Labs',
  );
  const [sendingTestMail, setSendingTestMail] = useState(false);
  const [simulatedPreview, setSimulatedPreview] = useState<{
    to: string;
    from: string;
    subject: string;
    body: string;
    mode: 'simulated' | 'live_gmail' | 'live_server';
    sentAt: string;
  } | null>(null);
  const autoTriggeredRef = useRef(false);

  const effectiveIsOwner = isOwnerAccount || Boolean(serverStatus?.callerAuthorized);
  const isLocalLlmActive = Boolean(
    llmConfig && llmConfig.engine === 'local_llm' && llmConfig.model?.trim(),
  );
  const localEngineDisplay = isLocalLlmActive && llmConfig
    ? `${llmConfig.provider} · ${llmConfig.model}`
    : '';

  useEffect(() => {
    if (effectiveIsOwner && !config.platformName && !config.platformUrl) {
      setConfig((prev) => ({
        ...BHARATBAZARO_PARTNERSHIP_PRESET,
        lastRunDateIso: prev.lastRunDateIso,
        dayCursor: prev.dayCursor,
        autoSendOnSchedule: prev.autoSendOnSchedule,
      }));
      setCategoriesText(BHARATBAZARO_PARTNERSHIP_PRESET.categories.join('\n'));
    }
  }, [effectiveIsOwner, config.platformName, config.platformUrl]);

  useEffect(() => {
    if (userEmail && !testRecipient) {
      setTestRecipient(userEmail);
    }
  }, [userEmail, testRecipient]);

  useEffect(() => {
    try {
      window.localStorage.setItem(AUTOPILOT_CONFIG_KEY, JSON.stringify(config));
    } catch {
      // ignore storage quota errors
    }
  }, [config]);

  useEffect(() => {
    try {
      window.localStorage.setItem(AUTOPILOT_HISTORY_KEY, JSON.stringify(history.slice(0, 20)));
    } catch {
      // ignore
    }
  }, [history]);

  useEffect(() => {
    try {
      window.localStorage.setItem(AUTOPILOT_CONTACTED_KEY, JSON.stringify(suppression));
    } catch {
      // ignore
    }
  }, [suppression]);

  const fetchStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const idToken = await getFirebaseIdToken();
      const headers: Record<string, string> = {};
      if (idToken) headers.Authorization = `Bearer ${idToken}`;
      const res = await fetch('/api/sales/autopilot/status', { headers });
      if (res.ok) {
        const { data } = await parseJsonResponseSafely<AutopilotServerStatus>(res);
        if (data) setServerStatus(data);
      }
    } catch {
      // keep existing status
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  const combinedContacted = useMemo(() => {
    const emails = new Set<string>(suppression.emails);
    const domains = new Set<string>(suppression.domains);
    for (const lead of existingLeads) {
      const hasSentEmail =
        lead.stage === 'contacted' ||
        lead.stage === 'replied' ||
        lead.stage === 'meeting' ||
        lead.stage === 'followup' ||
        lead.stage === 'won' ||
        (lead.emailHistory ?? []).some((e) => e.direction === 'outbound');
      if (hasSentEmail) {
        if (lead.contactEmail) emails.add(lead.contactEmail.toLowerCase());
        if (lead.websiteUrl) {
          try {
            const host = new URL(lead.websiteUrl).hostname.toLowerCase().replace(/^www\./, '');
            if (host) domains.add(host);
          } catch {
            // ignore invalid URL
          }
        }
      }
    }
    return {
      emails: Array.from(emails),
      domains: Array.from(domains),
    };
  }, [suppression, existingLeads]);

  const aggregateStats = useMemo(() => computeAutopilotAggregateStats(history), [history]);
  const latestRun = history[0] ?? null;
  const nextScheduledCategory = useMemo(
    () => pickDailyCategoryQuery(config.categories, config.dayCursor),
    [config.categories, config.dayCursor],
  );

  const handleLoadBharatBazaroPreset = () => {
    const nextConfig: SalesAutopilotConfig = {
      ...BHARATBAZARO_PARTNERSHIP_PRESET,
      lastRunDateIso: config.lastRunDateIso,
      dayCursor: config.dayCursor,
      autoSendOnSchedule: config.autoSendOnSchedule,
    };
    setConfig(nextConfig);
    setCategoriesText(nextConfig.categories.join('\n'));
    setCategoryOverride('');
    onApplyBharatBazaroOffer(BHARATBAZARO_OFFER_PROFILE);
    onNotify({
      ok: true,
      text: 'Loaded BharatBazaro.com seller partnership preset across Daily Autopilot and My Product.',
    });
  };

  const handleCategoriesBlur = () => {
    const parsed = categoriesText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (parsed.length > 0) {
      setConfig((prev) => ({ ...prev, categories: parsed }));
    }
  };

  const executeAutopilotBatch = useCallback(
    async (dryRun: boolean) => {
      if (runningMode) return;
      const parsedCats = categoriesText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const effectiveConfig = normalizeAutopilotConfig({
        ...config,
        categories: parsedCats.length > 0 ? parsedCats : config.categories,
      });
      setConfig(effectiveConfig);
      setRunningMode(dryRun ? 'preview' : 'live');
      setRunStageLabel('');

      const canUseServerMailer = Boolean(
        serverStatus?.mailConfigured && serverStatus?.callerAuthorized,
      );
      const useConnectedGmailForLive =
        !dryRun && !canUseServerMailer && Boolean(gmailConnected && onSendViaGmail);
      const effectiveCategory =
        categoryOverride.trim() ||
        pickDailyCategoryQuery(effectiveConfig.categories, effectiveConfig.dayCursor);

      try {
        const idToken = await getFirebaseIdToken();
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (idToken) headers.Authorization = `Bearer ${idToken}`;

        let preDiscoveredSellers:
          | Array<{
              companyName: string;
              websiteUrl: string;
              category: string;
              marketplaceSignal: string;
              contactEmail?: string;
              contactPageUrl?: string;
            }>
          | undefined;
        let usedLocalModel = false;

        // When user has Local Ollama / Local LLM active, run brand discovery directly in the browser!
        // Server then only runs the fast ~3-5s website email crawler (zero Vercel 504 timeouts & zero Gemini cost).
        if (isLocalLlmActive && llmConfig) {
          setRunStageLabel(`Discovering brands with ${localEngineDisplay}...`);
          const localRes = await runLocalSalesSellerDiscovery({
            config: llmConfig,
            categoryQuery: effectiveCategory,
            geography: effectiveConfig.geography,
            platformName: effectiveConfig.platformName,
            platformUrl: effectiveConfig.platformUrl,
            partnershipOffer: effectiveConfig.partnershipOffer,
            targetCount: effectiveConfig.dailyLimit,
            excludeDomains: combinedContacted.domains,
          });
          if (localRes.ok && localRes.sellers.length > 0) {
            usedLocalModel = true;
            preDiscoveredSellers = localRes.sellers.map((s) => ({
              companyName: s.companyName,
              websiteUrl: s.websiteUrl,
              category: s.category,
              marketplaceSignal: s.marketplaceSignal,
              contactEmail: s.searchEmails[0],
              contactPageUrl: s.contactPageUrl,
            }));
          }
        }

        // Fast 1-pass execution: server crawls seller websites, builds instant tailored brand pitches,
        // and sends directly via Brevo/SMTP (no 2-minute local batch-draft wait!).
        setRunStageLabel(
          usedLocalModel
            ? dryRun
              ? 'Crawling seller websites for verified business emails...'
              : 'Crawling verified emails & sending partnership pitches...'
            : 'Discovering sellers & crawling business emails...',
        );

        const res = await fetch('/api/sales/autopilot/run', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            config: effectiveConfig,
            dryRun: dryRun || useConnectedGmailForLive,
            categoryOverride: categoryOverride.trim() || undefined,
            alreadyContactedEmails: combinedContacted.emails,
            alreadyContactedDomains: combinedContacted.domains,
            preDiscoveredSellers,
            skipAiDrafts: usedLocalModel,
          }),
        });

        const { data: payload, rawText } = await parseJsonResponseSafely<{
          ok?: boolean;
          run?: AutopilotRunRecord;
          error?: string;
        }>(res);
        if (!res.ok || !payload?.run) {
          onNotify({
            ok: false,
            text:
              payload?.error ||
              formatNonJsonHttpError(
                res.status,
                rawText,
                'Autopilot batch failed. Check your connection and mail settings',
              ),
          });
          return;
        }

        let run: AutopilotRunRecord = payload.run;

        // If user clicked Live Send while Gmail is connected (and no server Brevo/Resend/SMTP),
        // deliver every ready draft automatically via their connected Gmail account.
        if (useConnectedGmailForLive && onSendViaGmail) {
          setRunStageLabel('Sending emails via connected Gmail...');
          let liveSentCount = 0;
          let liveFailedCount = 0;
          const updatedResults: AutopilotSellerResult[] = [];
          for (const item of run.results) {
            if (item.status !== 'draft_ready' || !item.contactEmail || !item.subject || !item.body) {
              updatedResults.push(item);
              continue;
            }
            const gmailRes = await onSendViaGmail({
              to: item.contactEmail,
              subject: item.subject,
              body: item.body,
            });
            if (gmailRes.ok) {
              liveSentCount += 1;
              updatedResults.push({
                ...item,
                status: 'sent',
                messageId: gmailRes.id,
                provider: 'Gmail API',
                error: undefined,
              });
            } else {
              liveFailedCount += 1;
              updatedResults.push({
                ...item,
                status: 'failed',
                error: gmailRes.error || 'Gmail delivery failed.',
              });
            }
            await new Promise((r) => setTimeout(r, 250));
          }
          run = {
            ...run,
            dryRun: false,
            sentCount: run.sentCount + liveSentCount,
            draftCount: updatedResults.filter((r) => r.status === 'draft_ready').length,
            failedCount: run.failedCount + liveFailedCount,
            results: updatedResults,
          };
        }

        setHistory((prev) => [run, ...prev].slice(0, 20));
        setExpandedRowId(run.results.find((r) => r.status === 'draft_ready' || r.status === 'sent')?.id ?? null);

        const newlySentEmails: string[] = [];
        const newlySentDomains: string[] = [];
        for (const item of run.results) {
          if (item.status === 'sent') {
            if (item.contactEmail) newlySentEmails.push(item.contactEmail.toLowerCase());
            if (item.domain) newlySentDomains.push(item.domain.toLowerCase());
          }
        }
        if (newlySentEmails.length > 0 || newlySentDomains.length > 0) {
          setSuppression((prev) => ({
            emails: Array.from(new Set([...prev.emails, ...newlySentEmails])),
            domains: Array.from(new Set([...prev.domains, ...newlySentDomains])),
          }));
        }

        setConfig((prev) => ({
          ...prev,
          dayCursor: prev.dayCursor + 1,
          lastRunDateIso: dryRun ? prev.lastRunDateIso : new Date().toISOString().slice(0, 10),
        }));

        onImportAutopilotResults(run.results, dryRun);

        const engineNote = usedLocalModel ? ` using Local ${localEngineDisplay}` : '';
        if (dryRun) {
          onNotify({
            ok: true,
            text: `Preview complete${engineNote}: found ${run.discoveredCount} sellers, verified ${run.emailsFoundCount} business emails, and drafted ${run.draftCount} partnership pitches.`,
          });
        } else {
          onNotify({
            ok: true,
            text: `Autopilot sent ${run.sentCount} partnership emails${engineNote}${useConnectedGmailForLive ? ' via your connected Gmail' : ''} (${run.discoveredCount} sellers scanned, ${run.failedCount} failed) and logged them into your Leads pipeline.`,
          });
        }
      } catch (err) {
        onNotify({
          ok: false,
          text: err instanceof Error ? err.message : 'Unable to reach autopilot endpoint.',
        });
      } finally {
        setRunningMode(null);
        setRunStageLabel('');
      }
    },
    [
      runningMode,
      categoriesText,
      config,
      categoryOverride,
      combinedContacted,
      isLocalLlmActive,
      llmConfig,
      localEngineDisplay,
      serverStatus?.mailConfigured,
      serverStatus?.mailProviderLabel,
      gmailConnected,
      onSendViaGmail,
      onImportAutopilotResults,
      onNotify,
    ],
  );

  // Optional browser auto-run once per calendar day when user enables the toggle and mail or Gmail is ready
  useEffect(() => {
    const canSendLive = Boolean(
      (serverStatus?.mailConfigured && serverStatus?.callerAuthorized) ||
        (gmailConnected && onSendViaGmail),
    );
    if (autoTriggeredRef.current || runningMode || !canSendLive) {
      return;
    }
    if (shouldTriggerDailyBrowserAutopilot(config)) {
      autoTriggeredRef.current = true;
      void executeAutopilotBatch(false);
    }
  }, [config, serverStatus, gmailConnected, onSendViaGmail, runningMode, executeAutopilotBatch]);

  const handleSendSingleDraft = async (runId: string, row: AutopilotSellerResult) => {
    if (!row.contactEmail || !row.subject || !row.body) return;
    setSendingDraftIds((prev) => ({ ...prev, [row.id]: true }));
    try {
      let messageId: string | undefined;
      let providerLabel = serverStatus?.mailProviderLabel || 'Server Mail';

      if (serverStatus?.mailConfigured) {
        const idToken = await getFirebaseIdToken();
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (idToken) headers.Authorization = `Bearer ${idToken}`;

        const res = await fetch('/api/sales/mail/send', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            to: row.contactEmail,
            subject: row.subject,
            body: row.body,
            senderName: config.senderName,
          }),
        });
        const { data: payload, rawText } = await parseJsonResponseSafely<{
          ok?: boolean;
          id?: string;
          provider?: string;
          error?: string;
        }>(res);
        if (!res.ok || !payload?.ok) {
          onNotify({
            ok: false,
            text:
              payload?.error ||
              formatNonJsonHttpError(res.status, rawText, `Failed to send email to ${row.contactEmail}`),
          });
          return;
        }
        messageId = payload.id;
        providerLabel = payload.provider || providerLabel;
      } else if (gmailConnected && onSendViaGmail) {
        const gmailRes = await onSendViaGmail({
          to: row.contactEmail,
          subject: row.subject,
          body: row.body,
        });
        if (!gmailRes.ok) {
          onNotify({
            ok: false,
            text: gmailRes.error || `Failed to send via Gmail to ${row.contactEmail}.`,
          });
          return;
        }
        messageId = gmailRes.id;
        providerLabel = 'Gmail API';
      } else {
        onNotify({
          ok: false,
          text: 'Connect Gmail (top right) or add RESEND_API_KEY / BREVO_API_KEY / SMTP_* in Settings > Secrets to send live emails.',
        });
        return;
      }

      const updatedRow: AutopilotSellerResult = {
        ...row,
        status: 'sent',
        messageId,
        provider: providerLabel,
        error: undefined,
      };

      setHistory((prev) =>
        prev.map((run) => {
          if (run.id !== runId) return run;
          return {
            ...run,
            sentCount: run.sentCount + 1,
            draftCount: Math.max(0, run.draftCount - 1),
            results: run.results.map((r) => (r.id === row.id ? updatedRow : r)),
          };
        }),
      );

      setSuppression((prev) => ({
        emails: Array.from(new Set([...prev.emails, row.contactEmail.toLowerCase()])),
        domains: Array.from(new Set([...prev.domains, row.domain.toLowerCase()])),
      }));

      onImportAutopilotResults([updatedRow], false);
      onNotify({
        ok: true,
        text: `Sent partnership pitch to ${row.companyName} (${row.contactEmail}).`,
      });
    } catch (err) {
      onNotify({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to send draft email.',
      });
    } finally {
      setSendingDraftIds((prev) => ({ ...prev, [row.id]: false }));
    }
  };

  const handleSendAllReadyDrafts = async () => {
    if (!latestRun || sendingAllDrafts) return;
    const readyDrafts = latestRun.results.filter((r) => r.status === 'draft_ready');
    if (readyDrafts.length === 0) return;
    setSendingAllDrafts(true);
    try {
      for (const draft of readyDrafts) {
        await handleSendSingleDraft(latestRun.id, draft);
      }
    } finally {
      setSendingAllDrafts(false);
    }
  };

  const handleSendTestPitch = async (simulateOnly: boolean) => {
    const cleanTo = testRecipient.trim();
    if (!cleanTo || !cleanTo.includes('@')) {
      onNotify({ ok: false, text: 'Enter a valid email address for the test simulation.' });
      return;
    }
    const sellerBrand = testSellerName.trim() || 'Northstar Labs';
    const sampleFocus =
      pickDailyCategoryQuery(config.categories, config.dayCursor) || 'target companies';
    let draft = buildFallbackSellerPartnershipEmail({
      sellerName: sellerBrand,
      productFocus: sampleFocus,
      config,
    });

    setSendingTestMail(true);
    try {
      if (isLocalLlmActive && llmConfig) {
        const localPitch = await runLocalSingleTestPitch({
          config: llmConfig,
          sellerName: sellerBrand,
          productFocus: sampleFocus,
          autopilotConfig: config,
        });
        if (localPitch) {
          draft = localPitch;
        }
      }

      if (simulateOnly || (!serverStatus?.mailConfigured && !gmailConnected)) {
        setSimulatedPreview({
          to: cleanTo,
          from: serverStatus?.mailFromAddress || userEmail || 'partnerships@yourdomain.com',
          subject: draft.subject,
          body: draft.body,
          mode: 'simulated',
          sentAt: new Date().toISOString(),
        });
        onNotify({
          ok: true,
          text: simulateOnly
            ? `Simulated seller pitch to ${cleanTo}${isLocalLlmActive ? ` (crafted by ${localEngineDisplay})` : ''} below.`
            : `Showing local simulation preview for ${cleanTo}. Click "Connect Gmail" above or connect your custom domain email to deliver to your real inbox.`,
        });
        return;
      }
      if (serverStatus?.mailConfigured) {
        const idToken = await getFirebaseIdToken();
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (idToken) headers.Authorization = `Bearer ${idToken}`;
        const res = await fetch('/api/sales/mail/send', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            to: cleanTo,
            subject: draft.subject,
            body: draft.body,
            senderName: config.senderName,
          }),
        });
        const { data: payload, rawText } = await parseJsonResponseSafely<{
          ok?: boolean;
          error?: string;
        }>(res);
        if (!res.ok || !payload?.ok) {
          onNotify({
            ok: false,
            text:
              payload?.error ||
              formatNonJsonHttpError(res.status, rawText, 'Failed to send test pitch'),
          });
          return;
        }
        setSimulatedPreview({
          to: cleanTo,
          from: serverStatus.mailFromAddress || userEmail || 'partnerships@yourdomain.com',
          subject: draft.subject,
          body: draft.body,
          mode: 'live_server',
          sentAt: new Date().toISOString(),
        });
        onNotify({
          ok: true,
          text: `Live test pitch delivered to ${cleanTo} via ${serverStatus.mailProviderLabel}.`,
        });
      } else if (gmailConnected && onSendViaGmail) {
        const gmailRes = await onSendViaGmail({
          to: cleanTo,
          subject: draft.subject,
          body: draft.body,
        });
        if (!gmailRes.ok) {
          onNotify({ ok: false, text: gmailRes.error || 'Gmail test send failed.' });
          return;
        }
        setSimulatedPreview({
          to: cleanTo,
          from: userEmail || 'Connected Gmail',
          subject: draft.subject,
          body: draft.body,
          mode: 'live_gmail',
          sentAt: new Date().toISOString(),
        });
        onNotify({
          ok: true,
          text: `Live test pitch delivered to ${cleanTo} via your connected Gmail account.`,
        });
      }
    } finally {
      setSendingTestMail(false);
    }
  };

  const readyDraftCount = latestRun
    ? latestRun.results.filter((r) => r.status === 'draft_ready').length
    : 0;

  return (
    <div className="max-w-5xl space-y-5">
      {/* Mode Switcher: Full Autonomous Loop (Brevo/Zoho Send+Receive+Reply) vs Daily Discovery Batch */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Autopilot Mode"
          className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'autonomous_loop'}
            onClick={() => setSubView('autonomous_loop')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              subView === 'autonomous_loop'
                ? 'bg-[#1D4ED8] text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            Autonomous Loop (Brevo / Zoho / D2C Replies)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'discovery_batch'}
            onClick={() => setSubView('discovery_batch')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              subView === 'discovery_batch'
                ? 'bg-[#1D4ED8] text-white'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
            }`}
          >
            Daily Discovery &amp; Outbound Batch
          </button>
        </div>
        <div className="inline-flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400">
          <span>Closed-loop pipeline</span>
          <DetailHint
            align="right"
            title="Autonomous Pipeline Cycle"
            detail="Research target companies → Send personalized outreach → Read incoming replies → Extract D2C deals & coupons → Auto-draft or send replies."
          />
        </div>
      </div>

      {subView === 'autonomous_loop' ? (
        <AutonomousSalesLoopPanel
          offer={offer}
          existingLeads={existingLeads}
          gmailConnected={gmailConnected}
          userEmail={userEmail}
          onFetchRecentGmailMessages={onFetchRecentGmailMessages}
          onSendViaGmail={onSendViaGmail}
          onOpenCustomMailModal={onOpenCustomMailModal}
          onApplyAutonomousCycleToCrm={(cycle) => onApplyAutonomousCycleToCrm?.(cycle)}
          onNotify={onNotify}
        />
      ) : (
        <>
      {/* Header & KPI Summary */}
      <div className="rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#16161B] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Store className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 inline-flex items-center gap-1">
              <span>Daily Outreach &amp; Partnership Autopilot</span>
              <DetailHint
                title="How Daily Batch Autopilot Works"
                detail={`Discovers target companies for ${config.platformName || 'your business'} via web search, crawls official sites for verified emails, drafts tailored pitches, sends outreach via Gmail or custom mail, and logs leads to your CRM.`}
              />
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {effectiveIsOwner && (
              <button
                type="button"
                onClick={handleLoadBharatBazaroPreset}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] dark:text-[#60A5FA] bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/70 hover:bg-blue-100 dark:hover:bg-blue-950/70 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                Load BharatBazaro.com Preset
              </button>
            )}
            <button
              type="button"
              onClick={() => void fetchStatus()}
              disabled={loadingStatus}
              aria-label="Refresh autopilot readiness"
              className="p-1.5 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        {/* Clean Metric Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Autopilot Runs
            </div>
            <div className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {aggregateStats.totalRuns}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Sellers Found
            </div>
            <div className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {aggregateStats.totalSellersFound}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Emails Verified
            </div>
            <div className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {aggregateStats.totalEmailsVerified}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Emails Sent
            </div>
            <div className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              {aggregateStats.totalEmailsSent}
            </div>
          </div>
        </div>

        {/* Readiness Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
              {serverStatus?.mailConfigured || gmailConnected ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              )}
              <span>
                Email Sender:{' '}
                <strong className="font-semibold text-slate-900 dark:text-slate-100">
                  {serverStatus?.mailConfigured
                    ? `${serverStatus.mailProviderLabel}${serverStatus.mailFromAddress ? ` (${serverStatus.mailFromAddress})` : ''}`
                    : gmailConnected
                      ? `Connected Gmail (${userEmail || 'Ready to Send'})`
                      : 'Preview Only — Connect Gmail or Add Resend / Brevo / SMTP Secret'}
                </strong>
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
              <Clock className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              <span>
                24/7 Vercel Cron:{' '}
                <strong className="font-semibold text-slate-900 dark:text-slate-100">
                  {serverStatus?.cronEnabled
                    ? `Active (${serverStatus.scheduleLabel})`
                    : 'Paused until AUTOPILOT_ENABLED=true'}
                </strong>
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
              <Sparkles
                className={`w-3.5 h-3.5 ${isLocalLlmActive ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#1D4ED8] dark:text-[#60A5FA]'}`}
                aria-hidden="true"
              />
              <span>
                Research &amp; Pitch AI:{' '}
                <strong className="font-semibold text-slate-900 dark:text-slate-100">
                  {isLocalLlmActive
                    ? `Local (${localEngineDisplay}) + Live Website Crawler`
                    : 'Cloud Search + Live Website Crawler'}
                </strong>
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
              <ShieldCheck className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
              <span>
                {combinedContacted.domains.length} contacted domains suppressed from duplicates
              </span>
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowCronGuide((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline cursor-pointer"
          >
            24/7 Vercel Setup Guide
            {showCronGuide ? (
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Collapsible 24/7 Vercel Cron Env Var Checklist */}
        {showCronGuide && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 p-4 space-y-2.5 text-xs">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              Activate Unattended Daily 9:30 AM IST Seller Outreach on Vercel
            </div>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              Your repository already includes a daily Vercel Cron schedule (<code className="font-mono text-[11px] bg-slate-200/70 dark:bg-slate-800 px-1 py-0.5 rounded">/api/sales/autopilot/cron</code> at <code className="font-mono text-[11px] bg-slate-200/70 dark:bg-slate-800 px-1 py-0.5 rounded">0 4 * * *</code> UTC = 9:30 AM IST). Add these Environment Variables in Vercel → Settings → Environment Variables, then redeploy:
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 font-mono text-[11px] text-slate-800 dark:text-slate-200">
              <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1220] space-y-1">
                <div className="font-sans text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  1. Email Sender (pick ONE — Resend is fastest)
                </div>
                <div>RESEND_API_KEY=re_...</div>
                <div>SMTP_FROM=partnerships@yourdomain.com</div>
                <div className="text-slate-500 dark:text-slate-400">
                  (or BREVO_API_KEY, or SMTP_HOST + SMTP_USER + SMTP_PASS)
                </div>
              </div>
              <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1220] space-y-1">
                <div className="font-sans text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  2. Daily Schedule Activation
                </div>
                <div>AUTOPILOT_ENABLED=true</div>
                <div>AUTOPILOT_DAILY_LIMIT=10</div>
                <div>CRON_SECRET=&lt;any-long-random-secret&gt;</div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Campaign Settings & Launch Controls */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Partnership Campaign Configuration
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Next rotating search target:{' '}
              <span className="text-slate-700 dark:text-slate-300 font-medium">
                {categoryOverride.trim() || nextScheduledCategory}
              </span>
            </p>
          </div>
          {(Boolean(offer.productName?.trim()) && !/^your product/i.test(offer.productName.trim())) ||
          Boolean(offer.productUrl?.trim()) ? (
            <button
              type="button"
              onClick={() => {
                const nextCats =
                  offer.targetIcp?.trim() && !/^who buys/i.test(offer.targetIcp.trim())
                    ? [offer.targetIcp.trim(), ...config.categories.slice(0, 4)]
                    : config.categories;
                setConfig((prev) => ({
                  ...prev,
                  platformName:
                    offer.productName?.trim() && !/^your product/i.test(offer.productName.trim())
                      ? offer.productName.trim()
                      : prev.platformName,
                  platformUrl: offer.productUrl?.trim() || prev.platformUrl,
                  senderName: offer.senderName?.trim() || prev.senderName,
                  senderRole: offer.senderRole?.trim() || prev.senderRole,
                  geography: offer.geography?.trim() || prev.geography,
                  valueProposition: offer.valueProposition?.trim() || prev.valueProposition,
                  partnershipOffer: offer.valueProposition?.trim() || prev.partnershipOffer,
                  bookingLink: offer.bookingLink?.trim() || offer.productUrl?.trim() || prev.bookingLink,
                  categories: nextCats,
                }));
                setCategoriesText(nextCats.join('\n'));
                onNotify({
                  ok: true,
                  text: `Synced autopilot campaign from My Product (${offer.productName || 'Current'}).`,
                });
              }}
              className="text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline cursor-pointer self-start"
            >
              Sync from My Product ({offer.productName || 'Current'})
            </button>
          ) : null}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Your Product / Company Name
            </span>
            <input
              type="text"
              value={config.platformName}
              onChange={(e) => setConfig((prev) => ({ ...prev, platformName: e.target.value }))}
              placeholder="e.g. CloudPulse HR"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Your Website URL
            </span>
            <input
              type="url"
              value={config.platformUrl}
              onChange={(e) => setConfig((prev) => ({ ...prev, platformUrl: e.target.value }))}
              placeholder="https://yourwebsite.com"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Target Geography
            </span>
            <input
              type="text"
              value={config.geography}
              onChange={(e) => setConfig((prev) => ({ ...prev, geography: e.target.value }))}
              placeholder="e.g. United States, UK, Global, India"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Prospects Per Daily Batch
            </span>
            <select
              value={config.dailyLimit}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, dailyLimit: Number(e.target.value) || 5 }))
              }
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            >
              <option value={3}>3 companies / run (Warm-up)</option>
              <option value={5}>5 companies / run (Recommended)</option>
              <option value={10}>10 companies / run (Growth)</option>
              <option value={15}>15 companies / run (Scale)</option>
              <option value={20}>20 companies / run (Max daily)</option>
            </select>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Sender Name
            </span>
            <input
              type="text"
              value={config.senderName}
              onChange={(e) => setConfig((prev) => ({ ...prev, senderName: e.target.value }))}
              placeholder="Your Name"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Sender Role / Signature
            </span>
            <input
              type="text"
              value={config.senderRole}
              onChange={(e) => setConfig((prev) => ({ ...prev, senderRole: e.target.value }))}
              placeholder="Founder, Your Company"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              One-Time Search Override (Optional)
            </span>
            <input
              type="text"
              value={categoryOverride}
              onChange={(e) => setCategoryOverride(e.target.value)}
              placeholder="e.g. Series A B2B SaaS startups in Austin"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Your Custom Offer / Outreach Pitch
            </span>
            <textarea
              rows={4}
              value={config.partnershipOffer}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, partnershipOffer: e.target.value }))
              }
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 leading-relaxed"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Rotating Daily Target Segments (1 per line)
            </span>
            <textarea
              rows={4}
              value={categoriesText}
              onChange={(e) => setCategoriesText(e.target.value)}
              onBlur={handleCategoriesBlur}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 leading-relaxed"
            />
          </label>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={config.autoSendOnSchedule}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, autoSendOnSchedule: e.target.checked }))
              }
              className="rounded border-slate-300 dark:border-slate-600 text-[#1D4ED8] focus:ring-[#1D4ED8]"
            />
            <span>Auto-run once per day when I open Sales Agent (browser trigger)</span>
          </label>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={runningMode !== null}
              onClick={() => void executeAutopilotBatch(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
            >
              {runningMode === 'preview' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {runningMode === 'preview'
                ? runStageLabel || 'Finding Sellers & Crawling Emails...'
                : 'Preview Batch (Find & Draft)'}
            </button>

            <button
              type="button"
              disabled={runningMode !== null}
              onClick={() => void executeAutopilotBatch(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
            >
              {runningMode === 'live' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {runningMode === 'live'
                ? runStageLabel || 'Discovering & Sending Emails...'
                : 'Find Sellers & Send Emails Now'}
            </button>
          </div>
        </div>
      </div>

      {/* Quick Test Pitch / Live Inbox Simulation */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Test Pitch Simulation (Send to Yourself as a Seller)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Preview or deliver a real partnership outreach email directly to your inbox before emailing external brands.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Test Recipient Email
            </span>
            <input
              type="email"
              value={testRecipient}
              onChange={(e) => setTestRecipient(e.target.value)}
              placeholder="you@yourdomain.com"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Simulated Target Company Name
            </span>
            <input
              type="text"
              value={testSellerName}
              onChange={(e) => setTestSellerName(e.target.value)}
              placeholder="e.g. Northstar Labs"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => void handleSendTestPitch(true)}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
          >
            Simulate Preview
          </button>
          <button
            type="button"
            disabled={sendingTestMail}
            onClick={() => void handleSendTestPitch(false)}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
          >
            {sendingTestMail ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {serverStatus?.mailConfigured || gmailConnected
              ? 'Send Real Test Email'
              : 'Simulate Inbox Delivery'}
          </button>
        </div>

        {simulatedPreview && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 p-4 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
              <div className="space-y-0.5">
                <div className="text-slate-600 dark:text-slate-400">
                  <strong className="text-slate-900 dark:text-slate-100">From:</strong>{' '}
                  {simulatedPreview.from} &nbsp;→&nbsp;{' '}
                  <strong className="text-slate-900 dark:text-slate-100">To:</strong>{' '}
                  {simulatedPreview.to}
                </div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Subject: {simulatedPreview.subject}
                </div>
              </div>
              <span className="font-mono text-[11px] font-semibold uppercase text-emerald-700 dark:text-emerald-400">
                {simulatedPreview.mode === 'live_gmail'
                  ? 'Delivered via Gmail'
                  : simulatedPreview.mode === 'live_server'
                    ? 'Delivered via Server Mail'
                    : 'Local Simulation Preview'}
              </span>
            </div>
            <pre className="whitespace-pre-wrap font-sans text-slate-700 dark:text-slate-300 leading-relaxed">
              {simulatedPreview.body}
            </pre>
          </div>
        )}
      </div>

      {/* Latest Batch Results */}
      {latestRun && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <span>Latest Batch Results</span>
                <span className="text-xs font-mono font-normal text-slate-500 dark:text-slate-400">
                  {latestRun.dryRun ? 'Preview Mode' : 'Live Send'} ·{' '}
                  {new Date(latestRun.ranAt).toLocaleString()}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Query: {latestRun.categoryQuery} — {latestRun.discoveredCount} sellers found,{' '}
                {latestRun.emailsFoundCount} verified emails, {latestRun.sentCount} sent,{' '}
                {latestRun.draftCount} drafts ready
              </p>
            </div>

            {readyDraftCount > 0 && (
              <button
                type="button"
                disabled={sendingAllDrafts}
                onClick={() => void handleSendAllReadyDrafts()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
              >
                {sendingAllDrafts ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                Send All {readyDraftCount} Ready Drafts
              </button>
            )}
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {latestRun.results.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No new sellers matched this category query. Try another product category or clear your search override.
              </div>
            ) : (
              latestRun.results.map((row) => {
                const isExpanded = expandedRowId === row.id;
                const isSending = sendingDraftIds[row.id] === true;
                return (
                  <div key={row.id} className="px-5 py-3.5 space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {row.companyName}
                          </span>
                          <a
                            href={row.websiteUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                          >
                            <Globe className="w-3 h-3" aria-hidden="true" />
                            {row.domain}
                            <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                          </a>
                          <span className="text-[11px] font-mono uppercase font-semibold text-slate-500 dark:text-slate-400">
                            {row.status === 'sent' && (
                              <span className="text-emerald-600 dark:text-emerald-400">Sent</span>
                            )}
                            {row.status === 'draft_ready' && (
                              <span className="text-[#1D4ED8] dark:text-[#60A5FA]">Draft Ready</span>
                            )}
                            {row.status === 'skipped_duplicate' && (
                              <span className="text-slate-500">Already Contacted</span>
                            )}
                            {row.status === 'skipped_no_email' && (
                              <span className="text-amber-600 dark:text-amber-400">No Public Email</span>
                            )}
                            {row.status === 'failed' && (
                              <span className="text-red-600 dark:text-red-400">Send Failed</span>
                            )}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600 dark:text-slate-400">
                          {row.contactEmail ? (
                            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                              <Mail className="w-3 h-3 text-slate-400" aria-hidden="true" />
                              {row.contactEmail}
                              <span className="font-sans text-[10px] text-slate-500">
                                ({row.emailSource === 'website_crawl' ? 'Website Crawl' : 'Google Search'})
                              </span>
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-500">
                              No deliverable business email published on website
                            </span>
                          )}
                          <span className="text-[11px] text-slate-500 truncate max-w-md">
                            {row.marketplaceSignal}
                          </span>
                        </div>
                        {row.error && (
                          <div className="text-[11px] text-red-600 dark:text-red-400">
                            {row.error}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {row.subject && (
                          <button
                            type="button"
                            onClick={() => setExpandedRowId(isExpanded ? null : row.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md cursor-pointer"
                          >
                            {isExpanded ? 'Hide Email' : 'View Email'}
                          </button>
                        )}
                        {row.status === 'draft_ready' && (
                          <button
                            type="button"
                            disabled={isSending || sendingAllDrafts}
                            onClick={() => void handleSendSingleDraft(latestRun.id, row)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md cursor-pointer"
                          >
                            {isSending ? (
                              <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                            ) : (
                              <Send className="w-3 h-3" aria-hidden="true" />
                            )}
                            Send
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded && row.subject && (
                      <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 p-3.5 text-xs space-y-2">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          Subject: {row.subject}
                        </div>
                        <pre className="whitespace-pre-wrap font-sans text-slate-700 dark:text-slate-300 leading-relaxed">
                          {row.body}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Compact Run History */}
      {history.length > 1 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Recent Autopilot Runs
          </h3>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {history.slice(1, 8).map((run) => (
              <div
                key={run.id}
                className="py-2 flex flex-wrap items-center justify-between gap-2 text-slate-700 dark:text-slate-300"
              >
                <div className="min-w-0 truncate max-w-md">
                  <span className="font-mono text-[11px] text-slate-500 mr-2">
                    {new Date(run.ranAt).toLocaleDateString()}
                  </span>
                  <span className="font-medium">{run.categoryQuery}</span>
                </div>
                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                  {run.discoveredCount} found · {run.emailsFoundCount} emails ·{' '}
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    {run.sentCount} sent
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}
