import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import WebSocket from 'ws';
import { createApiApp } from './app';
import { runDailySellerAutopilotBatch } from './salesAutopilotRunner';
import { formatBrevoApiError, sendSalesServerEmail } from './salesMailer';
import { BHARATBAZARO_PARTNERSHIP_PRESET } from '../src/lib/salesAutopilotEngine';

test('formatBrevoApiError explains how to disable Brevo Authorized IPs blocking for Vercel', () => {
  const formatted = formatBrevoApiError(
    'We have detected you are using an unrecognised IP address 3.230.150.192. https://app.brevo.com/security/authorised_ips',
    401,
  );
  assert.match(formatted, /Deactivate blocking/i);
  assert.match(formatted, /app\.brevo\.com\/security\/authorised_ips/i);
});
import { attachSalesVoiceWebSocket, createShareableCallRoom } from './salesVoiceGateway';

function startLocalSmtpSimulator(): Promise<{
  port: number;
  received: { mailFrom: string; rcptTo: string; data: string };
  close: () => Promise<void>;
}> {
  return new Promise((resolve) => {
    const received = { mailFrom: '', rcptTo: '', data: '' };
    const server = net.createServer((socket) => {
      let inData = false;
      let buffer = '';
      socket.write('220 localhost ESMTP LocalSimulator\r\n');

      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        while (true) {
          if (inData) {
            const endIdx = buffer.indexOf('\r\n.\r\n');
            if (endIdx === -1) break;
            received.data += buffer.slice(0, endIdx);
            buffer = buffer.slice(endIdx + 5);
            inData = false;
            socket.write('250 2.0.0 OK queued as local-sim-001\r\n');
            continue;
          }
          const lineEnd = buffer.indexOf('\r\n');
          if (lineEnd === -1) break;
          const line = buffer.slice(0, lineEnd);
          buffer = buffer.slice(lineEnd + 2);
          const upper = line.toUpperCase();

          if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
            socket.write('250-localhost\r\n250 AUTH PLAIN LOGIN\r\n');
          } else if (upper.startsWith('AUTH PLAIN')) {
            socket.write('235 2.7.0 Authentication successful\r\n');
          } else if (upper.startsWith('AUTH LOGIN')) {
            socket.write('334 VXNlcm5hbWU6\r\n');
          } else if (upper.startsWith('MAIL FROM:')) {
            received.mailFrom = line.slice(10).trim();
            socket.write('250 2.1.0 OK\r\n');
          } else if (upper.startsWith('RCPT TO:')) {
            received.rcptTo = line.slice(8).trim();
            socket.write('250 2.1.5 OK\r\n');
          } else if (upper === 'DATA') {
            inData = true;
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
          } else if (upper === 'QUIT') {
            socket.write('221 2.0.0 Bye\r\n');
            socket.end();
          } else {
            socket.write('250 OK\r\n');
          }
        }
      });
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({
        port,
        received,
        close: () => new Promise<void>((res) => server.close(() => res())),
      });
    });
  });
}

function waitForWsMessage(ws: WebSocket): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket message timeout')), 4000);
    ws.once('message', (data) => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(data.toString()) as Record<string, unknown>);
      } catch (err) {
        reject(err);
      }
    });
    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

test('Local SMTP Simulator: Nodemailer delivers outbound sales email end-to-end', async () => {
  const smtp = await startLocalSmtpSimulator();
  const prevEnv = {
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
    SMTP_FROM: process.env.SMTP_FROM,
  };

  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(smtp.port);
  process.env.SMTP_USER = 'founder@agentkova.com';
  process.env.SMTP_PASS = 'local-sim-app-pass';
  process.env.SMTP_FROM = 'founder@agentkova.com';

  try {
    const result = await sendSalesServerEmail({
      to: 'buyer@northstarlogistics.io',
      subject: 'Quick browser call link — Agent Kova',
      body: 'Join our free browser voice line: http://localhost:3000/call/demoRoom123',
      senderName: 'Prasad',
    });

    assert.match(result.provider, /^SMTP/i);
    assert.ok(result.id.length > 0);
    assert.ok(smtp.received.mailFrom.includes('founder@agentkova.com'));
    assert.ok(smtp.received.rcptTo.includes('buyer@northstarlogistics.io'));
    assert.match(smtp.received.data, /Quick[_ ]browser[_ ]call[_ ]link/);
    assert.ok(smtp.received.data.includes('/call/demoRoom123'));
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await smtp.close();
  }
});

