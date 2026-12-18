import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Calendar as CalendarIcon,
  Camera,
  Check,
  CheckSquare,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Folder,
  FolderOpen,
  FolderSearch,
  Globe,
  Hash,
  Loader2,
  Mail,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  MousePointerClick,
  Play,
  PlugZap,
  Search,
  ShieldAlert,
  Sparkles,
  Square,
  Terminal,
  Upload,
  Zap,
} from 'lucide-react';
import {
  buildFolderAndFileIndex,
  formatBytes,
  searchIndexedEntries,
  summarizeDeviceMatchesForAgent,
  type IndexedDeviceEntry,
} from '../lib/deviceSearch';
import {
  computeFingerprintFromRgba,
  FINGERPRINT_HEIGHT,
  FINGERPRINT_WIDTH,
  shouldSkipUnchangedFrame,
  VISION_TOKEN_PRESETS,
} from '../lib/frameDiff';
import {
  createGoogleTask,
  fetchTaskLists,
  GoogleTasksAuthError,
} from '../lib/googleTasks';
import {
  createCalendarEvent,
  sendGmailMessage,
  validateCalendarEventInput,
  validateEmailComposeInput,
} from '../lib/googleWorkspace';
import {
  buildLocalBridgeRunnerScript,
  execLocalBridgeCommand,
  executeLocalBridgeDesktopSteps,
  generateBridgeToken,
  LOCAL_BRIDGE_DEFAULT_URL,
  probeLocalBridge,
  type LocalBridgeExecResult,
  type LocalBridgeHealth,
} from '../lib/localBridge';
import {
  assessOpenSkyBatchSafety,
  describeDesktopPrivacyRoute,
  LocalOpenSkyCommandSession,
  spokenApprovalAnswer,
  validateOpenSkySteps,
  type OpenSkyDesktopStep,
  type OpenSkyOverlayMark,
  type OpenSkySafetyAssessment,
} from '../lib/openskyEngine';
import { formatInrAmount } from '../lib/budgetMath';
import type {
  ComputerUseAction,
  MonitorObservation,
  MonitorSuggestedTask,
  VisionTokenMode,
} from '../lib/types';
import { ConfirmActionModal } from './ConfirmActionModal';

interface MonitorViewProps {
  googleAccessToken: string | null;
  onRequestGoogleSignIn: () => Promise<string | null>;
  onClearGoogleToken: () => void;
  onSendToWorkspace: (prompt: string, contextBrief: string) => void;
}

interface DeviceSnapshot {
  online: boolean;
  networkLabel: string | null;
  batteryLabel: string | null;
  screenLabel: string;
  coresLabel: string | null;
}

interface WebExtractResponse {
  url: string;
  finalUrl: string;
  statusCode: number;
  title: string;
  description: string;
  headings: string[];
  links: Array<{ text: string; href: string }>;
  textContent: string;
  wordCount: number;
  fetchedAt: string;
}

type PendingConfirmAction =
  | {
      kind: 'google_task';
      task: MonitorSuggestedTask;
      listId: string;
      listTitle: string;
    }
  | {
      kind: 'gmail_send';
      to: string;
      subject: string;
      body: string;
    }
  | {
      kind: 'calendar_create';
      summary: string;
      date: string;
      startTime: string;
      endTime: string;
      description?: string;
    }
  | {
      kind: 'bridge_exec';
      command: string;
    };

type MonitorTab = 'screen' | 'browser' | 'folders';

// File System Access API minimal local typing (supported on Chromium desktop)
interface FsFileHandle {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
}

interface FsDirectoryHandle {
  kind: 'directory';
  name: string;
  values: () => AsyncIterable<FsFileHandle | FsDirectoryHandle>;
}

const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.cache', '__pycache__']);
const MAX_INDEXED_FILES = 4000;

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

async function readSafeJson<T>(res: Response): Promise<T & { error?: string }> {
  const rawText = await res.text();
  if (!rawText.trim()) {
    if (!res.ok) {
      throw new Error(`Server returned empty response (HTTP ${res.status}).`);
    }
    return {} as T & { error?: string };
  }
  try {
    return JSON.parse(rawText) as T & { error?: string };
  } catch {
    const snippet = rawText.replace(/\s+/g, ' ').trim().slice(0, 180);
    throw new Error(
      res.ok
        ? `Unexpected server response format: ${snippet}`
        : `Server error (${res.status}): ${snippet}`,
    );
  }
}

function formatActionTypeLabel(actionType: ComputerUseAction['actionType']): string {
  switch (actionType) {
    case 'click':
      return 'Click';
    case 'type':
      return 'Type';
    case 'scroll':
      return 'Scroll';
    case 'hotkey':
      return 'Hotkey';
    case 'navigate':
      return 'Navigate';
    case 'shell':
      return 'Shell';
    case 'workspace_task':
      return 'Task';
    case 'workspace_email':
      return 'Gmail';
    case 'workspace_event':
      return 'Calendar';
    default:
      return 'Step';
  }
}

