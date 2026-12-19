import crypto from 'crypto';
import type { IncomingMessage, Server as HttpServer } from 'http';
import type { Duplex } from 'stream';
import {
  Behavior,
  GoogleGenAI,
  InteractionStatus,
  Modality,
  ThinkingLevel,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  buildLiveSalesSystemInstruction,
  CURATED_LIVE_VOICES,
  escapeTwimlXml,
  normalizeCallPostAnalysis,
  validateE164PhoneNumber,
} from '../src/lib/salesVoiceEngine.ts';
import { extractJsonFromModelText } from '../src/lib/salesEngine.ts';
import type {
  SalesLead,
  SalesOfferProfile,
  SalesVoiceCallAnalysis,
  SalesVoiceMissionId,
  SalesVoiceMode,
  SalesVoicePresetOption,
} from '../src/lib/types.ts';
import {
  extractUsageMetadata,
  getGeminiClient,
  PRIMARY_FREE_MODEL,
} from './agentRunner.ts';
import { assertWithinBudget, recordGeminiUsage } from './budgetGuard.ts';
import { checkSalesOutboundAccess } from './salesAccessGuard.ts';
import { deriveDomainKey } from './cryptoSecurity.ts';
import { generateSpeechTts, transcribeUploadedAudio } from './creativeStudio.ts';
import { getGeminiOrGoogleApiKey } from './secretsProxy.ts';

export const LIVE_VOICE_CALL_MODEL = 'gemini-4-live';
export const LIVE_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe-live';
export const LIVE_TRANSLATE_MODEL = 'gemini-4-live-translate';

let wsServerAttached = false;

export function isSalesVoiceWebSocketAttached(): boolean {
  return wsServerAttached && process.env.VERCEL !== '1';
}

const MAX_AUDIO_CHUNK_BASE64_LEN = 180_000;

let cachedLiveAi: GoogleGenAI | null = null;
let cachedLiveApiKey = '';

// Live API (BidiGenerateContent) and /voices require v1beta (SDK 3.0+ defaults to v1).
export function getLiveGeminiClient(): GoogleGenAI {
  const apiKey = getGeminiOrGoogleApiKey();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY (or GOOGLE_API_KEY) is not configured on the server. Add your key in Settings > Secrets.',
    );
  }
  if (!cachedLiveAi || cachedLiveApiKey !== apiKey) {
    cachedLiveApiKey = apiKey;
    cachedLiveAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedLiveAi;
}

export type PstnCarrierId = 'telnyx' | 'plivo' | 'twilio';

export function getVoiceGatewayStatus() {
  const geminiConfigured = Boolean(getGeminiOrGoogleApiKey());
  const telnyxConfigured = Boolean(
    (process.env.TELNYX_API_KEY ?? '').trim() &&
      (process.env.TELNYX_CONNECTION_ID ?? '').trim() &&
      (process.env.TELNYX_FROM_NUMBER ?? '').trim(),
  );
  const plivoConfigured = Boolean(
    (process.env.PLIVO_AUTH_ID ?? '').trim() &&
      (process.env.PLIVO_AUTH_TOKEN ?? '').trim() &&
      (process.env.PLIVO_FROM_NUMBER ?? '').trim(),
  );
  const twilioConfigured = Boolean(
    (process.env.TWILIO_ACCOUNT_SID ?? '').trim() &&
      (process.env.TWILIO_AUTH_TOKEN ?? '').trim() &&
      (process.env.TWILIO_FROM_NUMBER ?? '').trim(),
  );

  // Order by lowest per-minute cost: Telnyx (~$0.002-$0.007) -> Plivo (~$0.005) -> Twilio (~$0.014+)
  const activeCarrier: PstnCarrierId | null = telnyxConfigured
    ? 'telnyx'
    : plivoConfigured
      ? 'plivo'
      : twilioConfigured
        ? 'twilio'
        : null;

  const carrierLabels: Record<PstnCarrierId, string> = {
    telnyx: 'Telnyx (~$0.003/min)',
    plivo: 'Plivo (~$0.005/min)',
    twilio: 'Twilio (~$0.014/min)',
  };

  return {
    geminiConfigured,
    pstnConfigured: Boolean(activeCarrier),
    pstnProvider: activeCarrier ? carrierLabels[activeCarrier] : null,
    activeCarrier,
    carriers: {
      telnyx: telnyxConfigured,
      plivo: plivoConfigured,
      twilio: twilioConfigured,
    },
    webrtcFreeRoomsEnabled: true,
    websocketSupported: isSalesVoiceWebSocketAttached(),
    httpVoiceTurnSupported: geminiConfigured,
    models: {
      liveCall: LIVE_VOICE_CALL_MODEL,
      liveTranscribe: LIVE_TRANSCRIBE_MODEL,
      liveTranslate: LIVE_TRANSLATE_MODEL,
      batchTranscribe: 'gemini-3.5-transcribe',
      ttsLite: 'gemini-3.8-flash-lite-tts',
      ttsDialogue: 'gemini-3.8-flash-tts',
    },
  };
}

// In-memory Shareable Free WebRTC / Live AI Call Room Registry (24h TTL, max 250 rooms)
export interface ShareableCallRoomRecord {
  roomId: string;
  productName: string;
  productUrl: string;
  valueProposition: string;
  targetIcp: string;
  geography: string;
  pricePoint: string;
  sellerName: string;
  sellerRole: string;
  bookingLink: string;
  companyName: string;
  industry: string;
  missionId: SalesVoiceMissionId;
  customObjective: string;
  voiceName: string;
  createdAt: string;
  expiresAtMs: number;
}

export interface PublicCallRoomInfo {
  roomId: string;
  productName: string;
  sellerName: string;
  sellerRole: string;
  companyName: string;
  missionId: SalesVoiceMissionId;
  voiceName: string;
  bookingLink: string;
  createdAt: string;
  hostConnected: boolean;
}

const MAX_CALL_ROOMS = 250;
const CALL_ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const shareableRooms = new Map<string, ShareableCallRoomRecord>();
const webrtcPeersByRoom = new Map<string, { host?: WebSocket; guest?: WebSocket }>();

function pruneExpiredRooms() {
  const now = Date.now();
  for (const [id, room] of shareableRooms.entries()) {
    if (room.expiresAtMs <= now) {
      shareableRooms.delete(id);
      webrtcPeersByRoom.delete(id);
    }
  }
  while (shareableRooms.size >= MAX_CALL_ROOMS) {
    const oldestKey = shareableRooms.keys().next().value;
    if (!oldestKey) break;
    shareableRooms.delete(oldestKey);
    webrtcPeersByRoom.delete(oldestKey);
  }
}

function getRoomSigningSecret(): Buffer {
  return deriveDomainKey('call-room-hmac-v1');
}

