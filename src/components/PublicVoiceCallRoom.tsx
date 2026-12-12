import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  ExternalLink,
  Headphones,
  Loader2,
  Mic,
  MicOff,
  Moon,
  PhoneCall,
  PhoneOff,
  Radio,
  Send,
  Sun,
  UserCheck,
  Volume2,
} from 'lucide-react';
import {
  float32ToPcm16Base64,
  formatCallDuration,
  pcm16Base64ToFloat32,
} from '../lib/salesVoiceEngine';

interface PublicCallRoomInfo {
  roomId: string;
  productName: string;
  sellerName?: string;
  sellerRole?: string;
  companyName?: string;
  missionId: string;
  voiceName: string;
  bookingLink?: string;
  createdAt: string;
  hostConnected?: boolean;
}

interface CaptionEntry {
  id: string;
  speaker: 'agent' | 'prospect' | 'system';
  text: string;
}

type PublicCallMode = 'ai_agent' | 'human_webrtc';
type ConnectionPhase = 'idle' | 'connecting' | 'waiting_peer' | 'live' | 'error';

const THEME_STORAGE_KEY = 'kova_theme_v1';
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

function buildWsUrl(path: string): string {
  const custom = (import.meta.env.VITE_VOICE_WS_URL as string | undefined)?.trim();
  if (custom && /^wss?:\/\//i.test(custom)) {
    return `${custom.replace(/\/+$/, '')}${path}`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${path}`;
}

async function blobToBase64Payload(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not encode audio clip.'));
    reader.readAsDataURL(blob);
  });
}

export function PublicVoiceCallRoom({ roomId }: { roomId: string }) {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(THEME_STORAGE_KEY) === 'dark';
  });
  const [room, setRoom] = useState<PublicCallRoomInfo | null>(null);
  const [loadingRoom, setLoadingRoom] = useState(true);
  const [roomError, setRoomError] = useState<string | null>(null);

  const [mode, setMode] = useState<PublicCallMode>('ai_agent');
  const [phase, setPhase] = useState<ConnectionPhase>('idle');
  const [notice, setNotice] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [captions, setCaptions] = useState<CaptionEntry[]>([]);
  const [textInput, setTextInput] = useState('');
  const [httpVoiceMode, setHttpVoiceMode] = useState(false);
  const [isRecordingTurn, setIsRecordingTurn] = useState(false);
  const [sendingTurn, setSendingTurn] = useState(false);

  // Shared refs
  const wsRef = useRef<WebSocket | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const isMutedRef = useRef(false);
  const captionsRef = useRef<CaptionEntry[]>([]);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const httpAudioElRef = useRef<HTMLAudioElement | null>(null);

  // AI Live audio refs
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);

  // WebRTC P2P refs
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    captionsRef.current = captions;
  }, [captions]);

  useEffect(() => {
    isMutedRef.current = isMuted;
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getAudioTracks()) {
        track.enabled = !isMuted;
      }
    }
  }, [isMuted]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage failures
    }
  }, [darkMode]);

  useEffect(() => {
    let active = true;
    setLoadingRoom(true);
    setRoomError(null);
    fetch(`/api/sales/voice/rooms/${encodeURIComponent(roomId)}`)
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as {
          room?: PublicCallRoomInfo;
          error?: string;
        };
        if (!res.ok || !data.room) {
          throw new Error(data.error || 'This call room link is invalid or has expired.');
        }
        return data.room;
      })
      .then((info) => {
        if (!active) return;
        setRoom(info);
        document.title = `Voice Call · ${info.productName}`;
      })
      .catch((err) => {
        if (!active) return;
        setRoomError(err instanceof Error ? err.message : 'Unable to load call room.');
      })
      .finally(() => {
        if (active) setLoadingRoom(false);
      });
    return () => {
      active = false;
    };
  }, [roomId]);

  const appendCaption = useCallback((speaker: CaptionEntry['speaker'], text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setCaptions((prev) => [
      ...prev.slice(-80),
      { id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, speaker, text: clean },
    ]);
  }, []);

  const stopAllPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Ignore stopped nodes
      }
    }
    activeSourcesRef.current = [];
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
      nextPlayTimeRef.current = outputAudioCtxRef.current.currentTime;
    }
  }, []);

  const playWavDataUrl = useCallback(
    (audioDataUrl: string) => {
      stopAllPlayback();
      try {
        const audio = new Audio(audioDataUrl);
        httpAudioElRef.current = audio;
        audio.onended = () => {
          if (httpAudioElRef.current === audio) httpAudioElRef.current = null;
        };
        void audio.play().catch(() => {});
      } catch {
        // Ignore playback errors
      }
    },
    [stopAllPlayback],
  );

  const playPcm24kChunk = useCallback((base64: string) => {
    if (!outputAudioCtxRef.current) {
      outputAudioCtxRef.current = new AudioContext({ sampleRate: 24000 });
      nextPlayTimeRef.current = outputAudioCtxRef.current.currentTime;
    }
    const ctx = outputAudioCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const samples = pcm16Base64ToFloat32(base64);
    if (samples.length === 0) return;
    const buffer = ctx.createBuffer(1, samples.length, 24000);
    buffer.getChannelData(0).set(samples);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    const startAt = Math.max(ctx.currentTime + 0.015, nextPlayTimeRef.current);
    source.start(startAt);
    nextPlayTimeRef.current = startAt + buffer.duration;
    activeSourcesRef.current.push(source);
    source.onended = () => {
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== source);
    };
  }, []);

  const cleanupCall = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      void inputAudioCtxRef.current.close().catch(() => {});
      inputAudioCtxRef.current = null;
    }
    stopAllPlayback();
    if (outputAudioCtxRef.current) {
      void outputAudioCtxRef.current.close().catch(() => {});
      outputAudioCtxRef.current = null;
    }
    if (pcRef.current) {
      try {
        pcRef.current.close();
      } catch {
        // Ignore
      }
      pcRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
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
    setSendingTurn(false);
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }
  }, [stopAllPlayback]);

  useEffect(() => {
    return () => {
      cleanupCall();
    };
  }, [cleanupCall]);

  const startTimer = () => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    setElapsedSec(0);
    timerRef.current = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
  };

  const handleStartAiCall = async () => {
    if (!room) return;
    cleanupCall();
    setNotice(null);
    setCaptions([]);
    setIsMuted(false);
    setPhase('connecting');

    let micStream: MediaStream | null = null;
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        micStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      }
    } catch {
      setNotice('Microphone unavailable — connected in Text-to-Voice mode so you can hear the executive and type below.');
    }

    const sendPublicHttpTurn = async (params: {
      audioBase64?: string;
      audioMimeType?: string;
      userText?: string;
      isOpening?: boolean;
    }): Promise<boolean> => {
      setSendingTurn(true);
      try {
        const history = captionsRef.current
          .filter((c) => c.speaker === 'agent' || c.speaker === 'prospect')
          .slice(-14)
          .map((c) => ({ speaker: c.speaker, text: c.text }));

        const res = await fetch('/api/sales/voice/turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'agent_call',
            roomId: room.roomId,
            audioBase64: params.audioBase64,
            audioMimeType: params.audioMimeType,
            userText: params.userText,
            isOpening: params.isOpening === true,
            history,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          userTranscript?: string;
          agentText?: string;
          audioDataUrl?: string | null;
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || 'Voice call turn failed.');
        if (params.audioBase64 && data.userTranscript) {
          appendCaption('prospect', data.userTranscript);
        }
        if (data.agentText) {
          appendCaption('agent', data.agentText);
        }
        if (data.audioDataUrl) {
          playWavDataUrl(data.audioDataUrl);
        }
        return true;
      } catch (err) {
        setNotice(err instanceof Error ? err.message : 'Unable to reach AI executive.');
        return false;
      } finally {
        setSendingTurn(false);
      }
    };

    const startHttpFallbackCall = async () => {
      mediaStreamRef.current = micStream;
      setHttpVoiceMode(true);
      setPhase('live');
      startTimer();
      appendCaption(
        'system',
        `Connected to ${room.productName} AI Executive (${room.voiceName}). Tap "Tap to Speak" or type below.`,
      );
      const ok = await sendPublicHttpTurn({ isOpening: true });
      if (!ok) {
        setPhase('error');
        cleanupCall();
      }
    };

    // Probe server capabilities; go straight to HTTPS Voice Mode on serverless hosts (e.g. Vercel)
    try {
      const statusRes = await fetch('/api/sales/voice/status');
      const statusData = (statusRes.ok ? await statusRes.json() : null) as {
        websocketSupported?: boolean;
      } | null;
      if (statusData && statusData.websocketSupported === false && !import.meta.env.VITE_VOICE_WS_URL) {
        await startHttpFallbackCall();
        return;
      }
    } catch {
      // Proceed to WebSocket attempt with automatic fallback
    }

    try {
      setHttpVoiceMode(false);
      let wsConnected = false;
      const ws = new WebSocket(buildWsUrl('/api/sales/voice/live'));
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'start',
            mode: 'agent_call',
            roomId: room.roomId,
            voiceName: room.voiceName,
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
          setPhase('live');
          startTimer();
          appendCaption(
            'system',
            `Connected to ${room.productName} AI Executive (${room.voiceName}). Speak whenever you are ready.`,
          );
          if (micStream) {
            mediaStreamRef.current = micStream;
            const inputCtx = new AudioContext({ sampleRate: 16000 });
            inputAudioCtxRef.current = inputCtx;
            const source = inputCtx.createMediaStreamSource(micStream);
            const processor = inputCtx.createScriptProcessor(4096, 1, 1);
            processorRef.current = processor;
            processor.onaudioprocess = (audioEvent) => {
              if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN || isMutedRef.current) {
                return;
              }
              const channel = audioEvent.inputBuffer.getChannelData(0);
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
          return;
        }
        if (msg.type === 'input_transcript' && typeof msg.text === 'string') {
          appendCaption('prospect', msg.text);
          return;
        }
        if (msg.type === 'output_transcript' && typeof msg.text === 'string') {
          appendCaption('agent', msg.text);
          return;
        }
        if (msg.type === 'error') {
          setNotice(typeof msg.message === 'string' ? msg.message : 'Unable to start AI voice call.');
          setPhase('error');
          cleanupCall();
        }
      };

      ws.onerror = () => {
        if (!wsConnected) {
          wsRef.current = null;
          void startHttpFallbackCall();
          return;
        }
        setNotice('Live voice connection interrupted.');
        setPhase('error');
        cleanupCall();
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          setPhase((prev) => (prev === 'live' || prev === 'connecting' ? 'idle' : prev));
        }
      };
    } catch {
      await startHttpFallbackCall();
    }
  };

  const dispatchPublicHttpTurn = async (params: {
    audioBase64?: string;
    audioMimeType?: string;
    userText?: string;
  }) => {
    if (!room) return;
    setSendingTurn(true);
    try {
      const history = captionsRef.current
        .filter((c) => c.speaker === 'agent' || c.speaker === 'prospect')
        .slice(-14)
        .map((c) => ({ speaker: c.speaker, text: c.text }));

      const res = await fetch('/api/sales/voice/turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'agent_call',
          roomId: room.roomId,
          audioBase64: params.audioBase64,
          audioMimeType: params.audioMimeType,
          userText: params.userText,
          history,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        userTranscript?: string;
        agentText?: string;
        audioDataUrl?: string | null;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Voice call turn failed.');
      if (params.audioBase64 && data.userTranscript) {
        appendCaption('prospect', data.userTranscript);
      }
      if (data.agentText) {
        appendCaption('agent', data.agentText);
      }
      if (data.audioDataUrl) {
        playWavDataUrl(data.audioDataUrl);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setSendingTurn(false);
    }
  };

  const handleTogglePublicRecordTurn = async () => {
    if (isRecordingTurn) {
      const rec = mediaRecorderRef.current;
      setIsRecordingTurn(false);
      if (rec && rec.state !== 'inactive') {
        rec.stop();
      }
      return;
    }

    stopAllPlayback();
    setNotice(null);
    let stream = mediaStreamRef.current;
    if (!stream || stream.getAudioTracks().every((t) => t.readyState !== 'live')) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        mediaStreamRef.current = stream;
      } catch (err) {
        setNotice(err instanceof Error ? `Microphone error: ${err.message}` : 'Microphone denied.');
        return;
      }
    }
    if (typeof MediaRecorder === 'undefined') {
      setNotice('Microphone recording unavailable — type your question below.');
      return;
    }
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : '';
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    recordedChunksRef.current = [];
    mediaRecorderRef.current = recorder;
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) recordedChunksRef.current.push(ev.data);
    };
    recorder.onstop = () => {
      const chunks = recordedChunksRef.current;
      recordedChunksRef.current = [];
      if (chunks.length === 0) return;
      const resolvedMime = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0];
      const blob = new Blob(chunks, { type: resolvedMime });
      void blobToBase64Payload(blob).then((audioBase64) =>
        dispatchPublicHttpTurn({ audioBase64, audioMimeType: resolvedMime }),
      );
    };
    recorder.start();
    setIsRecordingTurn(true);
  };

  const handleStartHumanWebRtc = async () => {
    if (!room) return;
    cleanupCall();
    setNotice(null);
    setCaptions([]);
    setIsMuted(false);
    setPhase('connecting');

    let micStream: MediaStream;
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('This browser does not support WebRTC microphone audio.');
      }
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      mediaStreamRef.current = micStream;
    } catch (err) {
      setNotice(
        err instanceof Error
          ? `Microphone access is required for direct WebRTC calling: ${err.message}`
          : 'Microphone access denied.',
      );
      setPhase('error');
      return;
    }

    try {
      const ws = new WebSocket(buildWsUrl('/api/sales/voice/webrtc'));
      wsRef.current = ws;

      const createPeerConnection = () => {
        const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
        pcRef.current = pc;

        for (const track of micStream.getTracks()) {
          pc.addTrack(track, micStream);
        }

        pc.ontrack = (event) => {
          const [remoteStream] = event.streams;
          if (remoteAudioRef.current && remoteStream) {
            remoteAudioRef.current.srcObject = remoteStream;
            void remoteAudioRef.current.play().catch(() => {});
          }
          setPhase('live');
          startTimer();
          appendCaption('system', 'Direct peer-to-peer WebRTC audio connected ($0 telecom cost).');
        };

        pc.onicecandidate = (event) => {
          if (event.candidate && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ice', candidate: event.candidate.toJSON() }));
          }
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'connected') {
            setPhase('live');
          } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
            setNotice('Direct audio connection interrupted.');
            setPhase('idle');
            cleanupCall();
          }
        };

        return pc;
      };

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'join', roomId: room.roomId, role: 'guest' }));
      };

      ws.onmessage = async (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        if (msg.type === 'joined') {
          const peerCount = Number(msg.peerCount ?? 1);
          if (peerCount < 2) {
            setPhase('waiting_peer');
            appendCaption('system', 'Joined room — waiting for the sales representative to join…');
          } else {
            appendCaption('system', 'Sales representative is in the room — negotiating direct audio…');
          }
          return;
        }
        if (msg.type === 'peer_joined') {
          appendCaption('system', 'Sales representative joined — connecting audio…');
          return;
        }
        if (msg.type === 'offer' && msg.sdp) {
          const pc = pcRef.current ?? createPeerConnection();
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          ws.send(JSON.stringify({ type: 'answer', sdp: answer }));
          return;
        }
        if (msg.type === 'ice' && msg.candidate && pcRef.current) {
          try {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(msg.candidate as RTCIceCandidateInit));
          } catch {
            // Ignore stale ICE candidates
          }
          return;
        }
        if (msg.type === 'peer_left' || msg.type === 'hangup') {
          appendCaption('system', 'The sales representative left the call.');
          cleanupCall();
          setPhase('idle');
          return;
        }
        if (msg.type === 'error') {
          setNotice(typeof msg.message === 'string' ? msg.message : 'Unable to join call room.');
          setPhase('error');
          cleanupCall();
        }
      };

      ws.onerror = () => {
        setNotice(
          'Direct P2P audio requires a WebSocket host. Switch to "Talk to AI Executive" above to speak right now in your browser.',
        );
        setPhase('error');
        cleanupCall();
      };
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'WebRTC setup failed.');
      setPhase('error');
      cleanupCall();
    }
  };

  const handleEndCall = () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN && mode === 'human_webrtc') {
      wsRef.current.send(JSON.stringify({ type: 'hangup' }));
    }
    cleanupCall();
    setPhase('idle');
  };

  const handleSendTextMessage = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = textInput.trim();
    if (!clean || phase !== 'live') return;
    if (httpVoiceMode) {
      appendCaption('prospect', clean);
      setTextInput('');
      void dispatchPublicHttpTurn({ userText: clean });
      return;
    }
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    appendCaption('prospect', clean);
    wsRef.current.send(JSON.stringify({ type: 'text_turn', text: clean }));
    setTextInput('');
  };

  const isActive = phase === 'connecting' || phase === 'waiting_peer' || phase === 'live';

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 flex flex-col">
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Minimal Top Bar */}
      <header className="h-14 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-4 sm:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-[#1D4ED8] text-white flex items-center justify-center text-xs font-bold shrink-0">
            K
          </div>
          <div className="min-w-0">
            <span className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100 truncate block">
              {room ? room.productName : 'Agent Kova Voice Room'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {room?.bookingLink && /^https?:\/\//i.test(room.bookingLink) && (
            <a
              href={room.bookingLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
            >
              <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
              Book Meeting
              <ExternalLink className="w-3 h-3 opacity-70" aria-hidden="true" />
            </a>
          )}
          <button
            type="button"
            onClick={() => setDarkMode((v) => !v)}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Call Container */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        {loadingRoom ? (
          <div className="flex items-center gap-2.5 text-sm text-slate-600 dark:text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            Loading secure browser voice room…
          </div>
        ) : roomError || !room ? (
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4 text-center">
            <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Voice Call Room Unavailable
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {roomError || 'This call link could not be found or has expired.'}
            </p>
            <a
              href="/"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Return to Agent Kova
            </a>
          </div>
        ) : (
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
            {/* Header Details */}
            <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  Direct Browser Voice Room · Free WebRTC Audio
                </div>
                {phase === 'live' && (
                  <div className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                    <Radio className="w-3.5 h-3.5 animate-pulse" aria-hidden="true" />
                    LIVE · {formatCallDuration(elapsedSec)}
                  </div>
                )}
              </div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                {room.companyName
                  ? `${room.productName} × ${room.companyName}`
                  : `Talk with ${room.productName}`}
              </h1>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                No phone charges or downloads required. Choose whether to speak immediately with our live AI executive or connect peer-to-peer with{' '}
                {room.sellerName || 'a human sales representative'}.
              </p>
            </div>

            {/* Mode Switcher */}
            <div className="p-5 sm:p-6 space-y-5">
              <div
                role="tablist"
                aria-label="Choose voice call mode"
                className="grid grid-cols-1 sm:grid-cols-2 gap-3"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'ai_agent'}
                  disabled={isActive}
                  onClick={() => setMode('ai_agent')}
                  className={`text-left p-4 rounded-xl border transition-colors cursor-pointer disabled:opacity-60 ${
                    mode === 'ai_agent'
                      ? 'border-[#1D4ED8] bg-[#1D4ED8]/5 dark:bg-[#3B82F6]/10'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <Headphones className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                    Talk to AI Executive
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                    Instant 24/7 voice briefing, Q&amp;A, and pricing overview in your browser.
                  </p>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'human_webrtc'}
                  disabled={isActive}
                  onClick={() => setMode('human_webrtc')}
                  className={`text-left p-4 rounded-xl border transition-colors cursor-pointer disabled:opacity-60 ${
                    mode === 'human_webrtc'
                      ? 'border-[#1D4ED8] bg-[#1D4ED8]/5 dark:bg-[#3B82F6]/10'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <UserCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    Direct Call with Human Rep
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                    Encrypted peer-to-peer WebRTC audio directly with {room.sellerName || 'our team'}.
                  </p>
                </button>
              </div>

              {notice && (
                <div
                  role="status"
                  className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-950 dark:text-amber-200"
                >
                  {notice}
                </div>
              )}

              {/* Primary Call Controls */}
              <div className="flex flex-wrap items-center gap-3">
                {!isActive ? (
                  <button
                    type="button"
                    onClick={() =>
                      void (mode === 'ai_agent' ? handleStartAiCall() : handleStartHumanWebRtc())
                    }
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <PhoneCall className="w-4 h-4" aria-hidden="true" />
                    {mode === 'ai_agent' ? 'Start Live AI Voice Call' : 'Join Direct WebRTC Audio'}
                  </button>
                ) : (
                  <>
                    {httpVoiceMode && mode === 'ai_agent' ? (
                      <button
                        type="button"
                        disabled={sendingTurn}
                        onClick={() => void handleTogglePublicRecordTurn()}
                        className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white rounded-lg transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                          isRecordingTurn
                            ? 'bg-red-600 hover:bg-red-700'
                            : 'bg-emerald-600 hover:bg-emerald-700'
                        }`}
                      >
                        {sendingTurn ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            AI Replying…
                          </>
                        ) : isRecordingTurn ? (
                          <>
                            <MicOff className="w-4 h-4" />
                            Stop &amp; Send Voice
                          </>
                        ) : (
                          <>
                            <Mic className="w-4 h-4" />
                            Tap to Speak
                          </>
                        )}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setIsMuted((m) => !m)}
                        className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                          isMuted
                            ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200'
                            : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                        {isMuted ? 'Unmute Mic' : 'Mute Mic'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleEndCall}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <PhoneOff className="w-4 h-4" aria-hidden="true" />
                      End Call
                    </button>

                    <span className="text-xs text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                      {phase === 'connecting' && (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          Connecting…
                        </>
                      )}
                      {phase === 'waiting_peer' && (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          Waiting for representative to join…
                        </>
                      )}
                      {phase === 'live' && (
                        <>
                          <Volume2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                          Audio active
                        </>
                      )}
                    </span>
                  </>
                )}
              </div>

              {/* Live Transcript / Activity Feed */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F19] p-4 space-y-2.5 min-h-[160px] max-h-72 overflow-y-auto">
                {captions.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {mode === 'ai_agent'
                      ? 'Live captions will appear here as soon as you start the call.'
                      : 'Click "Join Direct WebRTC Audio" to connect directly with the representative in this room.'}
                  </p>
                ) : (
                  captions.map((item) => (
                    <div key={item.id} className="text-xs leading-relaxed">
                      <span
                        className={`font-semibold mr-1.5 ${
                          item.speaker === 'agent'
                            ? 'text-[#1D4ED8] dark:text-[#60A5FA]'
                            : item.speaker === 'prospect'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {item.speaker === 'agent'
                          ? `${room.productName}:`
                          : item.speaker === 'prospect'
                            ? 'You:'
                            : 'Status:'}
                      </span>
                      <span className="text-slate-800 dark:text-slate-200">{item.text}</span>
                    </div>
                  ))
                )}
              </div>

              {/* Optional Text Input when AI call is live */}
              {mode === 'ai_agent' && phase === 'live' && (
                <form onSubmit={handleSendTextMessage} className="flex gap-2">
                  <input
                    type="text"
                    aria-label="Type a question for the AI executive"
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                    placeholder="Or type a question if you prefer not to use your microphone…"
                    className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                  />
                  <button
                    type="submit"
                    disabled={!textInput.trim()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    Send
                  </button>
                </form>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
