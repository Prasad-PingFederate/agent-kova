import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Clock,
  Code2,
  Loader2,
  Pause,
  Play,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { defaultScheduleLabel, formatRelativeDate } from '../lib/agentEngine';
import { loadStoredCodeProjects } from '../lib/codeProjectStore';
import { formatCountdownLabel } from '../lib/miniSandbox';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import type { AutomationCadence, AutomationJob, ScheduledRunLog } from '../lib/types';

interface AutomationsViewProps {
  automations: AutomationJob[];
  runLogs: ScheduledRunLog[];
  runningAutomationId: string | null;
  onAddAutomation: (input: {
    name: string;
    prompt: string;
    cadence: AutomationCadence;
    scheduleLabel: string;
    decisionCondition?: string;
    targetType?: 'workspace' | 'code_project';
    codeProjectId?: string;
    codeAction?: 'audit_and_tests' | 'audit_and_fix' | 'build_feature';
  }) => { ok: boolean; error?: string };
  onToggleStatus: (id: string) => void;
  onToggleAutoRun: (id: string) => void;
  onDeleteAutomation: (id: string) => void;
  onRunNow: (job: AutomationJob) => Promise<{ ok: boolean; sessionId: string; codeProjectId?: string }>;
  onRunDueNow?: () => Promise<number>;
  onOpenSession: (sessionId: string) => void;
  onOpenCodeProject?: (projectId: string) => void;
  externalModalOpen: boolean;
  onCloseExternalModal: () => void;
}

type AutomationFilterTab = 'all' | 'research' | 'engineering';

const SCHEDULED_TASK_TEMPLATES: Array<{
  name: string;
  cadence: AutomationCadence;
  scheduleLabel: string;
  prompt: string;
  targetType: 'workspace' | 'code_project';
  codeAction?: 'audit_and_tests' | 'audit_and_fix' | 'build_feature';
}> = [
  {
    name: 'Daily Morning News & AI Brief',
    cadence: 'daily',
    scheduleLabel: 'Daily at 08:00 local',
    targetType: 'workspace',
    prompt:
      'Search the web for today’s top 5 developments in AI, software engineering, and developer tools. Deliver a crisp executive brief artifact with links and 3 action takeaways.',
  },
  {
    name: 'Hourly Deep-Work Check-In',
    cadence: 'hourly',
    scheduleLabel: 'Every hour',
    targetType: 'workspace',
    prompt:
      'Recall my active project goals from the Memory Vault and generate a 3-point focus check-in with one concrete bottleneck to clear in the next 60 minutes.',
  },
  {
    name: 'Weekly Sprint & Goal Retrospective',
    cadence: 'weekly',
    scheduleLabel: 'Fridays at 17:00 local',
    targetType: 'workspace',
    prompt:
      'Review our Memory Vault entries and compile a weekly retrospective artifact: wins, open risks, and top 3 priorities for next week.',
  },
  {
    name: 'Codebase Defect Audit & Test Gate',
    cadence: 'hourly',
    scheduleLabel: 'Every 60 minutes',
    targetType: 'code_project',
    codeAction: 'audit_and_tests',
    prompt:
      'Run static defect analysis, test-coverage discovery, and isolated sandbox verification against the selected Code Studio project.',
  },
];

function codeActionLabel(action?: AutomationJob['codeAction']): string {
  switch (action) {
    case 'audit_and_fix':
      return 'Auto-Fix Defects & Tests';
    case 'build_feature':
      return 'Implement Feature Task';
    default:
      return 'Audit Defects & Tests (0 tok)';
  }
}