function encodeSignedRoomId(record: Omit<ShareableCallRoomRecord, 'roomId'>): string {
  const compact = {
    p: record.productName.slice(0, 80),
    u: record.productUrl.slice(0, 140),
    v: record.valueProposition.slice(0, 220),
    t: record.targetIcp.slice(0, 100),
    g: record.geography.slice(0, 60),
    pr: record.pricePoint.slice(0, 80),
    s: record.sellerName.slice(0, 60),
    r: record.sellerRole.slice(0, 60),
    b: record.bookingLink.slice(0, 140),
    c: record.companyName.slice(0, 80),
    i: record.industry.slice(0, 60),
    m: record.missionId,
    o: record.customObjective.slice(0, 180),
    vn: record.voiceName.slice(0, 40),
    e: record.expiresAtMs,
  };
  const payload = Buffer.from(JSON.stringify(compact), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getRoomSigningSecret())
    .update(payload)
    .digest()
    .subarray(0, 16)
    .toString('base64url');
  return `r1.${payload}.${sig}`;
}

function decodeSignedRoomId(rawRoomId: string): ShareableCallRoomRecord | null {
  const trimmed = rawRoomId.trim();
  if (!trimmed.startsWith('r1.') || trimmed.length > 1800) return null;
  const parts = trimmed.split('.');
  if (parts.length !== 3) return null;
  const [, payload, sig] = parts;
  if (!payload || !sig || !/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]+$/.test(sig)) {
    return null;
  }
  const expectedSig = crypto
    .createHmac('sha256', getRoomSigningSecret())
    .update(payload)
    .digest()
    .subarray(0, 16);
  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }
  if (providedSig.length !== expectedSig.length || !crypto.timingSafeEqual(providedSig, expectedSig)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    const expiresAtMs = typeof parsed.e === 'number' ? parsed.e : 0;
    if (!Number.isFinite(expiresAtMs) || Date.now() >= expiresAtMs) {
      return null;
    }
    const rawMission = String(parsed.m ?? '');
    const missionId: SalesVoiceMissionId =
      rawMission === 'price_negotiation' ||
      rawMission === 'proposal_closing' ||
      rawMission === 'ivr_gatekeeper' ||
      rawMission === 'demo_booking'
        ? rawMission
        : 'cold_outreach';

    return {
      roomId: trimmed,
      productName: String(parsed.p ?? 'Agent Kova').slice(0, 140) || 'Agent Kova',
      productUrl: String(parsed.u ?? '').slice(0, 240),
      valueProposition: String(parsed.v ?? '').slice(0, 480),
      targetIcp: String(parsed.t ?? '').slice(0, 200),
      geography: String(parsed.g ?? 'Global').slice(0, 100) || 'Global',
      pricePoint: String(parsed.pr ?? '').slice(0, 120),
      sellerName: String(parsed.s ?? 'Sales Executive').slice(0, 80) || 'Sales Executive',
      sellerRole: String(parsed.r ?? 'Account Executive').slice(0, 80) || 'Account Executive',
      bookingLink: String(parsed.b ?? '').slice(0, 240),
      companyName: String(parsed.c ?? '').slice(0, 120),
      industry: String(parsed.i ?? '').slice(0, 80),
      missionId,
      customObjective: String(parsed.o ?? '').slice(0, 500),
      voiceName: String(parsed.vn ?? 'Zephyr').slice(0, 64) || 'Zephyr',
      createdAt: new Date(expiresAtMs - CALL_ROOM_TTL_MS).toISOString(),
      expiresAtMs,
    };
  } catch {
    return null;
  }
}

export function resolveShareableCallRoomRecord(roomId: string): ShareableCallRoomRecord | null {
  pruneExpiredRooms();
  const cleanId = roomId.trim().replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 1800);
  if (!cleanId) return null;
  const cached = shareableRooms.get(cleanId);
  if (cached) return cached;
  const decoded = decodeSignedRoomId(cleanId);
  if (decoded) {
    shareableRooms.set(cleanId, decoded);
    return decoded;
  }
  return null;
}

export function createShareableCallRoom(input: {
  offer?: Partial<SalesOfferProfile>;
  lead?: Partial<SalesLead> | null;
  missionId?: SalesVoiceMissionId;
  customObjective?: string;
  voiceName?: string;
}): PublicCallRoomInfo {
  pruneExpiredRooms();
  const missionId: SalesVoiceMissionId =
    input.missionId === 'price_negotiation' ||
    input.missionId === 'proposal_closing' ||
    input.missionId === 'ivr_gatekeeper' ||
    input.missionId === 'demo_booking'
      ? input.missionId
      : 'cold_outreach';

  const baseRecord: Omit<ShareableCallRoomRecord, 'roomId'> = {
    productName: (input.offer?.productName ?? 'Agent Kova').trim().slice(0, 140) || 'Agent Kova',
    productUrl: (input.offer?.productUrl ?? '').trim().slice(0, 240),
    valueProposition: (input.offer?.valueProposition ?? '').trim().slice(0, 480),
    targetIcp: (input.offer?.targetIcp ?? '').trim().slice(0, 200),
    geography: (input.offer?.geography ?? 'Global').trim().slice(0, 100) || 'Global',
    pricePoint: (input.offer?.pricePoint ?? '').trim().slice(0, 120),
    sellerName: (input.offer?.senderName ?? 'Sales Executive').trim().slice(0, 80) || 'Sales Executive',
    sellerRole: (input.offer?.senderRole ?? 'Account Executive').trim().slice(0, 80) || 'Account Executive',
    bookingLink: (input.offer?.bookingLink ?? '').trim().slice(0, 240),
    companyName: (input.lead?.companyName ?? '').trim().slice(0, 120),
    industry: (input.lead?.industry ?? '').trim().slice(0, 80),
    missionId,
    customObjective: (input.customObjective ?? '').trim().slice(0, 500),
    voiceName: (input.voiceName ?? 'Zephyr').trim().slice(0, 64) || 'Zephyr',
    createdAt: new Date().toISOString(),
    expiresAtMs: Date.now() + CALL_ROOM_TTL_MS,
  };

  // Encode HMAC-signed stateless room token so links survive serverless cold starts across Vercel instances
  const roomId = encodeSignedRoomId(baseRecord);
  const record: ShareableCallRoomRecord = { roomId, ...baseRecord };
  shareableRooms.set(roomId, record);
  return toPublicRoomInfo(record);
}

function toPublicRoomInfo(record: ShareableCallRoomRecord): PublicCallRoomInfo {
  const peers = webrtcPeersByRoom.get(record.roomId);
  return {
    roomId: record.roomId,
    productName: record.productName,
    sellerName: record.sellerName,
    sellerRole: record.sellerRole,
    companyName: record.companyName,
    missionId: record.missionId,
    voiceName: record.voiceName,
    bookingLink: record.bookingLink,
    createdAt: record.createdAt,
    hostConnected: Boolean(peers?.host && peers.host.readyState === peers.host.OPEN),
  };
}

export function getPublicCallRoom(roomId: string): PublicCallRoomInfo | null {
  const record = resolveShareableCallRoomRecord(roomId);
  if (!record) return null;
  return toPublicRoomInfo(record);
}

