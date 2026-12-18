import { AlertTriangle, Check, Lock, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { ACTION_CATEGORY_LABELS } from '../lib/agentGuardrails';
import type { NeedsYouApprovalItem } from '../lib/approvalPolicyStore';
import type {
  ActionApprovalCategory,
  ApprovalGrantScope,
  ApprovalResolutionStatus,
  PendingApprovalAction,
} from '../lib/types';

function formatDecisionLabel(status: ApprovalResolutionStatus): string {
  switch (status) {
    case 'allowed_once':
      return 'Allowed once';
    case 'allowed_conversation':
      return 'Allowed for conversation';
    case 'allowed_always':
      return 'Always allowed';
    case 'rejected':
      return 'Rejected';
    case 'blocked':
      return 'Blocked by policy';
  }
}

function getCategoryLabel(category?: ActionApprovalCategory): string {
  return category ? ACTION_CATEGORY_LABELS[category] ?? 'Action Gate' : 'Action Gate';
}

interface ApprovalActionRowProps {
  pending: PendingApprovalAction;
  sessionId: string;
  sessionTitle?: string;
  showSessionLink?: boolean;
  resolution?: ApprovalResolutionStatus;
  busy?: boolean;
  onJumpToSession?: (sessionId: string) => void;
  onResolve: (scope: ApprovalGrantScope | 'reject') => void;
}

function ApprovalActionRow({
  pending,
  sessionId,
  sessionTitle,
  showSessionLink = false,
  resolution,
  busy = false,
  onJumpToSession,
  onResolve,
}: ApprovalActionRowProps) {
  const isBlocked = Boolean(pending.hardBlocked);
  const categoryLabel = getCategoryLabel(pending.category);

  return (
    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-3 space-y-2.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold ${
                isBlocked
                  ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                  : pending.riskLevel === 'high'
                    ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : 'bg-zinc-200/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200'
              }`}
            >
              {isBlocked ? (
                <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
              ) : (
                <ShieldAlert className="w-3 h-3 shrink-0" aria-hidden="true" />
              )}
              {categoryLabel}
            </span>

            {pending.riskLevel === 'high' && !isBlocked && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-red-500/10 text-red-700 dark:text-red-300">
                High Risk
              </span>
            )}

            {showSessionLink && sessionTitle && onJumpToSession && (
              <button
                type="button"
                onClick={() => onJumpToSession(sessionId)}
                className="text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline truncate max-w-[220px] cursor-pointer"
              >
                {sessionTitle}
              </button>
            )}
          </div>

          <div className="font-mono text-xs font-semibold text-zinc-900 dark:text-zinc-100 break-words">
            {pending.actionSummary}
          </div>

          <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
            {pending.reason}
          </p>
        </div>

        {resolution && (
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold shrink-0 ${
              resolution === 'rejected' || resolution === 'blocked'
                ? 'bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300'
                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            <Check className="w-3 h-3" aria-hidden="true" />
            {formatDecisionLabel(resolution)}
          </span>
        )}
      </div>

      {!resolution && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-zinc-200/70 dark:border-zinc-800/80">
          {isBlocked ? (
            <div className="flex items-center gap-1.5 text-xs text-red-700 dark:text-red-300">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Blocked under Soul &amp; Identity → Action Approvals policy.</span>
            </div>
          ) : (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => onResolve('once')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-[#1D4ED8] hover:bg-[#1E40AF] text-white cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors"
              >
                <Check className="w-3 h-3" aria-hidden="true" />
                Allow once
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onResolve('conversation')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#111114] text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors"
              >
                Allow for conversation
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onResolve('always')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#111114] text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors"
              >
                Always allow
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onResolve('reject')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors ml-auto"
              >
                <X className="w-3 h-3" aria-hidden="true" />
                Reject
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

interface MessageApprovalCardListProps {
  sessionId: string;
  pendingApprovals: PendingApprovalAction[];
  resolvedApprovals: Record<string, ApprovalResolutionStatus>;
  busy?: boolean;
  onResolve: (pending: PendingApprovalAction, scope: ApprovalGrantScope | 'reject') => void;
}

export function MessageApprovalCardList({
  sessionId,
  pendingApprovals,
  resolvedApprovals,
  busy = false,
  onResolve,
}: MessageApprovalCardListProps) {
  if (!pendingApprovals || pendingApprovals.length === 0) return null;

  return (
    <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-[#141418] border border-amber-300/80 dark:border-amber-800/70 space-y-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 font-semibold text-zinc-900 dark:text-zinc-100">
          <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
          <span>Approval Required ({pendingApprovals.length})</span>
        </div>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          Pause until you allow or reject
        </span>
      </div>

      <div className="space-y-2">
        {pendingApprovals.map((pending) => {
          const compositeKey = `${sessionId}::${pending.id}`;
          const resolution = resolvedApprovals[compositeKey] ?? resolvedApprovals[pending.id];
          return (
            <ApprovalActionRow
              key={pending.id}
              pending={pending}
              sessionId={sessionId}
              resolution={resolution}
              busy={busy}
              onResolve={(scope) => onResolve(pending, scope)}
            />
          );
        })}
      </div>
    </div>
  );
}

interface NeedsYouBannerProps {
  items: NeedsYouApprovalItem[];
  activeSessionId: string;
  busy?: boolean;
  onSelectSession: (sessionId: string) => void;
  onResolve: (item: NeedsYouApprovalItem, scope: ApprovalGrantScope | 'reject') => void;
}

export function NeedsYouBanner({
  items,
  activeSessionId,
  busy = false,
  onSelectSession,
  onResolve,
}: NeedsYouBannerProps) {
  if (!items || items.length === 0) return null;

  return (
    <section
      aria-label="Needs you approval inbox"
      className="max-w-3xl mx-auto mb-4 rounded-xl border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/60 dark:bg-[#18181B] p-3.5 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2">
          <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-600 text-white">
            Needs you · {items.length}
          </span>
          <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            Actions waiting for your decision across conversations
          </span>
        </div>
        <span className="text-xs text-zinc-600 dark:text-zinc-400">
          Choose once, for this conversation, or always
        </span>
      </div>

      <div className="space-y-2 max-h-80 overflow-y-auto pr-0.5">
        {items.slice(0, 5).map((item) => (
          <ApprovalActionRow
            key={item.key}
            pending={item.pending}
            sessionId={item.sessionId}
            sessionTitle={item.sessionTitle}
            showSessionLink={item.sessionId !== activeSessionId}
            busy={busy}
            onJumpToSession={onSelectSession}
            onResolve={(scope) => onResolve(item, scope)}
          />
        ))}
      </div>
    </section>
  );
}
