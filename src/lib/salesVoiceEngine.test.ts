import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLiveSalesSystemInstruction,
  buildVoicemailDropScript,
  computeVoiceDeskStats,
  escapeTwimlXml,
  float32ToPcm16Base64,
  formatCallDuration,
  normalizeCallPostAnalysis,
  pcm16Base64ToFloat32,
  validateE164PhoneNumber,
  VOICE_CALL_MISSIONS,
} from './salesVoiceEngine';
import { DEFAULT_SALES_OFFER } from './salesEngine';
import type { SalesLead, SalesVoiceCallLog } from './types';

test('validateE164PhoneNumber accepts international numbers and rejects invalid strings', () => {
  const us = validateE164PhoneNumber('+1 (415) 555-0199');
  assert.equal(us.ok, true);
  if (us.ok) assert.equal(us.normalized, '+14155550199');

  const intlPrefix = validateE164PhoneNumber('0091 98765 43210');
  assert.equal(intlPrefix.ok, true);
  if (intlPrefix.ok) assert.equal(intlPrefix.normalized, '+919876543210');

  assert.equal(validateE164PhoneNumber('').ok, false);
  assert.equal(validateE164PhoneNumber('555-1234').ok, false);
  assert.equal(validateE164PhoneNumber('+0123456789').ok, false);
  assert.equal(validateE164PhoneNumber('javascript:alert(1)').ok, false);
});

test('escapeTwimlXml neutralizes XML tags and quotes', () => {
  const escaped = escapeTwimlXml(`Hello <Say>"Boss" & 'Team'</Say>`);
  assert.equal(
    escaped,
    'Hello &lt;Say&gt;&quot;Boss&quot; &amp; &apos;Team&apos;&lt;/Say&gt;',
  );
});

test('formatCallDuration formats seconds into MM:SS', () => {
  assert.equal(formatCallDuration(0), '00:00');
  assert.equal(formatCallDuration(65), '01:05');
  assert.equal(formatCallDuration(605), '10:05');
  assert.equal(formatCallDuration(-12), '00:00');
});

test('buildLiveSalesSystemInstruction injects offer, mission, lead brief, and guardrail', () => {
  const prompt = buildLiveSalesSystemInstruction({
    offer: { ...DEFAULT_SALES_OFFER, productName: 'Kova Cloud', senderName: 'Maya' },
    lead: {
      companyName: 'Apex Logistics',
      industry: 'Supply Chain',
      contactName: 'Rohan',
      contactRole: 'VP Ops',
      buyingSignalSummary: 'Expanding warehouse automation across 4 hubs',
    },
    missionId: 'price_negotiation',
    negotiationFloor: 'Max 10% discount only for annual prepay',
    targetPhone: '+14155550199',
  });

  assert.ok(prompt.includes('Maya'));
  assert.ok(prompt.includes('Kova Cloud'));
  assert.ok(prompt.includes('Apex Logistics'));
  assert.ok(prompt.includes('Price & Contract Negotiation'));
  assert.ok(prompt.includes('Max 10% discount only for annual prepay'));
  assert.ok(prompt.includes('send_dtmf_tone'));
  assert.ok(prompt.includes('request_human_handoff'));
  assert.equal(VOICE_CALL_MISSIONS.length, 5);
});

test('normalizeCallPostAnalysis validates enums and provides safe fallbacks', () => {
  const parsed = normalizeCallPostAnalysis(
    {
      outcome: 'meeting_booked',
      sentiment: 'positive',
      summary: 'Booked Thursday 2 PM demo with VP Ops.',
      keyTakeaways: ['Legacy ERP takes 4 hrs/day', 'Wants Q2 rollout'],
      objectionsRaised: ['SOC2 timeline'],
      actionItems: ['Send calendar invite', 'Attach security overview'],
      recommendedStage: 'meeting',
      followUpEmailSubject: 'Confirmed: Thursday 2 PM Demo',
      followUpEmailBody: 'Hi Rohan, looking forward to Thursday.',
    },
    'Apex Logistics',
  );
  assert.equal(parsed.outcome, 'meeting_booked');
  assert.equal(parsed.sentiment, 'positive');
  assert.equal(parsed.recommendedStage, 'meeting');
  assert.equal(parsed.keyTakeaways.length, 2);

  const fallback = normalizeCallPostAnalysis({ outcome: 'unknown_value' }, 'Acme');
  assert.equal(fallback.outcome, 'interested_followup');
  assert.equal(fallback.recommendedStage, 'followup');
  assert.ok(fallback.summary.includes('Acme'));
});

test('float32ToPcm16Base64 and pcm16Base64ToFloat32 round-trip accurately and downsample cleanly', () => {
  const input = new Float32Array([0, 0.5, -0.5, 1.0, -1.0]);
  const b64 = float32ToPcm16Base64(input, 16000, 16000);
  const decoded = pcm16Base64ToFloat32(b64);
  assert.equal(decoded.length, input.length);
  for (let i = 0; i < input.length; i++) {
    assert.ok(Math.abs(decoded[i] - input[i]) < 0.001);
  }

  // Downsample 48kHz -> 16kHz (3:1 ratio)
  const hiRate = new Float32Array(480).fill(0.25);
  const downB64 = float32ToPcm16Base64(hiRate, 48000, 16000);
  const downDecoded = pcm16Base64ToFloat32(downB64);
  assert.equal(downDecoded.length, 160);
  assert.ok(Math.abs(downDecoded[0] - 0.25) < 0.001);
});

test('computeVoiceDeskStats aggregates lead and standalone call logs', () => {
  const sampleLog: SalesVoiceCallLog = {
    id: 'call_1',
    mode: 'agent_call',
    missionId: 'cold_outreach',
    modelUsed: 'gemini-4-live',
    startedAt: '2026-12-11T00:00:00Z',
    endedAt: '2026-12-11T00:02:00Z',
    durationSec: 120,
    transcript: [],
    rawTranscriptText: 'Hello',
    analysis: normalizeCallPostAnalysis({ outcome: 'meeting_booked' }, 'Acme'),
  };
  const lead = { id: 'l1', callLogs: [sampleLog] } as unknown as SalesLead;
  const stats = computeVoiceDeskStats([lead], [{ ...sampleLog, id: 'call_2', durationSec: 60, analysis: undefined }]);
  assert.equal(stats.totalCalls, 2);
  assert.equal(stats.totalMinutes, 3);
  assert.equal(stats.meetingsBooked, 1);
  assert.equal(stats.analyzedCalls, 1);

  const vm = buildVoicemailDropScript({ offer: DEFAULT_SALES_OFFER, lead: { companyName: 'Acme' }, missionId: 'cold_outreach' });
  assert.ok(vm.includes('Acme'));
});
