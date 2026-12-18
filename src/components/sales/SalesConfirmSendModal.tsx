import { Loader2, Mail, Send, X } from 'lucide-react';

export interface PendingEmailSendItem {
  leadId: string;
  companyName: string;
  to: string;
  subject: string;
  body: string;
  threadId?: string;
  inReplyTo?: string;
  touchId?: string;
}

interface SalesConfirmSendModalProps {
  items: PendingEmailSendItem[] | null;
  sending: boolean;
  transportLabel?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export function SalesConfirmSendModal({
  items,
  sending,
  transportLabel = 'Gmail',
  onCancel,
  onConfirm,
}: SalesConfirmSendModalProps) {
  if (!items || items.length === 0) return null;

  const isBatch = items.length > 1;
  const first = items[0];
  const isReply = Boolean(first.threadId);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isBatch ? `Confirm sending ${items.length} emails` : 'Confirm sending email'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !sending) onCancel();
      }}
    >
      <div className="w-full max-w-xl bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Mail className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              {isBatch
                ? `Send ${items.length} outreach emails via ${transportLabel}?`
                : isReply
                  ? `Send reply to ${first.companyName} via ${transportLabel}?`
                  : `Send email to ${first.companyName} via ${transportLabel}?`}
            </h2>
          </div>
          <button
            type="button"
            disabled={sending}
            onClick={onCancel}
            aria-label="Close send confirmation"
            className="p-1 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 rounded-md cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-sm">
          <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
            {isBatch
              ? `Review the ${items.length} recipients below. Emails will be dispatched directly via ${transportLabel}.`
              : `Review the recipient, subject, and message body below before sending via ${transportLabel}.`}
          </p>

          {isBatch ? (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg">
              {items.map((item) => (
                <div key={`${item.leadId}_${item.to}`} className="px-3.5 py-2.5 space-y-0.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                      {item.companyName}
                    </span>
                    <span className="font-mono text-zinc-600 dark:text-zinc-300 truncate">
                      {item.to}
                    </span>
                  </div>
                  <div className="text-xs text-zinc-600 dark:text-zinc-400 truncate">
                    Subject: {item.subject}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-3 border border-zinc-200 dark:border-zinc-800 rounded-lg p-4 bg-zinc-50/70 dark:bg-[#111114]">
              <div className="grid grid-cols-[64px_1fr] gap-y-1.5 text-xs">
                <span className="text-zinc-500 dark:text-zinc-400 font-medium">To</span>
                <span className="font-mono text-zinc-900 dark:text-zinc-100 break-all">
                  {first.to}
                </span>
                <span className="text-zinc-500 dark:text-zinc-400 font-medium">Subject</span>
                <span className="font-semibold text-zinc-900 dark:text-zinc-100 break-words">
                  {first.subject}
                </span>
              </div>
              <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 text-xs text-zinc-800 dark:text-zinc-200 whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto">
                {first.body}
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-end gap-2.5 bg-zinc-50/70 dark:bg-[#111114]">
          <button
            type="button"
            disabled={sending}
            onClick={onCancel}
            className="px-4 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={sending}
            onClick={onConfirm}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            {sending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {sending
              ? 'Sending…'
              : isBatch
                ? `Confirm & Send ${items.length} Emails`
                : isReply
                  ? 'Confirm & Send Reply'
                  : 'Confirm & Send Email'}
          </button>
        </div>
      </div>
    </div>
  );
}
