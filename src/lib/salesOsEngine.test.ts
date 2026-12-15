import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditSalesDraftQuality,
  buildOmnichannelMessage,
  buildPersonalizedBookingUrl,
  buildWhatsAppDeepLink,
  computeLagoInvoice,
  convertHtmlToCleanMarkdown,
  createDefaultSalesOsStore,
  routeLeadQualificationState,
  runSafeDealSheetSandbox,
  searchProspectMemories,
} from './salesOsEngine.ts';
import { DEFAULT_SALES_OFFER } from './salesEngine.ts';
import type { SalesLead } from './types.ts';

const sampleLead: SalesLead = {
  id: 'lead_portronics',
  companyName: 'Portronics',
  websiteUrl: 'https://portronics.com',
  industry: 'India D2C Consumer Electronics',
  location: 'New Delhi, India',
  contactName: 'Partnerships Team',
  contactEmail: 'partners@portronics.com',
  stage: 'researched',
  fitScore: 88,
  estimatedValueInr: 25000,
  buyingSignalSummary: 'Fast-growing Indian D2C audio and charging accessories brand.',
  notes: 'Free featured buyer guide placement on BharatBazaro.com',
  discoveredEmails: [],
  outreachSequence: [],
  sources: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

test('convertHtmlToCleanMarkdown strips scripts/styles and extracts headings, prices, and contact links', () => {
  const html = `
    <html>
      <head><title>Portronics India — Audio &amp; Chargers</title><style>.a{color:red}</style></head>
      <body>
        <script>console.log("noise")</script>
        <h1>Best Bluetooth Speakers</h1>
        <p>Starting at ₹1,499 with 30% off on festival deals.</p>
        <ul><li>20W Soundbar</li><li>65W GaN Charger</li></ul>
        <a href="/pages/contact-us">Contact Partnerships</a>
      </body>
    </html>
  `;
  const res = convertHtmlToCleanMarkdown(html, 'https://portronics.com');
  assert.equal(res.title, 'Portronics India — Audio & Chargers');
  assert.doesNotMatch(res.markdown, /console\.log/);
  assert.match(res.markdown, /# Best Bluetooth Speakers/);
  assert.ok(res.pricingSignals.some((p) => p.includes('1,499')));
  assert.ok(res.contactLinks.some((l) => l.includes('https://portronics.com/pages/contact-us')));
});

test('searchProspectMemories ranks lead-specific and keyword-matched Mem0 memories first', () => {
  const defaults = createDefaultSalesOsStore();
  const memories = [
    ...defaults.memories,
    {
      id: 'mem_lead_1',
      leadId: sampleLead.id,
      companyName: 'Portronics',
      kind: 'budget_signal' as const,
      fact: 'Marketing team offers 8% direct coupon commission for Diwali audio roundups.',
      source: 'manual' as const,
      salience: 9,
      createdAt: new Date().toISOString(),
    },
  ];
  const top = searchProspectMemories(memories, sampleLead.id, 'Diwali coupon commission', 2);
  assert.equal(top[0].id, 'mem_lead_1');
});

test('routeLeadQualificationState routes D2C with email to HOT_DIRECT_PITCH and global giants to TRAFFIC_FIRST', () => {
  const hot = routeLeadQualificationState({ lead: sampleLead, memories: [] });
  assert.equal(hot.route, 'HOT_DIRECT_PITCH');
  assert.ok(hot.score >= 85);

  const enterprise = routeLeadQualificationState({
    lead: { ...sampleLead, companyName: 'Bose', websiteUrl: 'https://bose.com', contactEmail: '' },
    memories: [],
  });
  assert.equal(enterprise.route, 'TRAFFIC_FIRST_PLAYBOOK');
});

test('auditSalesDraftQuality rewards concise clean drafts and flags spam phrasing', () => {
  const good = auditSalesDraftQuality(
    'Free feature for Portronics on BharatBazaro',
    'Hi Portronics team, we curate verified Amazon India deals and buyer guides on BharatBazaro.com. We would love to feature your top 3 speakers and chargers at zero upfront cost, linking directly to your official store. Could you share your current bestsellers or any active promo code?',
  );
  assert.ok(good.score >= 85);

  const spammy = auditSalesDraftQuality(
    'URGENT',
    'BUY NOW!! 100% FREE GUARANTEED ACT NOW!!',
  );
  assert.ok(spammy.score < 65);
  assert.ok(spammy.warnings.length >= 2);
});

test('OpenClaw omnichannel formatter and Cal.com booking URL builder produce valid neutral links', () => {
  const defaults = createDefaultSalesOsStore();
  assert.doesNotMatch(JSON.stringify(defaults), /BharatBazaro|Prasad|bharatbazaro\.com/i);

  const waMsg = buildOmnichannelMessage({
    channel: 'whatsapp',
    lead: sampleLead,
    offer: DEFAULT_SALES_OFFER,
    bookingLink: 'https://cal.com/your-team/15min',
  });
  assert.match(waMsg, /Portronics/);
  assert.doesNotMatch(waMsg, /BharatBazaro|Prasad|Amazon/i);
  const waUrl = buildWhatsAppDeepLink('+91 98765-43210', waMsg);
  assert.ok(waUrl.startsWith('https://wa.me/919876543210?text='));

  const calUrl = buildPersonalizedBookingUrl({
    config: defaults.calConfig,
    lead: sampleLead,
  });
  assert.match(calUrl, /email=partners%40portronics\.com/);
});

test('E2B safe deal sheet sandbox computes pipeline metrics and custom safe math formula', () => {
  const report = runSafeDealSheetSandbox({
    leads: [
      sampleLead,
      { ...sampleLead, id: 'l2', companyName: 'Ambrane', stage: 'won', estimatedValueInr: 40000 },
    ],
    customFormula: 'weighted * 0.12',
  });
  assert.equal(report.rowCount, 2);
  assert.equal(report.totalPipelineValue, 65000);
  assert.equal(report.winRatePct, 50);
  assert.ok(report.customFormulaResult && Number(report.customFormulaResult.replace(/,/g, '')) > 0);
});

test('Lago usage-based billing ledger applies free-tier allowances and computes grand total', () => {
  const store = createDefaultSalesOsStore();
  const inv = computeLagoInvoice(store.lagoConfig, store.lagoEvents);
  // Base 4999 + (28-20)*25 (200) + (12-50->0)*10 (0) + 1*500 (500) = 5699
  assert.equal(inv.baseRetainer, 4999);
  assert.equal(inv.usageSubtotal, 700);
  assert.equal(inv.grandTotal, 5699);
});
