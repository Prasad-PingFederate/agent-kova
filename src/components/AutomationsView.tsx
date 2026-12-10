import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Clock,
  Loader2,
  Pause,
  Play,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { defaultScheduleLabel, formatRelativeDate } from '../lib/agentEngine';
import { formatCountdownLabel } from '../lib/miniSandbox';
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
  }) => { ok: boolean; error?: string };
  onToggleStatus: (id: string) => void;
  onToggleAutoRun: (id: string) => void;
  onDeleteAutomation: (id: string) => void;
  onRunNow: (job: AutomationJob) => Promise<{ ok: boolean; sessionId: string }>;
  onOpenSession: (sessionId: string) => void;
  externalModalOpen: boolean;
  onCloseExternalModal: () => void;
}

const SCHEDULED_TASK_TEMPLATES: Array<{
  name: string;
  cadence: AutomationCadence;
  scheduleLabel: string;
  prompt: string;
}> = [
  {
    name: 'Daily Morning News & AI Brief',
    cadence: 'daily',
    scheduleLabel: 'Daily at 08:00 local',
    prompt:
      'Search the web for today’s top 5 developments in AI, software engineering, and developer tools. Deliver a crisp executive brief artifact with links and 3 action takeaways.',
  },
  {
    name: 'Hourly Deep-Work Check-In',
    cadence: 'hourly',
    scheduleLabel: 'Every hour',
    prompt:
      'Recall my active project goals from the Memory Vault and generate a 3-point focus check-in with one concrete bottleneck to clear in the next 60 minutes.',
  },
  {
    name: 'Weekly Sprint & Goal Retrospective',
    cadence: 'weekly',
    scheduleLabel: 'Fridays at 17:00 local',
    prompt:
      'Review our Memory Vault entries and compile a weekly retrospective artifact: wins, open risks, and top 3 priorities for next week.',
  },
];

