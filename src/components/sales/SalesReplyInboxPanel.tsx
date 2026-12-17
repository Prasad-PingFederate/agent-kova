import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Inbox,
  Loader2,
  Mail,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type { GmailMessageSummary } from '../../lib/googleWorkspace';
import { extractSenderEmail, rankGoodDeals } from '../../lib/salesEngine';
import type { SalesMailStatus } from '../../lib/salesMailEngine';
import type { SalesLead, SalesReplyIntent, SalesStage } from '../../lib/types';
import { GoogleSignInButton } from '../GoogleSignInButton';
import { DetailHint } from './DetailHint';

interface SalesReplyInboxPanelProps {
  leads: SalesLead[];
  selectedLead: SalesLead | null;
  gmailConnected: boolean;
  mailStatus: SalesMailStatus | null;
  mailTransport: 'server_smtp' | 'gmail';
  syncingGmail: boolean;
  syncingImap: boolean;
  analyzingReply: boolean;
  unmatchedInbox: GmailMessageSummary[];
  onConnectGmail: () => void;
  onSyncReplies: () => Promise<void>;
  onSyncImapReplies: () => Promise<void>;
  onSelectLead: (leadId: string) => void;
  onImportInboxSenderAsLead: (msg: GmailMessageSummary) => void;
  onAnalyzeReply: (params: {
    lead: SalesLead | null;
    replyText: string;
    replySubject: string;
    replyFrom: string;
    threadSummary?: string;
  }) => Promise<void>;
  onApplyRecommendedStage: (leadId: string, stage: SalesStage) => void;
  onRequestSendReply: (params: {
    leadId: string;
    companyName: string;
    to: string;
    subject: string;
    body: string;
    threadId?: string;
    inReplyTo?: string;
  }) => void;
}

const INTENT_LABELS: Record<SalesReplyIntent, { label: string; colorClass: string }> = {
  hot_deal: { label: 'Hot Deal — Ready to Buy/Meet', colorClass: 'text-emerald-700 dark:text-emerald-400' },
  interested: { label: 'Interested — Warm Deal', colorClass: 'text-[#1D4ED8] dark:text-[#60A5FA]' },
  question: { label: 'Buyer Question', colorClass: 'text-amber-700 dark:text-amber-400' },
  objection: { label: 'Objection to Handle', colorClass: 'text-amber-700 dark:text-amber-400' },
  referral: { label: 'Internal Referral', colorClass: 'text-[#1D4ED8] dark:text-[#60A5FA]' },
  out_of_office: { label: 'Out of Office', colorClass: 'text-slate-600 dark:text-slate-400' },
  not_interested: { label: 'Not Interested', colorClass: 'text-red-600 dark:text-red-400' },
};

