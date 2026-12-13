import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BHARATBAZARO_RESEARCH_PRESETS,
  buildCompleteResearchCsv,
  classifyBusinessEmailRole,
  rankAllDiscoveredEmails,
  scoreSellerTargetFit,
  type CompleteMarketResearchReport,
} from './salesResearchEngine.ts';

test('classifyBusinessEmailRole prioritizes partnerships & marketing over sales, general, and support', () => {
  const partner = classifyBusinessEmailRole('partnerships@boat-lifestyle.com');
  assert.equal(partner.category, 'partnerships');
  assert.equal(partner.priorityRank, 1);
  assert.equal(partner.recommendedToSend, true);

  const mkt = classifyBusinessEmailRole('marketing@noise.in');
  assert.equal(mkt.category, 'marketing');
  assert.equal(mkt.priorityRank, 2);

  const founder = classifyBusinessEmailRole('founders@minimalist.co');
  assert.equal(founder.category, 'executive');
  assert.equal(founder.priorityRank, 3);

  const named = classifyBusinessEmailRole('rohit.sharma@brand.in');
  assert.equal(named.priorityRank, 3);
  assert.equal(named.recommendedToSend, true);

  const sales = classifyBusinessEmailRole('wholesale@brand.in');
  assert.equal(sales.category, 'sales');
  assert.equal(sales.priorityRank, 4);

  const support = classifyBusinessEmailRole('support@brand.in');
  assert.equal(support.category, 'support');
  assert.equal(support.priorityRank, 6);
  assert.equal(support.recommendedToSend, false);
});

test('rankAllDiscoveredEmails deduplicates, filters noreply, and sorts best partnership email first', () => {
  const ranked = rankAllDiscoveredEmails(
    [
      { email: 'noreply@brand.in', source: 'webpage', sourceUrl: 'https://brand.in' },
      { email: 'support@brand.in', source: 'mailto', sourceUrl: 'https://brand.in/contact' },
      { email: 'hello@brand.in', source: 'webpage', sourceUrl: 'https://brand.in' },
      { email: 'partnerships@brand.in', source: 'mailto', sourceUrl: 'https://brand.in/affiliate' },
      { email: 'partnerships@brand.in', source: 'search', sourceUrl: 'https://brand.in' },
      { email: 'marketing@externalagency.com', source: 'search', sourceUrl: 'https://brand.in' },
    ],
    'brand.in',
  );

  assert.equal(ranked.length, 4);
  assert.equal(ranked[0].email, 'partnerships@brand.in');
  assert.equal(ranked[0].source, 'mailto');
  assert.equal(ranked[0].domainMatch, true);
  assert.equal(ranked[1].email, 'hello@brand.in');
  assert.equal(ranked[2].email, 'support@brand.in');
  assert.equal(ranked[3].email, 'marketing@externalagency.com');
});

test('rankAllDiscoveredEmails promotes support fallback when no higher-tier email exists', () => {
  const ranked = rankAllDiscoveredEmails(
    [{ email: 'care@brand.in', source: 'mailto', sourceUrl: 'https://brand.in/contact' }],
    'brand.in',
  );
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].recommendedToSend, true);
});

test('scoreSellerTargetFit scores direct partnership Amazon/D2C sellers as must_target', () => {
  const emails = rankAllDiscoveredEmails(
    [{ email: 'affiliate@audioindia.in', source: 'mailto', sourceUrl: 'https://audioindia.in/affiliate' }],
    'audioindia.in',
  );
  const scored = scoreSellerTargetFit({
    allEmails: emails,
    heroProducts: ['TWS Earbuds', 'Neckband Pro'],
    marketplacePresence: 'Top seller on Amazon.in and Flipkart',
    hasContactPage: true,
  });

  assert.ok(scored.fitScore >= 85);
  assert.equal(scored.fitTier, 'must_target');

  const noEmailScored = scoreSellerTargetFit({
    allEmails: [],
    heroProducts: ['Gadget'],
    marketplacePresence: 'Local store',
    hasContactPage: false,
  });
  assert.equal(noEmailScored.fitTier, 'secondary');
});

test('buildCompleteResearchCsv formats multi-email columns safely and presets are populated', () => {
  assert.ok(BHARATBAZARO_RESEARCH_PRESETS.length >= 5);
  const report: CompleteMarketResearchReport = {
    id: 'res_1',
    generatedAt: '2026-12-12T10:00:00.000Z',
    platformName: 'BharatBazaro',
    platformUrl: 'https://www.bharatbazaro.com',
    geography: 'India',
    nicheQuery: 'Audio brands',
    executiveSummary: 'Top Indian audio brands.',
    productOpportunities: [],
    companies: [
      {
        id: 'c1',
        companyName: 'Audio, Inc.',
        websiteUrl: 'https://audio.in',
        domain: 'audio.in',
        category: 'Audio',
        heroProducts: ['Earbuds', 'Speaker'],
        marketplacePresence: 'Amazon.in',
        whyTarget: 'Strong ratings, active deals',
        idealContactRole: 'Partnerships Manager',
        partnershipAngle: 'Direct Amazon.in deal links',
        crawledPagesCount: 3,
        allEmails: rankAllDiscoveredEmails(
          [
            { email: 'partnerships@audio.in', source: 'mailto', sourceUrl: 'https://audio.in' },
            { email: 'sales@audio.in', source: 'webpage', sourceUrl: 'https://audio.in' },
          ],
          'audio.in',
        ),
        primaryEmail: 'partnerships@audio.in',
        primaryEmailRole: 'Partnerships & Affiliates',
        fitScore: 95,
        fitTier: 'must_target',
        selectionReason: 'Direct partnerships email verified',
        pitchSubject: 'Feature Audio, Inc. on BharatBazaro',
        pitchBody: 'Hi team...',
      },
    ],
    totalCompaniesFound: 1,
    companiesWithVerifiedEmails: 1,
    totalVerifiedEmailsFound: 2,
    durationMs: 4200,
  };

  const csv = buildCompleteResearchCsv(report);
  assert.match(csv, /^Company Name,Website,Fit Score/);
  assert.match(csv, /"Audio, Inc\."/);
  assert.match(csv, /partnerships@audio\.in \(Partnerships & Affiliates\) \| sales@audio\.in \(B2B Sales & Wholesale\)/);
});
