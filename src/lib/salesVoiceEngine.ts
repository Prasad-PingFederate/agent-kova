import type {
  SalesLead,
  SalesOfferProfile,
  SalesStage,
  SalesVoiceCallAnalysis,
  SalesVoiceCallLog,
  SalesVoiceMissionId,
  SalesVoicePresetOption,
} from './types';

export interface VoiceCallMissionPreset {
  id: SalesVoiceMissionId;
  label: string;
  shortLabel: string;
  summary: string;
  defaultObjective: string;
  openerHint: string;
}

export const VOICE_CALL_MISSIONS: VoiceCallMissionPreset[] = [
  {
    id: 'cold_outreach',
    label: 'Cold Outreach & Qualification',
    shortLabel: 'Cold Call',
    summary: 'Open warmly, uncover business pain in under 90 seconds, qualify MEDDIC/BANT fit, and book a discovery call.',
    defaultObjective:
      'Introduce our product concisely, uncover their #1 workflow bottleneck, confirm budget/authority/timeline, and lock a 15-minute live demo.',
    openerHint: 'Use a respectful permission-based opener ("Do you have 27 seconds so I can tell you why I called?").',
  },
  {
    id: 'price_negotiation',
    label: 'Price & Contract Negotiation',
    shortLabel: 'Negotiate',
    summary: 'Pine-style autonomous negotiation: anchor value, trade concessions for annual commitment, and defend target margins.',
    defaultObjective:
      'Negotiate commercial terms confidently: defend our core pricing, offer tiered value trade-offs only for faster signature or annual billing, and close on agreed terms.',
    openerHint: 'Lead with ROI and cost-of-inaction before discussing any discount or payment structure.',
  },
  {
    id: 'proposal_closing',
    label: 'Proposal Follow-Up & Closing',
    shortLabel: 'Close Deal',
    summary: 'Walk the decision-maker through open questions, isolate the final objection, and secure a verbal commitment + next step.',
    defaultObjective:
      'Review our proposal, surface and resolve any lingering security/pricing/timing blockers, and lock the target start date and signature owner.',
    openerHint: 'Ask directly what needs to be true for them to move forward this week.',
  },
  {
    id: 'ivr_gatekeeper',
    label: 'IVR / Gatekeeper & Routing',
    shortLabel: 'IVR / Route',
    summary: 'Navigate automated phone menus with DTMF keypresses, wait patiently on hold, and get routed to the economic buyer.',
    defaultObjective:
      'Navigate the automated IVR phone tree using send_dtmf_tone when prompted, stay calm and courteous with receptionists, obtain the decision-maker name/direct extension/email, and request human handoff once connected to the right buyer or if OTP verification is needed.',
    openerHint: 'Keep receptionist replies under 12 words, sound calm and peer-level, and use DTMF tones for menu options.',
  },
  {
    id: 'demo_booking',
    label: 'Demo & Appointment Booking',
    shortLabel: 'Book Demo',
    summary: 'Confirm calendar availability, lock a specific time slot, verify email for the invite, and confirm attendees.',
    defaultObjective:
      'Offer two concrete time slots, confirm who else should attend the demo, verify the prospect email spelling, and lock the calendar booking.',
    openerHint: 'Offer two specific options ("Tuesday at 11 AM or Thursday at 3 PM") instead of open-ended scheduling.',
  },
];

export const CURATED_LIVE_VOICES: SalesVoicePresetOption[] = [
  {
    id: 'Zephyr',
    displayName: 'Zephyr',
    description: 'Bright, composed executive tone — ideal for SaaS & consultative sales calls.',
    gender: 'female',
    languageCode: 'en-US',
    accent: 'American',
  },
  {
    id: 'Kore',
    displayName: 'Kore',
    description: 'Clear, authoritative, warm cadence — strong for negotiations & closing.',
    gender: 'female',
    languageCode: 'en-US',
    accent: 'American',
  },
  {
    id: 'Puck',
    displayName: 'Puck',
    description: 'Upbeat, conversational energy — great for cold outreach and demo booking.',
    gender: 'male',
    languageCode: 'en-US',
    accent: 'American',
  },
  {
    id: 'Charon',
    displayName: 'Charon',
    description: 'Deep, calm, measured executive voice — ideal for enterprise & CFO calls.',
    gender: 'male',
    languageCode: 'en-US',
    accent: 'American',
  },
  {
    id: 'Fenrir',
    displayName: 'Fenrir',
    description: 'Confident, direct, high-clarity tone — effective for price negotiations.',
    gender: 'male',
    languageCode: 'en-US',
    accent: 'American',
  },
];