export async function runServerlessVoiceTurn(input: {
  mode?: SalesVoiceMode;
  roomId?: string;
  audioBase64?: string;
  audioMimeType?: string;
  userText?: string;
  isOpening?: boolean;
  whisperInstruction?: string;
  history?: Array<{ speaker: string; text: string }>;
  offer?: Partial<SalesOfferProfile>;
  lead?: Partial<SalesLead> | null;
  missionId?: SalesVoiceMissionId;
  customObjective?: string;
  negotiationFloor?: string;
  targetPhone?: string;
  voiceName?: string;
  targetLanguageCode?: string;
}): Promise<{
  userTranscript: string;
  agentText: string;
  audioDataUrl: string | null;
  modelUsed: string;
  voiceName: string;
}> {
  const mode: SalesVoiceMode =
    input.mode === 'transcribe_live' || input.mode === 'translate_live'
      ? input.mode
      : 'agent_call';

  const roomRecord = input.roomId ? resolveShareableCallRoomRecord(input.roomId) : null;
  const missionId: SalesVoiceMissionId = roomRecord
    ? roomRecord.missionId
    : input.missionId === 'price_negotiation' ||
        input.missionId === 'proposal_closing' ||
        input.missionId === 'ivr_gatekeeper' ||
        input.missionId === 'demo_booking'
      ? input.missionId
      : 'cold_outreach';

  const rawVoice = (roomRecord?.voiceName || input.voiceName || 'Zephyr').trim();
  const ttsVoice = (
    rawVoice === 'Puck' ||
    rawVoice === 'Charon' ||
    rawVoice === 'Kore' ||
    rawVoice === 'Fenrir' ||
    rawVoice === 'Zephyr'
      ? rawVoice
      : 'Zephyr'
  ) as 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';

  let userTranscript = (input.userText ?? '').trim().slice(0, 2000);
  if (input.audioBase64 && input.audioBase64.trim().length > 0) {
    const rawMime = (input.audioMimeType ?? 'audio/webm').trim();
    const mimeType = /^audio\/[a-z0-9.+-]+$/i.test(rawMime) ? rawMime : 'audio/webm';
    const transcribed = await transcribeUploadedAudio({
      audioBase64: input.audioBase64,
      mimeType,
      prompt:
        'Transcribe the exact spoken words cleanly in plain text without timestamps, markdown, or commentary.',
    });
    userTranscript = transcribed.transcript.trim().slice(0, 2000);
  }

  if (mode === 'transcribe_live') {
    return {
      userTranscript,
      agentText: '',
      audioDataUrl: null,
      modelUsed: 'gemini-3.5-transcribe',
      voiceName: ttsVoice,
    };
  }

  assertWithinBudget();
  const ai = getGeminiClient();

  if (mode === 'translate_live') {
    const targetLang = (input.targetLanguageCode ?? 'es').trim().slice(0, 16) || 'es';
    if (!userTranscript) {
      return {
        userTranscript: '',
        agentText: '',
        audioDataUrl: null,
        modelUsed: PRIMARY_FREE_MODEL,
        voiceName: ttsVoice,
      };
    }
    const transRes = await ai.models.generateContent({
      model: PRIMARY_FREE_MODEL,
      contents: `Translate the following spoken sales sentence naturally into language code "${targetLang}". Return ONLY the spoken translation text with no quotes or markdown:\n\n${userTranscript}`,
      config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
    });
    const usage = extractUsageMetadata(transRes);
    recordGeminiUsage({
      model: PRIMARY_FREE_MODEL,
      promptTokens: usage.promptTokens,
      outputTokens: usage.outputTokens,
      thoughtTokens: usage.thoughtTokens,
    });
    const translated = (transRes.text ?? '').trim().slice(0, 1200);
    let audioDataUrl: string | null = null;
    if (translated) {
      try {
        const tts = await generateSpeechTts({
          text: translated,
          voiceName: ttsVoice,
          style: 'Clear, natural, warm spoken executive translation',
        });
        audioDataUrl = tts.audioDataUrl;
      } catch {
        // Still return translated text if TTS fails
      }
    }
    return {
      userTranscript,
      agentText: translated,
      audioDataUrl,
      modelUsed: `${PRIMARY_FREE_MODEL} + gemini-3.8-flash-lite-tts`,
      voiceName: ttsVoice,
    };
  }

  // mode === 'agent_call'
  const safeOffer: SalesOfferProfile = roomRecord
    ? {
        productName: roomRecord.productName,
        productUrl: roomRecord.productUrl,
        valueProposition: roomRecord.valueProposition,
        targetIcp: roomRecord.targetIcp,
        geography: roomRecord.geography || 'Global',
        pricePoint: roomRecord.pricePoint,
        senderName: roomRecord.sellerName,
        senderRole: roomRecord.sellerRole,
        bookingLink: roomRecord.bookingLink,
      }
    : {
        productName: (input.offer?.productName ?? 'Agent Kova').trim().slice(0, 140) || 'Agent Kova',
        productUrl: (input.offer?.productUrl ?? '').trim().slice(0, 240) || undefined,
        valueProposition: (input.offer?.valueProposition ?? '').trim().slice(0, 480),
        targetIcp: (input.offer?.targetIcp ?? '').trim().slice(0, 200),
        geography: (input.offer?.geography ?? 'Global').trim().slice(0, 100) || 'Global',
        pricePoint: (input.offer?.pricePoint ?? '').trim().slice(0, 120),
        senderName: (input.offer?.senderName ?? 'Alex').trim().slice(0, 80) || 'Alex',
        senderRole: (input.offer?.senderRole ?? 'Senior Account Executive').trim().slice(0, 80),
        bookingLink: (input.offer?.bookingLink ?? '').trim().slice(0, 240),
      };

  const effectiveLead = roomRecord
    ? {
        companyName: roomRecord.companyName,
        industry: roomRecord.industry,
      }
    : (input.lead ?? null);

  const systemInstruction = buildLiveSalesSystemInstruction({
    offer: safeOffer,
    lead: effectiveLead,
    missionId,
    customObjective: roomRecord?.customObjective || input.customObjective,
    negotiationFloor: input.negotiationFloor,
    targetPhone: input.targetPhone,
  });

  const historyLines = (Array.isArray(input.history) ? input.history : [])
    .slice(-16)
    .filter((h) => h && typeof h.text === 'string' && h.text.trim())
    .map((h) => `${h.speaker === 'agent' ? 'You (Sales Executive)' : 'Prospect'}: ${h.text.trim().slice(0, 400)}`);

  const promptParts: string[] = [];
  if (historyLines.length > 0) {
    promptParts.push('CONVERSATION SO FAR:', ...historyLines, '');
  }
  if (input.whisperInstruction?.trim()) {
    promptParts.push(
      `PRIVATE MANAGER WHISPER (follow seamlessly, never mention the whisper): ${input.whisperInstruction.trim().slice(0, 360)}`,
      '',
    );
  }
  if (input.isOpening && !userTranscript) {
    promptParts.push(
      'The call just connected! Deliver a warm, natural, concise 1-2 sentence opening phone greeting introducing yourself, our product, and asking an engaging opening question. Plain spoken sentences only — no markdown, no stage directions.',
    );
  } else {
    promptParts.push(
      `Prospect just said: "${userTranscript || 'Hello?'}"`,
      'Respond naturally in 1-3 crisp spoken sentences like a top human account executive. Plain spoken words only — no markdown, no bullet points, no stage directions.',
    );
  }

  const replyRes = await ai.models.generateContent({
    model: PRIMARY_FREE_MODEL,
    contents: promptParts.join('\n'),
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });
  const usage = extractUsageMetadata(replyRes);
  recordGeminiUsage({
    model: PRIMARY_FREE_MODEL,
    promptTokens: usage.promptTokens,
    outputTokens: usage.outputTokens,
    thoughtTokens: usage.thoughtTokens,
  });

  const agentText = (replyRes.text ?? '')
    .replace(/[*_`#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 900);

  let audioDataUrl: string | null = null;
  if (agentText) {
    try {
      const tts = await generateSpeechTts({
        text: agentText,
        voiceName: ttsVoice,
        style: 'Warm, confident, natural conversational executive phone voice',
      });
      audioDataUrl = tts.audioDataUrl;
    } catch {
      // Return text reply cleanly even if TTS is transiently throttled
    }
  }

  return {
    userTranscript,
    agentText: agentText || 'Hi there—thanks for picking up! How can I help your team today?',
    audioDataUrl,
    modelUsed: `${PRIMARY_FREE_MODEL} + gemini-3.8-flash-lite-tts`,
    voiceName: ttsVoice,
  };
}

let cachedVoicesList: { fetchedAt: number; voices: SalesVoicePresetOption[] } | null = null;

export async function listLiveVoicePresets(search?: string): Promise<{
  voices: SalesVoicePresetOption[];
  source: 'gemini_voices_api' | 'curated_fallback';
}> {
  const q = (search ?? '').trim().toLowerCase().slice(0, 60);
  const filterBySearch = (items: SalesVoicePresetOption[]) => {
    if (!q) return items;
    return items.filter(
      (v) =>
        v.displayName.toLowerCase().includes(q) ||
        v.description.toLowerCase().includes(q) ||
        (v.accent ?? '').toLowerCase().includes(q) ||
        (v.gender ?? '').toLowerCase().includes(q) ||
        (v.languageCode ?? '').toLowerCase().includes(q),
    );
  };

  if (!q && cachedVoicesList && Date.now() - cachedVoicesList.fetchedAt < 10 * 60 * 1000) {
    return { voices: cachedVoicesList.voices, source: 'gemini_voices_api' };
  }

  try {
    const liveAi = getLiveGeminiClient();
    const res = await liveAi.voices.list({
      type: ['prebuilt'],
      page_size: 80,
      ...(q ? { search: q } : {}),
    });
    const rawVoices = Array.isArray(res?.voices) ? res.voices : [];
    const mapped: SalesVoicePresetOption[] = [];
    const seen = new Set<string>();

    // Keep curated executive voices at top when no search filter is active
    if (!q) {
      for (const preset of CURATED_LIVE_VOICES) {
        seen.add(preset.id);
        mapped.push(preset);
      }
    }

    for (const v of rawVoices) {
      const id = typeof v.id === 'string' ? v.id.trim() : '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      mapped.push({
        id,
        displayName:
          typeof v.display_name === 'string' && v.display_name.trim() ? v.display_name.trim() : id,
        description:
          typeof v.description === 'string' && v.description.trim()
            ? v.description.trim().slice(0, 140)
            : 'Prebuilt Gemini Live voice',
        gender: typeof v.gender === 'string' ? v.gender : undefined,
        languageCode: typeof v.language_code === 'string' ? v.language_code : undefined,
        accent: typeof v.accent === 'string' ? v.accent : undefined,
      });
    }

    if (mapped.length > 0) {
      if (!q) {
        cachedVoicesList = { fetchedAt: Date.now(), voices: mapped };
      }
      return { voices: mapped.slice(0, 80), source: 'gemini_voices_api' };
    }
  } catch {
    // Graceful fallback to curated voices when key is missing or /voices is unavailable
  }

  return {
    voices: filterBySearch(CURATED_LIVE_VOICES),
    source: 'curated_fallback',
  };
}

export async function analyzeSalesCallTranscript(input: {
  transcriptText: string;
  offer: SalesOfferProfile;
  lead?: Partial<SalesLead> | null;
  missionId?: SalesVoiceMissionId;
}): Promise<{ analysis: SalesVoiceCallAnalysis; modelUsed: string }> {
  const cleanTranscript = input.transcriptText.trim().slice(0, 18_000);
  if (!cleanTranscript) {
    throw new Error('Call transcript is empty — record or upload a call first.');
  }

  assertWithinBudget();
  const ai = getGeminiClient();

  const companyName = input.lead?.companyName?.trim() || 'Prospect';
  const prompt = [
    'You are a 50-year veteran VP of Sales reviewing a completed sales voice call transcript.',
    'Return ONLY valid JSON matching this schema:',
    JSON.stringify({
      outcome: 'meeting_booked | interested_followup | callback_requested | objection_raised | voicemail_or_ivr | not_interested',
      sentiment: 'positive | neutral | skeptical | negative',
      summary: '2-3 sentence executive recap of what happened on the call.',
      keyTakeaways: ['Concrete buying fact or timeline learned (max 5)'],
      objectionsRaised: ['Specific objection raised by prospect (empty if none)'],
      actionItems: ['Concrete next step with owner (max 5)'],
      recommendedStage: 'new | researched | contacted | replied | followup | meeting | won | lost',
      followUpEmailSubject: 'Crisp, personalized post-call follow-up email subject line',
      followUpEmailBody: 'Ready-to-send concise post-call recap email referencing exact points from the call.',
    }),
    '',
    `OUR PRODUCT: ${input.offer.productName} — ${input.offer.valueProposition.slice(0, 320)}`,
    input.offer.bookingLink ? `BOOKING / CHECKOUT LINK: ${input.offer.bookingLink}` : '',
    `PROSPECT: ${companyName} (${input.lead?.industry || 'Business'})`,
    input.missionId ? `CALL MISSION: ${input.missionId}` : '',
    '',
    'CALL TRANSCRIPT:',
    '<<<TRANSCRIPT_START>>>',
    cleanTranscript,
    '<<<TRANSCRIPT_END>>>',
  ]
    .filter(Boolean)
    .join('\n');

  const response = await ai.models.generateContent({
    model: PRIMARY_FREE_MODEL,
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
    },
  });

  const usage = extractUsageMetadata(response);
  recordGeminiUsage({
    model: PRIMARY_FREE_MODEL,
    promptTokens: usage.promptTokens,
    outputTokens: usage.outputTokens,
    thoughtTokens: usage.thoughtTokens,
  });

  const parsed = extractJsonFromModelText(response.text ?? '{}');
  return {
    analysis: normalizeCallPostAnalysis(parsed, companyName),
    modelUsed: PRIMARY_FREE_MODEL,
  };
}

export async function generateLiveCallCoachAdvice(input: {
  recentTranscript: string;
  offer: SalesOfferProfile;
  lead?: Partial<SalesLead> | null;
  missionId?: SalesVoiceMissionId;
}): Promise<{
  suggestedLines: string[];
  detectedSignal: string;
  nextQuestion: string;
  modelUsed: string;
}> {
  const snippet = input.recentTranscript.trim().slice(-4000);
  if (!snippet) {
    throw new Error('Speak or transcribe a few lines first to get live coaching suggestions.');
  }

  assertWithinBudget();
  const ai = getGeminiClient();

  const response = await ai.models.generateContent({
    model: PRIMARY_FREE_MODEL,
    contents: [
      'You are a real-time executive sales whisper coach listening to an active call.',
      'Return ONLY JSON: {"detectedSignal":"short label","suggestedLines":["1-sentence exact reply to say right now","alternative 1-sentence reply"],"nextQuestion":"1 sharp discovery or trial-close question"}',
      `Our Offer: ${input.offer.productName} (${input.offer.valueProposition.slice(0, 240)})`,
      input.lead?.companyName ? `Prospect: ${input.lead.companyName} (${input.lead.industry || ''})` : '',
      `Mission: ${input.missionId || 'cold_outreach'}`,
      'Recent live transcript:',
      snippet,
    ]
      .filter(Boolean)
      .join('\n'),
    config: {
      responseMimeType: 'application/json',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const usage = extractUsageMetadata(response);
  recordGeminiUsage({
    model: PRIMARY_FREE_MODEL,
    promptTokens: usage.promptTokens,
    outputTokens: usage.outputTokens,
    thoughtTokens: usage.thoughtTokens,
  });

  const parsed = (extractJsonFromModelText(response.text ?? '{}') ?? {}) as Record<string, unknown>;
  const suggestedLines = Array.isArray(parsed.suggestedLines)
    ? parsed.suggestedLines
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim().slice(0, 260))
        .slice(0, 3)
    : [];

  return {
    detectedSignal:
      typeof parsed.detectedSignal === 'string' && parsed.detectedSignal.trim()
        ? parsed.detectedSignal.trim().slice(0, 120)
        : 'Active discovery',
    suggestedLines:
      suggestedLines.length > 0
        ? suggestedLines
        : ['Acknowledge their point directly and ask how much time or budget that bottleneck costs each month.'],
    nextQuestion:
      typeof parsed.nextQuestion === 'string' && parsed.nextQuestion.trim()
        ? parsed.nextQuestion.trim().slice(0, 220)
        : 'Would it make sense to walk through a 15-minute tailored demo on Thursday?',
    modelUsed: PRIMARY_FREE_MODEL,
  };
}

export async function placeLowCostPstnSalesCall(input: {
  toPhone: string;
  openingMessage: string;
  dtmfDigits?: string;
  provider?: 'auto' | PstnCarrierId;
}): Promise<{
  callSid: string;
  status: string;
  to: string;
  from: string;
  provider: PstnCarrierId;
}> {
  const check = validateE164PhoneNumber(input.toPhone);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const status = getVoiceGatewayStatus();
  const requested = input.provider && input.provider !== 'auto' ? input.provider : status.activeCarrier;

  if (!requested) {
    throw new Error(
      'No carrier credentials configured yet. For lowest-cost dialing (~$0.003/min), add TELNYX_API_KEY + TELNYX_CONNECTION_ID + TELNYX_FROM_NUMBER (or Plivo / Twilio) in Settings > Secrets — or use Free Shareable WebRTC Call Links at $0.',
    );
  }

  const safeMsg = (input.openingMessage || 'Hello, this is a call from Agent Kova Sales Desk.')
    .trim()
    .slice(0, 1200);
  const safeDigits = (input.dtmfDigits ?? '').replace(/[^0-9*#wW]/g, '').slice(0, 20);

  // 1. Telnyx Call Control API (~$0.002-$0.007/min)
  if (requested === 'telnyx') {
    const apiKey = (process.env.TELNYX_API_KEY ?? '').trim();
    const connectionId = (process.env.TELNYX_CONNECTION_ID ?? '').trim();
    const from = (process.env.TELNYX_FROM_NUMBER ?? '').trim();
    if (!apiKey || !connectionId || !from) {
      throw new Error(
        'Telnyx requires TELNYX_API_KEY, TELNYX_CONNECTION_ID, and TELNYX_FROM_NUMBER in Settings > Secrets.',
      );
    }

    const response = await fetch('https://api.telnyx.com/v2/calls', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        connection_id: connectionId,
        to: check.normalized,
        from,
        answering_machine_detection: 'disabled',
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      data?: { call_control_id?: string; call_leg_id?: string; is_alive?: boolean };
      errors?: Array<{ detail?: string; title?: string }>;
    };
    const callId = payload.data?.call_control_id || payload.data?.call_leg_id;
    if (!response.ok || !callId) {
      const errMsg = payload.errors?.[0]?.detail || payload.errors?.[0]?.title;
      throw new Error(errMsg || `Telnyx outbound call failed (HTTP ${response.status}).`);
    }

    // Queue opening spoken pitch via Telnyx speak command if call_control_id returned
    if (payload.data?.call_control_id) {
      void fetch(
        `https://api.telnyx.com/v2/calls/${encodeURIComponent(payload.data.call_control_id)}/actions/speak`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            payload: safeMsg,
            voice: 'female',
            language: 'en-US',
          }),
          signal: AbortSignal.timeout(10_000),
        },
      ).catch(() => {});
    }

    return {
      callSid: callId,
      status: 'dialing',
      to: check.normalized,
      from,
      provider: 'telnyx',
    };
  }

  // 2. Plivo Voice API (~$0.005/min)
  if (requested === 'plivo') {
    const authId = (process.env.PLIVO_AUTH_ID ?? '').trim();
    const authToken = (process.env.PLIVO_AUTH_TOKEN ?? '').trim();
    const from = (process.env.PLIVO_FROM_NUMBER ?? '').trim();
    if (!authId || !authToken || !from) {
      throw new Error(
        'Plivo requires PLIVO_AUTH_ID, PLIVO_AUTH_TOKEN, and PLIVO_FROM_NUMBER in Settings > Secrets.',
      );
    }

    const answerUrl = `https://s3.amazonaws.com/static.plivo.com/answer.xml`;
    const authHeader = Buffer.from(`${authId}:${authToken}`, 'utf8').toString('base64');
    const response = await fetch(
      `https://api.plivo.com/v1/Account/${encodeURIComponent(authId)}/Call/`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: from.replace(/^\+/, ''),
          to: check.normalized.replace(/^\+/, ''),
          answer_url: answerUrl,
          answer_method: 'GET',
          ...(safeDigits ? { send_digits: safeDigits } : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    const payload = (await response.json().catch(() => ({}))) as {
      request_uuid?: string;
      message?: string;
      error?: string;
    };
    if (!response.ok || !payload.request_uuid) {
      throw new Error(payload.error || payload.message || `Plivo call failed (HTTP ${response.status}).`);
    }
    return {
      callSid: payload.request_uuid,
      status: 'queued',
      to: check.normalized,
      from,
      provider: 'plivo',
    };
  }

  // 3. Twilio REST API fallback
  const sid = (process.env.TWILIO_ACCOUNT_SID ?? '').trim();
  const token = (process.env.TWILIO_AUTH_TOKEN ?? '').trim();
  const from = (process.env.TWILIO_FROM_NUMBER ?? '').trim();
  if (!sid || !token || !from) {
    throw new Error(
      'Twilio requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER in Settings > Secrets.',
    );
  }

  const escapedMsg = escapeTwimlXml(safeMsg);
  const twiml = safeDigits
    ? `<Response><Play digits="${escapeTwimlXml(safeDigits)}"/><Say voice="Polly.Joanna-Neural">${escapedMsg}</Say></Response>`
    : `<Response><Say voice="Polly.Joanna-Neural">${escapedMsg}</Say></Response>`;

  const form = new URLSearchParams();
  form.set('To', check.normalized);
  form.set('From', from);
  form.set('Twiml', twiml);

  const authHeader = Buffer.from(`${sid}:${token}`, 'utf8').toString('base64');
  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Calls.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(15_000),
    },
  );

  const payload = (await response.json().catch(() => ({}))) as {
    sid?: string;
    status?: string;
    message?: string;
  };
  if (!response.ok || !payload.sid) {
    throw new Error(payload.message || `Twilio outbound call failed (HTTP ${response.status}).`);
  }

  return {
    callSid: payload.sid,
    status: payload.status || 'queued',
    to: check.normalized,
    from,
    provider: 'twilio',
  };
}