export function AutomationsView({
  automations,
  runLogs,
  runningAutomationId,
  onAddAutomation,
  onToggleStatus,
  onToggleAutoRun,
  onDeleteAutomation,
  onRunNow,
  onOpenSession,
  externalModalOpen,
  onCloseExternalModal,
}: AutomationsViewProps) {
  const [localModalOpen, setLocalModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [cadence, setCadence] = useState<AutomationCadence>('daily');
  const [scheduleLabel, setScheduleLabel] = useState('Daily at 08:00 local');
  const [decisionCondition, setDecisionCondition] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [lastCompletedSession, setLastCompletedSession] = useState<{
    jobName: string;
    sessionId: string;
  } | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const isModalVisible = externalModalOpen || localModalOpen;

  const closeModal = () => {
    setLocalModalOpen(false);
    setFormError(null);
    onCloseExternalModal();
  };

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
    closeModal();
  };

  const handleRun = async (job: AutomationJob) => {
    const res = await onRunNow(job);
    if (res.ok) {
      setLastCompletedSession({ jobName: job.name, sessionId: res.sessionId });
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Scheduled Tasks
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Recurring AI actions that run on schedule or on demand, publish deliverables, and log results below.
            </p>
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
            {automations.filter((a) => a.status === 'active').length} active
            <span className="mx-1.5" aria-hidden="true">·</span>
            {automations.reduce((sum, a) => sum + a.runCount, 0)} total runs
          </div>
        </div>

        {/* 1-Click Quick Templates */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {SCHEDULED_TASK_TEMPLATES.map((tpl) => (
            <button
              key={tpl.name}
              type="button"
              onClick={() => {
                setName(tpl.name);
                setCadence(tpl.cadence);
                setScheduleLabel(tpl.scheduleLabel);
                setPrompt(tpl.prompt);
                setLocalModalOpen(true);
              }}
              className="text-left p-3.5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 hover:border-[#1D4ED8]/50 dark:hover:border-[#60A5FA]/50 rounded-xl transition-colors cursor-pointer space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {tpl.name}
                </span>
                <Sparkles className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" aria-hidden="true" />
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {tpl.scheduleLabel}
              </div>
            </button>
          ))}
        </div>

        {lastCompletedSession && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-sm text-emerald-900 dark:text-emerald-200">
            <span>
              Completed live run for <strong>{lastCompletedSession.jobName}</strong>.
            </span>
            <button
              type="button"
              onClick={() => onOpenSession(lastCompletedSession.sessionId)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Inspect Output & Artifact
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {automations.length === 0 ? (
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl px-6 py-12 text-center">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              No scheduled tasks yet
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Create a recurring daily brief, weekly goal review, or hourly check-in above.
            </p>
            <button
              type="button"
              onClick={() => setLocalModalOpen(true)}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              New Scheduled Task
            </button>
          </div>
        ) : (
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
            {automations.map((job) => {
              const isRunning = runningAutomationId === job.id;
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
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span
                        className={
                          job.status === 'active'
                            ? 'font-medium text-emerald-700 dark:text-emerald-400'
                            : 'font-medium text-amber-700 dark:text-amber-400'
                        }
                      >
                        {job.status === 'active' ? 'Active' : 'Paused'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{job.scheduleLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-slate-600 dark:text-slate-300">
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

                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      {job.name}
                    </h2>

                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      {job.prompt}
                    </p>

                    {job.decisionCondition && (
                      <div className="pt-0.5 text-xs text-[#1D4ED8] dark:text-[#93C5FD]">
                        <span className="font-medium">Decision Gate (0 output tok): </span>
                        {job.decisionCondition}
                      </div>
                    )}

                    <div className="pt-1 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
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
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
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
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
                      className="p-2 text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors cursor-pointer"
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
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent Run Results ({runLogs.length})
            </h2>
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
              {runLogs.slice(0, 8).map((log) => (
                <div
                  key={log.id}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {log.jobName}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span
                        className={
                          log.status === 'completed'
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                            : log.status === 'skipped'
                              ? 'text-slate-600 dark:text-slate-300 font-medium'
                              : 'text-red-600 dark:text-red-400 font-medium'
                        }
                      >
                        {log.status === 'completed'
                          ? 'Completed'
                          : log.status === 'skipped'
                            ? 'Skipped (Gate)'
                            : 'Failed'}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="font-mono text-slate-400">
                        {formatRelativeDate(log.ranAt)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {log.summary}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenSession(log.sessionId)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] dark:text-[#60A5FA] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Open Result
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Create Scheduled Task Modal */}
      {isModalVisible && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="automation-modal-title"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h2
                id="automation-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                New Scheduled Task
              </h2>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Close scheduled task dialog"
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="p-6 space-y-4">
              {formError && (
                <p
                  role="alert"
                  className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2"
                >
                  {formError}
                </p>
              )}

              <div>
                <label
                  htmlFor="auto-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Task Name
                </label>
                <input
                  id="auto-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Daily Open-Source AI Digest"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="auto-cadence"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Cadence
                  </label>
                  <select
                    id="auto-cadence"
                    value={cadence}
                    onChange={(e) => handleCadenceChange(e.target.value as AutomationCadence)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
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
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Schedule Window
                  </label>
                  <input
                    id="auto-schedule-label"
                    type="text"
                    value={scheduleLabel}
                    onChange={(e) => setScheduleLabel(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="auto-prompt"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Action Prompt
                </label>
                <textarea
                  id="auto-prompt"
                  rows={4}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Describe the exact research, computation, or artifact Kova should generate on each run..."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div>
                <label
                  htmlFor="auto-gate"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Decision Model Gate (Optional — 0-token pre-check)
                </label>
                <input
                  id="auto-gate"
                  type="text"
                  value={decisionCondition}
                  onChange={(e) => setDecisionCondition(e.target.value)}
                  placeholder="e.g., Only execute if lastRunSummary did not already resolve today's check"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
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
