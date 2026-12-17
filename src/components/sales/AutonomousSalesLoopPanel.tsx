import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Ban,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Inbox,
  Link2,
  Loader2,
  Mail,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Tag,
  UserPlus,
  Webhook,
} from 'lucide-react';
import {
  AUTONOMOUS_MAIL_STACK_PRESETS,
  DEFAULT_AUTONOMOUS_CYCLE_CONFIG,
  type AutonomousCycleConfig,
  type AutonomousCycleResult,
  type AutonomousFollowUpAction,
  type AutonomousMailStackPreset,
  type AutonomousProcessedReply,
  type AutonomousReplyIntent,
} from '../../lib/autonomousSalesLoopEngine';
import { getFirebaseIdToken } from '../../lib/firebase';
import type { GmailMessageSummary } from '../../lib/googleWorkspace';
import type { SalesLead, SalesOfferProfile } from '../../lib/types';
import { DetailHint } from './DetailHint';

const AUTO_LOOP_CONFIG_KEY = 'kova_autonomous_sales_loop_config_v1';
const AUTO_LOOP_HISTORY_KEY = 'kova_autonomous_sales_loop_history_v1';
const AUTO_LOOP_SUPPRESSED_KEY = 'kova_autonomous_sales_loop_suppressed_v1';

interface AutonomousServerStatus {
  mailConfigured: boolean;
  mailProvider: string;
  mailProviderLabel: string;
  fromAddress: string | null;
  imapConfigured: boolean;
  imapHostLabel: string | null;
  brevoWebhookSecretConfigured: boolean;
  brevoInboundQueuedCount: number;
  autoReplyEnvEnabled: boolean;
  recommendedStack: string;
  callerAuthorized: boolean;
}

interface SessionByomCredentials {
  brevoApiKey: string;
  resendApiKey: string;
  fromAddress: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  imapHost: string;
  imapPort: number;
  imapUser: string;
  imapPass: string;
}

interface MailTestResult {
  ok: boolean;
  checkedAt: string;
  outbound: { tested: boolean; ok: boolean; provider: string; detail: string };
  inbound: { tested: boolean; ok: boolean; provider: string; detail: string; inboxCount?: number };
}

interface AutonomousSalesLoopPanelProps {
  offer: SalesOfferProfile;
  existingLeads: SalesLead[];
  gmailConnected?: boolean;
  userEmail?: string;
  onFetchRecentGmailMessages?: () => Promise<GmailMessageSummary[]>;
  onSendViaGmail?: (params: {
    to: string;
    subject: string;
    body: string;
    inReplyTo?: string;
  }) => Promise<{ ok: boolean; id?: string; error?: string }>;
  onApplyAutonomousCycleToCrm: (cycle: AutonomousCycleResult) => void;
  onOpenCustomMailModal?: () => void;
  onNotify: (notice: { ok: boolean; text: string }) => void;
}

const INTENT_META: Record<
  AutonomousReplyIntent,
  { label: string; toneClass: string }
> = {
  interested_d2c_partner: {
    label: 'Hot D2C Partner',
    toneClass: 'text-emerald-700 dark:text-emerald-400',
  },
  interested_buyer: {
    label: 'Interested Buyer',
    toneClass: 'text-emerald-700 dark:text-emerald-400',
  },
  meeting_requested: {
    label: 'Meeting Requested',
    toneClass: 'text-[#1D4ED8] dark:text-[#60A5FA]',
  },
  needs_info: {
    label: 'Needs Pricing / Info',
    toneClass: 'text-amber-700 dark:text-amber-400',
  },
  referral_forwarded: {
    label: 'Internal Referral',
    toneClass: 'text-[#1D4ED8] dark:text-[#60A5FA]',
  },
  not_interested_optout: {
    label: 'Opt-Out (Suppressed)',
    toneClass: 'text-red-600 dark:text-red-400',
  },
  out_of_office: {
    label: 'Out of Office',
    toneClass: 'text-slate-500 dark:text-slate-400',
  },
  bounce: {
    label: 'Bounced (Suppressed)',
    toneClass: 'text-red-600 dark:text-red-400',
  },
};

