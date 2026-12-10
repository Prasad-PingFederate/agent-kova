import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Camera,
  CheckSquare,
  FileText,
  Folder,
  FolderOpen,
  FolderSearch,
  Loader2,
  Monitor,
  MonitorOff,
  Play,
  Search,
  Sparkles,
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
import { formatInrAmount } from '../lib/budgetMath';
import type { MonitorObservation, MonitorSuggestedTask, VisionTokenMode } from '../lib/types';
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

interface PendingTaskConfirm {
  task: MonitorSuggestedTask;
  listId: string;
  listTitle: string;
}

type MonitorTab = 'screen' | 'folders';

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

    // Optional Battery Status API (supported in Chromium browsers)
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
          // Battery API unavailable or blocked by browser privacy policy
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

  // Screen & Snapshot Vision Monitor State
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
  const [tokenMode, setTokenMode] = useState<VisionTokenMode>('eco');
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

  // Google Task confirmation from Monitor suggestions
  const [pendingTaskConfirm, setPendingTaskConfirm] = useState<PendingTaskConfirm | null>(null);
  const [taskActionBusy, setTaskActionBusy] = useState(false);
  const [taskNotice, setTaskNotice] = useState<string | null>(null);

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

      // Attach stream once video element mounts/updates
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

  // Re-encode uploaded snapshot when user switches token preset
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

  const extractFingerprint = useCallback(
    (source: CanvasImageSource): number[] => {
      const fpCanvas = document.createElement('canvas');
      fpCanvas.width = FINGERPRINT_WIDTH;
      fpCanvas.height = FINGERPRINT_HEIGHT;
      const fpCtx = fpCanvas.getContext('2d');
      if (!fpCtx) return [];
      fpCtx.drawImage(source, 0, 0, FINGERPRINT_WIDTH, FINGERPRINT_HEIGHT);
      const imageData = fpCtx.getImageData(0, 0, FINGERPRINT_WIDTH, FINGERPRINT_HEIGHT);
      return computeFingerprintFromRgba(imageData.data);
    },
    [],
  );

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

        const payload = (await res.json()) as MonitorObservation & { error?: string };
        if (!res.ok) {
          throw new Error(payload.error || `Monitor request failed (${res.status})`);
        }

        if (frame.fingerprint.length > 0) {
          lastFingerprintRef.current = frame.fingerprint;
        }
        setObservations((prev) => [payload, ...prev].slice(0, 20));
        setSelectedObsId(payload.id);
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

  // Auto-monitor interval while live screen sharing is active
  useEffect(() => {
    if (!isSharingScreen || autoIntervalSec === 0) return;
    const id = window.setInterval(() => {
      void analyzeNow(true);
    }, autoIntervalSec * 1000);
    return () => window.clearInterval(id);
  }, [isSharingScreen, autoIntervalSec, analyzeNow]);

  const sessionMonitorTokens = useMemo(
    () =>
      observations.reduce((sum, obs) => sum + (obs.tokenUsage?.totalTokens ?? 0), 0),
    [observations],
  );
  const sessionMonitorCostInr = useMemo(
    () =>
      observations.reduce((sum, obs) => sum + (obs.tokenUsage?.costInr ?? 0), 0),
    [observations],
  );

  // Prepare confirmation dialog before adding a suggested task to Google Tasks
  const handlePrepareAddTask = async (task: MonitorSuggestedTask) => {
    setTaskNotice(null);
    setMonitorError(null);
    let token = googleAccessToken;
    if (!token) {
      token = await onRequestGoogleSignIn();
      if (!token) {
        setMonitorError('Sign in with Google to add suggested tasks to Google Tasks.');
        return;
      }
    }
    try {
      const lists = await fetchTaskLists(token);
      const defaultList = lists[0];
      if (!defaultList) {
        setMonitorError('No Google Task lists were found in your account.');
        return;
      }
      setPendingTaskConfirm({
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

  const handleConfirmAddTask = async () => {
    if (!pendingTaskConfirm || !googleAccessToken) return;
    setTaskActionBusy(true);
    try {
      await createGoogleTask(googleAccessToken, pendingTaskConfirm.listId, {
        title: pendingTaskConfirm.task.title,
        notes: pendingTaskConfirm.task.notes,
      });
      setTaskNotice(
        `Added "${pendingTaskConfirm.task.title}" to Google Tasks (${pendingTaskConfirm.listTitle}).`,
      );
      setPendingTaskConfirm(null);
    } catch (err) {
      if (err instanceof GoogleTasksAuthError) {
        onClearGoogleToken();
      }
      setMonitorError(err instanceof Error ? err.message : 'Failed to create Google Task.');
      setPendingTaskConfirm(null);
    } finally {
      setTaskActionBusy(false);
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
        // In cross-origin iframes showDirectoryPicker may throw SecurityError; fall back seamlessly to webkitdirectory input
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
  ].filter((v): v is string => Boolean(v));

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 py-5">
      <div className="max-w-5xl mx-auto space-y-5">
        {/* Clean Mode Switcher + Device Snapshot */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 border-b border-slate-200 dark:border-slate-800 pb-3.5">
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
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Monitor className="w-4 h-4 shrink-0" aria-hidden="true" />
              Screen Vision
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'folders'}
              onClick={() => setActiveTab('folders')}
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'folders'
                  ? 'bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#3B82F6]/15 dark:text-[#93C5FD] font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <FolderSearch className="w-4 h-4 shrink-0" aria-hidden="true" />
              Local Folder Finder
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-mono text-slate-500 dark:text-slate-400">
            {deviceStatusItems.map((item, idx) => (
              <span key={idx} className="inline-flex items-center gap-2 whitespace-nowrap">
                {idx > 0 && <span aria-hidden="true">·</span>}
                <span>{item}</span>
              </span>
            ))}
          </div>
        </div>

        {/* SCREEN & CAMERA VISION TAB */}
        {activeTab === 'screen' && (
          <div className="space-y-5">
            {/* Hidden file inputs for universal screenshot upload & mobile camera capture */}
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

            {monitorError && (
              <div className="flex items-start gap-2.5 px-4 py-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-xl text-sm text-red-700 dark:text-red-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span className="flex-1 min-w-0 break-words">{monitorError}</span>
              </div>
            )}

            {taskNotice && (
              <div className="flex items-start gap-2.5 px-4 py-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 rounded-xl text-sm text-emerald-800 dark:text-emerald-300">
                <CheckSquare className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span className="flex-1 min-w-0 break-words">{taskNotice}</span>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left Column: Capture Controls & Live Preview */}
              <div className="lg:col-span-7 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                      Opt-In Screen & Device Capture
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Share a window on desktop or capture a photo/screenshot on mobile for visual step-by-step guidance.
                    </p>
                  </div>
                </div>

                {/* Capture Stage */}
                <div className="p-4 space-y-4">
                  <div className="relative aspect-video w-full rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden flex items-center justify-center">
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
                          className="w-8 h-8 text-slate-400 dark:text-slate-500 mx-auto"
                          aria-hidden="true"
                        />
                        <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                          No screen or snapshot active
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                          Nothing is recorded or monitored until you explicitly share a screen or select an image below.
                        </p>
                      </div>
                    )}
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
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      Upload Screenshot
                    </button>

                    <button
                      type="button"
                      onClick={() => cameraInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                      Mobile Camera
                    </button>
                  </div>

                  {/* Focus Goal + Analyze Controls */}
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <div>
                      <label
                        htmlFor="monitor-goal-input"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        What should Kova watch for or help you do?
                      </label>
                      <input
                        id="monitor-goal-input"
                        type="text"
                        value={goal}
                        onChange={(e) => setGoal(e.target.value)}
                        placeholder="e.g. Spot terminal errors, summarize open emails, or guide next click steps..."
                        className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                      />
                    </div>

                    {/* Token-Saver Quality Mode & Smart Idle Skip */}
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200">
                          <Zap className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                          <span>Vision Token Mode</span>
                        </div>

                        <div
                          role="group"
                          aria-label="Vision token quality mode"
                          className="inline-flex items-center p-0.5 bg-slate-200/80 dark:bg-slate-800 rounded-md"
                        >
                          {(['eco', 'balanced', 'crisp'] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => setTokenMode(mode)}
                              className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                                tokenMode === mode
                                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                              }`}
                            >
                              {VISION_TOKEN_PRESETS[mode].shortLabel}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>{VISION_TOKEN_PRESETS[tokenMode].summary}</span>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-600 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={skipIdleFrames}
                            onChange={(e) => setSkipIdleFrames(e.target.checked)}
                            className="h-3.5 w-3.5 accent-[#1D4ED8]"
                          />
                          <span>Skip unchanged frames (0 tok)</span>
                        </label>
                      </div>

                      {idleSkipNote && (
                        <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                          {idleSkipNote}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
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
                          className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200 disabled:opacity-50"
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
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-[#1D4ED8] dark:hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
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

              {/* Right Column: Structured Computer-Use Findings */}
              <div className="lg:col-span-5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                    Computer-Use Findings
                  </h2>
                  <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {activeObservation && (
                      <span>
                        {formatTime(activeObservation.capturedAt)}
                        {activeObservation.tokenUsage?.totalTokens
                          ? ` · ${activeObservation.tokenUsage.totalTokens.toLocaleString('en-US')} tok (${formatInrAmount(activeObservation.tokenUsage.costInr)})`
                          : ''}
                      </span>
                    )}
                    {(sessionMonitorTokens > 0 || skippedFramesCount > 0) && (
                      <span className="text-slate-400 dark:text-slate-500">
                        ({sessionMonitorTokens.toLocaleString('en-US')} session tok ·{' '}
                        {formatInrAmount(sessionMonitorCostInr)}
                        {skippedFramesCount > 0 ? ` · ${skippedFramesCount} skipped` : ''})
                      </span>
                    )}
                  </div>
                </div>

                <div className="p-4">
                  {!activeObservation ? (
                    <div className="py-10 text-center space-y-2">
                      <Sparkles
                        className="w-6 h-6 text-slate-400 dark:text-slate-500 mx-auto"
                        aria-hidden="true"
                      />
                      <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                        Ready for visual inspection
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-xs mx-auto">
                        Capture your screen or upload a screenshot to receive detected blockers, step-by-step next actions, and one-click Google Tasks suggestions.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div>
                        <div className="text-xs font-semibold text-[#1D4ED8] dark:text-[#60A5FA]">
                          {activeObservation.detectedActivity}
                        </div>
                        <p className="mt-1 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                          {activeObservation.screenSummary}
                        </p>
                      </div>

                      {activeObservation.alerts.length > 0 && (
                        <div className="space-y-1.5">
                          <h3 className="text-xs font-semibold text-red-700 dark:text-red-400">
                            Detected Alerts
                          </h3>
                          <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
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

                      {activeObservation.suggestedActions.length > 0 && (
                        <div className="space-y-1.5">
                          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            Suggested Next Steps
                          </h3>
                          <ol className="list-decimal list-inside space-y-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                            {activeObservation.suggestedActions.map((step, idx) => (
                              <li key={idx}>{step}</li>
                            ))}
                          </ol>
                        </div>
                      )}

                      {activeObservation.suggestedTasks.length > 0 && (
                        <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            Proposed Google Tasks
                          </h3>
                          <div className="space-y-2">
                            {activeObservation.suggestedTasks.map((task, idx) => (
                              <div
                                key={idx}
                                className="flex items-start justify-between gap-2 p-2.5 bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-lg"
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                    {task.title}
                                  </div>
                                  {task.notes && (
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                      {task.notes}
                                    </div>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void handlePrepareAddTask(task)}
                                  className="px-2.5 py-1 text-[11px] font-semibold text-[#1D4ED8] dark:text-[#93C5FD] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  Add Task
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end">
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

                {/* Recent Observations Switcher */}
                {observations.length > 1 && (
                  <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 space-y-1.5">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Session History ({observations.length})
                    </div>
                    <div className="space-y-1 max-h-32 overflow-y-auto">
                      {observations.map((obs) => (
                        <button
                          key={obs.id}
                          type="button"
                          onClick={() => setSelectedObsId(obs.id)}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs rounded-md transition-colors cursor-pointer ${
                            obs.id === activeObservation?.id
                              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium border border-slate-200 dark:border-slate-700'
                              : 'text-slate-600 dark:text-slate-400 hover:bg-white/60 dark:hover:bg-slate-800/60'
                          }`}
                        >
                          <span className="truncate">{obs.detectedActivity}</span>
                          <span className="font-mono text-[11px] text-slate-400 shrink-0">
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

        {/* LOCAL FOLDER & FILE FINDER TAB */}
        {activeTab === 'folders' && (
          <div className="space-y-4">
            <input
              ref={folderInputRef}
              type="file"
              multiple
              webkitdirectory=""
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

            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                    Local Device Folder Search
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Grant read-only access to a folder on your laptop or phone to locate subfolders like{' '}
                    <span className="font-mono text-slate-700 dark:text-slate-300">B4igo_Anti</span>{' '}
                    directly in your browser. Files stay on your device.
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
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                    <div className="relative flex-1">
                      <Search
                        className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                        aria-hidden="true"
                      />
                      <input
                        type="text"
                        value={folderSearchQuery}
                        onChange={(e) => setFolderSearchQuery(e.target.value)}
                        placeholder="Search folders or files (e.g. B4igo_Anti, package.json)..."
                        className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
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
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Ask Kova About Matches
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    Root: {folderRootName} · {indexedEntries.length.toLocaleString('en-US')} indexed items ·{' '}
                    {folderMatches.length} shown
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    <div className="lg:col-span-7 border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800/80 max-h-[380px] overflow-y-auto">
                      {folderMatches.length === 0 ? (
                        <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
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
                            className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {entry.kind === 'folder' ? (
                                <Folder
                                  className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0"
                                  aria-hidden="true"
                                />
                              ) : (
                                <FileText
                                  className="w-4 h-4 text-slate-400 shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                                  {entry.name}
                                </div>
                                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                  {entry.relativePath}
                                </div>
                              </div>
                            </div>
                            <span className="text-[11px] font-mono text-slate-400 whitespace-nowrap shrink-0">
                              {entry.kind === 'folder'
                                ? `${entry.childCount ?? 0} files`
                                : formatBytes(entry.sizeBytes)}
                            </span>
                          </button>
                        ))
                      )}
                    </div>

                    <div className="lg:col-span-5 border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-50 dark:bg-slate-900/60 p-3.5 max-h-[380px] overflow-y-auto">
                      {previewFile ? (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
                            <span className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-200 truncate">
                              {previewFile.path}
                            </span>
                            <span className="text-[11px] font-mono text-slate-400 shrink-0">
                              {formatBytes(previewFile.sizeBytes)}
                            </span>
                          </div>
                          <pre className="text-[11px] font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words leading-relaxed">
                            {previewFile.content}
                          </pre>
                        </div>
                      ) : (
                        <div className="h-full flex flex-col items-center justify-center text-center py-10 px-4 space-y-1.5">
                          <FileText className="w-5 h-5 text-slate-400" aria-hidden="true" />
                          <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                            Select any file to preview its contents
                          </p>
                          <p className="text-[11px] text-slate-400">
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

      {/* Explicit Confirmation Modal for Creating a Google Task from Screen Monitor */}
      <ConfirmActionModal
        open={Boolean(pendingTaskConfirm)}
        title="Add Task to Google Tasks"
        description={
          pendingTaskConfirm
            ? `Confirm adding this task to your Google Tasks list "${pendingTaskConfirm.listTitle}"?`
            : ''
        }
        details={
          pendingTaskConfirm
            ? [
                `Title: ${pendingTaskConfirm.task.title}`,
                ...(pendingTaskConfirm.task.notes
                  ? [`Notes: ${pendingTaskConfirm.task.notes}`]
                  : []),
              ]
            : undefined
        }
        confirmLabel="Confirm & Add Task"
        busy={taskActionBusy}
        onConfirm={() => void handleConfirmAddTask()}
        onCancel={() => setPendingTaskConfirm(null)}
      />
    </div>
  );
}