export function SalesReplyInboxPanel({
  leads,
  selectedLead,
  gmailConnected,
  mailStatus,
  mailTransport,
  syncingGmail,
  syncingImap,
  analyzingReply,
  unmatchedInbox,
  onConnectGmail,
  onSyncReplies,
  onSyncImapReplies,
  onSelectLead,
  onImportInboxSenderAsLead,
  onAnalyzeReply,
  onApplyRecommendedStage,
  onRequestSendReply,
}: SalesReplyInboxPanelProps) {
  const canSendReply = Boolean(gmailConnected || mailStatus?.configured);
  const sendLabel =
    mailTransport === 'server_smtp' && mailStatus?.configured
      ? `Send Reply via ${mailStatus.providerLabel}`
      : gmailConnected
        ? 'Send Reply via Gmail'
        : 'Send Reply (Configure Mail)';
  const [manualReplyText, setManualReplyText] = useState('');
  const [manualReplySubject, setManualReplySubject] = useState('');
  const [draftSubject, setDraftSubject] = useState('');
  const [draftBody, setDraftBody] = useState('');

  const goodDeals = rankGoodDeals(leads).slice(0, 8);
  const threadHistory = selectedLead?.emailHistory ?? [];
  const latestInbound = [...threadHistory].reverse().find((m) => m.direction === 'inbound');
  const analysis = selectedLead?.latestReplyAnalysis;

  useEffect(() => {
    if (analysis) {
      setDraftSubject(analysis.suggestedSubject);
      setDraftBody(analysis.suggestedReplyBody);
    } else if (latestInbound) {
      setDraftSubject(
        /^re:/i.test(latestInbound.subject) ? latestInbound.subject : `Re: ${latestInbound.subject}`,
      );
      setDraftBody('');
    } else {
      setDraftSubject('');
      setDraftBody('');
    }
  }, [selectedLead?.id, analysis?.analyzedAt, latestInbound?.id]);

  const handleAnalyzeLatestOrManual = async () => {
    const replyText = manualReplyText.trim() || latestInbound?.body || '';
    if (!replyText) return;
    const replySubject =
      manualReplySubject.trim() || latestInbound?.subject || `Re: ${selectedLead?.companyName ?? 'Inquiry'}`;
    const replyFrom =
      latestInbound?.from || selectedLead?.contactEmail || 'prospect@company.com';
    const threadSummary = threadHistory
      .slice(-5)
      .map((m) => `[${m.direction.toUpperCase()} ${m.timestamp.slice(0, 10)}] ${m.subject}: ${m.body.slice(0, 500)}`)
      .join('\n---\n');

    await onAnalyzeReply({
      lead: selectedLead,
      replyText,
      replySubject,
      replyFrom,
      threadSummary: threadSummary || undefined,
    });
  };

  const handleTriggerSendReply = () => {
    if (!selectedLead) return;
    const recipient =
      extractSenderEmail(latestInbound?.from) || selectedLead.contactEmail || '';
    if (!recipient || !draftSubject.trim() || !draftBody.trim()) return;
    onRequestSendReply({
      leadId: selectedLead.id,
      companyName: selectedLead.companyName,
      to: recipient,
      subject: draftSubject.trim(),
      body: draftBody.trim(),
      threadId: latestInbound?.gmailThreadId || selectedLead.lastGmailThreadId,
      inReplyTo: latestInbound?.rfcMessageId,
    });
  };

  return (
    <div className="space-y-6">
      {/* Inbox Sync Control Bar (IMAP + Gmail) */}
      <div className="p-4 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#16161B] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0 flex items-center gap-1.5">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Replies &amp; Deal Reader
          </h2>
          <DetailHint
            title="How Reply Sync Works"
            detail={
              mailStatus?.imapConfigured
                ? `Open-source IMAP inbox ready (${mailStatus.imapHostLabel ?? 'TLS'}) — sync prospect replies with zero OAuth approval, or use Gmail.`
                : gmailConnected
                  ? 'Gmail connected — sync replies from prospects, spot hot deals, and send threaded closing replies.'
                  : 'Sync replies via open-source IMAP (add IMAP_HOST, IMAP_USER, IMAP_PASS in Settings → Secrets) or connect Gmail — or paste any reply manually below.'
            }
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={syncingImap}
            onClick={() => void onSyncImapReplies()}
            title={
              mailStatus?.imapConfigured
                ? 'Scan your IMAP mailbox via ImapFlow TLS for prospect replies'
                : 'Add IMAP_HOST, IMAP_USER, and IMAP_PASS in Settings → Secrets to sync replies without Google OAuth'
            }
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
              mailStatus?.imapConfigured
                ? 'text-white bg-[#1D4ED8] hover:bg-[#1E40AF]'
                : 'text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {syncingImap ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {syncingImap ? 'Scanning IMAP…' : 'Sync IMAP Replies'}
          </button>

          {gmailConnected ? (
            <button
              type="button"
              disabled={syncingGmail}
              onClick={() => void onSyncReplies()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              {syncingGmail ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {syncingGmail ? 'Scanning Gmail…' : 'Sync Gmail'}
            </button>
          ) : (
            <GoogleSignInButton compact label="Connect Gmail" onClick={onConnectGmail} />
          )}
        </div>
      </div>

      {/* Good Deals Radar */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            Best Deal Opportunities
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Ranked by reply intent &amp; fit score
          </span>
        </div>

        {goodDeals.length === 0 ? (
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-xs text-slate-500 dark:text-slate-400">
            Find companies on the left or sync Gmail replies to rank your strongest sales deals here.
          </div>
        ) : (
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
            {goodDeals.map((deal) => {
              const isSelected = deal.id === selectedLead?.id;
              const intentMeta = deal.latestReplyAnalysis
                ? INTENT_LABELS[deal.latestReplyAnalysis.intent]
                : null;
              return (
                <button
                  key={deal.id}
                  type="button"
                  onClick={() => onSelectLead(deal.id)}
                  className={`w-full text-left px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#1D4ED8]/5 dark:bg-[#3B82F6]/10'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 text-sm">
                      <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {deal.companyName}
                      </span>
                      <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                        Fit {deal.fitScore}/100
                      </span>
                      {deal.estimatedDealValue && (
                        <>
                          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                          <span className="text-xs font-mono text-emerald-700 dark:text-emerald-400 shrink-0">
                            {deal.estimatedDealValue}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono">{deal.contactEmail || 'Email not fetched yet'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">{deal.stage}</span>
                      {intentMeta && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className={`font-medium ${intentMeta.colorClass}`}>
                            {intentMeta.label}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <span className="text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] whitespace-nowrap shrink-0">
                    {deal.hasUnreadReply ? 'New Reply →' : 'Open Thread →'}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Active Lead Conversation Thread + AI Reply Drafter */}
      {selectedLead && (
        <section className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
          {/* Left: Email Thread + Paste Reply Box */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Email Thread · {selectedLead.companyName}
              </h3>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {threadHistory.length} {threadHistory.length === 1 ? 'message' : 'messages'}
              </span>
            </div>

            {threadHistory.length > 0 ? (
              <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
                {threadHistory.map((entry) => (
                  <div
                    key={entry.id}
                    className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                      entry.direction === 'inbound'
                        ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/50 dark:bg-emerald-950/20'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F19]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                        {entry.direction === 'inbound' ? `Reply from ${entry.from}` : `Sent to ${entry.to}`}
                      </span>
                      <span className="font-mono tabular-nums shrink-0">
                        {entry.timestamp.slice(0, 10)}
                      </span>
                    </div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {entry.subject}
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                      {entry.body}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No synced Gmail messages for {selectedLead.companyName} yet. Sync Gmail above or paste a prospect reply below to classify the deal and draft a reply.
              </p>
            )}

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <label
                htmlFor="sales-paste-reply"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                {latestInbound
                  ? 'Analyze Latest Gmail Reply (or paste a new message)'
                  : 'Paste Prospect Reply to Analyze & Draft Response'}
              </label>
              <input
                type="text"
                aria-label="Prospect reply subject"
                value={manualReplySubject}
                onChange={(e) => setManualReplySubject(e.target.value)}
                placeholder={latestInbound?.subject || 'Reply subject (optional)'}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
              />
              <textarea
                id="sales-paste-reply"
                rows={4}
                value={manualReplyText}
                onChange={(e) => setManualReplyText(e.target.value)}
                placeholder={
                  latestInbound
                    ? 'Leave empty to analyze the latest synced reply above, or paste a newer reply here…'
                    : 'e.g. "Hi, this looks relevant for our 40-person team. What is your pricing and can we see a quick demo this week?"'
                }
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
              />
              <button
                type="button"
                disabled={analyzingReply || (!manualReplyText.trim() && !latestInbound)}
                onClick={() => void handleAnalyzeLatestOrManual()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                {analyzingReply ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {analyzingReply ? 'Analyzing Reply…' : 'Analyze Reply & Draft Close'}
              </button>
            </div>
          </div>

          {/* Right: AI Deal Qualification & Threaded Reply Composer */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              AI Deal Assessment &amp; Reply Composer
            </h3>

            {analysis ? (
              <div className="space-y-3 pb-3 border-b border-slate-200 dark:border-slate-800 text-xs">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className={`font-semibold ${INTENT_LABELS[analysis.intent].colorClass}`}>
                    {INTENT_LABELS[analysis.intent].label}
                  </span>
                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    Confidence {analysis.confidence}%
                  </span>
                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                  <span className="capitalize text-slate-600 dark:text-slate-400">
                    Temperature: {analysis.dealTemperature}
                  </span>
                </div>

                <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                  {analysis.summary}
                </p>

                {analysis.buyerNeeds.length > 0 && (
                  <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-400">
                    {analysis.buyerNeeds.map((need, i) => (
                      <li key={i}>{need}</li>
                    ))}
                  </ul>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-slate-600 dark:text-slate-400">
                    Next step: <strong className="text-slate-900 dark:text-slate-100">{analysis.nextBestAction}</strong>
                  </span>
                  {selectedLead.stage !== analysis.recommendedStage && (
                    <button
                      type="button"
                      onClick={() => onApplyRecommendedStage(selectedLead.id, analysis.recommendedStage)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-md cursor-pointer whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                      Move to {analysis.recommendedStage}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Click <strong>Analyze Reply &amp; Draft Close</strong> to classify buyer intent and generate a tailored reply linking directly to your site or booking page.
              </p>
            )}

            <div className="space-y-2.5">
              <div className="space-y-1">
                <label
                  htmlFor="sales-reply-subject"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Reply Subject
                </label>
                <input
                  id="sales-reply-subject"
                  type="text"
                  value={draftSubject}
                  onChange={(e) => setDraftSubject(e.target.value)}
                  placeholder="Re: Your subject"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="sales-reply-body"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Reply Body
                </label>
                <textarea
                  id="sales-reply-body"
                  rows={7}
                  value={draftBody}
                  onChange={(e) => setDraftBody(e.target.value)}
                  placeholder="Your tailored response will appear here and can be edited before sending…"
                  className="w-full px-3 py-2 text-xs leading-relaxed rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                  To: {extractSenderEmail(latestInbound?.from) || selectedLead.contactEmail || 'No email set'}
                </span>
                <button
                  type="button"
                  disabled={
                    !canSendReply ||
                    !(extractSenderEmail(latestInbound?.from) || selectedLead.contactEmail) ||
                    !draftSubject.trim() ||
                    !draftBody.trim()
                  }
                  onClick={handleTriggerSendReply}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  {sendLabel}
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Recent Unmatched Gmail Inquiries (Convert into Leads) */}
      {unmatchedInbox.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <Inbox className="w-4 h-4 text-slate-500" aria-hidden="true" />
              Other Recent Gmail Messages ({unmatchedInbox.length})
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Add inbound prospects to your pipeline with 1 click
            </span>
          </div>
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
            {unmatchedInbox.slice(0, 6).map((msg) => (
              <div
                key={msg.id}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {msg.subject}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5">
                    <Mail className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>{msg.from}</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 truncate">
                    {msg.snippet}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onImportInboxSenderAsLead(msg)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Track as Lead
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
