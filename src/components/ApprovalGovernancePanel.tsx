import { RotateCcw, ShieldCheck, Trash2 } from 'lucide-react';
import {
  ACTION_CATEGORY_LABELS,
  GOVERNABLE_ACTION_CATEGORIES,
} from '../lib/agentGuardrails';
import type {
  ActionApprovalCategory,
  ApprovalAuditEntry,
  ApprovalPolicyConfig,
  AskBeforeMode,
} from '../lib/types';

interface ApprovalGovernancePanelProps {
  policy: ApprovalPolicyConfig;
  auditLog: ApprovalAuditEntry[];
  onUpdatePolicy: (updates: Partial<ApprovalPolicyConfig>) => void;
  onRevokeRule: (scope: 'conversation' | 'always', ruleKey: string, sessionId?: string) => void;
  onResetPolicy?: () => void;
}

const ASK_BEFORE_OPTIONS: Array<{
  value: AskBeforeMode;
  label: string;
  description: string;
}> = [
  {
    value: 'risky_changes',
    label: 'Risky changes',
    description:
      'Pause on external sends, deletes, publishing, and skill changes; let safe reads run smoothly.',
  },
  {
    value: 'every_change',
    label: 'Every change',
    description:
      'Require your confirmation on every workspace write, schedule, setting update, and external mutation.',
  },
];

export function ApprovalGovernancePanel({
  policy,
  auditLog,
  onUpdatePolicy,
  onRevokeRule,
  onResetPolicy,
}: ApprovalGovernancePanelProps) {
  const toggleBlockedCategory = (category: ActionApprovalCategory) => {
    const exists = policy.blockedCategories.includes(category);
    const next = exists
      ? policy.blockedCategories.filter((c) => c !== category)
      : [...policy.blockedCategories, category];
    onUpdatePolicy({ blockedCategories: next });
  };

  const conversationRuleCount = Object.values(policy.conversationAllowedTools).reduce(
    (sum, list) => sum + list.length,
    0,
  );

  return (
    <section
      aria-label="Action Approvals and Governance"
      className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Action Approvals &amp; Governance
            </h2>
          </div>
          <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-2xl">
            Configure when Kova must pause for an approval card (Allow once, Allow for conversation,
            or Always allow) and which high-impact action categories are globally closed.
          </p>
        </div>

        {onResetPolicy && (
          <button
            type="button"
            onClick={onResetPolicy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Reset Defaults
          </button>
        )}
      </div>

      {/* Ask before mode */}
      <div className="space-y-2">
        <span className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
          Ask before
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {ASK_BEFORE_OPTIONS.map((opt) => {
            const active = policy.askBefore === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={active}
                onClick={() => onUpdatePolicy({ askBefore: opt.value })}
                className={`text-left px-3.5 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                  active
                    ? 'border-[#1D4ED8] bg-[#1D4ED8]/5 dark:border-[#3B82F6] dark:bg-[#3B82F6]/10'
                    : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                }`}
              >
                <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  {opt.label}
                </div>
                <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5 leading-relaxed">
                  {opt.description}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Category blocks */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
            Action Category Locks (Strictest Rule Wins)
          </span>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            Closed categories cannot be overridden per run
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {GOVERNABLE_ACTION_CATEGORIES.map((item) => {
            const closed = policy.blockedCategories.includes(item.category);
            return (
              <label
                key={item.category}
                className="flex items-start justify-between gap-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#111114] p-3 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    {item.label}
                  </div>
                  <div className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5 leading-snug">
                    {closed ? 'Closed globally (blocked)' : item.description}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={closed}
                  onChange={() => toggleBlockedCategory(item.category)}
                  aria-label={`Close ${item.label}`}
                  className="mt-0.5 h-4 w-4 accent-[#1D4ED8] shrink-0"
                />
              </label>
            );
          })}
        </div>
      </div>

      {/* Saved allow rules */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
            Saved Allow Rules ({policy.alwaysAllowedTools.length} always · {conversationRuleCount} conversation)
          </span>
        </div>

        {policy.alwaysAllowedTools.length === 0 && conversationRuleCount === 0 ? (
          <p className="text-xs text-zinc-500 dark:text-zinc-400 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#111114] px-3 py-2.5">
            No saved allow overrides yet. Choosing “Allow for conversation” or “Always allow” on an
            approval card adds a scoped rule here.
          </p>
        ) : (
          <div className="space-y-1.5">
            {policy.alwaysAllowedTools.map((rule) => (
              <div
                key={`always_${rule}`}
                className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#111114] px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold shrink-0">
                    Always
                  </span>
                  <span className="font-mono text-zinc-800 dark:text-zinc-200 truncate">
                    {rule}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onRevokeRule('always', rule)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-red-600 dark:hover:text-red-400 cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Revoke
                </button>
              </div>
            ))}

            {Object.entries(policy.conversationAllowedTools).map(([sid, rules]) =>
              rules.map((rule) => (
                <div
                  key={`conv_${sid}_${rule}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#111114] px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 font-semibold shrink-0">
                      Conversation
                    </span>
                    <span className="font-mono text-zinc-800 dark:text-zinc-200 truncate">
                      {rule}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRevokeRule('conversation', rule, sid)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-red-600 dark:hover:text-red-400 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Revoke
                  </button>
                </div>
              )),
            )}
          </div>
        )}
      </div>

      {/* Recent decision log */}
      {auditLog.length > 0 && (
        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
            Recent Approval Decisions
          </span>
          <div className="max-h-36 overflow-y-auto rounded-lg border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-200 dark:divide-zinc-800 bg-zinc-50/70 dark:bg-[#111114]">
            {auditLog.slice(0, 8).map((entry) => (
              <div
                key={entry.id}
                className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <span className="font-mono text-zinc-800 dark:text-zinc-200 truncate max-w-md">
                  [{ACTION_CATEGORY_LABELS[entry.category] ?? entry.category}] {entry.actionSummary}
                </span>
                <span className="font-semibold text-zinc-600 dark:text-zinc-300 shrink-0">
                  {entry.decision.replace('_', ' ')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
