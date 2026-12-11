import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  Mail,
  MessageSquare,
  Phone,
  Plus,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  ThumbsUp,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  buildGmailComposeUrl,
  buildMailtoUrl,
  computePipelineMetrics,
  exportSalesLeadsToCsv,
  mergeDiscoveredLeads,
  SALES_STAGES,
  validatePublicWebsiteUrl,
} from '../lib/salesEngine';
import { loadSalesWorkspace, saveSalesWorkspace } from '../lib/salesStore';
import type {
  AutomationCadence,
  SalesLead,
  SalesOfferProfile,
  SalesOutreachTouch,
  SalesRunResponse,
  SalesStage,
} from '../lib/types';

interface SalesAgentViewProps {
  externalNewLeadTrigger?: number;
  onAddFollowUpAutomation?: (input: {
    name: string;
    prompt: string;
    cadence: AutomationCadence;
    scheduleLabel: string;
    autoRun?: boolean;
  }) => void;
  onSendToWorkspace?: (prompt: string, contextBrief: string) => void;
}

type DetailTab = 'research' | 'outreach' | 'objections' | 'playbook';
type OutreachTone = 'consultative' | 'direct' | 'executive' | 'friendly';

const STAGE_BADGE_STYLE: Record<SalesStage, string> = {
  new: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  researched: 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300',
  contacted: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300',
  followup: 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300',
  meeting: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300',
  won: 'bg-emerald-600 text-white',
  lost: 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300',
};

const QUICK_PROSPECT_SEARCHES = [
  'B2B SaaS startups in India hiring software & QA engineers',
  'Fast-growing fintech payment platforms in US and Europe',
  'Mid-market e-commerce brands scaling customer automation',
];

