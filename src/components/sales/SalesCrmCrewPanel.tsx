import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Brain,
  Check,
  Copy,
  Flame,
  Kanban,
  Loader2,
  Play,
  Plus,
  Send,
  Trash2,
  Users,
} from 'lucide-react';
import { SALES_STAGES } from '../../lib/salesEngine.ts';
import {
  auditSalesDraftQuality,
  buildOmnichannelMessage,
  routeLeadQualificationState,
  searchProspectMemories,
  type CrewAgentStepResult,
  type CrewSquadRunResult,
  type FirecrawlPageResult,
  type SalesMemoryKind,
  type SalesOsStore,
  type SalesProspectMemory,
} from '../../lib/salesOsEngine.ts';
import { runLocalWorkflowPrompt } from '../../lib/localLlmClient.ts';
import { getLocalAuthToken } from '../../lib/llmConfigStore.ts';
import type { LlmRuntimeConfig, SalesLead, SalesOfferProfile, SalesStage } from '../../lib/types.ts';
import { DetailHint } from './DetailHint';

interface SalesCrmCrewPanelProps {
  leads: SalesLead[];
  selectedLead: SalesLead | null;
  offer: SalesOfferProfile;
  llmConfig?: LlmRuntimeConfig;
  osStore: SalesOsStore;
  onUpdateOsStore: (updater: (prev: SalesOsStore) => SalesOsStore) => void;
  onSelectLead: (leadId: string) => void;
  onUpdateLeadStage: (leadId: string, stage: SalesStage) => void;
  onUpdateLeadDealValue: (leadId: string, value: number) => void;
  onLoadDraftInComposer: (leadId: string, subject: string, body: string) => void;
  onRecordMeterEvent: (code: 'pages_crawled' | 'crew_runs' | 'leads_enriched', label: string) => void;
}

type CrmSubTab = 'kanban' | 'crew' | 'firecrawl' | 'mem0';

const KANBAN_STAGES: SalesStage[] = ['new', 'researched', 'contacted', 'replied', 'meeting', 'won'];

