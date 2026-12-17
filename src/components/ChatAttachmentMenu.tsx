import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  FileCode2,
  FileText,
  Image as ImageIcon,
  Loader2,
  Plus,
  Upload,
  X,
} from 'lucide-react';
import {
  collectAttachmentsFromFiles,
  dataUrlToImageAttachment,
  formatAttachmentSize,
} from '../lib/chatAttachments';
import type { ChatAttachment, ChatAttachmentRef } from '../lib/types';

interface ChatAttachmentTriggerProps {
  attachmentsCount: number;
  disabled?: boolean;
  compact?: boolean;
  menuPlacement?: 'top' | 'bottom';
  onAddAttachments: (files: FileList | File[]) => Promise<void> | void;
  onCaptureAttachment: (attachment: ChatAttachment) => void;
  onError?: (message: string) => void;
}

export function ChatAttachmentTrigger({
  attachmentsCount,
  disabled = false,
  compact = false,
  menuPlacement = 'top',
  onAddAttachments,
  onCaptureAttachment,
  onError,
}: ChatAttachmentTriggerProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (evt: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(evt.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const handleInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      await onAddAttachments(files);
    }
    e.target.value = '';
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      {/* Keep file inputs mounted permanently so menu close never drops onChange */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        aria-label="Upload files input"
        accept="image/*,application/pdf,.txt,.md,.markdown,.csv,.tsv,.json,.jsonl,.yaml,.yml,.toml,.xml,.svg,.html,.htm,.css,.scss,.js,.jsx,.ts,.tsx,.py,.rb,.go,.rs,.java,.kt,.c,.cpp,.h,.cs,.php,.sh,.ps1,.sql,.log,audio/*"
        onChange={(e) => void handleInputChange(e)}
        className="hidden"
      />
      <input
        ref={imageInputRef}
        type="file"
        multiple
        accept="image/*"
        aria-label="Upload images input"
        onChange={(e) => void handleInputChange(e)}
        className="hidden"
      />

      <button
        type="button"
        disabled={disabled}
        aria-label="Add files or images"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title="Attach files, images, or camera photo"
        onClick={() => setMenuOpen((prev) => !prev)}
        className={`inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer disabled:opacity-50 ${
          compact ? 'w-7 h-7' : 'w-8 h-8'
        } ${
          menuOpen || attachmentsCount > 0
            ? 'bg-zinc-200/80 dark:bg-white/[0.12] text-zinc-950 dark:text-white'
            : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
        }`}
      >
        <Plus className={compact ? 'w-4 h-4' : 'w-4 h-4'} aria-hidden="true" />
      </button>

      {menuOpen && (
        <div
          role="menu"
          aria-label="Add attachments"
          className={`absolute left-0 z-40 w-[308px] max-w-[calc(100vw-2rem)] rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#1E1E24] shadow-xl p-3.5 ${
            menuPlacement === 'bottom' ? 'top-full mt-2' : 'bottom-full mb-2'
          }`}
        >
          <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2.5 px-0.5">
            Add
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                fileInputRef.current?.click();
              }}
              className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/8 dark:hover:bg-white/14 text-left text-xs font-medium text-slate-900 dark:text-slate-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" aria-hidden="true" />
              <span>Upload files</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                imageInputRef.current?.click();
              }}
              className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/8 dark:hover:bg-white/14 text-left text-xs font-medium text-slate-900 dark:text-slate-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              <ImageIcon className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" aria-hidden="true" />
              <span>Upload image</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setCameraOpen(true);
              }}
              className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/8 dark:hover:bg-white/14 text-left text-xs font-medium text-slate-900 dark:text-slate-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Camera className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" aria-hidden="true" />
              <span>Camera</span>
            </button>
          </div>
          <p className="mt-2.5 px-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Images, PDFs, code, CSV/JSON &amp; audio · Paste or drag &amp; drop anytime
          </p>
        </div>
      )}

      {cameraOpen && (
        <CameraCaptureModal
          onClose={() => setCameraOpen(false)}
          onCapture={(att) => {
            onCaptureAttachment(att);
            setCameraOpen(false);
          }}
          onFallbackUpload={(files) => {
            setCameraOpen(false);
            void onAddAttachments(files);
          }}
          onError={(msg) => onError?.(msg)}
        />
      )}
    </div>
  );
}

interface CameraCaptureModalProps {
  onClose: () => void;
  onCapture: (attachment: ChatAttachment) => void;
  onFallbackUpload: (files: FileList) => void;
  onError?: (message: string) => void;
}

