import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BHARATBAZARO_PARTNERSHIP_PRESET,
  buildFallbackSellerPartnershipEmail,
  clampDailyAutopilotLimit,
  computeAutopilotAggregateStats,
  filterUnsentSellerCandidates,
  isDeliverableSellerEmail,
  normalizeAutopilotConfig,
  pickDailyCategoryQuery,
  shouldTriggerDailyBrowserAutopilot,
} from './salesAutopilotEngine.ts';

test('normalizeAutopilotConfig uses neutral universal defaults for public users and clamps dailyLimit safely', () => {
  const cfg = normalizeAutopilotConfig({ dailyLimit: 500, platformUrl: 'javascript:alert(1)' });
  assert.equal(cfg.platformName, 'Your Company');
  assert.equal(cfg.platformUrl, '');
  assert.equal(cfg.geography, 'Global');
  assert.doesNotMatch(JSON.stringify(cfg), /BharatBazaro|Prasad|bharatbazaro\.com/i);
  assert.equal(cfg.dailyLimit, 25);
  assert.ok(cfg.categories.length >= 5);
  assert.equal(clampDailyAutopilotLimit(-4, 5), 1);
});

test('pickDailyCategoryQuery rotates cleanly through categories across consecutive days', () => {
  const cats = ['Electronics on Amazon.in', 'Kitchen Appliances', 'Personal Care'];
  assert.equal(pickDailyCategoryQuery(cats, 0), 'Electronics on Amazon.in');
  assert.equal(pickDailyCategoryQuery(cats, 1), 'Kitchen Appliances');
  assert.equal(pickDailyCategoryQuery(cats, 3), 'Electronics on Amazon.in');
});

test('isDeliverableSellerEmail rejects noreply/legal addresses and accepts partnership emails', () => {
  assert.equal(isDeliverableSellerEmail('partnerships@boat-lifestyle.com'), true);
  assert.equal(isDeliverableSellerEmail('sales@noise.in'), true);
  assert.equal(isDeliverableSellerEmail('no-reply@brand.in'), false);
  assert.equal(isDeliverableSellerEmail('privacy@brand.in'), false);
  assert.equal(isDeliverableSellerEmail('not-an-email'), false);
});

test('filterUnsentSellerCandidates deduplicates sent emails, sent domains, and within-batch duplicates', () => {
  const candidates = [
    { companyName: 'Brand A', websiteUrl: 'https://branda.in', domain: 'www.branda.in', contactEmail: 'sales@branda.in' },
    { companyName: 'Brand A Dup', websiteUrl: 'https://branda.in/shop', domain: 'branda.in', contactEmail: 'hello@branda.in' },
    { companyName: 'Already Emailed', websiteUrl: 'https://old.in', domain: 'old.in', contactEmail: 'hi@old.in' },
    { companyName: 'Brand B', websiteUrl: 'https://brandb.in', domain: 'brandb.in', contactEmail: 'partnerships@brandb.in' },
    { companyName: 'NoReply Brand', websiteUrl: 'https://nr.in', domain: 'nr.in', contactEmail: 'noreply@nr.in' },
  ];

  const { eligible, skippedDuplicates } = filterUnsentSellerCandidates(
    candidates,
    ['hi@old.in'],
    [],
    5,
  );

  assert.equal(eligible.length, 2);
  assert.deepEqual(
    eligible.map((c) => c.domain),
    ['branda.in', 'brandb.in'],
  );
  assert.equal(skippedDuplicates.length, 2);
});

test('buildFallbackSellerPartnershipEmail supports both BharatBazaro preset and custom public B2B products without leakage', () => {
  const mail = buildFallbackSellerPartnershipEmail({
    sellerName: 'Portronics',
    productFocus: 'gadgets & audio',
    config: BHARATBAZARO_PARTNERSHIP_PRESET,
  });

  assert.match(mail.subject, /Portronics/);
  assert.match(mail.subject, /BharatBazaro/);
  assert.match(mail.body, /bharatbazaro\.com/i);
  assert.match(mail.body, /no thanks/i);

  const customCfg = normalizeAutopilotConfig({
    platformName: 'CloudPulse HR',
    platformUrl: 'https://cloudpulsehr.com',
    senderName: 'Alex Rivera',
    senderRole: 'Founder, CloudPulse HR',
    geography: 'United States',
    valueProposition: 'CloudPulse HR automates employee onboarding and compliance in 5 minutes.',
    partnershipOffer: 'Happy to share a 3-minute walkthrough tailored for fast-growing US tech teams.',
    bookingLink: 'https://cal.com/alex/15min',
  });
  const customMail = buildFallbackSellerPartnershipEmail({
    sellerName: 'Acme Robotics',
    productFocus: 'Series A B2B SaaS teams',
    config: customCfg,
  });
  assert.match(customMail.subject, /Acme Robotics/);
  assert.match(customMail.subject, /CloudPulse HR/);
  assert.match(customMail.body, /Alex Rivera/);
  assert.match(customMail.body, /https:\/\/cal\.com\/alex\/15min/);
  assert.doesNotMatch(customMail.subject + customMail.body, /BharatBazaro|Prasad|Amazon\.in/i);
});

test('shouldTriggerDailyBrowserAutopilot and computeAutopilotAggregateStats track daily schedule accurately', () => {
  const cfg = normalizeAutopilotConfig({
    enabled: true,
    autoSendOnSchedule: true,
    lastRunDateIso: '2026-12-11',
  });
  assert.equal(shouldTriggerDailyBrowserAutopilot(cfg, '2026-12-11'), false);
  assert.equal(shouldTriggerDailyBrowserAutopilot(cfg, '2026-12-12'), true);

  const stats = computeAutopilotAggregateStats([
    {
      id: 'r1',
      ranAt: '2026-12-11T04:00:00Z',
      dryRun: false,
      categoryQuery: 'Electronics',
      discoveredCount: 6,
      emailsFoundCount: 4,
      sentCount: 4,
      draftCount: 0,
      skippedCount: 2,
      failedCount: 0,
      durationMs: 4200,
      results: [],
    },
  ]);
  assert.equal(stats.totalRuns, 1);
  assert.equal(stats.totalEmailsSent, 4);
});
