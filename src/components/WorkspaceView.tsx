import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Cpu,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Layers,
  Link2,
  Loader2,
  Minimize2,
  PanelRightOpen,
  RefreshCw,
  Scale,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import type { NeedsYouApprovalItem } from '../lib/approvalPolicyStore';
import type {
  AgentArtifact,
  AgentMessage,
  AgentSession,
  AgentSkill,
  ApprovalGrantScope,
  ApprovalResolutionStatus,
  ChatAttachment,
  ExecutionMode,
  HarnessEvolutionProposal,
  LlmRuntimeConfig,
  MemoryItem,
  PendingApprovalAction,
  ThinkingDepth,
  WebSearchMode,
} from '../lib/types';
import { MAX_CHAT_ATTACHMENTS } from '../lib/chatAttachments';
import { getLocalAuthToken, saveLlmRuntimeConfig } from '../lib/llmConfigStore';
import { pullOllamaModel, type OllamaPullProgress } from '../lib/localLlmClient';
import { createInitialLiveActivity, type LiveActivityState } from '../lib/liveActivity';
import { buildWindowsFixOllamaCorsCmd } from '../lib/windowsDesktopKit';
import { STARTER_MISSIONS } from '../lib/seedData';
import { sanitizeExternalUrl } from '../lib/agentEngine';
import { estimateInrCost, formatInrAmount } from '../lib/budgetMath';
import {
  formatCompactModelChip,
  formatMissionControlsLabel,
  formatModelAttributionLabel,
} from '../lib/workspaceControls';
import { MessageApprovalCardList, NeedsYouBanner } from './ApprovalCards';
import { ArtifactStudio } from './ArtifactStudio';
import {
  ChatAttachmentTrigger,
  ComposerAttachmentList,
  MessageAttachmentChips,
  processDroppedOrPastedFiles,
} from './ChatAttachmentMenu';
import { LiveThinkingCard } from './LiveThinkingCard';
import { MarkdownContent } from './MarkdownContent';

const DEPTH_OPTIONS: Array<{ value: ThinkingDepth; label: string }> = [
  { value: 'LOW', label: 'Fast' },
  { value: 'MEDIUM', label: 'Balanced' },
  { value: 'HIGH', label: 'Deep' },
  { value: 'XHIGH', label: 'Max' },
];

const EXECUTION_MODE_OPTIONS: Array<{
  value: ExecutionMode;
  label: string;
  hint: string;
}> = [
  { value: 'standard', label: 'Standard', hint: 'Tools + adaptive skills' },
  { value: 'auto_decision', label: 'Auto Router', hint: 'Automatic complexity routing' },
  { value: 'harness', label: 'Deep Verify', hint: 'Propose, probe & compose' },
];

const WEB_SEARCH_OPTIONS: Array<{
  value: WebSearchMode;
  label: string;
  hint: string;
}> = [
  { value: 'off', label: 'Off', hint: 'No web search' },
  { value: 'live', label: 'Live', hint: 'Google Search + URLs' },
  { value: 'deep', label: 'Deep', hint: 'Multi-query citations' },
];

interface WorkspaceViewProps {
  session: AgentSession;
  messages: AgentMessage[];
  artifacts: AgentArtifact[];
  activeArtifactId: string | null;
  onSelectArtifact: (id: string | null) => void;
  onOpenArtifactInCodeStudio?: (artifact: AgentArtifact) => void;
  skills: AgentSkill[];
  memories: MemoryItem[];
  defaultThinkingLevel: ThinkingDepth;
  defaultWebSearch: boolean;
  isRunning: boolean;
  streamingReply?: {
    sessionId: string;
    text: string;
    thinkingTrace?: string;
    model: string;
    tokensPerSec?: number;
    outputTokens: number;
    startedAt: number;
  } | null;
  liveActivity?: LiveActivityState | null;
  onStopMission?: () => void;
  error: string | null;
  onClearError: () => void;
  onApplyHarnessEvolution: (proposal: HarnessEvolutionProposal) => unknown;
  llmConfig: LlmRuntimeConfig;
  localLlmStatus?: 'idle' | 'checking' | 'connected' | 'no_models' | 'offline';
  onOpenModelHub: () => void;
  onSwitchToCloud?: () => void;
  onCompactSession: (focus?: string) => Promise<{ ok: boolean; savedTokens: number }>;
  needsYouItems?: NeedsYouApprovalItem[];
  resolvedApprovals?: Record<string, ApprovalResolutionStatus>;
  onSelectSession?: (sessionId: string) => void;
  onResolveApproval?: (params: {
    pending: PendingApprovalAction;
    sessionId: string;
    scope: ApprovalGrantScope | 'reject';
    resumePrompt?: string;
  }) => Promise<unknown> | void;
  onSendPrompt: (params: {
    prompt: string;
    thinkingLevel: ThinkingDepth;
    enableWebSearch: boolean;
    webSearchMode: WebSearchMode;
    referenceUrls?: string[];
    attachments?: ChatAttachment[];
    executionMode: ExecutionMode;
    approvedActionIds?: string[];
  }) => Promise<unknown>;
}

