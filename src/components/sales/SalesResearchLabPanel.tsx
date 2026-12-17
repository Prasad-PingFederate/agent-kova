import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Compass,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  Mail,
  Plus,
  Search,
  Send,
  Sparkles,
  Target,
  UserCheck,
} from 'lucide-react';
import { getFirebaseIdToken } from '../../lib/firebase';
import {
  runLocalSalesSellerDiscovery,
  runLocalSingleTestPitch,
} from '../../lib/localLlmClient';
import {
  BHARATBAZARO_OFFER_PROFILE,
  BHARATBAZARO_PARTNERSHIP_PRESET,
} from '../../lib/salesAutopilotEngine';
import {
  BHARATBAZARO_RESEARCH_PRESETS,
  UNIVERSAL_RESEARCH_PRESETS,
  buildCompleteResearchCsv,
  type CompleteMarketResearchReport,
  type ResearchedTargetCompany,
} from '../../lib/salesResearchEngine';
import type { LlmRuntimeConfig, SalesLead, SalesOfferProfile } from '../../lib/types';
import { DetailHint } from './DetailHint';

const RESEARCH_REPORT_STORAGE_KEY = 'kova_sales_complete_research_v1';

interface SalesResearchLabPanelProps {
  llmConfig?: LlmRuntimeConfig;
  offer: SalesOfferProfile;
  existingLeads: SalesLead[];
  userEmail?: string;
  gmailConnected?: boolean;
  serverMailConfigured?: boolean;
  serverMailLabel?: string;
  serverMailFromAddress?: string;
  isOwnerAccount?: boolean;
  onSendViaGmail?: (params: {
    to: string;
    subject: string;
    body: string;
  }) => Promise<{ ok: boolean; id?: string; error?: string }>;
  onApplyBharatBazaroOffer: (nextOffer: SalesOfferProfile) => void;
  onImportResearchedCompanies: (
    items: Array<{
      company: ResearchedTargetCompany;
      selectedEmail: string;
      subject: string;
      body: string;
      sent?: boolean;
      messageId?: string;
    }>,
  ) => void;
  onNotify: (notice: { ok: boolean; text: string }) => void;
}

async function parseJsonSafely<T>(res: Response): Promise<{ data: T | null; rawText: string }> {
  const rawText = await res.text().catch(() => '');
  if (!rawText) return { data: null, rawText: '' };
  try {
    return { data: JSON.parse(rawText) as T, rawText };
  } catch {
    return { data: null, rawText };
  }
}