function CameraCaptureModal({
  onClose,
  onCapture,
  onFallbackUpload,
}: CameraCaptureModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement>(null);
  const [cameraState, setCameraState] = useState<'starting' | 'ready' | 'unavailable'>('starting');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);

  useEffect(() => {
    let active = true;

    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (active) {
          setCameraState('unavailable');
          setCameraError('Camera capture is unavailable in this browser context. Choose an image file instead.');
        }
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setCameraState('ready');
      } catch (err) {
        if (active) {
          setCameraState('unavailable');
          setCameraError(
            err instanceof Error && err.message
              ? `Could not access camera: ${err.message}`
              : 'Camera permission was denied or no webcam was detected.',
          );
        }
      }
    };

    void startCamera();
    return () => {
      active = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  useEffect(() => {
    const handleEsc = (evt: KeyboardEvent) => {
      if (evt.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [onClose]);

  const handleSnap = async () => {
    const video = videoRef.current;
    if (!video || capturing) return;
    setCapturing(true);
    try {
      const width = video.videoWidth || 1280;
      const height = video.videoHeight || 720;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable.');
      ctx.drawImage(video, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/png');
      const att = await dataUrlToImageAttachment(dataUrl);
      onCapture(att);
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Failed to capture photo.');
    } finally {
      setCapturing(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-modal-title"
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <h3
            id="camera-modal-title"
            className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2"
          >
            <Camera className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
            Capture Photo
          </h3>
          <button
            type="button"
            aria-label="Close camera modal"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <input
            ref={fallbackInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            aria-label="Choose photo from device"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onFallbackUpload(e.target.files);
              }
            }}
            className="hidden"
          />

          <div className="aspect-video w-full rounded-xl bg-slate-950 border border-slate-800 overflow-hidden flex items-center justify-center relative">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-cover ${cameraState === 'ready' ? 'block' : 'hidden'}`}
            />
            {cameraState === 'starting' && (
              <div className="flex flex-col items-center gap-2 text-xs text-slate-300">
                <Loader2 className="w-5 h-5 animate-spin text-[#60A5FA]" aria-hidden="true" />
                <span>Starting camera…</span>
              </div>
            )}
            {cameraState === 'unavailable' && (
              <div className="px-6 text-center space-y-2">
                <p className="text-xs text-slate-300 leading-relaxed">
                  {cameraError || 'Camera is not available on this device.'}
                </p>
                <button
                  type="button"
                  onClick={() => fallbackInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  Choose Image File Instead
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            {cameraState === 'ready' && (
              <button
                type="button"
                disabled={capturing}
                onClick={() => void handleSnap()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white disabled:opacity-50 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                {capturing ? 'Capturing…' : 'Take Photo'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ComposerAttachmentList({
  attachments,
  onRemove,
  compact = false,
}: {
  attachments: ChatAttachment[];
  onRemove: (id: string) => void;
  compact?: boolean;
}) {
  if (attachments.length === 0) return null;

  return (
    <div
      aria-label="Pending attachments"
      className={`flex flex-wrap items-center gap-2 ${compact ? 'px-3 pt-2.5' : 'px-4 pt-3'}`}
    >
      {attachments.map((att) => (
        <div
          key={att.id}
          className="group relative inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pr-7 pl-1.5 py-1.5 max-w-[220px]"
        >
          {att.kind === 'image' && (att.previewDataUrl || att.base64Data) ? (
            <img
              src={att.previewDataUrl || `data:${att.mimeType};base64,${att.base64Data}`}
              alt={att.name}
              className="w-8 h-8 rounded object-cover border border-slate-200 dark:border-slate-700 shrink-0"
            />
          ) : (
            <div className="w-8 h-8 rounded bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0">
              {att.kind === 'text' ? (
                <FileCode2 className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
              ) : (
                <FileText className="w-4 h-4" aria-hidden="true" />
              )}
            </div>
          )}

          <div className="min-w-0">
            <div className="text-[11px] font-medium text-slate-800 dark:text-slate-100 truncate">
              {att.name}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {formatAttachmentSize(att.sizeBytes)}
            </div>
          </div>

          <button
            type="button"
            aria-label={`Remove ${att.name}`}
            onClick={() => onRemove(att.id)}
            className="absolute top-1 right-1 p-0.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-3 h-3" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function MessageAttachmentChips({
  attachments,
}: {
  attachments?: ChatAttachmentRef[];
}) {
  if (!attachments || attachments.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {attachments.map((att) => (
        <div
          key={att.id}
          className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/10 px-2 py-1.5 max-w-[240px]"
        >
          {att.kind === 'image' && att.previewDataUrl ? (
            <img
              src={att.previewDataUrl}
              alt={att.name}
              className="w-9 h-9 rounded object-cover border border-white/20 shrink-0"
            />
          ) : (
            <div className="w-7 h-7 rounded bg-white/15 flex items-center justify-center shrink-0">
              {att.kind === 'image' ? (
                <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
              ) : att.kind === 'text' ? (
                <FileCode2 className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <FileText className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </div>
          )}
          <div className="min-w-0">
            <div className="text-xs font-medium truncate">{att.name}</div>
            <div className="text-[10px] text-slate-300 font-mono tabular-nums">
              {formatAttachmentSize(att.sizeBytes)}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export async function processDroppedOrPastedFiles(
  files: FileList | File[],
  existing: ChatAttachment[],
): Promise<{ next: ChatAttachment[]; errorMessage: string | null }> {
  const { accepted, errors } = await collectAttachmentsFromFiles(files, existing.length);
  return {
    next: [...existing, ...accepted],
    errorMessage: errors.length > 0 ? errors[0] : null,
  };
}
