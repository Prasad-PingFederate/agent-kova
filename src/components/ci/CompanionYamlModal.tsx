import { useState } from 'react';
import { Check, Copy, Download, X } from 'lucide-react';
import {
  buildCompanionHealerWorkflowYaml,
  CI_ENGINE_META,
  type CiMonitoredRepo,
} from '../../lib/ciAutopilotEngine';

interface CompanionYamlModalProps {
  open: boolean;
  repo: CiMonitoredRepo;
  webhookUrl: string;
  onClose: () => void;
}

export function CompanionYamlModal({
  open,
  repo,
  webhookUrl,
  onClose,
}: CompanionYamlModalProps) {
  const [copiedYaml, setCopiedYaml] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (!open) return null;

  const yamlContent = buildCompanionHealerWorkflowYaml(repo, webhookUrl);

  const handleCopyYaml = async () => {
    await navigator.clipboard.writeText(yamlContent);
    setCopiedYaml(true);
    setTimeout(() => setCopiedYaml(false), 1800);
  };

  const handleCopyUrl = async () => {
    await navigator.clipboard.writeText(webhookUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  };

  const handleDownload = () => {
    const blob = new Blob([yamlContent], { type: 'text/yaml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ci-autopilot-healer.yml';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="companion-yaml-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
    >
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="min-w-0">
            <h2
              id="companion-yaml-title"
              className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Sleep-Proof GitHub Companion Workflow
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Commit to <code className="font-mono">.github/workflows/ci-autopilot-healer.yml</code> in{' '}
              <code className="font-mono">{repo.repoSlug}</code> · Engine:{' '}
              {CI_ENGINE_META[repo.engine].shortLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close companion workflow modal"
            className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded-lg cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
            <p className="font-medium text-slate-900 dark:text-slate-100">
              How 24/7 cloud monitoring works while your laptop is asleep:
            </p>
            <ol className="list-decimal pl-5 space-y-1">
              <li>
                Add this workflow file to <code className="font-mono">{repo.repoSlug}</code> on{' '}
                <code className="font-mono">{repo.defaultBranch}</code>. It wakes automatically when{' '}
                <span className="font-medium text-slate-900 dark:text-slate-100">{repo.workflowName}</span>{' '}
                finishes after 1.5–2 hours.
              </li>
              <li>
                In GitHub Repository Settings → Secrets and variables → Actions, add{' '}
                <code className="font-mono">CI_AUTOPILOT_WEBHOOK_SECRET</code> matching your server{' '}
                <code className="font-mono">CI_WEBHOOK_SECRET</code> (plus{' '}
                <code className="font-mono">ANTHROPIC_API_KEY</code> if running Claude Code CLI directly inside GitHub runners).
              </li>
              <li>
                Loop-prevention ignores <code className="font-mono">ci-autofix/*</code> branches so fixes never trigger recursive runs.
              </li>
            </ol>
          </div>

          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-lg">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Signed Webhook Endpoint (HMAC-SHA256)
              </div>
              <div className="font-mono text-xs text-slate-900 dark:text-slate-100 truncate">
                {webhookUrl}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyUrl()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedUrl ? 'Copied' : 'Copy URL'}
            </button>
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
              <span className="font-mono text-xs text-slate-700 dark:text-slate-300">
                .github/workflows/ci-autopilot-healer.yml
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyYaml()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedYaml ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedYaml ? 'Copied YAML' : 'Copy YAML'}
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Download .yml
                </button>
              </div>
            </div>
            <pre className="p-4 text-[11px] leading-relaxed font-mono text-slate-800 dark:text-slate-200 bg-white dark:bg-[#0B0F19] overflow-x-auto max-h-96">
              {yamlContent}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
