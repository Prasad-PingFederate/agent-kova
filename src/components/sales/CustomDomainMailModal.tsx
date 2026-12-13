import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  Mail,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  buildProviderEnvSnippet,
  CUSTOM_MAIL_PROVIDERS,
  extractValidPublicDomain,
  getCustomMailProvider,
  type CustomMailProviderId,
  type CustomSenderProfile,
  type DomainDnsCheckResult,
} from '../../lib/customDomainMail';
import type { SalesMailStatus } from '../../lib/salesMailEngine';

interface CustomDomainMailModalProps {
  open: boolean;
  mailStatus: SalesMailStatus | null;
  profile: CustomSenderProfile;
  refreshingStatus?: boolean;
  onClose: () => void;
  onSaveProfile: (next: CustomSenderProfile) => void;
  onRefreshServerStatus: () => void | Promise<void>;
}

export function CustomDomainMailModal({
  open,
  mailStatus,
  profile,
  refreshingStatus = false,
  onClose,
  onSaveProfile,
  onRefreshServerStatus,
}: CustomDomainMailModalProps) {
  const [draft, setDraft] = useState<CustomSenderProfile>(profile);
  const [checkingDns, setCheckingDns] = useState(false);
  const [dnsError, setDnsError] = useState<string | null>(null);
  const [dnsResult, setDnsResult] = useState<DomainDnsCheckResult | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(profile);
      setDnsError(null);
    }
  }, [open, profile]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const activeProvider = useMemo(
    () => getCustomMailProvider(draft.providerId),
    [draft.providerId],
  );

  const envSnippet = useMemo(() => buildProviderEnvSnippet(draft), [draft]);
  const parsedDomain = useMemo(() => extractValidPublicDomain(draft.fromEmail), [draft.fromEmail]);

  const domainMatchesServer = useMemo(() => {
    if (!mailStatus?.configured || !parsedDomain) return false;
    const allowed = mailStatus.allowedDomains ?? [];
    if (allowed.includes(parsedDomain)) return true;
    const serverDomain = mailStatus.fromAddress
      ? extractValidPublicDomain(mailStatus.fromAddress)
      : null;
    return serverDomain === parsedDomain;
  }, [mailStatus, parsedDomain]);

  if (!open) return null;

  const handleCopy = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800);
  };

  const handleCheckDns = async () => {
    const target = draft.fromEmail.trim();
    if (!extractValidPublicDomain(target)) {
      setDnsError('Enter a valid custom business email or domain first (e.g. sales@yourcompany.com).');
      return;
    }
    setCheckingDns(true);
    setDnsError(null);
    try {
      const res = await fetch('/api/sales/mail/check-domain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          domainOrEmail: target,
          providerId: draft.providerId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as DomainDnsCheckResult & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || `DNS check failed (HTTP ${res.status}).`);
      }
      setDnsResult(data);
    } catch (err) {
      setDnsError(err instanceof Error ? err.message : 'Unable to check domain DNS right now.');
    } finally {
      setCheckingDns(false);
    }
  };

  const handleSave = () => {
    onSaveProfile({
      ...draft,
      senderName: draft.senderName.trim(),
      fromEmail: draft.fromEmail.trim().toLowerCase(),
      replyToEmail: draft.replyToEmail.trim().toLowerCase(),
      customSmtpHost: draft.customSmtpHost?.trim() || undefined,
      customImapHost: draft.customImapHost?.trim() || undefined,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="custom-domain-mail-modal-title"
        className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4 shrink-0">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Mail className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
              <h2
                id="custom-domain-mail-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                Connect Any Custom Domain Email
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Works with any business domain — Brevo, Resend, Zoho Mail (.com/.in/.eu), Google Workspace, Microsoft 365, Hostinger, or Custom SMTP.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close custom domain mail setup"
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Live Connected Server Summary */}
          <div
            className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs ${
              mailStatus?.configured
                ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-950 dark:text-emerald-200'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] text-slate-700 dark:text-slate-300'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {mailStatus?.configured ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              ) : (
                <Globe className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
              )}
              <div className="min-w-0">
                {mailStatus?.configured ? (
                  <>
                    <span className="font-semibold">Server mail active:</span>{' '}
                    <span className="font-mono">{mailStatus.fromAddress}</span>{' '}
                    <span className="opacity-80">({mailStatus.providerLabel})</span>
                  </>
                ) : (
                  <span>
                    <strong className="font-semibold">No custom domain active on server yet.</strong>{' '}
                    Follow the 3 steps below to connect any custom domain mailbox.
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              disabled={refreshingStatus}
              onClick={() => void onRefreshServerStatus()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium border border-current/25 rounded-md hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-50 cursor-pointer shrink-0"
            >
              {refreshingStatus ? (
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
              )}
              Re-check Server
            </button>
          </div>

          {/* Step 1: Universal Provider Picker */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              1. Choose Your Sending Provider
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {CUSTOM_MAIL_PROVIDERS.map((provider) => {
                const selected = draft.providerId === provider.id;
                return (
                  <button
                    key={provider.id}
                    type="button"
                    onClick={() => {
                      setDraft((prev) => ({
                        ...prev,
                        providerId: provider.id as CustomMailProviderId,
                      }));
                      setDnsResult(null);
                    }}
                    className={`text-left p-2.5 rounded-xl border transition-colors cursor-pointer ${
                      selected
                        ? 'border-[#1D4ED8] dark:border-[#60A5FA] bg-[#1D4ED8]/6 dark:bg-[#3B82F6]/15'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-[#0B0F19]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {provider.name}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {provider.badge} · {provider.mode === 'api' ? 'REST API' : 'SMTP / IMAP'}
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {activeProvider.summary}
            </p>
          </div>

          {/* Step 2: Custom Domain Identity & Live DNS Checker */}
          <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/50 dark:bg-[#0B0F19]/60">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              2. Your Custom Domain Email &amp; Live DNS Verification
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  Custom Domain Email (From)
                </span>
                <input
                  type="email"
                  value={draft.fromEmail}
                  onChange={(e) => setDraft((prev) => ({ ...prev, fromEmail: e.target.value }))}
                  placeholder="sales@yourcompany.com"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  Sender Display Name
                </span>
                <input
                  type="text"
                  value={draft.senderName}
                  onChange={(e) => setDraft((prev) => ({ ...prev, senderName: e.target.value }))}
                  placeholder="Alex | Your Brand"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </label>

              <label className="block space-y-1 sm:col-span-2">
                <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  Reply-To Email (Optional — leave blank to receive replies at your From email)
                </span>
                <input
                  type="email"
                  value={draft.replyToEmail}
                  onChange={(e) => setDraft((prev) => ({ ...prev, replyToEmail: e.target.value }))}
                  placeholder="Optional: inbox@yourcompany.com"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </label>
            </div>

            {draft.providerId === 'custom_smtp' && (
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-1">
                <label className="block space-y-1 sm:col-span-3">
                  <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                    SMTP Host
                  </span>
                  <input
                    type="text"
                    value={draft.customSmtpHost ?? ''}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, customSmtpHost: e.target.value }))
                    }
                    placeholder="smtp.yourprovider.com"
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                    SMTP Port
                  </span>
                  <input
                    type="number"
                    value={draft.customSmtpPort ?? 587}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        customSmtpPort: Number(e.target.value) || 587,
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100"
                  />
                </label>
                <label className="block space-y-1 sm:col-span-3">
                  <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                    IMAP Host (Optional for reply sync)
                  </span>
                  <input
                    type="text"
                    value={draft.customImapHost ?? ''}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, customImapHost: e.target.value }))
                    }
                    placeholder="imap.yourprovider.com"
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                    IMAP Port
                  </span>
                  <input
                    type="number"
                    value={draft.customImapPort ?? 993}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        customImapPort: Number(e.target.value) || 993,
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100"
                  />
                </label>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {domainMatchesServer && parsedDomain ? (
                  <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                    Verified on server: you can send from any alias @{parsedDomain} right away.
                  </span>
                ) : parsedDomain ? (
                  <span>
                    Check live MX, SPF &amp; DMARC records for{' '}
                    <strong className="font-mono text-slate-700 dark:text-slate-200">{parsedDomain}</strong>.
                  </span>
                ) : (
                  <span>Enter any custom business email to verify its domain DNS live.</span>
                )}
              </div>
              <button
                type="button"
                disabled={checkingDns || !draft.fromEmail.trim()}
                onClick={() => void handleCheckDns()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
              >
                {checkingDns ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                Verify Domain DNS Live
              </button>
            </div>

            {dnsError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-800 dark:text-red-200 flex items-center gap-2"
              >
                <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{dnsError}</span>
              </div>
            )}

            {dnsResult && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Live DNS Audit — <span className="font-mono">{dnsResult.domain}</span>
                  </div>
                  <div className="text-xs font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                    Deliverability Readiness: {dnsResult.readinessScore}/100
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 space-y-1">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center justify-between">
                      <span>MX (Inbox)</span>
                      <span className={dnsResult.hasMx ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                        {dnsResult.hasMx ? 'Active' : 'Missing'}
                      </span>
                    </div>
                    <div className="text-slate-600 dark:text-slate-400 truncate">
                      {dnsResult.detectedInboxProvider}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 space-y-1">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center justify-between">
                      <span>SPF ({activeProvider.id.split('_')[0].toUpperCase()})</span>
                      <span
                        className={
                          dnsResult.spfIncludesProvider
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }
                      >
                        {dnsResult.spfIncludesProvider ? 'Authorized' : 'Update SPF'}
                      </span>
                    </div>
                    <div className="text-slate-600 dark:text-slate-400 truncate font-mono">
                      {dnsResult.spfRecord || 'No SPF record found'}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 space-y-1">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center justify-between">
                      <span>DMARC</span>
                      <span className={dnsResult.dmarcRecord ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                        {dnsResult.dmarcRecord ? 'Active' : 'Recommended'}
                      </span>
                    </div>
                    <div className="text-slate-600 dark:text-slate-400 truncate font-mono">
                      {dnsResult.dmarcRecord || 'Not configured yet'}
                    </div>
                  </div>
                </div>

                {!dnsResult.spfIncludesProvider && (
                  <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800 p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        Recommended single merged SPF TXT record (Host: <code className="font-mono">@</code>)
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy('spf', dnsResult.recommendedMergedSpf)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline cursor-pointer"
                      >
                        {copiedKey === 'spf' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {copiedKey === 'spf' ? 'Copied' : 'Copy SPF'}
                      </button>
                    </div>
                    <div className="font-mono text-[11px] text-slate-800 dark:text-slate-200 break-all">
                      {dnsResult.recommendedMergedSpf}
                    </div>
                  </div>
                )}

                {!dnsResult.dmarcRecord && (
                  <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800 p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        Recommended DMARC TXT record (Host: <code className="font-mono">_dmarc</code>)
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy('dmarc', dnsResult.recommendedDmarc)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline cursor-pointer"
                      >
                        {copiedKey === 'dmarc' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {copiedKey === 'dmarc' ? 'Copied' : 'Copy DMARC'}
                      </button>
                    </div>
                    <div className="font-mono text-[11px] text-slate-800 dark:text-slate-200 break-all">
                      {dnsResult.recommendedDmarc}
                    </div>
                  </div>
                )}

                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  <strong className="text-slate-700 dark:text-slate-300">DKIM:</strong> {activeProvider.dkimHint}
                </p>
              </div>
            )}
          </div>

          {/* Step 3: Provider Steps & Copy-Ready Server Environment Variables */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                3. Activate Securely via Environment Variables (No Passwords in Browser)
              </div>
              {activeProvider.consoleUrl && (
                <a
                  href={activeProvider.consoleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                >
                  {activeProvider.consoleLabel}
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              )}
            </div>

            <ol className="list-decimal list-inside space-y-1 text-xs text-slate-600 dark:text-slate-400">
              {activeProvider.setupSteps.map((step, i) => (
                <li key={i} className="leading-relaxed">
                  {step}
                </li>
              ))}
            </ol>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-400">
                  Paste in Vercel → Settings → Environment Variables (Production) or Settings → Secrets, then Redeploy
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('env', envSnippet)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-md cursor-pointer shrink-0"
                >
                  {copiedKey === 'env' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copiedKey === 'env' ? 'Copied' : 'Copy Variables'}
                </button>
              </div>
              <pre className="text-[11px] font-mono leading-relaxed text-emerald-300 overflow-x-auto whitespace-pre-wrap break-all">
                {envSnippet}
              </pre>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F19] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            API keys &amp; passwords stay strictly on your server — never saved in browser storage.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
            >
              Save Sender Profile
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
