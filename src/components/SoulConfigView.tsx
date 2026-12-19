import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  Check,
  Cpu,
  Download,
  FileCode2,
  KeyRound,
  Laptop,
  Lock,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { auth, getFirebaseIdToken } from '../lib/firebase';
import { runClientCryptoSelfTest } from '../lib/clientCryptoVault';
import { formatActiveModelBadge } from '../lib/localLlm';
import { ApprovalGovernancePanel } from './ApprovalGovernancePanel';
import { FreeRouterApiPanel } from './FreeRouterApiPanel';
import { HarnessPanel } from './HarnessPanel';
import { IntegrationReadinessCard } from './IntegrationReadinessCard';
import { SecretsHubPanel } from './SecretsHubPanel';
import type {
  AgentSoul,
  ApprovalAuditEntry,
  ApprovalPolicyConfig,
  AutonomyMode,
  BudgetConfigState,
  LlmRuntimeConfig,
  ThinkingDepth,
} from '../lib/types';

interface SecurityAuditEntryDto {
  seq: number;
  timestamp: string;
  event: string;
  outcome: 'allowed' | 'blocked' | 'info';
  route: string;
  actorHint: string;
  hash: string;
}

interface SecurityPostureDto {
  encryptionCipher: string;
  keyDerivation: string;
  authVerification: string;
  clientVault: string;
  firestoreIsolation: string;
  ssrfProtection: string;
  sandboxIsolation: string;
  secretHostBinding: string;
  auditChainValid: boolean;
  auditEntryCount: number;
  customMasterKeyConfigured?: boolean;
  auditHeadHash?: string;
  recentAuditEvents: SecurityAuditEntryDto[];
  callerAuthorized: boolean;
}

interface SoulConfigViewProps {
  soul: AgentSoul;
  llmConfig: LlmRuntimeConfig;
  approvalPolicy?: ApprovalPolicyConfig;
  approvalAuditLog?: ApprovalAuditEntry[];
  onUpdateApprovalPolicy?: (updates: Partial<ApprovalPolicyConfig>) => void;
  onRevokeApprovalRule?: (
    scope: 'conversation' | 'always',
    ruleKey: string,
    sessionId?: string,
  ) => void;
  onResetApprovalPolicy?: () => void;
  onOpenModelHub: () => void;
  onOpenGoogleWorkspace?: () => void;
  onOpenWindowsDesktop: () => void;
  onSaveSoul: (updates: Partial<Omit<AgentSoul, 'id' | 'createdAt' | 'updatedAt'>>) => void;
  onExportWorkspaceJson: () => void;
}

const AUTONOMY_MODES: Array<{ value: AutonomyMode; label: string; summary: string }> = [
  {
    value: 'supervised',
    label: 'Supervised',
    summary: 'Prioritizes concise plans and asks before major structural changes.',
  },
  {
    value: 'balanced',
    label: 'Balanced',
    summary: 'Autonomously runs search, compute, and artifacts while logging transparent traces.',
  },
  {
    value: 'autonomous',
    label: 'Autonomous',
    summary: 'Proactively stores durable memories, forges reusable skills, and delivers full specs.',
  },
];

