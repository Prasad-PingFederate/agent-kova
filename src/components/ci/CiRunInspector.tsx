import { useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  GitPullRequest,
  RefreshCw,
  Wrench,
} from 'lucide-react';
import {
  CI_ENGINE_META,
  classifyCiFailures,
  formatDurationCompact,
  type CiRepairEngine,
  type CiRunStatus,
  type CiWorkflowRun,
} from '../../lib/ciAutopilotEngine';

interface CiRunInspectorProps {
  run: CiWorkflowRun;
  selectedEngine: CiRepairEngine;
  selectedModel: string;
  isHealing: boolean;
  isRetrying: boolean;
  isNotifying: boolean;
  onRetryFlaky: (run: CiWorkflowRun) => void;
  onHealRun: (run: CiWorkflowRun) => void;
  onSendStatusUpdate: (run: CiWorkflowRun) => void;
}

const STATUS_META: Record<CiRunStatus, { label: string; toneClass: string }> = {
  queued: { label: 'Queued', toneClass: 'text-slate-600 dark:text-slate-300' },
  in_progress: { label: 'Monitoring in Cloud', toneClass: 'text-amber-700 dark:text-amber-400' },
  retrying_flaky: { label: 'Retrying Flaky Jobs', toneClass: 'text-amber-700 dark:text-amber-400' },
  analyzing: { label: 'Failures Captured', toneClass: 'text-red-700 dark:text-red-400' },
  fixing: { label: 'AI Repair Running', toneClass: 'text-[#1D4ED8] dark:text-[#60A5FA]' },
  pr_opened: { label: 'Draft PR Opened', toneClass: 'text-emerald-700 dark:text-emerald-400' },
  passed: { label: 'Passed Green', toneClass: 'text-emerald-700 dark:text-emerald-400' },
  escalated: { label: 'Needs Review', toneClass: 'text-red-700 dark:text-red-400' },
};

const CATEGORY_LABEL: Record<string, string> = {
  flaky_timeout: 'Flaky / Timeout',
  ui_selector: 'UI Selector',
  api_contract: 'API Contract',
  logic_bug: 'Logic Bug',
  env_infra: 'Env / Infra',
};

