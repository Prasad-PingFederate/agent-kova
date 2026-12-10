import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGmailComposeUrl,
  buildMailtoUrl,
  computePipelineMetrics,
  escapeCsvCell,
  exportSalesLeadsToCsv,
  extractJsonFromModelText,
  mergeDiscoveredLeads,
  normalizeOutreachSequence,
  normalizeSalesDossier,
  validatePublicWebsiteUrl,
} from './salesEngine.ts';
import type { SalesLead } from './types.ts';

test('validatePublicWebsiteUrl normalizes public domains and blocks localhost/private/unsafe schemes', () => {
  const ok1 = validatePublicWebsiteUrl('stripe.com/');
  assert.equal(ok1.ok, true);
  if (ok1.ok) {
    assert.equal(ok1.url, 'https://stripe.com');
    assert.equal(ok1.domain, 'stripe.com');
  }

  assert.equal(validatePublicWebsiteUrl('http://localhost:3000').ok, false);
  assert.equal(validatePublicWebsiteUrl('http://127.0.0.1/admin').ok, false);
  assert.equal(validatePublicWebsiteUrl('http://169.254.169.254/latest').ok, false);
  assert.equal(validatePublicWebsiteUrl('http://192.168.1.10').ok, false);
  assert.equal(validatePublicWebsiteUrl('javascript:alert(1)').ok, false);
  assert.equal(validatePublicWebsiteUrl('https://user:pass@example.com').ok, false);
});

test('buildGmailComposeUrl and buildMailtoUrl encode subjects/bodies and reject invalid emails', () => {
  const gmail = buildGmailComposeUrl({
    to: 'hello@acme.io',
    subject: 'Quick idea for Acme',
    body: 'Hi team,\nLoved your docs.',
  });
  assert.ok(gmail.startsWith('https://mail.google.com/mail/?'));
  assert.ok(gmail.includes('to=hello%40acme.io'));
  assert.ok(gmail.includes('su=Quick+idea+for+Acme'));

  const mailtoBadEmail = buildMailtoUrl({
    to: 'not-an-email',
    subject: 'Hello',
    body: 'Body text',
  });
  assert.ok(mailtoBadEmail.startsWith('mailto:?subject=Hello'));
});

test('escapeCsvCell and exportSalesLeadsToCsv neutralize spreadsheet formula injection', () => {
  assert.equal(escapeCsvCell('=HYPERLINK("http://evil")'), "'=HYPERLINK(\"http://evil\")".includes('"') ? `"'=HYPERLINK(""http://evil"")"` : '');
  const csv = exportSalesLeadsToCsv([
    {
      id: 'l1',
      companyName: '=SUM(A1:A2)',
      websiteUrl: 'https://acme.io',
      industry: 'SaaS',
      location: 'Bengaluru',
      stage: 'researched',
      fitScore: 88,
      buyingSignalSummary: 'Hiring engineers',
      notes: 'Strong fit, follow up Friday',
      outreachSequence: [],
      sources: [],
      dossier: {
        summary: 'Fast growing SaaS',
        goodPoints: ['Clean API docs'],
        gapsAndCons: ['Slow manual QA'],
        buyingSignals: ['Hiring'],
        techAndPricingNotes: ['Starts at $99/mo'],
        recommendedHook: 'Cut QA latency',
        objections: [],
        sources: [],
        researchedAt: '2026-12-10T00:00:00.000Z',
      },
      createdAt: '2026-12-10T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
    },
  ]);
  assert.ok(csv.includes("'=SUM(A1:A2)"));
  assert.ok(csv.includes('Clean API docs'));
  assert.ok(csv.includes('Slow manual QA'));
});

test('extractJsonFromModelText, normalizeSalesDossier, and normalizeOutreachSequence parse fenced AI outputs', () => {
  const raw = '```json\n{"summary":"B2B payments platform","goodPoints":["Fast API"],"gapsAndCons":["Complex onboarding"],"buyingSignals":["Series B"],"recommendedHook":"Simplify onboarding","objections":[{"objection":"No budget","rebuttal":"ROI in 30 days"}]}\n```';
  const parsed = extractJsonFromModelText(raw);
  const dossier = normalizeSalesDossier(parsed, [{ title: 'Site', uri: 'https://example.com' }]);
  assert.equal(dossier.goodPoints[0], 'Fast API');
  assert.equal(dossier.gapsAndCons[0], 'Complex onboarding');
  assert.equal(dossier.objections[0].rebuttal, 'ROI in 30 days');

  const seq = normalizeOutreachSequence({
    sequence: [
      { channel: 'email', label: 'Day 0 Cold Email', dayOffset: 0, subject: 'Quick note', body: 'Hi there!' },
      { channel: 'followup_1', label: 'Day 3 Follow-Up', dayOffset: 3, subject: 'Re: Quick note', body: 'Bumping this up.' },
    ],
  });
  assert.equal(seq.length, 2);
  assert.equal(seq[1].dayOffset, 3);
});

test('mergeDiscoveredLeads deduplicates by normalized domain and computePipelineMetrics aggregates accurately', () => {
  const existing: SalesLead[] = [
    {
      id: 'l1',
      companyName: 'Stripe',
      websiteUrl: 'https://www.stripe.com',
      industry: 'Fintech',
      location: 'US',
      stage: 'meeting',
      fitScore: 90,
      buyingSignalSummary: 'Expanding APIs',
      notes: '',
      outreachSequence: [],
      sources: [],
      createdAt: '2026-12-10T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
    },
  ];
  const merged = mergeDiscoveredLeads(existing, [
    {
      companyName: 'Stripe Inc',
      websiteUrl: 'https://stripe.com/',
      industry: 'Fintech',
      location: 'US',
      fitScore: 95,
      buyingSignalSummary: 'Duplicate domain',
      sources: [],
    },
    {
      companyName: 'Razorpay',
      websiteUrl: 'https://razorpay.com',
      industry: 'Fintech',
      location: 'India',
      fitScore: 86,
      buyingSignalSummary: 'Enterprise expansion',
      sources: [],
    },
  ]);

  assert.equal(merged.addedCount, 1);
  assert.equal(merged.nextLeads.length, 2);

  const metrics = computePipelineMetrics(merged.nextLeads);
  assert.equal(metrics.total, 2);
  assert.equal(metrics.meetings, 1);
  assert.equal(metrics.avgFitScore, 88);
});