function triggerDownloadText(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/javascript;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function MonitorView({
  googleAccessToken,
  onRequestGoogleSignIn,
  onClearGoogleToken,
  onSendToWorkspace,
}: MonitorViewProps) {
  const [activeTab, setActiveTab] = useState<MonitorTab>('screen');

  // Live Device Info (strictly real browser-reported APIs)
  const [deviceInfo, setDeviceInfo] = useState<DeviceSnapshot>(() => ({
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    networkLabel: null,
    batteryLabel: null,
    screenLabel:
      typeof window !== 'undefined' ? `${window.screen.width}×${window.screen.height}` : '—',
    coresLabel:
      typeof navigator !== 'undefined' && navigator.hardwareConcurrency
        ? `${navigator.hardwareConcurrency} cores`
        : null,
  }));

  useEffect(() => {
    const updateOnline = () => {
      const nav = navigator as Navigator & {
        connection?: { effectiveType?: string; downlink?: number };
      };
      const conn = nav.connection;
      const networkLabel = conn?.effectiveType
        ? `${conn.effectiveType.toUpperCase()}${conn.downlink ? ` · ${conn.downlink} Mbps` : ''}`
        : null;
      setDeviceInfo((prev) => ({
        ...prev,
        online: navigator.onLine,
        networkLabel,
      }));
    };

    updateOnline();
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);

    const navWithBattery = navigator as Navigator & {
      getBattery?: () => Promise<{
        level: number;
        charging: boolean;
        addEventListener?: (evt: string, fn: () => void) => void;
        removeEventListener?: (evt: string, fn: () => void) => void;
      }>;
    };

    let batteryObj: {
      level: number;
      charging: boolean;
      addEventListener?: (evt: string, fn: () => void) => void;
      removeEventListener?: (evt: string, fn: () => void) => void;
    } | null = null;
    let updateBattery: (() => void) | null = null;

    if (typeof navWithBattery.getBattery === 'function') {
      navWithBattery
        .getBattery()
        .then((battery) => {
          batteryObj = battery;
          updateBattery = () => {
            const pct = Math.round(battery.level * 100);
            setDeviceInfo((prev) => ({
              ...prev,
              batteryLabel: `Battery ${pct}%${battery.charging ? ' ⚡' : ''}`,
            }));
          };
          updateBattery();
          battery.addEventListener?.('levelchange', updateBattery);
          battery.addEventListener?.('chargingchange', updateBattery);
        })
        .catch(() => {
          // Battery API unavailable or blocked
        });
    }

    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
      if (batteryObj && updateBattery) {
        batteryObj.removeEventListener?.('levelchange', updateBattery);
        batteryObj.removeEventListener?.('chargingchange', updateBattery);
      }
    };
  }, []);

  // Screen & Snapshot Vision Monitor State (default high-res crisp analysis)
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const [isSharingScreen, setIsSharingScreen] = useState(false);
  const [snapshotPreviewUrl, setSnapshotPreviewUrl] = useState<string | null>(null);
  const [snapshotPayload, setSnapshotPayload] = useState<{
    base64: string;
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  } | null>(null);
  const [tokenMode, setTokenMode] = useState<VisionTokenMode>('crisp');
  const [skipIdleFrames, setSkipIdleFrames] = useState(true);
  const [skippedFramesCount, setSkippedFramesCount] = useState(0);
  const [idleSkipNote, setIdleSkipNote] = useState<string | null>(null);
  const lastFingerprintRef = useRef<number[] | null>(null);
  const rawSnapshotDataUrlRef = useRef<string | null>(null);

  const [goal, setGoal] = useState('');
  const [autoIntervalSec, setAutoIntervalSec] = useState<0 | 30 | 60>(0);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [monitorError, setMonitorError] = useState<string | null>(null);
  const [observations, setObservations] = useState<MonitorObservation[]>([]);
  const [selectedObsId, setSelectedObsId] = useState<string | null>(null);
  const [selectedStepNum, setSelectedStepNum] = useState<number | null>(null);
  const [copiedCommandStep, setCopiedCommandStep] = useState<number | null>(null);

  // Unified Confirmation Modal State for Tasks / Gmail / Calendar / Local OS Shell
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Live Web Agent State
  const [browserUrlInput, setBrowserUrlInput] = useState('https://example.com');
  const [browserLoading, setBrowserLoading] = useState(false);
  const [browserError, setBrowserError] = useState<string | null>(null);
  const [browserPage, setBrowserPage] = useState<WebExtractResponse | null>(null);

  // OpenSky Voice, Safety & Desktop Control State
  const localCmdSessionRef = useRef<LocalOpenSkyCommandSession | null>(null);
  if (!localCmdSessionRef.current) {
    localCmdSessionRef.current = new LocalOpenSkyCommandSession();
  }
  const speechRecRef = useRef<{ stop?: () => void } | null>(null);
  const [openSkyCmdInput, setOpenSkyCmdInput] = useState('');
  const [isListeningVoice, setIsListeningVoice] = useState(false);
  const [showNumberOverlays, setShowNumberOverlays] = useState(true);
  const [askBeforeEveryClick, setAskBeforeEveryClick] = useState(false);
  const [overlayMarks, setOverlayMarks] = useState<OpenSkyOverlayMark[]>([]);
  const [lastPrivacyRoute, setLastPrivacyRoute] = useState<{ badge: string; detail: string }>(() =>
    describeDesktopPrivacyRoute({ isLocalCommand: true, bridgeConnected: false }),
  );
  const [openSkyReview, setOpenSkyReview] = useState<{
    steps: OpenSkyDesktopStep[];
    labels: string[];
    assessment: OpenSkySafetyAssessment;
  } | null>(null);
  const [openSkyBusy, setOpenSkyBusy] = useState(false);

  // Local OS Companion Bridge State (127.0.0.1:47821, session token only)
  const [bridgeUrl, setBridgeUrl] = useState(LOCAL_BRIDGE_DEFAULT_URL);
  const [bridgeToken, setBridgeToken] = useState(() => generateBridgeToken());
  const [bridgeHealth, setBridgeHealth] = useState<LocalBridgeHealth | null>(null);
  const [bridgeProbing, setBridgeProbing] = useState(false);
  const [bridgeCommand, setBridgeCommand] = useState('');
  const [bridgeResult, setBridgeResult] = useState<LocalBridgeExecResult | null>(null);
  const [bridgeDownloaded, setBridgeDownloaded] = useState(false);

  // Local Folder & File Finder State
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const fileMapRef = useRef<Map<string, File>>(new Map());
  const [folderRootName, setFolderRootName] = useState<string | null>(null);
  const [indexedEntries, setIndexedEntries] = useState<IndexedDeviceEntry[]>([]);
  const [isIndexing, setIsIndexing] = useState(false);
  const [folderSearchQuery, setFolderSearchQuery] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<{
    path: string;
    content: string;
    sizeBytes: number;
  } | null>(null);

  const supportsScreenShare =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');

  const stopScreenShare = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsSharingScreen(false);
    setAutoIntervalSec(0);
  }, []);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          track.stop();
        }
      }
    };
  }, []);

  const startScreenShare = async () => {
    setMonitorError(null);
    if (!supportsScreenShare) {
      setMonitorError(
        'Live screen sharing is not supported in this browser. Use Upload Screenshot or Camera Capture instead.',
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 2, max: 5 } },
        audio: false,
      });
      streamRef.current = stream;
      rawSnapshotDataUrlRef.current = null;
      lastFingerprintRef.current = null;
      setIdleSkipNote(null);
      setSnapshotPreviewUrl(null);
      setSnapshotPayload(null);
      setIsSharingScreen(true);

      const [videoTrack] = stream.getVideoTracks();
      if (videoTrack) {
        videoTrack.onended = () => {
          stopScreenShare();
        };
      }

      requestAnimationFrame(() => {
        if (videoRef.current && streamRef.current) {
          videoRef.current.srcObject = streamRef.current;
          void videoRef.current.play().catch(() => undefined);
        }
      });
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Screen sharing permission was cancelled.'
          : 'Unable to start screen capture in this environment. You can upload a screenshot or take a photo instead.';
      setMonitorError(message);
    }
  };

  const compressImageDataUrl = useCallback(
    (
      dataUrl: string,
      mode: VisionTokenMode,
      fallbackMime: 'image/jpeg' | 'image/png' | 'image/webp',
    ) => {
      const preset = VISION_TOKEN_PRESETS[mode];
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, preset.maxDim / Math.max(img.width || 1, img.height || 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          const base64 = dataUrl.split(',')[1] ?? '';
          setSnapshotPreviewUrl(dataUrl);
          setSnapshotPayload({ base64, mimeType: fallbackMime });
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressedUrl = canvas.toDataURL('image/jpeg', preset.jpegQuality);
        setSnapshotPreviewUrl(compressedUrl);
        setSnapshotPayload({
          base64: compressedUrl.split(',')[1] ?? '',
          mimeType: 'image/jpeg',
        });
      };
      img.onerror = () => {
        setMonitorError('Unable to decode the selected image file.');
      };
      img.src = dataUrl;
    },
    [],
  );

  useEffect(() => {
    if (!isSharingScreen && rawSnapshotDataUrlRef.current) {
      compressImageDataUrl(rawSnapshotDataUrlRef.current, tokenMode, 'image/jpeg');
    }
  }, [tokenMode, isSharingScreen, compressImageDataUrl]);

  const handleImageFileSelect = (file: File | undefined) => {
    if (!file) return;
    setMonitorError(null);
    setIdleSkipNote(null);
    lastFingerprintRef.current = null;
    stopScreenShare();

    const validMime: 'image/jpeg' | 'image/png' | 'image/webp' =
      file.type === 'image/png' || file.type === 'image/webp' ? file.type : 'image/jpeg';

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        setMonitorError('Failed to read the selected image.');
        return;
      }
      rawSnapshotDataUrlRef.current = dataUrl;
      compressImageDataUrl(dataUrl, tokenMode, validMime);
    };
    reader.readAsDataURL(file);
  };

  const extractFingerprint = useCallback((source: CanvasImageSource): number[] => {
    const fpCanvas = document.createElement('canvas');
    fpCanvas.width = FINGERPRINT_WIDTH;
    fpCanvas.height = FINGERPRINT_HEIGHT;
    const fpCtx = fpCanvas.getContext('2d');
    if (!fpCtx) return [];
    fpCtx.drawImage(source, 0, 0, FINGERPRINT_WIDTH, FINGERPRINT_HEIGHT);
    const imageData = fpCtx.getImageData(0, 0, FINGERPRINT_WIDTH, FINGERPRINT_HEIGHT);
    return computeFingerprintFromRgba(imageData.data);
  }, []);

  const captureCurrentFrame = useCallback((): {
    base64: string;
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    source: 'screen' | 'snapshot';
    fingerprint: number[];
  } | null => {
    const preset = VISION_TOKEN_PRESETS[tokenMode];

    if (isSharingScreen && videoRef.current && videoRef.current.videoWidth > 0) {
      const video = videoRef.current;
      const scale = Math.min(1, preset.maxDim / Math.max(video.videoWidth, video.videoHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const jpegUrl = canvas.toDataURL('image/jpeg', preset.jpegQuality);
      const fingerprint = extractFingerprint(canvas);
      return {
        base64: jpegUrl.split(',')[1] ?? '',
        mimeType: 'image/jpeg',
        source: 'screen',
        fingerprint,
      };
    }

    if (snapshotPayload) {
      return {
        base64: snapshotPayload.base64,
        mimeType: snapshotPayload.mimeType,
        source: 'snapshot',
        fingerprint: [],
      };
    }

    return null;
  }, [isSharingScreen, snapshotPayload, tokenMode, extractFingerprint]);

  const activeObservation =
    observations.find((o) => o.id === selectedObsId) ?? observations[0] ?? null;

  const analyzeNow = useCallback(
    async (isAutoTick = false) => {
      if (isAnalyzing) return;
      const frame = captureCurrentFrame();
      if (!frame) {
        setMonitorError('Share your screen or upload a screenshot/photo before running analysis.');
        return;
      }

      if (isAutoTick && skipIdleFrames && frame.fingerprint.length > 0) {
        const diff = shouldSkipUnchangedFrame(lastFingerprintRef.current, frame.fingerprint);
        if (diff.skip) {
          setSkippedFramesCount((c) => c + 1);
          setIdleSkipNote(
            `Screen unchanged (${diff.deltaPercent}% delta) — skipped scan (0 tokens used).`,
          );
          return;
        }
      }

      setMonitorError(null);
      setIdleSkipNote(null);
      setIsAnalyzing(true);
      try {
        const deviceSummaryParts = [
          deviceInfo.online ? 'Online' : 'Offline',
          deviceInfo.networkLabel,
          deviceInfo.batteryLabel,
          `Screen ${deviceInfo.screenLabel}`,
        ].filter(Boolean);

        const res = await fetch('/api/agent/monitor', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: frame.base64,
            mimeType: frame.mimeType,
            goal: goal.trim() || undefined,
            deviceContext: deviceSummaryParts.join(' · '),
            source: frame.source,
            tokenMode,
            previousSummary:
              isAutoTick && activeObservation?.screenSummary
                ? activeObservation.screenSummary.slice(0, 160)
                : undefined,
          }),
        });

        const payload = await readSafeJson<MonitorObservation>(res);
        if (!res.ok) {
          throw new Error(payload.error || `Monitor request failed (${res.status})`);
        }

        if (frame.fingerprint.length > 0) {
          lastFingerprintRef.current = frame.fingerprint;
        }
        setObservations((prev) => [payload, ...prev].slice(0, 20));
        setSelectedObsId(payload.id);
        setSelectedStepNum(payload.computerActions?.[0]?.stepNumber ?? null);
      } catch (err) {
        setMonitorError(err instanceof Error ? err.message : 'Unable to analyze captured frame.');
      } finally {
        setIsAnalyzing(false);
      }
    },
    [
      captureCurrentFrame,
      deviceInfo,
      goal,
      isAnalyzing,
      skipIdleFrames,
      tokenMode,
      activeObservation?.screenSummary,
    ],
  );

  useEffect(() => {
    if (!isSharingScreen || autoIntervalSec === 0) return;
    const id = window.setInterval(() => {
      void analyzeNow(true);
    }, autoIntervalSec * 1000);
    return () => window.clearInterval(id);
  }, [isSharingScreen, autoIntervalSec, analyzeNow]);

  const sessionMonitorTokens = useMemo(
    () => observations.reduce((sum, obs) => sum + (obs.tokenUsage?.totalTokens ?? 0), 0),
    [observations],
  );
  const sessionMonitorCostInr = useMemo(
    () => observations.reduce((sum, obs) => sum + (obs.tokenUsage?.costInr ?? 0), 0),
    [observations],
  );

  const ensureGoogleToken = async (purpose: string): Promise<string | null> => {
    let token = googleAccessToken;
    if (!token) {
      token = await onRequestGoogleSignIn();
      if (!token) {
        setMonitorError(`Sign in with Google to ${purpose}.`);
        return null;
      }
    }
    return token;
  };

  // Prepare confirmation dialog for Google Task
  const handlePrepareAddTask = async (task: MonitorSuggestedTask) => {
    setActionNotice(null);
    setMonitorError(null);
    const token = await ensureGoogleToken('add suggested tasks to Google Tasks');
    if (!token) return;
    try {
      const lists = await fetchTaskLists(token);
      const defaultList = lists[0];
      if (!defaultList) {
        setMonitorError('No Google Task lists were found in your account.');
        return;
      }
      setPendingConfirm({
        kind: 'google_task',
        task,
        listId: defaultList.id,
        listTitle: defaultList.title,
      });
    } catch (err) {
      if (err instanceof GoogleTasksAuthError) {
        onClearGoogleToken();
      }
      setMonitorError(err instanceof Error ? err.message : 'Unable to load Google Task lists.');
    }
  };

  const handlePrepareSendEmail = async (draft: { to: string; subject: string; body: string }) => {
    setActionNotice(null);
    setMonitorError(null);
    const checked = validateEmailComposeInput(draft);
    if (!checked.ok || !checked.data) {
      setMonitorError(checked.error || 'Proposed email is missing recipient, subject, or body.');
      return;
    }
    const token = await ensureGoogleToken('send emails via Gmail');
    if (!token) return;
    setPendingConfirm({
      kind: 'gmail_send',
      to: checked.data.to,
      subject: checked.data.subject,
      body: checked.data.body,
    });
  };

  const handlePrepareCreateEvent = async (evt: {
    summary: string;
    date: string;
    startTime: string;
    endTime: string;
    description?: string;
  }) => {
    setActionNotice(null);
    setMonitorError(null);
    const checked = validateCalendarEventInput(evt);
    if (!checked.ok) {
      setMonitorError(checked.error || 'Proposed Calendar event fields are invalid.');
      return;
    }
    const token = await ensureGoogleToken('schedule Google Calendar events');
    if (!token) return;
    setPendingConfirm({
      kind: 'calendar_create',
      ...evt,
    });
  };

  const handleInspectWebUrl = async (targetUrl: string) => {
    const cleaned = targetUrl.trim();
    if (!cleaned) return;
    setBrowserUrlInput(cleaned);
    setBrowserError(null);
    setBrowserLoading(true);
    try {
      const res = await fetch('/api/web/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: cleaned }),
      });
      const data = await readSafeJson<WebExtractResponse>(res);
      if (!res.ok) {
        throw new Error(data.error || `Web extractor failed (${res.status}).`);
      }
      setBrowserPage(data);
    } catch (err) {
      setBrowserError(err instanceof Error ? err.message : 'Unable to fetch webpage.');
    } finally {
      setBrowserLoading(false);
    }
  };

  const handleProbeBridge = async () => {
    setBridgeProbing(true);
    try {
      const health = await probeLocalBridge(bridgeToken, bridgeUrl);
      setBridgeHealth(health);
    } finally {
      setBridgeProbing(false);
    }
  };

  const dispatchValidatedOpenSkySteps = async (
    rawSteps: OpenSkyDesktopStep[],
    labels: string[],
    bypassReview = false,
  ) => {
    const steps = validateOpenSkySteps(rawSteps);
    if (!bypassReview) {
      const assessment = assessOpenSkyBatchSafety(steps, labels, {
        askBeforeEveryClick,
      });
      if (assessment.requiresApproval) {
        setOpenSkyReview({ steps, labels, assessment });
        setActionNotice(
          `Safety review required (${assessment.highestEffect.toUpperCase()}): approve or say "Allow" / "Cancel".`,
        );
        return;
      }
    }

    // Apply local visual marks (label/box/line) immediately on captured screen frame
    const visualMarks: OpenSkyOverlayMark[] = [];
    for (let i = 0; i < steps.length; i += 1) {
      const s = steps[i];
      if (s.action === 'label' || s.action === 'move' || s.action === 'box' || s.action === 'line') {
        visualMarks.push({
          id: `mark_${Date.now()}_${i}`,
          kind: s.action === 'box' ? 'box' : s.action === 'label' ? 'label' : 'pointer',
          x: s.x ?? 500,
          y: s.y ?? 400,
          w: s.w,
          h: s.h,
          text: s.text || labels[i] || `Step ${i + 1}`,
          stepNumber: i + 1,
        });
      }
    }
    if (visualMarks.length > 0) {
      setOverlayMarks(visualMarks);
    }

    for (const s of steps) {
      localCmdSessionRef.current?.completed(s);
    }

    if (bridgeHealth?.ok) {
      setOpenSkyBusy(true);
      try {
        const execRes = await executeLocalBridgeDesktopSteps(
          bridgeToken,
          steps as unknown as Array<Record<string, unknown>>,
          bridgeUrl,
        );
        if (!execRes.ok) {
          throw new Error(execRes.error || 'OS Bridge stopped executing batch.');
        }
        const summary = execRes.results.map((r) => r.detail).join(' · ');
        setActionNotice(`Desktop action completed on ${bridgeHealth.platform || 'local OS'}: ${summary}`);
      } finally {
        setOpenSkyBusy(false);
      }
    } else {
      const previewSummary = steps.map((s) => `${s.action}${s.text ? ` "${s.text}"` : ''}`).join(' → ');
      const onlyVisual = steps.every((s) => ['label', 'box', 'line', 'wait'].includes(s.action));
      setActionNotice(
        onlyVisual
          ? `Highlighted on frame: ${previewSummary}`
          : `Planned safe batch (${previewSummary}). Connect Kova Local OS Bridge in "Web Agent & OS Bridge" to run live on desktop.`,
      );
    }
  };

  const handleRunOpenSkyCommand = async (rawText: string) => {
    const cmd = rawText.trim();
    if (!cmd) return;
    setMonitorError(null);

    // If an Ask-First review is open, accept spoken/typed "Allow" or "Cancel" immediately
    if (openSkyReview) {
      const spokenDecision = spokenApprovalAnswer(cmd);
      if (spokenDecision === true) {
        const pending = openSkyReview;
        setOpenSkyReview(null);
        await dispatchValidatedOpenSkySteps(pending.steps, pending.labels, true);
        return;
      }
      if (spokenDecision === false) {
        setOpenSkyReview(null);
        setActionNotice('Cancelled pending desktop action.');
        return;
      }
    }

    const localMatch = localCmdSessionRef.current?.match(cmd) ?? null;
    if (localMatch) {
      setLastPrivacyRoute(
        describeDesktopPrivacyRoute({ isLocalCommand: true, bridgeConnected: Boolean(bridgeHealth?.ok) }),
      );
      if (localMatch.kind === 'ui_toggle') {
        if (localMatch.toggle === 'show_numbers') {
          setShowNumberOverlays(true);
          setActionNotice('Numbered control overlays enabled. Say "click 1" or "click 2" anytime.');
        } else if (localMatch.toggle === 'hide_numbers') {
          setShowNumberOverlays(false);
          setActionNotice('Numbered control overlays hidden.');
        } else if (localMatch.toggle === 'stop' || localMatch.toggle === 'cancel') {
          setOpenSkyReview(null);
          setIsAnalyzing(false);
          if (isListeningVoice) {
            speechRecRef.current?.stop?.();
            setIsListeningVoice(false);
          }
          setActionNotice('Stopped automation and cleared pending actions.');
        } else if (localMatch.toggle === 'allow' && openSkyReview) {
          const pending = openSkyReview;
          setOpenSkyReview(null);
          await dispatchValidatedOpenSkySteps(pending.steps, pending.labels, true);
        }
        return;
      }

      if (localMatch.kind === 'click_pin') {
        const pin = targetPins.find((p) => p.stepNumber === localMatch.pinNumber);
        if (!pin) {
          setMonitorError(`Pin #${localMatch.pinNumber} was not found on the active screen targets. Run "Analyze Screen Now" first.`);
          return;
        }
        setSelectedStepNum(pin.stepNumber);
        await dispatchValidatedOpenSkySteps(
          [
            {
              action: localMatch.action,
              x: pin.xPercent ?? 500,
              y: pin.yPercent ?? 500,
              text: pin.targetLabel,
              effect: 'none',
            },
          ],
          [pin.targetLabel],
        );
        return;
      }

      if (localMatch.kind === 'step') {
        let stepToRun = { ...localMatch.step };
        // Enhance "point to <label>" by snapping onto matching screen target pin if present
        if (stepToRun.action === 'label' && stepToRun.text && targetPins.length > 0) {
          const q = stepToRun.text.toLowerCase();
          const hit = targetPins.find((p) => p.targetLabel.toLowerCase().includes(q));
          if (hit) {
            stepToRun = {
              ...stepToRun,
              x: hit.xPercent ?? 500,
              y: hit.yPercent ?? 400,
              text: hit.targetLabel,
            };
          }
        }
        await dispatchValidatedOpenSkySteps([stepToRun], [stepToRun.text || localMatch.label]);
        return;
      }
    }

    // Fall back to full visual Computer-Use planner when a screen frame is loaded
    setLastPrivacyRoute(
      describeDesktopPrivacyRoute({ isLocalCommand: false, bridgeConnected: Boolean(bridgeHealth?.ok) }),
    );
    setGoal(cmd);
    if (!isSharingScreen && !snapshotPayload) {
      setMonitorError(
        `"${cmd}" requires visual screen context. Share a screen or upload a screenshot first, or use instant local commands like "open chrome", "scroll down", "press ctrl+l", or "show numbers".`,
      );
      return;
    }
    await analyzeNow(false);
  };

  const handleToggleVoiceBar = () => {
    setMonitorError(null);
    if (isListeningVoice) {
      speechRecRef.current?.stop?.();
      setIsListeningVoice(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: ((e: { error?: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: ((e: { error?: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };
    const RecCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!RecCtor) {
      setMonitorError('Voice recognition requires Chromium/Edge Web Speech support. Type any command directly in the command bar below.');
      return;
    }
    const rec = new RecCtor();
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      const firstResult = event.results?.[0]?.[0]?.transcript?.trim() || '';
      if (firstResult) {
        setOpenSkyCmdInput(firstResult);
        void handleRunOpenSkyCommand(firstResult);
      }
    };
    rec.onerror = (event) => {
      setIsListeningVoice(false);
      if (event?.error && event.error !== 'no-speech' && event.error !== 'aborted') {
        setMonitorError(`Voice input error: ${event.error}`);
      }
    };
    rec.onend = () => {
      setIsListeningVoice(false);
    };
    speechRecRef.current = rec;
    setIsListeningVoice(true);
    rec.start();
  };

  const handleStopOpenSky = () => {
    speechRecRef.current?.stop?.();
    setIsListeningVoice(false);
    setOpenSkyReview(null);
    setIsAnalyzing(false);
    localCmdSessionRef.current?.reset();
    setActionNotice('Paused & stopped active desktop control.');
  };

  const handleExecuteComputerStep = async (step: ComputerUseAction) => {
    setSelectedStepNum(step.stepNumber);
    if (step.actionType === 'click' || step.actionType === 'type' || step.actionType === 'scroll' || step.actionType === 'hotkey') {
      const mappedAction: OpenSkyDesktopStep =
        step.actionType === 'click'
          ? { action: 'click', x: step.xPercent ?? 500, y: step.yPercent ?? 500, text: step.targetLabel, effect: 'none' }
          : step.actionType === 'type'
            ? { action: 'type', text: step.value || step.targetLabel, effect: 'none' }
            : step.actionType === 'hotkey'
              ? { action: 'press', text: step.value || 'enter', effect: 'none' }
              : { action: 'scroll', dy: 420, effect: 'none' };
      try {
        await dispatchValidatedOpenSkySteps([mappedAction], [step.targetLabel]);
      } catch (err) {
        setMonitorError(err instanceof Error ? err.message : 'Unable to prepare desktop step.');
      }
      return;
    }
    if (step.actionType === 'navigate' && step.value) {
      setActiveTab('browser');
      await handleInspectWebUrl(step.value);
      return;
    }
    if (step.actionType === 'shell' && step.value) {
      if (bridgeHealth?.ok) {
        setPendingConfirm({ kind: 'bridge_exec', command: step.value });
      } else {
        setBridgeCommand(step.value);
        setActiveTab('browser');
        setActionNotice(
          `Prepared command "${step.value}". Start & connect Kova Local OS Bridge below to run it on your machine.`,
        );
      }
      return;
    }
    if (step.actionType === 'workspace_task') {
      await handlePrepareAddTask({
        title: step.targetLabel,
        notes: step.rationale || step.value || '',
      });
      return;
    }
    if (step.actionType === 'workspace_email' && activeObservation?.proposedEmail) {
      await handlePrepareSendEmail(activeObservation.proposedEmail);
      return;
    }
    if (step.actionType === 'workspace_event' && activeObservation?.proposedEvent) {
      await handlePrepareCreateEvent(activeObservation.proposedEvent);
    }
  };

  const handleConfirmPendingAction = async () => {
    if (!pendingConfirm) return;
    setConfirmBusy(true);
    try {
      if (pendingConfirm.kind === 'google_task') {
        if (!googleAccessToken) throw new Error('Google session missing.');
        await createGoogleTask(googleAccessToken, pendingConfirm.listId, {
          title: pendingConfirm.task.title,
          notes: pendingConfirm.task.notes,
        });
        setActionNotice(
          `Added "${pendingConfirm.task.title}" to Google Tasks (${pendingConfirm.listTitle}).`,
        );
      } else if (pendingConfirm.kind === 'gmail_send') {
        if (!googleAccessToken) throw new Error('Google session missing.');
        await sendGmailMessage(googleAccessToken, {
          to: pendingConfirm.to,
          subject: pendingConfirm.subject,
          body: pendingConfirm.body,
        });
        setActionNotice(`Email sent to ${pendingConfirm.to} via Gmail.`);
      } else if (pendingConfirm.kind === 'calendar_create') {
        if (!googleAccessToken) throw new Error('Google session missing.');
        await createCalendarEvent(googleAccessToken, {
          summary: pendingConfirm.summary,
          date: pendingConfirm.date,
          startTime: pendingConfirm.startTime,
          endTime: pendingConfirm.endTime,
          description: pendingConfirm.description,
        });
        setActionNotice(`Scheduled "${pendingConfirm.summary}" on Google Calendar.`);
      } else if (pendingConfirm.kind === 'bridge_exec') {
        const result = await execLocalBridgeCommand(
          bridgeToken,
          pendingConfirm.command,
          bridgeUrl,
        );
        setBridgeResult(result);
        setActionNotice(
          result.ok
            ? `Executed "${pendingConfirm.command}" on local OS bridge (exit 0).`
            : `Command exited with code ${result.exitCode}.`,
        );
      }
      setPendingConfirm(null);
    } catch (err) {
      if (err instanceof GoogleTasksAuthError) {
        onClearGoogleToken();
      }
      setMonitorError(err instanceof Error ? err.message : 'Action failed.');
      setPendingConfirm(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  // Local Folder Access via File System Access API (with webkitdirectory fallback)
  const handlePickLocalFolder = async () => {
    setFolderError(null);
    setPreviewFile(null);

    const winWithPicker = window as Window & {
      showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FsDirectoryHandle>;
    };

    if (typeof winWithPicker.showDirectoryPicker === 'function') {
      try {
        const dirHandle = await winWithPicker.showDirectoryPicker({ mode: 'read' });
        setIsIndexing(true);
        const collected: Array<{
          relativePath: string;
          name: string;
          sizeBytes?: number;
          lastModified?: number;
        }> = [];
        const newFileMap = new Map<string, File>();

        const walk = async (handle: FsDirectoryHandle, prefix: string, depth: number) => {
          if (depth > 8 || collected.length >= MAX_INDEXED_FILES) return;
          for await (const entry of handle.values()) {
            if (collected.length >= MAX_INDEXED_FILES) break;
            if (entry.kind === 'directory') {
              if (SKIP_DIRS.has(entry.name)) continue;
              const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
              await walk(entry, nextPrefix, depth + 1);
            } else {
              const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
              try {
                const file = await entry.getFile();
                newFileMap.set(relPath, file);
                collected.push({
                  relativePath: relPath,
                  name: entry.name,
                  sizeBytes: file.size,
                  lastModified: file.lastModified,
                });
              } catch {
                collected.push({ relativePath: relPath, name: entry.name });
              }
            }
          }
        };

        await walk(dirHandle, dirHandle.name, 0);
        fileMapRef.current = newFileMap;
        setFolderRootName(dirHandle.name);
        setIndexedEntries(buildFolderAndFileIndex(collected));
        setIsIndexing(false);
        return;
      } catch (err) {
        setIsIndexing(false);
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        folderInputRef.current?.click();
        return;
      }
    }

    folderInputRef.current?.click();
  };

  const handleFallbackFolderInput = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setFolderError(null);
    setPreviewFile(null);
    setIsIndexing(true);

    const collected: Array<{
      relativePath: string;
      name: string;
      sizeBytes?: number;
      lastModified?: number;
    }> = [];
    const newFileMap = new Map<string, File>();
    let rootName = 'Selected Folder';

    const maxCount = Math.min(fileList.length, MAX_INDEXED_FILES);
    for (let i = 0; i < maxCount; i++) {
      const file = fileList[i] as File & { webkitRelativePath?: string };
      const rel = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
      if (i === 0 && rel.includes('/')) {
        rootName = rel.split('/')[0] || rootName;
      }
      const segments = rel.split('/');
      if (segments.some((seg) => SKIP_DIRS.has(seg))) continue;
      newFileMap.set(rel, file);
      collected.push({
        relativePath: rel,
        name: file.name,
        sizeBytes: file.size,
        lastModified: file.lastModified,
      });
    }

    fileMapRef.current = newFileMap;
    setFolderRootName(rootName);
    setIndexedEntries(buildFolderAndFileIndex(collected));
    setIsIndexing(false);
  };

  const folderMatches = useMemo(
    () => searchIndexedEntries(indexedEntries, folderSearchQuery, 80),
    [indexedEntries, folderSearchQuery],
  );

  const handleInspectLocalFile = async (entry: IndexedDeviceEntry) => {
    if (entry.kind !== 'file') return;
    const file = fileMapRef.current.get(entry.relativePath);
    if (!file) return;
    if (file.size > 120_000) {
      setPreviewFile({
        path: entry.relativePath,
        content: `File is ${formatBytes(file.size)}. Inline preview supports text files up to 120 KB.`,
        sizeBytes: file.size,
      });
      return;
    }
    try {
      const text = await file.text();
      setPreviewFile({
        path: entry.relativePath,
        content: text.slice(0, 8000),
        sizeBytes: file.size,
      });
    } catch {
      setPreviewFile({
        path: entry.relativePath,
        content: 'Unable to read this file as plain text.',
        sizeBytes: file.size,
      });
    }
  };

  const deviceStatusItems = [
    deviceInfo.online ? 'Online' : 'Offline',
    deviceInfo.networkLabel,
    deviceInfo.batteryLabel,
    deviceInfo.screenLabel,
    deviceInfo.coresLabel,
    bridgeHealth?.ok ? 'OS Bridge Connected' : null,
  ].filter((v): v is string => Boolean(v));

  const targetPins = useMemo(
    () =>
      (activeObservation?.computerActions ?? []).filter(
        (a) => typeof a.xPercent === 'number' && typeof a.yPercent === 'number',
      ),
    [activeObservation?.computerActions],
  );

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 py-5">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Clean Mode Switcher + Device Snapshot */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 border-b border-zinc-200 dark:border-zinc-800 pb-3.5">
          <div
            className="flex flex-wrap items-center gap-1"
            role="tablist"
            aria-label="Device monitor modes"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'screen'}
              onClick={() => setActiveTab('screen')}
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'screen'
                  ? 'bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#3B82F6]/15 dark:text-[#93C5FD] font-semibold'
                  : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              <Monitor className="w-4 h-4 shrink-0" aria-hidden="true" />
              Computer-Use Vision
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'browser'}
              onClick={() => setActiveTab('browser')}
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'browser'
                  ? 'bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#3B82F6]/15 dark:text-[#93C5FD] font-semibold'
                  : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              <Globe className="w-4 h-4 shrink-0" aria-hidden="true" />
              Web Agent &amp; OS Bridge
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'folders'}
              onClick={() => setActiveTab('folders')}
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'folders'
                  ? 'bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#3B82F6]/15 dark:text-[#93C5FD] font-semibold'
                  : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              <FolderSearch className="w-4 h-4 shrink-0" aria-hidden="true" />
              Local Folder Finder
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-mono text-zinc-500 dark:text-zinc-400">
            {deviceStatusItems.map((item, idx) => (
              <span key={idx} className="inline-flex items-center gap-2 whitespace-nowrap">
                {idx > 0 && <span aria-hidden="true">·</span>}
                <span>{item}</span>
              </span>
            ))}
          </div>
        </div>

        {monitorError && (
          <div className="flex items-start gap-2.5 px-4 py-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-xl text-sm text-red-700 dark:text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="flex-1 min-w-0 break-words">{monitorError}</span>
          </div>
        )}

        {actionNotice && (
          <div className="flex items-start gap-2.5 px-4 py-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 rounded-xl text-sm text-emerald-800 dark:text-emerald-300">
            <CheckSquare className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="flex-1 min-w-0 break-words">{actionNotice}</span>
          </div>
        )}

        {/* SCREEN & COMPUTER-USE VISION TAB */}
        {activeTab === 'screen' && (
          <div className="space-y-5">
            {/* OpenSky Voice & Instant Desktop Command Bar */}
            <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
                  <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                    Desktop Voice &amp; Command Bar
                  </span>
                  <span
                    title={lastPrivacyRoute.detail}
                    className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400 whitespace-nowrap shrink-0"
                  >
                    {lastPrivacyRoute.badge}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={askBeforeEveryClick}
                      onChange={(e) => setAskBeforeEveryClick(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#1D4ED8]"
                    />
                    <span>Ask before every click</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowNumberOverlays((v) => !v)}
                    aria-pressed={showNumberOverlays}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg cursor-pointer"
                  >
                    <Hash className="w-3.5 h-3.5" aria-hidden="true" />
                    {showNumberOverlays ? 'Numbers On' : 'Show Numbers'}
                  </button>
                  <button
                    type="button"
                    onClick={handleStopOpenSky}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 hover:bg-red-100 dark:hover:bg-red-950/50 rounded-lg cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                    Stop
                  </button>
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleRunOpenSkyCommand(openSkyCmdInput);
                }}
                className="flex flex-wrap sm:flex-nowrap items-center gap-2"
              >
                <button
                  type="button"
                  onClick={handleToggleVoiceBar}
                  aria-pressed={isListeningVoice}
                  aria-label={isListeningVoice ? 'Stop voice listener' : 'Speak desktop command'}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer shrink-0 ${
                    isListeningVoice
                      ? 'bg-red-600 hover:bg-red-700 text-white'
                      : 'text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                  }`}
                >
                  {isListeningVoice ? (
                    <MicOff className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {isListeningVoice ? 'Listening…' : 'Voice'}
                </button>
                <input
                  type="text"
                  aria-label="Desktop voice or text command"
                  value={openSkyCmdInput}
                  onChange={(e) => setOpenSkyCmdInput(e.target.value)}
                  placeholder='Say or type: "open chrome", "scroll down", "show numbers", "click 2", "point to Save", or any visual goal…'
                  className="flex-1 min-w-[200px] px-3 py-2 text-xs bg-zinc-50 dark:bg-[#111114] border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                />
                <button
                  type="submit"
                  disabled={!openSkyCmdInput.trim() || openSkyBusy || isAnalyzing}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  {openSkyBusy ? 'Executing…' : 'Run Command'}
                </button>
              </form>

              {/* Ask-First Interactive Review Banner */}
              {openSkyReview && (
                <div
                  role="alertdialog"
                  aria-label="Desktop action approval review"
                  className="p-3.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="space-y-1 min-w-0">
                        <div className="text-xs font-semibold text-amber-950 dark:text-amber-200">
                          Review Before Acting · Risk: {openSkyReview.assessment.highestEffect.toUpperCase()}
                        </div>
                        <ul className="list-disc list-inside text-xs text-amber-900 dark:text-amber-300 space-y-0.5">
                          {openSkyReview.assessment.reasons.map((r, idx) => (
                            <li key={idx}>{r}</li>
                          ))}
                        </ul>
                        <p className="text-xs text-amber-800 dark:text-amber-400">
                          Say &ldquo;Allow&rdquo; or &ldquo;Cancel&rdquo;, or confirm below.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setOpenSkyReview(null);
                          setActionNotice('Cancelled pending desktop action.');
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const pending = openSkyReview;
                          setOpenSkyReview(null);
                          void dispatchValidatedOpenSkySteps(pending.steps, pending.labels, true);
                        }}
                        className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
                      >
                        Allow &amp; Run
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                handleImageFileSelect(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                handleImageFileSelect(e.target.files?.[0]);
                e.target.value = '';
              }}
            />

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left Column: Capture Controls, Live Stage & Click Target Overlay */}
              <div className="lg:col-span-7 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-sm font-bold text-zinc-900 dark:text-zinc-100">
                      Opt-In Screen &amp; Computer-Use Capture
                    </h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Share a screen or upload a screenshot to receive interactive UI click targets, OS commands, and Google Workspace actions.
                    </p>
                  </div>
                </div>

                <div className="p-4 space-y-4">
                  {/* Stage + SVG Target Coordinate Overlay */}
                  <div className="relative aspect-video w-full rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden flex items-center justify-center">
                    {isSharingScreen ? (
                      <video
                        ref={videoRef}
                        autoPlay
                        muted
                        playsInline
                        className="w-full h-full object-contain bg-black"
                      />
                    ) : snapshotPreviewUrl ? (
                      <img
                        src={snapshotPreviewUrl}
                        alt="Captured device snapshot"
                        className="w-full h-full object-contain bg-black/5 dark:bg-black/40"
                      />
                    ) : (
                      <div className="text-center px-6 py-8 max-w-sm space-y-2">
                        <Monitor
                          className="w-8 h-8 text-zinc-400 dark:text-zinc-500 mx-auto"
                          aria-hidden="true"
                        />
                        <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                          No screen or snapshot active
                        </p>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                          Nothing is recorded or monitored until you explicitly share a screen or select an image below.
                        </p>
                      </div>
                    )}

                    {/* Interactive Computer-Use & OpenSky Visual Markers */}
                    {((isSharingScreen || snapshotPreviewUrl) && showNumberOverlays && targetPins.length > 0) ||
                    overlayMarks.length > 0 ? (
                      <svg
                        viewBox="0 0 1600 900"
                        preserveAspectRatio="xMidYMid meet"
                        aria-label="Computer-use interactive targets"
                        className="absolute inset-0 w-full h-full pointer-events-none"
                      >
                        {showNumberOverlays &&
                          targetPins.map((pin) => {
                            const cx = Math.min(1560, Math.max(40, (pin.xPercent ?? 500) * 1.6));
                            const cy = Math.min(860, Math.max(40, (pin.yPercent ?? 500) * 0.9));
                            const isSelected = selectedStepNum === pin.stepNumber;
                            return (
                              <g
                                key={pin.stepNumber}
                                onClick={() => setSelectedStepNum(pin.stepNumber)}
                                className="pointer-events-auto cursor-pointer"
                              >
                                <circle
                                  cx={cx}
                                  cy={cy}
                                  r={isSelected ? 24 : 20}
                                  fill={isSelected ? '#1D4ED8' : '#18181B'}
                                  fillOpacity="0.92"
                                  stroke="#FFFFFF"
                                  strokeWidth="3.5"
                                />
                                <text
                                  x={cx}
                                  y={cy + 7}
                                  textAnchor="middle"
                                  fill="#FFFFFF"
                                  fontSize="20"
                                  fontWeight="700"
                                  fontFamily="monospace"
                                >
                                  {pin.stepNumber}
                                </text>
                              </g>
                            );
                          })}
                        {overlayMarks.map((mark) => {
                          const mx = Math.min(1540, Math.max(60, mark.x * 1.6));
                          const my = Math.min(840, Math.max(60, mark.y * 0.9));
                          return (
                            <g key={mark.id}>
                              <circle
                                cx={mx}
                                cy={my}
                                r={34}
                                fill="none"
                                stroke="#3B82F6"
                                strokeWidth="4"
                                strokeDasharray="8 6"
                              />
                              <rect
                                x={Math.max(12, mx - 90)}
                                y={Math.max(12, my - 66)}
                                width={Math.min(260, Math.max(120, mark.text.length * 10 + 28))}
                                height={28}
                                rx={8}
                                fill="#1D4ED8"
                              />
                              <text
                                x={Math.max(12, mx - 90) + 12}
                                y={Math.max(12, my - 66) + 19}
                                fill="#FFFFFF"
                                fontSize="14"
                                fontWeight="600"
                                fontFamily="sans-serif"
                              >
                                {mark.text.slice(0, 24)}
                              </text>
                            </g>
                          );
                        })}
                      </svg>
                    ) : null}
                  </div>

                  {/* Capture Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    {!isSharingScreen ? (
                      <button
                        type="button"
                        onClick={() => void startScreenShare()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
                        Share Screen / Window
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={stopScreenShare}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <MonitorOff className="w-3.5 h-3.5" aria-hidden="true" />
                        Stop Sharing
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      Upload Screenshot
                    </button>

                    <button
                      type="button"
                      onClick={() => cameraInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                      Mobile Camera
                    </button>
                  </div>

                  {/* Goal + High-Res Inspection Controls */}
                  <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 space-y-3">
                    <div>
                      <label
                        htmlFor="monitor-goal-input"
                        className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                      >
                        What task should Kova execute or guide you through?
                      </label>
                      <input
                        id="monitor-goal-input"
                        type="text"
                        value={goal}
                        onChange={(e) => setGoal(e.target.value)}
                        placeholder="e.g. Fix the terminal error, schedule the meeting shown, reply to this email..."
                        className="w-full px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                      />
                    </div>

                    <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200">
                          <Zap className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                          <span>Vision Resolution Mode</span>
                        </div>

                        <div
                          role="group"
                          aria-label="Vision token quality mode"
                          className="inline-flex items-center p-0.5 bg-zinc-200/80 dark:bg-zinc-800 rounded-md"
                        >
                          {(['crisp', 'balanced', 'eco'] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => setTokenMode(mode)}
                              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                                tokenMode === mode
                                  ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-xs'
                                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                              }`}
                            >
                              {VISION_TOKEN_PRESETS[mode].shortLabel}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                        <span>{VISION_TOKEN_PRESETS[tokenMode].summary}</span>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer text-zinc-600 dark:text-zinc-300">
                          <input
                            type="checkbox"
                            checked={skipIdleFrames}
                            onChange={(e) => setSkipIdleFrames(e.target.checked)}
                            className="h-3.5 w-3.5 accent-[#1D4ED8]"
                          />
                          <span>Skip unchanged frames</span>
                        </label>
                      </div>

                      {idleSkipNote && (
                        <div className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
                          {idleSkipNote}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
                        <label htmlFor="auto-check-select" className="whitespace-nowrap">
                          Auto-check:
                        </label>
                        <select
                          id="auto-check-select"
                          disabled={!isSharingScreen}
                          value={autoIntervalSec}
                          onChange={(e) =>
                            setAutoIntervalSec(Number(e.target.value) as 0 | 30 | 60)
                          }
                          className="px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-md text-zinc-800 dark:text-zinc-200 disabled:opacity-50"
                        >
                          <option value={0}>Manual only</option>
                          <option value={30}>Every 30 seconds</option>
                          <option value={60}>Every 60 seconds</option>
                        </select>
                      </div>

                      <button
                        type="button"
                        disabled={isAnalyzing || (!isSharingScreen && !snapshotPayload)}
                        onClick={() => void analyzeNow(false)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {isAnalyzing ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            Analyzing frame…
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5" aria-hidden="true" />
                            Analyze Screen Now
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Column: Structured Computer-Use Findings & Executable Action Queue */}
              <div className="lg:col-span-5 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-bold text-zinc-900 dark:text-zinc-100">
                    Computer-Use Findings
                  </h2>
                  <div className="flex items-center gap-2 text-xs font-mono text-zinc-500 dark:text-zinc-400">
                    {activeObservation && (
                      <span>
                        {formatTime(activeObservation.capturedAt)}
                        {activeObservation.tokenUsage?.totalTokens
                          ? ` · ${activeObservation.tokenUsage.totalTokens.toLocaleString('en-US')} tok (${formatInrAmount(activeObservation.tokenUsage.costInr)})`
                          : ''}
                      </span>
                    )}
                    {(sessionMonitorTokens > 0 || skippedFramesCount > 0) && (
                      <span className="text-zinc-400 dark:text-zinc-500">
                        ({sessionMonitorTokens.toLocaleString('en-US')} tok
                        {skippedFramesCount > 0 ? ` · ${skippedFramesCount} skipped` : ''})
                      </span>
                    )}
                  </div>
                </div>

                <div className="p-4">
                  {!activeObservation ? (
                    <div className="py-10 text-center space-y-2">
                      <Sparkles
                        className="w-6 h-6 text-zinc-400 dark:text-zinc-500 mx-auto"
                        aria-hidden="true"
                      />
                      <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                        Ready for visual inspection
                      </p>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed max-w-xs mx-auto">
                        Share a window or upload a screenshot to inspect UI click targets, runnable OS commands, Gmail replies, Calendar invites, and Google Tasks.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div>
                        <div className="text-xs font-semibold text-[#1D4ED8] dark:text-[#60A5FA]">
                          {activeObservation.detectedActivity}
                        </div>
                        <p className="mt-1 text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed">
                          {activeObservation.screenSummary}
                        </p>
                      </div>

                      {activeObservation.alerts.length > 0 && (
                        <div className="space-y-1.5">
                          <h3 className="text-xs font-semibold text-red-700 dark:text-red-400">
                            Detected Alerts
                          </h3>
                          <ul className="space-y-1 text-xs text-zinc-700 dark:text-zinc-300">
                            {activeObservation.alerts.map((alert, idx) => (
                              <li
                                key={idx}
                                className="px-2.5 py-1.5 bg-red-50 dark:bg-red-950/30 border border-red-200/70 dark:border-red-900/50 rounded-md"
                              >
                                {alert}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {/* Executable Computer-Use Action Queue */}
                      {activeObservation.computerActions &&
                        activeObservation.computerActions.length > 0 && (
                          <div className="space-y-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                            <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                              <MousePointerClick className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                              Interactive Action Queue
                            </h3>
                            <div className="space-y-2">
                              {activeObservation.computerActions.map((step) => {
                                const isSelected = selectedStepNum === step.stepNumber;
                                return (
                                  <div
                                    key={step.stepNumber}
                                    onClick={() => setSelectedStepNum(step.stepNumber)}
                                    className={`p-2.5 rounded-lg border transition-colors cursor-pointer space-y-1.5 ${
                                      isSelected
                                        ? 'border-[#1D4ED8] bg-[#1D4ED8]/5 dark:bg-[#3B82F6]/10'
                                        : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/60'
                                    }`}
                                  >
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-1.5">
                                          <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-zinc-900 dark:bg-[#1D4ED8] text-white font-mono text-xs font-bold shrink-0">
                                            {step.stepNumber}
                                          </span>
                                          <span className="text-xs font-mono font-semibold text-[#1D4ED8] dark:text-[#60A5FA]">
                                            {formatActionTypeLabel(step.actionType)}
                                          </span>
                                          <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                                            {step.targetLabel}
                                          </span>
                                        </div>
                                        <p className="text-xs text-zinc-600 dark:text-zinc-300 mt-1">
                                          {step.rationale}
                                        </p>
                                      </div>

                                      {typeof step.xPercent === 'number' &&
                                        typeof step.yPercent === 'number' && (
                                          <span className="text-xs font-mono text-zinc-400 shrink-0 tabular-nums">
                                            ({Math.round(step.xPercent / 10)}%,{Math.round(step.yPercent / 10)}%)
                                          </span>
                                        )}
                                    </div>

                                    {step.value && (
                                      <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                                        <code className="text-xs font-mono text-zinc-800 dark:text-zinc-200 truncate">
                                          {step.value}
                                        </code>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            void navigator.clipboard.writeText(step.value || '');
                                            setCopiedCommandStep(step.stepNumber);
                                            setTimeout(() => setCopiedCommandStep(null), 1500);
                                          }}
                                          className="text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer shrink-0"
                                        >
                                          {copiedCommandStep === step.stepNumber ? 'Copied' : 'Copy'}
                                        </button>
                                      </div>
                                    )}

                                    {(step.actionType === 'click' ||
                                      step.actionType === 'type' ||
                                      step.actionType === 'scroll' ||
                                      step.actionType === 'hotkey' ||
                                      step.actionType === 'navigate' ||
                                      step.actionType === 'shell' ||
                                      step.actionType === 'workspace_task' ||
                                      step.actionType === 'workspace_email' ||
                                      step.actionType === 'workspace_event') && (
                                      <div className="pt-0.5 flex items-center justify-end">
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            void handleExecuteComputerStep(step);
                                          }}
                                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md cursor-pointer"
                                        >
                                          <Play className="w-3 h-3" aria-hidden="true" />
                                          {step.actionType === 'navigate'
                                            ? 'Open in Web Agent'
                                            : step.actionType === 'shell'
                                              ? bridgeHealth?.ok
                                                ? 'Run on OS Bridge'
                                                : 'Prepare in OS Bridge'
                                              : step.actionType === 'workspace_task'
                                                ? 'Add to Google Tasks'
                                                : step.actionType === 'workspace_email'
                                                  ? 'Send via Gmail'
                                                  : step.actionType === 'workspace_event'
                                                    ? 'Add to Calendar'
                                                    : bridgeHealth?.ok
                                                      ? `Execute ${formatActionTypeLabel(step.actionType)}`
                                                      : `Preview ${formatActionTypeLabel(step.actionType)}`}
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                      {/* Plain Suggested Actions Fallback */}
                      {activeObservation.suggestedActions.length > 0 &&
                        (!activeObservation.computerActions ||
                          activeObservation.computerActions.length === 0) && (
                          <div className="space-y-1.5">
                            <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                              Suggested Next Steps
                            </h3>
                            <ol className="list-decimal list-inside space-y-1 text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                              {activeObservation.suggestedActions.map((step, idx) => (
                                <li key={idx}>{step}</li>
                              ))}
                            </ol>
                          </div>
                        )}

                      {/* Proposed Gmail Draft */}
                      {activeObservation.proposedEmail && (
                        <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                              <Mail className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                              Proposed Gmail Reply
                            </span>
                            <button
                              type="button"
                              onClick={() => void handlePrepareSendEmail(activeObservation.proposedEmail!)}
                              className="px-2.5 py-1 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md cursor-pointer"
                            >
                              Send via Gmail
                            </button>
                          </div>
                          <div className="text-xs text-zinc-600 dark:text-zinc-300 space-y-0.5">
                            <div>
                              <strong>To:</strong> {activeObservation.proposedEmail.to || '(Set recipient)'}
                            </div>
                            <div>
                              <strong>Subject:</strong> {activeObservation.proposedEmail.subject}
                            </div>
                            <p className="pt-1 whitespace-pre-wrap">{activeObservation.proposedEmail.body}</p>
                          </div>
                        </div>
                      )}

                      {/* Proposed Calendar Event */}
                      {activeObservation.proposedEvent && (
                        <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                              <CalendarIcon className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                              Proposed Calendar Event
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                void handlePrepareCreateEvent(activeObservation.proposedEvent!)
                              }
                              className="px-2.5 py-1 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md cursor-pointer"
                            >
                              Schedule Event
                            </button>
                          </div>
                          <div className="text-xs text-zinc-600 dark:text-zinc-300 space-y-0.5">
                            <div className="font-semibold text-zinc-800 dark:text-zinc-200">
                              {activeObservation.proposedEvent.summary}
                            </div>
                            <div className="font-mono">
                              {activeObservation.proposedEvent.date} · {activeObservation.proposedEvent.startTime}–
                              {activeObservation.proposedEvent.endTime}
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Proposed Google Tasks */}
                      {activeObservation.suggestedTasks.length > 0 && (
                        <div className="space-y-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                          <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                            Proposed Google Tasks
                          </h3>
                          <div className="space-y-2">
                            {activeObservation.suggestedTasks.map((task, idx) => (
                              <div
                                key={idx}
                                className="flex items-start justify-between gap-2 p-2.5 bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 rounded-lg"
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                                    {task.title}
                                  </div>
                                  {task.notes && (
                                    <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                                      {task.notes}
                                    </div>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void handlePrepareAddTask(task)}
                                  className="px-2.5 py-1 text-xs font-semibold text-[#1D4ED8] dark:text-[#93C5FD] bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-700 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  Add Task
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            const brief = [
                              `Screen Observation (${activeObservation.detectedActivity}):`,
                              activeObservation.screenSummary,
                              activeObservation.alerts.length > 0
                                ? `Alerts: ${activeObservation.alerts.join('; ')}`
                                : '',
                              activeObservation.suggestedActions.length > 0
                                ? `Steps: ${activeObservation.suggestedActions.join(' | ')}`
                                : '',
                            ]
                              .filter(Boolean)
                              .join('\n');
                            onSendToWorkspace(
                              `Help me act on what Kova just saw on my screen: "${activeObservation.detectedActivity}"`,
                              brief,
                            );
                          }}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4ED8] dark:text-[#60A5FA] hover:underline cursor-pointer"
                        >
                          Continue in Workspace
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {observations.length > 1 && (
                  <div className="px-4 py-3 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/40 space-y-1.5">
                    <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                      Session History ({observations.length})
                    </div>
                    <div className="space-y-1 max-h-32 overflow-y-auto">
                      {observations.map((obs) => (
                        <button
                          key={obs.id}
                          type="button"
                          onClick={() => {
                            setSelectedObsId(obs.id);
                            setSelectedStepNum(obs.computerActions?.[0]?.stepNumber ?? null);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs rounded-md transition-colors cursor-pointer ${
                            obs.id === activeObservation?.id
                              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 font-medium border border-zinc-200 dark:border-zinc-700'
                              : 'text-zinc-600 dark:text-zinc-400 hover:bg-white/60 dark:hover:bg-zinc-800/60'
                          }`}
                        >
                          <span className="truncate">{obs.detectedActivity}</span>
                          <span className="font-mono text-xs text-zinc-400 shrink-0">
                            {formatTime(obs.capturedAt)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* WEB AGENT & LOCAL OS BRIDGE TAB */}
        {activeTab === 'browser' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left: Live Public Webpage Extractor / Clickable Browser */}
            <div className="lg:col-span-7 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3.5 border-b border-zinc-200 dark:border-zinc-800">
                <h2 className="font-display text-sm font-bold text-zinc-900 dark:text-zinc-100">
                  Live Web Browser Agent
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Inspect any public website, follow extracted links step-by-step, or hand the structured page directly to Kova.
                </p>
              </div>

              <div className="p-4 space-y-4">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleInspectWebUrl(browserUrlInput);
                  }}
                  className="flex flex-wrap sm:flex-nowrap gap-2"
                >
                  <input
                    type="url"
                    aria-label="Website URL to inspect"
                    value={browserUrlInput}
                    onChange={(e) => setBrowserUrlInput(e.target.value)}
                    placeholder="https://docs.example.com"
                    className="flex-1 min-w-0 px-3 py-2 text-sm font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                  />
                  <button
                    type="submit"
                    disabled={browserLoading || !browserUrlInput.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    {browserLoading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        Fetching…
                      </>
                    ) : (
                      <>
                        <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                        Inspect Page
                      </>
                    )}
                  </button>
                </form>

                {browserError && (
                  <div className="px-3 py-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                    {browserError}
                  </div>
                )}

                {browserPage ? (
                  <div className="space-y-4">
                    <div className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                          {browserPage.title}
                        </h3>
                        <a
                          href={browserPage.finalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                        >
                          Open Tab
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      </div>
                      <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                        HTTP {browserPage.statusCode} · {browserPage.wordCount.toLocaleString('en-US')} words ·{' '}
                        {browserPage.links.length} links
                      </div>
                      {browserPage.description && (
                        <p className="text-xs text-zinc-600 dark:text-zinc-300">{browserPage.description}</p>
                      )}
                    </div>

                    {browserPage.links.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                          Navigable Links (click to step to next page)
                        </div>
                        <div className="max-h-36 overflow-y-auto border border-zinc-200 dark:border-zinc-800 rounded-lg divide-y divide-zinc-100 dark:divide-zinc-800">
                          {browserPage.links.slice(0, 15).map((link, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => void handleInspectWebUrl(link.href)}
                              className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-xs hover:bg-zinc-50 dark:hover:bg-zinc-800/60 cursor-pointer"
                            >
                              <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">
                                {link.text}
                              </span>
                              <span className="font-mono text-xs text-zinc-400 truncate max-w-[220px]">
                                {link.href}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                          Extracted Content
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onSendToWorkspace(
                              `Analyze "${browserPage.title}" (${browserPage.finalUrl}) and extract action items.`,
                              browserPage.textContent.slice(0, 6000),
                            )
                          }
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] dark:text-[#60A5FA] hover:underline cursor-pointer"
                        >
                          Send Page to Workspace
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                      <pre className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs font-mono text-zinc-700 dark:text-zinc-300 max-h-64 overflow-y-auto whitespace-pre-wrap">
                        {browserPage.textContent || 'No readable text extracted.'}
                      </pre>
                    </div>
                  </div>
                ) : (
                  <div className="py-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
                    Enter any public URL above to inspect its live headings, links, and structured content.
                  </div>
                )}
              </div>
            </div>

            {/* Right: Real Local OS Companion Bridge */}
            <div className="lg:col-span-5 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm font-bold text-zinc-900 dark:text-zinc-100">
                    Local OS Companion Bridge
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Run real shell commands in your local workspace via loopback bridge.
                  </p>
                </div>
                <span
                  className={`px-2 py-0.5 text-xs font-mono rounded ${
                    bridgeHealth?.ok
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                      : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  {bridgeHealth?.ok ? 'Online' : 'Not Connected'}
                </span>
              </div>

              <div className="p-4 space-y-3.5">
                <div className="grid grid-cols-1 gap-2.5">
                  <div>
                    <label
                      htmlFor="bridge-url-input"
                      className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                    >
                      Loopback Endpoint
                    </label>
                    <input
                      id="bridge-url-input"
                      type="text"
                      value={bridgeUrl}
                      onChange={(e) => setBridgeUrl(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="bridge-token-input"
                      className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                    >
                      Session Token (X-Kova-Token)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="bridge-token-input"
                        type="text"
                        value={bridgeToken}
                        onChange={(e) => setBridgeToken(e.target.value)}
                        className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                      />
                      <button
                        type="button"
                        onClick={() => void navigator.clipboard.writeText(bridgeToken)}
                        aria-label="Copy bridge token"
                        className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 border border-zinc-200 dark:border-zinc-700 rounded-lg cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const script = buildLocalBridgeRunnerScript({ token: bridgeToken });
                      triggerDownloadText('kova-local-bridge.mjs', script);
                      setBridgeDownloaded(true);
                      setTimeout(() => setBridgeDownloaded(false), 2400);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
                  >
                    {bridgeDownloaded ? (
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    Download kova-local-bridge.mjs
                  </button>

                  <button
                    type="button"
                    disabled={bridgeProbing}
                    onClick={() => void handleProbeBridge()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <PlugZap className="w-3.5 h-3.5" aria-hidden="true" />
                    {bridgeProbing ? 'Testing…' : 'Test Bridge'}
                  </button>
                </div>

                {bridgeHealth && (
                  <div
                    className={`px-3 py-2 rounded-lg text-xs border ${
                      bridgeHealth.ok
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
                        : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {bridgeHealth.ok
                      ? `Connected to ${bridgeHealth.hostname} (${bridgeHealth.platform}, Node ${bridgeHealth.nodeVersion}) · CWD: ${bridgeHealth.cwd}`
                      : bridgeHealth.error || 'Run "node kova-local-bridge.mjs" in your project folder first.'}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!bridgeCommand.trim()) return;
                    setPendingConfirm({ kind: 'bridge_exec', command: bridgeCommand.trim() });
                  }}
                  className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-2"
                >
                  <label
                    htmlFor="bridge-cmd-input"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    Execute Local OS Command (requires confirmation)
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="bridge-cmd-input"
                      type="text"
                      value={bridgeCommand}
                      onChange={(e) => setBridgeCommand(e.target.value)}
                      placeholder="e.g. git status || npm test"
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                    />
                    <button
                      type="submit"
                      disabled={!bridgeCommand.trim() || !bridgeHealth?.ok}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer"
                    >
                      <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
                      Run
                    </button>
                  </div>
                </form>

                {bridgeResult && (
                  <pre className="p-3 rounded-lg bg-[#111114] text-zinc-100 font-mono text-xs max-h-48 overflow-y-auto whitespace-pre-wrap">
                    {`[exit ${bridgeResult.exitCode}] ${bridgeResult.cwd || ''}\n${bridgeResult.stdout}${bridgeResult.stderr ? `\nSTDERR:\n${bridgeResult.stderr}` : ''}`}
                  </pre>
                )}
              </div>
            </div>
          </div>
        )}

        {/* LOCAL FOLDER & FILE FINDER TAB */}
        {activeTab === 'folders' && (
          <div className="space-y-4">
            <input
              ref={folderInputRef}
              type="file"
              multiple
              {...({ webkitdirectory: '' } as Record<string, string>)}
              className="hidden"
              onChange={(e) => {
                handleFallbackFolderInput(e.target.files);
                e.target.value = '';
              }}
            />

            {folderError && (
              <div className="flex items-start gap-2.5 px-4 py-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-xl text-sm text-red-700 dark:text-red-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{folderError}</span>
              </div>
            )}

            <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-sm font-bold text-zinc-900 dark:text-zinc-100">
                    Local Device Folder Search
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Grant read-only access to a folder on your laptop or phone to locate subfolders and preview files directly in your browser.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={isIndexing}
                  onClick={() => void handlePickLocalFolder()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {isIndexing ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      Indexing folder…
                    </>
                  ) : (
                    <>
                      <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                      {folderRootName ? 'Switch Folder' : 'Grant Folder Access'}
                    </>
                  )}
                </button>
              </div>

              {folderRootName && (
                <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                    <div className="relative flex-1">
                      <Search
                        className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2"
                        aria-hidden="true"
                      />
                      <input
                        type="text"
                        value={folderSearchQuery}
                        onChange={(e) => setFolderSearchQuery(e.target.value)}
                        placeholder="Search folders or files (e.g. package.json)..."
                        className="w-full pl-9 pr-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        const brief = summarizeDeviceMatchesForAgent(
                          folderRootName,
                          folderSearchQuery,
                          folderMatches,
                        );
                        const prompt = folderSearchQuery.trim()
                          ? `Review the search matches for "${folderSearchQuery.trim()}" inside my local folder "${folderRootName}" and help me with the next steps.`
                          : `Review the structure of my local folder "${folderRootName}" and summarize what projects or key files are inside.`;
                        onSendToWorkspace(prompt, brief);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-zinc-800 dark:text-zinc-100 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Ask Kova About Matches
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                    Root: {folderRootName} · {indexedEntries.length.toLocaleString('en-US')} indexed items ·{' '}
                    {folderMatches.length} shown
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    <div className="lg:col-span-7 border border-zinc-200 dark:border-zinc-800 rounded-lg divide-y divide-zinc-100 dark:divide-zinc-800/80 max-h-[380px] overflow-y-auto">
                      {folderMatches.length === 0 ? (
                        <div className="px-4 py-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
                          No folders or files matched &ldquo;{folderSearchQuery}&rdquo; inside {folderRootName}.
                        </div>
                      ) : (
                        folderMatches.map((entry) => (
                          <button
                            key={`${entry.kind}:${entry.relativePath}`}
                            type="button"
                            onClick={() => {
                              if (entry.kind === 'file') {
                                void handleInspectLocalFile(entry);
                              } else {
                                setFolderSearchQuery(entry.name);
                              }
                            }}
                            className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/50 transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {entry.kind === 'folder' ? (
                                <Folder
                                  className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0"
                                  aria-hidden="true"
                                />
                              ) : (
                                <FileText
                                  className="w-4 h-4 text-zinc-400 shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 truncate">
                                  {entry.name}
                                </div>
                                <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400 truncate">
                                  {entry.relativePath}
                                </div>
                              </div>
                            </div>
                            <span className="text-xs font-mono text-zinc-400 whitespace-nowrap shrink-0">
                              {entry.kind === 'folder'
                                ? `${entry.childCount ?? 0} files`
                                : formatBytes(entry.sizeBytes)}
                            </span>
                          </button>
                        ))
                      )}
                    </div>

                    <div className="lg:col-span-5 border border-zinc-200 dark:border-zinc-800 rounded-lg bg-zinc-50 dark:bg-zinc-900/60 p-3.5 max-h-[380px] overflow-y-auto">
                      {previewFile ? (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-2">
                            <span className="text-xs font-mono font-semibold text-zinc-800 dark:text-zinc-200 truncate">
                              {previewFile.path}
                            </span>
                            <span className="text-xs font-mono text-zinc-400 shrink-0">
                              {formatBytes(previewFile.sizeBytes)}
                            </span>
                          </div>
                          <pre className="text-xs font-mono text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap break-words leading-relaxed">
                            {previewFile.content}
                          </pre>
                        </div>
                      ) : (
                        <div className="h-full flex flex-col items-center justify-center text-center py-10 px-4 space-y-1.5">
                          <FileText className="w-5 h-5 text-zinc-400" aria-hidden="true" />
                          <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                            Select any file to preview its contents
                          </p>
                          <p className="text-xs text-zinc-400">
                            Click a folder row to filter down to its files.
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Explicit Confirmation Modal for Tasks, Gmail, Calendar & Local OS Commands */}
      <ConfirmActionModal
        open={Boolean(pendingConfirm)}
        title={
          pendingConfirm?.kind === 'google_task'
            ? 'Add Task to Google Tasks'
            : pendingConfirm?.kind === 'gmail_send'
              ? 'Send Email via Gmail'
              : pendingConfirm?.kind === 'calendar_create'
                ? 'Schedule Google Calendar Event'
                : 'Execute Local OS Command'
        }
        description={
          pendingConfirm?.kind === 'google_task'
            ? `Confirm adding this task to your Google Tasks list "${pendingConfirm.listTitle}"?`
            : pendingConfirm?.kind === 'gmail_send'
              ? 'Confirm sending this email from your Gmail account?'
              : pendingConfirm?.kind === 'calendar_create'
                ? 'Confirm creating this event on your primary Google Calendar?'
                : 'Confirm executing this command on your local OS bridge?'
        }
        details={
          pendingConfirm?.kind === 'google_task'
            ? [
                `Title: ${pendingConfirm.task.title}`,
                ...(pendingConfirm.task.notes ? [`Notes: ${pendingConfirm.task.notes}`] : []),
              ]
            : pendingConfirm?.kind === 'gmail_send'
              ? [
                  `To: ${pendingConfirm.to}`,
                  `Subject: ${pendingConfirm.subject}`,
                  `Body: ${pendingConfirm.body.slice(0, 140)}`,
                ]
              : pendingConfirm?.kind === 'calendar_create'
                ? [
                    `Event: ${pendingConfirm.summary}`,
                    `When: ${pendingConfirm.date} (${pendingConfirm.startTime}–${pendingConfirm.endTime})`,
                  ]
                : pendingConfirm?.kind === 'bridge_exec'
                  ? [`Command: ${pendingConfirm.command}`, `Bridge: ${bridgeUrl}`]
                  : undefined
        }
        confirmLabel={
          pendingConfirm?.kind === 'google_task'
            ? 'Confirm & Add Task'
            : pendingConfirm?.kind === 'gmail_send'
              ? 'Send Email'
              : pendingConfirm?.kind === 'calendar_create'
                ? 'Create Event'
                : 'Run Command'
        }
        variant={pendingConfirm?.kind === 'bridge_exec' ? 'danger' : 'primary'}
        busy={confirmBusy}
        onConfirm={() => void handleConfirmPendingAction()}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  );
}