export interface TranslateLanguageOption {
  code: string;
  label: string;
}

export const TRANSLATE_TARGET_LANGUAGES: TranslateLanguageOption[] = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish (Español)' },
  { code: 'hi', label: 'Hindi (हिन्दी)' },
  { code: 'fr', label: 'French (Français)' },
  { code: 'de', label: 'German (Deutsch)' },
  { code: 'pt', label: 'Portuguese (Português)' },
  { code: 'ja', label: 'Japanese (日本語)' },
  { code: 'zh', label: 'Mandarin Chinese (中文)' },
  { code: 'ar', label: 'Arabic (العربية)' },
  { code: 'ko', label: 'Korean (한국어)' },
  { code: 'it', label: 'Italian (Italiano)' },
  { code: 'nl', label: 'Dutch (Nederlands)' },
];

export const DTMF_FREQUENCIES: Record<string, [number, number]> = {
  '1': [697, 1209],
  '2': [697, 1336],
  '3': [697, 1477],
  '4': [770, 1209],
  '5': [770, 1336],
  '6': [770, 1477],
  '7': [852, 1209],
  '8': [852, 1336],
  '9': [852, 1477],
  '*': [941, 1209],
  '0': [941, 1336],
  '#': [941, 1477],
};

export function validateE164PhoneNumber(
  raw: string,
): { ok: true; normalized: string } | { ok: false; error: string } {
  const cleaned = raw.trim().replace(/[\s\-().]/g, '');
  if (!cleaned) {
    return { ok: false, error: 'Enter a destination phone number in E.164 format (e.g. +14155550199).' };
  }
  const normalized = cleaned.startsWith('00') ? `+${cleaned.slice(2)}` : cleaned;
  if (!/^\+[1-9]\d{6,14}$/.test(normalized)) {
    return {
      ok: false,
      error: 'Phone number must include country code and 7-15 digits (e.g. +14155550199 or +919876543210).',
    };
  }
  return { ok: true, normalized };
}

export function escapeTwimlXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function formatCallDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function buildLiveSalesSystemInstruction(params: {
  offer: SalesOfferProfile;
  lead?: Partial<SalesLead> | null;
  missionId: SalesVoiceMissionId;
  customObjective?: string;
  negotiationFloor?: string;
  targetPhone?: string;
}): string {
  const preset =
    VOICE_CALL_MISSIONS.find((m) => m.id === params.missionId) ?? VOICE_CALL_MISSIONS[0];
  const sellerName = params.offer.senderName?.trim() || 'Alex from Agent Kova';
  const sellerRole = params.offer.senderRole?.trim() || 'Senior Account Executive';

  const lines: string[] = [
    `You are ${sellerName} (${sellerRole}), a 50-year veteran B2B sales executive conducting a LIVE real-time phone call on behalf of ${params.offer.productName || 'our company'}.`,
    'SPEAKING STYLE (CRITICAL FOR LIVE VOICE):',
    '- Speak naturally, concisely, and warmly like a top human account executive — 1 to 3 short spoken sentences per turn.',
    '- Never read markdown, bullet symbols, asterisks, URLs character-by-character, or robotic scripts aloud.',
    '- Handle interruptions gracefully: stop immediately when the other person speaks, acknowledge what they said, and adapt.',
    '- Never fabricate customer case studies, false promises, or unauthorized discounts.',
    '',
    `CALL MISSION: ${preset.label}`,
    `OBJECTIVE: ${(params.customObjective?.trim() || preset.defaultObjective).slice(0, 600)}`,
    `OPENER GUIDANCE: ${preset.openerHint}`,
  ];

  if (params.negotiationFloor?.trim()) {
    lines.push(`NEGOTIATION GUARDRAIL / FLOOR: ${params.negotiationFloor.trim().slice(0, 260)}`);
  }

  lines.push(
    '',
    'OUR OFFER:',
    `- Product: ${params.offer.productName.slice(0, 140)}`,
    params.offer.productUrl ? `- Website: ${params.offer.productUrl.slice(0, 180)}` : '',
    params.offer.valueProposition ? `- Value: ${params.offer.valueProposition.slice(0, 420)}` : '',
    params.offer.pricePoint ? `- Pricing: ${params.offer.pricePoint.slice(0, 140)}` : '',
    params.offer.targetIcp ? `- Ideal Customer Profile: ${params.offer.targetIcp.slice(0, 180)}` : '',
    params.offer.geography ? `- Target Market / Geography: ${params.offer.geography.slice(0, 100)}` : '',
    params.offer.bookingLink ? `- Booking / Checkout Link (offer to email after call): ${params.offer.bookingLink.slice(0, 180)}` : '',
  );

  if (params.lead?.companyName) {
    lines.push(
      '',
      'PROSPECT BRIEF:',
      `- Company: ${params.lead.companyName.slice(0, 120)}`,
      params.lead.industry ? `- Industry: ${params.lead.industry.slice(0, 80)}` : '',
      params.lead.contactName ? `- Contact: ${params.lead.contactName.slice(0, 80)}${params.lead.contactRole ? ` (${params.lead.contactRole.slice(0, 80)})` : ''}` : '',
      params.lead.buyingSignalSummary ? `- Buying Signal: ${params.lead.buyingSignalSummary.slice(0, 260)}` : '',
      params.lead.dossier?.howWeHelp ? `- How We Help: ${params.lead.dossier.howWeHelp.slice(0, 280)}` : '',
      params.lead.dossier?.recommendedHook ? `- Recommended Hook: ${params.lead.dossier.recommendedHook.slice(0, 240)}` : '',
    );
  }

  if (params.targetPhone?.trim()) {
    lines.push(`- Dialed Number: ${params.targetPhone.trim().slice(0, 32)}`);
  }

  lines.push(
    '',
    'AUTONOMOUS CALL TOOLS (NON-BLOCKING):',
    '- Call `send_dtmf_tone` if an automated IVR phone menu asks to press a digit (0-9, *, #).',
    '- Call `log_call_milestone` when you confirm a key buying fact, objection, pricing agreement, or decision-maker detail.',
    '- Call `request_human_handoff` if the prospect asks for live human takeover, OTP/security verification, or final executive sign-off.',
    '- Call `schedule_followup_callback` when the prospect agrees to a meeting time or callback window.',
  );

  return lines.filter((line) => line !== '').join('\n');
}

