import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileAudio,
  Grid3X3,
  Headphones,
  Languages,
  Link2,
  Loader2,
  Mail,
  Mic,
  MicOff,
  Pause,
  Phone,
  PhoneCall,
  PhoneForwarded,
  PhoneOff,
  Play,
  Radio,
  Send,
  ShieldCheck,
  Sparkles,
  Upload,
  UserCheck,
  Volume2,
} from 'lucide-react';
import { getFirebaseIdToken } from '../../lib/firebase';
import { buildCallLinkEmailInviteSnippet } from '../../lib/salesMailEngine';
import {
  buildVoicemailDropScript,
  computeVoiceDeskStats,
  CURATED_LIVE_VOICES,
  DTMF_FREQUENCIES,
  float32ToPcm16Base64,
  formatCallDuration,
  pcm16Base64ToFloat32,
  TRANSLATE_TARGET_LANGUAGES,
  validateE164PhoneNumber,
  VOICE_CALL_MISSIONS,
} from '../../lib/salesVoiceEngine';
import type {
  SalesLead,
  SalesOfferProfile,
  SalesStage,
  SalesVoiceCallAnalysis,
  SalesVoiceCallLog,
  SalesVoiceMissionId,
  SalesVoiceMode,
  SalesVoicePresetOption,
  SalesVoiceTranscriptEntry,
} from '../../lib/types';

interface VoiceGatewayStatus {
  geminiConfigured: boolean;
  pstnConfigured: boolean;
  pstnProvider: string | null;
  activeCarrier?: 'telnyx' | 'plivo' | 'twilio' | null;
  carriers?: {
    telnyx: boolean;
    plivo: boolean;
    twilio: boolean;
  };
  webrtcFreeRoomsEnabled?: boolean;
  websocketSupported?: boolean;
  httpVoiceTurnSupported?: boolean;
  testingLockActive?: boolean;
  callerAuthorized?: boolean;
  models: {
    liveCall: string;
    liveTranscribe: string;
    liveTranslate: string;
    batchTranscribe: string;
    ttsLite: string;
    ttsDialogue: string;
  };
}

interface ShareableCallRoomState {
  roomId: string;
  shareUrl: string;
  productName: string;
  companyName?: string;
}

interface LiveCoachSuggestion {
  detectedSignal: string;
  suggestedLines: string[];
  nextQuestion: string;
  modelUsed: string;
}

interface SalesVoiceDeskPanelProps {
  lead: SalesLead | null;
  allLeads: SalesLead[];
  offer: SalesOfferProfile;
  onUpdateLeadPhone: (leadId: string, phone: string) => void;
  onSaveCallLog: (leadId: string | null, log: SalesVoiceCallLog) => void;
  onApplyStage: (leadId: string, stage: SalesStage) => void;
  onLoadFollowUpEmail: (params: {
    leadId?: string;
    to?: string;
    subject: string;
    body: string;
  }) => void;
  onInsertCallLinkInEmail?: (params: {
    leadId?: string;
    to?: string;
    subject: string;
    snippet: string;
  }) => void;
  standaloneCallLogs: SalesVoiceCallLog[];
}

type StudioSubTab = 'recording' | 'voicemail' | 'history';

const KEYPAD_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'] as const;
const WEBRTC_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