export function AutomationsView({
  automations,
  runLogs,
  runningAutomationId,
  onAddAutomation,
  onToggleStatus,
  onToggleAutoRun,
  onDeleteAutomation,
  onRunNow,
  onRunDueNow,
  onOpenSession,
  onOpenCodeProject,
  externalModalOpen,
  onCloseExternalModal,
}: AutomationsViewProps) {
  const [localModalOpen, setLocalModalOpen] = useState(false);
  const [filterTab, setFilterTab] = useState<AutomationFilterTab>('all');
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [cadence, setCadence] = useState<AutomationCadence>('daily');
  const [scheduleLabel, setScheduleLabel] = useState('Daily at 08:00 local');
  const [decisionCondition, setDecisionCondition] = useState('');
  const [targetType, setTargetType] = useState<'workspace' | 'code_project'>('workspace');
  const [codeProjectId, setCodeProjectId] = useState<string>(
    () => loadStoredCodeProjects()[0]?.id ?? 'proj_rate_limiter',
  );
  const [codeAction, setCodeAction] = useState<'audit_and_tests' | 'audit_and_fix' | 'build_feature'>(
    'audit_and_tests',
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [runningDueBatch, setRunningDueBatch] = useState(false);
  const [lastCompletedResult, setLastCompletedResult] = useState<{
    jobName: string;
    sessionId: string;
    codeProjectId?: string;
  } | null>(null);

  const codeProjects = useMemo(() => loadStoredCodeProjects(), [localModalOpen, externalModalOpen]);
  const projectNamesById = useMemo(
    () => new Map(codeProjects.map((p) => [p.id, p.name])),
    [codeProjects],
  );

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const isModalVisible = externalModalOpen || localModalOpen;

  const filteredAutomations = useMemo(() => {
    if (filterTab === 'engineering') {
      return automations.filter((a) => a.targetType === 'code_project');
    }
    if (filterTab === 'research') {
      return automations.filter((a) => a.targetType !== 'code_project');
    }
    return automations;
  }, [automations, filterTab]);

  const dueCount = useMemo(
    () =>
      automations.filter(
        (j) =>
          j.status === 'active' &&
          j.cadence !== 'manual' &&
          (!j.nextRunAt || new Date(j.nextRunAt).getTime() <= nowMs),
      ).length,
    [automations, nowMs],
  );

  const closeModal = () => {
    setLocalModalOpen(false);
    setFormError(null);
    onCloseExternalModal();
  };

  const dialogRef = useDialogFocusTrap<HTMLDivElement>({
    open: isModalVisible,
    onClose: closeModal,
  });

  const handleCadenceChange = (next: AutomationCadence) => {
    setCadence(next);
    setScheduleLabel(defaultScheduleLabel(next));
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const res = onAddAutomation({
      name,
      prompt,
      cadence,
      scheduleLabel,
      decisionCondition: decisionCondition.trim() || undefined,
      targetType,
      codeProjectId: targetType === 'code_project' ? codeProjectId : undefined,
      codeAction: targetType === 'code_project' ? codeAction : undefined,
    });
    if (!res.ok) {
      setFormError(res.error || 'Please fill in all required fields.');
      return;
    }
    setName('');
    setPrompt('');
    setCadence('daily');
    setScheduleLabel(defaultScheduleLabel('daily'));
    setDecisionCondition('');
    setTargetType('workspace');
    setCodeAction('audit_and_tests');
    closeModal();
  };

  const handleRun = async (job: AutomationJob) => {
    const res = await onRunNow(job);
    if (res.ok) {
      setLastCompletedResult({
        jobName: job.name,
        sessionId: res.sessionId,
        codeProjectId: res.codeProjectId,
      });
    }
  };

  const handleRunDueBatch = async () => {
    if (!onRunDueNow || runningDueBatch || Boolean(runningAutomationId)) return;
    setRunningDueBatch(true);
    try {
      await onRunDueNow();
    } finally {
      setRunningDueBatch(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 py-6 bg-[#FAFAFA] dark:bg-[#111114]">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Scheduled Tasks
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
              Recurring AI research briefs and automated Code Studio defect audits, test gates, and self-healing runs.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {onRunDueNow && dueCount > 0 && (
              <button
                type="button"
                disabled={runningDueBatch || Boolean(runningAutomationId)}
                onClick={() => void handleRunDueBatch()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200 border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3 h-3" aria-hidden="true" />
                {runningDueBatch ? 'Running Due…' : `Run Due (${dueCount})`}
              </button>
            )}
            <div className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
              {automations.filter((a) => a.status === 'active').length} active
              <span className="mx-1.5" aria-hidden="true">·</span>
              {automations.reduce((sum, a) => sum + a.runCount, 0)} total runs
            </div>
          </div>
        </div>

        {/* 1-Click Quick Templates */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {SCHEDULED_TASK_TEMPLATES.map((tpl) => {
            const isEng = tpl.targetType === 'code_project';
            return (
              <button
                key={tpl.name}
                type="button"
                onClick={() => {
                  setName(tpl.name);
                  setCadence(tpl.cadence);
                  setScheduleLabel(tpl.scheduleLabel);
                  setPrompt(tpl.prompt);
                  setTargetType(tpl.targetType);
                  if (tpl.codeAction) setCodeAction(tpl.codeAction);
                  setLocalModalOpen(true);
                }}
                className="text-left p-3.5 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 hover:border-[#1D4ED8]/50 dark:hover:border-[#60A5FA]/50 rounded-xl transition-colors cursor-pointer space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 leading-snug">
                    {tpl.name}
                  </span>
                  {isEng ? (
                    <Code2 className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0 mt-0.5" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                </div>
                <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                  {tpl.scheduleLabel}
                  {isEng ? ' · Code Gate' : ''}
                </div>
              </button>
            );
          })}
        </div>

        {/* Category Filter Tabs */}
        <div className="flex items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Filter scheduled tasks"
            className="inline-flex items-center p-0.5 bg-zinc-200/70 dark:bg-zinc-800 rounded-lg"
          >
            {(['all', 'research', 'engineering'] as const).map((tab) => {
              const label =
                tab === 'all' ? 'All Tasks' : tab === 'research' ? 'Research' : 'Engineering';
              return (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={filterTab === tab}
                  onClick={() => setFilterTab(tab)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    filterTab === tab
                      ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {lastCompletedResult && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-sm text-emerald-900 dark:text-emerald-200">
            <span>
              Completed live run for <strong>{lastCompletedResult.jobName}</strong>.
            </span>
            <div className="flex items-center gap-4 shrink-0">
              {lastCompletedResult.codeProjectId && onOpenCodeProject && (
                <button
                  type="button"
                  onClick={() => onOpenCodeProject(lastCompletedResult.codeProjectId!)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200 hover:underline whitespace-nowrap cursor-pointer"
                >
                  Open in Code Studio
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenSession(lastCompletedResult.sessionId)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200 hover:underline whitespace-nowrap cursor-pointer"
              >
                Inspect Output &amp; Report
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {filteredAutomations.length === 0 ? (
          <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl px-6 py-12 text-center">
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              {filterTab === 'engineering'
                ? 'No engineering tasks yet'
                : 'No scheduled tasks yet'}
            </h2>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
              {filterTab === 'engineering'
                ? 'Create a recurring Code Studio defect audit, test gate, or auto-fix job above.'
                : 'Create a recurring daily brief, codebase audit, or hourly check-in above.'}
            </p>
            <button
              type="button"
              onClick={() => {
                if (filterTab === 'engineering') setTargetType('code_project');
                setLocalModalOpen(true);
              }}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              New Scheduled Task
            </button>
          </div>
        ) : (
          <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl divide-y divide-zinc-200 dark:divide-zinc-800">
            {filteredAutomations.map((job) => {
              const isRunning = runningAutomationId === job.id;
              const isCodeJob = job.targetType === 'code_project';
              const targetProjName =
                isCodeJob && job.codeProjectId
                  ? projectNamesById.get(job.codeProjectId) ?? job.codeProjectId
                  : null;
              const nextCountdown =
                job.status === 'active' && job.autoRun && job.cadence !== 'manual'
                  ? formatCountdownLabel(job.nextRunAt, nowMs)
                  : job.cadence === 'manual'
                    ? 'On demand'
                    : 'Manual trigger';

              return (
                <div
                  key={job.id}
                  className="px-5 py-5 flex flex-col lg:flex-row lg:items-start justify-between gap-4"
                >
                  <div className="min-w-0 space-y-1.5 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                      <span
                        className={
                          job.status === 'active'
                            ? 'font-medium text-emerald-700 dark:text-emerald-400'
                            : 'font-medium text-amber-700 dark:text-amber-400'
                        }
                      >
                        {job.status === 'active' ? 'Active' : 'Paused'}
                      </span>
                      {isCodeJob && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-[#1D4ED8] dark:text-[#60A5FA]">
                            Code Studio · {codeActionLabel(job.codeAction)}
                            {targetProjName ? ` (${targetProjName})` : ''}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{job.scheduleLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-zinc-600 dark:text-zinc-300">
                        Next: {nextCountdown}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {job.runCount} {job.runCount === 1 ? 'run' : 'runs'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        Updated {formatRelativeDate(job.updatedAt)}
                      </span>
                    </div>

                    <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                      {job.name}
                    </h2>

                    <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                      {job.prompt}
                    </p>

                    {job.decisionCondition && (
                      <div className="pt-0.5 text-xs text-[#1D4ED8] dark:text-[#93C5FD]">
                        <span className="font-medium">Decision Gate (0 output tok): </span>
                        {job.decisionCondition}
                      </div>
                    )}

                    <div className="pt-1 text-xs text-zinc-500 dark:text-zinc-400">
                      <span className="font-medium text-zinc-700 dark:text-zinc-300">
                        Last outcome:{' '}
                      </span>
                      {job.lastRunSummary}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={Boolean(runningAutomationId)}
                      onClick={() => void handleRun(job)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isRunning ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          Running
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5" aria-hidden="true" />
                          Run Now
                        </>
                      )}
                    </button>

                    {job.cadence !== 'manual' && (
                      <button
                        type="button"
                        onClick={() => onToggleAutoRun(job.id)}
                        aria-pressed={Boolean(job.autoRun)}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          job.autoRun
                            ? 'border-[#1D4ED8]/40 bg-[#1D4ED8]/10 text-[#1D4ED8] dark:border-[#60A5FA]/40 dark:bg-[#3B82F6]/15 dark:text-[#93C5FD]'
                            : 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                        }`}
                      >
                        <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                        {job.autoRun ? 'Auto-Run On' : 'Auto-Run Off'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onToggleStatus(job.id)}
                      aria-label={`${job.status === 'active' ? 'Pause' : 'Resume'} ${job.name}`}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {job.status === 'active' ? (
                        <>
                          <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                          Pause
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5" aria-hidden="true" />
                          Resume
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteAutomation(job.id)}
                      aria-label={`Delete scheduled task ${job.name}`}
                      className="p-2 text-zinc-500 hover:text-red-600 dark:text-zinc-400 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Recent Run History Inbox */}
        {runLogs.length > 0 && (
          <div className="space-y-2.5">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Recent Run Results ({runLogs.length})
            </h2>
            <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl divide-y divide-zinc-100 dark:divide-zinc-800">
              {runLogs.slice(0, 8).map((log) => (
                <div
                  key={log.id}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        {log.jobName}
                      </span>
                      <span aria-hidden="true" className="text-zinc-400">·</span>
                      <span
                        className={
                          log.status === 'completed'
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                            : log.status === 'skipped'
                              ? 'text-zinc-600 dark:text-zinc-300 font-medium'
                              : 'text-red-600 dark:text-red-400 font-medium'
                        }
                      >
                        {log.status === 'completed'
                          ? 'Completed'
                          : log.status === 'skipped'
                            ? 'Skipped (Gate)'
                            : 'Failed'}
                      </span>
                      <span aria-hidden="true" className="text-zinc-400">·</span>
                      <span className="font-mono text-zinc-400">
                        {formatRelativeDate(log.ranAt)}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                      {log.summary}
                    </p>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {log.codeProjectId && onOpenCodeProject && (
                      <button
                        type="button"
                        onClick={() => onOpenCodeProject(log.codeProjectId!)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap cursor-pointer"
                      >
                        Open Code Studio
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenSession(log.sessionId)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] dark:text-[#60A5FA] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      Open Result
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Create Scheduled Task Modal */}
      {isModalVisible && (
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="automation-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 shrink-0">
              <h2
                id="automation-modal-title"
                className="text-base font-semibold text-zinc-900 dark:text-zinc-100"
              >
                New Scheduled Task
              </h2>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Close scheduled task dialog"
                className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="p-6 space-y-4 overflow-y-auto">
              {formError && (
                <p
                  role="alert"
                  className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2"
                >
                  {formError}
                </p>
              )}

              <div>
                <span className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                  Execution Target
                </span>
                <div
                  role="group"
                  aria-label="Execution target"
                  className="grid grid-cols-2 gap-2"
                >
                  <button
                    type="button"
                    onClick={() => setTargetType('workspace')}
                    className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                      targetType === 'workspace'
                        ? 'border-[#1D4ED8] bg-[#1D4ED8]/10 text-[#1D4ED8] dark:text-[#60A5FA]'
                        : 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    Workspace Research
                  </button>
                  <button
                    type="button"
                    onClick={() => setTargetType('code_project')}
                    className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                      targetType === 'code_project'
                        ? 'border-[#1D4ED8] bg-[#1D4ED8]/10 text-[#1D4ED8] dark:text-[#60A5FA]'
                        : 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    Code Studio Project
                  </button>
                </div>
              </div>

              {targetType === 'code_project' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="auto-code-project"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                    >
                      Target Project
                    </label>
                    <select
                      id="auto-code-project"
                      value={codeProjectId}
                      onChange={(e) => setCodeProjectId(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                    >
                      {codeProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="auto-code-action"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                    >
                      Code Action
                    </label>
                    <select
                      id="auto-code-action"
                      value={codeAction}
                      onChange={(e) =>
                        setCodeAction(
                          e.target.value as 'audit_and_tests' | 'audit_and_fix' | 'build_feature',
                        )
                      }
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                    >
                      <option value="audit_and_tests">Audit &amp; Run Tests (0 tokens)</option>
                      <option value="audit_and_fix">Auto-Fix Defects &amp; Tests</option>
                      <option value="build_feature">Implement Feature Task</option>
                    </select>
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="auto-name"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Task Name
                </label>
                <input
                  id="auto-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Hourly Rate Limiter Test & Defect Gate"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="auto-cadence"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                  >
                    Cadence
                  </label>
                  <select
                    id="auto-cadence"
                    value={cadence}
                    onChange={(e) => handleCadenceChange(e.target.value as AutomationCadence)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                  >
                    <option value="hourly">Hourly</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="manual">Manual</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="auto-schedule-label"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                  >
                    Schedule Window
                  </label>
                  <input
                    id="auto-schedule-label"
                    type="text"
                    value={scheduleLabel}
                    onChange={(e) => setScheduleLabel(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="auto-prompt"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Action Prompt
                </label>
                <textarea
                  id="auto-prompt"
                  rows={3}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder={
                    targetType === 'code_project'
                      ? 'Describe the defect audit, refactoring, or feature goal for this project...'
                      : 'Describe the exact research, computation, or artifact Kova should generate on each run...'
                  }
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div>
                <label
                  htmlFor="auto-gate"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Decision Condition Gate (Optional pre-check)
                </label>
                <input
                  id="auto-gate"
                  type="text"
                  value={decisionCondition}
                  onChange={(e) => setDecisionCondition(e.target.value)}
                  placeholder="e.g., Only execute if lastRunSummary did not already pass"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-4 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors cursor-pointer"
                >
                  Save Scheduled Task
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
