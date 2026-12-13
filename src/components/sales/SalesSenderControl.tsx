import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Globe,
  Loader2,
  Mail,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import {
  describeActiveMailSender,
  type SalesMailStatus,
} from '../../lib/salesMailEngine';
import { GoogleSignInButton } from '../GoogleSignInButton';

interface SalesSenderControlProps {
  mailStatus: SalesMailStatus | null;
  mailTransport: 'server_smtp' | 'gmail';
  gmailConnected: boolean;
  userEmail?: string;
  refreshing?: boolean;
  onSelectTransport: (transport: 'server_smtp' | 'gmail') => void;
  onRefreshStatus: () => void | Promise<void>;
  onOpenAutopilot: () => void;
  onOpenCustomDomainSetup: () => void;
  onRequestGoogleSignIn?: () => Promise<string | null>;
}

export function SalesSenderControl({
  mailStatus,
  mailTransport,
  gmailConnected,
  userEmail,
  refreshing = false,
  onSelectTransport,
  onRefreshStatus,
  onOpenAutopilot,
  onOpenCustomDomainSetup,
  onRequestGoogleSignIn,
}: SalesSenderControlProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const summary = describeActiveMailSender({
    mailStatus,
    mailTransport,
    gmailConnected,
    userEmail,
  });

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const serverConfigured = Boolean(mailStatus?.configured);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
          summary.mode === 'custom_domain'
            ? 'border-emerald-300 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200 hover:bg-emerald-50 dark:hover:bg-emerald-950/50'
            : summary.mode === 'gmail'
              ? 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800'
              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800'
        }`}
      >
        <Mail
          className={`w-3.5 h-3.5 shrink-0 ${
            summary.mode === 'custom_domain'
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-[#1D4ED8] dark:text-[#60A5FA]'
          }`}
          aria-hidden="true"
        />
        <span className="max-w-[200px] truncate">{summary.shortLabel}</span>
        <ChevronDown className="w-3.5 h-3.5 opacity-70 shrink-0" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Custom business email sender settings"
          className="absolute left-0 mt-2 w-[356px] max-w-[calc(100vw-2rem)] z-40 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-xl p-4 space-y-3.5 text-left"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Outbound Business Email
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Connect any custom domain (Brevo, Resend, Zoho, Google Workspace, M365, Hostinger, or SMTP) or Gmail.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close sender menu"
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {serverConfigured ? (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  onSelectTransport('server_smtp');
                  setOpen(false);
                }}
                className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                  mailTransport === 'server_smtp'
                    ? 'border-emerald-400 dark:border-emerald-700 bg-emerald-50/60 dark:bg-emerald-950/30'
                    : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate font-mono">
                    {mailStatus?.fromAddress || 'Custom Domain Sender'}
                  </span>
                  {mailTransport === 'server_smtp' && (
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  )}
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                  {mailStatus?.providerLabel} · Active for outreach &amp; autopilot
                </div>
              </button>

              {gmailConnected && (
                <button
                  type="button"
                  onClick={() => {
                    onSelectTransport('gmail');
                    setOpen(false);
                  }}
                  className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                    mailTransport === 'gmail'
                      ? 'border-[#1D4ED8] dark:border-[#3B82F6] bg-[#1D4ED8]/5 dark:bg-[#3B82F6]/10'
                      : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {userEmail || 'Connected Gmail'}
                    </span>
                    {mailTransport === 'gmail' && (
                      <Check className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" aria-hidden="true" />
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Gmail OAuth · Secondary sender
                  </div>
                </button>
              )}
            </div>
          ) : (
            <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-3 space-y-1.5">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Use Your Own Domain Mailbox
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                Verify DNS live (MX, SPF, DMARC) and generate ready-to-paste setup config for any domain like{' '}
                <span className="font-mono text-slate-800 dark:text-slate-200">sales@yourcompany.com</span>.
              </p>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onOpenCustomDomainSetup();
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
          >
            <Globe className="w-3.5 h-3.5" aria-hidden="true" />
            {serverConfigured ? 'Manage Custom Domains & DNS' : 'Connect Any Custom Domain'}
          </button>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void onRefreshStatus()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              {refreshing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              Check Status
            </button>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenAutopilot();
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              {serverConfigured ? 'Send Test Email' : 'Daily Autopilot'}
            </button>
          </div>

          {!gmailConnected && onRequestGoogleSignIn && (
            <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {serverConfigured ? 'Optional backup sender:' : 'Or connect Gmail instead:'}
              </div>
              <GoogleSignInButton
                compact
                label="Connect Gmail"
                onClick={() => {
                  setOpen(false);
                  void onRequestGoogleSignIn();
                }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