export function CiRunInspector({
  run,
  selectedEngine,
  selectedModel,
  isHealing,
  isRetrying,
  isNotifying,
  onRetryFlaky,
  onHealRun,
  onSendStatusUpdate,
}: CiRunInspectorProps) {
  const [expandedFailureIds, setExpandedFailureIds] = useState<Record<string, boolean>>({});
  const triage = classifyCiFailures(run.failures, {
    flakyRetriesUsed: run.flakyRetriesUsed,
    maxFlakyRetries: 1,
  });
  const statusInfo = STATUS_META[run.status];

  const toggleFailure = (id: string) => {
    setExpandedFailureIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      {/* Inspector Header */}
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100 font-semibold">
                #{run.runNumber}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono truncate">{run.repoSlug}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{run.branch}</span>
              <span aria-hidden="true">·</span>
              <span className={`font-semibold ${statusInfo.toneClass}`}>{statusInfo.label}</span>
            </div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 mt-1">
              {run.workflowName}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 truncate">
              <span className="font-mono">{run.commitSha.slice(0, 8)}</span> —{' '}
              {run.commitMessage || 'GitHub Actions workflow execution'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {run.failures.length > 0 && (
              <button
                type="button"
                disabled={isRetrying || isHealing}
                onClick={() => onRetryFlaky(run)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRetrying ? 'animate-spin' : ''}`} aria-hidden="true" />
                {isRetrying ? 'Retrying…' : 'Retry Flaky Jobs'}
              </button>
            )}

            <button
              type="button"
              disabled={isNotifying}
              onClick={() => onSendStatusUpdate(run)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Bell className="w-3.5 h-3.5" aria-hidden="true" />
              {isNotifying ? 'Sending…' : 'Send Update'}
            </button>

            {run.failures.length > 0 && (
              <button
                type="button"
                disabled={isHealing}
                onClick={() => onHealRun(run)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                  run.fixAttempt
                    ? 'text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                    : 'text-white bg-[#1D4ED8] hover:bg-[#1E40AF]'
                }`}
              >
                <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
                {isHealing
                  ? 'Healing Failures…'
                  : run.fixAttempt
                    ? `Re-run Fix (${CI_ENGINE_META[selectedEngine].shortLabel})`
                    : `Auto-Fix (${CI_ENGINE_META[selectedEngine].shortLabel})`}
              </button>
            )}
          </div>
        </div>

        {/* Key Run Telemetry Row */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400 pt-1">
          <span>
            Duration:{' '}
            <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {formatDurationCompact(run.durationSec)}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Failures:{' '}
            <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {run.failures.length}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Flaky Retries:{' '}
            <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {run.flakyRetriesUsed}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Selected Model:{' '}
            <strong className="font-mono text-slate-900 dark:text-slate-100">
              {selectedModel || CI_ENGINE_META[selectedEngine].defaultModel}
            </strong>
          </span>
          {run.htmlUrl && (
            <>
              <span aria-hidden="true">·</span>
              <a
                href={run.htmlUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#1D4ED8] dark:text-[#60A5FA] hover:underline font-medium"
              >
                GitHub Run
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </>
          )}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
        {/* Top Priority Section When Healed: AI Proof-of-Work Trace & Draft PR Delivery */}
        {run.fixAttempt && (
          <section className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <GitPullRequest className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Autonomous Fix &amp; Draft PR
                </h4>
              </div>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {CI_ENGINE_META[run.fixAttempt.engine].shortLabel} · {run.fixAttempt.modelUsed}
              </span>
            </div>

            <div className="p-3.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-lg space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                  Branch: <code className="font-mono">{run.fixAttempt.branchName}</code>
                  {run.fixAttempt.prNumber ? (
                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                      {' '}
                      · Draft PR #{run.fixAttempt.prNumber}
                    </span>
                  ) : null}
                </div>
                {run.fixAttempt.prUrl && (
                  <a
                    href={run.fixAttempt.prUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Review Draft PR
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                )}
              </div>
              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                <strong className="text-slate-900 dark:text-slate-100">Root Cause: </strong>
                {run.fixAttempt.rootCauseSummary}
              </p>
              <p className="text-xs text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5 inline mr-1 -mt-0.5" aria-hidden="true" />
                {run.fixAttempt.verificationNotes}
              </p>
            </div>

            {/* Dynamic Agent Proof-of-Work Steps */}
            {run.fixAttempt.proofSteps.length > 0 && (
              <div className="space-y-2">
                <h5 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Agent Execution Trace ({run.fixAttempt.proofSteps.length} steps)
                </h5>
                <ol className="space-y-1.5 text-xs">
                  {run.fixAttempt.proofSteps.map((step, idx) => (
                    <li
                      key={step.id}
                      className="flex items-start gap-2.5 py-1.5 border-b border-slate-100 dark:border-slate-800/70 last:border-b-0"
                    >
                      <span className="font-mono tabular-nums text-[11px] text-slate-400 w-5 shrink-0 pt-0.5">
                        {String(idx + 1).padStart(2, '0')}.
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {step.title}
                        </div>
                        <p className="text-slate-600 dark:text-slate-400 mt-0.5 break-words">
                          {step.detail}
                        </p>
                      </div>
                      <span
                        className={`text-[11px] font-medium shrink-0 ${
                          step.status === 'failed'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {step.status === 'failed' ? 'Warning' : 'Done'}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {/* Patched Files Unified Diff */}
            {run.fixAttempt.patchedFiles.length > 0 && (
              <div className="space-y-2.5">
                <h5 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Patched Files ({run.fixAttempt.patchedFiles.length})
                </h5>
                {run.fixAttempt.patchedFiles.map((file) => (
                  <div
                    key={file.path}
                    className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden"
                  >
                    <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {file.path}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {file.summary}
                      </span>
                    </div>
                    {file.diffPreview && (
                      <pre className="p-3 text-[11px] font-mono leading-relaxed text-slate-800 dark:text-slate-200 bg-white dark:bg-[#0B0F19] overflow-x-auto">
                        {file.diffPreview}
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Section 1: Triage Assessment & Jobs */}
        <section className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Pipeline Jobs &amp; Triage Decision
            </h4>
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Recommended:{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {triage.recommendedAction === 'retry_flaky'
                  ? 'Retry Flaky Jobs First'
                  : triage.recommendedAction === 'ai_fix'
                    ? 'Dispatch AI Code Repair'
                    : 'Escalate to Engineer'}
              </strong>
            </span>
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {triage.rationale}
          </p>

          {run.jobs.length > 0 && (
            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-slate-500 dark:text-slate-400">
                    <th className="py-2 px-3 font-medium">Job</th>
                    <th className="py-2 px-3 font-medium">Outcome</th>
                    <th className="py-2 px-3 font-medium text-right">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {run.jobs.map((job) => (
                    <tr key={job.id}>
                      <td className="py-2 px-3">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{job.name}</div>
                        {job.failedSteps.length > 0 && (
                          <div className="text-[11px] text-red-600 dark:text-red-400 mt-0.5">
                            Failed: {job.failedSteps.join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className={`font-medium ${
                            job.conclusion === 'success'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : job.conclusion === 'failure'
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {job.conclusion === 'success'
                            ? 'Passed'
                            : job.conclusion === 'failure'
                              ? 'Failed'
                              : job.status}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {formatDurationCompact(job.durationSec)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Section 2: Parsed Failing Test Cases */}
        <section className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Captured Failing Test Cases ({run.failures.length})
            </h4>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Playwright · Cypress · Selenium/JUnit · Jest/Vitest · Pytest
            </span>
          </div>

          {run.failures.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No test failures recorded for this run.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              {run.failures.map((failure) => {
                const isExpanded = Boolean(expandedFailureIds[failure.id]);
                return (
                  <div key={failure.id} className="p-3.5 space-y-1.5">
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => toggleFailure(failure.id)}
                        aria-expanded={isExpanded}
                        className="flex items-start gap-2 text-left min-w-0 cursor-pointer"
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {failure.testName}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
                            {failure.filePath}
                            {failure.lineNumber ? `:${failure.lineNumber}` : ''} ·{' '}
                            {failure.framework.replace('_', '/')} ·{' '}
                            <span
                              className={
                                failure.category === 'flaky_timeout'
                                  ? 'text-amber-700 dark:text-amber-400 font-sans font-medium'
                                  : 'text-red-700 dark:text-red-400 font-sans font-medium'
                              }
                            >
                              {CATEGORY_LABEL[failure.category] || failure.category}
                            </span>
                          </div>
                        </div>
                      </button>
                    </div>

                    <p className="text-xs font-mono text-red-700 dark:text-red-300 pl-6 break-words">
                      {failure.errorMessage}
                    </p>

                    {isExpanded && failure.stackExcerpt && (
                      <pre className="ml-6 mt-2 p-3 text-[11px] font-mono leading-relaxed text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800 rounded-md overflow-x-auto">
                        {failure.stackExcerpt}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Section 4: Milestone Status Updates Sent */}
        <section className="p-5 space-y-2.5">
          <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Status Updates Sent to You ({run.notifications.length})
          </h4>
          {run.notifications.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Status updates are dispatched automatically when runs trigger, retry flaky jobs, open Draft PRs, or need escalation.
            </p>
          ) : (
            <div className="space-y-2">
              {run.notifications.map((note) => (
                <div
                  key={note.id}
                  className="flex items-start justify-between gap-3 text-xs py-2 border-b border-slate-100 dark:border-slate-800/70 last:border-b-0"
                >
                  <div className="min-w-0">
                    <div className="text-slate-900 dark:text-slate-100 font-medium">
                      {note.summary}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {note.channel} · {note.target} ·{' '}
                      <span className="font-mono tabular-nums">
                        {new Date(note.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  </div>
                  <span
                    className={`text-[11px] font-medium shrink-0 ${
                      note.status === 'failed'
                        ? 'text-red-600 dark:text-red-400'
                        : note.status === 'skipped'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {note.status === 'failed' ? (
                      <span className="inline-flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" /> Failed
                      </span>
                    ) : note.status === 'skipped' ? (
                      'Skipped'
                    ) : note.status === 'simulated' ? (
                      'Simulated'
                    ) : (
                      'Delivered'
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
