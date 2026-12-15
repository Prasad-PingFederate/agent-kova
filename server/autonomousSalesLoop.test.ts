import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiApp } from './app.ts';
import { clearBrevoInboundQueueForTests } from './autonomousSalesRunner.ts';

async function withTestServer(fn: (baseUrl: string) => Promise<void>) {
  const app = createApiApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('POST /api/sales/mail/test-connection rejects SSRF loopback and metadata hosts', async () => {
  await withTestServer(async (baseUrl) => {
    for (const badHost of ['127.0.0.1', 'localhost', '169.254.169.254', '10.0.0.1']) {
      const res = await fetch(`${baseUrl}/api/sales/mail/test-connection`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customTransport: {
            smtpHost: badHost,
            smtpPort: 587,
            smtpUser: 'user@example.com',
            smtpPass: 'secret',
          },
        }),
      });
      assert.equal(res.status, 400, `Expected 400 for SSRF host ${badHost}`);
      const json = (await res.json()) as { error?: string };
      assert.ok(json.error && json.error.length > 0);
    }
  });
});

test('POST /api/sales/mail/inbound/brevo enforces secret auth and feeds autonomous sales cycle', async () => {
  clearBrevoInboundQueueForTests();
  const prevSecret = process.env.BREVO_INBOUND_SECRET;
  const prevAutoReply = process.env.AUTONOMOUS_AUTO_REPLY;
  delete process.env.BREVO_INBOUND_SECRET;
  process.env.AUTONOMOUS_AUTO_REPLY = 'false';

  try {
    await withTestServer(async (baseUrl) => {
      // 1. Fails closed (503) when BREVO_INBOUND_SECRET is not configured
      const unconfigured = await fetch(`${baseUrl}/api/sales/mail/inbound/brevo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [] }),
      });
      assert.equal(unconfigured.status, 503);

      // 2. Rejects wrong secret with 401
      process.env.BREVO_INBOUND_SECRET = 'test-brevo-inbound-secret-999';
      const badAuth = await fetch(`${baseUrl}/api/sales/mail/inbound/brevo?token=wrong`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [] }),
      });
      assert.equal(badAuth.status, 401);

      // 3. Accepts valid secret and queues inbound D2C reply
      const okRes = await fetch(
        `${baseUrl}/api/sales/mail/inbound/brevo?token=test-brevo-inbound-secret-999`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: [
              {
                Uuid: 'brevo-live-test-1',
                MessageId: '<reply-1@velvetglow.in>',
                From: { Name: 'Neha', Address: 'neha@velvetglow.in' },
                To: [{ Address: 'partnerships@bharatbazaro.com' }],
                Subject: 'Re: Featuring VelvetGlow on BharatBazaro',
                ExtractedMarkdownMessage:
                  'Yes we are happy to partner! Hero link: https://velvetglow.in/p/night-cream and coupon code: VELVET15 with 14% commission.',
                SentAtDate: '2026-06-15T11:00:00Z',
              },
            ],
          }),
        },
      );
      assert.equal(okRes.status, 200);
      const okJson = (await okRes.json()) as { ok?: boolean; accepted?: number; queueSize?: number };
      assert.equal(okJson.ok, true);
      assert.equal(okJson.accepted, 1);
      assert.equal(okJson.queueSize, 1);

      // 4. Autonomous cycle consumes the Brevo webhook message and extracts all D2C assets
      const cycleRes = await fetch(`${baseUrl}/api/sales/autonomous/cycle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          simulationMode: false,
          config: {
            mode: 'auto_draft',
            platformName: 'BharatBazaro',
            platformUrl: 'https://www.bharatbazaro.com',
            senderName: 'Prasad',
          },
        }),
      });
      assert.equal(cycleRes.status, 200);
      const cycleJson = (await cycleRes.json()) as {
        ok?: boolean;
        cycle?: {
          inboxSource: string;
          processedReplies: Array<{
            fromEmail: string;
            classification: {
              intent: string;
              assets: { productUrls: string[]; couponCodes: string[]; commissionRates: string[] };
            };
            replyBody?: string;
          }>;
        };
      };
      assert.equal(cycleJson.ok, true);
      assert.equal(cycleJson.cycle?.inboxSource, 'brevo_webhook');
      assert.equal(cycleJson.cycle?.processedReplies.length, 1);
      const first = cycleJson.cycle?.processedReplies[0];
      assert.equal(first?.fromEmail, 'neha@velvetglow.in');
      assert.equal(first?.classification.intent, 'interested_d2c_partner');
      assert.ok(first?.classification.assets.couponCodes.includes('VELVET15'));
      assert.ok(first?.replyBody?.includes('VELVET15'));
    });
  } finally {
    clearBrevoInboundQueueForTests();
    if (prevSecret === undefined) delete process.env.BREVO_INBOUND_SECRET;
    else process.env.BREVO_INBOUND_SECRET = prevSecret;
    if (prevAutoReply === undefined) delete process.env.AUTONOMOUS_AUTO_REPLY;
    else process.env.AUTONOMOUS_AUTO_REPLY = prevAutoReply;
  }
});

test('POST /api/sales/autonomous/cycle runs complete end-to-end D2C simulation', async () => {
  await withTestServer(async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/sales/autonomous/cycle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        simulationMode: true,
        config: {
          mode: 'auto_draft',
          platformName: 'BharatBazaro',
          platformUrl: 'https://www.bharatbazaro.com',
          senderName: 'Prasad',
          bookingLink: 'https://cal.com/prasad/15min',
          enableAutoFollowUps: true,
        },
      }),
    });
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      ok?: boolean;
      cycle?: {
        scannedInboxCount: number;
        processedReplies: Array<{ classification: { intent: string } }>;
        followUps: Array<{ companyName: string; touchNumber: number }>;
        suppressedEmails: string[];
        importedReferrals: Array<{ email: string }>;
        summary: {
          hotDealsCount: number;
          d2cAssetsExtractedCount: number;
          optOutsSuppressedCount: number;
          referralsImportedCount: number;
          followUpsDraftedCount: number;
        };
      };
    };
    assert.equal(json.ok, true);
    assert.equal(json.cycle?.scannedInboxCount, 4);
    assert.equal(json.cycle?.summary.hotDealsCount, 2);
    assert.ok((json.cycle?.summary.d2cAssetsExtractedCount ?? 0) >= 4);
    assert.equal(json.cycle?.summary.optOutsSuppressedCount, 1);
    assert.ok(json.cycle?.suppressedEmails.includes('ops@legacymart.example'));
    assert.equal(json.cycle?.summary.referralsImportedCount, 1);
    assert.equal(json.cycle?.importedReferrals[0]?.email, 'ananya.sharma@purebrew.in');
    assert.equal(json.cycle?.summary.followUpsDraftedCount, 1);
    assert.equal(json.cycle?.followUps[0]?.touchNumber, 1);
  });
});