function loadStoredReport(): CompleteMarketResearchReport | null {
  try {
    const raw = window.localStorage.getItem(RESEARCH_REPORT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CompleteMarketResearchReport;
    return parsed && Array.isArray(parsed.companies) ? parsed : null;
  } catch {
    return null;
  }
}

export function SalesResearchLabPanel({
  llmConfig,
  offer,
  existingLeads,
  userEmail,
  gmailConnected,
  serverMailConfigured,
  serverMailLabel,
  serverMailFromAddress,
  isOwnerAccount = false,
  onSendViaGmail,
  onApplyBharatBazaroOffer,
  onImportResearchedCompanies,
  onNotify,
}: SalesResearchLabPanelProps) {
  const isLocalLlmActive = Boolean(
    llmConfig && llmConfig.engine === 'local_llm' && llmConfig.model?.trim(),
  );
  const localEngineDisplay =
    isLocalLlmActive && llmConfig ? `${llmConfig.provider} · ${llmConfig.model}` : '';

  const activePresetList = isOwnerAccount
    ? BHARATBAZARO_RESEARCH_PRESETS
    : UNIVERSAL_RESEARCH_PRESETS;
  const hasRealUserOfferName =
    Boolean(offer.productName?.trim()) && !/^your product/i.test(offer.productName.trim());
  const hasRealUserIcp =
    Boolean(offer.targetIcp?.trim()) && !/^who buys/i.test(offer.targetIcp.trim());

  const [platformName, setPlatformName] = useState(
    hasRealUserOfferName
      ? offer.productName
      : isOwnerAccount
        ? BHARATBAZARO_PARTNERSHIP_PRESET.platformName
        : '',
  );
  const [platformUrl, setPlatformUrl] = useState(
    offer.productUrl || (isOwnerAccount ? BHARATBAZARO_PARTNERSHIP_PRESET.platformUrl : ''),
  );
  const [nicheQuery, setNicheQuery] = useState(
    hasRealUserIcp
      ? offer.targetIcp
      : activePresetList[0].nicheQuery,
  );
  const [geography, setGeography] = useState(
    offer.geography?.trim() || (isOwnerAccount ? 'India' : activePresetList[0].geography),
  );
  const [targetCount, setTargetCount] = useState(8);
  const [activePresetId, setActivePresetId] = useState<string>(
    hasRealUserIcp ? 'custom' : activePresetList[0].id,
  );

  useEffect(() => {
    if (isOwnerAccount && !platformName && !platformUrl) {
      setPlatformName(BHARATBAZARO_PARTNERSHIP_PRESET.platformName);
      setPlatformUrl(BHARATBAZARO_PARTNERSHIP_PRESET.platformUrl);
    }
  }, [isOwnerAccount, platformName, platformUrl]);

  const handleSyncFromMyProduct = () => {
    const cleanName = hasRealUserOfferName ? offer.productName.trim() : '';
    if (cleanName) setPlatformName(cleanName);
    if (offer.productUrl?.trim()) setPlatformUrl(offer.productUrl.trim());
    if (offer.geography?.trim()) setGeography(offer.geography.trim());
    if (hasRealUserIcp) {
      setNicheQuery(offer.targetIcp.trim());
      setActivePresetId('custom');
    } else if (cleanName && offer.valueProposition?.trim()) {
      setNicheQuery(`Target buyers and companies for ${cleanName}: ${offer.valueProposition.trim().slice(0, 160)}`);
      setActivePresetId('custom');
    }
    onNotify({
      ok: true,
      text: `Synced research target from My Product${cleanName ? ` (${cleanName})` : ''}.`,
    });
  };

  const [report, setReport] = useState<CompleteMarketResearchReport | null>(() => loadStoredReport());
  const [runningResearch, setRunningResearch] = useState(false);
  const [researchStageLabel, setResearchStageLabel] = useState('');

  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [chosenEmailByCompany, setChosenEmailByCompany] = useState<Record<string, string>>({});
  const [editedSubjectByCompany, setEditedSubjectByCompany] = useState<Record<string, string>>({});
  const [editedBodyByCompany, setEditedBodyByCompany] = useState<Record<string, string>>({});
  const [expandedCompanyId, setExpandedCompanyId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'with_email' | 'must_target'>('all');

  const [sendingCompanyIds, setSendingCompanyIds] = useState<Record<string, boolean>>({});
  const [rewritingCompanyIds, setRewritingCompanyIds] = useState<Record<string, boolean>>({});
  const [sentStatusByCompany, setSentStatusByCompany] = useState<
    Record<string, { status: 'sent' | 'failed'; detail: string }>
  >({});
  const [sendingBulk, setSendingBulk] = useState(false);

  useEffect(() => {
    if (!report) return;
    try {
      window.localStorage.setItem(RESEARCH_REPORT_STORAGE_KEY, JSON.stringify(report));
    } catch {
      // ignore quota errors
    }
  }, [report]);

  // Initialize default selection and chosen email whenever a fresh report arrives
  useEffect(() => {
    if (!report) return;
    const nextSelected: Record<string, boolean> = {};
    const nextEmails: Record<string, string> = {};
    const nextSubjects: Record<string, string> = {};
    const nextBodies: Record<string, string> = {};
    for (const c of report.companies) {
      if (c.primaryEmail) {
        nextSelected[c.id] = c.fitScore >= 62;
        nextEmails[c.id] = c.primaryEmail;
      }
      nextSubjects[c.id] = c.pitchSubject;
      nextBodies[c.id] = c.pitchBody;
    }
    setSelectedIds(nextSelected);
    setChosenEmailByCompany(nextEmails);
    setEditedSubjectByCompany(nextSubjects);
    setEditedBodyByCompany(nextBodies);
  }, [report]);

  const contactedDomains = useMemo(() => {
    const set = new Set<string>();
    for (const lead of existingLeads) {
      const contacted =
        lead.stage !== 'new' && lead.stage !== 'researched'
          ? true
          : (lead.emailHistory ?? []).some((e) => e.direction === 'outbound');
      if (contacted && lead.websiteUrl) {
        try {
          set.add(new URL(lead.websiteUrl).hostname.toLowerCase().replace(/^www\./, ''));
        } catch {
          // ignore
        }
      }
    }
    return Array.from(set);
  }, [existingLeads]);

  const filteredCompanies = useMemo(() => {
    if (!report) return [];
    return report.companies.filter((c) => {
      if (filterMode === 'with_email') return c.allEmails.length > 0;
      if (filterMode === 'must_target') return c.fitScore >= 80;
      return true;
    });
  }, [report, filterMode]);

  const selectedSendableCompanies = useMemo(() => {
    if (!report) return [];
    return report.companies.filter((c) => {
      const email = chosenEmailByCompany[c.id] || c.primaryEmail;
      return selectedIds[c.id] && Boolean(email) && sentStatusByCompany[c.id]?.status !== 'sent';
    });
  }, [report, selectedIds, chosenEmailByCompany, sentStatusByCompany]);

  const handleRunResearch = async (overrideQuery?: string) => {
    if (runningResearch) return;
    const effectiveQuery = (overrideQuery ?? nicheQuery).trim();
    if (!effectiveQuery) {
      onNotify({ ok: false, text: 'Enter a product niche or choose a preset first.' });
      return;
    }
    if (overrideQuery) {
      setNicheQuery(overrideQuery);
      setActivePresetId('custom');
    }

    setRunningResearch(true);
    setResearchStageLabel('');
    setSentStatusByCompany({});

    const resolvedPlatformName =
      platformName.trim() ||
      (isOwnerAccount ? BHARATBAZARO_PARTNERSHIP_PRESET.platformName : offer.productName || 'Your Brand');
    const resolvedPlatformUrl =
      platformUrl.trim() ||
      (isOwnerAccount ? BHARATBAZARO_PARTNERSHIP_PRESET.platformUrl : offer.productUrl || '');
    const resolvedSenderName =
      offer.senderName ||
      (isOwnerAccount ? BHARATBAZARO_PARTNERSHIP_PRESET.senderName : 'Partnerships Team');
    const resolvedSenderRole =
      offer.senderRole ||
      (isOwnerAccount ? BHARATBAZARO_PARTNERSHIP_PRESET.senderRole : 'Partnerships');
    const resolvedValueProp =
      offer.valueProposition ||
      (isOwnerAccount ? BHARATBAZARO_PARTNERSHIP_PRESET.valueProposition : '');
    const resolvedPartnershipOffer =
      offer.valueProposition?.trim() ||
      (isOwnerAccount ? BHARATBAZARO_PARTNERSHIP_PRESET.partnershipOffer : '');
    const resolvedGeo = geography.trim() || 'Global';

    try {
      const idToken = await getFirebaseIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (idToken) headers.Authorization = `Bearer ${idToken}`;

      let usedLocalModel = false;
      let preDiscoveredCompanies:
        | Array<{
            companyName: string;
            websiteUrl: string;
            category: string;
            heroProducts: string[];
            marketplacePresence: string;
            whyTarget: string;
            idealContactRole: string;
            partnershipAngle: string;
            searchEmails: string[];
            contactPageUrl?: string;
          }>
        | undefined;
      let executiveSummaryOverride: string | undefined;
      let productOpportunitiesOverride: CompleteMarketResearchReport['productOpportunities'] | undefined;

      if (isLocalLlmActive && llmConfig) {
        setResearchStageLabel(`Researching products & brands with Local ${localEngineDisplay}...`);
        const localRes = await runLocalSalesSellerDiscovery({
          config: llmConfig,
          categoryQuery: effectiveQuery,
          geography: resolvedGeo,
          platformName: resolvedPlatformName,
          platformUrl: resolvedPlatformUrl,
          partnershipOffer: resolvedPartnershipOffer,
          targetCount,
          excludeDomains: contactedDomains,
          includeOpportunities: true,
        });
        if (localRes.ok && localRes.sellers.length > 0) {
          usedLocalModel = true;
          executiveSummaryOverride = localRes.executiveSummary;
          productOpportunitiesOverride = localRes.productOpportunities;
          preDiscoveredCompanies = localRes.sellers.map((s) => ({
            companyName: s.companyName,
            websiteUrl: s.websiteUrl,
            category: s.category,
            heroProducts: s.heroProducts,
            marketplacePresence: s.marketplacePresence,
            whyTarget: s.whyTarget,
            idealContactRole: s.idealContactRole,
            partnershipAngle: s.partnershipAngle,
            searchEmails: s.searchEmails,
            contactPageUrl: s.contactPageUrl,
          }));
        }
      }

      setResearchStageLabel(
        usedLocalModel
          ? 'Crawling brand websites for all verified emails...'
          : 'Researching products, crawling sites & ranking all emails...',
      );

      const res = await fetch('/api/sales/research/complete', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          platformName: resolvedPlatformName,
          platformUrl: resolvedPlatformUrl,
          senderName: resolvedSenderName,
          senderRole: resolvedSenderRole,
          valueProposition: resolvedValueProp,
          partnershipOffer: resolvedPartnershipOffer,
          nicheQuery: effectiveQuery,
          geography: resolvedGeo,
          targetCount,
          excludeDomains: contactedDomains,
          preDiscoveredCompanies,
          executiveSummaryOverride,
          productOpportunitiesOverride,
          skipAiDrafts: usedLocalModel,
        }),
      });

      const { data, rawText } = await parseJsonSafely<{
        ok?: boolean;
        report?: CompleteMarketResearchReport;
        error?: string;
      }>(res);

      if (!res.ok || !data?.report) {
        const msg =
          data?.error ||
          (res.status === 504
            ? 'Research timed out on the server (HTTP 504). Try lowering Target Companies to 5 or enable Local Ollama and run again.'
            : `Research failed (HTTP ${res.status}): ${rawText.replace(/<[^>]+>/g, ' ').trim().slice(0, 140) || 'Please try again.'}`);
        onNotify({ ok: false, text: msg });
        return;
      }

      // Show results immediately! Server already returned tailored per-brand partnership pitches in 0ms;
      // users can optionally rewrite any individual email with Local AI via the button inside "Edit Pitch".
      const finalReport = data.report;
      setReport(finalReport);
      const firstWithEmail = finalReport.companies.find((c) => c.allEmails.length > 0);
      setExpandedCompanyId(firstWithEmail?.id ?? finalReport.companies[0]?.id ?? null);
      onNotify({
        ok: true,
        text: `Research complete${usedLocalModel ? ` (Local ${localEngineDisplay} + Live Crawler)` : ''}: identified ${finalReport.productOpportunities.length} winning product categories, ${finalReport.totalCompaniesFound} target brands, and ${finalReport.totalVerifiedEmailsFound} verified business emails.`,
      });
    } catch (err) {
      onNotify({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to reach market research endpoint.',
      });
    } finally {
      setRunningResearch(false);
      setResearchStageLabel('');
    }
  };

  const handleRewriteSinglePitchWithLocalAi = async (company: ResearchedTargetCompany) => {
    if (!isLocalLlmActive || !llmConfig || rewritingCompanyIds[company.id]) return;
    setRewritingCompanyIds((prev) => ({ ...prev, [company.id]: true }));
    try {
      const pitch = await runLocalSingleTestPitch({
        config: llmConfig,
        sellerName: company.companyName,
        productFocus: company.heroProducts.slice(0, 2).join(' & ') || company.category,
        autopilotConfig: {
          platformName:
            platformName.trim() ||
            (isOwnerAccount ? BHARATBAZARO_PARTNERSHIP_PRESET.platformName : offer.productName || 'Your Brand'),
          platformUrl:
            platformUrl.trim() ||
            (isOwnerAccount ? BHARATBAZARO_PARTNERSHIP_PRESET.platformUrl : offer.productUrl || ''),
          senderName:
            offer.senderName ||
            (isOwnerAccount ? BHARATBAZARO_PARTNERSHIP_PRESET.senderName : 'Partnerships Team'),
          senderRole:
            offer.senderRole ||
            (isOwnerAccount ? BHARATBAZARO_PARTNERSHIP_PRESET.senderRole : 'Partnerships'),
          valueProposition:
            offer.valueProposition ||
            (isOwnerAccount ? BHARATBAZARO_PARTNERSHIP_PRESET.valueProposition : ''),
          partnershipOffer: isOwnerAccount
            ? BHARATBAZARO_PARTNERSHIP_PRESET.partnershipOffer
            : offer.valueProposition || '',
        },
      });
      if (pitch) {
        setEditedSubjectByCompany((prev) => ({ ...prev, [company.id]: pitch.subject }));
        setEditedBodyByCompany((prev) => ({ ...prev, [company.id]: pitch.body }));
        onNotify({ ok: true, text: `Rewrote ${company.companyName}'s pitch using Local ${localEngineDisplay}.` });
      } else {
        onNotify({ ok: false, text: `Local ${localEngineDisplay} timed out rewriting that pitch — keeping existing draft.` });
      }
    } finally {
      setRewritingCompanyIds((prev) => ({ ...prev, [company.id]: false }));
    }
  };

  const sendToSingleCompany = async (company: ResearchedTargetCompany): Promise<boolean> => {
    const to = (chosenEmailByCompany[company.id] || company.primaryEmail || '').trim();
    const subject = (editedSubjectByCompany[company.id] ?? company.pitchSubject).trim();
    const body = (editedBodyByCompany[company.id] ?? company.pitchBody).trim();

    if (!to) {
      onNotify({ ok: false, text: `No verified email selected for ${company.companyName}.` });
      return false;
    }

    setSendingCompanyIds((prev) => ({ ...prev, [company.id]: true }));
    try {
      let messageId: string | undefined;
      let providerUsed = '';

      if (serverMailConfigured) {
        const idToken = await getFirebaseIdToken();
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (idToken) headers.Authorization = `Bearer ${idToken}`;
        const res = await fetch('/api/sales/mail/send', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            to,
            subject,
            body,
            senderName:
              offer.senderName ||
              (isOwnerAccount ? BHARATBAZARO_PARTNERSHIP_PRESET.senderName : 'Partnerships Team'),
          }),
        });
        const { data, rawText } = await parseJsonSafely<{
          ok?: boolean;
          id?: string;
          provider?: string;
          error?: string;
        }>(res);
        if (!res.ok || !data?.ok) {
          const errText = data?.error || `Server send failed (HTTP ${res.status}): ${rawText.slice(0, 100)}`;
          setSentStatusByCompany((prev) => ({
            ...prev,
            [company.id]: { status: 'failed', detail: errText },
          }));
          onNotify({ ok: false, text: errText });
          return false;
        }
        messageId = data.id;
        providerUsed = data.provider || serverMailLabel || 'Server Mail';
      } else if (gmailConnected && onSendViaGmail) {
        const gmailRes = await onSendViaGmail({ to, subject, body });
        if (!gmailRes.ok) {
          setSentStatusByCompany((prev) => ({
            ...prev,
            [company.id]: { status: 'failed', detail: gmailRes.error || 'Gmail delivery failed.' },
          }));
          return false;
        }
        messageId = gmailRes.id;
        providerUsed = `Gmail (${userEmail || 'Connected'})`;
      } else {
        onNotify({
          ok: false,
          text: 'Configure your Custom Email (BREVO_API_KEY / RESEND_API_KEY / SMTP_* + SMTP_FROM in Vercel) or connect Gmail above to send live emails.',
        });
        return false;
      }

      setSentStatusByCompany((prev) => ({
        ...prev,
        [company.id]: { status: 'sent', detail: `Sent to ${to} via ${providerUsed}` },
      }));

      onImportResearchedCompanies([
        {
          company,
          selectedEmail: to,
          subject,
          body,
          sent: true,
          messageId,
        },
      ]);
      return true;
    } finally {
      setSendingCompanyIds((prev) => ({ ...prev, [company.id]: false }));
    }
  };

  const handleBulkSendSelected = async () => {
    if (sendingBulk || selectedSendableCompanies.length === 0) return;
    if (!serverMailConfigured && !gmailConnected) {
      onNotify({
        ok: false,
        text: 'Configure your Custom Email (Brevo / Resend / SMTP in Vercel) or connect Gmail above to send emails to selected brands.',
      });
      return;
    }

    setSendingBulk(true);
    let sentOk = 0;
    let sentFail = 0;
    try {
      for (const company of selectedSendableCompanies) {
        const ok = await sendToSingleCompany(company);
        if (ok) sentOk += 1;
        else sentFail += 1;
        await new Promise((r) => setTimeout(r, 300));
      }
      onNotify({
        ok: sentFail === 0,
        text: `Bulk outreach finished: sent ${sentOk} partnership emails${sentFail > 0 ? `, ${sentFail} failed` : ''} and synced every brand into your Leads pipeline.`,
      });
    } finally {
      setSendingBulk(false);
    }
  };

  const handleImportSelectedToLeads = () => {
    if (!report) return;
    const picked = report.companies.filter((c) => selectedIds[c.id]);
    if (picked.length === 0) {
      onNotify({ ok: false, text: 'Select at least one company checkbox first.' });
      return;
    }
    onImportResearchedCompanies(
      picked.map((c) => ({
        company: c,
        selectedEmail: chosenEmailByCompany[c.id] || c.primaryEmail,
        subject: editedSubjectByCompany[c.id] ?? c.pitchSubject,
        body: editedBodyByCompany[c.id] ?? c.pitchBody,
        sent: sentStatusByCompany[c.id]?.status === 'sent',
      })),
    );
    onNotify({
      ok: true,
      text: `Added ${picked.length} researched companies and all their verified emails into your Sales Agent Leads pipeline.`,
    });
  };

  const handleExportCsv = () => {
    if (!report) return;
    const csv = buildCompleteResearchCsv(report);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug = (platformName.trim() || 'market').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'market';
    a.download = `${slug}-seller-research-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sentCountSession = Object.values(sentStatusByCompany).filter((s) => s.status === 'sent').length;

  return (
    <div className="max-w-5xl space-y-5">
      {/* Research Setup Card */}
      <div className="rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#16161B] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Compass className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 inline-flex items-center gap-1">
              <span>Market &amp; Email Research</span>
              <DetailHint
                title="Target Market & All-Email Research"
                detail="Researches your product's highest-converting segments, discovers real target companies in your chosen geography, crawls public websites to extract all verified decision-maker emails, and drafts tailored outreach."
              />
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {(hasRealUserOfferName || Boolean(offer.productUrl?.trim()) || hasRealUserIcp) && (
              <button
                type="button"
                onClick={handleSyncFromMyProduct}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Target className="w-3.5 h-3.5" aria-hidden="true" />
                Sync from My Product
              </button>
            )}
            {isOwnerAccount && (
              <button
                type="button"
                onClick={() => {
                  setPlatformName(BHARATBAZARO_PARTNERSHIP_PRESET.platformName);
                  setPlatformUrl(BHARATBAZARO_PARTNERSHIP_PRESET.platformUrl);
                  setGeography('India');
                  setNicheQuery(BHARATBAZARO_RESEARCH_PRESETS[0].nicheQuery);
                  setActivePresetId(BHARATBAZARO_RESEARCH_PRESETS[0].id);
                  onApplyBharatBazaroOffer(BHARATBAZARO_OFFER_PROFILE);
                  onNotify({ ok: true, text: 'Loaded BharatBazaro.com market research profile.' });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] dark:text-[#60A5FA] bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/70 hover:bg-blue-100 dark:hover:bg-blue-950/70 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                BharatBazaro.com Preset
              </button>
            )}
          </div>
        </div>

        {/* Preset Strategy Selectors */}
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            <span>Market Templates</span>
            <DetailHint
              title="Quick-Start Market Templates"
              detail="Pick a market template to pre-fill your search parameters, or customize your brand, geography, and search brief below."
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {activePresetList.map((preset) => {
              const selected = activePresetId === preset.id;
              return (
                <div
                  key={preset.id}
                  className={`px-3 py-2 rounded-lg border text-xs transition-colors flex items-center justify-between gap-2 ${
                    selected
                      ? 'border-[#1D4ED8] dark:border-[#60A5FA] bg-blue-50/70 dark:bg-blue-950/30 text-zinc-900 dark:text-zinc-100'
                      : 'border-zinc-200 dark:border-white/[0.08] hover:border-zinc-300 dark:hover:border-white/[0.16] text-zinc-700 dark:text-zinc-300'
                  }`}
                >
                  <button
                    type="button"
                    title={preset.description}
                    onClick={() => {
                      setActivePresetId(preset.id);
                      setNicheQuery(preset.nicheQuery);
                      setGeography(preset.geography);
                      setTargetCount(preset.targetCount);
                    }}
                    className="flex-1 min-w-0 text-left font-semibold truncate cursor-pointer"
                  >
                    {preset.label}
                  </button>
                  <DetailHint title={preset.label} detail={preset.description} align="right" />
                </div>
              );
            })}
          </div>
        </div>

        {/* Research Parameters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Your Product / Brand Name
            </span>
            <input
              type="text"
              value={platformName}
              onChange={(e) => setPlatformName(e.target.value)}
              placeholder="e.g. CloudPulse HR"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Your Website URL
            </span>
            <input
              type="url"
              value={platformUrl}
              onChange={(e) => setPlatformUrl(e.target.value)}
              placeholder="https://yourwebsite.com"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Target Geography
            </span>
            <input
              type="text"
              value={geography}
              onChange={(e) => setGeography(e.target.value)}
              placeholder="e.g. United States, UK, Global, India"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Target Companies to Research
            </span>
            <select
              value={targetCount}
              onChange={(e) => setTargetCount(Number(e.target.value) || 8)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            >
              <option value={5}>5 Companies (Fastest)</option>
              <option value={8}>8 Companies (Recommended)</option>
              <option value={12}>12 Companies (Deep Scan)</option>
            </select>
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Target Product &amp; Company Search Brief
          </span>
          <textarea
            rows={2}
            value={nicheQuery}
            onChange={(e) => {
              setNicheQuery(e.target.value);
              setActivePresetId('custom');
            }}
            placeholder="Describe which product categories or seller brands you want to discover..."
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 leading-relaxed"
          />
        </label>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span>
              Outbound Mail Channel:{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {serverMailConfigured
                  ? serverMailFromAddress
                    ? `${serverMailFromAddress} · ${serverMailLabel || 'Custom Email'}`
                    : serverMailLabel || 'Custom Email Ready'
                  : gmailConnected
                    ? `Connected Gmail (${userEmail || 'Ready'})`
                    : 'Configure Custom Email or Connect Gmail above'}
              </strong>
            </span>
            <span>
              AI Engine:{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {isLocalLlmActive
                  ? `Local (${localEngineDisplay}) + Live Crawler`
                  : 'Cloud Search + Live Crawler'}
              </strong>
            </span>
          </div>
          <button
            type="button"
            disabled={runningResearch}
            onClick={() => void handleRunResearch()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
          >
            {runningResearch ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {runningResearch
              ? researchStageLabel || 'Researching Products, Crawling Sites & Ranking All Emails...'
              : 'Run Complete Research & Find All Emails'}
          </button>
        </div>
      </div>

      {/* Research Output */}
      {report && (
        <>
          {/* Executive Brief & Winning Product Categories */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Target className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    1. Recommended Products &amp; Categories to Target for {report.platformName}
                  </h3>
                </div>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  Researched {new Date(report.generatedAt).toLocaleString()} · {(report.durationMs / 1000).toFixed(1)}s
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {report.executiveSummary}
              </p>
            </div>

            {report.productOpportunities.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {report.productOpportunities.map((opp) => (
                  <div
                    key={opp.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-2 flex flex-col justify-between"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {opp.categoryName}
                        </div>
                        <span className="text-[11px] font-mono font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          {opp.typicalPriceRangeInr}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                        {opp.whyItSellsWell}
                      </p>
                      <div className="text-[11px] text-slate-700 dark:text-slate-300">
                        <span className="font-semibold">Ideal Sellers:</span> {opp.idealSellerProfile}
                      </div>
                      {opp.exampleProducts.length > 0 && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">
                            Top Products:
                          </span>{' '}
                          {opp.exampleProducts.join(' · ')}
                        </div>
                      )}
                    </div>
                    <div className="pt-1 flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono uppercase font-semibold text-slate-500 dark:text-slate-400">
                        Conversion:{' '}
                        <span
                          className={
                            opp.dealConversionPotential === 'very_high'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-[#1D4ED8] dark:text-[#60A5FA]'
                          }
                        >
                          {opp.dealConversionPotential.replace('_', ' ')}
                        </span>
                      </span>
                      <button
                        type="button"
                        disabled={runningResearch}
                        onClick={() => void handleRunResearch(opp.searchFocusQuery)}
                        className="text-[11px] font-semibold text-[#1D4ED8] dark:text-[#60A5FA] hover:underline cursor-pointer"
                      >
                        Find More Brands in Category →
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Target Companies, Ranked Emails & Bulk Outreach */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
            <div className="p-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    2. Target Companies, Decision-Maker Emails &amp; Outreach Queue
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Every brand below was scored for {report.platformName} fit and crawled for all publicly listed emails, ranked from Partnerships/Marketing down to Support.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Export CSV
                  </button>
                  <button
                    type="button"
                    onClick={handleImportSelectedToLeads}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    Add Selected to Leads
                  </button>
                  <button
                    type="button"
                    disabled={sendingBulk || selectedSendableCompanies.length === 0}
                    onClick={() => void handleBulkSendSelected()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    {sendingBulk ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    Send Emails to Selected ({selectedSendableCompanies.length})
                  </button>
                </div>
              </div>

              {/* KPI Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Target Brands</div>
                  <div className="text-base font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {report.totalCompaniesFound}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Brands With Emails
                  </div>
                  <div className="text-base font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {report.companiesWithVerifiedEmails}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Total Verified Emails
                  </div>
                  <div className="text-base font-semibold font-mono tabular-nums text-[#1D4ED8] dark:text-[#60A5FA]">
                    {report.totalVerifiedEmailsFound}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Sent This Batch</div>
                  <div className="text-base font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                    {sentCountSession}
                  </div>
                </div>
              </div>

              {/* Filter & Selection Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-lg">
                  {(
                    [
                      { id: 'all', label: `All (${report.companies.length})` },
                      {
                        id: 'with_email',
                        label: `Verified Emails (${report.companiesWithVerifiedEmails})`,
                      },
                      {
                        id: 'must_target',
                        label: `Must Target 80+ (${report.companies.filter((c) => c.fitScore >= 80).length})`,
                      },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFilterMode(tab.id)}
                      className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                        filterMode === tab.id
                          ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      const all: Record<string, boolean> = {};
                      for (const c of report.companies) {
                        if (c.allEmails.length > 0) all[c.id] = true;
                      }
                      setSelectedIds(all);
                    }}
                    className="font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline cursor-pointer"
                  >
                    Select All With Emails
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds({})}
                    className="font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                  >
                    Clear Selection
                  </button>
                </div>
              </div>
            </div>

            {/* Company Rows */}
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredCompanies.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No companies match this filter. Switch back to &ldquo;All&rdquo; or run another niche search.
                </div>
              ) : (
                filteredCompanies.map((company) => {
                  const chosenEmail = chosenEmailByCompany[company.id] || company.primaryEmail;
                  const isExpanded = expandedCompanyId === company.id;
                  const isSending = sendingCompanyIds[company.id] === true;
                  const delivery = sentStatusByCompany[company.id];
                  const canSelect = company.allEmails.length > 0;

                  return (
                    <div key={company.id} className="p-5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <input
                            type="checkbox"
                            disabled={!canSelect}
                            checked={Boolean(selectedIds[company.id])}
                            onChange={(e) =>
                              setSelectedIds((prev) => ({
                                ...prev,
                                [company.id]: e.target.checked,
                              }))
                            }
                            aria-label={`Select ${company.companyName}`}
                            className="mt-1 rounded border-slate-300 dark:border-slate-600 text-[#1D4ED8] focus:ring-[#1D4ED8] disabled:opacity-40"
                          />
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                                {company.companyName}
                              </span>
                              <a
                                href={company.websiteUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                              >
                                <Globe className="w-3 h-3" aria-hidden="true" />
                                {company.domain}
                                <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                              </a>
                              <span
                                className={`text-[11px] font-mono font-semibold uppercase ${
                                  company.fitTier === 'must_target'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : company.fitTier === 'strong_fit'
                                      ? 'text-[#1D4ED8] dark:text-[#60A5FA]'
                                      : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                Fit {company.fitScore}/100 · {company.fitTier.replace('_', ' ')}
                              </span>
                            </div>

                            <div className="text-xs text-slate-600 dark:text-slate-400">
                              <span className="font-medium text-slate-800 dark:text-slate-200">
                                Hero Products:
                              </span>{' '}
                              {company.heroProducts.join(', ')} ·{' '}
                              <span className="text-slate-500">{company.marketplacePresence}</span>
                            </div>

                            <div className="text-xs text-slate-600 dark:text-slate-400">
                              <span className="font-medium text-slate-800 dark:text-slate-200">
                                Why Select:
                              </span>{' '}
                              {company.whyTarget}
                            </div>

                            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                              <UserCheck className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                              <span>
                                Target Contact Role:{' '}
                                <strong className="text-slate-700 dark:text-slate-300">
                                  {company.idealContactRole}
                                </strong>
                                {company.crawledPagesCount > 0 &&
                                  ` · Crawled ${company.crawledPagesCount} pages`}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 pl-7 sm:pl-0">
                          <button
                            type="button"
                            onClick={() => setExpandedCompanyId(isExpanded ? null : company.id)}
                            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md cursor-pointer"
                          >
                            {isExpanded ? 'Hide Pitch' : 'Edit Pitch'}
                          </button>
                          {canSelect && (
                            <button
                              type="button"
                              disabled={isSending || sendingBulk || delivery?.status === 'sent'}
                              onClick={() => void sendToSingleCompany(company)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
                            >
                              {isSending ? (
                                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                              ) : delivery?.status === 'sent' ? (
                                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                              ) : (
                                <Send className="w-3 h-3" aria-hidden="true" />
                              )}
                              {delivery?.status === 'sent' ? 'Sent' : 'Send Now'}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* All Discovered Verified Emails Picker */}
                      <div className="pl-7 space-y-1.5">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          All Verified Business Emails Found ({company.allEmails.length})
                        </div>
                        {company.allEmails.length === 0 ? (
                          <div className="text-xs text-amber-700 dark:text-amber-400">
                            No public email published on site.{' '}
                            {company.contactPageUrl && (
                              <a
                                href={company.contactPageUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="underline font-medium"
                              >
                                Open their Contact Page →
                              </a>
                            )}
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {company.allEmails.map((em, idx) => {
                              const isPicked = chosenEmail === em.email;
                              return (
                                <button
                                  key={em.email}
                                  type="button"
                                  onClick={() => {
                                    setChosenEmailByCompany((prev) => ({
                                      ...prev,
                                      [company.id]: em.email,
                                    }));
                                    setSelectedIds((prev) => ({ ...prev, [company.id]: true }));
                                  }}
                                  className={`text-left px-3 py-2 rounded-lg border text-xs transition-colors cursor-pointer ${
                                    isPicked
                                      ? 'border-[#1D4ED8] dark:border-[#60A5FA] bg-blue-50/70 dark:bg-blue-950/30'
                                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                                      <Mail className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                                      {em.email}
                                    </span>
                                    {idx === 0 && (
                                      <span className="text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-400 shrink-0">
                                        Best Pick
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                    <span className="font-medium text-slate-700 dark:text-slate-300">
                                      {em.roleLabel}
                                    </span>{' '}
                                    · via {em.source}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {delivery && (
                          <div
                            className={`flex flex-wrap items-center gap-2 text-xs font-medium pt-1 ${
                              delivery.status === 'sent'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            <span>{delivery.detail}</span>
                            {delivery.status === 'failed' &&
                              /brevo\.com\/security\/authori[sz]ed_ips/i.test(delivery.detail) && (
                                <a
                                  href="https://app.brevo.com/security/authorised_ips"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md whitespace-nowrap"
                                >
                                  Open Brevo Security → Deactivate Blocking
                                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                </a>
                              )}
                          </div>
                        )}
                      </div>

                      {/* Expandable Editable Email Pitch */}
                      {isExpanded && (
                        <div className="ml-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 p-3.5 space-y-2.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                            <span>
                              Recipient:{' '}
                              <strong className="font-mono text-slate-900 dark:text-slate-100">
                                {chosenEmail || 'None'}
                              </strong>
                            </span>
                            {isLocalLlmActive && (
                              <button
                                type="button"
                                disabled={rewritingCompanyIds[company.id]}
                                onClick={() => void handleRewriteSinglePitchWithLocalAi(company)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA] bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 hover:bg-blue-100 dark:hover:bg-blue-950/70 disabled:opacity-50 rounded cursor-pointer"
                              >
                                {rewritingCompanyIds[company.id] ? (
                                  <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                                ) : (
                                  <Sparkles className="w-3 h-3" aria-hidden="true" />
                                )}
                                {rewritingCompanyIds[company.id]
                                  ? 'Rewriting...'
                                  : `Rewrite with Local AI`}
                              </button>
                            )}
                          </div>
                          <label className="block space-y-1">
                            <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                              Subject
                            </span>
                            <input
                              type="text"
                              value={editedSubjectByCompany[company.id] ?? company.pitchSubject}
                              onChange={(e) =>
                                setEditedSubjectByCompany((prev) => ({
                                  ...prev,
                                  [company.id]: e.target.value,
                                }))
                              }
                              className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1220] text-slate-900 dark:text-slate-100"
                            />
                          </label>
                          <label className="block space-y-1">
                            <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                              Email Body
                            </span>
                            <textarea
                              rows={6}
                              value={editedBodyByCompany[company.id] ?? company.pitchBody}
                              onChange={(e) =>
                                setEditedBodyByCompany((prev) => ({
                                  ...prev,
                                  [company.id]: e.target.value,
                                }))
                              }
                              className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1220] text-slate-900 dark:text-slate-100 leading-relaxed"
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
