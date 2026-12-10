import { useState } from 'react';
import {
  Check,
  Download,
  Laptop,
  MonitorDown,
  Server,
  ShieldCheck,
  Terminal,
  WifiOff,
  X,
} from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import {
  buildWindowsInstallerPs1,
  buildWindowsQuickLauncherCmd,
  buildWindowsSelfHostCmd,
  sanitizeDesktopAppUrl,
} from '../lib/windowsDesktopKit';

interface WindowsDesktopModalProps {
  open: boolean;
  onClose: () => void;
}

function triggerTextFileDownload(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function WindowsDesktopModal({ open, onClose }: WindowsDesktopModalProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [enableOllamaCors, setEnableOllamaCors] = useState(true);
  const [downloadedTag, setDownloadedTag] = useState<string | null>(null);
  const [installSuccess, setInstallSuccess] = useState(false);

  if (!open) return null;

  const currentOrigin =
    typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? sanitizeDesktopAppUrl(window.location.origin)
      : 'https://www.agentkova.com';

  const handleNativeInstall = async () => {
    const accepted = await install();
    if (accepted) {
      setInstallSuccess(true);
    }
  };

  const handleDownloadInstallerPs1 = () => {
    const ps1 = buildWindowsInstallerPs1({
      appUrl: currentOrigin,
      appName: 'Kova Desktop',
      enableOllamaCors,
    });
    triggerTextFileDownload('Install-Kova-Desktop.ps1', ps1);
    setDownloadedTag('ps1');
    setTimeout(() => setDownloadedTag(null), 2400);
  };

  const handleDownloadQuickLauncher = () => {
    const cmd = buildWindowsQuickLauncherCmd({
      appUrl: currentOrigin,
      enableOllamaCors,
    });
    triggerTextFileDownload('Launch-Kova-Desktop.cmd', cmd);
    setDownloadedTag('cmd');
    setTimeout(() => setDownloadedTag(null), 2400);
  };

  const handleDownloadSelfHost = () => {
    const cmd = buildWindowsSelfHostCmd();
    triggerTextFileDownload('Start-Kova-Local-Windows.cmd', cmd);
    setDownloadedTag('selfhost');
    setTimeout(() => setDownloadedTag(null), 2400);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Download Kova Windows Desktop App"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#3B82F6]/15 dark:text-[#60A5FA] flex items-center justify-center shrink-0">
              <Laptop className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Get Kova Desktop App (Windows 10 / 11)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Install Kova directly on your device as a standalone desktop window with local LLM access.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Windows desktop download modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Option 1: Direct Native Desktop PWA Install */}
          <div className="p-4 rounded-xl border border-[#1D4ED8]/30 bg-[#1D4ED8]/5 dark:bg-[#3B82F6]/10 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                <MonitorDown className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                Option 1 — Instant Native App Install (Recommended)
              </span>
              {isInstalled && (
                <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                  Already Installed
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Installs Kova straight onto your Windows Start Menu, Taskbar, and Desktop with offline caching and zero browser address bar.
            </p>
            {isInstallable ? (
              <button
                type="button"
                onClick={() => void handleNativeInstall()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                {installSuccess ? 'Installed!' : 'Install Kova Desktop Now'}
              </button>
            ) : isIOS ? (
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                On iPhone/iPad: tap <strong>Share</strong> in Safari, then choose <strong>Add to Home Screen</strong>.
              </p>
            ) : (
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                In Edge or Chrome, click the <strong>Install Kova</strong> icon in the right side of the address bar — or download the Windows installer below.
              </p>
            )}
          </div>

          {/* CORS toggle for downloadable Windows scripts */}
          <label className="flex items-start justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F19] cursor-pointer">
            <div>
              <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                Auto-Configure Ollama Local LLM Access (OLLAMA_ORIGINS=*)
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Included in the Windows scripts below so Kova Desktop immediately sees your local Ollama models.
              </div>
            </div>
            <input
              type="checkbox"
              checked={enableOllamaCors}
              onChange={(e) => setEnableOllamaCors(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#1D4ED8]"
            />
          </label>

          {/* Option 2: Download Windows Desktop App Launcher (.cmd) */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                <Download className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                Option 2 — 1-Click Windows Launcher &amp; Start Menu Installer
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Double-click <span className="font-mono">Launch-Kova-Desktop.cmd</span> to open Kova immediately in a standalone Windows desktop window, or run the PowerShell installer to pin Start Menu &amp; Desktop shortcuts.
            </p>
            <div className="flex flex-wrap gap-2 pt-0.5">
              <button
                type="button"
                onClick={handleDownloadQuickLauncher}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer"
              >
                {downloadedTag === 'cmd' ? (
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {downloadedTag === 'cmd' ? 'Downloaded .cmd' : 'Download Launch-Kova-Desktop.cmd'}
              </button>

              <button
                type="button"
                onClick={handleDownloadInstallerPs1}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                {downloadedTag === 'ps1' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {downloadedTag === 'ps1' ? 'Downloaded .ps1' : 'Download Windows Installer (.ps1)'}
              </button>
            </div>
          </div>

          {/* Option 3: 100% Local Self-Hosted Runner */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              Option 3 — Run Entire Kova Server Locally on Your Windows PC
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Place this script inside your cloned Kova repository folder to build and launch Kova on{' '}
              <span className="font-mono">http://localhost:3000</span> with full local Node sandbox &amp; local LLMs.
            </p>
            <button
              type="button"
              onClick={handleDownloadSelfHost}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              {downloadedTag === 'selfhost' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              ) : (
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {downloadedTag === 'selfhost' ? 'Downloaded' : 'Download Start-Kova-Local-Windows.cmd'}
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D1321] flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            Target URL: <span className="font-mono">{currentOrigin}</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded-md cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

export function OfflineBanner() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;
  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-50 inline-flex items-center gap-2 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
      Offline Mode — Local LLMs and cached workspace stay available.
    </div>
  );
}