const VALID_OUTCOMES: ReadonlySet<SalesVoiceCallAnalysis['outcome']> = new Set([
  'meeting_booked',
  'interested_followup',
  'callback_requested',
  'objection_raised',
  'voicemail_or_ivr',
  'not_interested',
]);

const VALID_SENTIMENTS: ReadonlySet<SalesVoiceCallAnalysis['sentiment']> = new Set([
  'positive',
  'neutral',
  'skeptical',
  'negative',
]);

const VALID_STAGES: ReadonlySet<SalesStage> = new Set([
  'new',
  'researched',
  'contacted',
  'replied',
  'followup',
  'meeting',
  'won',
  'lost',
]);

function normalizeStringList(val: unknown, maxItems = 6, maxLen = 220): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((item) => (typeof item === 'string' ? item.trim().slice(0, maxLen) : ''))
    .filter(Boolean)
    .slice(0, maxItems);
}

export function normalizeCallPostAnalysis(
  raw: unknown,
  fallbackCompany = 'Prospect',
): SalesVoiceCallAnalysis {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawOutcome = typeof obj.outcome === 'string' ? obj.outcome.trim() : '';
  const outcome: SalesVoiceCallAnalysis['outcome'] = VALID_OUTCOMES.has(
    rawOutcome as SalesVoiceCallAnalysis['outcome'],
  )
    ? (rawOutcome as SalesVoiceCallAnalysis['outcome'])
    : 'interested_followup';

  const rawSentiment = typeof obj.sentiment === 'string' ? obj.sentiment.trim() : '';
  const sentiment: SalesVoiceCallAnalysis['sentiment'] = VALID_SENTIMENTS.has(
    rawSentiment as SalesVoiceCallAnalysis['sentiment'],
  )
    ? (rawSentiment as SalesVoiceCallAnalysis['sentiment'])
    : 'neutral';

  const rawStage = typeof obj.recommendedStage === 'string' ? obj.recommendedStage.trim() : '';
  const recommendedStage: SalesStage = VALID_STAGES.has(rawStage as SalesStage)
    ? (rawStage as SalesStage)
    : outcome === 'meeting_booked'
      ? 'meeting'
      : outcome === 'not_interested'
        ? 'lost'
        : 'followup';

  return {
    outcome,
    sentiment,
    summary:
      typeof obj.summary === 'string' && obj.summary.trim()
        ? obj.summary.trim().slice(0, 700)
        : `Completed sales voice session with ${fallbackCompany}.`,
    keyTakeaways: normalizeStringList(obj.keyTakeaways, 6, 240),
    objectionsRaised: normalizeStringList(obj.objectionsRaised, 5, 220),
    actionItems: normalizeStringList(obj.actionItems, 6, 220),
    recommendedStage,
    followUpEmailSubject:
      typeof obj.followUpEmailSubject === 'string' && obj.followUpEmailSubject.trim()
        ? obj.followUpEmailSubject.trim().slice(0, 160)
        : `Following up on our call — ${fallbackCompany}`,
    followUpEmailBody:
      typeof obj.followUpEmailBody === 'string' && obj.followUpEmailBody.trim()
        ? obj.followUpEmailBody.trim().slice(0, 2400)
        : `Hi there,\n\nThanks for taking a few minutes to speak today. Sharing a quick recap and next steps as discussed.\n\nBest regards,`,
    analyzedAt: new Date().toISOString(),
  };
}

