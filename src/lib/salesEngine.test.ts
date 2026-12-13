import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGmailComposeUrl,
  buildMailtoUrl,
  computePipelineMetrics,
  computeRevenueForecast,
  computeVeteranNextActions,
  discoverContactSubpageUrls,
  escapeCsvCell,
  exportSalesLeadsToCsv,
  extractBusinessEmailsFromHtml,
  extractJsonFromModelText,
  extractSenderEmail,
  formatProposalAsMarkdown,
  INDUSTRY_SALES_PLAYBOOKS,
  matchGmailMessagesToLeads,
  mergeDiscoveredLeads,
  normalizeCallPlaybook,
  normalizeOfferFromSite,
  normalizeOutreachSequence,
  normalizeProposalDoc,
  normalizeQualificationScorecard,
  normalizeReplyAnalysis,
  normalizeSalesDossier,
  parseDealValueEstimate,
  rankGoodDeals,
  validatePublicWebsiteUrl,
} from './salesEngine.ts';
import { formatFirebaseAuthError } from './firebaseAuthErrors.ts';
import { buildRfc2822RawEmail, decodeBase64UrlUtf8 } from './googleWorkspace.ts';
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

test('extractBusinessEmailsFromHtml extracts, decodes Cloudflare cfemail & HTML entities, and filters junk', () => {
  const html = `
    <html>
      <head>
        <script type="application/ld+json">{"@type":"Organization","email":"partnerships@acme.io","supportEmail":"help@acme.io"}</script>
      </head>
      <body>
        <a href="mailto:sales%40acme.io">Talk to Sales</a>
        <span class="__cf_email__" data-cfemail="244d4a424b64454749410a4d4b">protected</span>
        <p>Reach us at hello [at] acme [dot] io or care&#64;acme&#46;io or founder@otheragency.com</p>
        <p>Ignore noreply@acme.io, user@example.com, logo@2x.png, test@shopify.com, and abc@sentry.io</p>
      </body>
    </html>
  `;
  const emails = extractBusinessEmailsFromHtml(html, 'https://acme.io/contact', 'acme.io');
  assert.equal(emails[0]?.email, 'sales@acme.io');
  assert.equal(emails[0]?.sourceType, 'mailto');
  assert.equal(emails[0]?.confidence, 'high');
  assert.ok(emails.some((e) => e.email === 'partnerships@acme.io' && e.sourceType === 'jsonld'));
  assert.ok(emails.some((e) => e.email === 'help@acme.io' && e.sourceType === 'jsonld'));
  assert.ok(emails.some((e) => e.email === 'info@acme.io')); // decoded from data-cfemail
  assert.ok(emails.some((e) => e.email === 'care@acme.io')); // decoded from &#64; / &#46;
  assert.ok(emails.some((e) => e.email === 'hello@acme.io'));
  assert.ok(!emails.some((e) => e.email === 'noreply@acme.io'));
  assert.ok(!emails.some((e) => e.email === 'user@example.com'));
  assert.ok(!emails.some((e) => e.email === 'test@shopify.com'));
  assert.ok(!emails.some((e) => e.email === 'abc@sentry.io'));
});

test('discoverContactSubpageUrls finds same-origin contact/about links and skips product/collection false positives', () => {
  const html = `
    <nav>
      <a href="/pages/contact-us">Contact Sales</a>
      <a href="/about">About Team</a>
      <a href="/collections/intermediate-cabinet">Intermediate Cabinet</a>
      <a href="/products/powermini-20">Power Mini</a>
      <a href="https://evil.com/contact">External</a>
      <a href="javascript:void(0)">JS</a>
    </nav>
  `;
  const urls = discoverContactSubpageUrls(html, 'https://acme.io');
  assert.ok(urls.includes('https://acme.io/pages/contact-us'));
  assert.ok(urls.includes('https://acme.io/about'));
  assert.ok(!urls.some((u) => u.includes('intermediate-cabinet')));
  assert.ok(!urls.some((u) => u.includes('powermini-20')));
  assert.ok(!urls.some((u) => u.includes('evil.com')));
});

