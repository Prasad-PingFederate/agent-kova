import test from 'node:test';
import assert from 'node:assert/strict';
import type { SalesLead } from './types';
import {
  filterPipelineLeads,
  getSalesStageForTab,
  getSalesTabMeta,
  SALES_WORKFLOW_STAGES,
  SALES_WORKFLOW_TABS,
} from './salesWorkflowNav';

function makeLead(overrides: Partial<SalesLead>): SalesLead {
  return {
    id: 'lead_1',
    companyName: 'Acme Labs',
    websiteUrl: 'https://acme.example.com',
    industry: 'SaaS',
    location: 'Bengaluru',
    fitScore: 70,
    stage: 'new',
    buyingSignalSummary: 'Scaling team',
    notes: '',
    discoveredEmails: [],
    outreachSequence: [],
    emailHistory: [],
    sources: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('Sales Agent workflow tabs are ordered sequentially 1 through 11 without duplicates', () => {
  assert.equal(SALES_WORKFLOW_TABS.length, 11);
  assert.equal(SALES_WORKFLOW_TABS[0].id, 'offer');
  assert.equal(SALES_WORKFLOW_TABS[1].id, 'market_research');
  assert.equal(SALES_WORKFLOW_TABS[2].id, 'research');

  const steps = SALES_WORKFLOW_TABS.map((t) => t.step);
  assert.deepEqual(steps, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

  const ids = new Set(SALES_WORKFLOW_TABS.map((t) => t.id));
  assert.equal(ids.size, 11);

  for (const tab of SALES_WORKFLOW_TABS) {
    assert.ok(tab.detail.trim().length > 20, `Expected descriptive tooltip for ${tab.id}`);
  }
});

test('Sales Agent stage groups cover all 11 tabs in ascending order', () => {
  assert.equal(SALES_WORKFLOW_STAGES.length, 4);
  const flattened = SALES_WORKFLOW_STAGES.flatMap((s) => s.tabs.map((t) => t.id));
  assert.deepEqual(
    flattened,
    SALES_WORKFLOW_TABS.map((t) => t.id),
  );
  assert.equal(getSalesTabMeta('closing').step, 8);
  assert.equal(getSalesStageForTab('outreach').id, 'engage');
  assert.equal(getSalesStageForTab('autopilot').id, 'automate');
});

test('filterPipelineLeads filters accurately by interactive KPI stat, CRM stage, and query', () => {
  const sampleLeads: SalesLead[] = [
    makeLead({
      id: 'l_hot',
      companyName: 'Foxtale',
      websiteUrl: 'https://foxtale.in',
      contactEmail: 'info@foxtale.in',
      fitScore: 86,
      stage: 'contacted',
    }),
    makeLead({
      id: 'l_replied',
      companyName: 'Arata',
      websiteUrl: 'https://arata.in',
      contactEmail: 'info@arata.in',
      fitScore: 78,
      stage: 'replied',
    }),
    makeLead({
      id: 'l_no_email',
      companyName: 'Minimalist',
      websiteUrl: 'https://beminimalist.co',
      fitScore: 90,
      stage: 'new',
    }),
    makeLead({
      id: 'l_lost',
      companyName: 'Old Corp',
      websiteUrl: 'https://old.example.com',
      contactEmail: 'hi@old.example.com',
      fitScore: 92,
      stage: 'lost',
    }),
  ];

  assert.equal(filterPipelineLeads(sampleLeads, { statFilter: 'all' }).length, 4);
  assert.deepEqual(
    filterPipelineLeads(sampleLeads, { statFilter: 'has_email' }).map((l) => l.id),
    ['l_hot', 'l_replied', 'l_lost'],
  );
  assert.deepEqual(
    filterPipelineLeads(sampleLeads, { statFilter: 'replied' }).map((l) => l.id),
    ['l_replied'],
  );
  assert.deepEqual(
    filterPipelineLeads(sampleLeads, { statFilter: 'deals' }).map((l) => l.id),
    ['l_hot'],
  );
  assert.deepEqual(
    filterPipelineLeads(sampleLeads, {
      statFilter: 'has_email',
      stageFilter: 'replied',
      query: 'arata',
    }).map((l) => l.id),
    ['l_replied'],
  );
});
