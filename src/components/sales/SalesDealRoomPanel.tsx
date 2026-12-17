import { useState } from 'react';
import {
  Check,
  ClipboardCheck,
  Copy,
  Download,
  FileText,
  Loader2,
  Mail,
  PhoneCall,
  Scale,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { formatProposalAsMarkdown } from '../../lib/salesEngine';
import type { SalesLead, SalesOfferProfile, SalesStage } from '../../lib/types';
import { DetailHint } from './DetailHint';

interface SalesDealRoomPanelProps {
  lead: SalesLead;
  offer: SalesOfferProfile;
  runningAction: string | null;
  onRunQualification: (lead: SalesLead) => Promise<void>;
  onGenerateProposal: (lead: SalesLead, customScope?: string) => Promise<void>;
  onGenerateCallPlaybook: (lead: SalesLead, callFocus?: string) => Promise<void>;
  onToggleMapStep: (leadId: string, stepIndex: number) => void;
  onUpdateStage: (leadId: string, stage: SalesStage) => void;
  onLoadProposalEmailInComposer: (lead: SalesLead) => void;
}

function verdictStyle(verdict: 'pursue_now' | 'nurture' | 'disqualify'): {
  label: string;
  className: string;
} {
  if (verdict === 'pursue_now') {
    return {
      label: 'Pursue Now',
      className: 'text-emerald-700 dark:text-emerald-400',
    };
  }
  if (verdict === 'disqualify') {
    return {
      label: 'Disqualify',
      className: 'text-red-600 dark:text-red-400',
    };
  }
  return {
    label: 'Nurture',
    className: 'text-amber-700 dark:text-amber-400',
  };
}

export function SalesDealRoomPanel({
  lead,
  offer,
  runningAction,
  onRunQualification,
  onGenerateProposal,
  onGenerateCallPlaybook,
  onToggleMapStep,
  onUpdateStage,
  onLoadProposalEmailInComposer,
}: SalesDealRoomPanelProps) {
  const [proposalScopeInput, setProposalScopeInput] = useState('');
  const [callFocusInput, setCallFocusInput] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const handleDownloadProposalMd = () => {
    if (!lead.proposal) return;
    const md = formatProposalAsMarkdown(lead.proposal, lead.companyName);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug = lead.companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    a.download = `proposal-${slug || 'prospect'}-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const qual = lead.qualification;
  const proposal = lead.proposal;
  const callPlaybook = lead.callPlaybook;
  const completedMapSteps = proposal
    ? proposal.mutualActionPlan.filter((s) => s.completed).length
    : 0;

  return (
    <div className="max-w-5xl space-y-6">
      {/* Header Summary Strip */}
      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Deal Room &amp; Closing Desk — {lead.companyName}
          </h2>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
            <span>{lead.industry}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">Fit {lead.fitScore}/100</span>
            {lead.estimatedDealValue && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                  {lead.estimatedDealValue}
                </span>
              </>
            )}
            {qual && (
              <>
                <span aria-hidden="true">·</span>
                <span className={`font-semibold font-mono tabular-nums ${verdictStyle(qual.verdict).className}`}>
                  MEDDIC {qual.overallScore}/100 ({verdictStyle(qual.verdict).label})
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onUpdateStage(lead.id, 'meeting')}
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap cursor-pointer"
          >
            Mark Meeting
          </button>
          <button
            type="button"
            onClick={() => onUpdateStage(lead.id, 'won')}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap cursor-pointer"
          >
            Mark Closed Won
          </button>
        </div>
      </div>

      {/* SECTION 1: MEDDIC / BANT QUALIFICATION SCORECARD */}
      <section className="p-5 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#16161B] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
            <ClipboardCheck className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
            <span>MEDDIC &amp; BANT Deal Qualification</span>
            <DetailHint
              title="Deal Qualification Audit"
              detail="Evaluates buyer pain, economic buyer authority, ROI budget, timeline urgency, internal champion path, and deal red flags before closing."
            />
          </h3>
          <button
            type="button"
            disabled={runningAction !== null}
            onClick={() => void onRunQualification(lead)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            {runningAction === 'qualify' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {qual ? 'Refresh Qualification' : 'Run Qualification'}
          </button>
        </div>

        {qual ? (
          <div className="space-y-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-slate-500 dark:text-slate-400">Qualification Score:</span>
                <span className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {qual.overallScore}/100
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span className={`font-semibold ${verdictStyle(qual.verdict).className}`}>
                  {verdictStyle(qual.verdict).label}
                </span>
              </div>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Audited {qual.qualifiedAt.slice(0, 10)}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="space-y-1">
                <div className="font-semibold text-slate-900 dark:text-slate-100">Pain &amp; Business Need</div>
                <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{qual.painAndNeed}</p>
              </div>
              <div className="space-y-1">
                <div className="font-semibold text-slate-900 dark:text-slate-100">Economic Buyer &amp; Authority</div>
                <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{qual.economicBuyer}</p>
              </div>
              <div className="space-y-1">
                <div className="font-semibold text-slate-900 dark:text-slate-100">Budget &amp; ROI Payback</div>
                <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{qual.budgetAndRoi}</p>
              </div>
              <div className="space-y-1">
                <div className="font-semibold text-slate-900 dark:text-slate-100">Timeline &amp; Urgency</div>
                <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{qual.timelineAndUrgency}</p>
              </div>
              <div className="space-y-1">
                <div className="font-semibold text-slate-900 dark:text-slate-100">Champion &amp; Multi-Threading Path</div>
                <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{qual.championPath}</p>
              </div>
              <div className="space-y-1">
                <div className="font-semibold text-slate-900 dark:text-slate-100">Competitive Landscape</div>
                <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{qual.competitiveLandscape}</p>
              </div>
            </div>

            {qual.riskFlags.length > 0 && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                <div className="text-xs font-semibold text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                  Deal Risk Flags
                </div>
                <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                  {qual.riskFlags.map((flag, i) => (
                    <li key={i}>{flag}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="text-xs text-slate-700 dark:text-slate-300">
                <strong className="text-slate-900 dark:text-slate-100">Recommended Next Move: </strong>
                {qual.recommendedClosingMove}
              </div>
              {qual.verdict === 'disqualify' && lead.stage !== 'lost' && (
                <button
                  type="button"
                  onClick={() => onUpdateStage(lead.id, 'lost')}
                  className="px-2.5 py-1 text-xs font-medium text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg whitespace-nowrap cursor-pointer"
                >
                  Move to Disqualified
                </button>
              )}
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
            Click <strong>Run Qualification</strong> to score {lead.companyName} across Pain, Economic Buyer, ROI Budget, Timeline, Champion Path, and Deal Risks.
          </p>
        )}
      </section>

      {/* SECTION 2: EXECUTIVE PROPOSAL, 3-TIER PRICING, MUTUAL ACTION PLAN & NEGOTIATION GUARDRAILS */}
      <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
        <div className="space-y-3">
          <div className="space-y-0.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              Executive Proposal, 3-Tier Pricing &amp; Mutual Action Plan
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Generate a ready-to-send ROI proposal, Good / Better / Best pricing, milestone close plan, and negotiation guardrails for {offer.productName}.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="Custom proposal scope or pricing notes"
              value={proposalScopeInput}
              onChange={(e) => setProposalScopeInput(e.target.value)}
              placeholder="Optional scope or pricing note (e.g. 25 seats, annual pilot)…"
              className="flex-1 min-w-[200px] max-w-md px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
            />
            <button
              type="button"
              disabled={runningAction !== null}
              onClick={() => void onGenerateProposal(lead, proposalScopeInput.trim() || undefined)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              {runningAction === 'proposal' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {proposal ? 'Regenerate Proposal' : 'Generate Proposal & MAP'}
            </button>
          </div>
        </div>

        {proposal ? (
          <div className="space-y-5 pt-3 border-t border-slate-100 dark:border-slate-800">
            {/* Proposal Header & Export Actions */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {proposal.title}
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    handleCopy('proposal_md', formatProposalAsMarkdown(proposal, lead.companyName))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap cursor-pointer"
                >
                  {copiedKey === 'proposal_md' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {copiedKey === 'proposal_md' ? 'Copied' : 'Copy Markdown'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadProposalMd}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Download .md
                </button>
                <button
                  type="button"
                  onClick={() => onLoadProposalEmailInComposer(lead)}
                  className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg whitespace-nowrap cursor-pointer"
                >
                  <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                  Load Proposal Email in Composer
                </button>
              </div>
            </div>

            {/* Executive Summary / Cost of Inaction / Proposed Solution */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="space-y-1">
                <div className="font-semibold text-slate-900 dark:text-slate-100">Executive Summary</div>
                <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                  {proposal.executiveSummary}
                </p>
              </div>
              <div className="space-y-1">
                <div className="font-semibold text-amber-700 dark:text-amber-400">Cost of Inaction</div>
                <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                  {proposal.costOfInaction}
                </p>
              </div>
              <div className="space-y-1">
                <div className="font-semibold text-slate-900 dark:text-slate-100">Proposed Solution</div>
                <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                  {proposal.proposedSolution}
                </p>
              </div>
              <div className="space-y-1">
                <div className="font-semibold text-emerald-700 dark:text-emerald-400">Expected ROI &amp; Timeline</div>
                <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                  {proposal.expectedRoi}
                </p>
                <p className="text-slate-500 dark:text-slate-400 font-mono text-[11px] pt-1">
                  {proposal.implementationTimeline}
                </p>
              </div>
            </div>

            {/* 3-Tier Pricing Grid */}
            {proposal.pricingOptions.length > 0 && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Good / Better / Best Investment Options
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {proposal.pricingOptions.map((opt, idx) => (
                    <div key={idx} className="p-3.5 space-y-2">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {opt.tierName}
                        </span>
                        <span className="text-xs font-bold font-mono tabular-nums text-[#1D4ED8] dark:text-[#60A5FA]">
                          {opt.price}
                        </span>
                      </div>
                      <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                        {opt.deliverables.map((d, di) => (
                          <li key={di}>{d}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Interactive Mutual Action Plan (MAP) */}
            {proposal.mutualActionPlan.length > 0 && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Mutual Action Plan (Close Checklist)
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {completedMapSteps}/{proposal.mutualActionPlan.length} complete
                  </span>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {proposal.mutualActionPlan.map((step, idx) => (
                    <label
                      key={idx}
                      className="py-2 flex items-start gap-2.5 text-xs cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(step.completed)}
                        onChange={() => onToggleMapStep(lead.id, idx)}
                        className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-[#1D4ED8] focus:ring-[#1D4ED8]"
                      />
                      <div className="flex-1 min-w-0">
                        <span
                          className={
                            step.completed
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-800 dark:text-slate-200'
                          }
                        >
                          {step.step}
                        </span>
                        <span className="ml-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {step.owner} · {step.targetWindow}
                        </span>
                      </div>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Negotiation Guardrails */}
            {proposal.negotiationGuardrails.length > 0 && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Scale className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  Negotiation Guardrails &amp; Give-Gets
                </div>
                <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                  {proposal.negotiationGuardrails.map((rule, i) => (
                    <li key={i}>{rule}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
            Click <strong>Generate Proposal &amp; MAP</strong> to create a tailored executive business case, 3 pricing options, interactive close checklist, and proposal delivery email for {lead.companyName}.
          </p>
        )}
      </section>

      {/* SECTION 3: SPIN / CHALLENGER DISCOVERY & DEMO CALL PLAYBOOK */}
      <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
        <div className="space-y-3">
          <div className="space-y-0.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <PhoneCall className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" aria-hidden="true" />
              Discovery &amp; Demo Call Playbook (SPIN / Challenger)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Prepare your opener, diagnostic questions, outcome-first demo script, trial closes, and calendar lock-in before jumping on a call.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="Call focus or stakeholder role"
              value={callFocusInput}
              onChange={(e) => setCallFocusInput(e.target.value)}
              placeholder="Optional stakeholder or focus (e.g. CFO ROI review, CTO demo)…"
              className="flex-1 min-w-[200px] max-w-md px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
            />
            <button
              type="button"
              disabled={runningAction !== null}
              onClick={() => void onGenerateCallPlaybook(lead, callFocusInput.trim() || undefined)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              {runningAction === 'call_prep' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {callPlaybook ? 'Refresh Call Script' : 'Generate Call Playbook'}
            </button>
          </div>
        </div>

        {callPlaybook ? (
          <div className="space-y-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-slate-700 dark:text-slate-300">
                <strong className="text-slate-900 dark:text-slate-100">Objective: </strong>
                {callPlaybook.callObjective}
              </div>
              <button
                type="button"
                onClick={() => {
                  const fullScript = [
                    `CALL PLAYBOOK — ${lead.companyName}`,
                    `Objective: ${callPlaybook.callObjective}`,
                    `\nOpener:\n${callPlaybook.permissionOpener}`,
                    `\nDiscovery Questions:\n${callPlaybook.discoveryQuestions.map((q, i) => `${i + 1}. ${q}`).join('\n')}`,
                    `\nValue Proof Points:\n${callPlaybook.valueProofPoints.map((p) => `- ${p}`).join('\n')}`,
                    `\nDemo Talk Track:\n${callPlaybook.demoTalkTrack.map((d, i) => `${i + 1}. ${d}`).join('\n')}`,
                    `\nTrial Close Questions:\n${callPlaybook.trialCloseQuestions.map((t) => `- ${t}`).join('\n')}`,
                    `\nNext-Step Lock-In:\n${callPlaybook.nextStepLockIn}`,
                  ].join('\n');
                  handleCopy('call_script', fullScript);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap cursor-pointer"
              >
                {copiedKey === 'call_script' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {copiedKey === 'call_script' ? 'Copied Script' : 'Copy Script'}
              </button>
            </div>

            <div className="space-y-1">
              <div className="font-semibold text-slate-900 dark:text-slate-100">Permission-Based Opener</div>
              <p className="text-slate-700 dark:text-slate-300 italic leading-relaxed">
                “{callPlaybook.permissionOpener}”
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  SPIN / Implication Discovery Questions
                </div>
                <ol className="list-decimal pl-4 space-y-1 text-slate-600 dark:text-slate-400 leading-relaxed">
                  {callPlaybook.discoveryQuestions.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ol>
              </div>

              <div className="space-y-1.5">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Outcome-First Demo Talk Track
                </div>
                <ol className="list-decimal pl-4 space-y-1 text-slate-600 dark:text-slate-400 leading-relaxed">
                  {callPlaybook.demoTalkTrack.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="space-y-1.5">
                <div className="font-semibold text-slate-900 dark:text-slate-100">Value Proof Points</div>
                <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-400">
                  {callPlaybook.valueProofPoints.map((pt, i) => (
                    <li key={i}>{pt}</li>
                  ))}
                </ul>
              </div>
              <div className="space-y-1.5">
                <div className="font-semibold text-slate-900 dark:text-slate-100">Trial Close Questions</div>
                <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-400">
                  {callPlaybook.trialCloseQuestions.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-slate-700 dark:text-slate-300">
              <strong className="text-slate-900 dark:text-slate-100">Next-Step Calendar Lock-In: </strong>
              {callPlaybook.nextStepLockIn}
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
            Click <strong>Generate Call Playbook</strong> to build a tailored discovery &amp; demo call script before speaking with {lead.companyName}.
          </p>
        )}
      </section>
    </div>
  );
}