function loadConfig(offer: SalesOfferProfile): AutonomousCycleConfig {
  const cleanName =
    offer.productName?.trim() && !/^your product/i.test(offer.productName.trim())
      ? offer.productName.trim()
      : '';
  const defaults: AutonomousCycleConfig = {
    ...DEFAULT_AUTONOMOUS_CYCLE_CONFIG,
    platformName: cleanName,
    platformUrl: offer.productUrl?.trim() || '',
    senderName: offer.senderName?.trim() || '',
    senderRole: offer.senderRole?.trim() || '',
    bookingLink: offer.bookingLink?.trim() || '',
    valueProposition: offer.valueProposition?.trim() || '',
  };
  try {
    const raw = window.localStorage.getItem(AUTO_LOOP_CONFIG_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AutonomousCycleConfig>;
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

function loadHistory(): AutonomousCycleResult[] {
  try {
    const raw = window.localStorage.getItem(AUTO_LOOP_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AutonomousCycleResult[]).slice(0, 12) : [];
  } catch {
    return [];
  }
}

function loadSuppressed(): string[] {
  try {
    const raw = window.localStorage.getItem(AUTO_LOOP_SUPPRESSED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function AutonomousSalesLoopPanel({
  offer,
  existingLeads,
  gmailConnected = false,
  userEmail,
  onFetchRecentGmailMessages,
  onSendViaGmail,
  onApplyAutonomousCycleToCrm,
  onOpenCustomMailModal,
  onNotify,
}: AutonomousSalesLoopPanelProps) {
  const [config, setConfig] = useState<AutonomousCycleConfig>(() => loadConfig(offer));
  const [history, setHistory] = useState<AutonomousCycleResult[]>(() => loadHistory());
  const [suppressedEmails, setSuppressedEmails] = useState<string[]>(() => loadSuppressed());
  const [serverStatus, setServerStatus] = useState<AutonomousServerStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);

  // Selected mail stack preset (Brevo + Zoho Hybrid recommended by default)
  const [selectedPresetId, setSelectedPresetId] =
    useState<AutonomousMailStackPreset['id']>('brevo_zoho_hybrid');
  const [showByomTester, setShowByomTester] = useState(false);
  const [showWebhookEnv, setShowWebhookEnv] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // STRICT SECURITY: Session-only BYOM credentials stay in React memory ONLY (never saved to localStorage)
  const [byom, setByom] = useState<SessionByomCredentials>({
    brevoApiKey: '',
    resendApiKey: '',
    fromAddress: userEmail || '',
    smtpHost: 'smtppro.zoho.in',
    smtpPort: 465,
    smtpUser: '',
    smtpPass: '',
    imapHost: 'imappro.zoho.in',
    imapPort: 993,
    imapUser: '',
    imapPass: '',
  });
  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<MailTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const [runningCycle, setRunningCycle] = useState<'live' | 'simulation' | null>(null);
  const [sendingActionIds, setSendingActionIds] = useState<Record<string, boolean>>({});
  const [expandedReplyId, setExpandedReplyId] = useState<string | null>(null);

  const selectedPreset = useMemo(
    () =>
      AUTONOMOUS_MAIL_STACK_PRESETS.find((p) => p.id === selectedPresetId) ??
      AUTONOMOUS_MAIL_STACK_PRESETS[0],
    [selectedPresetId],
  );

  const webhookUrl = useMemo(() => {
    const origin =
      typeof window !== 'undefined' && window.location.origin
        ? window.location.origin
        : 'https://agentkova.com';
    return `${origin}/api/sales/mail/inbound/brevo?token=YOUR_BREVO_INBOUND_SECRET`;
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(AUTO_LOOP_CONFIG_KEY, JSON.stringify(config));
    } catch {
      // ignore
    }
  }, [config]);

  useEffect(() => {
    try {
      window.localStorage.setItem(AUTO_LOOP_HISTORY_KEY, JSON.stringify(history.slice(0, 12)));
    } catch {
      // ignore
    }
  }, [history]);

  useEffect(() => {
    try {
      window.localStorage.setItem(AUTO_LOOP_SUPPRESSED_KEY, JSON.stringify(suppressedEmails.slice(0, 500)));
    } catch {
      // ignore
    }
  }, [suppressedEmails]);

  const fetchStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const idToken = await getFirebaseIdToken();
      const headers: Record<string, string> = {};
      if (idToken) headers.Authorization = `Bearer ${idToken}`;
      const res = await fetch('/api/sales/autonomous/status', { headers });
      if (res.ok) {
        const data = (await res.json()) as AutonomousServerStatus;
        setServerStatus(data);
      }
    } catch {
      // ignore
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  const buildCustomTransportPayload = useCallback(() => {
    const hasBrevo = Boolean(byom.brevoApiKey.trim());
    const hasResend = Boolean(byom.resendApiKey.trim());
    const hasSmtp = Boolean(byom.smtpHost.trim() && byom.smtpUser.trim() && byom.smtpPass.trim());
    const hasImap = Boolean(byom.imapHost.trim() && byom.imapUser.trim() && byom.imapPass.trim());
    if (!hasBrevo && !hasResend && !hasSmtp && !hasImap) return undefined;
    return {
      brevoApiKey: byom.brevoApiKey.trim() || undefined,
      resendApiKey: byom.resendApiKey.trim() || undefined,
      fromAddress: byom.fromAddress.trim() || byom.smtpUser.trim() || undefined,
      smtpHost: hasSmtp ? byom.smtpHost.trim() : undefined,
      smtpPort: hasSmtp ? byom.smtpPort : undefined,
      smtpUser: hasSmtp ? byom.smtpUser.trim() : undefined,
      smtpPass: hasSmtp ? byom.smtpPass.trim() : undefined,
      imapHost: hasImap ? byom.imapHost.trim() : undefined,
      imapPort: hasImap ? byom.imapPort : undefined,
      imapUser: hasImap ? byom.imapUser.trim() : undefined,
      imapPass: hasImap ? byom.imapPass.trim() : undefined,
    };
  }, [byom]);

  const handleSelectPreset = (preset: AutonomousMailStackPreset) => {
    setSelectedPresetId(preset.id);
    setByom((prev) => ({
      ...prev,
      smtpHost: preset.smtpHost || prev.smtpHost,
      smtpPort: preset.smtpPort || prev.smtpPort,
      imapHost: preset.imapHost || prev.imapHost,
      imapPort: preset.imapPort || prev.imapPort,
    }));
  };

  const handleCopy = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1800);
  };

  const handleTestMailConnection = async (useServerEnv: boolean) => {
    setTestingConn(true);
    setTestError(null);
    setTestResult(null);
    try {
      const customTransport = useServerEnv ? undefined : buildCustomTransportPayload();
      if (!useServerEnv && !customTransport) {
        setTestError('Enter a Brevo API key and/or Zoho SMTP/IMAP credentials above to test.');
        return;
      }
      const idToken = await getFirebaseIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (idToken) headers.Authorization = `Bearer ${idToken}`;

      const res = await fetch('/api/sales/mail/test-connection', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          useServerEnv,
          customTransport,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as MailTestResult & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || `Connection test failed (HTTP ${res.status}).`);
      }
      setTestResult(data);
      onNotify({
        ok: data.ok,
        text: data.ok
          ? 'Mail connection verified successfully.'
          : 'Mail connection test completed with warnings — check details below.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to test mail connection.';
      setTestError(msg);
      onNotify({ ok: false, text: msg });
    } finally {
      setTestingConn(false);
    }
  };

  const handleRunCycle = async (simulationMode: boolean) => {
    if (runningCycle) return;
    setRunningCycle(simulationMode ? 'simulation' : 'live');
    try {
      let gmailMessages: GmailMessageSummary[] = [];
      if (!simulationMode && gmailConnected && onFetchRecentGmailMessages) {
        try {
          gmailMessages = await onFetchRecentGmailMessages();
        } catch {
          // continue with IMAP / Brevo webhook
        }
      }

      const idToken = await getFirebaseIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (idToken) headers.Authorization = `Bearer ${idToken}`;

      const effectiveConfig: AutonomousCycleConfig = {
        ...config,
        platformName:
          config.platformName.trim() ||
          (offer.productName?.trim() && !/^your product/i.test(offer.productName.trim())
            ? offer.productName.trim()
            : ''),
        platformUrl: config.platformUrl.trim() || offer.productUrl?.trim() || '',
        senderName: config.senderName.trim() || offer.senderName?.trim() || '',
        senderRole: config.senderRole.trim() || offer.senderRole?.trim() || '',
        bookingLink: config.bookingLink.trim() || offer.bookingLink?.trim() || '',
        valueProposition: config.valueProposition.trim() || offer.valueProposition?.trim() || '',
      };

      const res = await fetch('/api/sales/autonomous/cycle', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          simulationMode,
          config: effectiveConfig,
          leads: existingLeads,
          suppressedEmails,
          gmailMessages,
          customTransport: simulationMode ? undefined : buildCustomTransportPayload(),
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        cycle?: AutonomousCycleResult;
        error?: string;
      };
      if (!res.ok || !payload.cycle) {
        throw new Error(payload.error || `Autonomous cycle failed (HTTP ${res.status}).`);
      }

      const cycle = payload.cycle;
      setHistory((prev) => [cycle, ...prev].slice(0, 12));
      if (cycle.suppressedEmails.length > 0) {
        setSuppressedEmails((prev) =>
          Array.from(new Set([...prev, ...cycle.suppressedEmails])),
        );
      }
      if (cycle.processedReplies[0]) {
        setExpandedReplyId(cycle.processedReplies[0].id);
      }

      onApplyAutonomousCycleToCrm(cycle);

      onNotify({
        ok: true,
        text: simulationMode
          ? `Simulated full D2C autonomous cycle: ${cycle.scannedInboxCount} replies classified, ${cycle.summary.d2cAssetsExtractedCount} D2C assets extracted, ${cycle.summary.optOutsSuppressedCount} opt-out suppressed, ${cycle.summary.followUpsDraftedCount} follow-up queued, and CRM updated.`
          : `Autonomous cycle complete: scanned ${cycle.scannedInboxCount} replies (${cycle.summary.hotDealsCount} hot deals, ${cycle.summary.repliesSentCount} auto-sent, ${cycle.summary.repliesDraftedCount} drafts ready, ${cycle.summary.followUpsSentCount + cycle.summary.followUpsDraftedCount} follow-ups).`,
      });
    } catch (err) {
      onNotify({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to run autonomous sales cycle.',
      });
    } finally {
      setRunningCycle(null);
    }
  };

  const handleSendDraftedReply = async (
    cycleId: string,
    item: AutonomousProcessedReply,
  ) => {
    if (!item.replySubject || !item.replyBody) return;
    setSendingActionIds((p) => ({ ...p, [item.id]: true }));
    try {
      const customTransport = buildCustomTransportPayload();
      let sentId: string | undefined;
      let provider = serverStatus?.mailProviderLabel || 'Server Mail';

      if (customTransport || (serverStatus?.mailConfigured && serverStatus?.callerAuthorized)) {
        const idToken = await getFirebaseIdToken();
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (idToken) headers.Authorization = `Bearer ${idToken}`;
        const res = await fetch('/api/sales/mail/send', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            to: item.fromEmail,
            subject: item.replySubject,
            body: item.replyBody,
            senderName: config.senderName || config.platformName || undefined,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          id?: string;
          provider?: string;
          error?: string;
        };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `Failed to send reply (HTTP ${res.status}).`);
        }
        sentId = data.id;
        provider = data.provider || provider;
      } else if (gmailConnected && onSendViaGmail) {
        const gmailRes = await onSendViaGmail({
          to: item.fromEmail,
          subject: item.replySubject,
          body: item.replyBody,
        });
        if (!gmailRes.ok) {
          throw new Error(gmailRes.error || 'Gmail send failed.');
        }
        sentId = gmailRes.id;
        provider = 'Gmail API';
      } else {
        throw new Error(
          'Connect Gmail (top right) or configure Brevo / Zoho Mail to deliver live replies.',
        );
      }

      setHistory((prev) =>
        prev.map((c) => {
          if (c.id !== cycleId) return c;
          return {
            ...c,
            processedReplies: c.processedReplies.map((r) =>
              r.id === item.id
                ? {
                    ...r,
                    actionTaken: 'auto_reply_sent',
                    sentMessageId: sentId,
                    sentProvider: provider,
                    deliveryError: undefined,
                  }
                : r,
            ),
          };
        }),
      );
      onNotify({
        ok: true,
        text: `Sent reply to ${item.companyName} (${item.fromEmail}) via ${provider}.`,
      });
    } catch (err) {
      onNotify({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to send reply.',
      });
    } finally {
      setSendingActionIds((p) => ({ ...p, [item.id]: false }));
    }
  };

  const handleSendFollowUp = async (cycleId: string, fu: AutonomousFollowUpAction) => {
    setSendingActionIds((p) => ({ ...p, [fu.id]: true }));
    try {
      let sentId: string | undefined;
      let provider = serverStatus?.mailProviderLabel || 'Server Mail';
      if (serverStatus?.mailConfigured && serverStatus?.callerAuthorized) {
        const idToken = await getFirebaseIdToken();
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (idToken) headers.Authorization = `Bearer ${idToken}`;
        const res = await fetch('/api/sales/mail/send', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            to: fu.contactEmail,
            subject: fu.subject,
            body: fu.body,
            senderName: config.senderName || config.platformName || undefined,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          id?: string;
          provider?: string;
          error?: string;
        };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `Failed to send follow-up (HTTP ${res.status}).`);
        }
        sentId = data.id;
        provider = data.provider || provider;
      } else if (gmailConnected && onSendViaGmail) {
        const gmailRes = await onSendViaGmail({
          to: fu.contactEmail,
          subject: fu.subject,
          body: fu.body,
        });
        if (!gmailRes.ok) throw new Error(gmailRes.error || 'Gmail send failed.');
        sentId = gmailRes.id;
        provider = 'Gmail API';
      } else {
        throw new Error('Connect Gmail or configure Brevo / Zoho Mail to send live follow-ups.');
      }

      setHistory((prev) =>
        prev.map((c) => {
          if (c.id !== cycleId) return c;
          return {
            ...c,
            followUps: c.followUps.map((row) =>
              row.id === fu.id
                ? { ...row, status: 'sent', messageId: sentId, provider, error: undefined }
                : row,
            ),
          };
        }),
      );
      onNotify({
        ok: true,
        text: `Sent follow-up #${fu.touchNumber} to ${fu.companyName} (${fu.contactEmail}).`,
      });
    } catch (err) {
      onNotify({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to send follow-up.',
      });
    } finally {
      setSendingActionIds((p) => ({ ...p, [fu.id]: false }));
    }
  };

  const latestCycle = history[0] ?? null;

  return (
    <div className="max-w-5xl space-y-5">
      {/* Section 1: 4-Stage Closed-Loop Autonomous Sales Architecture */}
      <div className="rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#16161B] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Bot className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 inline-flex items-center gap-1">
              <span>Autonomous Closed-Loop Sales Agent</span>
              <DetailHint
                title="End-to-End Closed-Loop Workflow"
                detail="Discovers target brands, sends outbound & Day-3/Day-7 follow-ups, reads incoming D2C/B2B replies via Zoho Mail IMAP, Brevo Webhook, or Gmail, extracts product links, coupons & commissions, suppresses opt-outs, and drafts or sends closing replies automatically."
              />
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenCustomMailModal && (
              <button
                type="button"
                onClick={onOpenCustomMailModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-300 dark:border-white/[0.12] hover:bg-zinc-50 dark:hover:bg-white/[0.06] rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                DNS &amp; Domain Setup
              </button>
            )}
            <button
              type="button"
              onClick={() => void fetchStatus()}
              disabled={loadingStatus}
              aria-label="Refresh autonomous loop status"
              className="p-1.5 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 border border-zinc-200 dark:border-white/[0.1] rounded-lg cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        {/* 4-Stage Pipeline Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {[
            {
              step: '01',
              title: 'Research & Find',
              detail: 'Discovers D2C & B2B brands and crawls verified contact emails.',
              status: `${existingLeads.length} leads in CRM`,
            },
            {
              step: '02',
              title: 'Send & Follow-Up',
              detail: 'Sends initial pitches plus silent Day-3 and Day-7 follow-ups.',
              status: serverStatus?.mailConfigured
                ? serverStatus.mailProviderLabel
                : gmailConnected
                  ? 'Gmail OAuth ready'
                  : 'Connect Brevo / Zoho / Gmail',
            },
            {
              step: '03',
              title: 'Receive Replies',
              detail: 'Reads replies from Zoho IMAP, Brevo Inbound Webhook, or Gmail.',
              status: serverStatus?.imapConfigured
                ? `IMAP active (${serverStatus.imapHostLabel})`
                : serverStatus?.brevoWebhookSecretConfigured
                  ? `Brevo Webhook (${serverStatus.brevoInboundQueuedCount} queued)`
                  : gmailConnected
                    ? 'Gmail Inbox Sync'
                    : 'Ready for Zoho / Brevo',
            },
            {
              step: '04',
              title: 'Extract & Close',
              detail: 'Extracts SKU links, coupons, commissions, referrals & replies.',
              status:
                config.mode === 'full_autopilot'
                  ? 'Full Autopilot Send'
                  : 'Auto-Draft & Approve',
            },
          ].map((stage) => (
            <div
              key={stage.step}
              className="rounded-lg border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#111114] p-3 space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-mono font-semibold text-[#1D4ED8] dark:text-[#60A5FA]">
                  STEP {stage.step}
                </span>
                <ArrowRight className="w-3 h-3 text-zinc-400" aria-hidden="true" />
              </div>
              <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 inline-flex items-center gap-0.5">
                <span>{stage.title}</span>
                <DetailHint title={`Step ${stage.step}: ${stage.title}`} detail={stage.detail} />
              </div>
              <div className="pt-0.5 text-[11px] font-mono text-zinc-600 dark:text-zinc-400 truncate">
                {stage.status}
              </div>
            </div>
          ))}
        </div>

        {/* Autonomous Mode & Action Controls */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-[#0B0F19] shrink-0">
              <button
                type="button"
                onClick={() => setConfig((prev) => ({ ...prev, mode: 'auto_draft' }))}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  config.mode === 'auto_draft'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Auto-Draft (Safe)
              </button>
              <button
                type="button"
                onClick={() => setConfig((prev) => ({ ...prev, mode: 'full_autopilot' }))}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  config.mode === 'full_autopilot'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Full Autopilot (Auto-Reply)
              </button>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={Boolean(runningCycle)}
                onClick={() => void handleRunCycle(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
              >
                {runningCycle === 'simulation' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                )}
                {runningCycle === 'simulation' ? 'Simulating…' : 'Simulate Full D2C Loop'}
              </button>

              <button
                type="button"
                disabled={Boolean(runningCycle)}
                onClick={() => void handleRunCycle(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
              >
                {runningCycle === 'live' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {runningCycle === 'live' ? 'Running…' : 'Run Autonomous Cycle Now'}
              </button>
            </div>
          </div>

          {/* Guardrails & Scheduling Settings */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#0B0F19] cursor-pointer">
              <input
                type="checkbox"
                checked={config.autoExtractD2CAssets}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, autoExtractD2CAssets: e.target.checked }))
                }
                className="rounded border-slate-300 text-[#1D4ED8]"
              />
              <span className="text-slate-700 dark:text-slate-300">
                Extract D2C links &amp; coupons
              </span>
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#0B0F19] cursor-pointer">
              <input
                type="checkbox"
                checked={config.autoSuppressOptOuts}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, autoSuppressOptOuts: e.target.checked }))
                }
                className="rounded border-slate-300 text-[#1D4ED8]"
              />
              <span className="text-slate-700 dark:text-slate-300">
                Auto-suppress opt-outs ({suppressedEmails.length})
              </span>
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#0B0F19] cursor-pointer">
              <input
                type="checkbox"
                checked={config.autoImportReferrals}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, autoImportReferrals: e.target.checked }))
                }
                className="rounded border-slate-300 text-[#1D4ED8]"
              />
              <span className="text-slate-700 dark:text-slate-300">
                Auto-add referred contacts
              </span>
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#0B0F19] cursor-pointer">
              <input
                type="checkbox"
                checked={config.enableAutoFollowUps}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, enableAutoFollowUps: e.target.checked }))
                }
                className="rounded border-slate-300 text-[#1D4ED8]"
              />
              <span className="text-slate-700 dark:text-slate-300">
                Day-{config.firstFollowUpDelayDays}/Day-{config.secondFollowUpDelayDays} follow-ups
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            <label className="block space-y-1">
              <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                <span>Demo Booking Link</span>
                <DetailHint
                  title="Cal.com / Calendly Link"
                  detail="Automatically included in AI replies whenever a prospect asks to schedule a call or demo."
                />
              </span>
              <input
                type="url"
                value={config.bookingLink}
                onChange={(e) => setConfig((prev) => ({ ...prev, bookingLink: e.target.value }))}
                placeholder="https://cal.com/your-name/15min"
                className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-zinc-300 dark:border-white/[0.1] bg-white dark:bg-[#111114] text-zinc-900 dark:text-zinc-100"
              />
            </label>
            <label className="block space-y-1">
              <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                <span>Hot-Deal Alert Webhook</span>
                <DetailHint
                  title="Optional Webhook URL"
                  detail="Paste an HTTPS Slack, Activepieces, or n8n webhook URL to receive instant notifications when high-intent leads reply."
                />
              </span>
              <input
                type="url"
                value={config.alertWebhookUrl || ''}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, alertWebhookUrl: e.target.value }))
                }
                placeholder="https://hooks.slack.com/services/..."
                className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-zinc-300 dark:border-white/[0.1] bg-white dark:bg-[#111114] text-zinc-900 dark:text-zinc-100"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Section 2: Recommended Mail Stack Connector (Brevo + Zoho Mail + Webhook) */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Best Mail Architecture: Brevo + Zoho Mail Integration
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pick the best sending + receiving stack for your volume. Brevo API + Zoho Mail IMAP gives 300/day free deliverability with reliable 2-way custom-domain reply sync.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowByomTester((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] border border-blue-200 dark:border-blue-900/70 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              Test Live Brevo / Zoho Connection
              {showByomTester ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* 5 Stack Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          {AUTONOMOUS_MAIL_STACK_PRESETS.map((preset) => {
            const active = preset.id === selectedPreset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset)}
                className={`text-left p-3 rounded-lg border transition-colors cursor-pointer space-y-1 ${
                  active
                    ? 'border-[#1D4ED8] dark:border-[#60A5FA] bg-[#1D4ED8]/5 dark:bg-[#3B82F6]/10'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-[#0B0F19]'
                }`}
              >
                <div className="text-[10px] font-mono font-semibold uppercase tracking-wide text-[#1D4ED8] dark:text-[#60A5FA]">
                  {preset.tag}
                </div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                  {preset.name}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {preset.monthlyCost}
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected Preset Details */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#0B0F19] p-3.5 space-y-2.5 text-xs">
          <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
            {selectedPreset.bestFor}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
            <div>
              <span className="text-slate-500 dark:text-slate-400">Outbound:</span>{' '}
              <span className="font-medium text-slate-900 dark:text-slate-100">
                {selectedPreset.outboundChannel}
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400">Inbound Replies:</span>{' '}
              <span className="font-medium text-slate-900 dark:text-slate-100">
                {selectedPreset.inboundChannel}
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400">Daily Capacity:</span>{' '}
              <span className="font-mono text-slate-900 dark:text-slate-100">
                {selectedPreset.dailyCapacity}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-800">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 min-w-0">
              <Webhook className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" aria-hidden="true" />
              <span className="shrink-0 font-medium text-slate-700 dark:text-slate-300">
                Brevo Inbound Webhook:
              </span>
              <code className="font-mono text-[11px] truncate text-slate-800 dark:text-slate-200">
                {webhookUrl}
              </code>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleCopy('webhook', webhookUrl)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline cursor-pointer"
              >
                {copiedKey === 'webhook' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedKey === 'webhook' ? 'Copied URL' : 'Copy Webhook URL'}
              </button>
              <button
                type="button"
                onClick={() => setShowWebhookEnv((v) => !v)}
                className="text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
              >
                {showWebhookEnv ? 'Hide Vercel Env' : 'View Vercel Env'}
              </button>
            </div>
          </div>

          {showWebhookEnv && (
            <div className="rounded-lg bg-slate-950 text-emerald-300 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                <span>Paste in Vercel -&gt; Settings -&gt; Environment Variables (Production)</span>
                <button
                  type="button"
                  onClick={() => handleCopy('env', selectedPreset.envSnippet)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 bg-slate-800 hover:bg-slate-700 text-slate-100 rounded cursor-pointer"
                >
                  {copiedKey === 'env' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedKey === 'env' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all">
                {selectedPreset.envSnippet}
              </pre>
            </div>
          )}
        </div>

        {/* Optional Memory-Only Session BYOM Connection Tester */}
        {showByomTester && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-[#0B0F19] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Live Brevo &amp; Zoho Mail Connection Tester (Memory-Only Session)
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Credentials entered here stay strictly in browser memory for testing/running this session — never written to localStorage or server logs.
                </p>
              </div>
              {serverStatus?.callerAuthorized && (
                <button
                  type="button"
                  disabled={testingConn}
                  onClick={() => void handleTestMailConnection(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  Test Server Env Mail
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {/* Outbound Brevo / SMTP */}
              <div className="space-y-2 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Outbound (Brevo API or Zoho SMTP)
                </div>
                <input
                  type="email"
                  value={byom.fromAddress}
                  onChange={(e) => setByom((p) => ({ ...p, fromAddress: e.target.value }))}
                  placeholder="From email: partnerships@yourdomain.com"
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                />
                <input
                  type="password"
                  autoComplete="off"
                  value={byom.brevoApiKey}
                  onChange={(e) => setByom((p) => ({ ...p, brevoApiKey: e.target.value }))}
                  placeholder="Brevo API Key (xkeysib-...) — optional if using Zoho SMTP"
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                />
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={byom.smtpHost}
                    onChange={(e) => setByom((p) => ({ ...p, smtpHost: e.target.value }))}
                    placeholder="smtppro.zoho.in"
                    className="col-span-2 px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="number"
                    value={byom.smtpPort}
                    onChange={(e) =>
                      setByom((p) => ({ ...p, smtpPort: Number(e.target.value) || 465 }))
                    }
                    className="px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="email"
                    value={byom.smtpUser}
                    onChange={(e) => setByom((p) => ({ ...p, smtpUser: e.target.value }))}
                    placeholder="Zoho SMTP email"
                    className="px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="password"
                    autoComplete="off"
                    value={byom.smtpPass}
                    onChange={(e) => setByom((p) => ({ ...p, smtpPass: e.target.value }))}
                    placeholder="Zoho App Password"
                    className="px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Inbound Zoho IMAP */}
              <div className="space-y-2 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Inbound Reply Sync (Zoho Mail IMAP)
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={byom.imapHost}
                    onChange={(e) => setByom((p) => ({ ...p, imapHost: e.target.value }))}
                    placeholder="imappro.zoho.in"
                    className="col-span-2 px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="number"
                    value={byom.imapPort}
                    onChange={(e) =>
                      setByom((p) => ({ ...p, imapPort: Number(e.target.value) || 993 }))
                    }
                    className="px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  />
                </div>
                <input
                  type="email"
                  value={byom.imapUser}
                  onChange={(e) => setByom((p) => ({ ...p, imapUser: e.target.value }))}
                  placeholder="Zoho mailbox: partnerships@yourdomain.com"
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                />
                <input
                  type="password"
                  autoComplete="off"
                  value={byom.imapPass}
                  onChange={(e) => setByom((p) => ({ ...p, imapPass: e.target.value }))}
                  placeholder="Zoho App Password (same as SMTP)"
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                />
                <div className="pt-1 flex justify-end">
                  <button
                    type="button"
                    disabled={testingConn}
                    onClick={() => void handleTestMailConnection(false)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white disabled:opacity-50 rounded-lg cursor-pointer"
                  >
                    {testingConn ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {testingConn ? 'Testing…' : 'Verify Live Connection'}
                  </button>
                </div>
              </div>
            </div>

            {testError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-800 dark:text-red-200 flex items-center gap-2"
              >
                <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{testError}</span>
              </div>
            )}

            {testResult && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-2.5 space-y-0.5">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center justify-between">
                    <span>Outbound · {testResult.outbound.provider}</span>
                    <span
                      className={
                        testResult.outbound.ok
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }
                    >
                      {testResult.outbound.tested
                        ? testResult.outbound.ok
                          ? 'Verified'
                          : 'Failed'
                        : 'Skipped'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    {testResult.outbound.detail}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-2.5 space-y-0.5">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center justify-between">
                    <span>Inbound · {testResult.inbound.provider}</span>
                    <span
                      className={
                        testResult.inbound.ok
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }
                    >
                      {testResult.inbound.tested
                        ? testResult.inbound.ok
                          ? 'Verified'
                          : 'Failed'
                        : 'Skipped'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    {testResult.inbound.detail}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Section 3: Autonomous Action Feed & Extracted D2C Deal Assets */}
      {latestCycle ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Latest Autonomous Cycle Report{' '}
                {latestCycle.simulationMode ? '(End-to-End D2C Simulation)' : `(${latestCycle.inboxSource})`}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                Completed {new Date(latestCycle.completedAt).toLocaleString()} · Mode: {latestCycle.mode}
              </p>
            </div>
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F19] px-3 py-2">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Replies Scanned</div>
              <div className="text-base font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {latestCycle.scannedInboxCount}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F19] px-3 py-2">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Hot Deals</div>
              <div className="text-base font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                {latestCycle.summary.hotDealsCount}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F19] px-3 py-2">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">D2C Assets Extracted</div>
              <div className="text-base font-semibold font-mono tabular-nums text-[#1D4ED8] dark:text-[#60A5FA]">
                {latestCycle.summary.d2cAssetsExtractedCount}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F19] px-3 py-2">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Follow-Ups</div>
              <div className="text-base font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {latestCycle.summary.followUpsSentCount + latestCycle.summary.followUpsDraftedCount}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F19] px-3 py-2">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Opt-Outs Blocked</div>
              <div className="text-base font-semibold font-mono tabular-nums text-red-600 dark:text-red-400">
                {latestCycle.summary.optOutsSuppressedCount}
              </div>
            </div>
          </div>

          {latestCycle.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/20 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 space-y-1">
              {latestCycle.warnings.map((w, i) => (
                <div key={i}>{w}</div>
              ))}
            </div>
          )}

          {/* Processed Inbound Replies */}
          {latestCycle.processedReplies.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <Inbox className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                Processed Inbound Replies ({latestCycle.processedReplies.length})
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
                {latestCycle.processedReplies.map((item) => {
                  const meta = INTENT_META[item.classification.intent];
                  const expanded = expandedReplyId === item.id;
                  const assets = item.classification.assets;
                  const hasAssets =
                    assets.productUrls.length > 0 ||
                    assets.couponCodes.length > 0 ||
                    assets.commissionRates.length > 0 ||
                    assets.referralEmails.length > 0;

                  return (
                    <div key={item.id} className="p-3.5 space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {item.companyName}
                            </span>
                            <span className="font-mono text-slate-500 dark:text-slate-400">
                              {item.fromEmail}
                            </span>
                            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                            <span className={`font-semibold ${meta.toneClass}`}>
                              {meta.label}
                            </span>
                            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                            <span className="text-slate-600 dark:text-slate-400 capitalize">
                              CRM -&gt; {item.classification.recommendedStage}
                            </span>
                          </div>
                          <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                            {item.subject}
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                            {item.classification.summary}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {item.actionTaken === 'suppress_no_reply' ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                              <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                              Suppressed (No Reply)
                            </span>
                          ) : item.sentMessageId ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              Auto-Sent
                            </span>
                          ) : item.replyBody ? (
                            <button
                              type="button"
                              disabled={Boolean(sendingActionIds[item.id])}
                              onClick={() => void handleSendDraftedReply(latestCycle.id, item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
                            >
                              {sendingActionIds[item.id] ? (
                                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <Send className="w-3 h-3" aria-hidden="true" />
                              )}
                              Approve &amp; Send
                            </button>
                          ) : null}

                          {item.replyBody && (
                            <button
                              type="button"
                              onClick={() => setExpandedReplyId(expanded ? null : item.id)}
                              className="text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline cursor-pointer"
                            >
                              {expanded ? 'Hide Reply' : 'View Auto-Reply'}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Extracted D2C Deal Assets */}
                      {hasAssets && (
                        <div className="rounded-lg border border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/15 p-2.5 space-y-1.5 text-[11px]">
                          <div className="font-semibold text-emerald-900 dark:text-emerald-300">
                            Extracted D2C / Deal Assets (Synced to CRM Notes)
                          </div>
                          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-slate-700 dark:text-slate-300">
                            {assets.couponCodes.length > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <Tag className="w-3 h-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                                Coupon:{' '}
                                <strong className="font-mono text-slate-900 dark:text-slate-100">
                                  {assets.couponCodes.join(', ')}
                                </strong>
                              </span>
                            )}
                            {assets.commissionRates.length > 0 && (
                              <span>
                                Terms:{' '}
                                <strong className="font-mono text-slate-900 dark:text-slate-100">
                                  {assets.commissionRates.join(', ')}
                                </strong>
                              </span>
                            )}
                            {assets.referralEmails.length > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <UserPlus className="w-3 h-3 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                                Referral Added:{' '}
                                <strong className="font-mono text-slate-900 dark:text-slate-100">
                                  {assets.referralEmails.join(', ')}
                                </strong>
                              </span>
                            )}
                          </div>
                          {assets.productUrls.length > 0 && (
                            <div className="flex flex-wrap gap-2 pt-0.5">
                              {assets.productUrls.map((url) => (
                                <a
                                  key={url}
                                  href={url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-mono text-[#1D4ED8] dark:text-[#60A5FA] hover:underline break-all"
                                >
                                  <Link2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                                  {url}
                                  <ExternalLink className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Autonomous Reply Preview */}
                      {expanded && item.replyBody && (
                        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] p-3 space-y-1.5 text-xs">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            Subject: {item.replySubject}
                          </div>
                          <pre className="font-sans text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                            {item.replyBody}
                          </pre>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Automated Follow-Ups Queue */}
          {latestCycle.followUps.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Smart Follow-Up Queue ({latestCycle.followUps.length} silent leads)
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
                {latestCycle.followUps.map((fu) => (
                  <div
                    key={fu.id}
                    className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-x-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {fu.companyName}
                        </span>
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          {fu.contactEmail}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400 font-mono">
                          Follow-Up #{fu.touchNumber} ({fu.daysSinceLastOutbound}d silent)
                        </span>
                      </div>
                      <div className="text-slate-600 dark:text-slate-400 truncate">
                        {fu.subject} — {fu.body.replace(/\s+/g, ' ').slice(0, 120)}
                      </div>
                    </div>
                    {fu.status === 'sent' ? (
                      <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                        Sent via {fu.provider}
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={Boolean(sendingActionIds[fu.id])}
                        onClick={() => void handleSendFollowUp(latestCycle.id, fu)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md cursor-pointer shrink-0 whitespace-nowrap"
                      >
                        {sendingActionIds[fu.id] ? (
                          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <Send className="w-3 h-3" aria-hidden="true" />
                        )}
                        Send Follow-Up
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] p-6 text-center space-y-2">
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Ready to test the full Research -&gt; Send -&gt; Receive -&gt; D2C Close loop
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
            Click <strong>Simulate Full D2C Loop</strong> above to watch Agent Kova classify incoming D2C brand replies, extract product URLs &amp; coupon codes, block opt-outs, import referrals, queue Day-3 follow-ups, and update your CRM automatically.
          </p>
        </div>
      )}
    </div>
  );
}