export function SoulConfigView({
  soul,
  llmConfig,
  approvalPolicy,
  approvalAuditLog = [],
  onUpdateApprovalPolicy,
  onRevokeApprovalRule,
  onResetApprovalPolicy,
  onOpenModelHub,
  onOpenGoogleWorkspace,
  onOpenWindowsDesktop,
  onSaveSoul,
  onExportWorkspaceJson,
}: SoulConfigViewProps) {
  const [agentName, setAgentName] = useState(soul.agentName);
  const [roleTitle, setRoleTitle] = useState(soul.roleTitle);
  const [soulMarkdown, setSoulMarkdown] = useState(soul.soulMarkdown);
  const [autonomyMode, setAutonomyMode] = useState<AutonomyMode>(soul.autonomyMode);
  const [defaultThinkingLevel, setDefaultThinkingLevel] = useState<ThinkingDepth>(
    soul.defaultThinkingLevel,
  );
  const [enableWebSearch, setEnableWebSearch] = useState(soul.enableWebSearch);
  const [autoSaveMemories, setAutoSaveMemories] = useState(soul.autoSaveMemories);
  const [savedNotice, setSavedNotice] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [budget, setBudget] = useState<BudgetConfigState | null>(null);
  const [budgetLimitInput, setBudgetLimitInput] = useState('6000');
  const [hardStopInput, setHardStopInput] = useState(true);
  const [budgetBusy, setBudgetBusy] = useState(false);
  const [budgetNotice, setBudgetNotice] = useState<string | null>(null);
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [securityPosture, setSecurityPosture] = useState<SecurityPostureDto | null>(null);
  const [cryptoTestBusy, setCryptoTestBusy] = useState(false);
  const [cryptoTestResult, setCryptoTestResult] = useState<{
    ok: boolean;
    durationMs: number;
    algorithm: string;
    keyDerivation: string;
  } | null>(null);
  const [cryptoTestError, setCryptoTestError] = useState<string | null>(null);

  useEffect(() => {
    setAgentName(soul.agentName);
    setRoleTitle(soul.roleTitle);
    setSoulMarkdown(soul.soulMarkdown);
    setAutonomyMode(soul.autonomyMode);
    setDefaultThinkingLevel(soul.defaultThinkingLevel);
    setEnableWebSearch(soul.enableWebSearch);
    setAutoSaveMemories(soul.autoSaveMemories);
  }, [soul]);

  const loadProtectedConfigs = useCallback(async () => {
    const idToken = await getFirebaseIdToken();
    const headers: Record<string, string> = {};
    if (idToken) headers.Authorization = `Bearer ${idToken}`;

    try {
      const budgetRes = await fetch('/api/budget', { headers });
      if (budgetRes.ok) {
        const data = (await budgetRes.json()) as BudgetConfigState;
        setBudget(data);
        setBudgetLimitInput(String(data.maxInr));
        setHardStopInput(data.hardStopEnabled);
      }
    } catch {
      // Non-blocking initial fetch
    }

    try {
      const secRes = await fetch('/api/security/status', { headers });
      if (secRes.ok) {
        const data = (await secRes.json()) as SecurityPostureDto;
        setSecurityPosture(data);
      }
    } catch {
      // Non-blocking initial fetch
    }
  }, []);

  useEffect(() => {
    void loadProtectedConfigs();
    const unsub = onAuthStateChanged(auth, () => {
      void loadProtectedConfigs();
    });
    return () => unsub();
  }, [loadProtectedConfigs]);

  const handleRunCryptoSelfTest = async () => {
    setCryptoTestBusy(true);
    setCryptoTestError(null);
    try {
      const result = await runClientCryptoSelfTest();
      setCryptoTestResult(result);
    } catch (err) {
      setCryptoTestError(err instanceof Error ? err.message : 'Browser Web Crypto self-test failed.');
    } finally {
      setCryptoTestBusy(false);
    }
  };

  const handleSaveBudget = async () => {
    const parsedMax = Number(budgetLimitInput);
    if (!Number.isFinite(parsedMax) || parsedMax < 0 || parsedMax > 1_000_000) {
      setBudgetError('Enter a valid spend limit between ₹0 and ₹1,000,000.');
      return;
    }
    setBudgetBusy(true);
    setBudgetError(null);
    setBudgetNotice(null);
    try {
      const idToken = await getFirebaseIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (idToken) headers.Authorization = `Bearer ${idToken}`;
      const res = await fetch('/api/budget/config', {
        method: 'POST',
        headers,
        body: JSON.stringify({ maxInr: parsedMax, hardStopEnabled: hardStopInput }),
      });
      const data = (await res.json()) as BudgetConfigState & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save budget settings.');
      }
      setBudget(data);
      setBudgetLimitInput(String(data.maxInr));
      setHardStopInput(data.hardStopEnabled);
      setBudgetNotice('Budget cap updated');
      setTimeout(() => setBudgetNotice(null), 2200);
    } catch (err) {
      setBudgetError(err instanceof Error ? err.message : 'Failed to update budget.');
    } finally {
      setBudgetBusy(false);
    }
  };

  const handleResetBudget = async () => {
    setBudgetBusy(true);
    setBudgetError(null);
    setBudgetNotice(null);
    try {
      const idToken = await getFirebaseIdToken();
      const headers: Record<string, string> = {};
      if (idToken) headers.Authorization = `Bearer ${idToken}`;
      const res = await fetch('/api/budget/reset', { method: 'POST', headers });
      const data = (await res.json()) as BudgetConfigState & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to reset tracked spend.');
      }
      setBudget(data);
      setBudgetNotice('Tracked spend reset to ₹0');
      setTimeout(() => setBudgetNotice(null), 2200);
    } catch (err) {
      setBudgetError(err instanceof Error ? err.message : 'Failed to reset budget.');
    } finally {
      setBudgetBusy(false);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!agentName.trim() || !roleTitle.trim() || !soulMarkdown.trim()) {
      setValidationError('Agent name, role title, and SOUL.md instructions are required.');
      return;
    }
    setValidationError(null);
    onSaveSoul({
      agentName: agentName.trim(),
      roleTitle: roleTitle.trim(),
      soulMarkdown: soulMarkdown.trim(),
      autonomyMode,
      defaultThinkingLevel,
      enableWebSearch,
      autoSaveMemories,
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2200);
  };

  const handleDownloadSoulMd = () => {
    const blob = new Blob([soulMarkdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'SOUL.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadBrandAsset = async (assetPath: string, filename: string) => {
    try {
      const res = await fetch(assetPath);
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      // Fallback to direct anchor download
      const a = document.createElement('a');
      a.href = assetPath;
      a.download = filename;
      a.click();
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 py-6 bg-[#FAFAFA] dark:bg-[#111114]">
      <div className="max-w-6xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            Soul &amp; Identity
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
            Configure Kova’s core persona, operating principles, default reasoning posture, and portable repository exports.
          </p>
        </div>

        {/* Official Brand Logo & Google OAuth Branding Downloads */}
        <section className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <img
              src="/agentkova-logo-120x120.png"
              alt="Agent Kova official logo"
              referrerPolicy="no-referrer"
              className="w-14 h-14 rounded-xl border border-zinc-200 dark:border-zinc-700 shrink-0 object-cover"
            />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Agent Kova Brand Logo &amp; OAuth Icon
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                Square PNG ready for Google Cloud Auth Platform Branding (120×120px) and app listings.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                void handleDownloadBrandAsset(
                  '/agentkova-logo-120x120.png',
                  'agentkova-logo-120x120.png',
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Download 120×120 PNG (Google OAuth)
            </button>
            <button
              type="button"
              onClick={() =>
                void handleDownloadBrandAsset(
                  '/pwa-512x512.png',
                  'agentkova-logo-512x512.png',
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Download 512×512 PNG
            </button>
          </div>
        </section>

        <IntegrationReadinessCard
          onOpenModelHub={onOpenModelHub}
          onOpenGoogleWorkspace={onOpenGoogleWorkspace}
        />

        <FreeRouterApiPanel />

        <form onSubmit={handleSave} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Identity & SOUL.md */}
          <div className="lg:col-span-8 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 space-y-5">
            {validationError && (
              <p
                role="alert"
                className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2"
              >
                {validationError}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="soul-agent-name"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Agent Name
                </label>
                <input
                  id="soul-agent-name"
                  type="text"
                  value={agentName}
                  onChange={(e) => setAgentName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
              <div>
                <label
                  htmlFor="soul-role-title"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Primary Role
                </label>
                <input
                  id="soul-role-title"
                  type="text"
                  value={roleTitle}
                  onChange={(e) => setRoleTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="soul-markdown"
                  className="text-xs font-medium text-zinc-700 dark:text-zinc-300"
                >
                  Core Constitution (SOUL.md)
                </label>
                <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                  {soulMarkdown.length.toLocaleString('en-US')} / 12,000 chars
                </span>
              </div>
              <textarea
                id="soul-markdown"
                rows={16}
                value={soulMarkdown}
                onChange={(e) => setSoulMarkdown(e.target.value)}
                className="w-full px-3.5 py-3 text-sm font-mono leading-relaxed bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                Changes take effect immediately on the next mission turn.
              </span>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {savedNotice ? (
                  <>
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    Saved
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    Save Identity
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Right Column: Autonomy & Git Export */}
          <div className="lg:col-span-4 space-y-6">
            <section className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 space-y-4">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Autonomy & Runtime Policy
              </h2>

              <div className="space-y-2">
                <span className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Autonomy Mode
                </span>
                <div className="space-y-2">
                  {AUTONOMY_MODES.map((mode) => (
                    <button
                      key={mode.value}
                      type="button"
                      onClick={() => setAutonomyMode(mode.value)}
                      className={`w-full text-left px-3.5 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                        autonomyMode === mode.value
                          ? 'border-[#1D4ED8] bg-[#1D4ED8]/5 dark:border-[#3B82F6] dark:bg-[#3B82F6]/10'
                          : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                      }`}
                    >
                      <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        {mode.label}
                      </div>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                        {mode.summary}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="default-thinking"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Default Reasoning Depth
                </label>
                <select
                  id="default-thinking"
                  value={defaultThinkingLevel}
                  onChange={(e) => setDefaultThinkingLevel(e.target.value as ThinkingDepth)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                >
                  <option value="LOW">Fast (LOW)</option>
                  <option value="MEDIUM">Balanced (MEDIUM)</option>
                  <option value="HIGH">Deep (HIGH)</option>
                  <option value="XHIGH">Max Agentic Depth (XHIGH)</option>
                </select>
              </div>

              <div className="space-y-3 pt-1">
                <label className="flex items-start justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                      Live Web Grounding
                    </div>
                    <div className="text-xs text-zinc-500 dark:text-zinc-400">
                      Enable Google Search and URL Context by default.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={enableWebSearch}
                    onChange={(e) => setEnableWebSearch(e.target.checked)}
                    className="mt-1 h-4 w-4 accent-[#1D4ED8]"
                  />
                </label>

                <label className="flex items-start justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                      Auto-Save Durable Memories
                    </div>
                    <div className="text-xs text-zinc-500 dark:text-zinc-400">
                      Let Kova store new preferences and decisions via memory_store.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={autoSaveMemories}
                    onChange={(e) => setAutoSaveMemories(e.target.checked)}
                    className="mt-1 h-4 w-4 accent-[#1D4ED8]"
                  />
                </label>
              </div>
            </section>
          </div>
        </form>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 space-y-6">
            {approvalPolicy && onUpdateApprovalPolicy && onRevokeApprovalRule && (
              <ApprovalGovernancePanel
                policy={approvalPolicy}
                auditLog={approvalAuditLog}
                onUpdatePolicy={onUpdateApprovalPolicy}
                onRevokeRule={onRevokeApprovalRule}
                onResetPolicy={onResetApprovalPolicy}
              />
            )}

            <section
              aria-label="Cryptographic Security and Zero-Trust Shield"
              className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Lock className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                      Cryptographic Security &amp; Zero-Trust Shield
                    </h2>
                  </div>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-2xl">
                    End-to-end cryptographic isolation protects your API keys, business email credentials,
                    Firestore data, code sandbox, and agent runs from cross-user leaks and tampering.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={cryptoTestBusy}
                  onClick={() => void handleRunCryptoSelfTest()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors cursor-pointer shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  {cryptoTestBusy ? 'Testing AES-256-GCM…' : 'Run Live Web Crypto Self-Test'}
                </button>
              </div>

              {cryptoTestError && (
                <p
                  role="alert"
                  className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2"
                >
                  {cryptoTestError}
                </p>
              )}

              {cryptoTestResult && (
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/25 px-3.5 py-2.5 text-xs text-emerald-900 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                    {cryptoTestResult.ok ? 'Verified in Browser:' : 'Check failed:'} {cryptoTestResult.algorithm}
                  </span>
                  <span className="font-mono text-xs text-emerald-700 dark:text-emerald-300">
                    {cryptoTestResult.keyDerivation} · {cryptoTestResult.durationMs}ms
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {[
                  {
                    label: 'Authenticated Encryption',
                    value:
                      securityPosture?.encryptionCipher ??
                      'AES-256-GCM (96-bit CSPRNG IV + 128-bit Auth Tag + AAD)',
                  },
                  {
                    label: 'Domain Key Derivation',
                    value:
                      securityPosture?.keyDerivation ??
                      'HKDF-SHA256 (RFC 5869 domain-separated 256-bit keys)',
                  },
                  {
                    label: 'Identity Verification',
                    value:
                      securityPosture?.authVerification ??
                      'RS256 Firebase JWT verified against Google X.509 certificates',
                  },
                  {
                    label: 'Browser Zero-Knowledge Vault',
                    value:
                      securityPosture?.clientVault ??
                      'Web Crypto API AES-GCM-256 + PBKDF2-SHA256 (210,000 iterations)',
                  },
                  {
                    label: 'Database Tenant Isolation',
                    value:
                      securityPosture?.firestoreIsolation ??
                      'Default-deny Zero-Trust rules (verified owner UID + strict schema allowlists)',
                  },
                  {
                    label: 'Secret Host Pinning',
                    value:
                      securityPosture?.secretHostBinding ??
                      'Per-provider destination host pinning + internal mail/infra secret blocklist',
                  },
                  {
                    label: 'SSRF & DNS Protection',
                    value:
                      securityPosture?.ssrfProtection ??
                      'Hop-by-hop DNS resolution + private/loopback/metadata IP blocklist',
                  },
                  {
                    label: 'Code Sandbox Confinement',
                    value:
                      securityPosture?.sandboxIsolation ??
                      'Node.js --permission filesystem confinement + static dangerous-module guard',
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#111114] p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        {item.label}
                      </span>
                      <span className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300 bg-emerald-600/15 px-1.5 py-0.5 rounded">
                        Active
                      </span>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-snug">
                      {item.value}
                    </p>
                  </div>
                ))}
              </div>

              {securityPosture?.callerAuthorized && (
                <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#111114] p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      <KeyRound className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                      Owner SHA-256 Hash-Chained Audit Ledger
                    </div>
                    <span className="text-xs font-mono text-emerald-700 dark:text-emerald-300">
                      Chain {securityPosture.auditChainValid ? 'Intact' : 'Broken'} · {securityPosture.auditEntryCount} entries
                    </span>
                  </div>
                  {securityPosture.auditHeadHash && (
                    <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400 break-all">
                      Head SHA-256: {securityPosture.auditHeadHash}
                    </div>
                  )}
                  <div className="text-xs text-zinc-600 dark:text-zinc-400">
                    Master Key Mode:{' '}
                    <strong className="text-zinc-900 dark:text-zinc-100">
                      {securityPosture.customMasterKeyConfigured
                        ? 'Persistent VAULT_MASTER_KEY configured'
                        : 'Ephemeral 256-bit CSPRNG process key (set VAULT_MASTER_KEY in Vercel for persistent signing across deploys)'}
                    </strong>
                  </div>
                  {securityPosture.recentAuditEvents.length > 0 && (
                    <div className="max-h-36 overflow-y-auto divide-y divide-zinc-200 dark:divide-zinc-800 border-t border-zinc-200 dark:border-zinc-800 pt-1">
                      {securityPosture.recentAuditEvents.slice(0, 6).map((evt) => (
                        <div
                          key={`${evt.seq}_${evt.hash}`}
                          className="py-1.5 flex items-center justify-between gap-2 text-xs font-mono"
                        >
                          <span className="truncate text-zinc-700 dark:text-zinc-300">
                            #{evt.seq} [{evt.outcome.toUpperCase()}] {evt.event} ({evt.route})
                          </span>
                          <span className="text-zinc-400 shrink-0">{evt.hash.slice(0, 10)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            <SecretsHubPanel />

            <HarnessPanel />
          </div>

          <div className="lg:col-span-4 space-y-6">
            <section className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                  Spend Cap & Hard Stop
                </h2>
                {budget && (
                  <span className="text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-300">
                    ₹{budget.spentInr.toFixed(2)} / ₹{budget.maxInr.toLocaleString('en-IN')}
                  </span>
                )}
              </div>

              {budget && (
                <div className="space-y-1.5">
                  <div className="h-2 w-full rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        budget.locked ? 'bg-red-600' : 'bg-[#1D4ED8] dark:bg-[#3B82F6]'
                      }`}
                      style={{
                        width: `${Math.min(
                          100,
                          budget.maxInr > 0 ? Math.round((budget.spentInr / budget.maxInr) * 100) : 100,
                        )}%`,
                      }}
                    />
                  </div>
                  <div className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                    {budget.totalPromptTokens.toLocaleString('en-IN')} in ·{' '}
                    {(budget.totalOutputTokens + budget.totalThoughtTokens).toLocaleString('en-IN')} out/think ·{' '}
                    {budget.requestCount} calls
                  </div>
                </div>
              )}

              {budget?.locked && (
                <p
                  role="alert"
                  className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2"
                >
                  Hard stop triggered. All Gemini calls are blocked until you reset the counter or raise the limit.
                </p>
              )}

              {budgetError && (
                <p
                  role="alert"
                  className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2"
                >
                  {budgetError}
                </p>
              )}

              <div>
                <label
                  htmlFor="budget-max-inr"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                >
                  Hard Spend Limit (INR)
                </label>
                <input
                  id="budget-max-inr"
                  type="number"
                  min={0}
                  max={1000000}
                  step={100}
                  value={budgetLimitInput}
                  onChange={(e) => setBudgetLimitInput(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <label className="flex items-start justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                    Strict Hard-Stop at Limit
                  </div>
                  <div className="text-xs text-zinc-500 dark:text-zinc-400">
                    Block every agent, vision, mini, and decision call once limit is reached.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={hardStopInput}
                  onChange={(e) => setHardStopInput(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-[#1D4ED8]"
                />
              </label>

              <div className="flex items-center gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={budgetBusy}
                  onClick={handleSaveBudget}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                >
                  {budgetNotice ? (
                    <>
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      {budgetNotice}
                    </>
                  ) : (
                    'Apply Cap'
                  )}
                </button>
                <button
                  type="button"
                  disabled={budgetBusy}
                  onClick={handleResetBudget}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Reset
                </button>
              </div>

              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                Uses conservative Pro pricing (₹87/USD) so Kova stops early rather than overspending. Keep Google Cloud Billing disabled or capped in your Google Cloud Console as an account-level safeguard.
              </p>
            </section>

            <section className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  Local LLMs &amp; Model Engine
                </h2>
              </div>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Active engine:{' '}
                <strong className="font-mono text-zinc-900 dark:text-zinc-100">
                  {formatActiveModelBadge(llmConfig)}
                </strong>
                . Connect Ollama, LM Studio, vLLM, llama.cpp, Jan, or any OpenAI-compatible server directly from your device.
              </p>
              <button
                type="button"
                onClick={onOpenModelHub}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors cursor-pointer"
              >
                <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
                Configure Local LLMs &amp; Models
              </button>
            </section>

            <section className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                <Laptop className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                Windows Desktop App
              </h2>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Install Kova as a standalone Windows 10/11 desktop app or download the 1-click launcher with Ollama CORS configured.
              </p>
              <button
                type="button"
                onClick={onOpenWindowsDesktop}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Download / Install Windows App
              </button>
            </section>

            <section className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Portable Repository Export
              </h2>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Download your agent’s complete memory vault, skills registry, automations, and identity for version control.
              </p>
              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  onClick={onExportWorkspaceJson}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-800 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Download kova-workspace.json
                </button>
                <button
                  type="button"
                  onClick={handleDownloadSoulMd}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-800 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Download SOUL.md
                </button>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
