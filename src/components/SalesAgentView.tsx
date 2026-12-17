import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  AtSign,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Inbox,
  Loader2,
  Mail,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { getFirebaseIdToken, type FormattedAuthError } from '../lib/firebase';
import { GoogleTasksAuthError } from '../lib/googleTasks';
import {
  fetchGmailMessages,
  sendGmailMessage,
  type GmailMessageSummary,
} from '../lib/googleWorkspace';
import {
  buildGmailComposeUrl,
  buildMailtoUrl,
  computePipelineMetrics,
  computeRevenueForecast,
  computeVeteranNextActions,
  DEFAULT_SALES_OFFER,
  exportSalesLeadsToCsv,
  extractSenderEmail,
  INDUSTRY_SALES_PLAYBOOKS,
  matchGmailMessagesToLeads,
  mergeDiscoveredLeads,
  SALES_STAGES,
  sanitizeEmailAddress,
  validatePublicWebsiteUrl,
} from '../lib/salesEngine';
import type { SalesMailStatus } from '../lib/salesMailEngine';
import type {
  AutomationCadence,
  DiscoveredBusinessEmail,
  LlmRuntimeConfig,
  SalesEmailLogEntry,
  SalesLead,
  SalesOfferProfile,
  SalesOutreachTouch,
  SalesRunResponse,
  SalesStage,
  SalesVoiceCallLog,
} from '../lib/types';
import { GoogleSignInButton } from './GoogleSignInButton';
import {
  SalesConfirmSendModal,
  type PendingEmailSendItem,
} from './sales/SalesConfirmSendModal';
import { SalesDealRoomPanel } from './sales/SalesDealRoomPanel';
import { SalesOfferPanel } from './sales/SalesOfferPanel';
import { SalesReplyInboxPanel } from './sales/SalesReplyInboxPanel';
import { SalesVoiceDeskPanel } from './sales/SalesVoiceDeskPanel';
import { SalesAutopilotPanel } from './sales/SalesAutopilotPanel';
import type { AutonomousCycleResult } from '../lib/autonomousSalesLoopEngine';
import { SalesResearchLabPanel } from './sales/SalesResearchLabPanel';
import { SalesCrmCrewPanel } from './sales/SalesCrmCrewPanel';
import { SalesChannelsOpsPanel } from './sales/SalesChannelsOpsPanel';
import { BharatBazaroGrowthPanel } from './sales/BharatBazaroGrowthPanel';
import { SalesSenderControl } from './sales/SalesSenderControl';
import { CustomDomainMailModal } from './sales/CustomDomainMailModal';
import type { CustomSenderProfile } from '../lib/customDomainMail';
import type { AutopilotSellerResult } from '../lib/salesAutopilotEngine';
import {
  loadSalesOsStore,
  saveSalesOsStore,
  type MeterMetricCode,
  type SalesOsStore,
} from '../lib/salesOsEngine';
import {
  loadGrowthStore,
  saveGrowthStore,
  type BharatBazaroGrowthStore,
  type ImpulseDealItem,
  type SiteConversionAuditReport,
} from '../lib/bharatBazaroEngine';
import {
  getUtcDateKey,
  isDailyRunDue,
  loadLocalGrowthProfile,
  loadLocalGrowthRuns,
  sanitizeGrowthProfile,
  saveLocalGrowthProfile,
  saveLocalGrowthRuns,
  type GrowthAutomationProfile,
  type GrowthDailyRunRecord,
  type GrowthRunTrigger,
} from '../lib/growthAutomationEngine';
import {
  deleteGrowthDailyRunFromCloud,
  loadUserGrowthData,
  saveGrowthDailyRunToCloud,
  saveGrowthProfileToCloud,
} from '../lib/firebase';

import { DetailHint } from './sales/DetailHint';
import {
  filterPipelineLeads,
  getSalesStageForTab,
  getSalesTabMeta,
  SALES_WORKFLOW_STAGES,
  type PipelineStatFilter,
  type SalesStageId,
  type SalesWorkspaceTabId,
} from '../lib/salesWorkflowNav';

const SALES_OFFER_KEY = 'kova_sales_offer_v2';
const SALES_LEADS_KEY = 'kova_sales_leads_v2';
const SALES_STANDALONE_CALLS_KEY = 'kova_sales_voice_logs_v1';
const SALES_CUSTOM_SENDER_KEY = 'kova_sales_custom_sender_v1';
const LEGACY_OFFER_KEY = 'kova_sales_offer_v1';
const LEGACY_LEADS_KEY = 'kova_sales_leads_v1';

interface SalesAgentViewProps {
  llmConfig?: LlmRuntimeConfig;
  googleAccessToken?: string | null;
  userId?: string;
  userEmail?: string;
  authDomainIssue?: FormattedAuthError | null;
  onRequestGoogleSignIn?: () => Promise<string | null>;
  onClearGoogleToken?: () => void;
  externalNewLeadTrigger?: number;
  onAddFollowUpAutomation?: (input: {
    name: string;
    prompt: string;
    cadence: AutomationCadence;
    scheduleLabel: string;
  }) => { ok: boolean; error?: string };
  onSendToWorkspace?: (prompt: string, contextBrief: string) => void;
}

type WorkspaceTab = SalesWorkspaceTabId;
type OutreachTone = 'consultative' | 'direct' | 'executive' | 'friendly';

function loadStoredStandaloneCallLogs(): SalesVoiceCallLog[] {
  try {
    const raw = window.localStorage.getItem(SALES_STANDALONE_CALLS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SalesVoiceCallLog[]) : [];
  } catch {
    return [];
  }
}

function loadStoredOffer(): SalesOfferProfile {
  try {
    const raw =
      window.localStorage.getItem(SALES_OFFER_KEY) ??
      window.localStorage.getItem(LEGACY_OFFER_KEY);
    if (!raw) return DEFAULT_SALES_OFFER;
    const parsed = JSON.parse(raw) as Partial<SalesOfferProfile>;
    // Scrub any legacy personal defaults cleanly
    const cleanSender =
      parsed.senderName && /^prasad$/i.test(parsed.senderName.trim()) ? '' : parsed.senderName ?? '';
    const cleanPrice =
      parsed.pricePoint && /25,000/.test(parsed.pricePoint)
        ? DEFAULT_SALES_OFFER.pricePoint
        : parsed.pricePoint ?? DEFAULT_SALES_OFFER.pricePoint;
    return {
      ...DEFAULT_SALES_OFFER,
      ...parsed,
      senderName: cleanSender,
      pricePoint: cleanPrice,
    };
  } catch {
    return DEFAULT_SALES_OFFER;
  }
}

function loadStoredLeads(): SalesLead[] {
  try {
    const raw =
      window.localStorage.getItem(SALES_LEADS_KEY) ??
      window.localStorage.getItem(LEGACY_LEADS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SalesLead[]) : [];
  } catch {
    return [];
  }
}

function defaultFollowUpDate(daysFromNow = 3): string {
  const dt = new Date(Date.now() + daysFromNow * 24 * 60 * 60 * 1000);
  return dt.toISOString().slice(0, 10);
}

function stageTextClass(stage: SalesStage): string {
  switch (stage) {
    case 'won':
    case 'meeting':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'replied':
      return 'text-[#1D4ED8] dark:text-[#60A5FA]';
    case 'contacted':
    case 'followup':
      return 'text-amber-700 dark:text-amber-400';
    case 'lost':
      return 'text-red-600 dark:text-red-400';
    default:
      return 'text-slate-600 dark:text-slate-400';
  }
}

