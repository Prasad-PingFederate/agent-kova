import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMergedSpfRecord,
  buildProviderEnvSnippet,
  buildRecommendedDmarcRecord,
  CUSTOM_MAIL_PROVIDERS,
  detectInboxProviderFromMx,
  extractValidPublicDomain,
  inferSpfIncludeForMx,
  isDomainAllowedForSenderOverride,
} from './customDomainMail';

test('extractValidPublicDomain accepts custom emails and URLs and rejects private/internal hosts', () => {
  assert.equal(extractValidPublicDomain('partnerships@bharatbazaro.com'), 'bharatbazaro.com');
  assert.equal(extractValidPublicDomain('https://www.acmecorp.in/contact'), 'acmecorp.in');
  assert.equal(extractValidPublicDomain('sales@brand-shop.co.uk'), 'brand-shop.co.uk');

  assert.equal(extractValidPublicDomain('localhost'), null);
  assert.equal(extractValidPublicDomain('admin@server.local'), null);
  assert.equal(extractValidPublicDomain('127.0.0.1'), null);
  assert.equal(extractValidPublicDomain('169.254.169.254'), null);
  assert.equal(extractValidPublicDomain('not a domain'), null);
});

test('detectInboxProviderFromMx and inferSpfIncludeForMx identify major providers accurately', () => {
  const zohoMx = [{ exchange: 'mx.zoho.com', priority: 10 }];
  assert.equal(detectInboxProviderFromMx(zohoMx), 'Zoho Mail (Global .com)');
  assert.equal(inferSpfIncludeForMx(zohoMx), 'include:zoho.com');

  const gwsMx = [{ exchange: 'aspmx.l.google.com', priority: 1 }];
  assert.equal(detectInboxProviderFromMx(gwsMx), 'Google Workspace');
  assert.equal(inferSpfIncludeForMx(gwsMx), 'include:_spf.google.com');

  const m365Mx = [{ exchange: 'acme-com.mail.protection.outlook.com', priority: 0 }];
  assert.equal(detectInboxProviderFromMx(m365Mx), 'Microsoft 365');
  assert.equal(inferSpfIncludeForMx(m365Mx), 'include:spf.protection.outlook.com');
});

test('buildMergedSpfRecord safely merges existing SPF, MX provider, and sending provider without duplicates', () => {
  const merged = buildMergedSpfRecord({
    existingSpf: 'v=spf1 include:zoho.com ~all',
    providerInclude: 'include:spf.brevo.com',
    mxInclude: 'include:zoho.com',
  });
  assert.equal(merged, 'v=spf1 include:zoho.com include:spf.brevo.com ~all');

  const fresh = buildMergedSpfRecord({
    existingSpf: null,
    providerInclude: 'include:spf.brevo.com',
    mxInclude: 'include:_spf.google.com',
  });
  assert.equal(fresh, 'v=spf1 include:_spf.google.com include:spf.brevo.com ~all');
});

test('buildProviderEnvSnippet generates accurate Brevo, Resend, Zoho, and Custom SMTP templates', () => {
  assert.ok(CUSTOM_MAIL_PROVIDERS.length >= 8);

  const brevo = buildProviderEnvSnippet({
    providerId: 'brevo',
    senderName: 'Alex | Acme',
    fromEmail: 'sales@acmecorp.com',
    replyToEmail: '',
  });
  assert.ok(brevo.includes('BREVO_API_KEY='));
  assert.ok(brevo.includes('SMTP_FROM=sales@acmecorp.com'));
  assert.ok(brevo.includes('ALLOWED_SENDER_DOMAINS=acmecorp.com'));

  const zohoIn = buildProviderEnvSnippet({
    providerId: 'zoho_in',
    senderName: 'Riya',
    fromEmail: 'hello@mybrand.in',
    replyToEmail: '',
  });
  assert.ok(zohoIn.includes('SMTP_HOST=smtppro.zoho.in'));
  assert.ok(zohoIn.includes('IMAP_HOST=imappro.zoho.in'));

  const dmarc = buildRecommendedDmarcRecord('acmecorp.com', 'sales@acmecorp.com');
  assert.equal(dmarc, 'v=DMARC1; p=none; rua=mailto:sales@acmecorp.com');
});

test('isDomainAllowedForSenderOverride allows verified aliases and blocks arbitrary spoofing domains', () => {
  assert.equal(
    isDomainAllowedForSenderOverride({
      requestedFromEmail: 'sales@bharatbazaro.com',
      defaultFromEmail: 'partnerships@bharatbazaro.com',
    }),
    true,
  );
  assert.equal(
    isDomainAllowedForSenderOverride({
      requestedFromEmail: 'hello@otherbrand.in',
      defaultFromEmail: 'partnerships@bharatbazaro.com',
      allowedDomainsEnv: 'bharatbazaro.com, otherbrand.in',
    }),
    true,
  );
  assert.equal(
    isDomainAllowedForSenderOverride({
      requestedFromEmail: 'ceo@apple.com',
      defaultFromEmail: 'partnerships@bharatbazaro.com',
      allowedDomainsEnv: 'bharatbazaro.com, otherbrand.in',
    }),
    false,
  );
});
