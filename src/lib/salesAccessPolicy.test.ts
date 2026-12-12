import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_OWNER_TESTER_EMAIL,
  evaluateSalesTesterAccess,
  extractBearerToken,
  parseSalesOutboundAccessPolicy,
} from './salesAccessPolicy';

test('parseSalesOutboundAccessPolicy defaults to private testing lock with owner email', () => {
  const policy = parseSalesOutboundAccessPolicy({});
  assert.equal(policy.publicOutboundEnabled, false);
  assert.ok(policy.allowedEmails.includes(DEFAULT_OWNER_TESTER_EMAIL));
});

test('parseSalesOutboundAccessPolicy merges custom tester emails and ignores invalid entries', () => {
  const policy = parseSalesOutboundAccessPolicy({
    SALES_ALLOWED_EMAILS: 'Tester1@Example.com, not-an-email; teammate@company.io',
    SALES_PUBLIC_OUTBOUND_ACCESS: 'false',
  });
  assert.equal(policy.publicOutboundEnabled, false);
  assert.ok(policy.allowedEmails.includes(DEFAULT_OWNER_TESTER_EMAIL));
  assert.ok(policy.allowedEmails.includes('tester1@example.com'));
  assert.ok(policy.allowedEmails.includes('teammate@company.io'));
  assert.equal(policy.allowedEmails.includes('not-an-email'), false);
});

test('evaluateSalesTesterAccess blocks unauthenticated and non-allowlisted callers in testing mode', () => {
  const policy = parseSalesOutboundAccessPolicy({
    SALES_ALLOWED_EMAILS: 'tester@acme.io',
  });

  const anon = evaluateSalesTesterAccess(policy, null);
  assert.equal(anon.allowed, false);
  assert.equal(anon.status, 401);

  const stranger = evaluateSalesTesterAccess(policy, {
    email: 'random@stranger.com',
    emailVerified: true,
  });
  assert.equal(stranger.allowed, false);
  assert.equal(stranger.status, 403);

  const unverified = evaluateSalesTesterAccess(policy, {
    email: DEFAULT_OWNER_TESTER_EMAIL,
    emailVerified: false,
  });
  assert.equal(unverified.allowed, false);
  assert.equal(unverified.status, 403);

  const owner = evaluateSalesTesterAccess(policy, {
    email: DEFAULT_OWNER_TESTER_EMAIL.toUpperCase(),
    emailVerified: true,
  });
  assert.equal(owner.allowed, true);
  assert.equal(owner.status, 200);

  const tester = evaluateSalesTesterAccess(policy, {
    email: 'tester@acme.io',
    emailVerified: true,
  });
  assert.equal(tester.allowed, true);
});

test('evaluateSalesTesterAccess opens access only when SALES_PUBLIC_OUTBOUND_ACCESS is explicitly true', () => {
  const policy = parseSalesOutboundAccessPolicy({
    SALES_PUBLIC_OUTBOUND_ACCESS: 'true',
  });
  assert.equal(policy.publicOutboundEnabled, true);
  assert.equal(evaluateSalesTesterAccess(policy, null).allowed, true);
});

test('extractBearerToken extracts Bearer token safely and rejects short/malformed headers', () => {
  assert.equal(extractBearerToken(undefined), null);
  assert.equal(extractBearerToken('Basic abc123'), null);
  assert.equal(extractBearerToken('Bearer short'), null);
  assert.equal(
    extractBearerToken('Bearer eyJhbGciOiJSUzI1NiIsImtpZCI6IjEyMyJ9.payload.sig'),
    'eyJhbGciOiJSUzI1NiIsImtpZCI6IjEyMyJ9.payload.sig',
  );
});