export const SalesCrmCrewPanel: React.FC<SalesCrmCrewPanelProps> = ({
  leads,
  selectedLead,
  offer,
  llmConfig,
  osStore,
  onUpdateOsStore,
  onSelectLead,
  onUpdateLeadStage,
  onUpdateLeadDealValue,
  onLoadDraftInComposer,
  onRecordMeterEvent,
}) => {
  const [subTab, setSubTab] = useState<CrmSubTab>('kanban');

  // Firecrawl state
  const [crawlUrl, setCrawlUrl] = useState<string>(selectedLead?.websiteUrl || '');
  const [includeSubpages, setIncludeSubpages] = useState<boolean>(true);
  const [crawling, setCrawling] = useState<boolean>(false);
  const [crawlError, setCrawlError] = useState<string | null>(null);
  const [copiedMd, setCopiedMd] = useState<boolean>(false);

  // Mem0 state
  const [memKind, setMemKind] = useState<SalesMemoryKind>('preference');
  const [memFact, setMemFact] = useState<string>('');
  const [memScope, setMemScope] = useState<'lead' | 'global'>('lead');
  const [memQuery, setMemQuery] = useState<string>('');

  // CrewAI + LangGraph Squad state
  const [runningCrew, setRunningCrew] = useState<boolean>(false);
  const [crewError, setCrewError] = useState<string | null>(null);

  const activeLead = selectedLead ?? leads[0] ?? null;

  const latestCrawl: FirecrawlPageResult | null = useMemo(() => {
    const key = (activeLead?.websiteUrl || crawlUrl).trim().toLowerCase();
    return osStore.firecrawlCache[key] ?? Object.values(osStore.firecrawlCache)[0] ?? null;
  }, [osStore.firecrawlCache, activeLead?.websiteUrl, crawlUrl]);

  const recalledMemories = useMemo(() => {
    return searchProspectMemories(
      osStore.memories,
      activeLead?.id ?? 'global',
      memQuery,
      12,
    );
  }, [osStore.memories, activeLead?.id, memQuery]);

  const latestCrewRun: CrewSquadRunResult | null = useMemo(() => {
    if (!activeLead) return osStore.crewRuns[0] ?? null;
    return osStore.crewRuns.find((r) => r.leadId === activeLead.id) ?? osStore.crewRuns[0] ?? null;
  }, [osStore.crewRuns, activeLead]);

  const totalPipelineInr = useMemo(
    () => leads.reduce((acc, l) => acc + (l.estimatedValueInr && l.estimatedValueInr > 0 ? l.estimatedValueInr : 15000), 0),
    [leads],
  );

  const handleRunFirecrawl = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const target = crawlUrl.trim() || activeLead?.websiteUrl || '';
    if (!target) {
      setCrawlError('Enter a public https:// website URL to crawl into Markdown.');
      return;
    }
    setCrawling(true);
    setCrawlError(null);
    try {
      const res = await fetch('/api/sales/firecrawl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: target, includeSubpages }),
      });
      const data = (await res.json()) as FirecrawlPageResult & { error?: string };
      if (!res.ok || !data.markdown) {
        throw new Error(data.error || 'Firecrawl could not extract this website.');
      }
      onUpdateOsStore((prev) => ({
        ...prev,
        firecrawlCache: {
          ...prev.firecrawlCache,
          [target.toLowerCase()]: data,
          [data.url.toLowerCase()]: data,
        },
      }));
      onRecordMeterEvent('pages_crawled', `Firecrawl: ${data.url} (${data.pagesCrawled.length} pages)`);
    } catch (err) {
      setCrawlError(err instanceof Error ? err.message : 'Crawl failed.');
    } finally {
      setCrawling(false);
    }
  };

  const handleSaveCrawlInsightToMem0 = (crawl: FirecrawlPageResult) => {
    const factParts = [
      `Site "${crawl.title}" (${crawl.wordCount} words across ${crawl.pagesCrawled.length} pages).`,
      crawl.pricingSignals.length > 0 ? `Pricing signals: ${crawl.pricingSignals.slice(0, 4).join(', ')}.` : '',
      crawl.headings.length > 0 ? `Key sections: ${crawl.headings.slice(0, 4).join(' | ')}.` : '',
    ].filter(Boolean);
    const entry: SalesProspectMemory = {
      id: `mem_${Date.now().toString(36)}`,
      leadId: activeLead?.id ?? 'global',
      companyName: activeLead?.companyName ?? crawl.title,
      kind: 'budget_signal',
      fact: factParts.join(' '),
      source: 'firecrawl',
      salience: 8,
      createdAt: new Date().toISOString(),
    };
    onUpdateOsStore((prev) => ({ ...prev, memories: [entry, ...prev.memories] }));
    setSubTab('mem0');
  };

  const handleAddMemory = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = memFact.trim();
    if (!cleaned) return;
    const entry: SalesProspectMemory = {
      id: `mem_${Date.now().toString(36)}`,
      leadId: memScope === 'lead' && activeLead ? activeLead.id : 'global',
      companyName: memScope === 'lead' && activeLead ? activeLead.companyName : 'Global Playbook',
      kind: memKind,
      fact: cleaned,
      source: 'manual',
      salience: 8,
      createdAt: new Date().toISOString(),
    };
    onUpdateOsStore((prev) => ({ ...prev, memories: [entry, ...prev.memories] }));
    setMemFact('');
  };

  const handleDeleteMemory = (id: string) => {
    onUpdateOsStore((prev) => ({
      ...prev,
      memories: prev.memories.filter((m) => m.id !== id),
    }));
  };

  const handleRunCrewSquad = async () => {
    if (!activeLead || runningCrew) return;
    setRunningCrew(true);
    setCrewError(null);

    const steps: CrewAgentStepResult[] = [];
    const leadMemories = searchProspectMemories(osStore.memories, activeLead.id, activeLead.companyName, 4);
    const crawlMatch = osStore.firecrawlCache[activeLead.websiteUrl.toLowerCase()];

    // Step 1: ICP Researcher Agent
    const s1Start = Date.now();
    const researchBrief = [
      `Target: ${activeLead.companyName} (${activeLead.websiteUrl}) · Industry: ${activeLead.industry}`,
      `Email: ${activeLead.contactEmail || 'Not found yet'} · Fit Score: ${activeLead.fitScore}%`,
      activeLead.buyingSignalSummary ? `Profile: ${activeLead.buyingSignalSummary}` : '',
      crawlMatch
        ? `Firecrawl Intelligence (${crawlMatch.pagesCrawled.length} pages): Pricing [${crawlMatch.pricingSignals.slice(0, 4).join(', ') || 'None'}], Sections [${crawlMatch.headings.slice(0, 4).join(' · ')}]`
        : 'Firecrawl cache empty — using lead summary.',
      leadMemories.length > 0
        ? `Mem0 Recall (${leadMemories.length} facts): ${leadMemories.map((m) => `[${m.kind}] ${m.fact}`).join(' | ')}`
        : 'No prior Mem0 notes for this account.',
    ]
      .filter(Boolean)
      .join('\n');

    steps.push({
      role: 'researcher',
      agentName: 'ICP Researcher Agent',
      status: 'completed',
      durationMs: Math.max(1, Date.now() - s1Start),
      summary: `Compiled account dossier + ${leadMemories.length} Mem0 facts`,
      output: researchBrief,
      engineUsed: crawlMatch ? 'Firecrawl + Mem0' : 'CRM + Mem0',
    });

    // Step 2: LangGraph Stateful Qualification Router
    const s2Start = Date.now();
    const routing = routeLeadQualificationState({ lead: activeLead, memories: leadMemories });
    steps.push({
      role: 'qualifier',
      agentName: 'LangGraph Qualification Router',
      status: 'completed',
      durationMs: Math.max(1, Date.now() - s2Start),
      summary: `Routed to ${routing.route} (Score ${routing.score}/100)`,
      output: `Route: ${routing.route}\nConfidence Score: ${routing.score}/100\nSignals:\n- ${routing.reasons.join('\n- ')}`,
      engineUsed: 'Deterministic State Graph',
    });

    // Step 3: SDR Copywriter Agent (Uses Local Ollama if active, or Gemini Cloud, or clean deterministic template)
    const s3Start = Date.now();
    const senderName = offer.senderName?.trim() || 'Sales Team';
    const senderRole = offer.senderRole?.trim() || 'Growth & Partnerships';
    const rawProd = offer.productName?.trim() || '';
    const platformName =
      rawProd && !/^your product or service$/i.test(rawProd) ? rawProd : 'Our Team';
    const valueProp =
      offer.valueProposition?.trim() ||
      `We help growing teams in ${activeLead.industry || 'your space'} improve conversion and scale faster.`;
    const bookingLine = offer.bookingLink?.trim()
      ? `Would you be open to a quick 15-min intro? You can pick a slot here: ${offer.bookingLink.trim()} — or just reply directly.`
      : `Would you be open to a quick 10-min intro or seeing a tailored example for ${activeLead.companyName}?`;
    let emailSubject = `Quick idea for ${activeLead.companyName} × ${platformName}`;
    let emailBody = [
      `Hi ${activeLead.contactName || `${activeLead.companyName} Team`},`,
      '',
      `I came across ${activeLead.companyName} while researching leading teams in ${activeLead.industry || 'your market'} and wanted to reach out directly.`,
      '',
      `${valueProp}${offer.productUrl?.trim() ? ` (${offer.productUrl.trim()})` : ''}`,
      '',
      bookingLine,
      '',
      `Best regards,\n${senderName}\n${senderRole}${platformName !== 'Our Team' ? `, ${platformName}` : ''}`,
      `P.S. Reply "no thanks" anytime if this isn't a priority right now.`,
    ].join('\n');
    let copyEngine = 'Deterministic SDR Template';

    try {
      const prompt = [
        `Write a crisp B2B outreach email (90-125 words) from ${senderName} (${senderRole}) at ${platformName} to ${activeLead.companyName}.`,
        `Our product/value proposition: ${valueProp}`,
        `Routing strategy: ${routing.route}.`,
        `Context:\n${researchBrief}`,
        `Format strictly as:\nSUBJECT: <subject line>\n\n<email body>`,
      ].join('\n\n');

      if (llmConfig?.engine === 'local_llm') {
        const localRes = await runLocalWorkflowPrompt({
          config: llmConfig,
          authToken: getLocalAuthToken() || undefined,
          systemPrompt: 'You are an elite B2B SDR copywriter. Keep emails under 130 words, warm, direct, zero buzzwords.',
          userPrompt: prompt,
          temperature: 0.35,
          maxTokens: 420,
          timeoutMs: 25_000,
        });
        const subjMatch = localRes.text.match(/^SUBJECT:\s*(.+)$/im);
        if (subjMatch) {
          emailSubject = subjMatch[1].trim();
          emailBody = localRes.text.replace(/^SUBJECT:\s*.+\r?\n+/im, '').trim();
        } else if (localRes.text.length > 50) {
          emailBody = localRes.text.trim();
        }
        copyEngine = localRes.engineLabel;
      }
    } catch {
      // Keep clean deterministic fallback so Squad ALWAYS succeeds reliably
    }

    steps.push({
      role: 'copywriter',
      agentName: 'SDR Copywriter Agent',
      status: 'completed',
      durationMs: Math.max(1, Date.now() - s3Start),
      summary: `Drafted email + WhatsApp outreach via ${copyEngine}`,
      output: `Subject: ${emailSubject}\n\n${emailBody}`,
      engineUsed: copyEngine,
    });

    // Step 4: QA & Deliverability Critic Agent
    const s4Start = Date.now();
    const qa = auditSalesDraftQuality(emailSubject, emailBody);
    steps.push({
      role: 'qa_critic',
      agentName: 'QA & Deliverability Critic',
      status: 'completed',
      durationMs: Math.max(1, Date.now() - s4Start),
      summary: `Quality Score ${qa.score}/100 · ${qa.wordCount} words`,
      output: [
        `Deliverability & Conversion Score: ${qa.score}/100 (${qa.wordCount} words)`,
        qa.strengths.length ? `Strengths:\n- ${qa.strengths.join('\n- ')}` : '',
        qa.warnings.length ? `Improvements:\n- ${qa.warnings.join('\n- ')}` : 'No spam triggers or length issues detected.',
      ]
        .filter(Boolean)
        .join('\n'),
      engineUsed: 'Deterministic QA Critic',
    });

    const whatsappDraft = buildOmnichannelMessage({
      channel: 'whatsapp',
      lead: activeLead,
      offer,
      bookingLink: osStore.calConfig.baseBookingUrl,
      memoryHint: leadMemories[0]?.fact.slice(0, 70),
    });

    const runResult: CrewSquadRunResult = {
      runId: `crew_${Date.now().toString(36)}`,
      leadId: activeLead.id,
      companyName: activeLead.companyName,
      route: routing.route,
      qaScore: qa.score,
      emailSubject,
      emailBody,
      whatsappDraft,
      steps,
      createdAt: new Date().toISOString(),
    };

    onUpdateOsStore((prev) => ({
      ...prev,
      crewRuns: [runResult, ...prev.crewRuns].slice(0, 30),
    }));
    onRecordMeterEvent('crew_runs', `CrewAI Squad: ${activeLead.companyName}`);
    setRunningCrew(false);
  };

  const subTabs: Array<{ id: CrmSubTab; label: string; icon: React.ReactNode }> = [
    { id: 'kanban', label: 'Twenty CRM Kanban', icon: <Kanban className="w-3.5 h-3.5" /> },
    { id: 'crew', label: 'CrewAI + LangGraph Squad', icon: <Users className="w-3.5 h-3.5" /> },
    { id: 'firecrawl', label: 'Firecrawl Markdown', icon: <Flame className="w-3.5 h-3.5" /> },
    { id: 'mem0', label: `Mem0 Memory (${osStore.memories.length})`, icon: <Brain className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="p-4 sm:p-5 space-y-4">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div role="tablist" aria-label="CRM and Crew modules" className="flex flex-wrap items-center gap-1">
          {subTabs.map((t) => {
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 dark:bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {t.icon}
                {t.label}
              </button>
            );
          })}
        </div>
        <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
          {leads.length} accounts · ₹{totalPipelineInr.toLocaleString('en-IN')} pipeline
        </div>
      </div>

      {/* 1. Twenty-Style Visual Kanban CRM */}
      {subTab === 'kanban' && (
        <div className="space-y-3">
          {leads.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No accounts in your CRM pipeline yet. Scan a company website or run Daily Autopilot to populate your Twenty Kanban board.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6 gap-3">
              {KANBAN_STAGES.map((stageId) => {
                const stageMeta = SALES_STAGES.find((s) => s.id === stageId);
                const stageLeads = leads.filter((l) => l.stage === stageId);
                const stageSum = stageLeads.reduce(
                  (acc, l) => acc + (l.estimatedValueInr && l.estimatedValueInr > 0 ? l.estimatedValueInr : 15000),
                  0,
                );
                const nextStage = KANBAN_STAGES[KANBAN_STAGES.indexOf(stageId) + 1];

                return (
                  <div
                    key={stageId}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2.5 flex flex-col gap-2 min-h-[260px]"
                  >
                    <div className="flex items-center justify-between gap-1 px-1 pb-1.5 border-b border-slate-200 dark:border-slate-800">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {stageMeta?.label ?? stageId}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {stageLeads.length} · ₹{Math.round(stageSum / 1000)}k
                      </span>
                    </div>

                    {stageLeads.length === 0 ? (
                      <p className="text-[11px] text-slate-400 dark:text-slate-500 px-1 py-4 text-center">
                        Empty
                      </p>
                    ) : (
                      stageLeads.map((lead) => (
                        <div
                          key={lead.id}
                          className={`rounded-lg border p-2.5 bg-white dark:bg-[#111827] space-y-1.5 ${
                            lead.id === activeLead?.id
                              ? 'border-blue-500 dark:border-blue-500'
                              : 'border-slate-200 dark:border-slate-700/80'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onSelectLead(lead.id)}
                            className="block w-full text-left text-xs font-semibold text-slate-900 dark:text-slate-100 truncate hover:text-blue-600 dark:hover:text-blue-400"
                          >
                            {lead.companyName}
                          </button>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            {lead.contactEmail || 'No email'}
                          </div>
                          <div className="flex items-center justify-between gap-1 pt-1">
                            <input
                              type="number"
                              aria-label={`Deal value INR for ${lead.companyName}`}
                              value={lead.estimatedValueInr ?? 15000}
                              step={1000}
                              min={0}
                              onChange={(e) => onUpdateLeadDealValue(lead.id, Number(e.target.value) || 0)}
                              className="w-20 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-200"
                            />
                            {nextStage && (
                              <button
                                type="button"
                                onClick={() => onUpdateLeadStage(lead.id, nextStage)}
                                title={`Advance ${lead.companyName} to ${nextStage}`}
                                className="inline-flex items-center gap-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                              >
                                Move <ArrowRight className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 2. CrewAI + LangGraph Stateful 4-Agent SDR Squad */}
      {subTab === 'crew' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#16161B] p-4 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 inline-flex items-center gap-1">
              <span>4-Agent Stateful SDR Squad {activeLead ? `· ${activeLead.companyName}` : ''}</span>
              <DetailHint
                title="4-Agent SDR Workflow"
                detail="Runs ICP Researcher → LangGraph Qualifier → SDR Copywriter → QA Deliverability Critic using persisted prospect memory and web crawl intelligence."
              />
            </h3>
            <button
              type="button"
              disabled={!activeLead || runningCrew}
              onClick={() => void handleRunCrewSquad()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
            >
              {runningCrew ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              {runningCrew ? 'Running 4-Agent Squad…' : 'Launch SDR Squad'}
            </button>
          </div>

          {crewError && <p className="text-xs text-red-600 dark:text-red-400">{crewError}</p>}

          {!activeLead && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Select or add a company lead on the left sidebar to launch the 4-agent SDR Squad.
            </p>
          )}

          {latestCrewRun && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {latestCrewRun.steps.map((step) => (
                  <div
                    key={step.role}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {step.agentName}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {step.engineUsed} · {step.durationMs}ms
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 font-medium">
                      {step.summary}
                    </p>
                    <pre className="text-[11px] whitespace-pre-wrap font-mono bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5 text-slate-700 dark:text-slate-300 max-h-40 overflow-y-auto">
                      {step.output}
                    </pre>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  Route: <strong className="font-mono text-slate-900 dark:text-slate-100">{latestCrewRun.route}</strong> · QA Score:{' '}
                  <strong className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">{latestCrewRun.qaScore}/100</strong>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onLoadDraftInComposer(
                      latestCrewRun.leadId,
                      latestCrewRun.emailSubject,
                      latestCrewRun.emailBody,
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  Load into Email Outreach Composer
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. Firecrawl-Style Deep Website-to-Markdown Crawler */}
      {subTab === 'firecrawl' && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => void handleRunFirecrawl(e)}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 inline-flex items-center gap-1">
                <span>Site-to-Markdown Crawler</span>
                <DetailHint
                  title="Deep Website-to-Markdown Engine"
                  detail="Converts any public prospect site (including /about, /pricing, and /contact) into clean LLM-ready Markdown, pricing signals, and contact links."
                />
              </h3>
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={includeSubpages}
                  onChange={(e) => setIncludeSubpages(e.target.checked)}
                  className="rounded accent-blue-600"
                />
                Crawl key subpages
              </label>
            </div>
            <div className="flex flex-wrap sm:flex-nowrap gap-2">
              <input
                type="url"
                aria-label="Target website URL for Firecrawl"
                value={crawlUrl}
                onChange={(e) => setCrawlUrl(e.target.value)}
                placeholder="https://portronics.com"
                className="flex-1 min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={crawling}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
              >
                {crawling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Flame className="w-3.5 h-3.5" />}
                {crawling ? 'Crawling Pages…' : 'Crawl to Markdown'}
              </button>
            </div>
            {crawlError && <p className="text-xs text-red-600 dark:text-red-400">{crawlError}</p>}
          </form>

          {latestCrawl && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {latestCrawl.title}
                  </h4>
                  <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {latestCrawl.pagesCrawled.length} pages · {latestCrawl.wordCount} words · {latestCrawl.pricingSignals.length} price signals · {latestCrawl.contactLinks.length} contact links
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleSaveCrawlInsightToMem0(latestCrawl)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Brain className="w-3.5 h-3.5" />
                    Save to Mem0
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard?.writeText(latestCrawl.markdown);
                      setCopiedMd(true);
                      setTimeout(() => setCopiedMd(false), 1600);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    {copiedMd ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedMd ? 'Copied' : 'Copy Markdown'}
                  </button>
                </div>
              </div>

              {latestCrawl.pricingSignals.length > 0 && (
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-semibold">Pricing / Offer Signals:</span>{' '}
                  <span className="font-mono">{latestCrawl.pricingSignals.join(' · ')}</span>
                </div>
              )}

              <pre className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-[11px] font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap max-h-72 overflow-y-auto">
                {latestCrawl.markdown}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* 4. Mem0 Per-Prospect Sales Memory Layer */}
      {subTab === 'mem0' && (
        <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] gap-4">
          <form
            onSubmit={handleAddMemory}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3 h-fit"
          >
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Store Prospect Memory (Mem0)
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="Memory scope"
                value={memScope}
                onChange={(e) => setMemScope(e.target.value as 'lead' | 'global')}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="lead" disabled={!activeLead}>
                  {activeLead ? activeLead.companyName : 'Select Lead'}
                </option>
                <option value="global">Global Playbook</option>
              </select>
              <select
                aria-label="Memory category"
                value={memKind}
                onChange={(e) => setMemKind(e.target.value as SalesMemoryKind)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="preference">Preference</option>
                <option value="objection">Objection</option>
                <option value="past_pitch">Past Pitch</option>
                <option value="decision_maker">Decision Maker</option>
                <option value="budget_signal">Budget / Commission</option>
              </select>
            </div>
            <textarea
              rows={3}
              aria-label="Prospect memory fact"
              value={memFact}
              onChange={(e) => setMemFact(e.target.value)}
              placeholder="e.g. Anker requires Rakuten approval + higher organic traffic; Portronics prefers direct Amazon.in featured deals…"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              Save to Sales Memory
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Recalled Context ({recalledMemories.length})
              </h3>
              <input
                type="text"
                aria-label="Search prospect memories"
                value={memQuery}
                onChange={(e) => setMemQuery(e.target.value)}
                placeholder="Recall by keyword (e.g. commission, traffic)…"
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1 text-xs text-slate-900 dark:text-slate-100 w-64"
              />
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {recalledMemories.map((m) => (
                <div key={m.id} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {m.companyName} · {m.kind.replace('_', ' ')} · salience {m.salience}/10
                    </div>
                    <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                      {m.fact}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteMemory(m.id)}
                    aria-label="Delete memory fact"
                    className="p-1 text-slate-400 hover:text-red-500 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
