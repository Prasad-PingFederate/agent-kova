import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCallLinkEmailInviteSnippet,
  describeActiveMailSender,
  extractPlainTextFromRawEmail,
  formatSenderHeader,
  parseSafePort,
  sanitizeHeaderValue,
  validateOutboundMailPayload,
} from './salesMailEngine';

test('sanitizeHeaderValue strips CRLF and NUL characters to prevent header injection', () => {
  const cleaned = sanitizeHeaderValue('Hello\r\nBcc: attacker@evil.com\nSubject: Hijack\0');
  assert.equal(cleaned.includes('\r'), false);
  assert.equal(cleaned.includes('\n'), false);
  assert.equal(cleaned.includes('\0'), false);
  assert.equal(cleaned, 'Hello Bcc: attacker@evil.com Subject: Hijack');
});

test('validateOutboundMailPayload validates recipient, subject, and body cleanly', () => {
  const ok = validateOutboundMailPayload({
    to: 'founder@acme.io',
    subject: 'Quick idea for Acme\r\n',
    body: 'Hi team, here is how we help.',
    senderName: 'Alex',
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.to, 'founder@acme.io');
    assert.equal(ok.subject, 'Quick idea for Acme');
  }

  assert.equal(validateOutboundMailPayload({ to: 'bad-email', subject: 'Hi', body: 'Body' }).ok, false);
  assert.equal(validateOutboundMailPayload({ to: 'a@b.com', subject: '  ', body: 'Body' }).ok, false);
  assert.equal(validateOutboundMailPayload({ to: 'a@b.com', subject: 'Hi', body: '' }).ok, false);
});

test('parseSafePort clamps invalid ports to fallback', () => {
  assert.equal(parseSafePort('587', 465), 587);
  assert.equal(parseSafePort('99999', 587), 587);
  assert.equal(parseSafePort('abc', 993), 993);
});

test('formatSenderHeader safely formats display name and email', () => {
  assert.equal(formatSenderHeader('sales@agentkova.com', 'Alex "Sales" <VP>'), '"Alex Sales VP" <sales@agentkova.com>');
  assert.equal(formatSenderHeader('sales@agentkova.com'), 'sales@agentkova.com');
});

test('extractPlainTextFromRawEmail parses multipart and quoted-printable text', () => {
  const raw = [
    'From: buyer@acme.io',
    'Subject: Re: Proposal',
    'Content-Type: multipart/alternative; boundary="bnd123"',
    '',
    '--bnd123',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Hi Alex,=0D=0AWe are ready to schedule a demo on Thursday at 2 PM.',
    '--bnd123--',
  ].join('\r\n');

  const text = extractPlainTextFromRawEmail(raw);
  assert.ok(text.includes('schedule a demo on Thursday at 2 PM'));
});

test('buildCallLinkEmailInviteSnippet includes shareable WebRTC call URL', () => {
  const snippet = buildCallLinkEmailInviteSnippet({
    callUrl: 'https://www.agentkova.com/call/abc123',
    productName: 'Agent Kova',
    companyName: 'Acme Corp',
  });
  assert.ok(snippet.includes('https://www.agentkova.com/call/abc123'));
  assert.ok(snippet.includes('Acme Corp'));
});

test('describeActiveMailSender prioritizes custom domain email when configured and supports switching', () => {
  const brevoStatus = {
    configured: true,
    provider: 'brevo' as const,
    providerLabel: 'Brevo API (300/day Free)',
    fromAddress: 'partnerships@bharatbazaro.com',
    imapConfigured: false,
    imapHostLabel: null,
  };

  const custom = describeActiveMailSender({
    mailStatus: brevoStatus,
    mailTransport: 'server_smtp',
    gmailConnected: false,
    userEmail: 'prasadpc2512@gmail.com',
  });
  assert.equal(custom.mode, 'custom_domain');
  assert.equal(custom.shortLabel, 'partnerships@bharatbazaro.com');
  assert.equal(custom.isReady, true);

  const switchedToGmail = describeActiveMailSender({
    mailStatus: brevoStatus,
    mailTransport: 'gmail',
    gmailConnected: true,
    userEmail: 'prasadpc2512@gmail.com',
  });
  assert.equal(switchedToGmail.mode, 'gmail');
  assert.equal(switchedToGmail.shortLabel, 'prasadpc2512@gmail.com');

  const unconfigured = describeActiveMailSender({
    mailStatus: null,
    mailTransport: 'server_smtp',
    gmailConnected: false,
  });
  assert.equal(unconfigured.mode, 'none');
  assert.equal(unconfigured.shortLabel, 'Custom Email');
  assert.equal(unconfigured.isReady, false);
});