export function SalesAgentView({
  llmConfig,
  googleAccessToken,
  userId,
  userEmail,
  authDomainIssue,
  onRequestGoogleSignIn,
  onClearGoogleToken,
  externalNewLeadTrigger = 0,
  onAddFollowUpAutomation,
  onSendToWorkspace,
}: SalesAgentViewProps) {
  const [offer, setOffer] = useState<SalesOfferProfile>(() => loadStoredOffer());
  const [leads, setLeads] = useState<SalesLead[]>(() => loadStoredLeads());
  const [standaloneCallLogs, setStandaloneCallLogs] = useState<SalesVoiceCallLog[]>(() =>
    loadStoredStandaloneCallLogs(),
  );
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(() => loadStoredLeads()[0]?.id ?? null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(() =>
    loadStoredLeads().length === 0 ? 'market_research' : 'research',
  );
  const lastTabByStageRef = useRef<Partial<Record<SalesStageId, WorkspaceTab>>>({});

  // Pipeline rail, discovery drawer & interactive filters
  const [pipelineOpen, setPipelineOpen] = useState(true);
  const [discoveryOpen, setDiscoveryOpen] = useState(() => loadStoredLeads().length === 0);
  const [statFilter, setStatFilter] = useState<PipelineStatFilter>('all');
  const [selectedIndustryId, setSelectedIndustryId] = useState('any');
  const [prospectQuery, setProspectQuery] = useState('');
  const [prospectCount, setProspectCount] = useState(5);
  const [directUrlInput, setDirectUrlInput] = useState('');
  const [searchFilter, setSearchFilter] = useState('');
  const [stageFilter, setStageFilter] = useState<'all' | SalesStage>('all');
  const [showActionDesk, setShowActionDesk] = useState(true);
  const [domainCopied, setDomainCopied] = useState(false);

  // Outreach composer
  const [tone, setTone] = useState<OutreachTone>('consultative');
  const [selectedTouchId, setSelectedTouchId] = useState<string | null>(null);
  const [composeTo, setComposeTo] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Async action states
  const [runningAction, setRunningAction] = useState<
    | null
    | 'prospect'
    | 'research'
    | 'find_emails'
    | 'outreach'
    | 'objections'
    | 'analyze_my_site'
    | 'analyze_reply'
    | 'sync_gmail'
    | 'sync_imap'
    | 'qualify'
    | 'proposal'
    | 'call_prep'
    | 'full_prep'
  >(null);
  const [statusNotice, setStatusNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [customObjectionInput, setCustomObjectionInput] = useState('');

  // Server Mail (SMTP / Brevo / Resend + IMAP) & Gmail Confirmation Modal
  const [mailStatus, setMailStatus] = useState<SalesMailStatus | null>(null);
  const [refreshingMailStatus, setRefreshingMailStatus] = useState(false);
  const [mailTransport, setMailTransport] = useState<'server_smtp' | 'gmail'>('server_smtp');
  const [customDomainModalOpen, setCustomDomainModalOpen] = useState(false);
  const [customSenderProfile, setCustomSenderProfile] = useState<CustomSenderProfile>(() => {
    try {
      const raw = window.localStorage.getItem(SALES_CUSTOM_SENDER_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CustomSenderProfile>;
        if (parsed && typeof parsed === 'object') {
          return {
            providerId: parsed.providerId || 'brevo',
            senderName: typeof parsed.senderName === 'string' ? parsed.senderName : '',
            fromEmail: typeof parsed.fromEmail === 'string' ? parsed.fromEmail : '',
            replyToEmail: typeof parsed.replyToEmail === 'string' ? parsed.replyToEmail : '',
            customSmtpHost: parsed.customSmtpHost,
            customSmtpPort: parsed.customSmtpPort,
            customImapHost: parsed.customImapHost,
            customImapPort: parsed.customImapPort,
          };
        }
      }
    } catch {
      // Ignore storage read errors
    }
    return {
      providerId: 'brevo',
      senderName: '',
      fromEmail: '',
      replyToEmail: '',
    };
  });
  const [pendingSendItems, setPendingSendItems] = useState<PendingEmailSendItem[] | null>(null);
  const [sendingGmail, setSendingGmail] = useState(false);
  const [unmatchedInbox, setUnmatchedInbox] = useState<GmailMessageSummary[]>([]);
  const [osStore, setOsStore] = useState<SalesOsStore>(() => loadSalesOsStore());
  const [growthStore, setGrowthStore] = useState<BharatBazaroGrowthStore>(() => loadGrowthStore());
  const [growthProfile, setGrowthProfile] = useState<GrowthAutomationProfile>(() =>
    loadLocalGrowthProfile(userEmail ?? ''),
  );
  const [growthRuns, setGrowthRuns] = useState<GrowthDailyRunRecord[]>(() => loadLocalGrowthRuns());
  const [growthProfileInCloud, setGrowthProfileInCloud] = useState(false);
  const [runningDailyGrowth, setRunningDailyGrowth] = useState(false);
  const [savingGrowthProfile, setSavingGrowthProfile] = useState(false);
  const autoCatchupTriggeredRef = useRef<string | null>(null);

  const directUrlRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    saveSalesOsStore(osStore);
  }, [osStore]);

  useEffect(() => {
    saveGrowthStore(growthStore);
  }, [growthStore]);

  useEffect(() => {
    saveLocalGrowthProfile(growthProfile);
    // Keep legacy growthStore.config in sync with the user's active profile
    setGrowthStore((prev) => ({
      ...prev,
      config: {
        ...prev.config,
        siteUrl: growthProfile.siteUrl,
        siteName: growthProfile.brandName,
        amazonTag: growthProfile.affiliateTag,
        whatsappGroupUrl: growthProfile.whatsappGroupUrl,
        telegramChannelUrl: growthProfile.telegramChannelUrl,
        instagramHandle: growthProfile.instagramHandle,
      },
    }));
  }, [growthProfile]);

  useEffect(() => {
    saveLocalGrowthRuns(growthRuns);
  }, [growthRuns]);

  // Load user's cloud Growth Automation Profile & Daily Run History from Firestore on sign-in
  useEffect(() => {
    if (!userId) {
      setGrowthProfileInCloud(false);
      return;
    }
    let cancelled = false;
    loadUserGrowthData(userId, userEmail ?? '')
      .then((cloud) => {
        if (cancelled) return;
        setGrowthProfileInCloud(cloud.profileExistsInCloud);
        if (cloud.profile) {
          setGrowthProfile(cloud.profile);
        } else if (userEmail) {
          setGrowthProfile((prev) =>
            sanitizeGrowthProfile({ ...prev, dailyDigestEmail: userEmail }, userEmail),
          );
        }
        if (cloud.runs.length > 0) {
          setGrowthRuns(cloud.runs);
        }
      })
      .catch(() => {
        // Fallback smoothly to local profile if offline
      });
    return () => {
      cancelled = true;
    };
  }, [userId, userEmail]);

  const handleSaveGrowthProfile = async (overrideProfile?: GrowthAutomationProfile) => {
    if (savingGrowthProfile) return;
    setSavingGrowthProfile(true);
    const target = sanitizeGrowthProfile(
      overrideProfile ?? growthProfile,
      userEmail ?? growthProfile.dailyDigestEmail,
    );
    try {
      setGrowthProfile(target);
      if (userId) {
        await saveGrowthProfileToCloud(userId, target, growthProfileInCloud);
        setGrowthProfileInCloud(true);
        // Also register with server daily cron registry for unattended runs
        const idToken = await getFirebaseIdToken();
        if (idToken) {
          await fetch('/api/sales/growth/register', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({ profile: target }),
          }).catch(() => undefined);
        }
        setStatusNotice({
          ok: true,
          text: `Saved ${target.brandName} daily automation schedule to your cloud profile (${target.dailyAutomationEnabled ? 'Daily Active' : 'Paused'}).`,
        });
      } else {
        setStatusNotice({
          ok: true,
          text: `Saved ${target.brandName} daily schedule locally. Sign in with Google to sync to your cloud account.`,
        });
      }
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to save daily growth profile.',
      });
    } finally {
      setSavingGrowthProfile(false);
    }
  };

  const handleRunDailyGrowthNow = async (trigger: GrowthRunTrigger = 'manual') => {
    if (runningDailyGrowth) return;
    setRunningDailyGrowth(true);
    const activeProfile = sanitizeGrowthProfile(
      growthProfile,
      userEmail ?? growthProfile.dailyDigestEmail,
    );
    try {
      const idToken = await getFirebaseIdToken();
      const res = await fetch('/api/sales/growth/run-daily', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          profile: activeProfile,
          trigger,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        runRecord?: GrowthDailyRunRecord;
        audit?: SiteConversionAuditReport | null;
        deals?: ImpulseDealItem[];
        emailNote?: string;
        webhookNote?: string;
      };
      if (!res.ok || !data.runRecord) {
        throw new Error(data.error || 'Daily growth automation run failed.');
      }

      const newRun = data.runRecord;
      const updatedProfile: GrowthAutomationProfile = {
        ...activeProfile,
        lastRunDateKey: newRun.dateKey || getUtcDateKey(),
        totalRuns: activeProfile.totalRuns + 1,
        updatedAt: new Date().toISOString(),
      };

      setGrowthProfile(updatedProfile);
      setGrowthRuns((prev) => [newRun, ...prev.filter((r) => r.id !== newRun.id)].slice(0, 30));
      setGrowthStore((prev) => ({
        ...prev,
        lastAudit: data.audit ?? prev.lastAudit,
        deals:
          Array.isArray(data.deals) && data.deals.length > 0
            ? [...data.deals, ...prev.deals].slice(0, 40)
            : prev.deals,
      }));

      if (userId) {
        await Promise.all([
          saveGrowthDailyRunToCloud(userId, newRun).catch(() => undefined),
          saveGrowthProfileToCloud(userId, updatedProfile, growthProfileInCloud)
            .then(() => setGrowthProfileInCloud(true))
            .catch(() => undefined),
        ]);
      }

      const notes = [data.emailNote, data.webhookNote].filter(Boolean).join(' · ');
      setStatusNotice({
        ok: newRun.status !== 'failed',
        text: `Daily automation ${newRun.status} for ${activeProfile.brandName}: ${newRun.summary}${notes ? ` (${notes})` : ''}`,
      });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to execute daily growth automation.',
      });
    } finally {
      setRunningDailyGrowth(false);
    }
  };

  const handleDeleteGrowthRun = (runId: string) => {
    setGrowthRuns((prev) => prev.filter((r) => r.id !== runId));
    if (userId) {
      void deleteGrowthDailyRunFromCloud(userId, runId).catch(() => undefined);
    }
  };

  // Automatic once-per-day catch-up for signed-in users with Daily Automation enabled
  useEffect(() => {
    if (!userId) return;
    if (!growthProfile.dailyAutomationEnabled) return;
    if (!growthProfile.siteUrl || /example\.com/i.test(growthProfile.siteUrl)) return;
    const todayKey = getUtcDateKey();
    const lockKey = `${userId}_${todayKey}`;
    if (autoCatchupTriggeredRef.current === lockKey) return;
    if (isDailyRunDue(growthProfile, new Date(), { ignoreScheduleHour: true })) {
      autoCatchupTriggeredRef.current = lockKey;
      void handleRunDailyGrowthNow('auto_catchup');
    }
  }, [userId, growthProfile.dailyAutomationEnabled, growthProfile.lastRunDateKey, growthProfile.siteUrl]);

  const fetchMailStatus = async (notifyOnComplete = false) => {
    setRefreshingMailStatus(true);
    try {
      const idToken = await getFirebaseIdToken();
      const res = await fetch('/api/sales/mail/status', {
        headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
      });
      const data = (res.ok ? await res.json() : null) as SalesMailStatus | null;
      if (!data) return;
      setMailStatus(data);
      if (data.configured) {
        setMailTransport('server_smtp');
        setCustomSenderProfile((prev) =>
          prev.fromEmail
            ? prev
            : {
                ...prev,
                providerId:
                  data.provider === 'brevo'
                    ? 'brevo'
                    : data.provider === 'resend'
                      ? 'resend'
                      : prev.providerId,
                fromEmail: data.fromAddress || prev.fromEmail,
              },
        );
        if (notifyOnComplete) {
          setStatusNotice({
            ok: true,
            text: `Custom business email active: ${data.fromAddress || data.providerLabel} (${data.providerLabel}).`,
          });
        }
      } else {
        if (googleAccessToken) {
          setMailTransport('gmail');
        }
        if (notifyOnComplete) {
          setStatusNotice({
            ok: false,
            text: 'No custom domain email detected yet. Add BREVO_API_KEY (or RESEND_API_KEY / SMTP_*) + SMTP_FROM in Vercel (Production) and redeploy.',
          });
        }
      }
    } catch {
      if (notifyOnComplete) {
        setStatusNotice({
          ok: false,
          text: 'Could not reach server mail status endpoint.',
        });
      }
    } finally {
      setRefreshingMailStatus(false);
    }
  };

  useEffect(() => {
    void fetchMailStatus(false);
  }, [googleAccessToken, userEmail]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SALES_OFFER_KEY, JSON.stringify(offer));
    } catch {
      // Ignore storage quota errors
    }
  }, [offer]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SALES_LEADS_KEY, JSON.stringify(leads));
    } catch {
      // Ignore storage quota errors
    }
  }, [leads]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        SALES_STANDALONE_CALLS_KEY,
        JSON.stringify(standaloneCallLogs.slice(0, 40)),
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [standaloneCallLogs]);

  const openDirectUrlAdder = () => {
    setPipelineOpen(true);
    setDiscoveryOpen(true);
    window.setTimeout(() => {
      directUrlRef.current?.focus();
    }, 60);
  };

  useEffect(() => {
    lastTabByStageRef.current[getSalesTabMeta(activeTab).stageId] = activeTab;
  }, [activeTab]);

  useEffect(() => {
    if (externalNewLeadTrigger > 0) {
      openDirectUrlAdder();
    }
  }, [externalNewLeadTrigger]);

  const selectedLead = useMemo(
    () => leads.find((l) => l.id === selectedLeadId) ?? leads[0] ?? null,
    [leads, selectedLeadId],
  );

  // Keep outreach composer synced when lead or selected touch changes
  useEffect(() => {
    if (!selectedLead) {
      setComposeTo('');
      setComposeSubject('');
      setComposeBody('');
      setSelectedTouchId(null);
      return;
    }
    setComposeTo(selectedLead.contactEmail ?? '');
    const emailTouches = selectedLead.outreachSequence.filter(
      (t) => t.channel === 'email' || t.channel === 'followup_1' || t.channel === 'followup_2',
    );
    const chosen =
      emailTouches.find((t) => t.id === selectedTouchId) ??
      emailTouches[0] ??
      selectedLead.outreachSequence[0] ??
      null;
    if (chosen) {
      setSelectedTouchId(chosen.id);
      setComposeSubject(chosen.subject || `Quick idea for ${selectedLead.companyName}`);
      setComposeBody(chosen.body);
    } else {
      setSelectedTouchId(null);
      setComposeSubject(`Quick idea for ${selectedLead.companyName}`);
      setComposeBody('');
    }
  }, [selectedLead?.id, selectedLead?.contactEmail, selectedLead?.outreachSequence.length]);

  const filteredLeads = useMemo(
    () =>
      filterPipelineLeads(leads, {
        statFilter,
        stageFilter,
        query: searchFilter,
      }),
    [leads, statFilter, searchFilter, stageFilter],
  );

  const activeIndustry = useMemo(
    () =>
      INDUSTRY_SALES_PLAYBOOKS.find((p) => p.id === selectedIndustryId) ??
      INDUSTRY_SALES_PLAYBOOKS[0],
    [selectedIndustryId],
  );

  const metrics = useMemo(() => computePipelineMetrics(leads), [leads]);
  const forecast = useMemo(() => computeRevenueForecast(leads), [leads]);
  const nextActions = useMemo(() => computeVeteranNextActions(leads), [leads]);

  const handleSelectIndustry = (industryId: string) => {
    const prevPlaybook = INDUSTRY_SALES_PLAYBOOKS.find((p) => p.id === selectedIndustryId);
    const nextPlaybook =
      INDUSTRY_SALES_PLAYBOOKS.find((p) => p.id === industryId) ?? INDUSTRY_SALES_PLAYBOOKS[0];
    setSelectedIndustryId(nextPlaybook.id);
    const currentTrimmed = prospectQuery.trim();
    const isUsingPresetOrEmpty =
      !currentTrimmed ||
      (prevPlaybook && currentTrimmed === prevPlaybook.searchTemplate) ||
      INDUSTRY_SALES_PLAYBOOKS.some((p) => p.searchTemplate && p.searchTemplate === currentTrimmed);
    if (isUsingPresetOrEmpty && nextPlaybook.searchTemplate) {
      setProspectQuery(nextPlaybook.searchTemplate);
    }
  };

  const readyToBatchSend = useMemo(() => {
    const items: PendingEmailSendItem[] = [];
    for (const lead of leads) {
      if (lead.stage === 'lost' || lead.stage === 'won') continue;
      const to = sanitizeEmailAddress(lead.contactEmail);
      if (!to) continue;
      const firstUnsent = lead.outreachSequence.find(
        (t) =>
          (t.channel === 'email' || t.channel === 'followup_1' || t.channel === 'followup_2') &&
          !t.sentAt &&
          t.subject.trim() &&
          t.body.trim(),
      );
      if (!firstUnsent) continue;
      items.push({
        leadId: lead.id,
        companyName: lead.companyName,
        to,
        subject: firstUnsent.subject,
        body: firstUnsent.body,
        touchId: firstUnsent.id,
      });
    }
    return items;
  }, [leads]);

  const updateLead = (leadId: string, updater: (prev: SalesLead) => SalesLead) => {
    setLeads((prev) =>
      prev.map((l) =>
        l.id === leadId ? { ...updater(l), updatedAt: new Date().toISOString() } : l,
      ),
    );
  };

  const handleRecordMeterEvent = (
    code: MeterMetricCode,
    label: string,
    quantity = 1,
  ) => {
    setOsStore((prev) => ({
      ...prev,
      lagoEvents: [
        {
          id: `lago_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          code,
          label,
          quantity,
          timestamp: new Date().toISOString(),
        },
        ...prev.lagoEvents,
      ].slice(0, 120),
    }));
  };

  const handleUpdateLeadStage = (leadId: string, stage: SalesStage) => {
    updateLead(leadId, (prev) => ({ ...prev, stage }));
  };

  const handleUpdateLeadDealValue = (leadId: string, value: number) => {
    const cleanValue = Number.isFinite(value) && value >= 0 ? Math.round(value) : 0;
    updateLead(leadId, (prev) => ({ ...prev, estimatedValueInr: cleanValue }));
  };

  const handleLoadDraftInComposer = (leadId: string, subject: string, body: string) => {
    const touchId = `crew_touch_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const newTouch: SalesOutreachTouch = {
      id: touchId,
      channel: 'email',
      label: 'CrewAI SDR Draft',
      dayOffset: 0,
      subject,
      body,
    };
    updateLead(leadId, (prev) => ({
      ...prev,
      outreachSequence: [newTouch, ...prev.outreachSequence],
    }));
    setSelectedLeadId(leadId);
    setSelectedTouchId(touchId);
    setComposeSubject(subject);
    setComposeBody(body);
    setActiveTab('outreach');
  };

  const handleImportD2CLeads = (incoming: SalesLead[]): number => {
    const existingHosts = new Set<string>();
    for (const lead of leads) {
      try {
        existingHosts.add(new URL(lead.websiteUrl).hostname.toLowerCase().replace(/^www\./, ''));
      } catch {
        existingHosts.add(lead.companyName.toLowerCase());
      }
    }
    const fresh: SalesLead[] = [];
    for (const item of incoming) {
      let host = item.companyName.toLowerCase();
      try {
        host = new URL(item.websiteUrl).hostname.toLowerCase().replace(/^www\./, '');
      } catch {
        // fallback to name
      }
      if (!existingHosts.has(host)) {
        existingHosts.add(host);
        fresh.push(item);
      }
    }
    if (fresh.length > 0) {
      setLeads((prev) => [...fresh, ...prev]);
      setSelectedLeadId(fresh[0].id);
      handleRecordMeterEvent('leads_enriched', `Imported ${fresh.length} Indian D2C brand(s)`, fresh.length);
    }
    return fresh.length;
  };

  const callSalesApi = async (payload: Record<string, unknown>): Promise<SalesRunResponse> => {
    const res = await fetch('/api/sales/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as SalesRunResponse & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || `Sales Agent request failed (${res.status}).`);
    }
    return data;
  };

  const handleAnalyzeMySite = async (siteUrl: string) => {
    setRunningAction('analyze_my_site');
    setStatusNotice(null);
    try {
      const result = await callSalesApi({
        action: 'analyze_my_site',
        offer,
        websiteUrl: siteUrl,
      });
      if (result.suggestedOffer) {
        setOffer((prev) => ({
          ...prev,
          ...Object.fromEntries(
            Object.entries(result.suggestedOffer ?? {}).filter(([, v]) => Boolean(v)),
          ),
        }));
      }
      setStatusNotice({
        ok: true,
        text: `Learned your product positioning and site link from ${siteUrl} (${(result.durationMs / 1000).toFixed(1)}s).`,
      });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to analyze your website.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleFindRealLeads = async () => {
    const q = prospectQuery.trim() || offer.targetIcp;
    if (!q) {
      setStatusNotice({
        ok: false,
        text: 'Describe your target businesses (e.g. "B2B SaaS startups in US needing automated QA") or configure My Product & Site first.',
      });
      return;
    }
    setRunningAction('prospect');
    setStatusNotice(null);
    try {
      const result = await callSalesApi({
        action: 'prospect',
        offer,
        query: q,
        industry: activeIndustry.id !== 'any' ? activeIndustry.label : undefined,
        maxLeads: prospectCount,
      });
      const incoming = result.leads ?? [];
      if (incoming.length === 0) {
        setStatusNotice({
          ok: false,
          text: 'No verifiable public businesses matched that query. Try broadening the industry or region.',
        });
        return;
      }
      const merged = mergeDiscoveredLeads(leads, incoming);
      setLeads(merged.nextLeads);
      if (merged.nextLeads[0]) {
        setSelectedLeadId(merged.nextLeads[0].id);
        setActiveTab('research');
      }
      const emailsFoundCount = incoming.filter((l) => Boolean(l.contactEmail)).length;
      setStatusNotice({
        ok: true,
        text: `Found ${merged.addedCount} new ${merged.addedCount === 1 ? 'company' : 'companies'} (${emailsFoundCount} with public business emails extracted automatically).`,
      });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Lead discovery failed.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleFindEmailsForLead = async (targetLead: SalesLead) => {
    setRunningAction('find_emails');
    setStatusNotice(null);
    try {
      const result = await callSalesApi({
        action: 'find_emails',
        offer,
        websiteUrl: targetLead.websiteUrl,
        lead: targetLead,
      });
      const found = result.discoveredEmails ?? [];
      updateLead(targetLead.id, (prev) => {
        const merged = new Map<string, DiscoveredBusinessEmail>();
        for (const e of found) merged.set(e.email, e);
        for (const e of prev.discoveredEmails ?? []) {
          if (!merged.has(e.email)) merged.set(e.email, e);
        }
        const list = Array.from(merged.values());
        return {
          ...prev,
          contactEmail: prev.contactEmail || list[0]?.email,
          discoveredEmails: list,
          contactPageUrl: prev.contactPageUrl || result.contactPageUrl,
        };
      });
      setStatusNotice({
        ok: true,
        text:
          found.length > 0
            ? `Found ${found.length} public business ${found.length === 1 ? 'email' : 'emails'} across ${result.crawledPages?.length || 1} page(s) for ${targetLead.companyName}.`
            : `Crawled ${targetLead.websiteUrl} — no public email address was published on their pages. Check their contact page link or enter a recipient email manually.`,
      });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Business email scan failed.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleResearchLead = async (targetLead: SalesLead) => {
    setRunningAction('research');
    setStatusNotice(null);
    try {
      const result = await callSalesApi({
        action: 'research',
        offer,
        websiteUrl: targetLead.websiteUrl,
        lead: targetLead,
      });
      if (!result.dossier) {
        throw new Error('Website research did not return a structured dossier.');
      }
      const found = result.discoveredEmails ?? [];
      updateLead(targetLead.id, (prev) => {
        const merged = new Map<string, DiscoveredBusinessEmail>();
        for (const e of found) merged.set(e.email, e);
        for (const e of prev.discoveredEmails ?? []) {
          if (!merged.has(e.email)) merged.set(e.email, e);
        }
        const list = Array.from(merged.values());
        return {
          ...prev,
          industry: prev.industry === 'Pending Research' ? 'Researched Account' : prev.industry,
          contactEmail: prev.contactEmail || list[0]?.email,
          discoveredEmails: list,
          contactPageUrl: prev.contactPageUrl || result.contactPageUrl,
          dossier: result.dossier,
          stage: prev.stage === 'new' ? 'researched' : prev.stage,
          sources: result.sources.length > 0 ? result.sources : prev.sources,
        };
      });
      setActiveTab('research');
      setStatusNotice({
        ok: true,
        text: `Researched ${targetLead.companyName} (${found.length} business ${found.length === 1 ? 'email' : 'emails'} found, ${(result.durationMs / 1000).toFixed(1)}s).`,
      });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Website research failed.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleAddCompanyWebsite = async (e: React.FormEvent, skipAutoResearch = false) => {
    e.preventDefault();
    const check = validatePublicWebsiteUrl(directUrlInput);
    if (!check.ok) {
      setStatusNotice({ ok: false, text: check.error });
      return;
    }
    const label = check.domain
      .split('.')[0]
      .replace(/[-_]/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());

    const existing = leads.find((l) => {
      const existingCheck = validatePublicWebsiteUrl(l.websiteUrl);
      return existingCheck.ok && existingCheck.domain === check.domain;
    });

    let target: SalesLead;
    if (existing) {
      target = existing;
      setSelectedLeadId(existing.id);
    } else {
      const now = new Date().toISOString();
      target = {
        id: `lead_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        companyName: label,
        websiteUrl: check.url,
        industry: 'Pending Research',
        location: offer.geography || 'Global',
        stage: 'new',
        fitScore: 80,
        buyingSignalSummary: 'Added directly for business email discovery and product-fit outreach.',
        notes: '',
        outreachSequence: [],
        discoveredEmails: [],
        emailHistory: [],
        sources: [],
        createdAt: now,
        updatedAt: now,
      };
      setLeads((prev) => [target, ...prev]);
      setSelectedLeadId(target.id);
    }

    setDirectUrlInput('');
    setActiveTab('research');
    if (!skipAutoResearch) {
      await handleResearchLead(target);
    } else {
      setStatusNotice({
        ok: true,
        text: `Added ${target.companyName} (${target.websiteUrl}). Click "Scan Emails" or "Research Site" to enrich.`,
      });
    }
  };

  const handleGenerateOutreach = async (targetLead: SalesLead) => {
    setRunningAction('outreach');
    setStatusNotice(null);
    try {
      const result = await callSalesApi({
        action: 'outreach',
        offer,
        lead: targetLead,
        tone,
      });
      const seq = result.outreachSequence ?? [];
      if (seq.length === 0) {
        throw new Error('Could not generate outreach sequence.');
      }
      updateLead(targetLead.id, (prev) => ({
        ...prev,
        outreachSequence: seq,
      }));
      const firstEmail = seq.find((t) => t.channel === 'email') ?? seq[0];
      if (firstEmail) {
        setSelectedTouchId(firstEmail.id);
        setComposeSubject(firstEmail.subject);
        setComposeBody(firstEmail.body);
      }
      setActiveTab('outreach');
      setStatusNotice({
        ok: true,
        text: `Drafted ${seq.length}-touch email & follow-up sequence explaining how ${offer.productName} helps ${targetLead.companyName}.`,
      });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Outreach generation failed.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleGenerateObjections = async (targetLead: SalesLead) => {
    setRunningAction('objections');
    setStatusNotice(null);
    try {
      const result = await callSalesApi({
        action: 'objections',
        offer,
        lead: targetLead,
        query: customObjectionInput.trim() || undefined,
      });
      const counters = result.objections ?? [];
      if (counters.length > 0) {
        updateLead(targetLead.id, (prev) => ({
          ...prev,
          dossier: prev.dossier
            ? { ...prev.dossier, objections: counters }
            : {
                summary: prev.buyingSignalSummary,
                goodPoints: [],
                gapsAndCons: [],
                buyingSignals: [],
                techAndPricingNotes: [],
                recommendedHook: '',
                objections: counters,
                sources: prev.sources,
                researchedAt: new Date().toISOString(),
              },
        }));
      }
      setCustomObjectionInput('');
      setStatusNotice({
        ok: true,
        text: `Prepared ${counters.length} objection counters for ${targetLead.companyName}.`,
      });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to generate objection counters.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleQualifyLead = async (targetLead: SalesLead) => {
    setRunningAction('qualify');
    setStatusNotice(null);
    try {
      const result = await callSalesApi({
        action: 'qualify',
        offer,
        lead: targetLead,
      });
      if (!result.qualification) {
        throw new Error('Deal qualification did not return a scorecard.');
      }
      const qual = result.qualification;
      updateLead(targetLead.id, (prev) => ({
        ...prev,
        qualification: qual,
        fitScore: prev.fitScore === 80 ? qual.overallScore : prev.fitScore,
      }));
      setStatusNotice({
        ok: true,
        text: `MEDDIC/BANT scorecard complete for ${targetLead.companyName}: ${qual.overallScore}/100 (${qual.verdict.replace('_', ' ')}).`,
      });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Qualification failed.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleGenerateProposal = async (targetLead: SalesLead, customScope?: string) => {
    setRunningAction('proposal');
    setStatusNotice(null);
    try {
      const result = await callSalesApi({
        action: 'proposal',
        offer,
        lead: targetLead,
        query: customScope,
      });
      if (!result.proposal) {
        throw new Error('Proposal generator did not return a structured document.');
      }
      const prop = result.proposal;
      updateLead(targetLead.id, (prev) => ({
        ...prev,
        proposal: prop,
      }));
      setStatusNotice({
        ok: true,
        text: `Built executive proposal, 3-tier pricing & Mutual Action Plan for ${targetLead.companyName}.`,
      });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Proposal generation failed.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleGenerateCallPlaybook = async (targetLead: SalesLead, callFocus?: string) => {
    setRunningAction('call_prep');
    setStatusNotice(null);
    try {
      const result = await callSalesApi({
        action: 'call_prep',
        offer,
        lead: targetLead,
        query: callFocus,
      });
      if (!result.callPlaybook) {
        throw new Error('Call playbook generator did not return a script.');
      }
      const playbook = result.callPlaybook;
      updateLead(targetLead.id, (prev) => ({
        ...prev,
        callPlaybook: playbook,
      }));
      setStatusNotice({
        ok: true,
        text: `Prepared SPIN/Challenger discovery & demo playbook for ${targetLead.companyName}.`,
      });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Call playbook generation failed.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleFullAccountPrep = async (targetLead: SalesLead) => {
    setRunningAction('full_prep');
    setStatusNotice({
      ok: true,
      text: `Step 1/3: Crawling ${targetLead.companyName} website & extracting business emails…`,
    });
    let enrichedLead = targetLead;
    try {
      const researchRes = await callSalesApi({
        action: 'research',
        offer,
        websiteUrl: targetLead.websiteUrl,
        lead: targetLead,
      });
      const found = researchRes.discoveredEmails ?? [];
      if (researchRes.dossier) {
        const mergedMap = new Map<string, DiscoveredBusinessEmail>();
        for (const e of found) mergedMap.set(e.email, e);
        for (const e of targetLead.discoveredEmails ?? []) {
          if (!mergedMap.has(e.email)) mergedMap.set(e.email, e);
        }
        const mergedEmails = Array.from(mergedMap.values());
        enrichedLead = {
          ...targetLead,
          industry:
            targetLead.industry === 'Pending Research' ? 'Researched Account' : targetLead.industry,
          contactEmail: targetLead.contactEmail || mergedEmails[0]?.email,
          discoveredEmails: mergedEmails,
          contactPageUrl: targetLead.contactPageUrl || researchRes.contactPageUrl,
          dossier: researchRes.dossier,
          stage: targetLead.stage === 'new' ? 'researched' : targetLead.stage,
          sources: researchRes.sources.length > 0 ? researchRes.sources : targetLead.sources,
        };
        updateLead(targetLead.id, () => enrichedLead);
      }

      setStatusNotice({
        ok: true,
        text: `Step 2/3: Running MEDDIC/BANT deal qualification for ${enrichedLead.companyName}…`,
      });
      const qualRes = await callSalesApi({
        action: 'qualify',
        offer,
        lead: enrichedLead,
      });
      if (qualRes.qualification) {
        enrichedLead = {
          ...enrichedLead,
          qualification: qualRes.qualification,
          fitScore:
            enrichedLead.fitScore === 80 ? qualRes.qualification.overallScore : enrichedLead.fitScore,
        };
        updateLead(targetLead.id, () => enrichedLead);
      }

      setStatusNotice({
        ok: true,
        text: `Step 3/3: Drafting personalized 5-touch outreach sequence for ${enrichedLead.companyName}…`,
      });
      const outreachRes = await callSalesApi({
        action: 'outreach',
        offer,
        lead: enrichedLead,
        tone,
      });
      const seq = outreachRes.outreachSequence ?? [];
      if (seq.length > 0) {
        enrichedLead = { ...enrichedLead, outreachSequence: seq };
        updateLead(targetLead.id, () => enrichedLead);
        const firstEmail = seq.find((t) => t.channel === 'email') ?? seq[0];
        if (firstEmail) {
          setSelectedTouchId(firstEmail.id);
          setComposeSubject(firstEmail.subject);
          setComposeBody(firstEmail.body);
        }
      }

      setStatusNotice({
        ok: true,
        text: `Full Account Prep complete for ${enrichedLead.companyName}: researched site, scored MEDDIC ${enrichedLead.qualification?.overallScore ?? '—'}/100, and drafted ${seq.length} touches.`,
      });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Full Account Prep interrupted.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleToggleMapStep = (leadId: string, stepIndex: number) => {
    updateLead(leadId, (prev) => {
      if (!prev.proposal) return prev;
      return {
        ...prev,
        proposal: {
          ...prev.proposal,
          mutualActionPlan: prev.proposal.mutualActionPlan.map((step, idx) =>
            idx === stepIndex ? { ...step, completed: !step.completed } : step,
          ),
        },
      };
    });
  };

  const handleLoadProposalEmailInComposer = (targetLead: SalesLead) => {
    if (!targetLead.proposal) return;
    setSelectedTouchId(null);
    setComposeTo(targetLead.contactEmail ?? '');
    setComposeSubject(targetLead.proposal.closingEmailSubject);
    setComposeBody(targetLead.proposal.closingEmailBody);
    setActiveTab('outreach');
    setStatusNotice({
      ok: true,
      text: `Loaded proposal delivery email for ${targetLead.companyName} into the Gmail composer.`,
    });
  };

  const handleSyncGmailReplies = async () => {
    if (!googleAccessToken) {
      if (onRequestGoogleSignIn) {
        await onRequestGoogleSignIn();
      }
      return;
    }
    setRunningAction('sync_gmail');
    setStatusNotice(null);
    try {
      const recentMessages = await fetchGmailMessages(googleAccessToken, 'newer_than:30d', 25);
      const matched = matchGmailMessagesToLeads(leads, recentMessages, userEmail);
      setLeads(matched.updatedLeads);
      setUnmatchedInbox(matched.unmatchedInboxMessages);
      if (matched.matchedLeadIds[0]) {
        setSelectedLeadId(matched.matchedLeadIds[0]);
      }
      setStatusNotice({
        ok: true,
        text:
          matched.newInboundCount > 0
            ? `Synced Gmail: found ${matched.newInboundCount} new prospect ${matched.newInboundCount === 1 ? 'reply' : 'replies'} across ${matched.matchedLeadIds.length} lead(s).`
            : `Synced ${recentMessages.length} recent Gmail messages. No new prospect replies yet (${matched.unmatchedInboxMessages.length} other inbox messages available below).`,
      });
    } catch (err) {
      if (err instanceof GoogleTasksAuthError) {
        onClearGoogleToken?.();
      }
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to sync Gmail inbox.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleAnalyzeReply = async (params: {
    lead: SalesLead | null;
    replyText: string;
    replySubject: string;
    replyFrom: string;
    threadSummary?: string;
  }) => {
    setRunningAction('analyze_reply');
    setStatusNotice(null);
    try {
      const result = await callSalesApi({
        action: 'analyze_reply',
        offer,
        lead: params.lead ?? undefined,
        replyText: params.replyText,
        replySubject: params.replySubject,
        replyFrom: params.replyFrom,
        threadSummary: params.threadSummary,
      });
      if (!result.replyAnalysis) {
        throw new Error('Reply analyzer did not return a structured assessment.');
      }
      if (params.lead) {
        const analysis = result.replyAnalysis;
        updateLead(params.lead.id, (prev) => ({
          ...prev,
          latestReplyAnalysis: analysis,
          hasUnreadReply: false,
        }));
      }
      setStatusNotice({
        ok: true,
        text: `Classified reply as "${result.replyAnalysis.intent.replace(/_/g, ' ')}" (${result.replyAnalysis.dealTemperature} deal) and drafted a closing response.`,
      });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Reply analysis failed.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleSyncImapReplies = async () => {
    setRunningAction('sync_imap');
    setStatusNotice(null);
    try {
      const idToken = await getFirebaseIdToken();
      const res = await fetch('/api/sales/mail/sync-replies', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({ maxMessages: 25 }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        messages?: GmailMessageSummary[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Unable to sync IMAP inbox.');
      }
      const recentMessages = Array.isArray(data.messages) ? data.messages : [];
      const matched = matchGmailMessagesToLeads(
        leads,
        recentMessages,
        mailStatus?.fromAddress ?? userEmail,
      );
      setLeads(matched.updatedLeads);
      setUnmatchedInbox(matched.unmatchedInboxMessages);
      if (matched.matchedLeadIds.length > 0 && !selectedLeadId) {
        setSelectedLeadId(matched.matchedLeadIds[0]);
      }
      setStatusNotice({
        ok: true,
        text:
          matched.newInboundCount > 0
            ? `Synced IMAP inbox: found ${matched.newInboundCount} new prospect ${matched.newInboundCount === 1 ? 'reply' : 'replies'} across ${matched.matchedLeadIds.length} lead(s).`
            : `Synced ${recentMessages.length} recent IMAP messages. No new prospect replies yet (${matched.unmatchedInboxMessages.length} other inbox messages available below).`,
      });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to sync IMAP inbox.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const activeMailTransportLabel =
    mailTransport === 'server_smtp'
      ? mailStatus?.configured
        ? mailStatus.providerLabel
        : 'Server Mail (SMTP / Brevo / Resend)'
      : 'Gmail';

  const handleConfirmSendGmail = async () => {
    if (!pendingSendItems || pendingSendItems.length === 0) return;

    const useServerMail =
      mailTransport === 'server_smtp' || (!googleAccessToken && Boolean(mailStatus?.configured));

    let token = googleAccessToken ?? null;
    if (!useServerMail) {
      if (!token && onRequestGoogleSignIn) {
        token = await onRequestGoogleSignIn();
      }
      if (!token) {
        setStatusNotice({
          ok: false,
          text: 'Connect Gmail or configure free Server Mail (SMTP_HOST/SMTP_USER/SMTP_PASS, BREVO_API_KEY, or RESEND_API_KEY in Settings → Secrets) before sending.',
        });
        setPendingSendItems(null);
        return;
      }
    } else if (!mailStatus?.configured) {
      setStatusNotice({
        ok: false,
        text: 'Server Mail is not configured yet. Add free SMTP (e.g. Brevo 300/day, Resend 100/day, or Gmail App Password) in Settings → Secrets, or switch transport to Gmail.',
      });
      setPendingSendItems(null);
      return;
    }

    setSendingGmail(true);
    setStatusNotice(null);
    let sentCount = 0;
    const errors: string[] = [];

    for (const item of pendingSendItems) {
      try {
        let messageId = '';
        let threadId = item.threadId;

        if (useServerMail) {
          const idToken = await getFirebaseIdToken();
          const res = await fetch('/api/sales/mail/send', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
            },
            body: JSON.stringify({
              to: item.to,
              subject: item.subject,
              body: item.body,
              senderName: customSenderProfile.senderName || offer.senderName || undefined,
              fromAddress: customSenderProfile.fromEmail || undefined,
              replyTo: customSenderProfile.replyToEmail || undefined,
              inReplyTo: item.inReplyTo,
            }),
          });
          const data = (await res.json().catch(() => ({}))) as {
            id?: string;
            messageId?: string;
            error?: string;
          };
          if (!res.ok) {
            throw new Error(data.error || 'Server mail send failed.');
          }
          messageId = data.id || data.messageId || `smtp_${Date.now()}`;
        } else {
          const sent = await sendGmailMessage(token!, {
            to: item.to,
            subject: item.subject,
            body: item.body,
            threadId: item.threadId,
            inReplyTo: item.inReplyTo,
          });
          messageId = sent.id;
          threadId = sent.threadId || item.threadId;
        }

        sentCount += 1;
        const now = new Date().toISOString();
        const logEntry: SalesEmailLogEntry = {
          id: `sent_${messageId || Date.now()}`,
          direction: 'outbound',
          from: (useServerMail ? mailStatus?.fromAddress : userEmail) || offer.senderName || 'Me',
          to: item.to,
          subject: item.subject,
          body: item.body,
          timestamp: now,
          gmailMessageId: messageId,
          gmailThreadId: threadId,
        };

        updateLead(item.leadId, (prev) => ({
          ...prev,
          contactEmail: prev.contactEmail || item.to,
          stage:
            item.threadId && prev.stage === 'replied'
              ? 'followup'
              : prev.stage === 'new' || prev.stage === 'researched'
                ? 'contacted'
                : prev.stage,
          nextFollowUpDate: prev.nextFollowUpDate || defaultFollowUpDate(3),
          lastGmailThreadId: threadId || prev.lastGmailThreadId,
          hasUnreadReply: false,
          emailHistory: [...(prev.emailHistory ?? []), logEntry],
          outreachSequence: prev.outreachSequence.map((t) =>
            t.id === item.touchId
              ? {
                  ...t,
                  subject: item.subject,
                  body: item.body,
                  sentAt: now,
                  gmailMessageId: messageId,
                  gmailThreadId: threadId,
                }
              : t,
          ),
        }));
      } catch (err) {
        if (err instanceof GoogleTasksAuthError) {
          onClearGoogleToken?.();
        }
        errors.push(`${item.companyName}: ${err instanceof Error ? err.message : 'Send failed'}`);
      }
    }

    setSendingGmail(false);
    setPendingSendItems(null);

    if (errors.length === 0) {
      setStatusNotice({
        ok: true,
        text: `Sent ${sentCount} ${sentCount === 1 ? 'email' : 'emails'} via ${activeMailTransportLabel} and logged to pipeline history.`,
      });
    } else {
      setStatusNotice({
        ok: false,
        text: `Sent ${sentCount}/${pendingSendItems.length}. Errors: ${errors.join(' · ')}`,
      });
    }
  };

  const handleImportInboxSenderAsLead = (msg: GmailMessageSummary) => {
    const senderEmail = extractSenderEmail(msg.from);
    const domain = senderEmail.split('@')[1] || '';
    const isGenericDomain = /^(gmail|yahoo|outlook|hotmail|icloud|protonmail)\./i.test(domain);
    const companyName = isGenericDomain
      ? (msg.from.split('<')[0]?.replace(/"/g, '').trim() || senderEmail)
      : domain.split('.')[0].replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    const websiteUrl = isGenericDomain ? 'https://example-prospect.com' : `https://${domain}`;
    const now = new Date().toISOString();

    const newLead: SalesLead = {
      id: `lead_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      companyName: companyName || 'Inbound Prospect',
      websiteUrl,
      industry: 'Inbound Inquiry',
      location: offer.geography || 'Global',
      stage: 'replied',
      fitScore: 85,
      contactEmail: senderEmail || undefined,
      discoveredEmails: senderEmail
        ? [{ email: senderEmail, sourceUrl: websiteUrl, sourceType: 'mailto', confidence: 'high' }]
        : [],
      buyingSignalSummary: `Inbound email: "${msg.subject}"`,
      notes: '',
      outreachSequence: [],
      emailHistory: [
        {
          id: `gmail_${msg.id}`,
          direction: 'inbound',
          from: msg.from,
          to: msg.to,
          subject: msg.subject,
          body: msg.bodyText || msg.snippet,
          snippet: msg.snippet,
          timestamp: msg.date ? new Date(msg.date).toISOString() : now,
          gmailMessageId: msg.id,
          gmailThreadId: msg.threadId,
          rfcMessageId: msg.rfcMessageId,
        },
      ],
      lastGmailThreadId: msg.threadId,
      hasUnreadReply: true,
      sources: [],
      createdAt: now,
      updatedAt: now,
    };

    setLeads((prev) => [newLead, ...prev]);
    setUnmatchedInbox((prev) => prev.filter((m) => m.id !== msg.id));
    setSelectedLeadId(newLead.id);
    setActiveTab('replies');
    setStatusNotice({
      ok: true,
      text: `Added ${newLead.companyName} (${senderEmail}) from Gmail to your pipeline.`,
    });
  };

  const handleScheduleFollowUp = (lead: SalesLead) => {
    const nextDate = lead.nextFollowUpDate || defaultFollowUpDate(3);
    updateLead(lead.id, (prev) => ({
      ...prev,
      nextFollowUpDate: nextDate,
      stage: prev.stage === 'new' || prev.stage === 'researched' ? 'followup' : prev.stage,
    }));
    if (onAddFollowUpAutomation) {
      onAddFollowUpAutomation({
        name: `Sales Follow-Up: ${lead.companyName}`,
        cadence: 'daily',
        scheduleLabel: `Follow-up due ${nextDate}`,
        prompt: `Prepare a concise follow-up email for ${lead.companyName} (${lead.websiteUrl}, email: ${lead.contactEmail || 'TBD'}) highlighting how ${offer.productName} helps solve: ${lead.dossier?.gapsAndCons.slice(0, 2).join('; ') || lead.buyingSignalSummary}.`,
      });
    }
    setStatusNotice({
      ok: true,
      text: `Scheduled follow-up for ${lead.companyName} on ${nextDate}.`,
    });
  };

  const handleExportCsv = () => {
    if (leads.length === 0) return;
    const csv = exportSalesLeadsToCsv(leads);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kova-sales-pipeline-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyText = (id: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const handleDeleteLead = (leadId: string) => {
    const remaining = leads.filter((l) => l.id !== leadId);
    setLeads(remaining);
    if (selectedLeadId === leadId) {
      setSelectedLeadId(remaining[0]?.id ?? null);
    }
  };

  const handleRequestSendSingle = () => {
    if (!selectedLead) return;
    const to = sanitizeEmailAddress(composeTo || selectedLead.contactEmail);
    if (!to) {
      setStatusNotice({
        ok: false,
        text: 'Enter or discover a valid business email address before sending.',
      });
      return;
    }
    if (!composeSubject.trim() || !composeBody.trim()) {
      setStatusNotice({
        ok: false,
        text: 'Both email subject and body are required before sending.',
      });
      return;
    }
    setPendingSendItems([
      {
        leadId: selectedLead.id,
        companyName: selectedLead.companyName,
        to,
        subject: composeSubject.trim(),
        body: composeBody.trim(),
        touchId: selectedTouchId ?? undefined,
      },
    ]);
  };

  const activeTouch: SalesOutreachTouch | null =
    selectedLead?.outreachSequence.find((t) => t.id === selectedTouchId) ?? null;

  const activeStage = getSalesStageForTab(activeTab);
  const activeTabMeta = getSalesTabMeta(activeTab);

  const handleSelectStage = (stageId: SalesStageId) => {
    const stageGroup = SALES_WORKFLOW_STAGES.find((s) => s.id === stageId);
    if (!stageGroup || stageGroup.tabs.length === 0) return;
    const remembered = lastTabByStageRef.current[stageId];
    const validRemembered = remembered && stageGroup.tabs.some((t) => t.id === remembered);
    setActiveTab(validRemembered ? remembered : stageGroup.tabs[0].id);
  };

  const handleSelectStatFilter = (nextStat: PipelineStatFilter) => {
    if (nextStat === 'all') {
      setStatFilter('all');
      setStageFilter('all');
      return;
    }
    setStatFilter((prev) => {
      const toggled = prev === nextStat ? 'all' : nextStat;
      if (toggled !== 'all') {
        setStageFilter('all');
      }
      return toggled;
    });
  };

  const pipelineKpis: Array<{
    id: PipelineStatFilter;
    label: string;
    value: number;
    accentClass: string;
    activeClass: string;
    hint: string;
  }> = [
    {
      id: 'all',
      label: 'Leads',
      value: metrics.total,
      accentClass: 'text-zinc-900 dark:text-zinc-100',
      activeClass: 'bg-zinc-900/5 dark:bg-white/[0.08] ring-1 ring-inset ring-zinc-300 dark:ring-white/[0.18]',
      hint: 'Show all leads in pipeline',
    },
    {
      id: 'has_email',
      label: 'Emails',
      value: metrics.emailsFound,
      accentClass: 'text-[#1D4ED8] dark:text-[#60A5FA]',
      activeClass: 'bg-blue-500/10 ring-1 ring-inset ring-blue-500/35',
      hint: 'Filter to leads with verified email addresses',
    },
    {
      id: 'replied',
      label: 'Replies',
      value: metrics.replied,
      accentClass: 'text-amber-600 dark:text-amber-400',
      activeClass: 'bg-amber-500/10 ring-1 ring-inset ring-amber-500/35',
      hint: 'Filter to leads that have replied',
    },
    {
      id: 'deals',
      label: 'Deals',
      value: metrics.hotDeals,
      accentClass: 'text-emerald-600 dark:text-emerald-400',
      activeClass: 'bg-emerald-500/10 ring-1 ring-inset ring-emerald-500/35',
      hint: 'Filter to qualified or high-fit deals',
    },
  ];

  const hasActiveLeadFilters =
    statFilter !== 'all' || stageFilter !== 'all' || searchFilter.trim().length > 0;

  return (
    <div className="h-full flex flex-col lg:flex-row min-h-0 bg-[#FAFAFA] dark:bg-[#111114]">
      {/* Left Rail: Interactive Pipeline Menu, Collapsible Discovery, Lead Queue */}
      {pipelineOpen && (
        <aside
          id="sales-pipeline-sidebar"
          className="w-full lg:w-[312px] max-h-[46vh] lg:max-h-none shrink-0 flex flex-col min-h-0 border-b lg:border-b-0 lg:border-r border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#16161B]"
        >
          {/* Interactive Pipeline Filter Bar */}
          <div
            role="group"
            aria-label="Filter pipeline by metric"
            className="p-2 border-b border-zinc-200/80 dark:border-white/[0.08] grid grid-cols-4 gap-1"
          >
            {pipelineKpis.map((item) => {
              const active = statFilter === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  title={item.hint}
                  onClick={() => handleSelectStatFilter(item.id)}
                  className={`py-1.5 px-1 rounded-lg text-center transition-all cursor-pointer ${
                    active
                      ? item.activeClass
                      : 'hover:bg-zinc-100/80 dark:hover:bg-white/[0.05]'
                  }`}
                >
                  <div className={`text-sm font-bold font-mono tabular-nums leading-tight ${item.accentClass}`}>
                    {item.value}
                  </div>
                  <div
                    className={`text-[11px] leading-tight mt-0.5 ${
                      active
                        ? 'font-semibold text-zinc-900 dark:text-zinc-100'
                        : 'text-zinc-500 dark:text-zinc-400'
                    }`}
                  >
                    {item.label}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Weighted Revenue Forecast Strip (when priced deals exist) */}
          {forecast.pricedDealCount > 0 && (
            <div className="px-3.5 py-1.5 border-b border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/80 dark:bg-white/[0.02] flex items-center justify-between gap-2 text-[11px]">
              <div className="min-w-0 truncate">
                <span className="text-zinc-500 dark:text-zinc-400">Pipeline </span>
                <span className="font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                  {forecast.currency}
                  {forecast.totalPipelineValue.toLocaleString()}
                </span>
              </div>
              <div className="min-w-0 truncate">
                <span className="text-zinc-500 dark:text-zinc-400">Weighted </span>
                <span className="font-mono font-semibold tabular-nums text-[#1D4ED8] dark:text-[#60A5FA]">
                  {forecast.currency}
                  {forecast.weightedForecastValue.toLocaleString()}
                </span>
              </div>
              {forecast.closedWonValue > 0 && (
                <div className="min-w-0 truncate">
                  <span className="text-zinc-500 dark:text-zinc-400">Won </span>
                  <span className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {forecast.currency}
                    {forecast.closedWonValue.toLocaleString()}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Search, Stage Filter, Discovery Toggle & Export */}
          <div className="px-3 py-2 border-b border-zinc-200/80 dark:border-white/[0.08] space-y-2">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Search
                  className="w-3 h-3 text-zinc-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  aria-label="Filter pipeline leads"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Search leads…"
                  className="w-full pl-6 pr-2 py-1 text-xs rounded-md border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-[#111114] text-zinc-800 dark:text-zinc-200 focus:outline-none focus:border-blue-500"
                />
              </div>
              <select
                aria-label="Filter by CRM stage"
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value as 'all' | SalesStage)}
                className="px-1.5 py-1 text-[11px] rounded-md border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#111114] text-zinc-700 dark:text-zinc-200"
              >
                <option value="all">All Stages</option>
                {SALES_STAGES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={leads.length === 0}
                onClick={handleExportCsv}
                title="Export CRM pipeline & discovered emails to CSV"
                aria-label="Export CSV"
                className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white disabled:opacity-40 rounded-md border border-zinc-200 dark:border-white/[0.1] cursor-pointer shrink-0"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                aria-expanded={discoveryOpen}
                onClick={() => setDiscoveryOpen((v) => !v)}
                className={`flex-1 inline-flex items-center justify-between gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer ${
                  discoveryOpen
                    ? 'border-blue-500/40 bg-blue-500/10 text-[#1D4ED8] dark:text-[#60A5FA]'
                    : 'border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-white/[0.05]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Plus className="w-3 h-3" aria-hidden="true" />
                  Find Companies &amp; Add URL
                </span>
                {discoveryOpen ? (
                  <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
              </button>
              {hasActiveLeadFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setStatFilter('all');
                    setStageFilter('all');
                    setSearchFilter('');
                  }}
                  className="px-2 py-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 rounded-md hover:bg-zinc-100 dark:hover:bg-white/[0.06] cursor-pointer whitespace-nowrap"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          {/* Collapsible Discovery & Add Website Drawer */}
          {discoveryOpen && (
            <div className="p-3 border-b border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#111114]/70 space-y-2.5">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  <label htmlFor="sales-industry-select" className="inline-flex items-center gap-0.5">
                    <span>Industry Playbook</span>
                    <DetailHint
                      title="Target Industry Playbook"
                      detail={
                        activeIndustry.id !== 'any'
                          ? `Target buyers: ${activeIndustry.targetPersonas}. Pick an industry or choose Custom to search any business niche.`
                          : 'Choose an industry preset or keep Custom to search for companies and crawl verified contact emails.'
                      }
                    />
                  </label>
                  <select
                    aria-label="Number of leads to discover"
                    value={prospectCount}
                    onChange={(e) => setProspectCount(Number(e.target.value))}
                    className="text-[11px] font-mono bg-white dark:bg-[#16161B] border border-zinc-200 dark:border-white/[0.1] rounded px-1.5 py-0.5 text-zinc-700 dark:text-zinc-200"
                  >
                    <option value={3}>3 leads</option>
                    <option value={5}>5 leads</option>
                    <option value={8}>8 leads</option>
                  </select>
                </div>
                <select
                  id="sales-industry-select"
                  value={selectedIndustryId}
                  onChange={(e) => handleSelectIndustry(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-white/[0.1] bg-white dark:bg-[#16161B] text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                >
                  {INDUSTRY_SALES_PLAYBOOKS.map((ind) => (
                    <option key={ind.id} value={ind.id}>
                      {ind.label}
                    </option>
                  ))}
                </select>
                <div className="flex gap-1.5 pt-0.5">
                  <input
                    id="sales-prospect-query"
                    aria-label="Find companies and business emails query"
                    type="text"
                    value={prospectQuery}
                    onChange={(e) => setProspectQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleFindRealLeads();
                      }
                    }}
                    placeholder="Describe target businesses, industry & region…"
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-white/[0.1] bg-white dark:bg-[#16161B] text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    disabled={runningAction !== null}
                    onClick={() => void handleFindRealLeads()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {runningAction === 'prospect' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Search className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    Find
                  </button>
                </div>
              </div>

              <form onSubmit={(e) => void handleAddCompanyWebsite(e, false)} className="space-y-1.5">
                <label
                  htmlFor="sales-direct-url-input"
                  className="inline-flex items-center gap-0.5 text-xs font-medium text-zinc-700 dark:text-zinc-300"
                >
                  <span>Add Company Website</span>
                  <DetailHint
                    title="Crawl Emails + Research"
                    detail="Paste any company URL. Click Add to queue it immediately, or Scan to crawl its public pages for emails and generate a fit brief."
                  />
                </label>
                <div className="flex gap-1.5">
                  <input
                    ref={directUrlRef}
                    id="sales-direct-url-input"
                    type="text"
                    value={directUrlInput}
                    onChange={(e) => setDirectUrlInput(e.target.value)}
                    placeholder="https://company.com"
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-zinc-300 dark:border-white/[0.1] bg-white dark:bg-[#16161B] text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    disabled={runningAction !== null || !directUrlInput.trim()}
                    onClick={(e) => void handleAddCompanyWebsite(e, true)}
                    title="Add to pipeline without waiting for research"
                    className="px-2 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-300 dark:border-white/[0.1] hover:bg-zinc-100 dark:hover:bg-white/[0.06] disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Add
                  </button>
                  <button
                    type="submit"
                    disabled={runningAction !== null || !directUrlInput.trim()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {runningAction === 'research' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    Scan
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Pipeline List */}
          <div className="flex-1 overflow-y-auto divide-y divide-zinc-100 dark:divide-white/[0.06]">
            {filteredLeads.length === 0 ? (
              <div className="p-5 text-center space-y-2.5">
                <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  {leads.length > 0 && hasActiveLeadFilters
                    ? 'No leads match this filter'
                    : 'No companies in your pipeline yet'}
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                  {leads.length > 0 && hasActiveLeadFilters
                    ? 'Switch back to All Leads or clear your search query to view the full pipeline.'
                    : 'Open Find Companies & Add URL above, or configure Step 1 (My Product) first.'}
                </p>
                {leads.length > 0 && hasActiveLeadFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setStatFilter('all');
                      setStageFilter('all');
                      setSearchFilter('');
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] bg-blue-500/10 hover:bg-blue-500/15 rounded-lg cursor-pointer"
                  >
                    Show all {leads.length} leads
                  </button>
                )}
              </div>
            ) : (
              filteredLeads.map((lead) => {
                const isSelected = lead.id === selectedLead?.id;
                return (
                  <div
                    key={lead.id}
                    className={`group px-3.5 py-2.5 flex items-start justify-between gap-2 transition-colors border-l-2 ${
                      isSelected
                        ? 'border-l-[#1D4ED8] dark:border-l-[#60A5FA] bg-[#1D4ED8]/[0.07] dark:bg-[#3B82F6]/15'
                        : 'border-l-transparent hover:bg-zinc-50 dark:hover:bg-white/[0.03]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedLeadId(lead.id);
                        if (activeTab === 'offer') setActiveTab('research');
                      }}
                      className="flex-1 min-w-0 text-left space-y-0.5 cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                          {lead.companyName}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 shrink-0">
                          {lead.fitScore}%
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-zinc-600 dark:text-zinc-400 truncate">
                        {lead.contactEmail || 'No email found yet'}
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                        <span className={`font-medium ${stageTextClass(lead.stage)}`}>
                          {SALES_STAGES.find((s) => s.id === lead.stage)?.label ?? lead.stage}
                        </span>
                        {lead.hasUnreadReply && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                              New Reply
                            </span>
                          </>
                        )}
                        {lead.latestReplyAnalysis?.intent === 'hot_deal' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                              Hot Deal
                            </span>
                          </>
                        )}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteLead(lead.id)}
                      aria-label={`Delete ${lead.companyName}`}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 text-zinc-400 hover:text-red-600 dark:hover:text-red-400 rounded cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* Right Main Revenue Workspace */}
      <section className="flex-1 min-w-0 min-h-0 flex flex-col">
        {/* Clean 2-Row Stage & Step Toolbar */}
        <div className="px-4 sm:px-5 py-2 border-b border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#16161B] space-y-2 shrink-0">
          {/* Row 1: Pipeline Toggle + 4 Primary Stages + Mail Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <button
                type="button"
                aria-expanded={pipelineOpen}
                aria-controls="sales-pipeline-sidebar"
                onClick={() => setPipelineOpen((v) => !v)}
                title={pipelineOpen ? 'Collapse lead pipeline sidebar' : 'Show lead pipeline sidebar'}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-white/[0.1] hover:bg-zinc-100 dark:hover:bg-white/[0.06] rounded-lg cursor-pointer whitespace-nowrap shrink-0"
              >
                {pipelineOpen ? (
                  <PanelLeftClose className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
                ) : (
                  <PanelLeftOpen className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                )}
                <span>Pipeline</span>
                <span className="font-mono tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400">
                  {metrics.total}
                </span>
              </button>

              <div
                role="tablist"
                aria-label="Sales workflow stages"
                className="flex flex-wrap items-center gap-0.5 p-0.5 bg-zinc-100 dark:bg-white/[0.05] rounded-lg"
              >
                {SALES_WORKFLOW_STAGES.map((stage) => {
                  const stageActive = activeStage.id === stage.id;
                  return (
                    <button
                      key={stage.id}
                      type="button"
                      role="tab"
                      aria-selected={stageActive}
                      title={stage.detail}
                      onClick={() => handleSelectStage(stage.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        stageActive
                          ? 'bg-white dark:bg-[#222229] text-zinc-900 dark:text-zinc-100 shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                      }`}
                    >
                      <span>{stage.shortLabel}</span>
                      {stage.id === 'close' && metrics.replied > 0 && (
                        <span className="font-mono text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                          {metrics.replied}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <SalesSenderControl
                mailStatus={mailStatus}
                mailTransport={mailTransport}
                gmailConnected={Boolean(googleAccessToken)}
                userEmail={userEmail}
                refreshing={refreshingMailStatus}
                onSelectTransport={setMailTransport}
                onRefreshStatus={() => fetchMailStatus(true)}
                onOpenAutopilot={() => setActiveTab('autopilot')}
                onOpenCustomDomainSetup={() => setCustomDomainModalOpen(true)}
                onRequestGoogleSignIn={onRequestGoogleSignIn}
              />
              {mailStatus?.imapConfigured && (
                <button
                  type="button"
                  disabled={runningAction === 'sync_imap'}
                  onClick={() => void handleSyncImapReplies()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-white/[0.1] hover:bg-zinc-50 dark:hover:bg-white/[0.06] disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                >
                  {runningAction === 'sync_imap' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Inbox className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                  )}
                  Sync IMAP
                </button>
              )}
              {googleAccessToken ? (
                <button
                  type="button"
                  disabled={runningAction === 'sync_gmail'}
                  onClick={() => void handleSyncGmailReplies()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-white/[0.1] hover:bg-zinc-50 dark:hover:bg-white/[0.06] disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                >
                  {runningAction === 'sync_gmail' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Inbox className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  )}
                  Sync Gmail
                </button>
              ) : (
                !mailStatus?.configured &&
                onRequestGoogleSignIn && (
                  <div className="w-[144px] shrink-0">
                    <GoogleSignInButton
                      compact
                      label="Connect Gmail"
                      onClick={() => void onRequestGoogleSignIn()}
                    />
                  </div>
                )
              )}
            </div>
          </div>

          {/* Row 2: Active Stage Sub-Steps + Current Step Hint + Active Lead Indicator */}
          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-zinc-100 dark:border-white/[0.06]">
            <div className="flex items-center gap-1.5 min-w-0">
              <div
                role="tablist"
                aria-label={`${activeStage.shortLabel} views`}
                className="flex items-center gap-1 overflow-x-auto no-scrollbar"
              >
                {activeStage.tabs.map((tab) => {
                  const active = activeTab === tab.id;
                  const displayLabel =
                    tab.id === 'replies' && metrics.replied > 0
                      ? `${tab.step}. ${tab.label} (${metrics.replied})`
                      : `${tab.step}. ${tab.label}`;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      title={tab.detail}
                      onClick={() => setActiveTab(tab.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#1D4ED8] text-white dark:bg-[#2563EB] dark:text-white shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      {displayLabel}
                    </button>
                  );
                })}
              </div>
              <div className="shrink-0">
                <DetailHint
                  title={`Step ${activeTabMeta.step}: ${activeTabMeta.label}`}
                  detail={activeTabMeta.detail}
                />
              </div>
            </div>

            {selectedLead && (
              <button
                type="button"
                onClick={() => {
                  if (!pipelineOpen) {
                    setPipelineOpen(true);
                  } else {
                    setActiveTab('research');
                  }
                }}
                title={
                  pipelineOpen
                    ? `Inspect ${selectedLead.companyName} dossier`
                    : 'Open pipeline sidebar'
                }
                className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 truncate max-w-[320px] cursor-pointer"
              >
                <span className="font-medium text-zinc-700 dark:text-zinc-300 truncate">
                  {selectedLead.companyName}
                </span>
                {selectedLead.contactEmail && (
                  <span className="font-mono truncate">· {selectedLead.contactEmail}</span>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Firebase Unauthorized Domain Actionable Notice */}
        {authDomainIssue?.isUnauthorizedDomain && (
          <div
            role="alert"
            className="px-4 sm:px-6 py-2 border-b border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-950 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3 shrink-0"
          >
            <div className="leading-snug">
              <strong className="font-semibold">Authorize domain for Gmail Sign-In:</strong>{' '}
              {authDomainIssue.message}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {authDomainIssue.hostname && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(authDomainIssue.hostname!);
                    setDomainCopied(true);
                    setTimeout(() => setDomainCopied(false), 1800);
                  }}
                  className="px-2.5 py-1 text-[11px] font-medium border border-amber-400/70 dark:border-amber-700 rounded-md hover:bg-amber-100 dark:hover:bg-amber-900/40 cursor-pointer whitespace-nowrap"
                >
                  {domainCopied ? 'Copied' : `Copy ${authDomainIssue.hostname}`}
                </button>
              )}
              {authDomainIssue.consoleUrl && (
                <a
                  href={authDomainIssue.consoleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-md whitespace-nowrap"
                >
                  Open Firebase Settings
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        )}

        {/* Status Notice */}
        {statusNotice && (
          <div
            role="status"
            className={`px-4 sm:px-5 py-1.5 border-b text-xs flex items-center justify-between gap-3 shrink-0 ${
              statusNotice.ok
                ? 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-200'
                : 'bg-red-50/80 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-900 dark:text-red-200'
            }`}
          >
            <span className="leading-snug line-clamp-2">{statusNotice.text}</span>
            <div className="flex items-center gap-2 shrink-0">
              {!statusNotice.ok && /app\.brevo\.com\/security\/authorised_ips/i.test(statusNotice.text) && (
                <a
                  href="https://app.brevo.com/security/authorised_ips"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-red-600 hover:bg-red-700 text-white rounded-md whitespace-nowrap"
                >
                  Fix in Brevo Security
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              )}
              <button
                type="button"
                onClick={() => setStatusNotice(null)}
                aria-label="Dismiss notification"
                className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Scrollable Workspace Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-5 space-y-5">
          {/* Today's Priority Sales Actions */}
          {nextActions.length > 0 &&
            activeTab !== 'offer' &&
            activeTab !== 'growth_sales' &&
            activeTab !== 'crm_crew' &&
            activeTab !== 'channels_ops' && (
            <div className="max-w-5xl rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#16161B]">
              <div className="px-4 py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    aria-expanded={showActionDesk}
                    onClick={() => setShowActionDesk((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-left cursor-pointer"
                  >
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                      Priority Queue
                    </span>
                    <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                      ({nextActions.length})
                    </span>
                  </button>
                  <DetailHint
                    title="Today's Priority Sales Actions"
                    detail="Ranked next actions for your pipeline based on verified emails, replies, and deal qualification readiness. Hover any item's * for details."
                  />
                </div>
                <button
                  type="button"
                  aria-expanded={showActionDesk}
                  aria-label={showActionDesk ? 'Collapse priority queue' : 'Expand priority queue'}
                  onClick={() => setShowActionDesk((v) => !v)}
                  className="p-0.5 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                >
                  {showActionDesk ? (
                    <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
              {showActionDesk && (
                <div className="border-t border-zinc-100 dark:border-white/[0.06] divide-y divide-zinc-100 dark:divide-white/[0.06]">
                  {nextActions.slice(0, 3).map((act) => (
                    <div
                      key={act.id}
                      className="px-4 py-2 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span
                          className={`font-mono text-[10px] font-semibold uppercase shrink-0 ${
                            act.priority === 'urgent'
                              ? 'text-red-600 dark:text-red-400'
                              : act.priority === 'high'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-zinc-500 dark:text-zinc-400'
                          }`}
                        >
                          {act.priority}
                        </span>
                        <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                          {act.title}
                        </span>
                        <DetailHint title={act.title} detail={act.detail} />
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedLeadId(act.leadId);
                          setActiveTab(act.targetTab);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Open
                        <ArrowRight className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'growth_sales' && (
            <BharatBazaroGrowthPanel
              store={growthStore}
              profile={growthProfile}
              runs={growthRuns}
              userId={userId}
              userEmail={userEmail}
              isOwnerAccount={Boolean(mailStatus?.callerAuthorized)}
              runningDaily={runningDailyGrowth}
              savingProfile={savingGrowthProfile}
              existingLeads={leads}
              senderName={offer.senderName || growthProfile.brandName}
              onUpdateStore={setGrowthStore}
              onChangeProfile={setGrowthProfile}
              onSaveProfile={handleSaveGrowthProfile}
              onRunDailyNow={() => handleRunDailyGrowthNow('manual')}
              onDeleteRun={handleDeleteGrowthRun}
              onOpenCustomMailModal={() => setCustomDomainModalOpen(true)}
              onImportD2CLeads={handleImportD2CLeads}
              onNotify={(notice) => setStatusNotice(notice)}
            />
          )}

          {activeTab === 'crm_crew' && (
            <SalesCrmCrewPanel
              leads={leads}
              selectedLead={selectedLead}
              offer={offer}
              llmConfig={llmConfig}
              osStore={osStore}
              onUpdateOsStore={setOsStore}
              onSelectLead={setSelectedLeadId}
              onUpdateLeadStage={handleUpdateLeadStage}
              onUpdateLeadDealValue={handleUpdateLeadDealValue}
              onLoadDraftInComposer={handleLoadDraftInComposer}
              onRecordMeterEvent={handleRecordMeterEvent}
            />
          )}

          {activeTab === 'channels_ops' && (
            <SalesChannelsOpsPanel
              leads={leads}
              selectedLead={selectedLead}
              offer={offer}
              osStore={osStore}
              onUpdateOsStore={setOsStore}
              onUpdateLeadStage={handleUpdateLeadStage}
              onRecordMeterEvent={handleRecordMeterEvent}
            />
          )}

          {activeTab === 'offer' && (
            <SalesOfferPanel
              offer={offer}
              analyzingSite={runningAction === 'analyze_my_site'}
              onChangeOffer={setOffer}
              onAnalyzeSite={handleAnalyzeMySite}
            />
          )}

          {activeTab === 'market_research' && (
            <SalesResearchLabPanel
              llmConfig={llmConfig}
              offer={offer}
              existingLeads={leads}
              userEmail={userEmail}
              gmailConnected={Boolean(googleAccessToken)}
              serverMailConfigured={Boolean(mailStatus?.configured)}
              serverMailLabel={mailStatus?.providerLabel}
              serverMailFromAddress={mailStatus?.fromAddress ?? undefined}
              isOwnerAccount={Boolean(mailStatus?.callerAuthorized)}
              onSendViaGmail={
                googleAccessToken
                  ? async ({ to, subject, body }) => {
                      try {
                        const sent = await sendGmailMessage(googleAccessToken, {
                          to,
                          subject,
                          body,
                        });
                        return { ok: true, id: sent.id };
                      } catch (err) {
                        return {
                          ok: false,
                          error: err instanceof Error ? err.message : 'Gmail send failed.',
                        };
                      }
                    }
                  : undefined
              }
              onApplyBharatBazaroOffer={(nextOffer) => setOffer(nextOffer)}
              onNotify={(notice) => setStatusNotice(notice)}
              onImportResearchedCompanies={(items) => {
                const nowIso = new Date().toISOString();
                setLeads((prev) => {
                  const next = [...prev];
                  for (const entry of items) {
                    const c = entry.company;
                    const normDomain = c.domain.toLowerCase().replace(/^www\./, '');
                    const existingIdx = next.findIndex((lead) => {
                      if (
                        entry.selectedEmail &&
                        lead.contactEmail?.toLowerCase() === entry.selectedEmail.toLowerCase()
                      ) {
                        return true;
                      }
                      try {
                        return (
                          new URL(lead.websiteUrl).hostname.toLowerCase().replace(/^www\./, '') ===
                          normDomain
                        );
                      } catch {
                        return false;
                      }
                    });

                    const discoveredEmails: DiscoveredBusinessEmail[] = c.allEmails.map((em) => ({
                      email: em.email,
                      sourceUrl: em.sourceUrl,
                      sourceType: em.source,
                      label: em.roleLabel,
                      confidence: em.domainMatch ? 'high' : 'medium',
                    }));

                    const newTouch: SalesOutreachTouch = {
                      id: `res_touch_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                      channel: 'email',
                      label: 'Market Research Partnership Pitch',
                      dayOffset: 0,
                      subject: entry.subject,
                      body: entry.body,
                      sentAt: entry.sent ? nowIso : undefined,
                      gmailMessageId: entry.messageId,
                    };

                    const newLog: SalesEmailLogEntry | null = entry.sent
                      ? {
                          id: `res_log_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                          direction: 'outbound',
                          from: mailStatus?.fromAddress || userEmail || offer.senderName || 'Sales Agent',
                          to: entry.selectedEmail,
                          subject: entry.subject,
                          body: entry.body,
                          snippet: entry.body.slice(0, 140),
                          timestamp: nowIso,
                          rfcMessageId: entry.messageId,
                        }
                      : null;

                    if (existingIdx >= 0) {
                      const curr = next[existingIdx];
                      next[existingIdx] = {
                        ...curr,
                        contactEmail: entry.selectedEmail || curr.contactEmail,
                        contactRole: c.idealContactRole || curr.contactRole,
                        contactPageUrl: c.contactPageUrl || curr.contactPageUrl,
                        discoveredEmails:
                          discoveredEmails.length > 0 ? discoveredEmails : curr.discoveredEmails,
                        stage:
                          entry.sent && (curr.stage === 'new' || curr.stage === 'researched')
                            ? 'contacted'
                            : curr.stage,
                        fitScore: Math.max(curr.fitScore, c.fitScore),
                        outreachSequence: [newTouch, ...curr.outreachSequence].slice(0, 12),
                        emailHistory: newLog
                          ? [newLog, ...(curr.emailHistory ?? [])].slice(0, 40)
                          : curr.emailHistory,
                        updatedAt: nowIso,
                      };
                    } else {
                      const created: SalesLead = {
                        id: `lead_res_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                        companyName: c.companyName,
                        websiteUrl: c.websiteUrl,
                        industry: c.category || 'E-commerce / D2C Brand',
                        location: 'India',
                        stage: entry.sent ? 'contacted' : 'researched',
                        fitScore: c.fitScore,
                        contactRole: c.idealContactRole,
                        contactEmail: entry.selectedEmail || undefined,
                        contactPageUrl: c.contactPageUrl,
                        discoveredEmails,
                        buyingSignalSummary: `${c.heroProducts.join(', ')} — ${c.whyTarget}`,
                        notes: `Market Research Target (${c.fitTier}): ${c.partnershipAngle}`,
                        outreachSequence: [newTouch],
                        emailHistory: newLog ? [newLog] : [],
                        sources: [{ title: c.companyName, uri: c.websiteUrl }],
                        createdAt: nowIso,
                        updatedAt: nowIso,
                      };
                      next.unshift(created);
                    }
                  }
                  return next;
                });
              }}
            />
          )}

          {activeTab === 'autopilot' && (
            <SalesAutopilotPanel
              llmConfig={llmConfig}
              offer={offer}
              existingLeads={leads}
              userEmail={userEmail}
              gmailConnected={Boolean(googleAccessToken)}
              isOwnerAccount={Boolean(mailStatus?.callerAuthorized)}
              onSendViaGmail={
                googleAccessToken
                  ? async ({ to, subject, body, inReplyTo }) => {
                      try {
                        const sent = await sendGmailMessage(googleAccessToken, {
                          to,
                          subject,
                          body,
                          inReplyTo,
                        });
                        return { ok: true, id: sent.id };
                      } catch (err) {
                        return {
                          ok: false,
                          error: err instanceof Error ? err.message : 'Gmail send failed.',
                        };
                      }
                    }
                  : undefined
              }
              onFetchRecentGmailMessages={
                googleAccessToken
                  ? async () => fetchGmailMessages(googleAccessToken, 'newer_than:14d', 20)
                  : undefined
              }
              onOpenCustomMailModal={() => setCustomDomainModalOpen(true)}
              onApplyAutonomousCycleToCrm={(cycle: AutonomousCycleResult) => {
                const nowIso = new Date().toISOString();
                setLeads((prev) => {
                  const next = [...prev];

                  for (const reply of cycle.processedReplies) {
                    const emailLower = reply.fromEmail.toLowerCase();
                    const idx = next.findIndex(
                      (l) =>
                        l.id === reply.matchedLeadId ||
                        l.contactEmail?.toLowerCase() === emailLower,
                    );

                    const assetLines: string[] = [];
                    if (reply.classification.assets.productUrls.length > 0) {
                      assetLines.push(`Products: ${reply.classification.assets.productUrls.join(', ')}`);
                    }
                    if (reply.classification.assets.couponCodes.length > 0) {
                      assetLines.push(`Coupon: ${reply.classification.assets.couponCodes.join(', ')}`);
                    }
                    if (reply.classification.assets.commissionRates.length > 0) {
                      assetLines.push(`Commission: ${reply.classification.assets.commissionRates.join(', ')}`);
                    }
                    const assetNote = assetLines.length > 0 ? `[D2C Assets] ${assetLines.join(' | ')}` : '';

                    const inboundEntry: SalesEmailLogEntry = {
                      id: `auto_in_${reply.messageId}`,
                      direction: 'inbound',
                      from: reply.fromDisplay || reply.fromEmail,
                      to: mailStatus?.fromAddress || userEmail || 'inbox',
                      subject: reply.subject,
                      body: reply.snippet,
                      snippet: reply.snippet,
                      timestamp: reply.receivedAt || nowIso,
                    };

                    const outboundEntry: SalesEmailLogEntry | null =
                      reply.sentMessageId && reply.replyBody
                        ? {
                            id: `auto_out_${reply.messageId}`,
                            direction: 'outbound',
                            from: mailStatus?.fromAddress || userEmail || offer.senderName || 'Sales Agent',
                            to: reply.fromEmail,
                            subject: reply.replySubject || `Re: ${reply.subject}`,
                            body: reply.replyBody,
                            snippet: reply.replyBody.slice(0, 140),
                            timestamp: nowIso,
                            rfcMessageId: reply.sentMessageId,
                          }
                        : null;

                    const replyAnalysis = {
                      intent: reply.classification.crmIntent,
                      confidence: reply.classification.confidence,
                      dealTemperature: reply.classification.dealTemperature,
                      summary: reply.classification.summary,
                      buyerNeeds: assetLines,
                      recommendedStage: reply.classification.recommendedStage,
                      nextBestAction: reply.classification.nextBestAction,
                      suggestedSubject: reply.replySubject || `Re: ${reply.subject}`,
                      suggestedReplyBody: reply.replyBody || '',
                      analyzedAt: nowIso,
                    };

                    if (idx >= 0) {
                      const curr = next[idx];
                      const existingHistory = curr.emailHistory ?? [];
                      const dedupedHistory = [
                        ...(outboundEntry ? [outboundEntry] : []),
                        ...(existingHistory.some((h) => h.id === inboundEntry.id) ? [] : [inboundEntry]),
                        ...existingHistory,
                      ].slice(0, 40);

                      next[idx] = {
                        ...curr,
                        stage: reply.classification.recommendedStage,
                        latestReplyAnalysis: replyAnalysis,
                        hasUnreadReply: !reply.sentMessageId && !reply.classification.shouldSuppress && reply.classification.intent !== 'out_of_office',
                        notes: assetNote
                          ? curr.notes.includes(assetNote)
                            ? curr.notes
                            : [curr.notes, assetNote].filter(Boolean).join('\n')
                          : curr.notes,
                        emailHistory: dedupedHistory,
                        updatedAt: nowIso,
                      };
                    } else {
                      const domain = emailLower.split('@')[1] ?? '';
                      const websiteUrl =
                        domain && !['gmail.com', 'yahoo.com', 'outlook.com'].includes(domain)
                          ? `https://${domain}`
                          : 'https://example.com';
                      const createdLead: SalesLead = {
                        id: `lead_auto_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                        companyName: reply.companyName,
                        websiteUrl,
                        industry: 'Inbound D2C / B2B Reply',
                        location: offer.geography || 'Global',
                        stage: reply.classification.recommendedStage,
                        fitScore: reply.classification.dealTemperature === 'hot' ? 94 : 78,
                        contactEmail: reply.fromEmail,
                        buyingSignalSummary: reply.classification.summary,
                        notes: assetNote || `Captured via Autonomous Sales Loop (${reply.classification.intent}).`,
                        outreachSequence: [],
                        emailHistory: [
                          ...(outboundEntry ? [outboundEntry] : []),
                          inboundEntry,
                        ],
                        latestReplyAnalysis: replyAnalysis,
                        hasUnreadReply: !reply.sentMessageId && !reply.classification.shouldSuppress && reply.classification.intent !== 'out_of_office',
                        sources: [],
                        createdAt: nowIso,
                        updatedAt: nowIso,
                      };
                      next.unshift(createdLead);
                    }
                  }

                  // Add referred contacts automatically as new leads
                  for (const ref of cycle.importedReferrals) {
                    const refEmailLower = ref.email.toLowerCase();
                    if (next.some((l) => l.contactEmail?.toLowerCase() === refEmailLower)) continue;
                    const refDomain = refEmailLower.split('@')[1] ?? '';
                    next.unshift({
                      id: `lead_ref_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                      companyName: ref.referredByCompany,
                      websiteUrl: refDomain ? `https://${refDomain}` : 'https://example.com',
                      industry: 'Warm Internal Referral',
                      location: offer.geography || 'Global',
                      stage: 'new',
                      fitScore: 90,
                      contactEmail: ref.email,
                      buyingSignalSummary: `Referred directly by ${ref.referredByCompany} teammate.`,
                      notes: `Warm referral contact extracted from reply by ${ref.referredByCompany}.`,
                      outreachSequence: [],
                      sources: [],
                      createdAt: nowIso,
                      updatedAt: nowIso,
                    });
                  }

                  return next;
                });
              }}
              onApplyBharatBazaroOffer={(nextOffer) => setOffer(nextOffer)}
              onNotify={(notice) => setStatusNotice(notice)}
              onImportAutopilotResults={(results: AutopilotSellerResult[]) => {
                const nowIso = new Date().toISOString();
                setLeads((prev) => {
                  const next = [...prev];
                  for (const item of results) {
                    if (item.status !== 'sent' && item.status !== 'draft_ready') continue;
                    const normalizedDomain = item.domain.toLowerCase().replace(/^www\./, '');
                    const existingIdx = next.findIndex((lead) => {
                      if (
                        item.contactEmail &&
                        lead.contactEmail?.toLowerCase() === item.contactEmail.toLowerCase()
                      ) {
                        return true;
                      }
                      try {
                        const host = new URL(lead.websiteUrl).hostname.toLowerCase().replace(/^www\./, '');
                        return host === normalizedDomain;
                      } catch {
                        return false;
                      }
                    });

                    const newTouch: SalesOutreachTouch = {
                      id: `ap_touch_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                      channel: 'email',
                      label: 'Autopilot Partnership Pitch',
                      dayOffset: 0,
                      subject: item.subject,
                      body: item.body,
                      sentAt: item.status === 'sent' ? nowIso : undefined,
                      gmailMessageId: item.messageId,
                    };

                    const newEmailEntry: SalesEmailLogEntry | null =
                      item.status === 'sent'
                        ? {
                            id: `ap_log_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                            direction: 'outbound',
                            from: mailStatus?.fromAddress || userEmail || offer.senderName || 'Sales Agent',
                            to: item.contactEmail,
                            subject: item.subject,
                            body: item.body,
                            snippet: item.body.slice(0, 140),
                            timestamp: nowIso,
                            rfcMessageId: item.messageId,
                          }
                        : null;

                    if (existingIdx >= 0) {
                      const curr = next[existingIdx];
                      next[existingIdx] = {
                        ...curr,
                        contactEmail: curr.contactEmail || item.contactEmail,
                        contactPageUrl: curr.contactPageUrl || item.contactPageUrl,
                        stage:
                          item.status === 'sent' && curr.stage === 'new'
                            ? 'contacted'
                            : item.status === 'sent' && curr.stage === 'researched'
                              ? 'contacted'
                              : curr.stage,
                        outreachSequence: [newTouch, ...curr.outreachSequence].slice(0, 12),
                        emailHistory: newEmailEntry
                          ? [newEmailEntry, ...(curr.emailHistory ?? [])].slice(0, 40)
                          : curr.emailHistory,
                        updatedAt: nowIso,
                      };
                    } else {
                      const createdLead: SalesLead = {
                        id: `lead_ap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                        companyName: item.companyName,
                        websiteUrl: item.websiteUrl,
                        industry: item.category || 'E-commerce / D2C Seller',
                        location: 'India',
                        stage: item.status === 'sent' ? 'contacted' : 'researched',
                        fitScore: 86,
                        contactEmail: item.contactEmail,
                        contactPageUrl: item.contactPageUrl,
                        discoveredEmails: item.contactEmail
                          ? [
                              {
                                email: item.contactEmail,
                                sourceUrl: item.contactPageUrl || item.websiteUrl,
                                sourceType:
                                  item.emailSource === 'website_crawl' ? 'webpage' : 'search',
                                confidence:
                                  item.emailSource === 'website_crawl' ? 'high' : 'medium',
                              },
                            ]
                          : [],
                        buyingSignalSummary: item.marketplaceSignal,
                        notes: `Discovered via Daily Seller Autopilot (${item.category}).`,
                        outreachSequence: [newTouch],
                        emailHistory: newEmailEntry ? [newEmailEntry] : [],
                        sources: [{ title: item.companyName, uri: item.websiteUrl }],
                        createdAt: nowIso,
                        updatedAt: nowIso,
                      };
                      next.unshift(createdLead);
                    }
                  }
                  return next;
                });
              }}
            />
          )}

          {activeTab === 'replies' && (
            <SalesReplyInboxPanel
              leads={leads}
              selectedLead={selectedLead}
              gmailConnected={Boolean(googleAccessToken)}
              mailStatus={mailStatus}
              mailTransport={mailTransport}
              syncingGmail={runningAction === 'sync_gmail'}
              syncingImap={runningAction === 'sync_imap'}
              analyzingReply={runningAction === 'analyze_reply'}
              unmatchedInbox={unmatchedInbox}
              onConnectGmail={() => void onRequestGoogleSignIn?.()}
              onSyncReplies={handleSyncGmailReplies}
              onSyncImapReplies={handleSyncImapReplies}
              onSelectLead={(id) => setSelectedLeadId(id)}
              onImportInboxSenderAsLead={handleImportInboxSenderAsLead}
              onAnalyzeReply={handleAnalyzeReply}
              onApplyRecommendedStage={(leadId, stage) => {
                updateLead(leadId, (prev) => ({ ...prev, stage }));
                setStatusNotice({ ok: true, text: `Updated lead stage to "${stage}".` });
              }}
              onRequestSendReply={(params) => setPendingSendItems([params])}
            />
          )}

          {activeTab === 'voice' && (
            <SalesVoiceDeskPanel
              lead={selectedLead}
              allLeads={leads}
              offer={offer}
              standaloneCallLogs={standaloneCallLogs}
              onUpdateLeadPhone={(leadId, phone) => {
                updateLead(leadId, (prev) => ({ ...prev, contactPhone: phone }));
              }}
              onSaveCallLog={(leadId, log) => {
                if (leadId) {
                  updateLead(leadId, (prev) => ({
                    ...prev,
                    callLogs: [log, ...(prev.callLogs ?? [])].slice(0, 30),
                  }));
                } else {
                  setStandaloneCallLogs((prev) => [log, ...prev].slice(0, 40));
                }
              }}
              onApplyStage={(leadId, stage) => {
                updateLead(leadId, (prev) => ({ ...prev, stage }));
                setStatusNotice({ ok: true, text: `Updated lead stage to "${stage}".` });
              }}
              onLoadFollowUpEmail={(params) => {
                if (params.leadId) setSelectedLeadId(params.leadId);
                setSelectedTouchId(null);
                setComposeTo(params.to ?? '');
                setComposeSubject(params.subject);
                setComposeBody(params.body);
                setActiveTab('outreach');
                setStatusNotice({
                  ok: true,
                  text: 'Loaded post-call follow-up email into the Email Outreach composer.',
                });
              }}
              onInsertCallLinkInEmail={(params) => {
                if (params.leadId) setSelectedLeadId(params.leadId);
                if (params.to) setComposeTo(params.to);
                setComposeSubject((prev) => (prev.trim() ? prev : params.subject));
                setComposeBody((prev) =>
                  prev.trim() ? `${prev.trim()}\n\n${params.snippet}` : params.snippet,
                );
                setActiveTab('outreach');
                setStatusNotice({
                  ok: true,
                  text: 'Inserted $0 shareable browser call link into your Email Outreach draft.',
                });
              }}
            />
          )}

          {activeTab === 'closing' && selectedLead && (
            <SalesDealRoomPanel
              lead={selectedLead}
              offer={offer}
              runningAction={runningAction}
              onRunQualification={handleQualifyLead}
              onGenerateProposal={handleGenerateProposal}
              onGenerateCallPlaybook={handleGenerateCallPlaybook}
              onToggleMapStep={handleToggleMapStep}
              onUpdateStage={(leadId, stage) => {
                updateLead(leadId, (prev) => ({ ...prev, stage }));
                setStatusNotice({ ok: true, text: `Updated deal stage to "${stage}".` });
              }}
              onLoadProposalEmailInComposer={handleLoadProposalEmailInComposer}
            />
          )}

          {(activeTab === 'research' || activeTab === 'outreach' || activeTab === 'closing') && !selectedLead && (
            <div className="max-w-xl mx-auto py-14 text-center space-y-4">
              <div className="inline-flex items-center justify-center gap-1">
                <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                  Select or Add a Company Lead
                </h2>
                <DetailHint
                  align="center"
                  title="How Lead Workflows Start"
                  detail="Start in Step 1 (My Product) to configure your offer, then search target businesses or paste any company URL on the left to crawl verified emails, draft pitches, and qualify deals."
                />
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setActiveTab('offer')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                  1. My Product Setup
                </button>
                <button
                  type="button"
                  onClick={openDirectUrlAdder}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-300 dark:border-white/[0.12] hover:bg-zinc-100 dark:hover:bg-white/[0.06] rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Add Company URL
                </button>
              </div>
            </div>
          )}

          {/* TAB 1: RESEARCH & VERIFIED BUSINESS EMAILS */}
          {activeTab === 'research' && selectedLead && (
            <div className="max-w-5xl space-y-6">
              {/* Lead Header & Actions */}
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                          {selectedLead.companyName}
                        </h2>
                        <a
                          href={selectedLead.websiteUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-mono text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                        >
                          {selectedLead.websiteUrl.replace(/^https?:\/\//i, '')}
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                        <span>{selectedLead.industry}</span>
                        <span aria-hidden="true">·</span>
                        <span>{selectedLead.location}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">Fit {selectedLead.fitScore}/100</span>
                        {selectedLead.contactRole && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Buyer: {selectedLead.contactRole}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <select
                      aria-label="Lead CRM stage"
                      value={selectedLead.stage}
                      onChange={(e) =>
                        updateLead(selectedLead.id, (prev) => ({
                          ...prev,
                          stage: e.target.value as SalesStage,
                        }))
                      }
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-800 dark:text-slate-200 shrink-0"
                    >
                      {SALES_STAGES.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={runningAction !== null}
                      onClick={() => void handleFindEmailsForLead(selectedLead)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                    >
                      {runningAction === 'find_emails' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <AtSign className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      Scan Emails
                    </button>

                    <button
                      type="button"
                      disabled={runningAction !== null}
                      onClick={() => void handleResearchLead(selectedLead)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                    >
                      {runningAction === 'research' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      Research Site
                    </button>

                    <button
                      type="button"
                      disabled={runningAction !== null}
                      onClick={() => void handleGenerateOutreach(selectedLead)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                    >
                      {runningAction === 'outreach' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      Draft Pitch
                    </button>

                    <button
                      type="button"
                      disabled={runningAction !== null}
                      onClick={() => void handleFullAccountPrep(selectedLead)}
                      title="Run Website Research + Email Scan + MEDDIC Qualification + 5-Touch Outreach in one workflow"
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                    >
                      {runningAction === 'full_prep' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      Full Account Prep
                    </button>
                  </div>
                </div>

                {/* Contact Email & Discovered Business Emails */}
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="lead-contact-email"
                      className="block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                    >
                      Primary Business Email
                    </label>
                    <input
                      id="lead-contact-email"
                      type="email"
                      value={selectedLead.contactEmail ?? ''}
                      onChange={(e) =>
                        updateLead(selectedLead.id, (prev) => ({
                          ...prev,
                          contactEmail: e.target.value,
                        }))
                      }
                      placeholder="sales@company.com"
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="lead-contact-name"
                      className="block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                    >
                      Decision Maker / Contact Name
                    </label>
                    <input
                      id="lead-contact-name"
                      type="text"
                      value={selectedLead.contactName ?? ''}
                      onChange={(e) =>
                        updateLead(selectedLead.id, (prev) => ({
                          ...prev,
                          contactName: e.target.value,
                        }))
                      }
                      placeholder="e.g. Jordan Lee, VP Operations"
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="lead-deal-value"
                      className="block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                    >
                      Estimated Deal Value
                    </label>
                    <input
                      id="lead-deal-value"
                      type="text"
                      value={selectedLead.estimatedDealValue ?? ''}
                      onChange={(e) =>
                        updateLead(selectedLead.id, (prev) => ({
                          ...prev,
                          estimatedDealValue: e.target.value,
                        }))
                      }
                      placeholder="e.g. $1,500/mo"
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>
                </div>

                {/* Discovered Public Emails Picker */}
                {(selectedLead.discoveredEmails?.length ?? 0) > 0 && (
                  <div className="pt-2 space-y-2">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Discovered Business Emails ({selectedLead.discoveredEmails!.length}) — click any address to use as recipient
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {selectedLead.discoveredEmails!.map((item) => {
                        const isPrimary =
                          sanitizeEmailAddress(selectedLead.contactEmail) === item.email;
                        return (
                          <button
                            key={item.email}
                            type="button"
                            onClick={() => {
                              updateLead(selectedLead.id, (prev) => ({
                                ...prev,
                                contactEmail: item.email,
                              }));
                              setComposeTo(item.email);
                            }}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono rounded-md border transition-colors cursor-pointer ${
                              isPrimary
                                ? 'border-[#1D4ED8] bg-[#1D4ED8]/10 text-[#1D4ED8] dark:text-[#93C5FD]'
                                : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] text-slate-700 dark:text-slate-300 hover:border-slate-400'
                            }`}
                          >
                            {isPrimary && <Check className="w-3 h-3" aria-hidden="true" />}
                            <span>{item.email}</span>
                            <span className="text-[10px] font-sans text-slate-500 dark:text-slate-400">
                              ({item.sourceType})
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Research Dossier */}
              {selectedLead.dossier ? (
                <div className="space-y-5">
                  {/* How Our Product Helps Them */}
                  <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Company Overview &amp; How {offer.productName} Helps Them
                    </h3>
                    <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                      {selectedLead.dossier.summary}
                    </p>
                    {selectedLead.dossier.howWeHelp && (
                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                        <div className="text-xs font-semibold text-[#1D4ED8] dark:text-[#60A5FA] mb-1">
                          Product Fit &amp; Value Angle
                        </div>
                        <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                          {selectedLead.dossier.howWeHelp}
                        </p>
                      </div>
                    )}
                    {selectedLead.dossier.recommendedHook && (
                      <div className="pt-2 text-xs text-slate-600 dark:text-slate-400">
                        <strong className="text-slate-900 dark:text-slate-100">Opening Hook: </strong>
                        {selectedLead.dossier.recommendedHook}
                      </div>
                    )}
                  </div>

                  {/* Good Points vs Gaps */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-2.5">
                      <h3 className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                        Strengths Observed (Good Points)
                      </h3>
                      <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 list-disc pl-4 leading-relaxed">
                        {selectedLead.dossier.goodPoints.map((pt, idx) => (
                          <li key={idx}>{pt}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-2.5">
                      <h3 className="text-sm font-semibold text-amber-700 dark:text-amber-400">
                        Gaps &amp; Buying Opportunities
                      </h3>
                      <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 list-disc pl-4 leading-relaxed">
                        {selectedLead.dossier.gapsAndCons.map((gap, idx) => (
                          <li key={idx}>{gap}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* Objection Playbook */}
                  <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        <ShieldAlert className="w-4 h-4 text-slate-500" aria-hidden="true" />
                        Objection Handling Playbook
                      </h3>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          aria-label="Custom buyer objection"
                          value={customObjectionInput}
                          onChange={(e) => setCustomObjectionInput(e.target.value)}
                          placeholder="Ask a specific objection…"
                          className="px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          disabled={runningAction !== null}
                          onClick={() => void handleGenerateObjections(selectedLead)}
                          className="px-3 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap cursor-pointer"
                        >
                          Refresh Counters
                        </button>
                      </div>
                    </div>

                    {selectedLead.dossier.objections.length > 0 ? (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {selectedLead.dossier.objections.map((obj, idx) => (
                          <div key={idx} className="py-2.5 space-y-1 text-xs">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              “{obj.objection}”
                            </div>
                            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                              {obj.rebuttal}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Click Refresh Counters to prepare tailored rebuttals for {selectedLead.companyName}.
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Buying Signal
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    {selectedLead.buyingSignalSummary}
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={runningAction !== null}
                      onClick={() => void handleResearchLead(selectedLead)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      Run Website Research &amp; Email Extraction
                    </button>
                    {onSendToWorkspace && (
                      <button
                        type="button"
                        onClick={() =>
                          onSendToWorkspace(
                            `Research ${selectedLead.companyName} (${selectedLead.websiteUrl}) and write a closing proposal showing how ${offer.productName} helps them.`,
                            `Offer: ${offer.productName} (${offer.productUrl || 'N/A'}) — ${offer.valueProposition}`,
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        Deep Dive in Workspace
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Rep Notes & Follow-Up */}
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="sales-rep-notes"
                    className="text-sm font-semibold text-slate-900 dark:text-slate-100"
                  >
                    Deal Notes &amp; Next Follow-Up
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="date"
                      aria-label="Next follow-up date"
                      value={selectedLead.nextFollowUpDate ?? ''}
                      onChange={(e) =>
                        updateLead(selectedLead.id, (prev) => ({
                          ...prev,
                          nextFollowUpDate: e.target.value,
                        }))
                      }
                      className="px-2 py-1 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-800 dark:text-slate-200"
                    />
                    <button
                      type="button"
                      onClick={() => handleScheduleFollowUp(selectedLead)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap cursor-pointer"
                    >
                      <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
                      Schedule Follow-Up
                    </button>
                  </div>
                </div>
                <textarea
                  id="sales-rep-notes"
                  rows={3}
                  value={selectedLead.notes}
                  onChange={(e) =>
                    updateLead(selectedLead.id, (prev) => ({ ...prev, notes: e.target.value }))
                  }
                  placeholder="Record pricing discussed, decision-maker notes, or custom requirements…"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
            </div>
          )}

          {/* TAB 2: EMAIL OUTREACH & GMAIL SENDER */}
          {activeTab === 'outreach' && selectedLead && (
            <div className="max-w-5xl space-y-5">
              {/* Outreach Controls Bar */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="sales-tone-select" className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    Tone
                  </label>
                  <select
                    id="sales-tone-select"
                    value={tone}
                    onChange={(e) => setTone(e.target.value as OutreachTone)}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-800 dark:text-slate-200"
                  >
                    <option value="consultative">Consultative</option>
                    <option value="direct">Direct &amp; Short</option>
                    <option value="executive">Executive</option>
                    <option value="friendly">Friendly</option>
                  </select>

                  <button
                    type="button"
                    disabled={runningAction !== null}
                    onClick={() => void handleGenerateOutreach(selectedLead)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                  >
                    {runningAction === 'outreach' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {selectedLead.outreachSequence.length > 0
                      ? 'Regenerate 5-Touch Sequence'
                      : 'Generate Personalized Pitch'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label
                    htmlFor="sales-mail-transport"
                    className="text-xs font-medium text-slate-600 dark:text-slate-400"
                  >
                    Mail Sender
                  </label>
                  <select
                    id="sales-mail-transport"
                    value={mailTransport}
                    onChange={(e) => setMailTransport(e.target.value as 'server_smtp' | 'gmail')}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-800 dark:text-slate-200"
                  >
                    <option value="server_smtp">
                      {mailStatus?.configured
                        ? `${mailStatus.providerLabel} (Ready · No OAuth)`
                        : 'Server Mail (SMTP / Brevo / Resend)'}
                    </option>
                    <option value="gmail">
                      {googleAccessToken ? 'Gmail OAuth (Connected)' : 'Gmail OAuth'}
                    </option>
                  </select>

                  {readyToBatchSend.length > 1 && (
                    <button
                      type="button"
                      disabled={!googleAccessToken && !mailStatus?.configured}
                      onClick={() => setPendingSendItems(readyToBatchSend)}
                      title={
                        mailStatus?.configured || googleAccessToken
                          ? `Review and send outreach to ${readyToBatchSend.length} ready leads via ${activeMailTransportLabel}`
                          : 'Configure Server Mail in Settings → Secrets or connect Gmail to batch-send emails'
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-40 rounded-lg whitespace-nowrap cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                      Batch Send Ready ({readyToBatchSend.length})
                    </button>
                  )}
                </div>
              </div>

              {/* Live Editable Email Composer */}
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Send Email to {selectedLead.companyName}
                  </h3>
                  {activeTouch?.sentAt && (
                    <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Sent {activeTouch.sentAt.slice(0, 10)}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="outreach-to-email"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Recipient Business Email
                    </label>
                    <input
                      id="outreach-to-email"
                      type="email"
                      value={composeTo}
                      onChange={(e) => {
                        setComposeTo(e.target.value);
                        updateLead(selectedLead.id, (prev) => ({
                          ...prev,
                          contactEmail: e.target.value,
                        }));
                      }}
                      placeholder="sales@company.com"
                      className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="outreach-subject"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Email Subject
                    </label>
                    <input
                      id="outreach-subject"
                      type="text"
                      value={composeSubject}
                      onChange={(e) => setComposeSubject(e.target.value)}
                      placeholder={`Quick idea for ${selectedLead.companyName}`}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="outreach-body"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Email Message (Editable)
                  </label>
                  <textarea
                    id="outreach-body"
                    rows={8}
                    value={composeBody}
                    onChange={(e) => setComposeBody(e.target.value)}
                    placeholder={`Click "Generate Personalized Pitch" above or write your message explaining how ${offer.productName} helps ${selectedLead.companyName}…`}
                    className="w-full px-3 py-2.5 text-xs leading-relaxed rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyText('composer', `Subject: ${composeSubject}\n\n${composeBody}`)
                      }
                      disabled={!composeBody.trim()}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      {copiedId === 'composer' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {copiedId === 'composer' ? 'Copied' : 'Copy'}
                    </button>

                    <a
                      href={buildGmailComposeUrl({
                        to: composeTo,
                        subject: composeSubject,
                        body: composeBody,
                      })}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
                    >
                      <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                      Open Gmail Web
                    </a>

                    <a
                      href={buildMailtoUrl({
                        to: composeTo,
                        subject: composeSubject,
                        body: composeBody,
                      })}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
                    >
                      Mail App
                    </a>
                  </div>

                  <button
                    type="button"
                    onClick={handleRequestSendSingle}
                    disabled={!composeBody.trim() || !composeSubject.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    Send via {mailTransport === 'server_smtp' ? (mailStatus?.configured ? mailStatus.providerLabel : 'Server Mail') : 'Gmail'}
                  </button>
                </div>
              </div>

              {/* Multi-Touch Sequence List */}
              {selectedLead.outreachSequence.length > 0 && (
                <div className="space-y-2.5">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Generated Multi-Touch Sequence ({selectedLead.outreachSequence.length})
                  </h3>
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
                    {selectedLead.outreachSequence.map((touch) => {
                      const isCurrent = touch.id === selectedTouchId;
                      return (
                        <div
                          key={touch.id}
                          className={`p-4 space-y-2 ${
                            isCurrent ? 'bg-[#1D4ED8]/5 dark:bg-[#3B82F6]/10' : ''
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {touch.label}
                              </span>
                              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                              <span className="font-mono text-slate-500 dark:text-slate-400">
                                Day {touch.dayOffset}
                              </span>
                              {touch.sentAt && (
                                <>
                                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                                  <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                                    Sent
                                  </span>
                                </>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              {(touch.channel === 'email' ||
                                touch.channel === 'followup_1' ||
                                touch.channel === 'followup_2') && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedTouchId(touch.id);
                                    setComposeSubject(touch.subject);
                                    setComposeBody(touch.body);
                                  }}
                                  className="px-2.5 py-1 text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline cursor-pointer whitespace-nowrap"
                                >
                                  Load in Composer
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  handleCopyText(
                                    touch.id,
                                    touch.subject ? `${touch.subject}\n\n${touch.body}` : touch.body,
                                  )
                                }
                                className="px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap"
                              >
                                {copiedId === touch.id ? 'Copied' : 'Copy'}
                              </button>
                            </div>
                          </div>
                          {touch.subject && (
                            <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                              Subject: {touch.subject}
                            </div>
                          )}
                          <p className="text-xs text-slate-600 dark:text-slate-400 whitespace-pre-wrap leading-relaxed">
                            {touch.body}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Mandatory Confirmation Modal before any outbound email send */}
      <SalesConfirmSendModal
        items={pendingSendItems}
        sending={sendingGmail}
        transportLabel={activeMailTransportLabel}
        onCancel={() => setPendingSendItems(null)}
        onConfirm={() => void handleConfirmSendGmail()}
      />

      {/* Universal Custom Domain Email Integration Hub */}
      <CustomDomainMailModal
        open={customDomainModalOpen}
        mailStatus={mailStatus}
        profile={customSenderProfile}
        refreshingStatus={refreshingMailStatus}
        onClose={() => setCustomDomainModalOpen(false)}
        onRefreshServerStatus={() => fetchMailStatus(true)}
        onSaveProfile={(next) => {
          setCustomSenderProfile(next);
          try {
            window.localStorage.setItem(SALES_CUSTOM_SENDER_KEY, JSON.stringify(next));
          } catch {
            // Ignore storage write errors
          }
          setStatusNotice({
            ok: true,
            text: next.fromEmail
              ? `Saved custom sender profile (${next.fromEmail}).`
              : 'Saved custom sender profile.',
          });
        }}
      />
    </div>
  );
}
