import { useEffect, useState, type ReactNode } from 'react';
import {
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileMinus2,
  FilePlus2,
  Globe,
  Hammer,
  Loader2,
  Search,
  Square,
  Terminal,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { LiveActivityState, LiveBuildStep } from '../lib/liveActivity';
import { MarkdownContent } from './MarkdownContent';

interface LiveThinkingCardProps {
  activity: LiveActivityState;
  fallbackPhase?: string;
  onStop?: () => void;
  compact?: boolean;
  footer?: ReactNode;
}

function StepIcon({ step }: { step: LiveBuildStep }) {
  if (step.status === 'running') {
    return (
      <Loader2
        className="w-3.5 h-3.5 animate-spin text-[#1D4ED8] dark:text-[#60A5FA] shrink-0 mt-0.5"
        aria-hidden="true"
      />
    );
  }
  if (step.status === 'error') {
    return <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0 mt-0.5" aria-hidden="true" />;
  }
  return (
    <CheckCircle2
      className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
      aria-hidden="true"
    />
  );
}

function KindIcon({ kind }: { kind: LiveBuildStep['kind'] }) {
  switch (kind) {
    case 'write':
    case 'artifact':
      return <Hammer className="w-3 h-3 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" aria-hidden="true" />;
    case 'test':
    case 'compute':
      return <Terminal className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />;
    case 'search':
      return <Globe className="w-3 h-3 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />;
    case 'read':
      return <Search className="w-3 h-3 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />;
    default:
      return <Wrench className="w-3 h-3 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />;
  }
}

function formatDurationBadge(ms?: number): string {
  if (ms === undefined) return '';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function LiveThinkingCard({
  activity,
  fallbackPhase = 'Kova is thinking and working…',
  onStop,
  compact = false,
  footer,
}: LiveThinkingCardProps) {
  const [thinkingOpen, setThinkingOpen] = useState(true);
  const [stepsOpen, setStepsOpen] = useState(true);
  const [elapsedSec, setElapsedSec] = useState(() =>
    Math.max(0, Math.floor((Date.now() - activity.startedAt) / 1000)),
  );

  useEffect(() => {
    setElapsedSec(Math.max(0, Math.floor((Date.now() - activity.startedAt) / 1000)));
    const timer = window.setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - activity.startedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activity.startedAt]);

  const completedCount = activity.steps.filter((s) => s.status !== 'running').length;
  const activePhase = activity.phase || fallbackPhase;
  const hasThinking = Boolean(activity.thinkingText.trim());
  const hasSteps = activity.steps.length > 0;
  const hasFiles = activity.touchedFiles.length > 0;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="live-thinking-card"
      className={`bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs ${
        compact ? 'p-3 space-y-2.5' : 'px-5 py-4 space-y-3'
      }`}
    >
      {/* Header Row: Active Phase + Elapsed + Speed + Stop */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Loader2
            className="w-4 h-4 animate-spin text-[#1D4ED8] dark:text-[#60A5FA] shrink-0"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {activePhase}
              </span>
              <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                {elapsedSec}s
              </span>
              {activity.tokensPerSec ? (
                <span className="text-[11px] font-mono tabular-nums text-emerald-600 dark:text-emerald-400 shrink-0">
                  {activity.tokensPerSec} tok/s
                </span>
              ) : null}
            </div>
            {activity.model ? (
              <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
                {activity.model}
              </div>
            ) : null}
          </div>
        </div>

        {onStop && (
          <button
            type="button"
            onClick={onStop}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-700 dark:hover:text-red-300 hover:border-red-300 dark:hover:border-red-800 shrink-0 cursor-pointer"
          >
            <Square className="w-3 h-3 fill-current" aria-hidden="true" />
            Stop
          </button>
        )}
      </div>

      {/* Live Thinking / Reasoning Section */}
      {hasThinking && (
        <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200/80 dark:border-slate-800 overflow-hidden">
          <button
            type="button"
            aria-expanded={thinkingOpen}
            onClick={() => setThinkingOpen((v) => !v)}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              <Brain className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
              <span>Thinking</span>
              <span className="font-normal text-slate-400 dark:text-slate-500">
                (live reasoning)
              </span>
            </span>
            {thinkingOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            )}
          </button>
          {thinkingOpen && (
            <div className="px-3 pb-2.5 pt-0.5 max-h-44 overflow-y-auto">
              <div className="pl-3 border-l-2 border-[#1D4ED8]/35 dark:border-[#60A5FA]/40 text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap font-sans">
                {activity.thinkingText}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Live "What It Is Building" Progress & File Mutations */}
      {(hasSteps || hasFiles) && (
        <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200/80 dark:border-slate-800 overflow-hidden">
          <button
            type="button"
            aria-expanded={stepsOpen}
            onClick={() => setStepsOpen((v) => !v)}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              <Hammer className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
              <span>Building &amp; Actions</span>
              {hasSteps && (
                <span className="font-mono font-normal tabular-nums text-slate-400 dark:text-slate-500">
                  {completedCount}/{activity.steps.length}
                </span>
              )}
            </span>
            {stepsOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            )}
          </button>

          {stepsOpen && (
            <div className="px-3 pb-2.5 space-y-2">
              {hasFiles && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {activity.touchedFiles.map((file) => {
                    const icon =
                      file.action === 'created' ? (
                        <FilePlus2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                      ) : file.action === 'deleted' ? (
                        <FileMinus2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                      ) : (
                        <FileCode2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                      );
                    const tone =
                      file.action === 'created'
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/80'
                        : file.action === 'deleted'
                          ? 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800/80'
                          : 'bg-blue-50 dark:bg-blue-950/40 text-[#1D4ED8] dark:text-[#93C5FD] border-blue-200 dark:border-blue-800/80';
                    const verb =
                      file.action === 'created'
                        ? 'new'
                        : file.action === 'deleted'
                          ? 'del'
                          : 'edit';
                    return (
                      <span
                        key={file.path}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-mono ${tone}`}
                      >
                        {icon}
                        <span className="opacity-70">{verb}</span>
                        <span className="truncate max-w-[200px]">{file.path}</span>
                      </span>
                    );
                  })}
                </div>
              )}

              {hasSteps && (
                <ul className="space-y-1.5 max-h-44 overflow-y-auto">
                  {activity.steps.map((step) => (
                    <li
                      key={step.id}
                      className="flex items-start justify-between gap-2 text-xs leading-snug"
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        <StepIcon step={step} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <KindIcon kind={step.kind} />
                            <span
                              className={
                                step.status === 'running'
                                  ? 'font-medium text-slate-900 dark:text-slate-100 truncate'
                                  : 'text-slate-700 dark:text-slate-300 truncate'
                              }
                            >
                              {step.label}
                            </span>
                          </div>
                          {step.detail ? (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {step.detail}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      {step.durationMs !== undefined && step.status !== 'running' ? (
                        <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0 mt-0.5">
                          {formatDurationBadge(step.durationMs)}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {/* Live Streamed Output Text (when tokens stream incrementally) */}
      {activity.streamedText ? (
        <div
          className={
            compact
              ? 'text-xs text-slate-800 dark:text-slate-200 leading-relaxed pt-1 border-t border-slate-100 dark:border-slate-800'
              : 'text-[14px] text-slate-800 dark:text-slate-200 leading-relaxed pt-1 border-t border-slate-100 dark:border-slate-800'
          }
        >
          <MarkdownContent content={activity.streamedText} />
        </div>
      ) : null}

      {footer}
    </div>
  );
}