test('Local Server Simulator: Private testing lock blocks anonymous/forged callers and allows P2P WebRTC room signaling', async () => {
  const prevPublic = process.env.SALES_PUBLIC_OUTBOUND_ACCESS;
  delete process.env.SALES_PUBLIC_OUTBOUND_ACCESS;

  const app = createApiApp();
  const httpServer = http.createServer(app);
  attachSalesVoiceWebSocket(httpServer);

  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Status endpoints report testingLockActive without leaking any allowlist emails
    const voiceStatusRes = await fetch(`${baseUrl}/api/sales/voice/status`);
    const voiceStatusText = await voiceStatusRes.text();
    const voiceStatus = JSON.parse(voiceStatusText) as Record<string, unknown>;
    assert.equal(voiceStatus.testingLockActive, true);
    assert.equal(voiceStatus.callerAuthorized, false);
    assert.equal(voiceStatusText.includes('@'), false);

    const mailStatusRes = await fetch(`${baseUrl}/api/sales/mail/status`);
    const mailStatusText = await mailStatusRes.text();
    const mailStatus = JSON.parse(mailStatusText) as Record<string, unknown>;
    assert.equal(mailStatus.testingLockActive, true);
    assert.equal(mailStatus.callerAuthorized, false);
    assert.equal(mailStatus.configured, false);
    assert.equal(mailStatus.fromAddress, null);
    assert.equal(mailStatusText.includes('@'), false);

    const autopilotStatusRes = await fetch(`${baseUrl}/api/sales/autopilot/status`);
    const autopilotStatusText = await autopilotStatusRes.text();
    const autopilotStatus = JSON.parse(autopilotStatusText) as Record<string, unknown>;
    assert.equal(autopilotStatus.callerAuthorized, false);
    assert.equal(autopilotStatus.mailConfigured, false);
    assert.equal(autopilotStatus.mailFromAddress, null);
    assert.equal(autopilotStatusText.includes('@'), false);

    // 2. Anonymous & forged Bearer calls to paid calling, SMTP, IMAP, room creation, and voice turn must be blocked (HTTP 401)
    const protectedEndpoints = [
      { path: '/api/sales/voice/pstn-dial', body: { toPhone: '+14155550199', provider: 'telnyx' } },
      { path: '/api/sales/mail/send', body: { to: 'a@b.com', subject: 'Test', body: 'Hello' } },
      { path: '/api/sales/mail/sync-replies', body: { maxMessages: 5 } },
      { path: '/api/sales/voice/rooms', body: { missionId: 'cold_outreach' } },
      { path: '/api/sales/voice/turn', body: { mode: 'agent_call', userText: 'Hello' } },
    ];

    for (const ep of protectedEndpoints) {
      const anonRes = await fetch(`${baseUrl}${ep.path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ep.body),
      });
      assert.equal(anonRes.status, 401, `${ep.path} must block anonymous callers with 401`);

      const forgedRes = await fetch(`${baseUrl}${ep.path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer eyJhbGciOiJub25lIn0.eyJlbWFpbCI6InByYXNhZHBjMjUxMkBnbWFpbC5jb20ifQ.fake',
        },
        body: JSON.stringify(ep.body),
      });
      assert.equal(forgedRes.status, 401, `${ep.path} must reject forged JWTs with 401`);
    }

    // Tampered roomId on /api/sales/voice/turn must be rejected with 404
    const badRoomTurn = await fetch(`${baseUrl}/api/sales/voice/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: 'r1.ZmFrZQ.badSig123456', userText: 'Hi' }),
    });
    assert.equal(badRoomTurn.status, 404);

    // Verify websocketSupported reflects runtime capability (true on Node, false on Vercel)
    assert.equal(voiceStatus.websocketSupported, true);
    const prevVercel = process.env.VERCEL;
    process.env.VERCEL = '1';
    try {
      const vercelStatusRes = await fetch(`${baseUrl}/api/sales/voice/status`);
      const vercelStatus = (await vercelStatusRes.json()) as Record<string, unknown>;
      assert.equal(vercelStatus.websocketSupported, false);
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
    }

    // 3. Direct Live AI WebSocket without a roomId or verified token must be rejected
    const liveWs = new WebSocket(`ws://127.0.0.1:${port}/api/sales/voice/live`);
    await new Promise<void>((res, rej) => {
      liveWs.once('open', () => res());
      liveWs.once('error', rej);
    });
    const liveErrPromise = waitForWsMessage(liveWs);
    liveWs.send(JSON.stringify({ type: 'start', mode: 'agent_call' }));
    const liveErr = await liveErrPromise;
    assert.equal(liveErr.type, 'error');
    assert.match(String(liveErr.message), /testing lock/i);
    liveWs.close();

    // 4. Local WebRTC 2-Peer Signaling + Stateless Signed Room Simulator (Vercel + Cloud Run)
    const room = createShareableCallRoom({
      offer: {
        productName: 'Agent Kova',
        productUrl: 'https://www.agentkova.com',
        valueProposition: 'Autonomous sales execution',
        targetIcp: 'B2B Ops',
        geography: 'Global',
        pricePoint: '$99/mo',
        senderName: 'Prasad',
        senderRole: 'Founder',
        bookingLink: 'https://cal.com/agentkova',
      },
      lead: { companyName: 'Northstar Logistics' },
    });
    assert.ok(room.roomId.startsWith('r1.'), 'Shareable roomId must be HMAC-signed for serverless compatibility');

    const publicRoomRes = await fetch(`${baseUrl}/api/sales/voice/rooms/${encodeURIComponent(room.roomId)}`);
    assert.equal(publicRoomRes.status, 200);
    const publicRoomJson = (await publicRoomRes.json()) as { room: { companyName: string; productName: string } };
    assert.equal(publicRoomJson.room.companyName, 'Northstar Logistics');
    assert.equal(publicRoomJson.room.productName, 'Agent Kova');

    // Tampered room token must return 404
    const tamperedRes = await fetch(`${baseUrl}/api/sales/voice/rooms/${encodeURIComponent(`${room.roomId}x`)}`);
    assert.equal(tamperedRes.status, 404);

    const hostWs = new WebSocket(`ws://127.0.0.1:${port}/api/sales/voice/webrtc`);
    const guestWs = new WebSocket(`ws://127.0.0.1:${port}/api/sales/voice/webrtc`);
    await Promise.all([
      new Promise<void>((res, rej) => {
        hostWs.once('open', () => res());
        hostWs.once('error', rej);
      }),
      new Promise<void>((res, rej) => {
        guestWs.once('open', () => res());
        guestWs.once('error', rej);
      }),
    ]);

    const hostJoinedP = waitForWsMessage(hostWs);
    hostWs.send(JSON.stringify({ type: 'join', roomId: room.roomId, role: 'host' }));
    const hostJoined = await hostJoinedP;
    assert.equal(hostJoined.type, 'joined');
    assert.equal(hostJoined.peerCount, 1);

    const hostPeerJoinedP = waitForWsMessage(hostWs);
    const guestJoinedP = waitForWsMessage(guestWs);
    guestWs.send(JSON.stringify({ type: 'join', roomId: room.roomId, role: 'guest' }));
    const [hostPeerJoined, guestJoined] = await Promise.all([hostPeerJoinedP, guestJoinedP]);
    assert.equal(hostPeerJoined.type, 'peer_joined');
    assert.equal(guestJoined.type, 'joined');
    assert.equal(guestJoined.peerCount, 2);

    // Relay SDP offer host -> guest and answer guest -> host
    const guestOfferP = waitForWsMessage(guestWs);
    hostWs.send(JSON.stringify({ type: 'offer', sdp: { type: 'offer', sdp: 'v=0\r\nm=audio 9 RTP/SAVPF 111' } }));
    const guestOffer = await guestOfferP;
    assert.equal(guestOffer.type, 'offer');

    const hostAnswerP = waitForWsMessage(hostWs);
    guestWs.send(JSON.stringify({ type: 'answer', sdp: { type: 'answer', sdp: 'v=0\r\nm=audio 9 RTP/SAVPF 111' } }));
    const hostAnswer = await hostAnswerP;
    assert.equal(hostAnswer.type, 'answer');

    hostWs.close();
    guestWs.close();

    // 5. Daily Seller Autopilot endpoints (status + fail-closed run + CRON_SECRET verification)
    const apStatusRes = await fetch(`${baseUrl}/api/sales/autopilot/status`);
    assert.equal(apStatusRes.status, 200);
    const apStatus = (await apStatusRes.json()) as Record<string, unknown>;
    assert.equal(apStatus.testingLockActive, true);
    assert.equal(apStatus.callerAuthorized, false);
    assert.equal(apStatus.mailConfigured, false);
    assert.equal(apStatus.mailFromAddress, null);
    assert.equal(apStatus.platformName, '');
    assert.equal(apStatus.platformUrl, '');

    // Anonymous live server-SMTP /api/sales/autopilot/run (dryRun: false) MUST remain blocked with 401
    const apRunLiveAnon = await fetch(`${baseUrl}/api/sales/autopilot/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dryRun: false }),
    });
    assert.equal(apRunLiveAnon.status, 401);

    // Public dryRun preview / Gmail-draft batch MUST succeed (200) for custom user products with zero BharatBazaro leakage
    const apRunDryPublic = await fetch(`${baseUrl}/api/sales/autopilot/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dryRun: true,
        skipAiDrafts: true,
        config: {
          platformName: 'CloudPulse HR',
          platformUrl: 'https://cloudpulsehr.com',
          senderName: 'Alex Rivera',
          senderRole: 'Founder, CloudPulse HR',
          geography: 'United States',
          valueProposition: 'Automates onboarding for US SaaS teams in 5 minutes.',
          partnershipOffer: 'Happy to share a quick 3-minute walkthrough tailored for your team.',
          dailyLimit: 3,
          categories: ['Series A B2B SaaS startups in the United States'],
        },
        preDiscoveredSellers: [
          {
            companyName: 'Acme Robotics',
            websiteUrl: 'https://example.com',
            category: 'B2B SaaS',
            marketplaceSignal: 'Hiring 10 engineers in Austin',
            contactEmail: 'hello@example.com',
          },
        ],
      }),
    });
    assert.equal(apRunDryPublic.status, 200);
    const apRunDryJson = (await apRunDryPublic.json()) as {
      ok: boolean;
      run: { dryRun: boolean; draftCount: number; results: Array<{ subject: string; body: string }> };
    };
    assert.equal(apRunDryJson.ok, true);
    assert.equal(apRunDryJson.run.dryRun, true);
    assert.equal(apRunDryJson.run.draftCount, 1);
    assert.match(apRunDryJson.run.results[0].subject, /CloudPulse HR/);
    assert.doesNotMatch(
      apRunDryJson.run.results[0].subject + apRunDryJson.run.results[0].body,
      /BharatBazaro|Prasad|Amazon\.in/i,
    );

    // Public Market Research /api/sales/research/complete MUST succeed (200) for custom user products
    const researchPublicRes = await fetch(`${baseUrl}/api/sales/research/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        platformName: 'CloudPulse HR',
        platformUrl: 'https://cloudpulsehr.com',
        senderName: 'Alex Rivera',
        senderRole: 'Founder',
        valueProposition: 'Automates onboarding for US SaaS teams in 5 minutes.',
        partnershipOffer: 'Happy to share a quick 3-minute walkthrough tailored for your team.',
        nicheQuery: 'Series A B2B SaaS startups in the United States',
        geography: 'United States',
        targetCount: 3,
        skipAiDrafts: true,
        preDiscoveredCompanies: [
          {
            companyName: 'Acme Robotics',
            websiteUrl: 'https://example.com',
            category: 'B2B SaaS',
            heroProducts: ['FleetOS'],
            searchEmails: ['hello@example.com'],
          },
        ],
      }),
    });
    assert.equal(researchPublicRes.status, 200);
    const researchPublicJson = (await researchPublicRes.json()) as {
      ok: boolean;
      report: {
        platformName: string;
        geography: string;
        executiveSummary: string;
        companies: Array<{ pitchSubject: string; pitchBody: string }>;
      };
    };
    assert.equal(researchPublicJson.ok, true);
    assert.equal(researchPublicJson.report.platformName, 'CloudPulse HR');
    assert.equal(researchPublicJson.report.geography, 'United States');
    assert.doesNotMatch(
      researchPublicJson.report.executiveSummary +
        researchPublicJson.report.companies[0].pitchSubject +
        researchPublicJson.report.companies[0].pitchBody,
      /BharatBazaro|Prasad|Amazon\.in/i,
    );

    // Anonymous /api/sales/autopilot/cron must be blocked with 401
    const apCronAnon = await fetch(`${baseUrl}/api/sales/autopilot/cron`);
    assert.equal(apCronAnon.status, 401);

    // Valid CRON_SECRET with AUTOPILOT_ENABLED unset must return 200 { ok: true, skipped: true }
    const prevCronSecret = process.env.CRON_SECRET;
    const prevApEnabled = process.env.AUTOPILOT_ENABLED;
    process.env.CRON_SECRET = 'test-cron-secret-999';
    delete process.env.AUTOPILOT_ENABLED;
    try {
      const apCronAuth = await fetch(`${baseUrl}/api/sales/autopilot/cron`, {
        headers: { Authorization: 'Bearer test-cron-secret-999' },
      });
      assert.equal(apCronAuth.status, 200);
      const apCronJson = (await apCronAuth.json()) as Record<string, unknown>;
      assert.equal(apCronJson.ok, true);
      assert.equal(apCronJson.skipped, true);

      // Wrong CRON_SECRET must fail closed with 401
      const apCronWrong = await fetch(`${baseUrl}/api/sales/autopilot/cron`, {
        headers: { Authorization: 'Bearer wrong-secret' },
      });
      assert.equal(apCronWrong.status, 401);
    } finally {
      if (prevCronSecret === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prevCronSecret;
      if (prevApEnabled === undefined) delete process.env.AUTOPILOT_ENABLED;
      else process.env.AUTOPILOT_ENABLED = prevApEnabled;
    }

    // 6. Complete Market & All-Email Research endpoint is open to public users and ignores private/SSRF URLs
    const researchSsrfRes = await fetch(`${baseUrl}/api/sales/research/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        platformName: 'Public SaaS',
        nicheQuery: 'B2B SaaS',
        geography: 'United States',
        skipAiDrafts: true,
        preDiscoveredCompanies: [
          { companyName: 'Internal Metadata', websiteUrl: 'http://169.254.169.254/latest/meta-data/' },
          { companyName: 'Localhost', websiteUrl: 'http://127.0.0.1:3000/' },
          { companyName: 'Valid Public Co', websiteUrl: 'https://example.com', searchEmails: ['hi@example.com'] },
        ],
      }),
    });
    assert.equal(researchSsrfRes.status, 200);
    const researchSsrfJson = (await researchSsrfRes.json()) as {
      ok: boolean;
      report: { companies: Array<{ domain: string }> };
    };
    assert.equal(researchSsrfJson.ok, true);
    assert.deepEqual(
      researchSsrfJson.report.companies.map((c) => c.domain),
      ['example.com'],
    );

    // 7. Zero-Trust Cryptographic Security & Info-Leak Regression Checks
    const prevCustomSec = process.env.KOVA_SECRET_PRIVATE_TEST;
    const prevTelnyx = process.env.TELNYX_API_KEY;
    process.env.KOVA_SECRET_PRIVATE_TEST = 'secret-val';
    process.env.TELNYX_API_KEY = 'telnyx-secret-val';
    try {
      // Anonymous /api/secrets/status must never leak configured counts or custom secret names
      const secStatusRes = await fetch(`${baseUrl}/api/secrets/status`);
      assert.equal(secStatusRes.status, 200);
      const secStatusText = await secStatusRes.text();
      const secStatus = JSON.parse(secStatusText) as {
        configuredCount: number;
        ownerOnlyLocked: boolean;
        secrets: Array<{ envVar: string; configured: boolean }>;
      };
      assert.equal(secStatus.configuredCount, 0);
      assert.equal(secStatus.ownerOnlyLocked, true);
      assert.equal(secStatusText.includes('KOVA_SECRET_PRIVATE_TEST'), false);
      assert.equal(secStatus.secrets.some((s) => s.configured), false);

      // Anonymous /api/integrations/proxy and /api/integrations/llm must return 401
      const proxyAnon = await fetch(`${baseUrl}/api/integrations/proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://api.github.com/zen', secretEnvVar: 'BREVO_API_KEY' }),
      });
      assert.equal(proxyAnon.status, 401);

      const llmAnon = await fetch(`${baseUrl}/api/integrations/llm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secretEnvVar: 'OPENAI_API_KEY', prompt: 'hi' }),
      });
      assert.equal(llmAnon.status, 401);

      // Anonymous /api/budget/config and /api/budget/reset must return 401
      const budgetCfgAnon = await fetch(`${baseUrl}/api/budget/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxInr: 999999, hardStopEnabled: false }),
      });
      assert.equal(budgetCfgAnon.status, 401);

      const budgetResetAnon = await fetch(`${baseUrl}/api/budget/reset`, { method: 'POST' });
      assert.equal(budgetResetAnon.status, 401);

      // Anonymous /api/sales/voice/status must hide PSTN carrier config
      const voiceRedactedRes = await fetch(`${baseUrl}/api/sales/voice/status`);
      const voiceRedacted = (await voiceRedactedRes.json()) as {
        pstnConfigured: boolean;
        carriers: { telnyx: boolean; plivo: boolean; twilio: boolean };
      };
      assert.equal(voiceRedacted.pstnConfigured, false);
      assert.equal(voiceRedacted.carriers.telnyx, false);

      // /api/security/status must emit HSTS, nosniff, no-store and withhold owner audit details from anonymous callers
      const cryptoStatusRes = await fetch(`${baseUrl}/api/security/status`);
      assert.equal(cryptoStatusRes.status, 200);
      assert.match(cryptoStatusRes.headers.get('strict-transport-security') ?? '', /max-age=/i);
      assert.equal(cryptoStatusRes.headers.get('x-content-type-options'), 'nosniff');
      assert.match(cryptoStatusRes.headers.get('cache-control') ?? '', /no-store/i);
      const cryptoStatus = (await cryptoStatusRes.json()) as {
        callerAuthorized: boolean;
        auditChainValid: boolean;
        recentAuditEvents: unknown[];
        auditHeadHash?: string;
      };
      assert.equal(cryptoStatus.callerAuthorized, false);
      assert.equal(cryptoStatus.auditChainValid, true);
      assert.equal(cryptoStatus.recentAuditEvents.length, 0);
      assert.equal(cryptoStatus.auditHeadHash, undefined);
    } finally {
      if (prevCustomSec === undefined) delete process.env.KOVA_SECRET_PRIVATE_TEST;
      else process.env.KOVA_SECRET_PRIVATE_TEST = prevCustomSec;
      if (prevTelnyx === undefined) delete process.env.TELNYX_API_KEY;
      else process.env.TELNYX_API_KEY = prevTelnyx;
    }
  } finally {
    if (prevPublic === undefined) delete process.env.SALES_PUBLIC_OUTBOUND_ACCESS;
    else process.env.SALES_PUBLIC_OUTBOUND_ACCESS = prevPublic;
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }
});

test('Whole-Process Simulation: Local LLM preDiscoveredSellers -> Autopilot Batch -> Live SMTP Delivery (partnerships@bharatbazaro.com -> prasadpc2512@gmail.com)', async () => {
  const smtp = await startLocalSmtpSimulator();
  const prevEnv = {
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
    SMTP_FROM: process.env.SMTP_FROM,
    BREVO_API_KEY: process.env.BREVO_API_KEY,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
  };

  delete process.env.BREVO_API_KEY;
  delete process.env.RESEND_API_KEY;
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(smtp.port);
  process.env.SMTP_USER = 'partnerships@bharatbazaro.com';
  process.env.SMTP_PASS = 'sim-app-pass';
  process.env.SMTP_FROM = 'partnerships@bharatbazaro.com';

  try {
    const run = await runDailySellerAutopilotBatch({
      config: {
        ...BHARATBAZARO_PARTNERSHIP_PRESET,
        dailyLimit: 3,
      },
      dryRun: false,
      skipAiDrafts: true,
      categoryOverride: 'Indian D2C electronics & audio brands selling on Amazon India',
      preDiscoveredSellers: [
        {
          // Marketplace domains must be automatically excluded
          companyName: 'Amazon India Marketplace',
          websiteUrl: 'https://www.amazon.in',
          category: 'Marketplace',
        },
        {
          companyName: 'Apex Gadgets India',
          websiteUrl: 'https://apexgadgets.in',
          category: 'Wireless Audio & Accessories',
          marketplaceSignal: 'Sells TWS earbuds & Bluetooth speakers on Amazon.in and D2C store',
          contactEmail: 'prasadpc2512@gmail.com',
          skipCrawlIfEmailPresent: true,
        },
      ],
    });

    assert.equal(run.dryRun, false);
    assert.equal(run.discoveredCount, 1, 'Marketplace domain amazon.in should be filtered out');
    assert.equal(run.emailsFoundCount, 1);
    assert.equal(run.sentCount, 1);
    assert.equal(run.failedCount, 0);
    assert.ok(run.durationMs < 5000, `Expected fast <5s run without 504 risk, got ${run.durationMs}ms`);
    assert.equal(run.results[0]?.status, 'sent');
    assert.equal(run.results[0]?.companyName, 'Apex Gadgets India');
    assert.equal(run.results[0]?.contactEmail, 'prasadpc2512@gmail.com');

    // Verify full RFC-822 envelope and partnership pitch received by the local SMTP server
    assert.ok(
      smtp.received.mailFrom.toLowerCase().includes('partnerships@bharatbazaro.com'),
      `Expected MAIL FROM partnerships@bharatbazaro.com, got ${smtp.received.mailFrom}`,
    );
    assert.ok(
      smtp.received.rcptTo.toLowerCase().includes('prasadpc2512@gmail.com'),
      `Expected RCPT TO prasadpc2512@gmail.com, got ${smtp.received.rcptTo}`,
    );
    assert.match(smtp.received.data, /BharatBazaro/i);
    assert.match(smtp.received.data, /Apex Gadgets India/i);
    assert.match(smtp.received.data, /zero upfront/i);
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await smtp.close();
  }
});