function resolveVoiceWsOrigin(): string {
  const custom = (import.meta.env.VITE_VOICE_WS_URL as string | undefined)?.trim();
  if (custom && /^wss?:\/\//i.test(custom)) {
    return custom.replace(/\/+$/, '');
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}`;
}

function buildLiveWsUrl(): string {
  return `${resolveVoiceWsOrigin()}/api/sales/voice/live`;
}

function buildWebRtcWsUrl(): string {
  return `${resolveVoiceWsOrigin()}/api/sales/voice/webrtc`;
}

async function blobToBase64Payload(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not encode recorded microphone audio.'));
    reader.readAsDataURL(blob);
  });
}

function outcomeLabel(outcome: SalesVoiceCallAnalysis['outcome']): string {
  switch (outcome) {
    case 'meeting_booked':
      return 'Meeting Booked';
    case 'interested_followup':
      return 'Interested Follow-Up';
    case 'callback_requested':
      return 'Callback Requested';
    case 'objection_raised':
      return 'Objection Raised';
    case 'voicemail_or_ivr':
      return 'Voicemail / IVR';
    case 'not_interested':
      return 'Not Interested';
  }
}

export function SalesVoiceDeskPanel({
  lead,
  allLeads,
  offer,
  onUpdateLeadPhone,
  onSaveCallLog,
  onApplyStage,
  onLoadFollowUpEmail,
  onInsertCallLinkInEmail,
  standaloneCallLogs,
}: SalesVoiceDeskPanelProps) {
  // Gateway status & dynamic voices
  const [gatewayStatus, setGatewayStatus] = useState<VoiceGatewayStatus | null>(null);
  const [voices, setVoices] = useState<SalesVoicePresetOption[]>(CURATED_LIVE_VOICES);
  const [voiceSearch, setVoiceSearch] = useState('');
  const [loadingVoices, setLoadingVoices] = useState(false);

  // Core Call Configuration
  const [mode, setMode] = useState<SalesVoiceMode>('agent_call');
  const [missionId, setMissionId] = useState<SalesVoiceMissionId>('cold_outreach');
  const [phoneNumber, setPhoneNumber] = useState(lead?.contactPhone ?? '');
  const [voiceName, setVoiceName] = useState('Zephyr');
  const [targetLanguageCode, setTargetLanguageCode] = useState('es');
  const [mirrorVoice, setMirrorVoice] = useState(false);
  const [customObjective, setCustomObjective] = useState('');
  const [negotiationFloor, setNegotiationFloor] = useState('');

  // Active Live Session State
  const [callState, setCallState] = useState<'idle' | 'connecting' | 'live' | 'error'>('idle');
  const [voiceTransport, setVoiceTransport] = useState<'websocket' | 'http'>('websocket');
  const [isRecordingTurn, setIsRecordingTurn] = useState(false);
  const [sendingHttpTurn, setSendingHttpTurn] = useState(false);
  const [agentActivity, setAgentActivity] = useState<'listening' | 'speaking' | 'thinking'>('listening');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isOnHold, setIsOnHold] = useState(false);
  const [humanTakeover, setHumanTakeover] = useState(false);
  const [handoffAlert, setHandoffAlert] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [showKeypad, setShowKeypad] = useState(false);
  const [dtmfHistory, setDtmfHistory] = useState<string[]>([]);

  // Transcript, Whisper, & Coaching
  const [transcript, setTranscript] = useState<SalesVoiceTranscriptEntry[]>([]);
  const [interimText, setInterimText] = useState('');
  const [whisperInput, setWhisperInput] = useState('');
  const [textTurnInput, setTextTurnInput] = useState('');
  const [liveCoach, setLiveCoach] = useState<LiveCoachSuggestion | null>(null);
  const [loadingCoach, setLoadingCoach] = useState(false);
  const [postAnalysis, setPostAnalysis] = useState<SalesVoiceCallAnalysis | null>(null);
  const [analyzingCall, setAnalyzingCall] = useState(false);

  // Low-Cost PSTN Dialing & $0 Shareable WebRTC Rooms
  const [pstnCarrier, setPstnCarrier] = useState<'auto' | 'telnyx' | 'plivo' | 'twilio'>('auto');
  const [dialingPstn, setDialingPstn] = useState(false);
  const [pstnResult, setPstnResult] = useState<{
    callSid: string;
    status: string;
    to: string;
    provider?: string;
  } | null>(null);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [activeRoom, setActiveRoom] = useState<ShareableCallRoomState | null>(null);
  const [hostWebRtcState, setHostWebRtcState] = useState<'idle' | 'waiting' | 'connected'>('idle');
  const [hostWebRtcMuted, setHostWebRtcMuted] = useState(false);
  const hostWsRef = useRef<WebSocket | null>(null);
  const hostPcRef = useRef<RTCPeerConnection | null>(null);
  const hostStreamRef = useRef<MediaStream | null>(null);
  const hostRemoteAudioRef = useRef<HTMLAudioElement | null>(null);

  // Lower Studio Tools (Recording Transcription, Voicemail Drop / Rehearsal, Call History)
  const [studioTab, setStudioTab] = useState<StudioSubTab>('recording');
  const [pastedTranscript, setPastedTranscript] = useState('');
  const [transcribingFile, setTranscribingFile] = useState(false);
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [voicemailMode, setVoicemailMode] = useState<'voicemail' | 'rehearsal'>('voicemail');
  const [voicemailScript, setVoicemailScript] = useState(() =>
    buildVoicemailDropScript({ offer, lead, missionId: 'cold_outreach' }),
  );
  const [synthesizingAudio, setSynthesizingAudio] = useState(false);
  const [generatedAudioUrl, setGeneratedAudioUrl] = useState<string | null>(null);
  const [generatedAudioModel, setGeneratedAudioModel] = useState<string | null>(null);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);

  // Banner / Copy feedback
  const [voiceNotice, setVoiceNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Refs for real-time audio & WebSocket (prevent stale closures inside onaudioprocess)
  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const isMutedRef = useRef(false);
  const isOnHoldRef = useRef(false);
  const humanTakeoverRef = useRef(false);
  const callStartedAtRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const transcriptRef = useRef<SalesVoiceTranscriptEntry[]>([]);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const httpAudioElRef = useRef<HTMLAudioElement | null>(null);
  const pendingWhisperRef = useRef<string | null>(null);

  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);

  // Keep refs in sync with UI toggles
  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);
  useEffect(() => {
    isOnHoldRef.current = isOnHold;
  }, [isOnHold]);
  useEffect(() => {
    humanTakeoverRef.current = humanTakeover;
  }, [humanTakeover]);

  // Sync phone number & voicemail script when lead or mission changes
  useEffect(() => {
    setPhoneNumber(lead?.contactPhone ?? '');
  }, [lead?.id, lead?.contactPhone]);

  useEffect(() => {
    if (voicemailMode === 'voicemail') {
      setVoicemailScript(buildVoicemailDropScript({ offer, lead, missionId }));
    } else {
      const targetName = lead?.companyName || 'your prospect';
      const sender = offer.senderName || 'Alex';
      setVoicemailScript(
        `Alex: Hi, this is ${sender} calling from ${offer.productName}. Do you have 30 seconds?\n` +
          `Sam: |yeah| Make it quick, we're swamped right now.\n` +
          `Alex: Totally fair. I noticed ${targetName} is scaling fast—teams like yours usually lose hours on manual follow-ups. How are you handling that today?\n` +
          `Sam: |mhm| Mostly spreadsheets and email right now, and honestly a few deals slip through.\n` +
          `Alex: That's exact reason I called. If I show you a 10-minute workflow that plugs right into your stack on Thursday at 2 PM, worth a look?`,
      );
    }
  }, [lead?.id, missionId, offer.productName, offer.senderName, voicemailMode]);

  // Fetch gateway status & dynamic Gemini voices on mount
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const idToken = await getFirebaseIdToken();
        const r = await fetch('/api/sales/voice/status', {
          headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
        });
        const data = (r.ok ? await r.json() : null) as VoiceGatewayStatus | null;
        if (active && data) setGatewayStatus(data);
      } catch {
        // Ignore transient status fetch failure
      }
    })();

    setLoadingVoices(true);
    fetch('/api/sales/voice/voices')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { voices?: SalesVoicePresetOption[] } | null) => {
        if (active && Array.isArray(data?.voices) && data.voices.length > 0) {
          setVoices(data.voices);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingVoices(false);
      });

    return () => {
      active = false;
    };
  }, []);

  // Auto-scroll transcript as live lines stream in
  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [transcript.length, interimText]);

  const activeMission = useMemo(
    () => VOICE_CALL_MISSIONS.find((m) => m.id === missionId) ?? VOICE_CALL_MISSIONS[0],
    [missionId],
  );

  const filteredVoices = useMemo(() => {
    const q = voiceSearch.trim().toLowerCase();
    if (!q) return voices;
    return voices.filter(
      (v) =>
        v.displayName.toLowerCase().includes(q) ||
        v.description.toLowerCase().includes(q) ||
        (v.accent ?? '').toLowerCase().includes(q) ||
        (v.gender ?? '').toLowerCase().includes(q),
    );
  }, [voices, voiceSearch]);

  const deskStats = useMemo(
    () => computeVoiceDeskStats(allLeads, standaloneCallLogs),
    [allLeads, standaloneCallLogs],
  );

  const visibleCallLogs = useMemo(() => {
    if (lead) {
      return [...(lead.callLogs ?? []), ...standaloneCallLogs];
    }
    return [...allLeads.flatMap((l) => l.callLogs ?? []), ...standaloneCallLogs].sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt),
    );
  }, [lead, allLeads, standaloneCallLogs]);

  const appendTranscript = (
    speaker: SalesVoiceTranscriptEntry['speaker'],
    text: string,
    dtmfTone?: string,
  ) => {
    const clean = text.trim();
    if (!clean) return;
    setTranscript((prev) => {
      const last = prev[prev.length - 1];
      // Merge consecutive streaming chunks from the same speaker within 6 seconds
      if (
        last &&
        last.speaker === speaker &&
        !dtmfTone &&
        !last.dtmfTone &&
        speaker !== 'system' &&
        Date.now() - new Date(last.timestamp).getTime() < 6000
      ) {
        const joined = `${last.text} ${clean}`.replace(/\s+/g, ' ').trim();
        return [...prev.slice(0, -1), { ...last, text: joined }];
      }
      return [
        ...prev,
        {
          id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          speaker,
          text: clean,
          timestamp: new Date().toISOString(),
          dtmfTone,
        },
      ];
    });
  };

  const stopAllPlayback = () => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Ignore already stopped sources
      }
    }
    activeSourcesRef.current.clear();
    if (httpAudioElRef.current) {
      try {
        httpAudioElRef.current.pause();
        httpAudioElRef.current.currentTime = 0;
      } catch {
        // Ignore
      }
      httpAudioElRef.current = null;
    }
    if (outputAudioCtxRef.current) {
      nextStartTimeRef.current = outputAudioCtxRef.current.currentTime;
    }
  };

  const playWavAudioDataUrl = (audioDataUrl: string) => {
    stopAllPlayback();
    try {
      const audio = new Audio(audioDataUrl);
      httpAudioElRef.current = audio;
      setAgentActivity('speaking');
      audio.onended = () => {
        if (httpAudioElRef.current === audio) httpAudioElRef.current = null;
        setAgentActivity('listening');
      };
      audio.onerror = () => {
        if (httpAudioElRef.current === audio) httpAudioElRef.current = null;
        setAgentActivity('listening');
      };
      void audio.play().catch(() => {
        setAgentActivity('listening');
      });
    } catch {
      setAgentActivity('listening');
    }
  };

  const playPcm24kChunk = (base64Pcm: string) => {
    const float32 = pcm16Base64ToFloat32(base64Pcm);
    if (float32.length === 0) return;
    if (!outputAudioCtxRef.current) {
      outputAudioCtxRef.current = new AudioContext({ sampleRate: 24000 });
      nextStartTimeRef.current = outputAudioCtxRef.current.currentTime;
    }
    const ctx = outputAudioCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, nextStartTimeRef.current);
    nextStartTimeRef.current = startAt + buffer.duration;
    activeSourcesRef.current.add(source);
    setAgentActivity('speaking');

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        setAgentActivity('listening');
      }
    };
    source.start(startAt);
  };

  const playLocalDtmfTone = (digit: string) => {
    const freqs = DTMF_FREQUENCIES[digit];
    if (!freqs) return;
    try {
      const ctx = new AudioContext();
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
      gain.connect(ctx.destination);

      for (const freq of freqs) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, ctx.currentTime);
        osc.connect(gain);
        osc.start();
        osc.stop(ctx.currentTime + 0.18);
      }
      setTimeout(() => {
        void ctx.close().catch(() => {});
      }, 260);
    } catch {
      // Ignore autoplay restrictions in headless browsers
    }
  };

  const teardownMediaAndSocket = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    stopAllPlayback();
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      void inputAudioCtxRef.current.close().catch(() => {});
      inputAudioCtxRef.current = null;
    }
    if (outputAudioCtxRef.current) {
      void outputAudioCtxRef.current.close().catch(() => {});
      outputAudioCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'stop' }));
        }
        wsRef.current.close();
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    mediaRecorderRef.current = null;
    recordedChunksRef.current = [];
    setIsRecordingTurn(false);
    setSendingHttpTurn(false);
    setMicLevel(0);
    setInterimText('');
  };

  useEffect(() => {
    return () => {
      teardownMediaAndSocket();
    };
  }, []);

  const handleStartLiveSession = async () => {
    setVoiceNotice(null);
    setHandoffAlert(null);
    setPostAnalysis(null);
    setLiveCoach(null);
    setDtmfHistory([]);
    setIsOnHold(false);
    setHumanTakeover(false);
    setIsMuted(false);
    setTranscript([]);
    setInterimText('');
    setElapsedSec(0);
    setCallState('connecting');

    if (lead && phoneNumber.trim() && phoneNumber.trim() !== (lead.contactPhone ?? '')) {
      onUpdateLeadPhone(lead.id, phoneNumber.trim());
    }

    let micStream: MediaStream | null = null;
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      }
    } catch (micErr) {
      // Allow text-driven live agent testing if mic permission is denied in agent_call mode
      if (mode !== 'agent_call') {
        setCallState('error');
        setVoiceNotice({
          ok: false,
          text:
            micErr instanceof Error
              ? `Microphone access required for ${mode === 'transcribe_live' ? 'Live Transcribe' : 'Live Translate'}: ${micErr.message}`
              : 'Microphone permission was denied.',
        });
        return;
      }
      setVoiceNotice({
        ok: true,
        text: 'Microphone unavailable — connected in Text-to-Voice Live mode so you can still hear the agent and type prospect replies.',
      });
    }

    const sendHttpVoiceTurn = async (params: {
      audioBase64?: string;
      audioMimeType?: string;
      userText?: string;
      isOpening?: boolean;
    }): Promise<boolean> => {
      setSendingHttpTurn(true);
      setAgentActivity('thinking');
      try {
        const idToken = await getFirebaseIdToken();
        const whisperInstruction = pendingWhisperRef.current ?? undefined;
        pendingWhisperRef.current = null;

        const history = transcriptRef.current
          .filter((e) => e.speaker === 'agent' || e.speaker === 'prospect')
          .slice(-14)
          .map((e) => ({ speaker: e.speaker, text: e.text }));

        const res = await fetch('/api/sales/voice/turn', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
          },
          body: JSON.stringify({
            mode,
            audioBase64: params.audioBase64,
            audioMimeType: params.audioMimeType,
            userText: params.userText,
            isOpening: params.isOpening === true,
            whisperInstruction,
            history,
            offer,
            lead: lead
              ? {
                  companyName: lead.companyName,
                  industry: lead.industry,
                  contactName: lead.contactName,
                  contactRole: lead.contactRole,
                  buyingSignalSummary: lead.buyingSignalSummary,
                  dossier: lead.dossier,
                }
              : null,
            missionId,
            customObjective: customObjective.trim() || undefined,
            negotiationFloor: negotiationFloor.trim() || undefined,
            targetPhone: phoneNumber.trim() || undefined,
            voiceName,
            targetLanguageCode,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          userTranscript?: string;
          agentText?: string;
          audioDataUrl?: string | null;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Voice turn failed.');
        }

        if (params.audioBase64 && data.userTranscript) {
          appendTranscript('prospect', data.userTranscript);
        }
        if (data.agentText) {
          appendTranscript(mode === 'translate_live' ? 'translation' : 'agent', data.agentText);
        }
        if (data.audioDataUrl && !humanTakeoverRef.current && !isOnHoldRef.current) {
          playWavAudioDataUrl(data.audioDataUrl);
        } else {
          setAgentActivity('listening');
        }
        return true;
      } catch (err) {
        setAgentActivity('listening');
        setVoiceNotice({
          ok: false,
          text: err instanceof Error ? err.message : 'Unable to complete HTTPS voice turn.',
        });
        return false;
      } finally {
        setSendingHttpTurn(false);
      }
    };

    const startServerlessHttpSession = async (stream: MediaStream | null) => {
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // Ignore
        }
        wsRef.current = null;
      }
      mediaStreamRef.current = stream;
      callStartedAtRef.current = new Date().toISOString();
      setVoiceTransport('http');
      setCallState('live');
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      timerRef.current = window.setInterval(() => {
        setElapsedSec((s) => s + 1);
      }, 1000);

      appendTranscript(
        'system',
        mode === 'agent_call'
          ? `Connected in Serverless Voice Mode (${voiceName}) — ${activeMission.label}. Tap "Speak Turn" or type below to talk.`
          : mode === 'transcribe_live'
            ? 'Connected in Serverless Transcribe Mode (gemini-3.5-transcribe). Tap "Speak Turn" to record and transcribe.'
            : `Connected in Serverless Translate Mode → ${targetLanguageCode.toUpperCase()}. Tap "Speak Turn" to translate aloud.`,
      );

      if (mode === 'agent_call') {
        const ok = await sendHttpVoiceTurn({ isOpening: true });
        if (!ok) {
          teardownMediaAndSocket();
          setCallState('error');
        }
      }
    };

    // On Vercel serverless hosts where WebSockets are unavailable, go straight to HTTPS Voice Mode
    if (gatewayStatus && gatewayStatus.websocketSupported === false && !import.meta.env.VITE_VOICE_WS_URL) {
      await startServerlessHttpSession(micStream);
      return;
    }

    try {
      setVoiceTransport('websocket');
      let wsConnected = false;
      const idToken = await getFirebaseIdToken();
      const ws = new WebSocket(buildLiveWsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        callStartedAtRef.current = new Date().toISOString();
        ws.send(
          JSON.stringify({
            type: 'start',
            mode,
            voiceName,
            targetLanguageCode,
            mirrorVoice,
            missionId,
            customObjective: customObjective.trim() || undefined,
            negotiationFloor: negotiationFloor.trim() || undefined,
            targetPhone: phoneNumber.trim() || undefined,
            idToken: idToken || undefined,
            offer,
            lead: lead
              ? {
                  companyName: lead.companyName,
                  industry: lead.industry,
                  contactName: lead.contactName,
                  contactRole: lead.contactRole,
                  buyingSignalSummary: lead.buyingSignalSummary,
                  dossier: lead.dossier,
                }
              : null,
          }),
        );
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        if (msg.type === 'ready') {
          wsConnected = true;
          setCallState('live');
          const startedModel = String(msg.model ?? '');
          appendTranscript(
            'system',
            mode === 'agent_call'
              ? `Connected to ${startedModel} (${voiceName}) — ${activeMission.label}.`
              : mode === 'transcribe_live'
                ? `Streaming real-time transcription via ${startedModel}.`
                : `Live speech translator active via ${startedModel} → ${targetLanguageCode.toUpperCase()}.`,
          );

          timerRef.current = window.setInterval(() => {
            setElapsedSec((s) => s + 1);
          }, 1000);

          if (micStream) {
            mediaStreamRef.current = micStream;
            const inputCtx = new AudioContext({ sampleRate: 16000 });
            inputAudioCtxRef.current = inputCtx;
            const source = inputCtx.createMediaStreamSource(micStream);
            const processor = inputCtx.createScriptProcessor(4096, 1, 1);
            processorRef.current = processor;

            processor.onaudioprocess = (audioEvent) => {
              if (
                !wsRef.current ||
                wsRef.current.readyState !== WebSocket.OPEN ||
                isMutedRef.current ||
                isOnHoldRef.current ||
                humanTakeoverRef.current
              ) {
                setMicLevel(0);
                return;
              }
              const channel = audioEvent.inputBuffer.getChannelData(0);
              let sumSq = 0;
              for (let i = 0; i < channel.length; i += 8) {
                sumSq += channel[i] * channel[i];
              }
              const rms = Math.sqrt(sumSq / (channel.length / 8));
              setMicLevel(Math.min(100, Math.round(rms * 320)));

              const base64 = float32ToPcm16Base64(channel, inputCtx.sampleRate, 16000);
              wsRef.current.send(JSON.stringify({ type: 'audio', data: base64 }));
            };

            source.connect(processor);
            processor.connect(inputCtx.destination);
          }
          return;
        }

        if (msg.type === 'audio' && typeof msg.data === 'string') {
          playPcm24kChunk(msg.data);
          return;
        }

        if (msg.type === 'interrupted') {
          stopAllPlayback();
          setAgentActivity('listening');
          return;
        }

        if (msg.type === 'agent_status') {
          setAgentActivity(msg.status === 'thinking' ? 'thinking' : 'listening');
          return;
        }

        if (msg.type === 'interim_transcript' && typeof msg.text === 'string') {
          setInterimText(msg.text);
          return;
        }

        if (msg.type === 'input_transcript' && typeof msg.text === 'string') {
          setInterimText('');
          appendTranscript('prospect', msg.text);
          return;
        }

        if (msg.type === 'output_transcript' && typeof msg.text === 'string') {
          appendTranscript(mode === 'translate_live' ? 'translation' : 'agent', msg.text);
          return;
        }

        if (msg.type === 'system_note' && typeof msg.text === 'string') {
          appendTranscript('system', msg.text);
          return;
        }

        if (msg.type === 'tool_event' && typeof msg.name === 'string') {
          const args = (msg.args ?? {}) as Record<string, unknown>;
          if (msg.name === 'send_dtmf_tone') {
            const digits = String(args.digits ?? '').replace(/[^0-9*#]/g, '');
            if (digits) {
              for (const d of digits) {
                playLocalDtmfTone(d);
              }
              setDtmfHistory((prev) => [...prev, digits]);
              appendTranscript(
                'system',
                `IVR Auto-Dialed DTMF "${digits}"${args.reason ? ` (${String(args.reason)})` : ''}`,
                digits,
              );
            }
          } else if (msg.name === 'log_call_milestone') {
            appendTranscript(
              'system',
              `Milestone [${String(args.category ?? 'note')}]: ${String(args.detail ?? '')}`,
            );
          } else if (msg.name === 'request_human_handoff') {
            const reason = String(args.reason ?? 'Prospect requested live human handoff or OTP.');
            setHandoffAlert(reason);
            appendTranscript('system', `Human Handoff Requested: ${reason}`);
          } else if (msg.name === 'schedule_followup_callback') {
            appendTranscript(
              'system',
              `Callback Scheduled: ${String(args.when ?? '')}${args.email ? ` · ${String(args.email)}` : ''}`,
            );
          }
          return;
        }

        if (msg.type === 'error') {
          setVoiceNotice({
            ok: false,
            text: typeof msg.message === 'string' ? msg.message : 'Live voice error occurred.',
          });
          setCallState('error');
          teardownMediaAndSocket();
          return;
        }

        if (msg.type === 'stopped') {
          setCallState('idle');
          teardownMediaAndSocket();
        }
      };

      ws.onerror = () => {
        if (!wsConnected) {
          // Automatic fallback to Serverless HTTPS Voice Mode when WebSockets are blocked (e.g. Vercel)
          wsRef.current = null;
          void startServerlessHttpSession(micStream);
          return;
        }
        setCallState('error');
        setVoiceNotice({
          ok: false,
          text: 'Live voice WebSocket connection interrupted. Click Start to reconnect.',
        });
        teardownMediaAndSocket();
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          setCallState((prev) => (prev === 'connecting' || prev === 'live' ? 'idle' : prev));
        }
      };
    } catch {
      await startServerlessHttpSession(micStream);
    }
  };

  const dispatchActiveHttpTurn = async (params: {
    audioBase64?: string;
    audioMimeType?: string;
    userText?: string;
  }) => {
    setSendingHttpTurn(true);
    setAgentActivity('thinking');
    try {
      const idToken = await getFirebaseIdToken();
      const whisperInstruction = pendingWhisperRef.current ?? undefined;
      pendingWhisperRef.current = null;

      const history = transcriptRef.current
        .filter((e) => e.speaker === 'agent' || e.speaker === 'prospect')
        .slice(-14)
        .map((e) => ({ speaker: e.speaker, text: e.text }));

      const res = await fetch('/api/sales/voice/turn', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          mode,
          audioBase64: params.audioBase64,
          audioMimeType: params.audioMimeType,
          userText: params.userText,
          whisperInstruction,
          history,
          offer,
          lead: lead
            ? {
                companyName: lead.companyName,
                industry: lead.industry,
                contactName: lead.contactName,
                contactRole: lead.contactRole,
                buyingSignalSummary: lead.buyingSignalSummary,
                dossier: lead.dossier,
              }
            : null,
          missionId,
          customObjective: customObjective.trim() || undefined,
          negotiationFloor: negotiationFloor.trim() || undefined,
          targetPhone: phoneNumber.trim() || undefined,
          voiceName,
          targetLanguageCode,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        userTranscript?: string;
        agentText?: string;
        audioDataUrl?: string | null;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Voice turn failed.');

      if (params.audioBase64 && data.userTranscript) {
        appendTranscript('prospect', data.userTranscript);
      }
      if (data.agentText) {
        appendTranscript(mode === 'translate_live' ? 'translation' : 'agent', data.agentText);
      }
      if (data.audioDataUrl && !humanTakeoverRef.current && !isOnHoldRef.current) {
        playWavAudioDataUrl(data.audioDataUrl);
      } else {
        setAgentActivity('listening');
      }
    } catch (err) {
      setAgentActivity('listening');
      setVoiceNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to send voice turn.',
      });
    } finally {
      setSendingHttpTurn(false);
    }
  };

  const handleToggleHttpRecordTurn = async () => {
    if (isRecordingTurn) {
      const rec = mediaRecorderRef.current;
      setIsRecordingTurn(false);
      if (rec && rec.state !== 'inactive') {
        rec.stop();
      }
      return;
    }

    stopAllPlayback();
    setVoiceNotice(null);
    let stream = mediaStreamRef.current;
    if (!stream || stream.getAudioTracks().every((t) => t.readyState !== 'live')) {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Microphone recording is not supported in this browser.');
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        mediaStreamRef.current = stream;
      } catch (err) {
        setVoiceNotice({
          ok: false,
          text:
            err instanceof Error
              ? `Microphone access denied: ${err.message}`
              : 'Microphone access denied.',
        });
        return;
      }
    }

    if (typeof MediaRecorder === 'undefined') {
      setVoiceNotice({
        ok: false,
        text: 'MediaRecorder is unavailable in this browser — type your message below to talk with the agent.',
      });
      return;
    }

    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';

    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    recordedChunksRef.current = [];
    mediaRecorderRef.current = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        recordedChunksRef.current.push(ev.data);
      }
    };
    recorder.onstop = () => {
      const chunks = recordedChunksRef.current;
      recordedChunksRef.current = [];
      if (chunks.length === 0) return;
      const resolvedMime = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0];
      const blob = new Blob(chunks, { type: resolvedMime });
      void blobToBase64Payload(blob).then((audioBase64) =>
        dispatchActiveHttpTurn({ audioBase64, audioMimeType: resolvedMime }),
      );
    };

    recorder.start();
    setIsRecordingTurn(true);
  };

  const buildRawTranscriptText = (entries: SalesVoiceTranscriptEntry[]) =>
    entries
      .map((e) => {
        const label =
          e.speaker === 'agent'
            ? 'Agent'
            : e.speaker === 'prospect'
              ? 'Prospect'
              : e.speaker === 'translation'
                ? 'Translation'
                : 'System';
        return `[${label}] ${e.text}`;
      })
      .join('\n');

  const handleEndLiveSession = () => {
    const duration = elapsedSec;
    const startedAt = callStartedAtRef.current || new Date().toISOString();
    teardownMediaAndSocket();
    setCallState('idle');

    if (transcript.length > 0) {
      const modelUsed =
        mode === 'transcribe_live'
          ? gatewayStatus?.models.liveTranscribe || 'gemini-3.5-transcribe-live'
          : mode === 'translate_live'
            ? gatewayStatus?.models.liveTranslate || 'gemini-4-live-translate'
            : gatewayStatus?.models.liveCall || 'gemini-4-live';

      const newLog: SalesVoiceCallLog = {
        id: `call_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        mode,
        missionId,
        phoneNumber: phoneNumber.trim() || undefined,
        voiceName: mode !== 'transcribe_live' ? voiceName : undefined,
        targetLanguage: mode === 'translate_live' ? targetLanguageCode : undefined,
        modelUsed,
        startedAt,
        endedAt: new Date().toISOString(),
        durationSec: duration,
        dtmfSent: dtmfHistory.length > 0 ? dtmfHistory : undefined,
        handoffRequested: Boolean(handoffAlert),
        transcript,
        rawTranscriptText: buildRawTranscriptText(transcript),
        analysis: postAnalysis ?? undefined,
      };
      onSaveCallLog(lead?.id ?? null, newLog);
      setVoiceNotice({
        ok: true,
        text: `Call ended (${formatCallDuration(duration)}) and saved to Call History. Click "Analyze Call & Draft Follow-Up" for structured deal intelligence.`,
      });
    }
  };

  const handleSendDtmf = (digit: string) => {
    playLocalDtmfTone(digit);
    setDtmfHistory((prev) => [...prev, digit]);
    appendTranscript('system', `Sent DTMF tone "${digit}"`, digit);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'dtmf', digit }));
    }
  };

  const handleSendWhisper = (e: React.FormEvent) => {
    e.preventDefault();
    const text = whisperInput.trim();
    if (!text) return;
    if (callState === 'live' && voiceTransport === 'websocket' && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'whisper', instruction: text }));
      setWhisperInput('');
    } else if (callState === 'live' && voiceTransport === 'http') {
      pendingWhisperRef.current = text;
      setWhisperInput('');
      appendTranscript('system', `Whisper queued for next AI turn: "${text}"`);
    } else {
      setCustomObjective((prev) => (prev ? `${prev}\n${text}` : text));
      setWhisperInput('');
      setVoiceNotice({
        ok: true,
        text: 'Added instruction to Call Objective (will be applied as soon as the live call starts).',
      });
    }
  };

  const handleSendSimulatedProspectTurn = (e: React.FormEvent) => {
    e.preventDefault();
    const text = textTurnInput.trim();
    if (!text) return;
    if (callState !== 'live') {
      setVoiceNotice({ ok: false, text: 'Start the Live Voice Call first to speak or send prospect turns.' });
      return;
    }
    if (voiceTransport === 'http') {
      appendTranscript('prospect', text);
      setTextTurnInput('');
      void dispatchActiveHttpTurn({ userText: text });
      return;
    }
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      setVoiceNotice({ ok: false, text: 'Live call socket is not connected.' });
      return;
    }
    appendTranscript('prospect', text);
    wsRef.current.send(JSON.stringify({ type: 'text_turn', text }));
    setTextTurnInput('');
  };

  const handleToggleHold = () => {
    const next = !isOnHold;
    setIsOnHold(next);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'hold', active: next }));
    }
  };

  const handleToggleHumanTakeover = () => {
    const next = !humanTakeover;
    setHumanTakeover(next);
    if (next) {
      stopAllPlayback();
      setHandoffAlert(null);
    }
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'handoff_resume', humanActive: next }));
    }
  };

  const handleRequestLiveCoach = async () => {
    const recent = buildRawTranscriptText(transcript) || pastedTranscript.trim();
    if (!recent) {
      setVoiceNotice({
        ok: false,
        text: 'Start a live call or paste a few lines of dialogue first so Live Coach can suggest your next line.',
      });
      return;
    }
    setLoadingCoach(true);
    setVoiceNotice(null);
    try {
      const res = await fetch('/api/sales/voice/live-coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recentTranscript: recent,
          offer,
          lead,
          missionId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as LiveCoachSuggestion & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Live coach request failed.');
      setLiveCoach(data);
    } catch (err) {
      setVoiceNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to generate live coaching.',
      });
    } finally {
      setLoadingCoach(false);
    }
  };

  const handleAnalyzeTranscript = async (sourceText?: string) => {
    const raw = (sourceText ?? (buildRawTranscriptText(transcript) || pastedTranscript)).trim();
    if (!raw) {
      setVoiceNotice({
        ok: false,
        text: 'Record a live call, upload audio, or paste a transcript before running post-call analysis.',
      });
      return;
    }
    setAnalyzingCall(true);
    setVoiceNotice(null);
    try {
      const res = await fetch('/api/sales/voice/analyze-call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcriptText: raw,
          offer,
          lead,
          missionId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        analysis?: SalesVoiceCallAnalysis;
        error?: string;
      };
      if (!res.ok || !data.analysis) {
        throw new Error(data.error || 'Post-call analysis failed.');
      }
      setPostAnalysis(data.analysis);
      const savedLog: SalesVoiceCallLog = {
        id: `call_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        mode: transcript.length > 0 ? mode : 'uploaded_recording',
        missionId,
        phoneNumber: phoneNumber.trim() || undefined,
        voiceName,
        modelUsed: gatewayStatus?.models.batchTranscribe || 'gemini-3.5-transcribe',
        startedAt: callStartedAtRef.current || new Date().toISOString(),
        endedAt: new Date().toISOString(),
        durationSec: elapsedSec,
        dtmfSent: dtmfHistory.length > 0 ? dtmfHistory : undefined,
        transcript:
          transcript.length > 0
            ? transcript
            : [{ id: `tr_${Date.now()}`, speaker: 'prospect', text: raw, timestamp: new Date().toISOString() }],
        rawTranscriptText: raw,
        analysis: data.analysis,
      };
      onSaveCallLog(lead?.id ?? null, savedLog);
      setVoiceNotice({
        ok: true,
        text: `Call analyzed (${outcomeLabel(data.analysis.outcome)}) and follow-up email drafted.`,
      });
    } catch (err) {
      setVoiceNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to analyze call transcript.',
      });
    } finally {
      setAnalyzingCall(false);
    }
  };

  const handleUploadAudioFile = async (file: File) => {
    if (!file.type.startsWith('audio/') && !/\.(mp3|wav|webm|m4a|ogg|aac|flac)$/i.test(file.name)) {
      setVoiceNotice({ ok: false, text: 'Select a valid audio file (.mp3, .wav, .webm, .m4a, .ogg).' });
      return;
    }
    if (file.size > 7 * 1024 * 1024) {
      setVoiceNotice({ ok: false, text: 'Audio file must be under 7 MB.' });
      return;
    }
    setUploadedFileName(file.name);
    setTranscribingFile(true);
    setVoiceNotice(null);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('Failed to read audio file.'));
        reader.readAsDataURL(file);
      });
      const res = await fetch('/api/sales/voice/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: base64,
          mimeType: file.type || 'audio/mp3',
          offer,
          lead,
          missionId,
          autoAnalyze: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        transcript?: string;
        modelUsed?: string;
        analysis?: SalesVoiceCallAnalysis;
        error?: string;
      };
      if (!res.ok || !data.transcript) {
        throw new Error(data.error || 'Audio transcription failed.');
      }
      setPastedTranscript(data.transcript);
      if (data.analysis) {
        setPostAnalysis(data.analysis);
      }
      const newLog: SalesVoiceCallLog = {
        id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        mode: 'uploaded_recording',
        missionId,
        phoneNumber: phoneNumber.trim() || undefined,
        modelUsed: data.modelUsed || 'gemini-3.5-transcribe',
        startedAt: new Date().toISOString(),
        endedAt: new Date().toISOString(),
        durationSec: 0,
        transcript: [
          {
            id: `tr_${Date.now()}`,
            speaker: 'prospect',
            text: data.transcript,
            timestamp: new Date().toISOString(),
          },
        ],
        rawTranscriptText: data.transcript,
        analysis: data.analysis,
      };
      onSaveCallLog(lead?.id ?? null, newLog);
      setVoiceNotice({
        ok: true,
        text: `Transcribed "${file.name}" via ${data.modelUsed || 'gemini-3.5-transcribe'}${data.analysis ? ` and classified as ${outcomeLabel(data.analysis.outcome)}` : ''}.`,
      });
    } catch (err) {
      setVoiceNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to transcribe audio recording.',
      });
    } finally {
      setTranscribingFile(false);
    }
  };

  const handleSynthesizeVoicemail = async () => {
    if (!voicemailScript.trim()) {
      setVoiceNotice({ ok: false, text: 'Enter a voicemail or rehearsal script first.' });
      return;
    }
    setSynthesizingAudio(true);
    setVoiceNotice(null);
    try {
      const ttsVoice = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'].includes(voiceName)
        ? voiceName
        : 'Zephyr';
      const res = await fetch('/api/sales/voice/voicemail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          script: voicemailScript,
          voiceName: ttsVoice,
          prospectVoiceName: ttsVoice === 'Kore' ? 'Puck' : 'Kore',
          mode: voicemailMode,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        audioDataUrl?: string;
        modelUsed?: string;
        error?: string;
      };
      if (!res.ok || !data.audioDataUrl) {
        throw new Error(data.error || 'Speech synthesis failed.');
      }
      setGeneratedAudioUrl(data.audioDataUrl);
      setGeneratedAudioModel(data.modelUsed || 'gemini-3.8-flash-lite-tts');
      setVoiceNotice({
        ok: true,
        text:
          voicemailMode === 'rehearsal'
            ? `Generated dual-speaker sales call rehearsal via ${data.modelUsed}.`
            : `Synthesized executive voicemail drop via ${data.modelUsed} (${ttsVoice}).`,
      });
    } catch (err) {
      setVoiceNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Voice synthesis failed.',
      });
    } finally {
      setSynthesizingAudio(false);
    }
  };

  const cleanupHostWebRtc = () => {
    if (hostPcRef.current) {
      try {
        hostPcRef.current.close();
      } catch {
        // Ignore
      }
      hostPcRef.current = null;
    }
    if (hostStreamRef.current) {
      for (const track of hostStreamRef.current.getTracks()) {
        track.stop();
      }
      hostStreamRef.current = null;
    }
    if (hostWsRef.current) {
      try {
        if (hostWsRef.current.readyState === WebSocket.OPEN) {
          hostWsRef.current.send(JSON.stringify({ type: 'hangup' }));
        }
        hostWsRef.current.close();
      } catch {
        // Ignore
      }
      hostWsRef.current = null;
    }
    if (hostRemoteAudioRef.current) {
      hostRemoteAudioRef.current.srcObject = null;
    }
    setHostWebRtcState('idle');
    setHostWebRtcMuted(false);
  };

  useEffect(() => {
    return () => {
      cleanupHostWebRtc();
    };
  }, []);

  const handleCreateFreeCallRoom = async () => {
    setCreatingRoom(true);
    setVoiceNotice(null);
    try {
      const idToken = await getFirebaseIdToken();
      const res = await fetch('/api/sales/voice/rooms', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          missionId,
          voiceName,
          customObjective: customObjective.trim() || undefined,
          negotiationFloor: negotiationFloor.trim() || undefined,
          offer,
          lead: lead
            ? {
                companyName: lead.companyName,
                industry: lead.industry,
                contactName: lead.contactName,
                contactRole: lead.contactRole,
                buyingSignalSummary: lead.buyingSignalSummary,
                dossier: lead.dossier,
              }
            : null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        room?: {
          roomId: string;
          productName: string;
          companyName?: string;
        };
        shareUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.room || !data.shareUrl) {
        throw new Error(data.error || 'Could not create free call link.');
      }
      cleanupHostWebRtc();
      setActiveRoom({
        roomId: data.room.roomId,
        shareUrl: data.shareUrl,
        productName: data.room.productName,
        companyName: data.room.companyName,
      });
      setVoiceNotice({
        ok: true,
        text: `Created $0 browser call room for ${data.room.companyName || data.room.productName}. Share the link or insert it directly into your outreach email.`,
      });
    } catch (err) {
      setVoiceNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to create call room.',
      });
    } finally {
      setCreatingRoom(false);
    }
  };

  const handleJoinHostWebRtc = async () => {
    if (!activeRoom) return;
    if (hostWebRtcState !== 'idle') {
      cleanupHostWebRtc();
      return;
    }
    if (gatewayStatus && gatewayStatus.websocketSupported === false && !import.meta.env.VITE_VOICE_WS_URL) {
      setVoiceNotice({
        ok: true,
        text: 'This host runs serverless HTTPS (no WebSockets for direct P2P host audio). Share your call link above — prospects can speak directly with your AI Sales Executive at $0/min on this site!',
      });
      return;
    }
    setVoiceNotice(null);
    let stream: MediaStream;
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('This browser does not support WebRTC microphone audio.');
      }
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      hostStreamRef.current = stream;
    } catch (err) {
      setVoiceNotice({
        ok: false,
        text:
          err instanceof Error
            ? `Microphone access required to host WebRTC audio: ${err.message}`
            : 'Microphone permission denied.',
      });
      return;
    }

    const ws = new WebSocket(buildWebRtcWsUrl());
    hostWsRef.current = ws;
    setHostWebRtcState('waiting');

    const startPeerOffer = async () => {
      if (hostPcRef.current) {
        try {
          hostPcRef.current.close();
        } catch {
          // Ignore
        }
      }
      const pc = new RTCPeerConnection({ iceServers: WEBRTC_ICE_SERVERS });
      hostPcRef.current = pc;
      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }
      pc.ontrack = (event) => {
        const [remoteStream] = event.streams;
        if (hostRemoteAudioRef.current && remoteStream) {
          hostRemoteAudioRef.current.srcObject = remoteStream;
          void hostRemoteAudioRef.current.play().catch(() => {});
        }
        setHostWebRtcState('connected');
      };
      pc.onicecandidate = (event) => {
        if (event.candidate && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ice', candidate: event.candidate.toJSON() }));
        }
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          setHostWebRtcState('connected');
        } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
          setHostWebRtcState('waiting');
        }
      };

      const offerDesc = await pc.createOffer();
      await pc.setLocalDescription(offerDesc);
      ws.send(JSON.stringify({ type: 'offer', sdp: offerDesc }));
    };

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'join', roomId: activeRoom.roomId, role: 'host' }));
    };

    ws.onmessage = async (event) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      if (msg.type === 'joined' && Number(msg.peerCount ?? 1) >= 2) {
        await startPeerOffer();
      } else if (msg.type === 'peer_joined') {
        await startPeerOffer();
      } else if (msg.type === 'answer' && msg.sdp && hostPcRef.current) {
        await hostPcRef.current.setRemoteDescription(
          new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit),
        );
      } else if (msg.type === 'ice' && msg.candidate && hostPcRef.current) {
        try {
          await hostPcRef.current.addIceCandidate(
            new RTCIceCandidate(msg.candidate as RTCIceCandidateInit),
          );
        } catch {
          // Ignore stale ICE
        }
      } else if (msg.type === 'peer_left' || msg.type === 'hangup') {
        setHostWebRtcState('waiting');
      } else if (msg.type === 'error') {
        setVoiceNotice({
          ok: false,
          text: typeof msg.message === 'string' ? msg.message : 'WebRTC host error.',
        });
        cleanupHostWebRtc();
      }
    };

    ws.onerror = () => {
      setVoiceNotice({ ok: false, text: 'Could not connect to WebRTC room signaling.' });
      cleanupHostWebRtc();
    };
  };

  const handleToggleHostMute = () => {
    const next = !hostWebRtcMuted;
    setHostWebRtcMuted(next);
    if (hostStreamRef.current) {
      for (const track of hostStreamRef.current.getAudioTracks()) {
        track.enabled = !next;
      }
    }
  };

  const handlePlacePstnCall = async () => {
    const check = validateE164PhoneNumber(phoneNumber);
    if (!check.ok) {
      setVoiceNotice({ ok: false, text: check.error });
      return;
    }
    if (lead) {
      onUpdateLeadPhone(lead.id, check.normalized);
    }
    setDialingPstn(true);
    setVoiceNotice(null);
    try {
      const idToken = await getFirebaseIdToken();
      const res = await fetch('/api/sales/voice/pstn-dial', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          toPhone: check.normalized,
          provider: pstnCarrier,
          openingMessage: voicemailScript.trim() || activeMission.defaultObjective,
          dtmfDigits: dtmfHistory.join('') || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        callSid?: string;
        status?: string;
        to?: string;
        provider?: string;
        error?: string;
      };
      if (!res.ok || !data.callSid) {
        throw new Error(data.error || 'Outbound PSTN dial failed.');
      }
      const providerTag = data.provider || gatewayStatus?.activeCarrier || 'carrier';
      setPstnResult({
        callSid: data.callSid,
        status: data.status || 'queued',
        to: data.to || check.normalized,
        provider: providerTag,
      });
      onSaveCallLog(lead?.id ?? null, {
        id: `pstn_${Date.now()}`,
        mode: 'pstn_dial',
        missionId,
        phoneNumber: check.normalized,
        modelUsed: `${providerTag}-pstn`,
        startedAt: new Date().toISOString(),
        endedAt: new Date().toISOString(),
        durationSec: 0,
        twilioCallSid: data.callSid,
        transcript: [
          {
            id: `tr_${Date.now()}`,
            speaker: 'system',
            text: `Placed low-cost ${providerTag.toUpperCase()} PSTN call to ${check.normalized} (ID: ${data.callSid}).`,
            timestamp: new Date().toISOString(),
          },
        ],
        rawTranscriptText: `Outbound ${providerTag.toUpperCase()} call to ${check.normalized}: ${voicemailScript.trim()}`,
      });
      setVoiceNotice({
        ok: true,
        text: `${providerTag.toUpperCase()} PSTN call placed to ${check.normalized} (Status: ${data.status}).`,
      });
    } catch (err) {
      setVoiceNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to place PSTN call.',
      });
    } finally {
      setDialingPstn(false);
    }
  };

  const handleCopy = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const phoneValidation = phoneNumber.trim() ? validateE164PhoneNumber(phoneNumber) : null;

  return (
    <div className="max-w-5xl space-y-5">
      {/* Header Summary Strip */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Autonomous Voice Call Desk
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {lead
                ? `Calling desk ready for ${lead.companyName} (${lead.industry}) · Pine-style live voice calls, IVR keypad, human handoff, real-time transcription & global translation.`
                : 'Run autonomous live sales calls, real-time call transcription, live translation, recording analysis, and AI voicemail drops.'}
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums shrink-0">
            <span>{deskStats.totalCalls} calls</span>
            <span aria-hidden="true">·</span>
            <span>{deskStats.totalMinutes}m logged</span>
            <span aria-hidden="true">·</span>
            <span className="text-emerald-700 dark:text-emerald-400">
              {deskStats.meetingsBooked} booked
            </span>
          </div>
        </div>

        {/* Mode Segmented Control */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
          <div
            role="tablist"
            aria-label="Live Voice Engine Mode"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg"
          >
            {(
              [
                {
                  id: 'agent_call',
                  label: 'AI Voice Caller',
                  icon: PhoneCall,
                },
                {
                  id: 'transcribe_live',
                  label: 'Live Transcribe',
                  icon: AudioLines,
                },
                {
                  id: 'translate_live',
                  label: 'Live Translate',
                  icon: Languages,
                },
              ] as Array<{ id: SalesVoiceMode; label: string; icon: typeof PhoneCall }>
            ).map((item) => {
              const Icon = item.icon;
              const active = mode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  disabled={callState === 'live' || callState === 'connecting'}
                  onClick={() => setMode(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                    active
                      ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              {gatewayStatus?.websocketSupported === false
                ? 'Engine: Serverless Voice (HTTPS)'
                : mode === 'agent_call'
                  ? 'Engine: gemini-4-live'
                  : mode === 'transcribe_live'
                    ? 'Engine: gemini-3.5-transcribe-live'
                    : 'Engine: gemini-4-live-translate'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {gatewayStatus?.pstnConfigured
                ? `${(gatewayStatus.activeCarrier || 'Carrier').toUpperCase()} PSTN Ready`
                : gatewayStatus?.websocketSupported === false
                  ? 'Shareable AI Call Link Ready'
                  : 'Free WebRTC Ready'}
            </span>
            {gatewayStatus?.testingLockActive && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-sans font-medium">
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  {gatewayStatus.callerAuthorized
                    ? 'Private Testing Lock (Approved Tester)'
                    : 'Private Testing Lock (Owner / Testers Only)'}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* $0 Free Shareable WebRTC & Live AI Call Link Bar */}
      <audio ref={hostRemoteAudioRef} autoPlay playsInline className="hidden" />
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Link2 className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" aria-hidden="true" />
              Free Shareable WebRTC &amp; AI Call Link ($0/min)
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Send prospects a browser call link with zero phone carrier cost — they can speak immediately to your AI Executive or join a direct P2P WebRTC audio call with you.
            </p>
          </div>
          <button
            type="button"
            disabled={creatingRoom}
            onClick={() => void handleCreateFreeCallRoom()}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {creatingRoom ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {activeRoom ? 'New Free Call Link' : 'Create Free Call Link'}
          </button>
        </div>

        {activeRoom && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F19] px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Shareable Prospect Call URL (valid 24h)
                </div>
                <div className="text-xs font-mono text-slate-900 dark:text-slate-100 break-all">
                  {activeRoom.shareUrl}
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleCopy('room_link', activeRoom.shareUrl)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#111827] border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedKey === 'room_link' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {copiedKey === 'room_link' ? 'Copied' : 'Copy Link'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onInsertCallLinkInEmail && (
                <button
                  type="button"
                  onClick={() => {
                    const snippet = buildCallLinkEmailInviteSnippet({
                      callUrl: activeRoom.shareUrl,
                      companyName: lead?.companyName,
                      productName: offer.productName,
                    });
                    onInsertCallLinkInEmail({
                      leadId: lead?.id,
                      to: lead?.contactEmail,
                      subject: lead
                        ? `Quick browser call link — ${offer.productName} × ${lead.companyName}`
                        : `Direct browser call link — ${offer.productName}`,
                      snippet,
                    });
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] border border-[#1D4ED8]/30 dark:border-[#60A5FA]/30 hover:bg-[#1D4ED8]/5 rounded-lg whitespace-nowrap cursor-pointer"
                >
                  <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                  Insert into Email
                </button>
              )}

              <a
                href={`/call/${activeRoom.roomId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
              >
                Open Prospect View
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>

              <button
                type="button"
                onClick={() => void handleJoinHostWebRtc()}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
                  hostWebRtcState !== 'idle'
                    ? 'bg-red-600 hover:bg-red-700 text-white'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
              >
                {hostWebRtcState === 'connected' ? (
                  <Radio className="w-3.5 h-3.5 animate-pulse" aria-hidden="true" />
                ) : (
                  <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {hostWebRtcState === 'idle'
                  ? 'Join as Host (WebRTC)'
                  : hostWebRtcState === 'waiting'
                    ? 'Waiting for Prospect… (Leave)'
                    : 'WebRTC Live (Leave)'}
              </button>

              {hostWebRtcState !== 'idle' && (
                <button
                  type="button"
                  onClick={handleToggleHostMute}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap cursor-pointer"
                >
                  {hostWebRtcMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                  {hostWebRtcMuted ? 'Unmute' : 'Mute'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Inline Notice */}
      {voiceNotice && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-2.5 text-xs flex items-center justify-between gap-3 ${
            voiceNotice.ok
              ? 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-200'
              : 'bg-red-50/80 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-900 dark:text-red-200'
          }`}
        >
          <span className="leading-snug">{voiceNotice.text}</span>
          <button
            type="button"
            onClick={() => setVoiceNotice(null)}
            className="text-[11px] font-medium underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Human Handoff Alert (Pine AI 3-Way Bridge Trigger) */}
      {handoffAlert && (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950 dark:text-amber-200"
        >
          <div className="flex items-center gap-2 min-w-0">
            <PhoneForwarded className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
            <span>
              <strong className="font-semibold">Human Takeover Requested:</strong> {handoffAlert}
            </span>
          </div>
          <button
            type="button"
            onClick={handleToggleHumanTakeover}
            className="px-3 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-lg whitespace-nowrap cursor-pointer"
          >
            Join Call Now
          </button>
        </div>
      )}

      {/* Main 2-Column Live Call Console */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left Column: Mission, Dialer, Voice, Live Controls & DTMF */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 space-y-4">
          {/* Phone Number / Dialer Bar */}
          <div className="space-y-1.5">
            <label
              htmlFor="sales-voice-phone"
              className="flex items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              <span className="whitespace-nowrap">Prospect Phone (Optional)</span>
              {phoneValidation?.ok && (
                <a
                  href={`tel:${phoneValidation.normalized}`}
                  className="text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline whitespace-nowrap"
                >
                  Open Phone App
                </a>
              )}
            </label>
            <div className="flex gap-2">
              <input
                id="sales-voice-phone"
                type="tel"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                onBlur={() => {
                  if (lead && phoneNumber.trim() !== (lead.contactPhone ?? '')) {
                    onUpdateLeadPhone(lead.id, phoneNumber.trim());
                  }
                }}
                placeholder="+1 415 555 0199"
                className="flex-1 min-w-0 px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
              />
              <button
                type="button"
                disabled={dialingPstn || !phoneNumber.trim()}
                onClick={() => void handlePlacePstnCall()}
                title={
                  gatewayStatus?.pstnConfigured
                    ? `Place outbound carrier call via ${(gatewayStatus.activeCarrier || 'low-cost PSTN').toUpperCase()}`
                    : 'Add Telnyx (~$0.003/min), Plivo (~$0.005/min), or Twilio keys in Settings → Secrets'
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                {dialingPstn ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                PSTN Dial
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <label
                htmlFor="sales-voice-carrier"
                className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap"
              >
                Low-Cost Carrier
              </label>
              <select
                id="sales-voice-carrier"
                value={pstnCarrier}
                onChange={(e) =>
                  setPstnCarrier(e.target.value as 'auto' | 'telnyx' | 'plivo' | 'twilio')
                }
                className="px-2 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-700 dark:text-slate-200 focus:outline-none focus:border-[#1D4ED8]"
              >
                <option value="auto">Auto (Lowest Cost First)</option>
                <option value="telnyx">
                  Telnyx (~$0.003/m){gatewayStatus?.carriers?.telnyx ? ' · Ready' : ''}
                </option>
                <option value="plivo">
                  Plivo (~$0.005/m){gatewayStatus?.carriers?.plivo ? ' · Ready' : ''}
                </option>
                <option value="twilio">
                  Twilio (~$0.014/m){gatewayStatus?.carriers?.twilio ? ' · Ready' : ''}
                </option>
              </select>
            </div>
            {pstnResult && (
              <p className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                {(pstnResult.provider || 'CARRIER').toUpperCase()} {pstnResult.callSid} · {pstnResult.status} · {pstnResult.to}
              </p>
            )}
          </div>

          {/* Mode-Specific Setup */}
          {mode === 'agent_call' && (
            <>
              <div className="space-y-1.5">
                <label
                  htmlFor="sales-voice-mission"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Autonomous Call Mission
                </label>
                <select
                  id="sales-voice-mission"
                  value={missionId}
                  disabled={callState === 'live'}
                  onChange={(e) => setMissionId(e.target.value as SalesVoiceMissionId)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8] disabled:opacity-60"
                >
                  {VOICE_CALL_MISSIONS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {activeMission.summary}
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="sales-voice-objective"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Custom Objective / Talking Points
                </label>
                <textarea
                  id="sales-voice-objective"
                  rows={2}
                  value={customObjective}
                  onChange={(e) => setCustomObjective(e.target.value)}
                  placeholder={activeMission.defaultObjective}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8] resize-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="sales-voice-floor"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Negotiation Guardrail / Pricing Floor
                </label>
                <input
                  id="sales-voice-floor"
                  type="text"
                  value={negotiationFloor}
                  onChange={(e) => setNegotiationFloor(e.target.value)}
                  placeholder="e.g. Max 10% discount only for annual prepay; never waive onboarding."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
            </>
          )}

          {mode === 'transcribe_live' && (
            <div className="space-y-2 py-1 text-xs text-slate-600 dark:text-slate-400">
              <p className="leading-relaxed">
                Streams your microphone directly to <span className="font-mono text-slate-900 dark:text-slate-100">gemini-3.5-transcribe-live</span> with automatic language detection and word-by-word interim captions.
              </p>
              <p className="leading-relaxed">
                Ideal when you are speaking on a phone, Zoom, or Meet call on speaker and want real-time transcription plus instant AI coaching suggestions.
              </p>
            </div>
          )}

          {mode === 'translate_live' && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="sales-voice-target-lang"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Target Spoken Language
                </label>
                <select
                  id="sales-voice-target-lang"
                  value={targetLanguageCode}
                  disabled={callState === 'live'}
                  onChange={(e) => setTargetLanguageCode(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                >
                  {TRANSLATE_TARGET_LANGUAGES.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.label}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mirrorVoice}
                  disabled={callState === 'live'}
                  onChange={(e) => setMirrorVoice(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600"
                />
                Mirror speaker&apos;s natural voice (instead of preset voice)
              </label>
            </div>
          )}

          {/* Voice Persona Selector (Agent Call & Non-Mirrored Translate) */}
          {(mode === 'agent_call' || (mode === 'translate_live' && !mirrorVoice)) && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="sales-voice-persona"
                  className="text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Agent Voice ({voices.length} available)
                </label>
                {loadingVoices && (
                  <span className="text-[11px] text-slate-500">Loading voices…</span>
                )}
              </div>
              <input
                type="search"
                aria-label="Filter available voices"
                value={voiceSearch}
                onChange={(e) => setVoiceSearch(e.target.value)}
                placeholder="Filter voices by name, gender, or accent…"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
              />
              <select
                id="sales-voice-persona"
                value={voiceName}
                disabled={callState === 'live'}
                onChange={(e) => setVoiceName(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8] disabled:opacity-60"
              >
                {filteredVoices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.displayName}
                    {v.gender ? ` · ${v.gender}` : ''}
                    {v.accent ? ` (${v.accent})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Primary Live Call Action & Active Controls */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex items-center gap-2">
              {callState === 'live' || callState === 'connecting' ? (
                <button
                  type="button"
                  onClick={handleEndLiveSession}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <PhoneOff className="w-4 h-4" aria-hidden="true" />
                  End Call ({formatCallDuration(elapsedSec)})
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleStartLiveSession()}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer whitespace-nowrap"
                >
                  {mode === 'agent_call' ? (
                    <PhoneCall className="w-4 h-4" aria-hidden="true" />
                  ) : mode === 'transcribe_live' ? (
                    <AudioLines className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Languages className="w-4 h-4" aria-hidden="true" />
                  )}
                  {mode === 'agent_call'
                    ? 'Start Live Voice Call'
                    : mode === 'transcribe_live'
                      ? 'Start Live Transcribe'
                      : 'Start Live Translator'}
                </button>
              )}

              <button
                type="button"
                aria-expanded={showKeypad}
                onClick={() => setShowKeypad((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Grid3X3 className="w-3.5 h-3.5" aria-hidden="true" />
                Keypad
              </button>
            </div>

            {/* Active In-Call Controls (Mute, Hold Queue, 3-Way Human Takeover) */}
            {callState === 'live' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {humanTakeover
                        ? 'Human Takeover'
                        : isOnHold
                          ? 'On Hold'
                          : agentActivity === 'speaking'
                            ? 'Agent Speaking'
                            : agentActivity === 'thinking'
                              ? 'Agent Reasoning'
                              : 'Listening Live'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 font-mono tabular-nums">
                    <span>Mic {micLevel}%</span>
                    <span>·</span>
                    <span>{formatCallDuration(elapsedSec)}</span>
                  </div>
                </div>

                {/* Live Audio Meter / Serverless Speak Turn Button */}
                {voiceTransport === 'http' ? (
                  <button
                    type="button"
                    disabled={sendingHttpTurn}
                    onClick={() => void handleToggleHttpRecordTurn()}
                    className={`w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-60 ${
                      isRecordingTurn
                        ? 'bg-red-600 hover:bg-red-700 text-white'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    }`}
                  >
                    {sendingHttpTurn ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        AI Executive Responding…
                      </>
                    ) : isRecordingTurn ? (
                      <>
                        <MicOff className="w-4 h-4" aria-hidden="true" />
                        Stop &amp; Send Spoken Turn
                      </>
                    ) : (
                      <>
                        <Mic className="w-4 h-4" aria-hidden="true" />
                        Tap to Speak (HTTPS Voice Turn)
                      </>
                    )}
                  </button>
                ) : (
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-[#1D4ED8] dark:bg-[#60A5FA] transition-[width] duration-75"
                      style={{ width: `${Math.max(4, micLevel)}%` }}
                    />
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setIsMuted((v) => !v)}
                    className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${
                      isMuted
                        ? 'bg-red-50 dark:bg-red-950/40 border-red-300 dark:border-red-800 text-red-700 dark:text-red-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {isMuted ? (
                      <MicOff className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {isMuted ? 'Unmute' : 'Mute'}
                  </button>

                  {mode === 'agent_call' && (
                    <>
                      <button
                        type="button"
                        onClick={handleToggleHold}
                        className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${
                          isOnHold
                            ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {isOnHold ? (
                          <Play className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        {isOnHold ? 'Resume' : 'Hold'}
                      </button>

                      <button
                        type="button"
                        onClick={handleToggleHumanTakeover}
                        className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${
                          humanTakeover
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        {humanTakeover ? 'Return AI' : 'Take Over'}
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* DTMF IVR Keypad */}
            {showKeypad && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>IVR / Extension DTMF Keypad</span>
                  {dtmfHistory.length > 0 && (
                    <span className="font-mono text-slate-900 dark:text-slate-100">
                      Sent: {dtmfHistory.join(' ')}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {KEYPAD_DIGITS.map((digit) => (
                    <button
                      key={digit}
                      type="button"
                      onClick={() => handleSendDtmf(digit)}
                      className="py-2 text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-[#0B0F19] hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg cursor-pointer"
                    >
                      {digit}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Live Transcript, Whisper Override, Live Coach & Post-Call Deal Intelligence */}
        <div className="lg:col-span-7 flex flex-col gap-4 min-h-0">
          {/* Live Transcript & Supervisor Whisper Panel */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col flex-1 min-h-0">
            <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs whitespace-nowrap">
                <Headphones className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Live Transcript
                </span>
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  ({transcript.length})
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={loadingCoach}
                  onClick={() => void handleRequestLiveCoach()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
                >
                  {loadingCoach ? (
                    <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-3 h-3 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                  )}
                  Live Coach
                </button>
                <button
                  type="button"
                  disabled={analyzingCall || (transcript.length === 0 && !pastedTranscript.trim())}
                  onClick={() => void handleAnalyzeTranscript()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
                >
                  {analyzingCall ? (
                    <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <Check className="w-3 h-3" aria-hidden="true" />
                  )}
                  Analyze Call
                </button>
              </div>
            </div>

            {/* Transcript Feed */}
            <div
              data-testid="sales-voice-transcript-feed"
              className="p-4 flex-1 min-h-[260px] max-h-[420px] overflow-y-auto space-y-2.5 text-xs"
            >
              {transcript.length === 0 && !interimText ? (
                <div className="h-[200px] flex flex-col items-center justify-center text-center text-slate-500 dark:text-slate-400 space-y-1.5 px-4">
                  <p className="font-medium text-slate-700 dark:text-slate-300">
                    No active call transcript yet
                  </p>
                  <p className="max-w-md text-[11px] leading-relaxed">
                    Click <strong className="font-semibold">Start Live Voice Call</strong> to talk directly with the autonomous sales agent, switch to <strong className="font-semibold">Live Transcribe</strong> during a real phone call, or upload a call recording below.
                  </p>
                </div>
              ) : (
                <>
                  {transcript.map((entry) => (
                    <div
                      key={entry.id}
                      className={`flex flex-col gap-0.5 ${
                        entry.speaker === 'system'
                          ? 'text-[11px] text-slate-500 dark:text-slate-400 py-1 border-y border-slate-100 dark:border-slate-800/80'
                          : ''
                      }`}
                    >
                      <div className="flex items-center gap-2 text-[11px]">
                        <span
                          className={`font-semibold ${
                            entry.speaker === 'agent'
                              ? 'text-[#1D4ED8] dark:text-[#60A5FA]'
                              : entry.speaker === 'translation'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : entry.speaker === 'system'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {entry.speaker === 'agent'
                            ? `Agent (${voiceName})`
                            : entry.speaker === 'translation'
                              ? `Translation (${targetLanguageCode.toUpperCase()})`
                              : entry.speaker === 'system'
                                ? 'Call Event'
                                : lead?.contactName || 'Prospect'}
                        </span>
                        <span className="font-mono tabular-nums text-slate-400">
                          {new Date(entry.timestamp).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </span>
                      </div>
                      <p className="text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                        {entry.text}
                      </p>
                    </div>
                  ))}
                  {interimText && (
                    <div className="text-xs italic text-slate-500 dark:text-slate-400">
                      Transcribing: {interimText}…
                    </div>
                  )}
                  <div ref={transcriptEndRef} />
                </>
              )}
            </div>

            {/* Mid-Call Whisper Override & Simulated Prospect Turn Bar */}
            {mode === 'agent_call' && (
              <div className="p-3 border-t border-slate-100 dark:border-slate-800 space-y-2 bg-slate-50/60 dark:bg-[#0B0F19]/50 rounded-b-xl">
                <form onSubmit={handleSendWhisper} className="flex gap-2">
                  <input
                    type="text"
                    aria-label="Live supervisor whisper instruction"
                    value={whisperInput}
                    onChange={(e) => setWhisperInput(e.target.value)}
                    placeholder="Whisper mid-call instruction to agent (e.g. Offer 15% off for annual prepay)…"
                    className="flex-1 min-w-0 px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                  />
                  <button
                    type="submit"
                    disabled={!whisperInput.trim()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Send className="w-3 h-3" aria-hidden="true" />
                    Whisper
                  </button>
                </form>

                {callState === 'live' && (
                  <form onSubmit={handleSendSimulatedProspectTurn} className="flex gap-2">
                    <input
                      type="text"
                      aria-label="Type prospect response"
                      value={textTurnInput}
                      onChange={(e) => setTextTurnInput(e.target.value)}
                      placeholder="Type a prospect response (useful if testing without a microphone)…"
                      className="flex-1 min-w-0 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                    />
                    <button
                      type="submit"
                      disabled={!textTurnInput.trim()}
                      className="px-3 py-1.5 text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Send Line
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>

          {/* Live Coach Suggestion Output */}
          {liveCoach && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Live Sales Coach · {liveCoach.detectedSignal}
                </span>
                <button
                  type="button"
                  onClick={() => setLiveCoach(null)}
                  className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  Clear
                </button>
              </div>
              <div className="space-y-1.5">
                {liveCoach.suggestedLines.map((line, i) => (
                  <div
                    key={i}
                    className="flex items-start justify-between gap-2 py-1.5 border-t border-slate-100 dark:border-slate-800"
                  >
                    <p className="text-slate-800 dark:text-slate-200 leading-relaxed">&ldquo;{line}&rdquo;</p>
                    <button
                      type="button"
                      onClick={() => handleCopy(`coach_${i}`, line)}
                      className="text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA] shrink-0 cursor-pointer"
                    >
                      {copiedKey === `coach_${i}` ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800">
                <strong className="font-semibold text-slate-800 dark:text-slate-200">Next Question:</strong>{' '}
                {liveCoach.nextQuestion}
              </p>
            </div>
          )}

          {/* Post-Call Intelligence & Follow-Up Email Card */}
          {postAnalysis && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Post-Call Deal Intelligence
                  </h3>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2">
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      {outcomeLabel(postAnalysis.outcome)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Sentiment: {postAnalysis.sentiment}</span>
                    <span aria-hidden="true">·</span>
                    <span>Suggested Stage: {postAnalysis.recommendedStage}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {lead && (
                    <button
                      type="button"
                      onClick={() => onApplyStage(lead.id, postAnalysis.recommendedStage)}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap cursor-pointer"
                    >
                      Move to {postAnalysis.recommendedStage}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      onLoadFollowUpEmail({
                        leadId: lead?.id,
                        to: lead?.contactEmail,
                        subject: postAnalysis.followUpEmailSubject,
                        body: postAnalysis.followUpEmailBody,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg whitespace-nowrap cursor-pointer"
                  >
                    <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                    Load Follow-Up Email
                  </button>
                </div>
              </div>

              <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{postAnalysis.summary}</p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
                    Key Takeaways
                  </div>
                  <ul className="space-y-1 text-slate-600 dark:text-slate-400 list-disc pl-4">
                    {postAnalysis.keyTakeaways.length > 0 ? (
                      postAnalysis.keyTakeaways.map((item, i) => <li key={i}>{item}</li>)
                    ) : (
                      <li>No explicit takeaways captured.</li>
                    )}
                  </ul>
                </div>
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
                    Action Items &amp; Objections
                  </div>
                  <ul className="space-y-1 text-slate-600 dark:text-slate-400 list-disc pl-4">
                    {postAnalysis.actionItems.map((item, i) => (
                      <li key={`act_${i}`}>{item}</li>
                    ))}
                    {postAnalysis.objectionsRaised.map((obj, i) => (
                      <li key={`obj_${i}`} className="text-amber-700 dark:text-amber-400">
                        Objection: {obj}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Lower Audio Studio: Recording Transcription, Voicemail Drop & Call History */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Voice Studio tools"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg"
          >
            {(
              [
                { id: 'recording', label: 'Transcribe Recording (3.5)' },
                { id: 'voicemail', label: 'Voicemail Drop & Rehearsal (3.8 TTS)' },
                { id: 'history', label: `Call History (${visibleCallLogs.length})` },
              ] as Array<{ id: StudioSubTab; label: string }>
            ).map((tab) => {
              const active = studioTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setStudioTab(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-4 sm:p-5">
          {studioTab === 'recording' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Upload Call Recording or Paste Transcript
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Uses <span className="font-mono">gemini-3.5-transcribe</span> to transcribe .mp3, .wav, .webm, or .m4a recordings and automatically extract objections, stage updates, and a follow-up email.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/*,.mp3,.wav,.webm,.m4a,.ogg"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleUploadAudioFile(file);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    disabled={transcribingFile}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                  >
                    {transcribingFile ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {transcribingFile ? 'Transcribing…' : 'Upload Call Audio'}
                  </button>
                </div>
              </div>

              {uploadedFileName && (
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <FileAudio className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Latest file: {uploadedFileName}</span>
                </div>
              )}

              <div className="space-y-2">
                <label
                  htmlFor="sales-voice-paste-transcript"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Call Transcript (auto-filled after upload, or paste any call notes)
                </label>
                <textarea
                  id="sales-voice-paste-transcript"
                  rows={4}
                  value={pastedTranscript}
                  onChange={(e) => setPastedTranscript(e.target.value)}
                  placeholder="Prospect: We're spending too much time manually qualifying leads across regions. Can your team integrate with our existing CRM by next month?..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={analyzingCall || !pastedTranscript.trim()}
                    onClick={() => void handleAnalyzeTranscript(pastedTranscript)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 rounded-lg cursor-pointer"
                  >
                    {analyzingCall ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    Extract Deal Intelligence &amp; Follow-Up
                  </button>
                </div>
              </div>
            </div>
          )}

          {studioTab === 'voicemail' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Executive Voicemail Drop &amp; Dual-Speaker Call Rehearsal
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Synthesize a ready-to-drop WAV voicemail (<span className="font-mono">gemini-3.8-flash-lite-tts</span>) or rehearse a realistic two-speaker prospect objection call (<span className="font-mono">gemini-3.8-flash-tts</span>).
                  </p>
                </div>
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg shrink-0">
                  <button
                    type="button"
                    onClick={() => setVoicemailMode('voicemail')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      voicemailMode === 'voicemail'
                        ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Voicemail Drop
                  </button>
                  <button
                    type="button"
                    onClick={() => setVoicemailMode('rehearsal')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      voicemailMode === 'rehearsal'
                        ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    2-Speaker Rehearsal
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="sales-voicemail-script"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  {voicemailMode === 'voicemail'
                    ? '30-Second Voicemail Script'
                    : 'Dual-Speaker Rehearsal Script (use Alex: / Sam: lines)'}
                </label>
                <textarea
                  id="sales-voicemail-script"
                  rows={4}
                  value={voicemailScript}
                  onChange={(e) => setVoicemailScript(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopy('vm_script', voicemailScript)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    {copiedKey === 'vm_script' ? 'Script Copied' : 'Copy Script'}
                  </button>
                  <button
                    type="button"
                    disabled={synthesizingAudio || !voicemailScript.trim()}
                    onClick={() => void handleSynthesizeVoicemail()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    {synthesizingAudio ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {voicemailMode === 'voicemail'
                      ? 'Synthesize Voicemail WAV'
                      : 'Generate Rehearsal Audio'}
                  </button>
                </div>
              </div>

              {generatedAudioUrl && (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <audio controls src={generatedAudioUrl} className="w-full sm:max-w-md h-9" />
                  <div className="flex items-center gap-3 shrink-0 text-xs">
                    {generatedAudioModel && (
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {generatedAudioModel}
                      </span>
                    )}
                    <a
                      href={generatedAudioUrl}
                      download={`kova-${voicemailMode}-${new Date().toISOString().slice(0, 10)}.wav`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      Download WAV
                    </a>
                  </div>
                </div>
              )}
            </div>
          )}

          {studioTab === 'history' && (
            <div className="space-y-2">
              {visibleCallLogs.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
                  No voice calls or transcribed recordings saved yet. Completed live calls and uploaded audio transcripts appear here automatically.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {visibleCallLogs.map((log) => {
                    const expanded = expandedLogId === log.id;
                    return (
                      <div key={log.id} className="py-3 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {VOICE_CALL_MISSIONS.find((m) => m.id === log.missionId)?.shortLabel ||
                                  log.mode}
                              </span>
                              <span className="text-slate-400" aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                {formatCallDuration(log.durationSec)}
                              </span>
                              <span className="text-slate-400" aria-hidden="true">·</span>
                              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                {log.modelUsed}
                              </span>
                              {log.analysis && (
                                <>
                                  <span className="text-slate-400" aria-hidden="true">·</span>
                                  <span className="font-medium text-emerald-700 dark:text-emerald-400">
                                    {outcomeLabel(log.analysis.outcome)}
                                  </span>
                                </>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {new Date(log.startedAt).toLocaleString()}
                              {log.phoneNumber ? ` · ${log.phoneNumber}` : ''}
                              {log.dtmfSent?.length ? ` · DTMF: ${log.dtmfSent.join('')}` : ''}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {log.analysis && (
                              <button
                                type="button"
                                onClick={() =>
                                  onLoadFollowUpEmail({
                                    leadId: lead?.id,
                                    to: lead?.contactEmail,
                                    subject: log.analysis!.followUpEmailSubject,
                                    body: log.analysis!.followUpEmailBody,
                                  })
                                }
                                className="text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline cursor-pointer"
                              >
                                Load Follow-Up
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setExpandedLogId(expanded ? null : log.id)}
                              className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                            >
                              {expanded ? 'Hide Transcript' : 'View Transcript'}
                            </button>
                          </div>
                        </div>

                        {expanded && (
                          <pre className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800 text-[11px] text-slate-700 dark:text-slate-300 whitespace-pre-wrap font-sans leading-relaxed max-h-56 overflow-y-auto">
                            {log.rawTranscriptText}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