test('buildGmailComposeUrl, buildMailtoUrl, and threaded buildRfc2822RawEmail handle headers safely', () => {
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

  const rawEncoded = buildRfc2822RawEmail({
    to: 'buyer@acme.io',
    subject: 'Re: Quick idea',
    body: 'Happy to share a link.',
    inReplyTo: '<msg-123@acme.io>',
  });
  const decoded = decodeBase64UrlUtf8(rawEncoded);
  assert.ok(decoded.includes('In-Reply-To: <msg-123@acme.io>'));
  assert.ok(decoded.includes('References: <msg-123@acme.io>'));
  assert.ok(decoded.includes('To: buyer@acme.io'));
});

test('escapeCsvCell and exportSalesLeadsToCsv neutralize spreadsheet formula injection', () => {
  assert.equal(escapeCsvCell('=HYPERLINK("http://evil")'), `"'=HYPERLINK(""http://evil"")"`);
  const csv = exportSalesLeadsToCsv([
    {
      id: 'l1',
      companyName: '=SUM(A1:A2)',
      websiteUrl: 'https://acme.io',
      industry: 'SaaS',
      location: 'Bengaluru',
      stage: 'researched',
      fitScore: 88,
      contactEmail: 'sales@acme.io',
      buyingSignalSummary: 'Hiring engineers',
      notes: 'Strong fit, follow up Friday',
      outreachSequence: [],
      sources: [],
      dossier: {
        summary: 'Fast growing SaaS',
        howWeHelp: 'Automates their QA pipeline.',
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
  assert.ok(csv.includes('sales@acme.io'));
  assert.ok(csv.includes('Clean API docs'));
});

test('extractJsonFromModelText, normalizeSalesDossier, normalizeOfferFromSite, and normalizeReplyAnalysis parse model JSON', () => {
  const raw = '```json\n{"summary":"B2B payments platform","howWeHelp":"Cuts checkout drop-off by 20%","goodPoints":["Fast API"],"gapsAndCons":["Complex onboarding"],"buyingSignals":["Series B"],"recommendedHook":"Simplify onboarding","objections":[{"objection":"No budget","rebuttal":"ROI in 30 days"}]}\n```';
  const parsed = extractJsonFromModelText(raw);
  const dossier = normalizeSalesDossier(parsed, [{ title: 'Site', uri: 'https://example.com' }]);
  assert.equal(dossier.howWeHelp, 'Cuts checkout drop-off by 20%');
  assert.equal(dossier.goodPoints[0], 'Fast API');

  const offer = normalizeOfferFromSite(
    { productName: 'WidgetFlow', valueProposition: 'Automates ops', bookingLink: 'https://widgetflow.io/demo' },
    'https://widgetflow.io',
  );
  assert.equal(offer.productName, 'WidgetFlow');
  assert.equal(offer.productUrl, 'https://widgetflow.io');

  const reply = normalizeReplyAnalysis({
    intent: 'hot_deal',
    dealTemperature: 'hot',
    confidence: 94,
    summary: 'Buyer asked for pricing and a 15-min call tomorrow.',
    buyerNeeds: ['Pricing tier for 25 seats', 'Quick onboarding call'],
    recommendedStage: 'meeting',
    nextBestAction: 'Send pricing link and calendar times',
    suggestedSubject: 'Re: WidgetFlow for Acme',
    suggestedReplyBody: 'Thanks for replying! Here is our pricing link...',
  });
  assert.equal(reply.intent, 'hot_deal');
  assert.equal(reply.dealTemperature, 'hot');
  assert.equal(reply.recommendedStage, 'meeting');
  assert.equal(reply.buyerNeeds.length, 2);

  const seq = normalizeOutreachSequence({
    sequence: [
      { channel: 'email', label: 'Day 0 Cold Email', dayOffset: 0, subject: 'Quick note', body: 'Hi there!' },
      { channel: 'followup_1', label: 'Day 3 Follow-Up', dayOffset: 3, subject: 'Re: Quick note', body: 'Bumping this up.' },
    ],
  });
  assert.equal(seq.length, 2);
});

test('matchGmailMessagesToLeads links replies to leads, marks stage replied, and rankGoodDeals surfaces hot deals first', () => {
  assert.equal(extractSenderEmail('Priya Nair <priya@acme.io>'), 'priya@acme.io');

  const leads: SalesLead[] = [
    {
      id: 'l1',
      companyName: 'Acme Corp',
      websiteUrl: 'https://acme.io',
      industry: 'SaaS',
      location: 'US',
      stage: 'contacted',
      fitScore: 82,
      contactEmail: 'priya@acme.io',
      buyingSignalSummary: 'Scaling team',
      notes: '',
      outreachSequence: [],
      emailHistory: [],
      lastGmailThreadId: 'th_100',
      sources: [],
      createdAt: '2026-12-10T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
    },
    {
      id: 'l2',
      companyName: 'Beta Tools',
      websiteUrl: 'https://betatools.dev',
      industry: 'DevTools',
      location: 'UK',
      stage: 'new',
      fitScore: 91,
      buyingSignalSummary: 'New launch',
      notes: '',
      outreachSequence: [],
      emailHistory: [],
      sources: [],
      createdAt: '2026-12-10T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
    },
  ];

  const matched = matchGmailMessagesToLeads(
    leads,
    [
      {
        id: 'm_reply_1',
        threadId: 'th_100',
        subject: 'Re: Quick idea for Acme',
        from: 'Priya Nair <priya@acme.io>',
        to: 'me@mysite.com',
        date: '2026-12-11T09:00:00.000Z',
        snippet: 'Interested! Can you send pricing and your site link?',
        bodyText: 'Hi, looks great! Can you send pricing and your site link so we can try it?',
        unread: true,
        isSent: false,
        rfcMessageId: '<reply-1@acme.io>',
      },
    ],
    'me@mysite.com',
  );

  assert.equal(matched.newInboundCount, 1);
  assert.deepEqual(matched.matchedLeadIds, ['l1']);
  const updatedAcme = matched.updatedLeads.find((l) => l.id === 'l1')!;
  assert.equal(updatedAcme.stage, 'replied');
  assert.equal(updatedAcme.hasUnreadReply, true);
  assert.equal(updatedAcme.emailHistory?.length, 1);

  const ranked = rankGoodDeals(matched.updatedLeads);
  assert.equal(ranked[0]?.id, 'l1');

  const merged = mergeDiscoveredLeads(matched.updatedLeads, [
    {
      companyName: 'Acme Duplicate',
      websiteUrl: 'https://www.acme.io/',
      industry: 'SaaS',
      location: 'US',
      fitScore: 95,
      buyingSignalSummary: 'Duplicate',
      sources: [],
    },
  ]);
  assert.equal(merged.addedCount, 0);

  const metrics = computePipelineMetrics(matched.updatedLeads);
  assert.equal(metrics.replied, 1);
  assert.equal(metrics.emailsFound, 1);
});

test('INDUSTRY_SALES_PLAYBOOKS covers multi-industry verticals with personas and search templates', () => {
  assert.ok(INDUSTRY_SALES_PLAYBOOKS.length >= 10);
  const verticals = INDUSTRY_SALES_PLAYBOOKS.filter((p) => p.id !== 'any');
  assert.ok(verticals.some((p) => p.id === 'healthcare'));
  assert.ok(verticals.some((p) => p.id === 'manufacturing'));
  assert.ok(verticals.some((p) => p.id === 'realestate'));
  for (const v of verticals) {
    assert.ok(v.targetPersonas.length > 5);
    assert.ok(v.buyingTriggers.length > 5);
    assert.ok(v.searchTemplate.length > 10);
  }
});

test('parseDealValueEstimate and computeRevenueForecast calculate weighted pipeline and closed won revenue', () => {
  assert.deepEqual(parseDealValueEstimate('$2,500/mo'), { amount: 2500, currency: '$' });
  assert.deepEqual(parseDealValueEstimate('15k/yr'), { amount: 15000, currency: '$' });
  assert.deepEqual(parseDealValueEstimate('$500-$1,500'), { amount: 1000, currency: '$' });
  assert.deepEqual(parseDealValueEstimate('₹45,000'), { amount: 45000, currency: '₹' });
  assert.deepEqual(parseDealValueEstimate(''), { amount: 0, currency: '$' });

  const baseLead = {
    websiteUrl: 'https://example-client.com',
    industry: 'Healthcare',
    location: 'US',
    fitScore: 85,
    buyingSignalSummary: 'Scaling clinics',
    notes: '',
    outreachSequence: [],
    sources: [],
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  };
  const forecast = computeRevenueForecast([
    { ...baseLead, id: '1', companyName: 'Clinic A', stage: 'meeting', estimatedDealValue: '$10,000' },
    { ...baseLead, id: '2', companyName: 'Clinic B', stage: 'won', estimatedDealValue: '$4,000' },
    { ...baseLead, id: '3', companyName: 'Clinic C', stage: 'lost', estimatedDealValue: '$50,000' },
  ]);
  assert.equal(forecast.pricedDealCount, 2);
  assert.equal(forecast.totalPipelineValue, 10000);
  assert.equal(forecast.closedWonValue, 4000);
  // meeting (60% of 10k = 6000) + won (100% of 4k = 4000) = 10000
  assert.equal(forecast.weightedForecastValue, 10000);
  assert.equal(forecast.currency, '$');
});

test('computeVeteranNextActions prioritizes urgent buyer replies and meetings without proposals first', () => {
  const baseLead = {
    websiteUrl: 'https://example-client.com',
    industry: 'Manufacturing',
    location: 'US',
    fitScore: 80,
    buyingSignalSummary: 'Expanding plant',
    notes: '',
    outreachSequence: [],
    sources: [],
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  };
  const actions = computeVeteranNextActions(
    [
      { ...baseLead, id: 'no_email', companyName: 'Missing Email Co', stage: 'new' },
      {
        ...baseLead,
        id: 'overdue',
        companyName: 'Overdue Co',
        stage: 'contacted',
        contactEmail: 'ops@overdue.com',
        nextFollowUpDate: '2026-12-09',
      },
      {
        ...baseLead,
        id: 'meeting_no_prop',
        companyName: 'Meeting Co',
        stage: 'meeting',
        contactEmail: 'ceo@meeting.com',
      },
      {
        ...baseLead,
        id: 'hot_reply',
        companyName: 'Hot Reply Co',
        stage: 'replied',
        contactEmail: 'vp@hotreply.com',
        hasUnreadReply: true,
      },
      { ...baseLead, id: 'won_co', companyName: 'Won Co', stage: 'won' },
    ],
    '2026-12-11',
  );
  assert.equal(actions.length, 4);
  assert.equal(actions[0]?.priority, 'urgent');
  assert.ok(actions.slice(0, 2).some((a) => a.leadId === 'hot_reply' && a.targetTab === 'replies'));
  assert.ok(actions.slice(0, 2).some((a) => a.leadId === 'meeting_no_prop' && a.targetTab === 'closing'));
  assert.ok(actions.some((a) => a.leadId === 'overdue' && a.priority === 'high'));
  assert.ok(!actions.some((a) => a.leadId === 'won_co'));
});

test('normalizeQualificationScorecard, normalizeProposalDoc, normalizeCallPlaybook, and formatProposalAsMarkdown', () => {
  const qual = normalizeQualificationScorecard({
    overallScore: 84,
    verdict: 'pursue_now',
    painAndNeed: 'Manual dispatch costing 20 hrs/wk',
    economicBuyer: 'VP Operations',
    budgetAndRoi: 'Payback in 45 days',
    timelineAndUrgency: 'Q1 rollout',
    championPath: 'Ops Manager',
    competitiveLandscape: 'Spreadsheets',
    riskFlags: ['Needs IT security review'],
    recommendedClosingMove: 'Book 15-min diagnostic with VP Ops',
  });
  assert.equal(qual.overallScore, 84);
  assert.equal(qual.verdict, 'pursue_now');
  assert.equal(qual.riskFlags.length, 1);

  const proposal = normalizeProposalDoc(
    {
      title: 'Freight Automation Proposal for Apex Logistics',
      executiveSummary: 'Cuts dispatch time by 60%.',
      costOfInaction: 'Losing $8k/mo in manual errors.',
      proposedSolution: 'Deploy automated dispatch workflows.',
      pricingOptions: [
        { tierName: 'Pilot', price: '$1,500/mo', deliverables: ['1 depot', 'Onboarding'] },
        { tierName: 'Growth', price: '$3,500/mo', deliverables: ['5 depots', 'ERP sync'] },
      ],
      expectedRoi: '3.4x ROI in 90 days',
      implementationTimeline: 'Week 1 Setup -> Week 2 Live',
      mutualActionPlan: [
        { step: 'Security checklist sign-off', owner: 'Buyer', targetWindow: 'Week 1', completed: false },
        { step: 'Sandbox provisioning', owner: 'Seller', targetWindow: 'Week 1', completed: true },
      ],
      negotiationGuardrails: ['Never discount without 12-month commitment'],
      closingEmailSubject: 'Proposal & rollout plan for Apex Logistics',
      closingEmailBody: 'Hi team, attached is our proposal...',
    },
    'Apex Logistics',
  );
  assert.equal(proposal.pricingOptions.length, 2);
  assert.equal(proposal.mutualActionPlan.length, 2);
  const md = formatProposalAsMarkdown(proposal, 'Apex Logistics');
  assert.ok(md.includes('# Freight Automation Proposal for Apex Logistics'));
  assert.ok(md.includes('### Pilot — $1,500/mo'));
  assert.ok(md.includes('- [x] **Week 1** (Seller): Sandbox provisioning'));

  const call = normalizeCallPlaybook({
    callObjective: 'Quantify dispatch bottleneck',
    permissionOpener: 'Do you have 2 minutes?',
    discoveryQuestions: ['How many hours go into manual dispatch?'],
    valueProofPoints: ['Similar 3PL cut errors by 70%'],
    demoTalkTrack: ['Show live route automation'],
    trialCloseQuestions: ['If this saves 15 hrs/wk, would you pilot in January?'],
    nextStepLockIn: 'Schedule 20-min review with CFO next Tuesday',
  });
  assert.equal(call.discoveryQuestions.length, 1);
  assert.equal(call.demoTalkTrack.length, 1);
});

test('formatFirebaseAuthError produces actionable console link and domain list for auth/unauthorized-domain', () => {
  const err = Object.assign(new Error('Firebase: Error (auth/unauthorized-domain).'), {
    code: 'auth/unauthorized-domain',
  });
  const formatted = formatFirebaseAuthError(err, 'gen-lang-client-0149799703', 'www.agentkova.com');
  assert.equal(formatted.isUnauthorizedDomain, true);
  assert.equal(formatted.hostname, 'www.agentkova.com');
  assert.equal(
    formatted.consoleUrl,
    'https://console.firebase.google.com/project/gen-lang-client-0149799703/authentication/settings',
  );
  assert.ok(formatted.message.includes('www.agentkova.com and agentkova.com'));

  const closed = formatFirebaseAuthError({ code: 'auth/popup-closed-by-user' }, 'gen-lang-client-0149799703');
  assert.equal(closed.isUnauthorizedDomain, false);
  assert.ok(closed.message.includes('closed'));
});