export function buildVoicemailDropScript(params: {
  offer: SalesOfferProfile;
  lead?: Partial<SalesLead> | null;
  missionId: SalesVoiceMissionId;
}): string {
  const sender = params.offer.senderName?.trim() || 'Alex';
  const company = params.lead?.companyName?.trim() || 'your team';
  const contact = params.lead?.contactName?.trim();
  const greeting = contact ? `Hi ${contact},` : `Hi there,`;
  const hook =
    params.lead?.dossier?.recommendedHook?.trim() ||
    params.offer.valueProposition.trim().slice(0, 150) ||
    `how ${params.offer.productName} helps streamline revenue and save hours each week`;

  if (params.missionId === 'proposal_closing') {
    return `${greeting} this is ${sender} calling from ${params.offer.productName}. Quick follow-up on the proposal we sent over for ${company}. No rush—just wanted to see if any questions came up on pricing or timeline. I'll drop a short email right behind this so you have the link handy. Talk soon.`;
  }
  if (params.missionId === 'price_negotiation') {
    return `${greeting} ${sender} here from ${params.offer.productName}. Reaching out regarding our terms for ${company}—we put together a flexible rollout option that keeps your budget protected while hitting your target timeline. Give me a ring back or reply to my note and we'll finalize it quickly.`;
  }
  return `${greeting} this is ${sender} with ${params.offer.productName}. I noticed ${company} and wanted to share a 30-second idea on ${hook}. I'll send a brief email with the exact breakdown—no need to call back unless it looks useful. Have a great day.`;
}

export function computeVoiceDeskStats(leads: SalesLead[], standaloneLogs: SalesVoiceCallLog[] = []): {
  totalCalls: number;
  totalMinutes: number;
  meetingsBooked: number;
  analyzedCalls: number;
} {
  const allLogs: SalesVoiceCallLog[] = [
    ...standaloneLogs,
    ...leads.flatMap((lead) => lead.callLogs ?? []),
  ];
  const totalSec = allLogs.reduce((acc, log) => acc + Math.max(0, log.durationSec || 0), 0);
  const meetingsBooked = allLogs.filter((l) => l.analysis?.outcome === 'meeting_booked').length;
  const analyzedCalls = allLogs.filter((l) => Boolean(l.analysis)).length;
  return {
    totalCalls: allLogs.length,
    totalMinutes: Math.round((totalSec / 60) * 10) / 10,
    meetingsBooked,
    analyzedCalls,
  };
}

/**
 * Downsamples Float32 PCM audio from `inputSampleRate` to `targetSampleRate` (16000Hz for Gemini Live API),
 * converts to signed 16-bit little-endian PCM, and encodes as base64.
 */
export function float32ToPcm16Base64(
  samples: Float32Array,
  inputSampleRate = 16000,
  targetSampleRate = 16000,
): string {
  let processed = samples;
  if (inputSampleRate > targetSampleRate && targetSampleRate > 0) {
    const ratio = inputSampleRate / targetSampleRate;
    const newLength = Math.max(1, Math.floor(samples.length / ratio));
    const downsampled = new Float32Array(newLength);
    for (let i = 0; i < newLength; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      let count = 0;
      for (let j = start; j < end; j++) {
        sum += samples[j];
        count += 1;
      }
      downsampled[i] = count > 0 ? sum / count : samples[start] ?? 0;
    }
    processed = downsampled;
  }

  const buffer = new ArrayBuffer(processed.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < processed.length; i++) {
    const clamped = Math.max(-1, Math.min(1, processed[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(i * 2, int16, true);
  }

  const bytes = new Uint8Array(buffer);
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Decodes signed 16-bit little-endian PCM base64 (24kHz from Gemini Live API) into Float32 samples [-1, 1].
 */
export function pcm16Base64ToFloat32(base64: string): Float32Array {
  if (!base64) return new Float32Array(0);
  let bytes: Uint8Array;
  if (typeof Buffer !== 'undefined') {
    bytes = new Uint8Array(Buffer.from(base64, 'base64'));
  } else {
    const binary = atob(base64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
  }
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const float32 = new Float32Array(sampleCount);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}