export function SalesAgentView({
  externalNewLeadTrigger = 0,
  onAddFollowUpAutomation,
  onSendToWorkspace,
}: SalesAgentViewProps) {
  const initialData = useMemo(() => loadSalesWorkspace(), []);
  const [offer, setOffer] = useState<SalesOfferProfile>(initialData.offer);
  const [leads, setLeads] = useState<SalesLead[]>(initialData.leads);
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(
    initialData.leads[0]?.id ?? null,
  );
  const [activeTab, setActiveTab] = useState<DetailTab>('research');
  const [showOfferEditor, setShowOfferEditor] = useState<boolean>(initialData.leads.length === 0);

  // Left-pane prospecting & URL audit inputs
  const [prospectQuery, setProspectQuery] = useState('');
  const [prospectCount, setProspectCount] = useState<number>(5);
  const [directUrlInput, setDirectUrlInput] = useState('');
  const [directCompanyInput, setDirectCompanyInput] = useState('');
  const [stageFilter, setStageFilter] = useState<'all' | SalesStage>('all');
  const [searchFilter, setSearchFilter] = useState('');

  // Right-pane outreach & objection controls
  const [tone, setTone] = useState<OutreachTone>('consultative');
  const [customObjectionQuery, setCustomObjectionQuery] = useState('');

  // Async action states
  const [runningAction, setRunningAction] = useState<
    null | 'prospect' | 'research' | 'outreach' | 'objections'
  >(null);
  const [statusNotice, setStatusNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    saveSalesWorkspace({ offer, leads });
  }, [offer, leads]);

  useEffect(() => {
    if (externalNewLeadTrigger > 0) {
      setShowOfferEditor(true);
      const urlEl = document.getElementById('sales-direct-url-input');
      urlEl?.focus();
    }
  }, [externalNewLeadTrigger]);

  const selectedLead = useMemo(
    () => leads.find((l) => l.id === selectedLeadId) ?? null,
    [leads, selectedLeadId],
  );

  const metrics = useMemo(() => computePipelineMetrics(leads), [leads]);

  const filteredLeads = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    return leads.filter((l) => {
      if (stageFilter !== 'all' && l.stage !== stageFilter) return false;
      if (!q) return true;
      return (
        l.companyName.toLowerCase().includes(q) ||
        l.websiteUrl.toLowerCase().includes(q) ||
        l.industry.toLowerCase().includes(q) ||
        l.location.toLowerCase().includes(q)
      );
    });
  }, [leads, stageFilter, searchFilter]);

  const updateLead = (leadId: string, updater: (prev: SalesLead) => SalesLead) => {
    setLeads((prev) =>
      prev.map((item) =>
        item.id === leadId ? { ...updater(item), updatedAt: new Date().toISOString() } : item,
      ),
    );
  };

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const callSalesApi = async (payload: Record<string, unknown>): Promise<SalesRunResponse> => {
    const res = await fetch('/api/sales/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as SalesRunResponse & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || `Sales agent request failed (${res.status}).`);
    }
    return data;
  };

  const handleFindRealLeads = async (overrideQuery?: string) => {
    const query = (overrideQuery ?? prospectQuery).trim() || offer.targetIcp.trim();
    if (!query) {
      setStatusNotice({ ok: false, text: 'Enter a target market or ICP search query first.' });
      return;
    }
    setRunningAction('prospect');
    setStatusNotice(null);
    try {
      const result = await callSalesApi({
        action: 'prospect',
        offer,
        query,
        maxLeads: prospectCount,
      });
      const discovered = result.leads ?? [];
      if (discovered.length === 0) {
        setStatusNotice({
          ok: false,
          text: 'No verifiable public companies matched that query. Try broadening the industry or region.',
        });
        return;
      }
      const { nextLeads, addedCount } = mergeDiscoveredLeads(leads, discovered);
      setLeads(nextLeads);
      if (nextLeads.length > 0) {
        setSelectedLeadId(nextLeads[0].id);
        setShowOfferEditor(false);
      }
      setStatusNotice({
        ok: true,
        text: `Found ${discovered.length} real companies via live web search (${addedCount} newly added to CRM).`,
      });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Live prospecting failed.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleResearchLead = async (targetLead: SalesLead) => {
    setRunningAction('research');
    setStatusNotice(null);
    try {
      const result = await callSalesApi({
        action: 'research',
        offer,
        websiteUrl: targetLead.websiteUrl,
        lead: targetLead,
      });
      if (!result.dossier) {
        throw new Error('Website research did not return a structured dossier.');
      }
      updateLead(targetLead.id, (prev) => ({
        ...prev,
        industry: prev.industry === 'Pending Research' ? 'Researched Account' : prev.industry,
        dossier: result.dossier,
        stage: prev.stage === 'new' ? 'researched' : prev.stage,
        sources: result.sources.length > 0 ? result.sources : prev.sources,
      }));
      setActiveTab('research');
      setStatusNotice({
        ok: true,
        text: `Completed Pros vs Cons website research for ${targetLead.companyName} (${(result.durationMs / 1000).toFixed(1)}s).`,
      });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Website research failed.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleAddAndResearchUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validatePublicWebsiteUrl(directUrlInput);
    if (!check.ok) {
      setStatusNotice({ ok: false, text: check.error });
      return;
    }
    const label =
      directCompanyInput.trim() ||
      check.domain
        .split('.')[0]
        .replace(/[-_]/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());

    const existing = leads.find((l) => {
      const existingCheck = validatePublicWebsiteUrl(l.websiteUrl);
      return existingCheck.ok && existingCheck.domain === check.domain;
    });

    let target: SalesLead;
    if (existing) {
      target = existing;
      setSelectedLeadId(existing.id);
    } else {
      const now = new Date().toISOString();
      target = {
        id: `lead_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        companyName: label,
        websiteUrl: check.url,
        industry: 'Pending Research',
        location: offer.geography || 'Global',
        stage: 'new',
        fitScore: 80,
        buyingSignalSummary: 'Added manually for website Pros vs Cons analysis.',
        notes: '',
        outreachSequence: [],
        sources: [],
        createdAt: now,
        updatedAt: now,
      };
      setLeads((prev) => [target, ...prev]);
      setSelectedLeadId(target.id);
    }

    setDirectUrlInput('');
    setDirectCompanyInput('');
    setShowOfferEditor(false);
    await handleResearchLead(target);
  };

  const handleGenerateOutreach = async (targetLead: SalesLead) => {
    setRunningAction('outreach');
    setStatusNotice(null);
    try {
      const result = await callSalesApi({
        action: 'outreach',
        offer,
        lead: targetLead,
        tone,
      });
      const seq = result.outreachSequence ?? [];
      if (seq.length === 0) {
        throw new Error('Could not generate outreach sequence.');
      }
      updateLead(targetLead.id, (prev) => ({
        ...prev,
        outreachSequence: seq,
      }));
      setActiveTab('outreach');
      setStatusNotice({
        ok: true,
        text: `Generated ${seq.length}-touch email, follow-up, LinkedIn & call sequence for ${targetLead.companyName}.`,
      });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Outreach generation failed.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleGenerateObjections = async (targetLead: SalesLead) => {
    setRunningAction('objections');
    setStatusNotice(null);
    try {
      const result = await callSalesApi({
        action: 'objections',
        offer,
        lead: targetLead,
        query: customObjectionQuery,
      });
      const nextCounters = result.objections ?? [];
      if (nextCounters.length === 0) {
        throw new Error('No objection rebuttals returned.');
      }
      updateLead(targetLead.id, (prev) => ({
        ...prev,
        dossier: prev.dossier
          ? {
              ...prev.dossier,
              objections: [...nextCounters, ...prev.dossier.objections].slice(0, 10),
            }
          : {
              summary: prev.buyingSignalSummary,
              goodPoints: [],
              gapsAndCons: [],
              buyingSignals: [],
              techAndPricingNotes: [],
              recommendedHook: '',
              objections: nextCounters,
              sources: prev.sources,
              researchedAt: new Date().toISOString(),
            },
      }));
      setCustomObjectionQuery('');
      setActiveTab('objections');
      setStatusNotice({
        ok: true,
        text: `Added ${nextCounters.length} battlecard rebuttals for ${targetLead.companyName}.`,
      });
    } catch (err) {
      setStatusNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Objection generation failed.',
      });
    } finally {
      setRunningAction(null);
    }
  };

  const handleUpdateTouch = (
    leadId: string,
    touchId: string,
    patch: Partial<SalesOutreachTouch>,
  ) => {
    updateLead(leadId, (prev) => ({
      ...prev,
      outreachSequence: prev.outreachSequence.map((t) =>
        t.id === touchId ? { ...t, ...patch } : t,
      ),
    }));
  };

  const handleMarkTouchSent = (lead: SalesLead, touch: SalesOutreachTouch) => {
    const now = new Date().toISOString();
    const followUpDate = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    updateLead(lead.id, (prev) => ({
      ...prev,
      stage:
        prev.stage === 'new' || prev.stage === 'researched'
          ? 'contacted'
          : prev.stage === 'contacted'
            ? 'followup'
            : prev.stage,
      nextFollowUpDate: prev.nextFollowUpDate || followUpDate,
      outreachSequence: prev.outreachSequence.map((t) =>
        t.id === touch.id ? { ...t, sentAt: now } : t,
      ),
    }));
    setStatusNotice({
      ok: true,
      text: `Marked "${touch.label}" as sent and updated ${lead.companyName} pipeline stage.`,
    });
  };

  const handleScheduleFollowUp = (lead: SalesLead) => {
    const nextDate =
      lead.nextFollowUpDate || new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    updateLead(lead.id, (prev) => ({
      ...prev,
      nextFollowUpDate: nextDate,
      stage: prev.stage === 'contacted' ? 'followup' : prev.stage,
    }));
    if (onAddFollowUpAutomation) {
      onAddFollowUpAutomation({
        name: `Sales Follow-Up: ${lead.companyName}`,
        prompt: `Check recent public news for ${lead.companyName} (${lead.websiteUrl}) and draft a crisp follow-up note for ${offer.productName} referencing their key gaps: ${lead.dossier?.gapsAndCons.slice(0, 2).join('; ') || lead.buyingSignalSummary}`,
        cadence: 'weekly',
        scheduleLabel: `Follow-up check (${nextDate})`,
        autoRun: false,
      });
    }
    setStatusNotice({
      ok: true,
      text: `Scheduled follow-up reminder for ${lead.companyName} (${nextDate}) in Scheduled Tasks.`,
    });
  };

  const handleExportCsv = () => {
    if (leads.length === 0) return;
    const csv = exportSalesLeadsToCsv(leads);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kova-sales-pipeline-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteLead = (leadId: string) => {
    const remaining = leads.filter((l) => l.id !== leadId);
    setLeads(remaining);
    if (selectedLeadId === leadId) {
      setSelectedLeadId(remaining[0]?.id ?? null);
    }
  };

  return (
    <div className="h-full flex flex-col lg:flex-row min-h-0 bg-[#F8F9FA] dark:bg-[#0B0F19]">
      {/* Left Rail: Live Prospecting, Direct URL Audit & CRM Pipeline */}
      <aside className="w-full lg:w-[355px] shrink-0 flex flex-col min-h-0 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
        {/* Pipeline KPI Strip */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 grid grid-cols-4 gap-2 text-center">
          <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F19] py-1.5 px-1 border border-slate-200/80 dark:border-slate-800">
            <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {metrics.total}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Leads</div>
          </div>
          <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F19] py-1.5 px-1 border border-slate-200/80 dark:border-slate-800">
            <div className="text-sm font-bold font-mono tabular-nums text-[#1D4ED8] dark:text-[#60A5FA]">
              {metrics.researched}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Researched</div>
          </div>
          <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F19] py-1.5 px-1 border border-slate-200/80 dark:border-slate-800">
            <div className="text-sm font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
              {metrics.activeOutreach}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Outreach</div>
          </div>
          <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F19] py-1.5 px-1 border border-slate-200/80 dark:border-slate-800">
            <div className="text-sm font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              {metrics.meetings + metrics.won}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Booked/Won</div>
          </div>
        </div>

        {/* Live Prospect Finder & Direct Website Audit */}
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="space-y-1.5">
            <label
              htmlFor="sales-prospect-query"
              className="flex items-center justify-between text-[11px] font-semibold text-slate-700 dark:text-slate-300"
            >
              <span className="inline-flex items-center gap-1.5">
                <Search className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                Find Real Leads (Live Web Search)
              </span>
              <select
                aria-label="Number of leads to find"
                value={prospectCount}
                onChange={(e) => setProspectCount(Number(e.target.value))}
                className="text-[11px] font-mono bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded px-1.5 py-0.5 text-slate-700 dark:text-slate-200"
              >
                <option value={3}>3 leads</option>
                <option value={5}>5 leads</option>
                <option value={8}>8 leads</option>
              </select>
            </label>
            <div className="flex gap-1.5">
              <input
                id="sales-prospect-query"
                type="text"
                value={prospectQuery}
                onChange={(e) => setProspectQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleFindRealLeads();
                  }
                }}
                placeholder="e.g. Fintech startups in India hiring QA…"
                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
              />
              <button
                type="button"
                disabled={runningAction !== null}
                onClick={() => void handleFindRealLeads()}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
              >
                {runningAction === 'prospect' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                Find
              </button>
            </div>
          </div>

          <form onSubmit={(e) => void handleAddAndResearchUrl(e)} className="space-y-1.5">
            <label
              htmlFor="sales-direct-url-input"
              className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300"
            >
              <Globe className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              Research Any Company Website (Pros vs Cons)
            </label>
            <div className="flex gap-1.5">
              <input
                id="sales-direct-url-input"
                type="text"
                value={directUrlInput}
                onChange={(e) => setDirectUrlInput(e.target.value)}
                placeholder="https://company.com"
                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-600"
              />
              <button
                type="submit"
                disabled={runningAction !== null || !directUrlInput.trim()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
              >
                {runningAction === 'research' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                Research
              </button>
            </div>
          </form>
        </div>

        {/* CRM Filter & Export Toolbar */}
        <div className="px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5">
          <input
            type="text"
            aria-label="Filter pipeline leads"
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            placeholder="Filter leads…"
            className="flex-1 min-w-0 px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#1D4ED8]"
          />
          <select
            aria-label="Filter by CRM stage"
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value as 'all' | SalesStage)}
            className="px-1.5 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-700 dark:text-slate-200"
          >
            <option value="all">All Stages</option>
            {SALES_STAGES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={leads.length === 0}
            onClick={handleExportCsv}
            title="Export CRM pipeline & Pros/Cons notes to CSV"
            aria-label="Export pipeline CSV"
            className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white disabled:opacity-40 rounded border border-slate-200 dark:border-slate-700 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Lead List */}
        <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
          {filteredLeads.length === 0 ? (
            <div className="text-center py-10 px-4 space-y-2">
              <Briefcase className="w-7 h-7 mx-auto text-slate-300 dark:text-slate-700" aria-hidden="true" />
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                No leads in pipeline yet
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Search live real companies above or paste any website URL to inspect its Pros vs Cons and draft personalized emails.
              </p>
            </div>
          ) : (
            filteredLeads.map((lead) => {
              const isSelected = lead.id === selectedLeadId;
              const stageLabel =
                SALES_STAGES.find((s) => s.id === lead.stage)?.label ?? lead.stage;
              return (
                <div
                  key={lead.id}
                  className={`group rounded-xl border p-2.5 transition-colors ${
                    isSelected
                      ? 'border-[#1D4ED8] bg-[#1D4ED8]/5 dark:border-[#3B82F6] dark:bg-[#3B82F6]/10'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-[#0D1321]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedLeadId(lead.id);
                        setShowOfferEditor(false);
                      }}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {lead.companyName}
                        </span>
                        <span className="text-[10px] font-mono font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                          {lead.fitScore}% fit
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {lead.websiteUrl.replace(/^https?:\/\//, '')}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-medium rounded ${STAGE_BADGE_STYLE[lead.stage]}`}
                        >
                          {stageLabel}
                        </span>
                        {lead.dossier && (
                          <span className="text-[10px] text-[#1D4ED8] dark:text-[#60A5FA] font-medium">
                            Pros/Cons
                          </span>
                        )}
                        {lead.outreachSequence.length > 0 && (
                          <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">
                            {lead.outreachSequence.length} touches
                          </span>
                        )}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteLead(lead.id)}
                      aria-label={`Remove ${lead.companyName}`}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 text-slate-400 hover:text-red-500 rounded cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Main Pane: Offer Config + Selected Lead Dossier, Pros/Cons, Emails & Playbook */}
      <section className="flex-1 min-w-0 flex flex-col min-h-0 overflow-hidden">
        {/* Compact Product & Offer Profile Bar */}
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                Selling: <span className="text-[#1D4ED8] dark:text-[#60A5FA]">{offer.productName}</span>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                ICP: {offer.targetIcp} · {offer.geography}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowOfferEditor((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-[#1D4ED8]/50 hover:text-[#1D4ED8] dark:hover:text-[#93C5FD] cursor-pointer shrink-0"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              {showOfferEditor ? 'Hide Offer Setup' : 'Edit Product & ICP'}
            </button>
          </div>

          {showOfferEditor && (
            <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="offer-product-name"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Your Product / Service Name
                </label>
                <input
                  id="offer-product-name"
                  type="text"
                  value={offer.productName}
                  onChange={(e) => setOffer((prev) => ({ ...prev, productName: e.target.value }))}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label
                  htmlFor="offer-target-icp"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Target Customers (ICP)
                </label>
                <input
                  id="offer-target-icp"
                  type="text"
                  value={offer.targetIcp}
                  onChange={(e) => setOffer((prev) => ({ ...prev, targetIcp: e.target.value }))}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="md:col-span-2">
                <label
                  htmlFor="offer-value-prop"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Core Value Proposition (What problem you solve & ROI)
                </label>
                <textarea
                  id="offer-value-prop"
                  rows={2}
                  value={offer.valueProposition}
                  onChange={(e) =>
                    setOffer((prev) => ({ ...prev, valueProposition: e.target.value }))
                  }
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 resize-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="offer-geo"
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Target Region
                  </label>
                  <input
                    id="offer-geo"
                    type="text"
                    value={offer.geography}
                    onChange={(e) => setOffer((prev) => ({ ...prev, geography: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="offer-price"
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Price Range
                  </label>
                  <input
                    id="offer-price"
                    type="text"
                    value={offer.pricePoint}
                    onChange={(e) => setOffer((prev) => ({ ...prev, pricePoint: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="offer-sender"
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Your Name &amp; Role
                  </label>
                  <input
                    id="offer-sender"
                    type="text"
                    value={offer.senderName}
                    onChange={(e) => setOffer((prev) => ({ ...prev, senderName: e.target.value }))}
                    placeholder="e.g. Alex Rivera, Growth Lead"
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="offer-booking"
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Calendar Booking URL (Optional)
                  </label>
                  <input
                    id="offer-booking"
                    type="text"
                    value={offer.bookingLink}
                    onChange={(e) => setOffer((prev) => ({ ...prev, bookingLink: e.target.value }))}
                    placeholder="https://cal.com/your-link"
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Status Banner */}
        {statusNotice && (
          <div
            role={statusNotice.ok ? 'status' : 'alert'}
            className={`mx-5 mt-3 px-3.5 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 shrink-0 ${
              statusNotice.ok
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
                : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300'
            }`}
          >
            <span>{statusNotice.text}</span>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              className="text-[11px] font-medium underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Main Detail Area */}
        <div className="flex-1 overflow-y-auto p-5">
          {!selectedLead ? (
            <div className="max-w-3xl mx-auto space-y-6 py-4">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#3B82F6]/15 dark:text-[#60A5FA] flex items-center justify-center shrink-0">
                    <TrendingUp className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h1 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      Kova Autonomous Sales Agent
                    </h1>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                      Searches the live web for real companies matching your product, inspects their websites to note down{' '}
                      <strong className="text-slate-900 dark:text-slate-100">Good Points (Pros) vs Gaps &amp; Pain Points (Cons)</strong>,
                      writes personalized cold emails + Day 3 / Day 7 follow-ups + LinkedIn DMs + call scripts, and tracks your CRM pipeline without fabricating fake contacts.
                    </p>
                  </div>
                </div>

                <div>
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                    Launch a Live Prospecting Search (1-Click)
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    {QUICK_PROSPECT_SEARCHES.map((q) => (
                      <button
                        key={q}
                        type="button"
                        disabled={runningAction !== null}
                        onClick={() => {
                          setProspectQuery(q);
                          void handleFindRealLeads(q);
                        }}
                        className="text-left px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#1D4ED8]/50 bg-slate-50/70 dark:bg-[#0B0F19] text-xs text-slate-800 dark:text-slate-200 flex items-center justify-between gap-2 cursor-pointer transition-colors"
                      >
                        <span>{q}</span>
                        <Sparkles className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Real-World Sales Workflow Matrix */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-1.5">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    1. Real Lead Discovery
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Uses live Google Search grounding to find real operating businesses, official domains, buying signals, and public contact pages.
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-1.5">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    2. Website Pros vs Cons
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Reads the target site live to capture Good Points (authentic compliments) vs Gaps/Cons (where your product wins) + objections.
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-1.5">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    3. Email, Follow-Up &amp; CRM
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Generates 5-touch sequences, opens pre-filled in Gmail or Outlook, schedules follow-up reminders, and exports to CSV.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="max-w-4xl mx-auto space-y-4">
              {/* Active Lead Header Card */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                        {selectedLead.companyName}
                      </h2>
                      <span className="px-2 py-0.5 text-[11px] font-mono font-semibold rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900">
                        {selectedLead.fitScore}% ICP Fit
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 mt-1 text-xs text-slate-500 dark:text-slate-400">
                      <a
                        href={selectedLead.websiteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                      >
                        {selectedLead.websiteUrl.replace(/^https?:\/\//, '')}
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                      {selectedLead.contactPageUrl && (
                        <a
                          href={selectedLead.contactPageUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:underline"
                        >
                          Contact Page
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      )}
                      <span>
                        {selectedLead.industry} · {selectedLead.location}
                      </span>
                    </div>
                  </div>

                  {/* Primary Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={runningAction !== null}
                      onClick={() => void handleResearchLead(selectedLead)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg cursor-pointer"
                    >
                      {runningAction === 'research' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {selectedLead.dossier ? 'Re-Research Site' : 'Research Pros vs Cons'}
                    </button>

                    <button
                      type="button"
                      disabled={runningAction !== null}
                      onClick={() => void handleGenerateOutreach(selectedLead)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer"
                    >
                      {runningAction === 'outreach' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      Write Emails &amp; Follow-Ups
                    </button>

                    <button
                      type="button"
                      onClick={() => handleScheduleFollowUp(selectedLead)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-[#1D4ED8]/50 cursor-pointer"
                    >
                      <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
                      Schedule Follow-Up
                    </button>
                  </div>
                </div>

                {/* Editable CRM Fields Row */}
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800">
                  <div>
                    <label
                      htmlFor="lead-stage-select"
                      className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                    >
                      Pipeline Stage
                    </label>
                    <select
                      id="lead-stage-select"
                      value={selectedLead.stage}
                      onChange={(e) =>
                        updateLead(selectedLead.id, (prev) => ({
                          ...prev,
                          stage: e.target.value as SalesStage,
                        }))
                      }
                      className="w-full px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                    >
                      {SALES_STAGES.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="lead-contact-role"
                      className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                    >
                      Target Buyer / Persona
                    </label>
                    <input
                      id="lead-contact-role"
                      type="text"
                      value={selectedLead.contactRole ?? ''}
                      onChange={(e) =>
                        updateLead(selectedLead.id, (prev) => ({
                          ...prev,
                          contactRole: e.target.value,
                        }))
                      }
                      placeholder="e.g. VP Engineering"
                      className="w-full px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="lead-contact-email"
                      className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                    >
                      Verified Contact Email
                    </label>
                    <input
                      id="lead-contact-email"
                      type="email"
                      value={selectedLead.contactEmail ?? ''}
                      onChange={(e) =>
                        updateLead(selectedLead.id, (prev) => ({
                          ...prev,
                          contactEmail: e.target.value,
                        }))
                      }
                      placeholder="Verify on Contact Page"
                      className="w-full px-2 py-1 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="lead-followup-date"
                      className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                    >
                      Next Follow-Up Date
                    </label>
                    <input
                      id="lead-followup-date"
                      type="date"
                      value={selectedLead.nextFollowUpDate ?? ''}
                      onChange={(e) =>
                        updateLead(selectedLead.id, (prev) => ({
                          ...prev,
                          nextFollowUpDate: e.target.value,
                        }))
                      }
                      className="w-full px-2 py-1 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              </div>

              {/* Detail Sub-Tabs */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="tablist"
                  aria-label="Sales lead workspace tabs"
                  className="inline-flex items-center p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80 gap-0.5"
                >
                  {(
                    [
                      { id: 'research', label: 'Pros vs Cons & Notes', icon: FileText },
                      {
                        id: 'outreach',
                        label: `Emails & Follow-Ups (${selectedLead.outreachSequence.length})`,
                        icon: Mail,
                      },
                      {
                        id: 'objections',
                        label: `Objections (${selectedLead.dossier?.objections.length ?? 0})`,
                        icon: ShieldAlert,
                      },
                      { id: 'playbook', label: 'Sales Workflow', icon: CheckCircle2 },
                    ] as const
                  ).map((t) => {
                    const Icon = t.icon;
                    const active = activeTab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setActiveTab(t.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                          active
                            ? 'bg-white dark:bg-[#111827] text-[#1D4ED8] dark:text-[#60A5FA] shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                        {t.label}
                      </button>
                    );
                  })}
                </div>

                {onSendToWorkspace && (
                  <button
                    type="button"
                    onClick={() =>
                      onSendToWorkspace(
                        `Build a deep competitive deal strategy & custom ROI proposal for ${selectedLead.companyName} (${selectedLead.websiteUrl}) selling ${offer.productName}.`,
                        `Pros: ${selectedLead.dossier?.goodPoints.join('; ') || 'N/A'}\nCons/Gaps: ${selectedLead.dossier?.gapsAndCons.join('; ') || selectedLead.buyingSignalSummary}\nNotes: ${selectedLead.notes}`,
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                    Deep Deal Strategy in Workspace
                  </button>
                )}
              </div>

              {/* TAB 1: Pros vs Cons Research Dossier & Notes */}
              {activeTab === 'research' && (
                <div className="space-y-4">
                  {selectedLead.dossier ? (
                    <>
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2.5">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          Account Intelligence Summary
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                          {selectedLead.dossier.summary}
                        </p>
                        {selectedLead.dossier.recommendedHook && (
                          <div className="rounded-lg bg-[#1D4ED8]/5 dark:bg-[#3B82F6]/10 border border-[#1D4ED8]/20 px-3 py-2 text-xs text-slate-800 dark:text-slate-200">
                            <span className="font-semibold text-[#1D4ED8] dark:text-[#93C5FD]">
                              Recommended Opening Hook:{' '}
                            </span>
                            {selectedLead.dossier.recommendedHook}
                          </div>
                        )}
                      </div>

                      {/* Side-by-Side Good Points (Pros) vs Gaps & Pain Points (Cons) */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-white dark:bg-[#111827] p-4 space-y-2.5">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                            <ThumbsUp className="w-3.5 h-3.5" aria-hidden="true" />
                            Good Points / Strengths (Pros)
                          </div>
                          <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
                            {selectedLead.dossier.goodPoints.map((pt, i) => (
                              <li key={i} className="flex items-start gap-2">
                                <CheckCircle2
                                  className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0"
                                  aria-hidden="true"
                                />
                                <span className="leading-relaxed">{pt}</span>
                              </li>
                            ))}
                          </ul>
                        </div>

                        <div className="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-white dark:bg-[#111827] p-4 space-y-2.5">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
                            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                            Gaps &amp; Pain Points (Cons / Where You Win)
                          </div>
                          <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
                            {selectedLead.dossier.gapsAndCons.map((gap, i) => (
                              <li key={i} className="flex items-start gap-2">
                                <AlertTriangle
                                  className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0"
                                  aria-hidden="true"
                                />
                                <span className="leading-relaxed">{gap}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>

                      {/* Signals + Tech/Pricing */}
                      {(selectedLead.dossier.buyingSignals.length > 0 ||
                        selectedLead.dossier.techAndPricingNotes.length > 0) && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2">
                            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              Live Buying Signals
                            </div>
                            <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                              {selectedLead.dossier.buyingSignals.map((sig, i) => (
                                <li key={i}>{sig}</li>
                              ))}
                            </ul>
                          </div>
                          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2">
                            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              Tech Stack &amp; Pricing Clues
                            </div>
                            <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                              {selectedLead.dossier.techAndPricingNotes.map((note, i) => (
                                <li key={i}>{note}</li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      )}

                      {/* Cited Sources */}
                      {selectedLead.dossier.sources.length > 0 && (
                        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3.5 space-y-2">
                          <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                            Verified Live Web Sources ({selectedLead.dossier.sources.length})
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {selectedLead.dossier.sources.map((src) => (
                              <a
                                key={src.uri}
                                href={src.uri}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-700 text-[#1D4ED8] dark:text-[#60A5FA] hover:bg-slate-50 dark:hover:bg-slate-800 max-w-[260px] truncate"
                              >
                                <span className="truncate">{src.title}</span>
                                <ExternalLink className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                              </a>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] p-6 text-center space-y-2.5">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        Buying Signal: {selectedLead.buyingSignalSummary}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Click <strong>Research Pros vs Cons</strong> above to inspect{' '}
                        <span className="font-mono">{selectedLead.websiteUrl}</span> live and generate structured Good Points vs Gaps notes.
                      </p>
                    </div>
                  )}

                  {/* Rep Personal Sales Notes */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2">
                    <label
                      htmlFor="lead-personal-notes"
                      className="block text-xs font-semibold text-slate-900 dark:text-slate-100"
                    >
                      My Sales &amp; Discovery Notes (Auto-Saved)
                    </label>
                    <textarea
                      id="lead-personal-notes"
                      rows={4}
                      value={selectedLead.notes}
                      onChange={(e) =>
                        updateLead(selectedLead.id, (prev) => ({
                          ...prev,
                          notes: e.target.value,
                        }))
                      }
                      placeholder="Jot down call takeaways, decision makers, budget timelines, or pros/cons noticed during your review…"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>
                </div>
              )}

              {/* TAB 2: Multi-Touch Cold Email, Follow-Ups, LinkedIn DM & Call Script */}
              {activeTab === 'outreach' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-4 py-2.5">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300">Tone:</span>
                      {(['consultative', 'direct', 'executive', 'friendly'] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setTone(t)}
                          className={`px-2 py-1 text-[11px] font-medium rounded-md capitalize cursor-pointer ${
                            tone === t
                              ? 'bg-[#1D4ED8] text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={runningAction !== null}
                      onClick={() => void handleGenerateOutreach(selectedLead)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer"
                    >
                      {runningAction === 'outreach' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {selectedLead.outreachSequence.length > 0
                        ? 'Regenerate Sequence'
                        : 'Generate 5-Touch Sequence'}
                    </button>
                  </div>

                  {selectedLead.outreachSequence.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] p-8 text-center space-y-2">
                      <Mail className="w-7 h-7 mx-auto text-slate-300 dark:text-slate-700" aria-hidden="true" />
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        No outreach drafts generated yet
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Generate a personalized Day 0 Cold Email, Day 3 &amp; Day 7 Follow-Ups, LinkedIn DM, and 30s Call Opener grounded in {selectedLead.companyName}&apos;s Pros &amp; Cons.
                      </p>
                    </div>
                  ) : (
                    selectedLead.outreachSequence.map((touch) => {
                      const isEmailChannel =
                        touch.channel === 'email' ||
                        touch.channel === 'followup_1' ||
                        touch.channel === 'followup_2';
                      const gmailUrl = buildGmailComposeUrl({
                        to: selectedLead.contactEmail,
                        subject: touch.subject,
                        body: touch.body,
                      });
                      const mailtoUrl = buildMailtoUrl({
                        to: selectedLead.contactEmail,
                        subject: touch.subject,
                        body: touch.body,
                      });
                      const copyPayload = isEmailChannel
                        ? `Subject: ${touch.subject}\n\n${touch.body}`
                        : touch.body;

                      return (
                        <div
                          key={touch.id}
                          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              {touch.channel === 'call_script' ? (
                                <Phone className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                              ) : (
                                <Mail className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                              )}
                              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                                {touch.label}
                              </span>
                              <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                                Day +{touch.dayOffset}
                              </span>
                              {touch.sentAt && (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
                                  Sent
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleCopy(touch.id, copyPayload)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                {copiedKey === touch.id ? (
                                  <Check className="w-3 h-3 text-emerald-500" aria-hidden="true" />
                                ) : (
                                  <Copy className="w-3 h-3" aria-hidden="true" />
                                )}
                                {copiedKey === touch.id ? 'Copied' : 'Copy'}
                              </button>

                              {isEmailChannel && (
                                <>
                                  <a
                                    href={gmailUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-[#1D4ED8] hover:bg-[#1E40AF] text-white"
                                  >
                                    <Send className="w-3 h-3" aria-hidden="true" />
                                    Open in Gmail
                                    <ExternalLink className="w-2.5 h-2.5 opacity-80" aria-hidden="true" />
                                  </a>
                                  <a
                                    href={mailtoUrl}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                                  >
                                    Mail App
                                  </a>
                                </>
                              )}

                              <button
                                type="button"
                                onClick={() => handleMarkTouchSent(selectedLead, touch)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                Mark Sent
                              </button>
                            </div>
                          </div>

                          {isEmailChannel && (
                            <input
                              type="text"
                              aria-label={`${touch.label} subject`}
                              value={touch.subject}
                              onChange={(e) =>
                                handleUpdateTouch(selectedLead.id, touch.id, {
                                  subject: e.target.value,
                                })
                              }
                              className="w-full px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                            />
                          )}

                          <textarea
                            rows={touch.channel === 'linkedin' ? 3 : 5}
                            aria-label={`${touch.label} body`}
                            value={touch.body}
                            onChange={(e) =>
                              handleUpdateTouch(selectedLead.id, touch.id, { body: e.target.value })
                            }
                            className="w-full px-3 py-2 text-xs leading-relaxed rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-800 dark:text-slate-200"
                          />
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {/* TAB 3: Objection Handling & Battlecard */}
              {activeTab === 'objections' && (
                <div className="space-y-3">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2.5">
                    <label
                      htmlFor="custom-objection-input"
                      className="block text-xs font-semibold text-slate-900 dark:text-slate-100"
                    >
                      Prepare Counter-Arguments for Specific Buyer Objections
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="custom-objection-input"
                        type="text"
                        value={customObjectionQuery}
                        onChange={(e) => setCustomObjectionQuery(e.target.value)}
                        placeholder="e.g. They said they have an in-house team / security compliance concern / no budget this quarter…"
                        className="flex-1 min-w-0 px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        disabled={runningAction !== null}
                        onClick={() => void handleGenerateObjections(selectedLead)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        {runningAction === 'objections' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        Generate Rebuttals
                      </button>
                    </div>
                  </div>

                  {(selectedLead.dossier?.objections ?? []).length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                      Run <strong>Research Pros vs Cons</strong> or click{' '}
                      <strong>Generate Rebuttals</strong> to build an objection battlecard for{' '}
                      {selectedLead.companyName}.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {selectedLead.dossier!.objections.map((obj, idx) => (
                        <div
                          key={idx}
                          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-1.5"
                        >
                          <div className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                            Objection: “{obj.objection}”
                          </div>
                          <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                              Rebuttal:{' '}
                            </span>
                            {obj.rebuttal}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: Complete End-to-End Sales Playbook */}
              {activeTab === 'playbook' && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      End-to-End Autonomous Sales Checklist ({selectedLead.companyName})
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Every stage top global AI sales teams (Clay, Apollo, 11x, Gong) run to turn cold accounts into real revenue.
                    </p>
                  </div>
                  <div className="space-y-2.5">
                    {[
                      {
                        step: '1. ICP & Live Discovery',
                        done: true,
                        detail: `Verified real domain (${selectedLead.websiteUrl}) with ${selectedLead.fitScore}% fit score.`,
                      },
                      {
                        step: '2. Website Pros vs Cons Dossier',
                        done: Boolean(selectedLead.dossier),
                        detail: selectedLead.dossier
                          ? `${selectedLead.dossier.goodPoints.length} Good Points & ${selectedLead.dossier.gapsAndCons.length} Gaps logged.`
                          : 'Click "Research Pros vs Cons" to inspect their live site & competitor angles.',
                      },
                      {
                        step: '3. Multi-Touch Email & Follow-Up Sequence',
                        done: selectedLead.outreachSequence.length > 0,
                        detail:
                          selectedLead.outreachSequence.length > 0
                            ? `${selectedLead.outreachSequence.length} tailored touches ready for Gmail / Outlook / LinkedIn / Phone.`
                            : 'Click "Write Emails & Follow-Ups" to draft personalized outreach.',
                      },
                      {
                        step: '4. Verified Contact & Send Execution',
                        done: selectedLead.outreachSequence.some((t) => Boolean(t.sentAt)),
                        detail:
                          'Verify decision-maker email on their Contact Page or LinkedIn, open in Gmail, and click Mark Sent.',
                      },
                      {
                        step: '5. Follow-Up Cadence & Objection Prep',
                        done: Boolean(selectedLead.nextFollowUpDate),
                        detail: selectedLead.nextFollowUpDate
                          ? `Next follow-up scheduled for ${selectedLead.nextFollowUpDate}.`
                          : 'Click "Schedule Follow-Up" to add a recurring check in Kova Scheduled Tasks.',
                      },
                    ].map((row) => (
                      <div
                        key={row.step}
                        className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F19]"
                      >
                        <CheckCircle2
                          className={`w-4 h-4 mt-0.5 shrink-0 ${
                            row.done
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-300 dark:text-slate-700'
                          }`}
                          aria-hidden="true"
                        />
                        <div>
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {row.step}
                          </div>
                          <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                            {row.detail}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
