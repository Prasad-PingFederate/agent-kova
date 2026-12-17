import type { SalesLead, SalesStage } from './types';

export type SalesWorkspaceTabId =
  | 'offer'
  | 'market_research'
  | 'research'
  | 'outreach'
  | 'voice'
  | 'channels_ops'
  | 'replies'
  | 'closing'
  | 'crm_crew'
  | 'autopilot'
  | 'growth_sales';

export type SalesStageId = 'setup_find' | 'engage' | 'close' | 'automate';

export type PipelineStatFilter = 'all' | 'has_email' | 'replied' | 'deals';

export interface SalesTabMeta {
  id: SalesWorkspaceTabId;
  step: number;
  label: string;
  stageId: SalesStageId;
  detail: string;
}

export interface SalesWorkflowStageGroup {
  id: SalesStageId;
  label: string;
  shortLabel: string;
  detail: string;
  tabs: SalesTabMeta[];
}

export const SALES_WORKFLOW_TABS: SalesTabMeta[] = [
  {
    id: 'offer',
    step: 1,
    label: 'My Product',
    stageId: 'setup_find',
    detail:
      'Set your business name, website URL, pricing, and value proposition so every research query and outreach email pitches accurately.',
  },
  {
    id: 'market_research',
    step: 2,
    label: 'Market Research',
    stageId: 'setup_find',
    detail:
      'Discover target companies in your region and crawl their public websites to extract verified decision-maker emails in bulk.',
  },
  {
    id: 'research',
    step: 3,
    label: 'Lead Research',
    stageId: 'setup_find',
    detail:
      'Inspect deep company signals, website pages, and ranked contact emails for the lead selected in your pipeline.',
  },
  {
    id: 'outreach',
    step: 4,
    label: 'Email Outreach',
    stageId: 'engage',
    detail:
      'Generate, review, and send personalized multi-touch pitches to verified contacts via Gmail or your custom SMTP domain.',
  },
  {
    id: 'voice',
    step: 5,
    label: 'Voice Calls',
    stageId: 'engage',
    detail:
      'Run AI-assisted voice calls, call playbooks, voicemail drops, and live WebRTC call rooms for high-intent prospects.',
  },
  {
    id: 'channels_ops',
    step: 6,
    label: 'Channels & Ops',
    stageId: 'engage',
    detail:
      'Reach buyers over WhatsApp, LinkedIn, SMS, or Slack, configure Cal.com booking links, and track usage metering.',
  },
  {
    id: 'replies',
    step: 7,
    label: 'Replies & Deals',
    stageId: 'close',
    detail:
      'Sync incoming Gmail or IMAP replies, classify buyer intent automatically, and send fast AI-drafted responses.',
  },
  {
    id: 'closing',
    step: 8,
    label: 'Deal Room',
    stageId: 'close',
    detail:
      'Score MEDDIC/BANT qualification, track mutual action plans, and generate tailored closing proposals.',
  },
  {
    id: 'crm_crew',
    step: 9,
    label: 'CRM & Crew',
    stageId: 'close',
    detail:
      'Move deals across Kanban stages, run the 4-agent SDR squad, and convert prospect sites into clean Markdown briefs.',
  },
  {
    id: 'autopilot',
    step: 10,
    label: 'Daily Autopilot',
    stageId: 'automate',
    detail:
      'Run the closed-loop revenue workflow: discover targets, send follow-ups, ingest replies, and draft or auto-send closing responses.',
  },
  {
    id: 'growth_sales',
    step: 11,
    label: 'Growth Engine',
    stageId: 'automate',
    detail:
      'Daily store & niche growth suite with live site conversion audits, daily offer kits, Reels scripts, and partner discovery.',
  },
];

export const SALES_WORKFLOW_STAGES: SalesWorkflowStageGroup[] = [
  {
    id: 'setup_find',
    label: '1 · Setup & Find',
    shortLabel: '1. Setup & Find',
    detail: 'Define your product first, then discover target companies and verified contact emails.',
    tabs: SALES_WORKFLOW_TABS.filter((t) => t.stageId === 'setup_find'),
  },
  {
    id: 'engage',
    label: '2 · Reach Out',
    shortLabel: '2. Reach Out',
    detail: 'Contact researched leads through personalized emails, voice calls, and social channels.',
    tabs: SALES_WORKFLOW_TABS.filter((t) => t.stageId === 'engage'),
  },
  {
    id: 'close',
    label: '3 · Convert & Close',
    shortLabel: '3. Convert & Close',
    detail: 'Triage replies, qualify deals in Deal Room, and track pipeline stages.',
    tabs: SALES_WORKFLOW_TABS.filter((t) => t.stageId === 'close'),
  },
  {
    id: 'automate',
    label: '4 · Autopilot',
    shortLabel: '4. Autopilot',
    detail: 'Schedule and run daily closed-loop outreach and store growth workflows.',
    tabs: SALES_WORKFLOW_TABS.filter((t) => t.stageId === 'automate'),
  },
];

export function getSalesTabMeta(id: SalesWorkspaceTabId): SalesTabMeta {
  return SALES_WORKFLOW_TABS.find((t) => t.id === id) ?? SALES_WORKFLOW_TABS[0];
}

export function getSalesStageForTab(id: SalesWorkspaceTabId): SalesWorkflowStageGroup {
  const meta = getSalesTabMeta(id);
  return SALES_WORKFLOW_STAGES.find((s) => s.id === meta.stageId) ?? SALES_WORKFLOW_STAGES[0];
}

export function matchesPipelineStatFilter(
  lead: SalesLead,
  statFilter: PipelineStatFilter,
): boolean {
  switch (statFilter) {
    case 'has_email':
      return Boolean(lead.contactEmail);
    case 'replied':
      return (
        lead.stage === 'replied' ||
        (lead.emailHistory ?? []).some((e) => e.direction === 'inbound')
      );
    case 'deals':
      return (
        lead.stage === 'meeting' ||
        lead.stage === 'won' ||
        lead.latestReplyAnalysis?.dealTemperature === 'hot' ||
        (lead.fitScore >= 85 && Boolean(lead.contactEmail) && lead.stage !== 'lost')
      );
    case 'all':
    default:
      return true;
  }
}

export function filterPipelineLeads(
  leads: SalesLead[],
  options: {
    statFilter?: PipelineStatFilter;
    stageFilter?: 'all' | SalesStage;
    query?: string;
  },
): SalesLead[] {
  const statFilter = options.statFilter ?? 'all';
  const stageFilter = options.stageFilter ?? 'all';
  const q = (options.query ?? '').trim().toLowerCase();

  return leads.filter((lead) => {
    if (!matchesPipelineStatFilter(lead, statFilter)) return false;
    if (stageFilter !== 'all' && lead.stage !== stageFilter) return false;
    if (!q) return true;
    return (
      lead.companyName.toLowerCase().includes(q) ||
      lead.websiteUrl.toLowerCase().includes(q) ||
      lead.industry.toLowerCase().includes(q) ||
      (lead.contactEmail ?? '').toLowerCase().includes(q)
    );
  });
}