export function WorkspaceView({
  session,
  messages,
  artifacts,
  activeArtifactId,
  onSelectArtifact,
  onOpenArtifactInCodeStudio,
  skills,
  memories,
  defaultThinkingLevel,
  defaultWebSearch,
  isRunning,
  streamingReply = null,
  liveActivity = null,
  onStopMission,
  error,
  onClearError,
  onApplyHarnessEvolution,
  llmConfig,
  localLlmStatus = 'idle',
  onOpenModelHub,
  onSwitchToCloud,
  onCompactSession,
  needsYouItems = [],
  resolvedApprovals: externalResolvedApprovals,
  onSelectSession,
  onResolveApproval,
  onSendPrompt,
}: WorkspaceViewProps) {
  const [prompt, setPrompt] = useState('');
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingDepth>(defaultThinkingLevel);
  const [webSearchMode, setWebSearchMode] = useState<WebSearchMode>(
    defaultWebSearch ? 'live' : 'off',
  );
  const [controlsOpen, setControlsOpen] = useState(false);
  const [showUrlBar, setShowUrlBar] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [referenceUrls, setReferenceUrls] = useState<string[]>([]);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [isComposerDragOver, setIsComposerDragOver] = useState(false);
  const [executionMode, setExecutionMode] = useState<ExecutionMode>('standard');
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [expandedThoughts, setExpandedThoughts] = useState<Record<string, boolean>>({});
  const [expandedHarness, setExpandedHarness] = useState<Record<string, boolean>>({});
  const [appliedProposals, setAppliedProposals] = useState<Record<string, boolean>>({});
  const [resolvedApprovals, setResolvedApprovals] = useState<
    Record<string, ApprovalResolutionStatus>
  >({});
  const effectiveResolvedApprovals = externalResolvedApprovals ?? resolvedApprovals;
  const [studioWide, setStudioWide] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [inlinePulling, setInlinePulling] = useState(false);
  const [inlinePullProgress, setInlinePullProgress] = useState<OllamaPullProgress | null>(null);
  const [inlinePullError, setInlinePullError] = useState<string | null>(null);
  const threadEndRef = useRef<HTMLDivElement>(null);
  const controlsMenuRef = useRef<HTMLDivElement>(null);
  const prevMessageCountRef = useRef<number>(messages.length);
  const prevSessionIdRef = useRef<string>(session.id);

  useEffect(() => {
    setThinkingLevel(defaultThinkingLevel);
  }, [defaultThinkingLevel]);

  useEffect(() => {
    setWebSearchMode(defaultWebSearch ? 'live' : 'off');
  }, [defaultWebSearch]);

  useEffect(() => {
    if (!controlsOpen) return;
    const onPointerDown = (evt: MouseEvent) => {
      if (controlsMenuRef.current && !controlsMenuRef.current.contains(evt.target as Node)) {
        setControlsOpen(false);
      }
    };
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === 'Escape') setControlsOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [controlsOpen]);

  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!isRunning) {
      setElapsedSec(0);
      return;
    }
    const started = streamingReply?.startedAt ?? Date.now();
    setElapsedSec(Math.max(0, Math.floor((Date.now() - started) / 1000)));
    const timer = window.setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - started) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRunning, streamingReply?.startedAt]);

  useEffect(() => {
    if (prevSessionIdRef.current !== session.id) {
      prevSessionIdRef.current = session.id;
      prevMessageCountRef.current = messages.length;
      return;
    }
    const isActivelyStreaming =
      isRunning ||
      Boolean(streamingReply?.text) ||
      Boolean(liveActivity?.thinkingText) ||
      Boolean(liveActivity?.streamedText) ||
      (liveActivity?.steps.length ?? 0) > 0 ||
      (liveActivity?.touchedFiles.length ?? 0) > 0;

    if (messages.length > prevMessageCountRef.current || isActivelyStreaming || error) {
      threadEndRef.current?.scrollIntoView({
        behavior: isActivelyStreaming ? 'auto' : 'smooth',
        block: 'end',
      });
    }
    prevMessageCountRef.current = messages.length;
  }, [
    messages.length,
    isRunning,
    streamingReply?.text,
    liveActivity?.phase,
    liveActivity?.thinkingText,
    liveActivity?.streamedText,
    liveActivity?.steps.length,
    liveActivity?.touchedFiles.length,
    error,
    session.id,
  ]);

  const enabledSkillsCount = skills.filter((s) => s.enabled).length;
  const sessionArtifacts = artifacts.filter(
    (a) => a.sessionId === session.id || a.id === activeArtifactId,
  );
  const showStudio = Boolean(activeArtifactId && artifacts.some((a) => a.id === activeArtifactId));
  const controlsSummary = formatMissionControlsLabel({
    executionMode,
    thinkingLevel,
    webSearchMode,
  });
  const modelChip = formatCompactModelChip(llmConfig, localLlmStatus);
  const isEmptySession = messages.length === 0 && !isRunning && !error;

  const toggleTrace = (messageId: string) => {
    setExpandedTraces((prev) => ({ ...prev, [messageId]: !prev[messageId] }));
  };

  const toggleHarness = (messageId: string) => {
    setExpandedHarness((prev) => ({ ...prev, [messageId]: !prev[messageId] }));
  };

  const handleAddReferenceUrl = () => {
    const safe = sanitizeExternalUrl(urlInput);
    if (!safe) {
      setUrlError('Enter a valid https:// or http:// URL.');
      return;
    }
    if (referenceUrls.includes(safe)) {
      setUrlError('This URL is already attached.');
      return;
    }
    if (referenceUrls.length >= 5) {
      setUrlError('You can attach up to 5 reference URLs per mission.');
      return;
    }
    setReferenceUrls((prev) => [...prev, safe]);
    setUrlInput('');
    setUrlError(null);
    if (webSearchMode === 'off') {
      setWebSearchMode('live');
    }
  };

  const handleAddFiles = async (files: FileList | File[]) => {
    const { next, errorMessage } = await processDroppedOrPastedFiles(files, attachments);
    setAttachments(next);
    if (errorMessage) {
      setValidationError(errorMessage);
    } else if (validationError) {
      setValidationError(null);
    }
  };

  const handleCaptureAttachment = (att: ChatAttachment) => {
    setAttachments((prev) => {
      if (prev.length >= MAX_CHAT_ATTACHMENTS) {
        setValidationError(`Maximum ${MAX_CHAT_ATTACHMENTS} files can be attached per message.`);
        return prev;
      }
      setValidationError(null);
      return [...prev, att];
    });
  };

  const handleComposerPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files: File[] = [];
    for (const item of Array.from(e.clipboardData?.items ?? [])) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      void handleAddFiles(files);
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = prompt.trim();
    if (!cleaned && attachments.length === 0) {
      setValidationError('Enter a mission or attach a file/image for Kova to execute.');
      return;
    }
    if (isRunning) return;
    setValidationError(null);
    setControlsOpen(false);
    setPrompt('');

    if (cleaned.toLowerCase() === '/compact' || cleaned.toLowerCase().startsWith('/compact ')) {
      const focus = cleaned.slice('/compact'.length).trim() || undefined;
      await onCompactSession(focus);
      return;
    }
    if (cleaned.toLowerCase() === '/model') {
      onOpenModelHub();
      return;
    }

    const attached = referenceUrls.length > 0 ? [...referenceUrls] : undefined;
    const pendingFiles = attachments.length > 0 ? [...attachments] : undefined;
    setAttachments([]);
    await onSendPrompt({
      prompt: cleaned,
      thinkingLevel,
      enableWebSearch: webSearchMode !== 'off' || Boolean(attached),
      webSearchMode,
      referenceUrls: attached,
      attachments: pendingFiles,
      executionMode,
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const composerBox = (centeredHero: boolean) => (
    <form
      onSubmit={handleSubmit}
      className={centeredHero ? 'w-full max-w-2xl mx-auto' : 'max-w-3xl mx-auto'}
    >
      {validationError && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400 mb-2">
          {validationError}
        </p>
      )}

      {showUrlBar && (
        <div className="mb-2.5 p-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#18181C] space-y-2">
          <div className="flex items-center gap-2">
            <input
              type="url"
              aria-label="Attach reference URL for URL Context"
              value={urlInput}
              onChange={(e) => {
                setUrlInput(e.target.value);
                if (urlError) setUrlError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddReferenceUrl();
                }
              }}
              placeholder="Paste https:// URL for Kova to read directly…"
              className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#111114] text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-500"
            />
            <button
              type="button"
              onClick={handleAddReferenceUrl}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer whitespace-nowrap"
            >
              Attach
            </button>
          </div>
          {urlError && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {urlError}
            </p>
          )}
          {referenceUrls.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {referenceUrls.map((u) => (
                <span
                  key={u}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-mono rounded-md bg-white dark:bg-[#111114] border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 max-w-full"
                >
                  <span className="truncate max-w-[260px]">{u}</span>
                  <button
                    type="button"
                    aria-label={`Remove reference URL ${u}`}
                    onClick={() => setReferenceUrls((prev) => prev.filter((item) => item !== u))}
                    className="text-zinc-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes('Files')) {
            e.preventDefault();
            setIsComposerDragOver(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setIsComposerDragOver(false);
          }
        }}
        onDrop={(e) => {
          const files = e.dataTransfer?.files;
          setIsComposerDragOver(false);
          if (files && files.length > 0) {
            e.preventDefault();
            void handleAddFiles(files);
          }
        }}
        className={`rounded-2xl border transition-colors ${
          isComposerDragOver
            ? 'border-[#1D4ED8] bg-[#1D4ED8]/5 dark:bg-[#1D4ED8]/10'
            : 'border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#1B1B20] shadow-xs focus-within:border-zinc-400 dark:focus-within:border-zinc-600'
        }`}
      >
        <ComposerAttachmentList
          attachments={attachments}
          onRemove={(id) => setAttachments((prev) => prev.filter((item) => item.id !== id))}
        />
        <textarea
          aria-label="Mission prompt"
          value={prompt}
          onChange={(e) => {
            setPrompt(e.target.value);
            if (validationError) setValidationError(null);
          }}
          onPaste={handleComposerPaste}
          onKeyDown={handleKeyDown}
          rows={centeredHero ? 3 : 2}
          placeholder="What do you want Kova to build or solve today?"
          className="w-full bg-transparent px-4 pt-3.5 pb-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 resize-none focus:outline-none"
        />

        {/* Quiet Single-Row Composer Bar */}
        <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-1">
          <div className="flex items-center gap-1 min-w-0">
            <ChatAttachmentTrigger
              compact
              menuPlacement={centeredHero ? 'bottom' : 'top'}
              attachmentsCount={attachments.length}
              disabled={isRunning}
              onAddAttachments={handleAddFiles}
              onCaptureAttachment={handleCaptureAttachment}
              onError={(msg) => setValidationError(msg)}
            />

            <button
              type="button"
              aria-expanded={showUrlBar}
              aria-label="Attach reference URLs"
              title="Attach reference URLs for live reading"
              onClick={() => setShowUrlBar((v) => !v)}
              className={`inline-flex items-center gap-1 h-7 px-2 text-xs rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showUrlBar || referenceUrls.length > 0
                  ? 'bg-zinc-200/80 dark:bg-white/[0.1] text-zinc-900 dark:text-white font-medium'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
              {referenceUrls.length > 0 && (
                <span className="font-mono text-xs">{referenceUrls.length}</span>
              )}
            </button>

            {messages.length >= 2 && (
              <button
                type="button"
                disabled={isRunning}
                onClick={() => void onCompactSession()}
                title="Compress older messages into a working memory checkpoint (/compact)"
                className="inline-flex items-center gap-1 h-7 px-2 text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/[0.06] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Compact</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Compact Mode + Depth + Web Popover (AI Studio style) */}
            <div ref={controlsMenuRef} className="relative">
              <button
                type="button"
                aria-expanded={controlsOpen}
                aria-haspopup="dialog"
                aria-label="Mission mode, reasoning depth, and web grounding"
                onClick={() => setControlsOpen((o) => !o)}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-white/[0.06] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <SlidersHorizontal className="w-3 h-3 opacity-75" aria-hidden="true" />
                <span>{controlsSummary}</span>
                <ChevronDown className="w-3 h-3 opacity-70" aria-hidden="true" />
              </button>

              {controlsOpen && (
                <div
                  role="dialog"
                  aria-label="Execution settings"
                  className={`absolute right-0 z-40 w-[300px] max-w-[calc(100vw-2rem)] rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#1E1E24] shadow-xl p-3.5 space-y-3.5 ${
                    centeredHero ? 'top-full mt-2' : 'bottom-full mb-2'
                  }`}
                >
                  <div>
                    <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1.5">
                      Execution Mode
                    </div>
                    <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-zinc-100 dark:bg-white/[0.06]">
                      {EXECUTION_MODE_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          title={opt.hint}
                          onClick={() => setExecutionMode(opt.value)}
                          className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                            executionMode === opt.value
                              ? 'bg-white dark:bg-[#2A2A32] text-zinc-950 dark:text-white shadow-xs'
                              : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1.5">
                      Reasoning Depth
                    </div>
                    <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-zinc-100 dark:bg-white/[0.06]">
                      {DEPTH_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setThinkingLevel(opt.value)}
                          className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                            thinkingLevel === opt.value
                              ? 'bg-white dark:bg-[#2A2A32] text-zinc-950 dark:text-white shadow-xs'
                              : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1.5">
                      <span className="inline-flex items-center gap-1">
                        <Globe className="w-3 h-3" aria-hidden="true" />
                        Web Search
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-zinc-100 dark:bg-white/[0.06]">
                      {WEB_SEARCH_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          title={opt.hint}
                          onClick={() => setWebSearchMode(opt.value)}
                          className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                            webSearchMode === opt.value
                              ? 'bg-white dark:bg-[#2A2A32] text-zinc-950 dark:text-white shadow-xs'
                              : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                    <span className="tabular-nums">
                      {enabledSkillsCount} skills · {memories.length} memories
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setControlsOpen(false);
                        onOpenModelHub();
                      }}
                      className="text-zinc-700 dark:text-zinc-200 hover:underline font-medium cursor-pointer"
                    >
                      Switch Model
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Quiet Model Engine Trigger */}
            <button
              type="button"
              onClick={onOpenModelHub}
              title="Switch between Gemini Cloud and Local LLMs"
              className={`hidden sm:inline-flex items-center gap-1.5 h-7 px-2.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                modelChip.tone === 'warn'
                  ? 'text-amber-700 dark:text-amber-300 bg-amber-500/10 hover:bg-amber-500/15'
                  : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
              }`}
            >
              <Cpu className="w-3 h-3 opacity-75 shrink-0" aria-hidden="true" />
              <span className="max-w-[130px] truncate">{modelChip.label}</span>
            </button>

            {/* Circular Send / Stop Button */}
            {isRunning && onStopMission ? (
              <button
                type="button"
                onClick={onStopMission}
                aria-label="Stop mission"
                title={elapsedSec > 0 ? `Stop (${elapsedSec}s)` : 'Stop'}
                className="inline-flex items-center justify-center w-8 h-8 rounded-full text-white bg-red-600 hover:bg-red-700 transition-colors shrink-0 cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={isRunning}
                aria-label="Run mission"
                title="Run mission (Enter)"
                className="inline-flex items-center justify-center w-8 h-8 rounded-full text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-40 transition-colors shrink-0 cursor-pointer"
              >
                {isRunning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <ArrowUp className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </form>
  );

  return (
    <div className="flex h-full min-h-0">
      {/* Main Agent Thread & Composer */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Minimal Context Strip (shown only during active conversation) */}
        {messages.length > 0 && (
          <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-2.5 min-h-[44px]">
            <h1 className="text-xs font-medium text-zinc-500 dark:text-zinc-400 truncate">
              {session.title}
            </h1>

            {!showStudio && artifacts.length > 0 && (
              <button
                type="button"
                onClick={() => onSelectArtifact(sessionArtifacts[0]?.id ?? artifacts[0].id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#1B1B20] border border-zinc-200 dark:border-zinc-800 rounded-lg hover:bg-zinc-50 dark:hover:bg-[#232329] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <PanelRightOpen className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Artifacts ({artifacts.length})</span>
              </button>
            )}
          </div>
        )}

        {/* Scrollable Canvas */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6">
          {isEmptySession ? (
            <div className="min-h-full flex flex-col items-center justify-center py-10">
              <div className="w-full max-w-2xl mx-auto space-y-6">
                {needsYouItems.length > 0 && (
                  <NeedsYouBanner
                    items={needsYouItems}
                    activeSessionId={session.id}
                    busy={isRunning}
                    onSelectSession={(sid) => onSelectSession?.(sid)}
                    onResolve={(item, scope) => {
                      if (onResolveApproval) {
                        void onResolveApproval({
                          pending: item.pending,
                          sessionId: item.sessionId,
                          scope,
                          resumePrompt: item.promptToResume,
                        });
                      }
                    }}
                  />
                )}
                {/* Quiet Model Indicator Badge */}
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={onOpenModelHub}
                    title={`Configure Cloud or Local LLM engine (${
                      llmConfig.engine === 'cloud_open'
                        ? llmConfig.cloudModel || llmConfig.openrouterModel || llmConfig.cloudProvider
                        : llmConfig.engine === 'local_llm'
                          ? llmConfig.model
                          : 'Gemini 4 Cloud'
                    })`}
                    className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-medium bg-zinc-200/70 dark:bg-white/[0.06] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-white/[0.1] transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                    <span>{modelChip.label}</span>
                    {modelChip.tone === 'warn' && (
                      <span className="text-xs text-amber-600 dark:text-amber-400">· Setup</span>
                    )}
                  </button>
                </div>

                {/* Subtle Nano Banana Architectural Accent */}
                <div className="pointer-events-none select-none flex justify-center mb-1">
                  <img
                    src="/src/assets/images/kova_workspace_accent_1797648791052.jpg"
                    alt=""
                    aria-hidden="true"
                    className="w-full max-w-[460px] h-28 sm:h-36 object-cover rounded-2xl opacity-75 dark:opacity-15 dark:invert dark:hue-rotate-180 mix-blend-multiply dark:mix-blend-screen [mask-image:radial-gradient(ellipse_at_center,black_45%,transparent_100%)]"
                  />
                </div>

                {/* Calm Centered Hero Heading */}
                <h1 className="text-center font-display text-2xl sm:text-4xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                  Build and automate with Kova
                </h1>

                {/* Unified Centered Composer */}
                {composerBox(true)}

                {/* Concise Quick-Start Prompt Chips */}
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {STARTER_MISSIONS.map((mission) => (
                    <button
                      key={mission.label}
                      type="button"
                      onClick={() => {
                        setPrompt(mission.prompt);
                        setValidationError(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-white dark:bg-[#1B1B20] border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-zinc-400 dark:hover:border-zinc-600 hover:text-zinc-950 dark:hover:text-white transition-colors cursor-pointer"
                    >
                      <span>{mission.label}</span>
                    </button>
                  ))}
                </div>

                {/* Subtle Recent Artifacts Row (if any exist) */}
                {artifacts.length > 0 && (
                  <div className="pt-4">
                    <div className="text-xs font-medium text-zinc-400 dark:text-zinc-500 mb-2.5 text-center">
                      Recent artifacts
                    </div>
                    <div className="flex flex-wrap items-stretch justify-center gap-2.5">
                      {artifacts.slice(0, 2).map((art) => (
                        <button
                          key={art.id}
                          type="button"
                          onClick={() => onSelectArtifact(art.id)}
                          className={`flex items-center gap-2.5 p-3 rounded-xl bg-white dark:bg-[#18181C] border border-zinc-200/80 dark:border-zinc-800/80 hover:border-zinc-400 dark:hover:border-zinc-600 text-left transition-colors cursor-pointer ${
                            artifacts.length === 1 ? 'w-full max-w-md' : 'w-full sm:w-[calc(50%-0.375rem)]'
                          }`}
                        >
                          <FileText className="w-4 h-4 text-zinc-400 shrink-0" aria-hidden="true" />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                              {art.title}
                            </div>
                            <div className="text-xs text-zinc-500 dark:text-zinc-400 capitalize">
                              {art.kind}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto py-4 space-y-6">
              {needsYouItems.length > 0 && (
                <NeedsYouBanner
                  items={needsYouItems}
                  activeSessionId={session.id}
                  busy={isRunning}
                  onSelectSession={(sid) => onSelectSession?.(sid)}
                  onResolve={(item, scope) => {
                    if (onResolveApproval) {
                      void onResolveApproval({
                        pending: item.pending,
                        sessionId: item.sessionId,
                        scope,
                        resumePrompt: item.promptToResume,
                      });
                    }
                  }}
                />
              )}
              {messages.map((msg) => {
                const isUser = msg.role === 'user';
                const linkedArtifact = msg.artifactId
                  ? artifacts.find((a) => a.id === msg.artifactId)
                  : null;
                const tracesOpen = Boolean(expandedTraces[msg.id]);
                const harnessOpen = Boolean(expandedHarness[msg.id]);
                const proposalApplied = Boolean(appliedProposals[msg.id]);
                const replyCostInr =
                  msg.tokenUsage && msg.tokenUsage.totalTokens > 0
                    ? msg.tokenUsage.costInr ??
                      estimateInrCost({
                        model: msg.modelUsed || 'gemini-4-hydrogen',
                        promptTokens: msg.tokenUsage.promptTokens,
                        outputTokens: msg.tokenUsage.outputTokens,
                        thoughtTokens: msg.tokenUsage.thoughtTokens,
                      })
                    : 0;

                return (
                  <article
                    key={msg.id}
                    className={
                      isUser
                        ? 'ml-auto max-w-2xl bg-zinc-900 dark:bg-[#232329] text-white rounded-2xl px-4 py-3'
                        : 'space-y-3'
                    }
                  >
                    {isUser ? (
                      <div className="space-y-2">
                        <MessageAttachmentChips attachments={msg.attachments} />
                        {msg.content.trim() && (
                          <p className="text-[15px] leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {/* Quiet Assistant Header */}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-display font-semibold text-zinc-900 dark:text-zinc-100">
                              Kova
                            </span>
                            {msg.modelUsed && (
                              <span
                                className="text-zinc-500 dark:text-zinc-400"
                                title={msg.modelUsed}
                              >
                                · {formatModelAttributionLabel(msg.modelUsed)}
                              </span>
                            )}
                            {msg.executionMode && msg.executionMode !== 'standard' && (
                              <span className="font-medium text-[#1D4ED8] dark:text-[#60A5FA]">
                                · {msg.executionMode === 'harness' ? 'Harness²' : 'Auto Router'}
                              </span>
                            )}
                            {msg.durationMs ? (
                              <span
                                className="font-mono tabular-nums"
                                title={
                                  msg.tokenUsage && msg.tokenUsage.totalTokens > 0
                                    ? `${msg.tokenUsage.totalTokens.toLocaleString('en-US')} tokens · Est. ${formatInrAmount(replyCostInr)}`
                                    : undefined
                                }
                              >
                                · {(msg.durationMs / 1000).toFixed(1)}s
                              </span>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-3">
                            {msg.harnessReport && (
                              <button
                                type="button"
                                aria-expanded={harnessOpen}
                                onClick={() => toggleHarness(msg.id)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors cursor-pointer"
                              >
                                <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                                <span className="tabular-nums">
                                  {msg.harnessReport.candidates.length} probes
                                </span>
                                {harnessOpen ? (
                                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                                )}
                              </button>
                            )}

                            {msg.thinkingTrace && (
                              <button
                                type="button"
                                aria-expanded={Boolean(expandedThoughts[msg.id])}
                                onClick={() =>
                                  setExpandedThoughts((prev) => ({
                                    ...prev,
                                    [msg.id]: !prev[msg.id],
                                  }))
                                }
                                className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors cursor-pointer"
                              >
                                <Brain className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Thoughts</span>
                                {expandedThoughts[msg.id] ? (
                                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                                )}
                              </button>
                            )}

                            {msg.toolTraces && msg.toolTraces.length > 0 && (
                              <button
                                type="button"
                                aria-expanded={tracesOpen}
                                onClick={() => toggleTrace(msg.id)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors cursor-pointer"
                              >
                                <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
                                <span className="tabular-nums">
                                  {msg.toolTraces.length}{' '}
                                  {msg.toolTraces.length === 1 ? 'step' : 'steps'}
                                </span>
                                {tracesOpen ? (
                                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                                )}
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Collapsible Thought Process */}
                        {expandedThoughts[msg.id] && msg.thinkingTrace && (
                          <div className="rounded-xl bg-zinc-100/80 dark:bg-[#18181C] border border-zinc-200 dark:border-zinc-800 px-3.5 py-2.5">
                            <div className="pl-3 border-l-2 border-zinc-400/50 dark:border-zinc-600 text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed whitespace-pre-wrap max-h-60 overflow-y-auto">
                              {msg.thinkingTrace}
                            </div>
                          </div>
                        )}

                        {/* Decision Model Router Summary (only when auto_decision routed) */}
                        {msg.decisionRouting && msg.executionMode === 'auto_decision' && (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 rounded-lg bg-zinc-100/80 dark:bg-[#18181C] text-xs text-zinc-500 dark:text-zinc-400">
                            <Scale className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" aria-hidden="true" />
                            <span className="font-mono">
                              Auto routed · {msg.decisionRouting.complexityTier} · web {msg.decisionRouting.needsWebSearch ? 'on' : 'off'}
                            </span>
                          </div>
                        )}

                        {/* Harness² Expandable Probe Scorecard */}
                        {harnessOpen && msg.harnessReport && (
                          <div className="rounded-xl bg-zinc-100/80 dark:bg-[#18181C] border border-zinc-200 dark:border-zinc-800 p-3.5 space-y-2.5 text-xs">
                            <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                              Harness² Candidate Probes
                            </div>
                            <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                              {msg.harnessReport.candidates.map((cand) => {
                                const isWinner = cand.id === msg.harnessReport?.winningCandidateId;
                                return (
                                  <div key={cand.id} className="py-2 first:pt-0 last:pb-0 space-y-1">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="font-medium text-zinc-900 dark:text-zinc-100">
                                        {cand.angle}
                                        {isWinner && (
                                          <span className="ml-2 font-mono text-xs text-emerald-700 dark:text-emerald-400">
                                            [Top]
                                          </span>
                                        )}
                                      </span>
                                      <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                                        score {cand.compositeScore.toFixed(2)}
                                      </span>
                                    </div>
                                    <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed">
                                      {cand.summary}
                                    </p>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Expandable Execution Trace */}
                        {tracesOpen && msg.toolTraces && msg.toolTraces.length > 0 && (
                          <div className="rounded-xl bg-zinc-100/80 dark:bg-[#18181C] border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-200 dark:divide-zinc-800">
                            {msg.toolTraces.map((step) => (
                              <div key={step.id} className="px-3.5 py-2.5 text-xs">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono font-medium text-zinc-900 dark:text-zinc-100">
                                    {step.toolName}
                                  </span>
                                  <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                                    {step.status === 'error' ? 'Error' : 'Done'} · {step.durationMs}ms
                                  </span>
                                </div>
                                <p className="text-zinc-700 dark:text-zinc-300 mt-0.5">{step.label}</p>
                                {step.inputSummary && (
                                  <p className="font-mono text-xs text-zinc-500 dark:text-zinc-400 mt-1 truncate">
                                    {step.inputSummary}
                                  </p>
                                )}
                                {step.outputSummary && (
                                  <p className="font-mono text-xs text-zinc-600 dark:text-zinc-300 mt-0.5">
                                    {step.outputSummary}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Message Body */}
                        <MarkdownContent content={msg.content} />

                        {/* Harness² Evolution Lesson Proposal */}
                        {msg.harnessReport?.evolutionProposal && (
                          <div className="p-3.5 rounded-xl bg-[#1D4ED8]/5 dark:bg-[#3B82F6]/10 border border-[#1D4ED8]/20 dark:border-[#3B82F6]/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="min-w-0 space-y-0.5 text-xs">
                              <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                                Verification Lesson ({msg.harnessReport.evolutionProposal.target}):{' '}
                                {msg.harnessReport.evolutionProposal.title}
                              </div>
                              <p className="text-zinc-600 dark:text-zinc-300 leading-relaxed">
                                {msg.harnessReport.evolutionProposal.rationale}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={proposalApplied}
                              onClick={() => {
                                if (msg.harnessReport?.evolutionProposal) {
                                  onApplyHarnessEvolution(msg.harnessReport.evolutionProposal);
                                  setAppliedProposals((prev) => ({ ...prev, [msg.id]: true }));
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-70 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white"
                            >
                              {proposalApplied ? (
                                <>
                                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                  Saved
                                </>
                              ) : (
                                `Apply to ${msg.harnessReport.evolutionProposal.target}`
                              )}
                            </button>
                          </div>
                        )}

                        {/* Policy-Driven Action Approval Cards */}
                        {msg.pendingApprovals && msg.pendingApprovals.length > 0 && (
                          <MessageApprovalCardList
                            sessionId={session.id}
                            pendingApprovals={msg.pendingApprovals}
                            resolvedApprovals={effectiveResolvedApprovals}
                            busy={isRunning}
                            onResolve={(pending, scope) => {
                              const prevUserMsg = [...messages]
                                .reverse()
                                .find((m) => m.role === 'user');
                              if (onResolveApproval) {
                                void onResolveApproval({
                                  pending,
                                  sessionId: session.id,
                                  scope,
                                  resumePrompt: prevUserMsg?.content,
                                });
                                return;
                              }
                              const status: ApprovalResolutionStatus =
                                scope === 'once'
                                  ? 'allowed_once'
                                  : scope === 'conversation'
                                    ? 'allowed_conversation'
                                    : scope === 'always'
                                      ? 'allowed_always'
                                      : 'rejected';
                              setResolvedApprovals((prev) => ({
                                ...prev,
                                [`${session.id}::${pending.id}`]: status,
                                [pending.id]: status,
                              }));
                              if (scope !== 'reject' && prevUserMsg) {
                                void onSendPrompt({
                                  prompt: prevUserMsg.content,
                                  thinkingLevel,
                                  enableWebSearch: webSearchMode !== 'off',
                                  webSearchMode,
                                  executionMode,
                                  approvedActionIds: [pending.id, pending.toolName],
                                });
                              }
                            }}
                          />
                        )}

                        {/* Linked Artifact Action */}
                        {linkedArtifact && (
                          <div className="pt-1">
                            <button
                              type="button"
                              onClick={() => onSelectArtifact(linkedArtifact.id)}
                              className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-white dark:bg-[#18181C] border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600 text-left transition-colors cursor-pointer"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <FileText
                                  className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0"
                                  aria-hidden="true"
                                />
                                <div className="min-w-0">
                                  <div className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                                    {linkedArtifact.title}
                                  </div>
                                  <div className="text-xs text-zinc-500 dark:text-zinc-400 capitalize">
                                    {linkedArtifact.kind} artifact · View in Studio
                                  </div>
                                </div>
                              </div>
                              <ChevronRight
                                className="w-4 h-4 text-zinc-400 shrink-0"
                                aria-hidden="true"
                              />
                            </button>
                          </div>
                        )}

                        {/* Grounded Web Citations & Search Query Provenance */}
                        {((msg.citations && msg.citations.length > 0) ||
                          (msg.searchQueries && msg.searchQueries.length > 0) ||
                          (msg.fetchedUrls && msg.fetchedUrls.length > 0)) && (
                          <div className="pt-2.5 border-t border-zinc-200/70 dark:border-zinc-800/70 space-y-2">
                            {msg.searchQueries && msg.searchQueries.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                <Search className="w-3 h-3 text-zinc-400 shrink-0" aria-hidden="true" />
                                {msg.searchQueries.map((q, idx) => (
                                  <span
                                    key={`${q}_${idx}`}
                                    className="px-2 py-0.5 font-mono rounded bg-zinc-100 dark:bg-[#1B1B20] text-zinc-600 dark:text-zinc-300"
                                  >
                                    {q}
                                  </span>
                                ))}
                              </div>
                            )}

                            {msg.citations && msg.citations.length > 0 && (
                              <ul className="space-y-1">
                                {msg.citations.map((cite, idx) => (
                                  <li key={`${cite.uri}_${idx}`} className="text-xs">
                                    <a
                                      href={cite.uri}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1.5 text-[#1D4ED8] dark:text-[#60A5FA] hover:underline break-all"
                                    >
                                      <span className="font-mono tabular-nums text-zinc-400">
                                        [{idx + 1}]
                                      </span>
                                      <span>{cite.title}</span>
                                      <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                                    </a>
                                  </li>
                                ))}
                              </ul>
                            )}

                            {msg.fetchedUrls && msg.fetchedUrls.length > 0 && (
                              <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono break-all">
                                Read: {msg.fetchedUrls.join(' · ')}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}

              {/* Live Running / Thinking / Building State */}
              {isRunning && (() => {
                const fallbackPhase =
                  llmConfig.engine === 'local_llm'
                    ? elapsedSec >= 4
                      ? `Loading ${llmConfig.model}…`
                      : `Sending to ${llmConfig.model}…`
                    : executionMode === 'harness'
                      ? 'Running Harness²…'
                      : executionMode === 'auto_decision'
                        ? 'Routing mission…'
                        : `Thinking (${thinkingLevel.toLowerCase()})…`;

                const activeCardState: LiveActivityState =
                  liveActivity ??
                  createInitialLiveActivity(
                    fallbackPhase,
                    streamingReply?.model,
                    streamingReply?.startedAt ?? Date.now(),
                  );

                return (
                  <LiveThinkingCard
                    activity={activeCardState}
                    fallbackPhase={fallbackPhase}
                    onStop={onStopMission}
                    footer={
                      !activeCardState.streamedText &&
                      llmConfig.engine === 'local_llm' &&
                      elapsedSec >= 8 ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500 dark:text-zinc-400">
                          <span>
                            Slow local response? Try <span className="font-mono">qwen2.5-coder:1.5b</span> or Cloud.
                          </span>
                          {onSwitchToCloud && (
                            <button
                              type="button"
                              onClick={() => {
                                onStopMission?.();
                                onSwitchToCloud();
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#1D4ED8]/10 text-[#1D4ED8] dark:text-[#60A5FA] font-medium hover:bg-[#1D4ED8]/20 cursor-pointer"
                            >
                              <Cloud className="w-3 h-3" aria-hidden="true" />
                              Use Cloud
                            </button>
                          )}
                        </div>
                      ) : undefined
                    }
                  />
                );
              })()}

              {/* Error State */}
              {error && (
                <div
                  role="alert"
                  className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl px-4 py-3.5 text-sm text-red-800 dark:text-red-200 overflow-hidden space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                      <p className="min-w-0 break-words leading-relaxed">{error}</p>
                    </div>
                    <button
                      type="button"
                      onClick={onClearError}
                      aria-label="Dismiss error"
                      className="p-1 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/50 rounded cursor-pointer shrink-0"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>

                  {(llmConfig.engine === 'local_llm' ||
                    /ollama|127\.0\.0\.1|localhost|could not reach|cors|404/i.test(error)) && (() => {
                    const isMissingModelError =
                      /404|not downloaded|not installed|no models|model.*not found/i.test(error);
                    const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user');
                    const quickPullModel = 'qwen2.5-coder:3b';

                    const handleInlinePullStarterModel = async () => {
                      if (inlinePulling) return;
                      setInlinePulling(true);
                      setInlinePullError(null);
                      setInlinePullProgress({ status: `Downloading ${quickPullModel}…` });
                      const res = await pullOllamaModel({
                        baseUrl: llmConfig.baseUrl,
                        model: quickPullModel,
                        authToken: getLocalAuthToken(),
                        onProgress: (p) => setInlinePullProgress(p),
                      });
                      setInlinePulling(false);
                      if (res.ok) {
                        setInlinePullProgress({ status: `Ready: ${quickPullModel}`, percent: 100 });
                        saveLlmRuntimeConfig({
                          ...llmConfig,
                          model: quickPullModel,
                          lastConnectedAt: new Date().toISOString(),
                        });
                        onClearError();
                        if (lastUserMsg) {
                          void onSendPrompt({
                            prompt: lastUserMsg.content,
                            thinkingLevel,
                            enableWebSearch: webSearchMode !== 'off',
                            webSearchMode,
                            executionMode,
                          });
                        }
                      } else {
                        setInlinePullProgress(null);
                        setInlinePullError(res.message);
                      }
                    };

                    return (
                      <div className="space-y-2.5 pl-6">
                        {inlinePullProgress && (
                          <div className="rounded-lg bg-white/80 dark:bg-[#111114] border border-red-200 dark:border-red-900/70 px-3 py-2 space-y-1.5 text-xs text-zinc-800 dark:text-zinc-200">
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 font-medium truncate">
                                {inlinePulling && (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" aria-hidden="true" />
                                )}
                                {inlinePullProgress.status}
                              </span>
                              {typeof inlinePullProgress.percent === 'number' && (
                                <span className="font-mono font-semibold text-[#1D4ED8] dark:text-[#60A5FA]">
                                  {inlinePullProgress.percent}%
                                </span>
                              )}
                            </div>
                          </div>
                        )}

                        {inlinePullError && (
                          <p className="text-xs text-red-700 dark:text-red-300">{inlinePullError}</p>
                        )}

                        <div className="flex flex-wrap items-center gap-2">
                          {/local network access|loopback/i.test(error) && (
                            <button
                              type="button"
                              onClick={() => {
                                onClearError();
                                if (lastUserMsg) {
                                  void onSendPrompt({
                                    prompt: lastUserMsg.content,
                                    thinkingLevel,
                                    enableWebSearch: webSearchMode !== 'off',
                                    webSearchMode,
                                    executionMode,
                                  });
                                } else {
                                  onOpenModelHub();
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                              Allow Local Network &amp; Retry
                            </button>
                          )}
                          {isMissingModelError && llmConfig.provider === 'ollama' && (
                            <button
                              type="button"
                              disabled={inlinePulling}
                              onClick={() => void handleInlinePullStarterModel()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white cursor-pointer"
                            >
                              {inlinePulling ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              {inlinePulling
                                ? `Pulling ${quickPullModel}…`
                                : `Pull ${quickPullModel} & Retry`}
                            </button>
                          )}

                          {onSwitchToCloud && (
                            <button
                              type="button"
                              onClick={() => {
                                onSwitchToCloud();
                                if (lastUserMsg) {
                                  void onSendPrompt({
                                    prompt: lastUserMsg.content,
                                    thinkingLevel,
                                    enableWebSearch: webSearchMode !== 'off',
                                    webSearchMode,
                                    executionMode,
                                  });
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white cursor-pointer"
                            >
                              <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                              Use Cloud &amp; Retry
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={onOpenModelHub}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-[#111114] text-red-900 dark:text-red-200 hover:bg-red-100/70 dark:hover:bg-red-950/60 cursor-pointer"
                          >
                            <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
                            Model Settings
                          </button>

                          {!isMissingModelError && llmConfig.provider === 'ollama' && (
                            <button
                              type="button"
                              onClick={() => {
                                const content = buildWindowsFixOllamaCorsCmd();
                                const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
                                const url = URL.createObjectURL(blob);
                                const link = document.createElement('a');
                                link.href = url;
                                link.download = 'Fix-Ollama-For-Kova.cmd';
                                document.body.appendChild(link);
                                link.click();
                                link.remove();
                                setTimeout(() => URL.revokeObjectURL(url), 1000);
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-[#111114] text-red-900 dark:text-red-200 hover:bg-red-100/70 dark:hover:bg-red-950/60 cursor-pointer"
                            >
                              <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
                              Fix-Ollama.cmd
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              <div ref={threadEndRef} />
            </div>
          )}
        </div>

        {/* Bottom Docked Composer (only when conversation is active or running/error) */}
        {!isEmptySession && (
          <div className="px-4 sm:px-6 pb-4 pt-2 bg-[#FAFAFA] dark:bg-[#111114]">
            {composerBox(false)}
          </div>
        )}
      </div>

      {/* Split-Pane Artifact Studio (only mounted when explicitly opened or generated) */}
      {showStudio && (
        <div
          className={`hidden xl:flex shrink-0 h-full min-h-0 min-w-[340px] transition-all duration-150 ${
            studioWide ? 'w-[54%] max-w-[660px]' : 'w-[43%] max-w-[520px]'
          }`}
        >
          <ArtifactStudio
            artifacts={artifacts}
            activeArtifactId={activeArtifactId}
            onSelectArtifact={(id) => onSelectArtifact(id)}
            onClose={() => onSelectArtifact(null)}
            onOpenInCodeStudio={onOpenArtifactInCodeStudio}
            isWide={studioWide}
            onToggleWide={() => setStudioWide((w) => !w)}
          />
        </div>
      )}

      {/* Compact Artifact Overlay on Smaller Viewports */}
      {showStudio && (
        <div className="xl:hidden fixed inset-0 z-40 bg-black/50 flex justify-end">
          <div className="w-full max-w-xl h-full">
            <ArtifactStudio
              artifacts={artifacts}
              activeArtifactId={activeArtifactId}
              onSelectArtifact={(id) => onSelectArtifact(id)}
              onClose={() => onSelectArtifact(null)}
              onOpenInCodeStudio={onOpenArtifactInCodeStudio}
            />
          </div>
        </div>
      )}
    </div>
  );
}
