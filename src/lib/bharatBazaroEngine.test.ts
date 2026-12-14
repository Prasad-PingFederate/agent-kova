import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeLiveSiteConversionHtml,
  buildD2CSalesLeadFromTarget,
  buildTrackedAmazonUrl,
  computeDiscountPct,
  createDefaultGrowthStore,
  DEFAULT_GROWTH_CONFIG,
  extractAmazonAsin,
  generateHomepageDealCardsHtml,
  generateSeoHeadFixSnippet,
  generateShortVideoScript,
  generateTelegramDealPost,
  generateWhatsAppDealBlast,
  INDIAN_D2C_IMPULSE_BRANDS,
} from './bharatBazaroEngine.ts';

test('extractAmazonAsin extracts 10-char ASIN from /dp/, /gp/product/, and raw ASIN strings', () => {
  assert.equal(
    extractAmazonAsin('https://www.amazon.in/Portronics-Adapto-Charger/dp/B09G9BL5CP/ref=sr_1_3'),
    'B09G9BL5CP',
  );
  assert.equal(
    extractAmazonAsin('https://www.amazon.in/gp/product/b0c1234567?psc=1'),
    'B0C1234567',
  );
  assert.equal(extractAmazonAsin('B0G13V6TSR'), 'B0G13V6TSR');
  assert.equal(extractAmazonAsin('https://example.com/not-amazon'), null);
});

test('buildTrackedAmazonUrl produces clean uncorrupted Amazon Associates tracking links', () => {
  const res = buildTrackedAmazonUrl({
    asinOrUrl: 'https://www.amazon.in/dp/B0G13V6TSR?ref=xyz&tag=old-tag-21',
    associateTag: 'dammaiprasad-21',
    subtag: 'bb-hero',
  });
  assert.equal(res.asin, 'B0G13V6TSR');
  assert.equal(
    res.url,
    'https://www.amazon.in/dp/B0G13V6TSR?tag=dammaiprasad-21&linkCode=ll1&ascsubtag=bb-hero',
  );
  assert.doesNotMatch(res.url, /&amp;/);
});

test('analyzeLiveSiteConversionHtml detects truncated meta description, empty grid, high hero price, and tracks Amazon tags', () => {
  const brokenHtml = `
    <html>
      <head>
        <title>BharatBazaro</title>
        <meta name="description" content="Today" />
      </head>
      <body>
        <h1>Hero Deal: Amazon Basics 49L Safe ₹4,029</h1>
        <a href="https://www.amazon.in/dp/B0G13V6TSR?tag=dammaiprasad-21&amp;linkCode=ll1">Grab Deal</a>
        <h2>No deals found matching your criteria</h2>
        <a href="https://chat.whatsapp.com/GspHsCGTRm29orUszbuvh3">Join WhatsApp</a>
        <a href="https://t.me/Flash_Deals_Flipkart_Amazon">Join Telegram</a>
      </body>
    </html>
  `;
  const report = analyzeLiveSiteConversionHtml({
    html: brokenHtml,
    url: 'https://bharatbazaro.com',
    expectedTag: 'dammaiprasad-21',
  });

  assert.equal(report.metaDescription, 'Today');
  assert.equal(report.hasEmptyGridMessage, true);
  assert.equal(report.amazonLinkCount, 1);
  assert.equal(report.trackedLinkCount, 1);
  assert.equal(report.checks.find((c) => c.id === 'meta_description')?.severity, 'critical');
  assert.equal(report.checks.find((c) => c.id === 'first_paint_grid')?.severity, 'critical');
  assert.equal(report.checks.find((c) => c.id === 'impulse_pricing')?.severity, 'warning');
  assert.equal(report.checks.find((c) => c.id === 'amazon_tag')?.severity, 'pass');
  assert.equal(report.checks.find((c) => c.id === 'community_capture')?.severity, 'pass');
});

test('distribution generators produce clean WhatsApp blast, Telegram share URL, 15s Reel script, and HTML fix kit', () => {
  const store = createDefaultGrowthStore();
  const deal = store.deals[0];
  assert.ok(computeDiscountPct(399, 999) === 60);

  const wa = generateWhatsAppDealBlast(deal, DEFAULT_GROWTH_CONFIG);
  assert.match(wa, /₹399/);
  assert.match(wa, /tag=dammaiprasad-21/);

  const tg = generateTelegramDealPost(deal, DEFAULT_GROWTH_CONFIG);
  assert.ok(tg.shareUrl.startsWith('https://t.me/share/url?'));
  assert.match(tg.text, /bharatbazaro\.com/i);

  const reel = generateShortVideoScript(store.deals, DEFAULT_GROWTH_CONFIG);
  assert.match(reel, /\[0–3s\] HOOK/);
  assert.match(reel, /#BharatBazaro/);

  const seoHead = generateSeoHeadFixSnippet(DEFAULT_GROWTH_CONFIG);
  assert.match(seoHead, /<meta name="description"/);

  const htmlCards = generateHomepageDealCardsHtml(store.deals, DEFAULT_GROWTH_CONFIG);
  assert.match(htmlCards, /Grab Deal on Amazon\.in/);
  assert.match(htmlCards, /tag=dammaiprasad-21/);
});

test('buildD2CSalesLeadFromTarget builds ready-to-pitch SalesLead objects for Indian D2C brands', () => {
  assert.ok(INDIAN_D2C_IMPULSE_BRANDS.length >= 8);
  const lead = buildD2CSalesLeadFromTarget(INDIAN_D2C_IMPULSE_BRANDS[0], DEFAULT_GROWTH_CONFIG, 'Prasad');
  assert.equal(lead.companyName, 'Portronics');
  assert.equal(lead.outreachSequence.length, 1);
  assert.match(lead.outreachSequence[0].body, /bharatbazaro\.com/i);
  assert.match(lead.outreachSequence[0].body, /zero upfront cost/i);
});
