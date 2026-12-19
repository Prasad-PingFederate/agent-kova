import { useRef, useState } from 'react';
import {
  AlertCircle,
  Download,
  FileAudio,
  Image as ImageIcon,
  Loader2,
  Mic,
  Palette,
  Sparkles,
  Upload,
  Volume2,
} from 'lucide-react';
import { TTS_VOICES, type TtsVoiceName } from '../lib/creativeHelpers';

type CreativeTab = 'tts' | 'podcast' | 'vector' | 'transcribe';

async function readSafeJson<T>(res: Response): Promise<T & { error?: string }> {
  const raw = await res.text();
  try {
    return JSON.parse(raw) as T & { error?: string };
  } catch {
    throw new Error(raw.trim().slice(0, 220) || `Server returned HTTP ${res.status}`);
  }
}

export function CreativeStudioView() {
  const [tab, setTab] = useState<CreativeTab>('tts');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Single-speaker TTS state
  const [ttsText, setTtsText] = useState(
    'Welcome to Kova Creative Studio. Your briefing, podcast dialogue, and vector diagrams are ready to download.',
  );
  const [ttsVoice, setTtsVoice] = useState<TtsVoiceName>('Kore');
  const [ttsStyle, setTtsStyle] = useState('Clear, confident narrator');
  const [ttsAudioUrl, setTtsAudioUrl] = useState<string | null>(null);

  // Dual-speaker Podcast state
  const [podcastScript, setPodcastScript] = useState(
    'Alex: Welcome back! <breath> Today we are exploring autonomous computer-use workflows inside Kova.\nSam: That is huge, |yeah| especially with live Google Workspace sync and local OS command execution.',
  );
  const [hostVoice, setHostVoice] = useState<TtsVoiceName>('Puck');
  const [guestVoice, setGuestVoice] = useState<TtsVoiceName>('Kore');
  const [podcastAudioUrl, setPodcastAudioUrl] = useState<string | null>(null);

  // Vector SVG / PNG Art state
  const [svgPrompt, setSvgPrompt] = useState(
    'Clean technical architecture diagram of an AI Agent connecting to Gmail, Google Drive, Calendar, Local Terminal, and Computer Vision',
  );
  const [svgStyle, setSvgStyle] = useState<'editorial' | 'technical' | 'minimal' | 'isometric'>(
    'technical',
  );
  const [svgAspect, setSvgAspect] = useState<'16:9' | '1:1' | '4:3'>('16:9');
  const [svgResult, setSvgResult] = useState<{
    svgMarkup: string;
    width: number;
    height: number;
    modelUsed: string;
  } | null>(null);

  // Audio transcription state
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const [audioFileName, setAudioFileName] = useState<string | null>(null);
  const [audioPayload, setAudioPayload] = useState<{ base64: string; mimeType: string } | null>(null);
  const [transcript, setTranscript] = useState<string>('');

  const handleGenerateTts = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/creative/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: ttsText, voiceName: ttsVoice, style: ttsStyle }),
      });
      const data = await readSafeJson<{ audioDataUrl: string }>(res);
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      setTtsAudioUrl(data.audioDataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate speech.');
    } finally {
      setBusy(false);
    }
  };

  const handleGeneratePodcast = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/creative/podcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ script: podcastScript, hostVoice, guestVoice }),
      });
      const data = await readSafeJson<{ audioDataUrl: string }>(res);
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      setPodcastAudioUrl(data.audioDataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate podcast dialogue.');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateSvg = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/creative/svg', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: svgPrompt, style: svgStyle, aspect: svgAspect }),
      });
      const data = await readSafeJson<{
        svgMarkup: string;
        width: number;
        height: number;
        modelUsed: string;
      }>(res);
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      setSvgResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate vector artwork.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadSvg = () => {
    if (!svgResult) return;
    const blob = new Blob([svgResult.svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'kova-illustration.svg';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadPng = () => {
    if (!svgResult) return;
    const svgBlob = new Blob([svgResult.svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = svgResult.width * 2;
      canvas.height = svgResult.height * 2;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pngUrl = canvas.toDataURL('image/png');
        const link = document.createElement('a');
        link.href = pngUrl;
        link.download = 'kova-illustration.png';
        link.click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const handleSelectAudio = (file?: File) => {
    if (!file) return;
    setError(null);
    setAudioFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const raw = typeof reader.result === 'string' ? reader.result : '';
      const base64 = raw.split(',')[1] ?? '';
      setAudioPayload({ base64, mimeType: file.type || 'audio/mp3' });
    };
    reader.readAsDataURL(file);
  };

  const handleTranscribe = async () => {
    if (!audioPayload) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/creative/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: audioPayload.base64,
          mimeType: audioPayload.mimeType,
        }),
      });
      const data = await readSafeJson<{ transcript: string }>(res);
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      setTranscript(data.transcript);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to transcribe audio.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 py-6 bg-[#FAFAFA] dark:bg-[#111114]">
      <div className="max-w-6xl mx-auto space-y-5">
        <h1 className="sr-only">Creative Studio</h1>
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-3.5">
          <div role="tablist" aria-label="Creative Studio tools" className="flex flex-nowrap sm:flex-wrap items-center gap-1 overflow-x-auto max-w-full pb-0.5 sm:pb-0">
            {[
              { id: 'tts' as const, label: 'Voice Synthesis (TTS)', icon: Volume2 },
              { id: 'podcast' as const, label: 'Dual-Speaker Podcast', icon: Mic },
              { id: 'vector' as const, label: 'Vector Art & Diagrams', icon: Palette },
              { id: 'transcribe' as const, label: 'Audio Transcription', icon: FileAudio },
            ].map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setTab(item.id);
                    setError(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#3B82F6]/15 dark:text-[#93C5FD] font-semibold'
                      : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {item.label}
                </button>
              );
            })}
          </div>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            Speech, Podcasting, SVG/PNG Art &amp; Transcription
          </span>
        </div>

        {error && (
          <div className="flex items-start gap-2.5 px-4 py-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-xl text-sm text-red-700 dark:text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {/* SINGLE-SPEAKER TTS */}
        {tab === 'tts' && (
          <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="creative-tts-voice"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                >
                  Voice Persona
                </label>
                <select
                  id="creative-tts-voice"
                  value={ttsVoice}
                  onChange={(e) => setTtsVoice(e.target.value as TtsVoiceName)}
                  className="w-full px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                >
                  {TTS_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label} — {v.character}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="creative-tts-style"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                >
                  Delivery Style
                </label>
                <input
                  id="creative-tts-style"
                  type="text"
                  value={ttsStyle}
                  onChange={(e) => setTtsStyle(e.target.value)}
                  className="w-full px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
            </div>

            <textarea
              rows={5}
              aria-label="Narration script"
              value={ttsText}
              onChange={(e) => setTtsText(e.target.value)}
              placeholder="Enter narration script..."
              className="w-full px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGenerateTts()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Volume2 className="w-3.5 h-3.5" />}
                Generate Voice WAV
              </button>

              {ttsAudioUrl && (
                <div className="flex items-center gap-3 flex-1 min-w-[260px]">
                  <audio controls src={ttsAudioUrl} className="h-9 flex-1" />
                  <a
                    href={ttsAudioUrl}
                    download="kova-voiceover.wav"
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 rounded-lg hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    WAV
                  </a>
                </div>
              )}
            </div>
          </div>
        )}

        {/* DUAL-SPEAKER PODCAST */}
        {tab === 'podcast' && (
          <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="creative-host-voice"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                >
                  Host Voice (Alex)
                </label>
                <select
                  id="creative-host-voice"
                  value={hostVoice}
                  onChange={(e) => setHostVoice(e.target.value as TtsVoiceName)}
                  className="w-full px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                >
                  {TTS_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label} — {v.character}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="creative-guest-voice"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                >
                  Guest Voice (Sam)
                </label>
                <select
                  id="creative-guest-voice"
                  value={guestVoice}
                  onChange={(e) => setGuestVoice(e.target.value as TtsVoiceName)}
                  className="w-full px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                >
                  {TTS_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label} — {v.character}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <textarea
              rows={6}
              aria-label="Podcast dialogue script"
              value={podcastScript}
              onChange={(e) => setPodcastScript(e.target.value)}
              placeholder="Alex: Opening line...\nSam: Response..."
              className="w-full px-3 py-2 text-sm font-mono text-zinc-900 dark:text-zinc-100 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGeneratePodcast()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mic className="w-3.5 h-3.5" />}
                Render Podcast Dialogue
              </button>

              {podcastAudioUrl && (
                <div className="flex items-center gap-3 flex-1 min-w-[260px]">
                  <audio controls src={podcastAudioUrl} className="h-9 flex-1" />
                  <a
                    href={podcastAudioUrl}
                    download="kova-podcast.wav"
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    WAV
                  </a>
                </div>
              )}
            </div>
          </div>
        )}

        {/* VECTOR SVG -> PNG ART */}
        {tab === 'vector' && (
          <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="creative-svg-style"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                >
                  Visual Style
                </label>
                <select
                  id="creative-svg-style"
                  value={svgStyle}
                  onChange={(e) => setSvgStyle(e.target.value as typeof svgStyle)}
                  className="w-full px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                >
                  <option value="technical">Technical System Diagram</option>
                  <option value="editorial">Editorial Illustration</option>
                  <option value="isometric">Isometric 2.5D Vector</option>
                  <option value="minimal">Swiss Minimal Poster</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="creative-svg-aspect"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                >
                  Aspect Ratio
                </label>
                <select
                  id="creative-svg-aspect"
                  value={svgAspect}
                  onChange={(e) => setSvgAspect(e.target.value as typeof svgAspect)}
                  className="w-full px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                >
                  <option value="16:9">16:9 Widescreen (1200×675)</option>
                  <option value="4:3">4:3 Presentation (960×720)</option>
                  <option value="1:1">1:1 Square (800×800)</option>
                </select>
              </div>
            </div>

            <textarea
              rows={3}
              aria-label="Vector artwork prompt"
              value={svgPrompt}
              onChange={(e) => setSvgPrompt(e.target.value)}
              placeholder="Describe the diagram, UI wireframe, or vector artwork..."
              className="w-full px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGenerateSvg()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                Generate Vector Artwork
              </button>

              {svgResult && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadSvg}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Export SVG
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadPng}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg cursor-pointer"
                  >
                    <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                    Export 2x PNG
                  </button>
                </div>
              )}
            </div>

            {svgResult && (
              <div
                className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white p-3 overflow-hidden"
                dangerouslySetInnerHTML={{ __html: svgResult.svgMarkup }}
              />
            )}
          </div>
        )}

        {/* AUDIO TRANSCRIPTION */}
        {tab === 'transcribe' && (
          <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 space-y-4">
            <input
              ref={audioInputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                handleSelectAudio(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => audioInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 rounded-lg hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  {audioFileName || 'Upload Audio Clip (.mp3, .wav, .webm)'}
                </button>
              </div>
              <button
                type="button"
                disabled={busy || !audioPayload}
                onClick={() => void handleTranscribe()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileAudio className="w-3.5 h-3.5" />}
                Transcribe Audio
              </button>
            </div>
            {transcript && (
              <div className="p-4 rounded-lg bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
                <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 mb-2">
                  Transcript
                </div>
                <p className="text-sm text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap leading-relaxed">
                  {transcript}
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