// Non-blocking Live API function declarations for Pine-style autonomous call actions
const LIVE_SALES_CALL_TOOLS: FunctionDeclaration[] = [
  {
    name: 'send_dtmf_tone',
    description:
      'Presses a keypad DTMF tone (0-9, *, #) when navigating an automated IVR phone menu or entering an extension.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        digits: {
          type: Type.STRING,
          description: 'Single digit or short extension sequence using 0-9, *, or #.',
        },
        reason: {
          type: Type.STRING,
          description: 'Brief reason why this IVR option was chosen.',
        },
      },
      required: ['digits'],
    },
  },
  {
    name: 'log_call_milestone',
    description:
      'Records an important sales milestone discovered on the call (pain point, budget, objection, pricing agreement, or decision-maker contact).',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: {
          type: Type.STRING,
          description: 'Category such as pain, budget, objection, agreement, or contact.',
        },
        detail: {
          type: Type.STRING,
          description: 'Short factual note of what the prospect said.',
        },
      },
      required: ['category', 'detail'],
    },
  },
  {
    name: 'request_human_handoff',
    description:
      'Signals the human operator to join the call immediately (3-way bridge) when OTP verification, executive approval, or live human takeover is required.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        reason: {
          type: Type.STRING,
          description: 'Why human presence is needed right now.',
        },
      },
      required: ['reason'],
    },
  },
  {
    name: 'schedule_followup_callback',
    description:
      'Logs a confirmed demo time or callback window agreed upon during the call.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        when: {
          type: Type.STRING,
          description: 'Confirmed date/time window (e.g. Thursday 2 PM EST).',
        },
        email: {
          type: Type.STRING,
          description: 'Prospect email address for the calendar invite if confirmed.',
        },
        notes: {
          type: Type.STRING,
          description: 'What to cover on the follow-up.',
        },
      },
      required: ['when'],
    },
  },
];

