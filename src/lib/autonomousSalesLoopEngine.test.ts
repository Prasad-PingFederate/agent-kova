import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAutonomousFollowUpReply,
  buildScheduledFollowUpEmail,
  buildSimulatedInboundReplies,
  classifyInboundSalesReply,
  extractD2CDealAssets,
  isPrivateIpAddress,
  normalizeBrevoInboundWebhookPayload,
  selectLeadsDueForFollowUp,
  validateSafeMailHost,
} from './autonomousSalesLoopEngine.ts';
import type { SalesLead } from './types.ts';

test('validateSafeMailHost allows public Brevo & Zoho hosts and rejects SSRF targets', () => {
  assert.deepEqual(validateSafeMailHost('smtppro.zoho.in'), { ok: true, host: 'smtppro.zoho.in' });
  assert.deepEqual(validateSafeMailHost('imappro.zoho.com'), { ok: true, host: 'imappro.zoho.com' });
  assert.deepEqual(validateSafeMailHost('smtp-relay.brevo.com'), {
    ok: true,
    host: 'smtp-relay.brevo.com',
  });

  for (const bad of [
    '127.0.0.1',
    'localhost',
    '169.254.169.254',
    '10.0.0.5',
    '192.168.1.1',
    '::1',
    'smtp.internal',
    'mail.local',
    'http://smtp.zoho.com',
    'smtp.zoho.com:465',
    '',
  ]) {
    const res = validateSafeMailHost(bad);
    assert.equal(res.ok, false, `Expected ${bad} to be rejected`);
  }

  assert.equal(isPrivateIpAddress('127.0.0.1'), true);
  assert.equal(isPrivateIpAddress('169.254.169.254'), true);
  assert.equal(isPrivateIpAddress('10.20.30.40'), true);
  assert.equal(isPrivateIpAddress('172.16.0.1'), true);
  assert.equal(isPrivateIpAddress('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateIpAddress('136.143.188.12'), false);
});

test('extractD2CDealAssets extracts product URLs, coupon codes, commission %, and referral emails', () => {
  const assets = extractD2CDealAssets({
    senderEmail: 'meera@auraskin.in',
    ownEmail: 'partnerships@bharatbazaro.com',
    bodyText: [
      'Happy to partner! Here are our hero products:',
      'https://auraskin.in/products/vitamin-c-serum and https://www.amazon.in/dp/B0TEST1234',
      'Exclusive coupon code: BHARAT20 and we offer 12% commission on every order.',
      'Looping in our affiliate lead priya@auraskin.in as well.',
      'Can we connect tomorrow at 4pm IST?',
    ].join('\n'),
  });

  assert.equal(assets.productUrls.length, 2);
  assert.ok(assets.productUrls.includes('https://auraskin.in/products/vitamin-c-serum'));
  assert.ok(assets.couponCodes.includes('BHARAT20'));
  assert.ok(assets.commissionRates.some((c) => /12%\s*commission/i.test(c)));
  assert.deepEqual(assets.referralEmails, ['priya@auraskin.in']);
  assert.ok(assets.proposedMeetingTimes.length >= 1);
});

test('classifyInboundSalesReply accurately routes D2C partner, meeting, referral, opt-out, OOO, and bounce', () => {
  const d2c = classifyInboundSalesReply({
    from: 'Meera <partnerships@auraskin.in>',
    subject: 'Re: Featuring AuraSkin on BharatBazaro',
    bodyText:
      'Yes, we would love to partner! Listing URL: https://auraskin.in/p/serum, coupon code: SAVE20, 15% affiliate margin.',
  });
  assert.equal(d2c.intent, 'interested_d2c_partner');
  assert.equal(d2c.dealTemperature, 'hot');
  assert.equal(d2c.recommendedStage, 'won');
  assert.equal(d2c.shouldSuppress, false);
  assert.ok(d2c.assets.couponCodes.includes('SAVE20'));

  const meeting = classifyInboundSalesReply({
    from: 'Rohan <rohan@voltedge.co>',
    subject: 'Re: VoltEdge Audio',
    bodyText: 'Sounds relevant — can we jump on a quick call tomorrow at 3pm IST? Send your calendar link.',
  });
  assert.equal(meeting.intent, 'meeting_requested');
  assert.equal(meeting.recommendedStage, 'meeting');

  const referral = classifyInboundSalesReply({
    from: 'Vikram <vikram@purebrew.in>',
    subject: 'Re: PureBrew',
    bodyText: 'Please reach out to ananya@purebrew.in who handles partnerships for us.',
  });
  assert.equal(referral.intent, 'referral_forwarded');
  assert.deepEqual(referral.assets.referralEmails, ['ananya@purebrew.in']);

  const optout = classifyInboundSalesReply({
    from: 'ops@brand.com',
    subject: 'Re: Partnership',
    bodyText: 'No thanks, please unsubscribe and remove me from your list.',
  });
  assert.equal(optout.intent, 'not_interested_optout');
  assert.equal(optout.shouldSuppress, true);
  assert.equal(optout.recommendedStage, 'lost');

  const ooo = classifyInboundSalesReply({
    from: 'founder@brand.com',
    subject: 'Automatic reply: Out of Office',
    bodyText: 'I am currently out of the office on vacation with limited access to email.',
  });
  assert.equal(ooo.intent, 'out_of_office');
  assert.equal(ooo.shouldSuppress, false);
  assert.equal(ooo.shouldPauseFollowUps, true);

  const bounce = classifyInboundSalesReply({
    from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>',
    subject: 'Delivery Status Notification (Failure)',
    bodyText: '550 5.1.1 Address not found',
  });
  assert.equal(bounce.intent, 'bounce');
  assert.equal(bounce.shouldSuppress, true);
});

test('buildAutonomousFollowUpReply confirms D2C assets and refuses to reply to opt-outs', () => {
  const d2cClass = classifyInboundSalesReply({
    from: 'meera@auraskin.in',
    subject: 'Partnership with AuraSkin',
    bodyText: 'Love to partner! Product: https://auraskin.in/glow coupon code: GLOW25, 10% commission.',
  });
  const reply = buildAutonomousFollowUpReply({
    companyName: 'AuraSkin',
    contactName: 'Meera Nair',
    originalSubject: 'Partnership with AuraSkin',
    classification: d2cClass,
    config: {
      platformName: 'BharatBazaro',
      platformUrl: 'https://www.bharatbazaro.com',
      senderName: 'Prasad',
      senderRole: 'Founder, BharatBazaro.com',
      bookingLink: 'https://cal.com/prasad/15min',
      valueProposition: 'Zero upfront fee curated D2C discovery.',
    },
  });
  assert.equal(reply.shouldReply, true);
  assert.match(reply.subject, /^Re: Partnership with AuraSkin/);
  assert.match(reply.body, /GLOW25/);
  assert.match(reply.body, /https:\/\/auraskin\.in\/glow/);
  assert.match(reply.body, /cal\.com\/prasad\/15min/);

  const optOutClass = classifyInboundSalesReply({
    from: 'x@y.com',
    subject: 'Re: Hi',
    bodyText: 'Please unsubscribe me.',
  });
  const optReply = buildAutonomousFollowUpReply({
    companyName: 'Brand',
    originalSubject: 'Hi',
    classification: optOutClass,
    config: {
      platformName: 'Agent Kova',
      platformUrl: 'https://agentkova.com',
      senderName: 'Alex',
      senderRole: 'Founder',
      bookingLink: '',
      valueProposition: '',
    },
  });
  assert.equal(optReply.shouldReply, false);
});

test('selectLeadsDueForFollowUp enforces Day-3/Day-7 cadence and skips replied/suppressed/maxed leads', () => {
  const now = Date.parse('2026-06-15T12:00:00Z');
  const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();

  const baseLead = (overrides: Partial<SalesLead>): SalesLead => ({
    id: 'l1',
    companyName: 'Acme',
    websiteUrl: 'https://acme.com',
    industry: 'D2C',
    location: 'India',
    stage: 'contacted',
    fitScore: 85,
    contactEmail: 'hello@acme.com',
    buyingSignalSummary: 'Active',
    notes: '',
    outreachSequence: [],
    sources: [],
    createdAt: daysAgo(10),
    updatedAt: daysAgo(4),
    ...overrides,
  });

  const leads: SalesLead[] = [
    // Due for follow-up #1 (4 days ago, 1 outbound)
    baseLead({
      id: 'due_1',
      companyName: 'Due Brand',
      contactEmail: 'team@duebrand.com',
      emailHistory: [
        {
          id: 'm1',
          direction: 'outbound',
          from: 'me@site.com',
          to: 'team@duebrand.com',
          subject: 'Feature Due Brand',
          body: 'Hi',
          snippet: 'Hi',
          timestamp: daysAgo(4),
        },
      ],
    }),
    // Too recent (1 day ago)
    baseLead({
      id: 'too_recent',
      companyName: 'Fresh Brand',
      contactEmail: 'team@fresh.com',
      emailHistory: [
        {
          id: 'm2',
          direction: 'outbound',
          from: 'me@site.com',
          to: 'team@fresh.com',
          subject: 'Hi',
          body: 'Hi',
          snippet: 'Hi',
          timestamp: daysAgo(1),
        },
      ],
    }),
    // Already replied — must skip
    baseLead({
      id: 'replied_lead',
      companyName: 'Replied Brand',
      contactEmail: 'team@replied.com',
      emailHistory: [
        {
          id: 'm3',
          direction: 'outbound',
          from: 'me@site.com',
          to: 'team@replied.com',
          subject: 'Hi',
          body: 'Hi',
          snippet: 'Hi',
          timestamp: daysAgo(6),
        },
        {
          id: 'm4',
          direction: 'inbound',
          from: 'team@replied.com',
          to: 'me@site.com',
          subject: 'Re: Hi',
          body: 'Thanks',
          snippet: 'Thanks',
          timestamp: daysAgo(5),
        },
      ],
    }),
    // Suppressed opt-out — must skip
    baseLead({
      id: 'suppressed_lead',
      companyName: 'OptOut Brand',
      contactEmail: 'stop@optout.com',
      emailHistory: [
        {
          id: 'm5',
          direction: 'outbound',
          from: 'me@site.com',
          to: 'stop@optout.com',
          subject: 'Hi',
          body: 'Hi',
          snippet: 'Hi',
          timestamp: daysAgo(8),
        },
      ],
    }),
  ];

  const due = selectLeadsDueForFollowUp({
    leads,
    suppressedEmails: new Set(['stop@optout.com']),
    config: {
      firstFollowUpDelayDays: 3,
      secondFollowUpDelayDays: 7,
      maxFollowUpsPerLead: 2,
      maxFollowUpsPerCycle: 10,
    },
    nowMs: now,
  });

  assert.equal(due.length, 1);
  assert.equal(due[0].lead.id, 'due_1');
  assert.equal(due[0].touchNumber, 1);

  const followEmail = buildScheduledFollowUpEmail({
    due: due[0],
    config: {
      platformName: 'BharatBazaro',
      platformUrl: 'https://www.bharatbazaro.com',
      senderName: 'Prasad',
      senderRole: 'Founder',
      bookingLink: '',
      valueProposition: 'Zero upfront cost.',
    },
  });
  assert.equal(followEmail.subject, 'Re: Feature Due Brand');
  assert.match(followEmail.body, /Due Brand/);
});

test('normalizeBrevoInboundWebhookPayload parses Brevo items and simulation replies build cleanly', () => {
  const normalized = normalizeBrevoInboundWebhookPayload({
    items: [
      {
        Uuid: 'abc-123',
        MessageId: '<msg-99@d2cbrand.in>',
        InReplyTo: '<orig-1@bharatbazaro.com>',
        From: { Name: 'Kiran', Address: 'kiran@d2cbrand.in' },
        To: [{ Address: 'partnerships@bharatbazaro.com' }],
        Subject: 'Re: Partnership',
        ExtractedMarkdownMessage: 'Count us in! Coupon code: KIRAN15',
        SentAtDate: '2026-06-15T10:00:00Z',
      },
    ],
  });
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].from, 'Kiran <kiran@d2cbrand.in>');
  assert.equal(normalized[0].to, 'partnerships@bharatbazaro.com');
  assert.match(normalized[0].bodyText, /KIRAN15/);

  const sim = buildSimulatedInboundReplies({ productName: 'CloudPulse' });
  assert.equal(sim.length, 4);
  assert.match(sim[0].subject, /CloudPulse/);
});
