import { useMemo, useState } from 'react';
import { Check, Copy, Download, Terminal } from 'lucide-react';
import type { CiMonitoredRepo } from '../../lib/ciAutopilotEngine';
import {
  buildStandaloneCiAppBundle,
  type StandaloneGitHubAuthMode,
} from '../../lib/standaloneCiAppBundle';

interface StandaloneRunnerPanelProps {
  repo: CiMonitoredRepo;
}

export function StandaloneRunnerPanel({ repo }: StandaloneRunnerPanelProps) {
  const [authMode, setAuthMode] = useState<StandaloneGitHubAuthMode>('gh_cli');
  const [pollIntervalSec, setPollIntervalSec] = useState(60);
  const [scheduleCron, setScheduleCron] = useState('0 23 * * *');
  const [includeDocker, setIncludeDocker] = useState(true);
  const [selectedFileName, setSelectedFileName] = useState('ci-autopilot-agent.mjs');
  const [copiedFile, setCopiedFile] = useState<string | null>(null);

  const files = useMemo(
    () =>
      buildStandaloneCiAppBundle({
        repo,
        authMode,
        pollIntervalSec,
        scheduleCron,
        includeDocker,
      }),
    [repo, authMode, pollIntervalSec, scheduleCron, includeDocker],
  );

  const activeFile = files.find((f) => f.filename === selectedFileName) ?? files[0];

  const handleCopyFile = async () => {
    if (!activeFile) return;
    await navigator.clipboard.writeText(activeFile.content);
    setCopiedFile(activeFile.filename);
    setTimeout(() => setCopiedFile(null), 1800);
  };

  const handleDownloadFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadBundleJson = () => {
    const payload = JSON.stringify(
      {
        name: 'ci-autopilot-standalone',
        repoSlug: repo.repoSlug,
        authMode,
        generatedAt: new Date().toISOString(),
        files: files.map((f) => ({ filename: f.filename, content: f.content })),
      },
      null,
      2,
    );
    handleDownloadFile('ci-autopilot-standalone-bundle.json', payload);
  };

  return (
    <div className="space-y-5">
      {/* Header & Auth Mode Controls */}
      <section className="p-5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Independent Self-Host Runner Package
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
              Run CI Autopilot completely independently on a dedicated Linux VM, Docker host, or workstation for{' '}
              <span className="font-mono font-medium text-slate-900 dark:text-slate-200">{repo.repoSlug}</span>.
              Supports private repos directly via <code className="font-mono">gh auth login</code> or a fine-grained token, and auto-dispatches fixes to local Claude, Antigravity, Gemini CLI, Ollama, or cloud API keys.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadBundleJson}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Download Standalone Bundle
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="space-y-1.5 lg:col-span-2">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300 block">
              Private Repository Authentication
            </span>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
              <button
                type="button"
                onClick={() => setAuthMode('gh_cli')}
                className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  authMode === 'gh_cli'
                    ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                gh auth login (Private Repo CLI)
              </button>
              <button
                type="button"
                onClick={() => setAuthMode('github_token')}
                className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  authMode === 'github_token'
                    ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Fine-Grained GITHUB_TOKEN
              </button>
            </div>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Poll Interval (seconds)
            </span>
            <input
              type="number"
              min={15}
              max={600}
              value={pollIntervalSec}
              onChange={(e) => setPollIntervalSec(Number(e.target.value) || 60)}
              className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Nightly Cron Schedule
            </span>
            <input
              type="text"
              value={scheduleCron}
              onChange={(e) => setScheduleCron(e.target.value)}
              placeholder="0 23 * * *"
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={includeDocker}
              onChange={(e) => setIncludeDocker(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-700"
            />
            Include Dockerfile &amp; docker-compose.yml for 24/7 sleep-proof server hosting
          </label>

          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 font-mono">
            <Terminal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              {authMode === 'gh_cli'
                ? 'gh auth login && node ci-autopilot-agent.mjs --daemon'
                : 'node ci-autopilot-agent.mjs --daemon'}
            </span>
          </div>
        </div>
      </section>

      {/* File Explorer + Live Code Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch min-h-[520px]">
        <div className="lg:col-span-4 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Package Files
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {files.length} files
            </span>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800/70 flex-1 overflow-y-auto">
            {files.map((file) => {
              const isSelected = activeFile?.filename === file.filename;
              return (
                <button
                  key={file.filename}
                  type="button"
                  onClick={() => setSelectedFileName(file.filename)}
                  className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#1D4ED8]/8 dark:bg-[#3B82F6]/12'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {file.filename}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                    {file.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-8 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900/60">
            <div className="min-w-0">
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                standalone-ci-autopilot/{activeFile.filename}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {activeFile.description}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopyFile()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedFile === activeFile.filename ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {copiedFile === activeFile.filename ? 'Copied' : 'Copy File'}
              </button>
              <button
                type="button"
                onClick={() => handleDownloadFile(activeFile.filename, activeFile.content)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Download File
              </button>
            </div>
          </div>

          <pre className="p-4 text-[11px] font-mono leading-relaxed text-slate-800 dark:text-slate-200 bg-white dark:bg-[#0B0F19] overflow-auto flex-1 max-h-[560px]">
            {activeFile.content}
          </pre>
        </div>
      </div>
    </div>
  );
}