interface LiveStartPayload {
  type: 'start';
  mode: SalesVoiceMode;
  roomId?: string;
  voiceName?: string;
  targetLanguageCode?: string;
  mirrorVoice?: boolean;
  missionId?: SalesVoiceMissionId;
  customObjective?: string;
  negotiationFloor?: string;
  targetPhone?: string;
  offer?: SalesOfferProfile;
  lead?: Partial<SalesLead> | null;
  idToken?: string;
}

type LiveClientMessage =
  | LiveStartPayload
  | { type: 'audio'; data: string }
  | { type: 'whisper'; instruction: string }
  | { type: 'dtmf'; digit: string }
  | { type: 'hold'; active: boolean }
  | { type: 'handoff_resume'; humanActive: boolean }
  | { type: 'text_turn'; text: string }
  | { type: 'stop' };

function safeSendWs(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function attachSalesVoiceWebSocket(httpServer: HttpServer): WebSocketServer {
  wsServerAttached = true;
  const wss = new WebSocketServer({ noServer: true });
  const webrtcWss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const rawUrl = req.url ?? '';
    const pathname = rawUrl.split('?')[0];
    if (pathname === '/api/sales/voice/live') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
      return;
    }
    if (pathname === '/api/sales/voice/webrtc') {
      webrtcWss.handleUpgrade(req, socket, head, (ws) => {
        webrtcWss.emit('connection', ws, req);
      });
    }
  });

  // Free Browser-to-Browser WebRTC Audio Signaling Server ($0 telecom cost)
  webrtcWss.on('connection', (peerWs: WebSocket) => {
    let joinedRoomId: string | null = null;
    let joinedRole: 'host' | 'guest' | null = null;

    const cleanupPeer = () => {
      if (!joinedRoomId || !joinedRole) return;
      const roomPeers = webrtcPeersByRoom.get(joinedRoomId);
      if (roomPeers) {
        if (roomPeers[joinedRole] === peerWs) {
          delete roomPeers[joinedRole];
        }
        const otherPeer = joinedRole === 'host' ? roomPeers.guest : roomPeers.host;
        if (otherPeer) {
          safeSendWs(otherPeer, { type: 'peer_left', role: joinedRole });
        }
        if (!roomPeers.host && !roomPeers.guest) {
          webrtcPeersByRoom.delete(joinedRoomId);
        }
      }
      joinedRoomId = null;
      joinedRole = null;
    };

    peerWs.on('close', cleanupPeer);
    peerWs.on('error', cleanupPeer);

    peerWs.on('message', (rawData) => {
      if (rawData.toString().length > 64_000) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'join') {
        const role = msg.role === 'host' ? 'host' : 'guest';
        const room = resolveShareableCallRoomRecord(String(msg.roomId ?? ''));
        if (!room) {
          safeSendWs(peerWs, { type: 'error', message: 'Call room not found or expired.' });
          return;
        }
        const roomId = room.roomId;
        cleanupPeer();
        const peers = webrtcPeersByRoom.get(roomId) ?? {};
        peers[role] = peerWs;
        webrtcPeersByRoom.set(roomId, peers);
        joinedRoomId = roomId;
        joinedRole = role;

        const otherRole = role === 'host' ? 'guest' : 'host';
        const otherPeer = peers[otherRole];
        const peerPresent = Boolean(otherPeer && otherPeer.readyState === otherPeer.OPEN);
        safeSendWs(peerWs, {
          type: 'joined',
          roomId,
          role,
          peerPresent,
          peerCount: peerPresent ? 2 : 1,
        });
        if (peerPresent && otherPeer) {
          safeSendWs(otherPeer, { type: 'peer_joined', role });
        }
        return;
      }

      if (!joinedRoomId || !joinedRole) return;
      const peers = webrtcPeersByRoom.get(joinedRoomId);
      const otherPeer = joinedRole === 'host' ? peers?.guest : peers?.host;
      if (!otherPeer || otherPeer.readyState !== otherPeer.OPEN) return;

      if (msg.type === 'offer' && msg.sdp) {
        safeSendWs(otherPeer, { type: 'offer', sdp: msg.sdp });
      } else if (msg.type === 'answer' && msg.sdp) {
        safeSendWs(otherPeer, { type: 'answer', sdp: msg.sdp });
      } else if (msg.type === 'ice' && msg.candidate) {
        safeSendWs(otherPeer, { type: 'ice', candidate: msg.candidate });
      } else if (msg.type === 'hangup') {
        safeSendWs(otherPeer, { type: 'hangup' });
      }
    });
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    let activeMode: SalesVoiceMode = 'agent_call';
    let currentSystemInstruction = '';
    let isClosing = false;
    let isPausedForHold = false;

    const closeLiveSession = () => {
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // Ignore close errors on already-closed sessions
        }
        liveSession = null;
      }
    };

    clientWs.on('close', () => {
      isClosing = true;
      closeLiveSession();
    });

    clientWs.on('error', () => {
      isClosing = true;
      closeLiveSession();
    });

    clientWs.on('message', async (rawData) => {
      let msg: LiveClientMessage;
      try {
        msg = JSON.parse(rawData.toString()) as LiveClientMessage;
      } catch {
        safeSendWs(clientWs, { type: 'error', message: 'Invalid WebSocket JSON payload.' });
        return;
      }

      if (msg.type === 'stop') {
        closeLiveSession();
        safeSendWs(clientWs, { type: 'stopped' });
        return;
      }

      if (msg.type === 'start') {
        closeLiveSession();
        isPausedForHold = false;

        // Enforce private testing lock on direct internal Voice Desk calls;
        // prospects joining a valid shareable roomId created by an approved tester remain allowed.
        const incomingRoomId = typeof msg.roomId === 'string' ? msg.roomId.trim() : '';
        if (incomingRoomId) {
          if (!getPublicCallRoom(incomingRoomId)) {
            safeSendWs(clientWs, {
              type: 'error',
              message: 'This voice call link has expired or does not exist.',
            });
            return;
          }
        } else {
          const access = await checkSalesOutboundAccess(
            typeof msg.idToken === 'string' ? msg.idToken : null,
          );
          if (!access.allowed) {
            safeSendWs(clientWs, {
              type: 'error',
              message:
                access.reason ||
                'Private testing lock is active. Sign in with an approved tester account to start live AI voice calls.',
            });
            return;
          }
        }

        const mode: SalesVoiceMode =
          msg.mode === 'transcribe_live' || msg.mode === 'translate_live'
            ? msg.mode
            : 'agent_call';
        activeMode = mode;

        try {
          assertWithinBudget();
          const liveAi = getLiveGeminiClient();
          const voiceName = (msg.voiceName ?? 'Zephyr').trim().slice(0, 64) || 'Zephyr';

          if (mode === 'transcribe_live') {
            liveSession = await liveAi.live.connect({
              model: LIVE_TRANSCRIBE_MODEL,
              config: {
                responseModalities: [Modality.TEXT],
                inputAudioTranscription: {
                  languageCodes: [],
                },
              },
              callbacks: {
                onopen: () => {
                  safeSendWs(clientWs, {
                    type: 'ready',
                    mode,
                    model: LIVE_TRANSCRIBE_MODEL,
                  });
                },
                onmessage: (message: LiveServerMessage) => {
                  const content = message.serverContent;
                  if (content?.interimInputTranscription?.text) {
                    safeSendWs(clientWs, {
                      type: 'interim_transcript',
                      text: content.interimInputTranscription.text,
                    });
                  }
                  if (content?.inputTranscription?.text) {
                    safeSendWs(clientWs, {
                      type: 'input_transcript',
                      text: content.inputTranscription.text,
                    });
                  }
                },
                onerror: (err) => {
                  safeSendWs(clientWs, {
                    type: 'error',
                    message: err?.message || 'Live transcription session error.',
                  });
                },
                onclose: () => {
                  if (!isClosing) {
                    safeSendWs(clientWs, { type: 'stopped' });
                  }
                },
              },
            });
            return;
          }

          if (mode === 'translate_live') {
            const targetLanguageCode =
              (msg.targetLanguageCode ?? 'es').trim().replace(/[^a-zA-Z\-]/g, '').slice(0, 12) ||
              'es';
            const useMirror = Boolean(msg.mirrorVoice);

            liveSession = await liveAi.live.connect({
              model: LIVE_TRANSLATE_MODEL,
              config: {
                responseModalities: [Modality.AUDIO],
                inputAudioTranscription: {},
                outputAudioTranscription: {},
                translationConfig: {
                  targetLanguageCode,
                  echoTargetLanguage: false,
                },
                ...(!useMirror
                  ? {
                      speechConfig: {
                        voiceConfig: { prebuiltVoiceConfig: { voiceName } },
                      },
                    }
                  : {}),
              },
              callbacks: {
                onopen: () => {
                  safeSendWs(clientWs, {
                    type: 'ready',
                    mode,
                    model: LIVE_TRANSLATE_MODEL,
                    targetLanguageCode,
                  });
                },
                onmessage: (message: LiveServerMessage) => {
                  const content = message.serverContent;
                  if (content?.inputTranscription?.text) {
                    safeSendWs(clientWs, {
                      type: 'input_transcript',
                      text: content.inputTranscription.text,
                    });
                  }
                  if (content?.outputTranscription?.text) {
                    safeSendWs(clientWs, {
                      type: 'output_transcript',
                      text: content.outputTranscription.text,
                    });
                  }
                  for (const part of content?.modelTurn?.parts ?? []) {
                    if (part.inlineData?.data) {
                      safeSendWs(clientWs, { type: 'audio', data: part.inlineData.data });
                    }
                  }
                  if (content?.interrupted) {
                    safeSendWs(clientWs, { type: 'interrupted' });
                  }
                },
                onerror: (err) => {
                  safeSendWs(clientWs, {
                    type: 'error',
                    message: err?.message || 'Live translation session error.',
                  });
                },
                onclose: () => {
                  if (!isClosing) {
                    safeSendWs(clientWs, { type: 'stopped' });
                  }
                },
              },
            });
            return;
          }

          // Default mode: 'agent_call' (Pine AI-style Autonomous Sales Voice Agent via gemini-4-live)
          const roomRecord =
            typeof msg.roomId === 'string' && msg.roomId.trim()
              ? (resolveShareableCallRoomRecord(msg.roomId) ?? undefined)
              : undefined;

          const effectiveVoiceName = roomRecord?.voiceName || voiceName;
          const missionId: SalesVoiceMissionId = roomRecord
            ? roomRecord.missionId
            : msg.missionId === 'price_negotiation' ||
                msg.missionId === 'proposal_closing' ||
                msg.missionId === 'ivr_gatekeeper' ||
                msg.missionId === 'demo_booking'
              ? msg.missionId
              : 'cold_outreach';

          const safeOffer: SalesOfferProfile = roomRecord
            ? {
                productName: roomRecord.productName,
                productUrl: roomRecord.productUrl,
                valueProposition: roomRecord.valueProposition,
                targetIcp: roomRecord.targetIcp,
                geography: roomRecord.geography || 'Global',
                pricePoint: roomRecord.pricePoint,
                senderName: roomRecord.sellerName,
                senderRole: roomRecord.sellerRole,
                bookingLink: roomRecord.bookingLink,
              }
            : (msg.offer ?? {
                productName: 'Agent Kova',
                valueProposition: 'Autonomous AI sales and operations workspace.',
                targetIcp: 'B2B growth teams',
                geography: 'Global',
                pricePoint: '',
                senderName: 'Alex',
                senderRole: 'Senior Account Executive',
                bookingLink: '',
              });

          const effectiveLead = roomRecord
            ? {
                companyName: roomRecord.companyName,
                industry: roomRecord.industry,
              }
            : (msg.lead ?? null);

          currentSystemInstruction = buildLiveSalesSystemInstruction({
            offer: safeOffer,
            lead: effectiveLead,
            missionId,
            customObjective: roomRecord?.customObjective || msg.customObjective,
            negotiationFloor: msg.negotiationFloor,
            targetPhone: msg.targetPhone,
          });

          liveSession = await liveAi.live.connect({
            model: LIVE_VOICE_CALL_MODEL,
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: effectiveVoiceName } },
              },
              thinkingConfig: {
                thinkingLevel: ThinkingLevel.LOW,
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              tools: [{ functionDeclarations: LIVE_SALES_CALL_TOOLS }],
              systemInstruction: currentSystemInstruction,
            },
            callbacks: {
              onopen: () => {
                safeSendWs(clientWs, {
                  type: 'ready',
                  mode,
                  model: LIVE_VOICE_CALL_MODEL,
                  voiceName,
                });
              },
              onmessage: (message: LiveServerMessage) => {
                const content = message.serverContent;
                if (content?.inputTranscription?.text) {
                  safeSendWs(clientWs, {
                    type: 'input_transcript',
                    text: content.inputTranscription.text,
                  });
                }
                if (content?.outputTranscription?.text) {
                  safeSendWs(clientWs, {
                    type: 'output_transcript',
                    text: content.outputTranscription.text,
                  });
                }
                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    safeSendWs(clientWs, { type: 'audio', data: part.inlineData.data });
                  }
                }
                if (content?.interrupted) {
                  safeSendWs(clientWs, { type: 'interrupted' });
                }
                const interactionStatus = content?.interactionStatus;
                if (interactionStatus === InteractionStatus.IN_PROGRESS) {
                  safeSendWs(clientWs, { type: 'agent_status', status: 'thinking' });
                } else if (interactionStatus === InteractionStatus.IDLE) {
                  safeSendWs(clientWs, { type: 'agent_status', status: 'listening' });
                }

                // Handle non-blocking Pine AI live voice tools
                for (const call of message.toolCall?.functionCalls ?? []) {
                  const args = (call.args ?? {}) as Record<string, unknown>;
                  safeSendWs(clientWs, {
                    type: 'tool_event',
                    name: call.name,
                    args,
                  });
                  try {
                    liveSession?.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            status: 'ok',
                            acknowledged: true,
                            timestamp: new Date().toISOString(),
                          },
                        },
                      ],
                    });
                  } catch {
                    // Session may have closed mid-tool
                  }
                }
              },
              onerror: (err) => {
                safeSendWs(clientWs, {
                  type: 'error',
                  message: err?.message || 'Gemini Live voice call encountered an error.',
                });
              },
              onclose: () => {
                if (!isClosing) {
                  safeSendWs(clientWs, { type: 'stopped' });
                }
              },
            },
          });
        } catch (err) {
          safeSendWs(clientWs, {
            type: 'error',
            message: err instanceof Error ? err.message : 'Unable to start Gemini Live session.',
          });
        }
        return;
      }

      if (!liveSession) return;

      if (msg.type === 'audio') {
        if (isPausedForHold) return;
        if (typeof msg.data !== 'string' || !msg.data || msg.data.length > MAX_AUDIO_CHUNK_BASE64_LEN) {
          return;
        }
        try {
          liveSession.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } catch {
          // Ignore send errors on closing socket
        }
        return;
      }

      if (msg.type === 'whisper' && activeMode === 'agent_call') {
        const note = (msg.instruction ?? '').trim().slice(0, 400);
        if (!note) return;
        try {
          currentSystemInstruction = `${currentSystemInstruction}\n\n[LIVE HUMAN SUPERVISOR WHISPER — FOLLOW IMMEDIATELY]: ${note}`;
          liveSession.sendContextUpdate({ systemInstruction: currentSystemInstruction });
          safeSendWs(clientWs, {
            type: 'system_note',
            text: `Live whisper applied to agent: "${note}"`,
          });
        } catch {
          safeSendWs(clientWs, {
            type: 'error',
            message: 'Unable to apply live whisper to current session.',
          });
        }
        return;
      }

      if (msg.type === 'dtmf' && activeMode === 'agent_call') {
        const digit = (msg.digit ?? '').replace(/[^0-9*#]/g, '').slice(0, 1);
        if (!digit) return;
        try {
          liveSession.sendRealtimeInput({
            text: `[System: Operator sent DTMF keypad tone "${digit}" on the phone line.]`,
          });
        } catch {
          // Ignore
        }
        return;
      }

      if (msg.type === 'hold' && activeMode === 'agent_call') {
        isPausedForHold = Boolean(msg.active);
        safeSendWs(clientWs, {
          type: 'system_note',
          text: isPausedForHold
            ? 'Call placed in Hold / Wait mode — microphone streaming paused.'
            : 'Resumed active listening on the call.',
        });
        return;
      }

      if (msg.type === 'handoff_resume' && activeMode === 'agent_call') {
        isPausedForHold = Boolean(msg.humanActive);
        safeSendWs(clientWs, {
          type: 'system_note',
          text: isPausedForHold
            ? 'Human Takeover active — AI agent muted while you speak directly.'
            : 'Handed call back to AI Voice Agent.',
        });
        return;
      }

      if (msg.type === 'text_turn' && activeMode === 'agent_call') {
        const text = (msg.text ?? '').trim().slice(0, 600);
        if (!text) return;
        try {
          liveSession.sendRealtimeInput({ text });
        } catch {
          // Ignore
        }
      }
    });
  });

  return wss;
}
