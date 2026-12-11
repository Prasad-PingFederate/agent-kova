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
  Square,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AgentArtifact,
  AgentMessage,
  AgentSession,
  AgentSkill,
  ChatAttachment,
  ExecutionMode,
  HarnessEvolutionProposal,
  LlmRuntimeConfig,
  MemoryItem,
  ThinkingDepth,
  WebSearchMode,
} from '../lib/types';
import { MAX_CHAT_ATTACHMENTS } from '../lib/chatAttachments';
import { formatActiveModelBadge } from '../lib/localLlm';
import { getLocalAuthToken, saveLlmRuntimeConfig } from '../lib/llmConfigStore';
import { pullOllamaModel, type OllamaPullProgress } from '../lib/localLlmClient';
import { createInitialLiveActivity, type LiveActivityState } from '../lib/liveActivity';
import { buildWindowsFixOllamaCorsCmd } from '../lib/windowsDesktopKit';
import { STARTER_MISSIONS } from '../lib/seedData';
import { formatRelativeDate, sanitizeExternalUrl } from '../lib/agentEngine';
import { estimateInrCost, formatInrAmount } from '../lib/budgetMath';
import { ArtifactStudio } from './ArtifactStudio';
import {
  ChatAttachmentTrigger,
  ComposerAttachmentList,
  MessageAttachmentChips,
  processDroppedOrPastedFiles,
} from './ChatAttachmentMenu';
import { LiveThinkingCard } from './LiveThinkingCard';
import { MarkdownContent } from './MarkdownContent';

const EMBLEM_SRC = '/src/assets/images/kova_agent_emblem_1796844536616.jpg';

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
  { value: 'standard', label: 'Standard', hint: 'Hermes tools + progressive skills' },
  { value: 'auto_decision', label: 'Decision Auto', hint: 'gemini-decision-1 0-token router' },
  { value: 'harness', label: 'Harness²', hint: 'Propose-Probe-Compose loop' },
];

const WEB_SEARCH_OPTIONS: Array<{
  value: WebSearchMode;
  label: string;
  hint: string;
}> = [
  { value: 'off', label: 'Off', hint: 'No live web requests (saves tokens)' },
  { value: 'live', label: 'Live', hint: 'Google Search + URL Context grounding' },
  { value: 'deep', label: 'Deep', hint: 'Multi-query research with cross-source citations' },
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
  onSendPrompt,
}: WorkspaceViewProps) {
  const [prompt, setPrompt] = useState('');
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingDepth>(defaultThinkingLevel);
  const [webSearchMode, setWebSearchMode] = useState<WebSearchMode>(
    defaultWebSearch ? 'live' : 'off',
  );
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
  const [resolvedApprovals, setResolvedApprovals] = useState<Record<string, 'approved' | 'skipped'>>({});
  const [studioWide, setStudioWide] = useState(false);
  const [emblemFailed, setEmblemFailed] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [inlinePulling, setInlinePulling] = useState(false);
  const [inlinePullProgress, setInlinePullProgress] = useState<OllamaPullProgress | null>(null);
  const [inlinePullError, setInlinePullError] = useState<string | null>(null);
  const threadEndRef = useRef<HTMLDivElement>(null);
  const prevMessageCountRef = useRef<number>(messages.length);
  const prevSessionIdRef = useRef<string>(session.id);

  useEffect(() => {
    setThinkingLevel(defaultThinkingLevel);
  }, [defaultThinkingLevel]);

  useEffect(() => {
    setWebSearchMode(defaultWebSearch ? 'live' : 'off');
  }, [defaultWebSearch]);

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

  return (
    <div className="flex h-full min-h-0">
      {/* Main Agent Thread & Composer */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Session Sub-bar */}
        <div className="flex items-center justify-between gap-4 px-6 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-[#0E1422]/80">
          <div className="min-w-0">
            <h1 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {session.title}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
              {messages.length} {messages.length === 1 ? 'message' : 'messages'}
              <span className="mx-1.5" aria-hidden="true">·</span>
              <span className="capitalize">{session.channel}</span>
              <span className="hidden sm:inline">
                <span className="mx-1.5" aria-hidden="true">·</span>
                {enabledSkillsCount} skills · {memories.length} memories
              </span>
              <span className="mx-1.5" aria-hidden="true">·</span>
              {formatRelativeDate(session.updatedAt)}
            </p>
          </div>

          {!showStudio && artifacts.length > 0 && (
            <button
              type="button"
              onClick={() => onSelectArtifact(sessionArtifacts[0]?.id ?? artifacts[0].id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <PanelRightOpen className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                <span className="hidden sm:inline">Open Artifact </span>Studio
              </span>
            </button>
          )}
        </div>

        {/* Scrollable Thread */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
          <div className="max-w-3xl mx-auto space-y-6">
            {messages.length === 0 ? (
              <div className="py-10">
                <div className="flex items-center gap-3.5 mb-5">
                  {!emblemFailed ? (
                    <img
                      src={EMBLEM_SRC}
                      alt="Kova emblem"
                      referrerPolicy="no-referrer"
                      onError={() => setEmblemFailed(true)}
                      className="w-11 h-11 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                    />
                  ) : (
                    <div className="w-11 h-11 rounded-xl bg-slate-900 dark:bg-[#1D4ED8] text-white flex items-center justify-center font-display font-bold text-lg shrink-0">
                      K
                    </div>
                  )}
                  <div>
                    <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                      What should Kova execute?
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      Hermes progressive skills & subagents, Decision Model routing, and Harness² Propose-Probe-Compose.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-6">
                  {STARTER_MISSIONS.map((mission) => (
                    <button
                      key={mission.label}
                      type="button"
                      onClick={() => {
                        setPrompt(mission.prompt);
                        setValidationError(null);
                      }}
                      className="text-left p-4 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 hover:border-[#1D4ED8]/50 dark:hover:border-[#3B82F6]/50 transition-colors cursor-pointer group"
                    >
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-[#1D4ED8] dark:group-hover:text-[#60A5FA] transition-colors mb-1">
                        {mission.label}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                        {mission.prompt}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => {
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
                        ? 'ml-auto max-w-2xl bg-slate-900 dark:bg-[#1E293B] text-white rounded-xl px-5 py-3.5'
                        : 'bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl px-5 py-4'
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
                      <div className="space-y-3.5">
                        {/* Assistant metadata header (zero pills) */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800/80">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-display font-semibold text-slate-900 dark:text-slate-100">
                              Kova
                            </span>
                            {msg.executionMode && msg.executionMode !== 'standard' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-medium text-[#1D4ED8] dark:text-[#60A5FA]">
                                  {msg.executionMode === 'harness' ? 'Harness²' : 'Decision Auto'}
                                </span>
                              </>
                            )}
                            {msg.thinkingLevel && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{msg.thinkingLevel.toLowerCase()} depth</span>
                              </>
                            )}
                            {msg.durationMs ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">
                                  {(msg.durationMs / 1000).toFixed(1)}s
                                </span>
                              </>
                            ) : null}
                            {msg.tokenUsage && msg.tokenUsage.totalTokens > 0 ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span
                                  className="font-mono tabular-nums text-slate-600 dark:text-slate-300"
                                  title={`Input: ${msg.tokenUsage.promptTokens.toLocaleString('en-US')} · Output: ${msg.tokenUsage.outputTokens.toLocaleString('en-US')} · Thinking: ${msg.tokenUsage.thoughtTokens.toLocaleString('en-US')} · Est. ${formatInrAmount(replyCostInr)}`}
                                >
                                  {msg.tokenUsage.totalTokens.toLocaleString('en-US')} tok ·{' '}
                                  {formatInrAmount(replyCostInr)}
                                </span>
                              </>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-3">
                            {msg.harnessReport && (
                              <button
                                type="button"
                                aria-expanded={harnessOpen}
                                onClick={() => toggleHarness(msg.id)}
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] transition-colors cursor-pointer"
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
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] transition-colors cursor-pointer"
                              >
                                <Brain className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Thought Process</span>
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
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] transition-colors cursor-pointer"
                              >
                                <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
                                <span className="tabular-nums">
                                  {msg.toolTraces.length}{' '}
                                  {msg.toolTraces.length === 1 ? 'tool step' : 'tool steps'}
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
                          <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800 px-3.5 py-2.5">
                            <div className="pl-3 border-l-2 border-[#1D4ED8]/35 dark:border-[#60A5FA]/40 text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap max-h-60 overflow-y-auto">
                              {msg.thinkingTrace}
                            </div>
                          </div>
                        )}

                        {/* Decision Model Router Summary */}
                        {msg.decisionRouting && (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
                            <Scale className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" aria-hidden="true" />
                            <span className="font-medium text-slate-900 dark:text-slate-100">
                              Decision Router
                            </span>
                            <span className="font-mono text-[11px]">
                              tier={msg.decisionRouting.complexityTier} · web={msg.decisionRouting.needsWebSearch ? 'on' : 'off'} ({msg.decisionRouting.webSearchProbability}) · harness={msg.decisionRouting.useHarness ? 'yes' : 'no'} · 0 output tok
                            </span>
                          </div>
                        )}

                        {/* Harness² Expandable Probe Scorecard */}
                        {harnessOpen && msg.harnessReport && (
                          <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5 text-xs">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              Harness² Candidate Probes (Scored by gemini-decision-1)
                            </div>
                            <div className="divide-y divide-slate-200 dark:divide-slate-800">
                              {msg.harnessReport.candidates.map((cand) => {
                                const isWinner = cand.id === msg.harnessReport?.winningCandidateId;
                                return (
                                  <div key={cand.id} className="py-2 first:pt-0 last:pb-0 space-y-1">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="font-medium text-slate-900 dark:text-slate-100">
                                        {cand.angle}
                                        {isWinner && (
                                          <span className="ml-2 font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                                            [Top Probe]
                                          </span>
                                        )}
                                      </span>
                                      <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                        score {cand.compositeScore.toFixed(2)} (acc {cand.accuracyScore.toFixed(2)} · comp {cand.completenessScore.toFixed(2)} · act {cand.actionabilityScore.toFixed(2)})
                                      </span>
                                    </div>
                                    <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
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
                          <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
                            {msg.toolTraces.map((step) => (
                              <div key={step.id} className="px-3.5 py-2.5 text-xs">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                                    {step.toolName}
                                  </span>
                                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                    {step.status === 'error' ? 'Error' : 'Done'} · {step.durationMs}ms
                                  </span>
                                </div>
                                <p className="text-slate-700 dark:text-slate-300 mt-0.5">
                                  {step.label}
                                </p>
                                {step.inputSummary && (
                                  <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate">
                                    Input: {step.inputSummary}
                                  </p>
                                )}
                                {step.outputSummary && (
                                  <p className="font-mono text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                                    Output: {step.outputSummary}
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
                          <div className="p-3.5 rounded-lg bg-[#1D4ED8]/5 dark:bg-[#3B82F6]/10 border border-[#1D4ED8]/25 dark:border-[#3B82F6]/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="min-w-0 space-y-0.5 text-xs">
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                Harness² Lesson ({msg.harnessReport.evolutionProposal.target}):{' '}
                                {msg.harnessReport.evolutionProposal.title}
                              </div>
                              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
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
                                  Saved to Harness
                                </>
                              ) : (
                                `Apply to ${msg.harnessReport.evolutionProposal.target}`
                              )}
                            </button>
                          </div>
                        )}

                        {/* Supervised Mode Approval Gate */}
                        {msg.pendingApprovals && msg.pendingApprovals.length > 0 && (
                          <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/80 space-y-2.5 text-xs">
                            <div className="font-semibold text-amber-900 dark:text-amber-200">
                              Supervised Approval Checkpoint ({msg.pendingApprovals.length})
                            </div>
                            <div className="space-y-2">
                              {msg.pendingApprovals.map((pending) => {
                                const resolution = resolvedApprovals[pending.id];
                                return (
                                  <div
                                    key={pending.id}
                                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2 first:pt-0 border-t first:border-t-0 border-amber-200/70 dark:border-amber-800/60"
                                  >
                                    <div className="min-w-0 space-y-0.5">
                                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                                        {pending.actionSummary}
                                      </div>
                                      <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                                        {pending.reason}
                                      </p>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      {resolution ? (
                                        <span className="font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-300 capitalize">
                                          {resolution}
                                        </span>
                                      ) : (
                                        <>
                                          <button
                                            type="button"
                                            disabled={isRunning}
                                            onClick={() => {
                                              setResolvedApprovals((prev) => ({
                                                ...prev,
                                                [pending.id]: 'approved',
                                              }));
                                              const prevUserMsg = [...messages]
                                                .reverse()
                                                .find((m) => m.role === 'user');
                                              if (prevUserMsg) {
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
                                            className="px-2.5 py-1 text-xs font-semibold rounded-md bg-amber-600 hover:bg-amber-700 text-white cursor-pointer disabled:opacity-50 whitespace-nowrap"
                                          >
                                            Approve &amp; Run
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setResolvedApprovals((prev) => ({
                                                ...prev,
                                                [pending.id]: 'skipped',
                                              }))
                                            }
                                            className="px-2.5 py-1 text-xs font-medium rounded-md border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-900/40 cursor-pointer whitespace-nowrap"
                                          >
                                            Skip
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Linked Artifact Action */}
                        {linkedArtifact && (
                          <div className="pt-2">
                            <button
                              type="button"
                              onClick={() => onSelectArtifact(linkedArtifact.id)}
                              className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-lg bg-slate-50 dark:bg-[#0D1321] border border-slate-200 dark:border-slate-800 hover:border-[#1D4ED8]/50 dark:hover:border-[#3B82F6]/50 text-left transition-colors cursor-pointer"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <FileText
                                  className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0"
                                  aria-hidden="true"
                                />
                                <div className="min-w-0">
                                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                                    {linkedArtifact.title}
                                  </div>
                                  <div className="text-xs text-slate-500 dark:text-slate-400 capitalize">
                                    {linkedArtifact.kind} artifact · Open in Studio
                                  </div>
                                </div>
                              </div>
                              <ChevronRight
                                className="w-4 h-4 text-slate-400 shrink-0"
                                aria-hidden="true"
                              />
                            </button>
                          </div>
                        )}

                        {/* Grounded Web Citations & Search Query Provenance */}
                        {((msg.citations && msg.citations.length > 0) ||
                          (msg.searchQueries && msg.searchQueries.length > 0) ||
                          (msg.fetchedUrls && msg.fetchedUrls.length > 0)) && (
                          <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-2.5">
                            {msg.searchQueries && msg.searchQueries.length > 0 && (
                              <div className="space-y-1">
                                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                                  <Search className="w-3 h-3" aria-hidden="true" />
                                  <span>
                                    {msg.webSearchMode === 'deep'
                                      ? 'Deep Search Queries Executed'
                                      : 'Google Search Queries'}
                                  </span>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {msg.searchQueries.map((q, idx) => (
                                    <span
                                      key={`${q}_${idx}`}
                                      className="px-2 py-0.5 text-[11px] font-mono rounded bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
                                    >
                                      {q}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}

                            {msg.citations && msg.citations.length > 0 && (
                              <div>
                                <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                                  Grounded Sources ({msg.citations.length})
                                </div>
                                <ul className="space-y-1">
                                  {msg.citations.map((cite, idx) => (
                                    <li key={`${cite.uri}_${idx}`} className="text-xs">
                                      <a
                                        href={cite.uri}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1.5 text-[#1D4ED8] dark:text-[#60A5FA] hover:underline break-all"
                                      >
                                        <span className="font-mono tabular-nums text-slate-400">
                                          [{idx + 1}]
                                        </span>
                                        <span>{cite.title}</span>
                                        <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                                      </a>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {msg.fetchedUrls && msg.fetchedUrls.length > 0 && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="font-medium">Inspected URL Context: </span>
                                <span className="font-mono break-all">
                                  {msg.fetchedUrls.join(' · ')}
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                        {/* Per-Reply Token & Spend Consumption Breakdown */}
                        {msg.tokenUsage && msg.tokenUsage.totalTokens > 0 && (
                          <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            <span>
                              Reply usage: {msg.tokenUsage.promptTokens.toLocaleString('en-IN')} in ·{' '}
                              {msg.tokenUsage.outputTokens.toLocaleString('en-IN')} out
                              {msg.tokenUsage.thoughtTokens > 0
                                ? ` · ${msg.tokenUsage.thoughtTokens.toLocaleString('en-IN')} think`
                                : ''}{' '}
                              = {msg.tokenUsage.totalTokens.toLocaleString('en-IN')} tok
                            </span>
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              Est. {formatInrAmount(replyCostInr)}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })
            )}

            {/* Live Running / Thinking / Building State */}
            {isRunning && (() => {
              const fallbackPhase =
                llmConfig.engine === 'local_llm'
                  ? elapsedSec >= 4
                    ? `Loading ${llmConfig.model} into RAM/VRAM & reading prompt — stays warm 30m once loaded…`
                    : `Sending prompt to local ${llmConfig.model}…`
                  : executionMode === 'harness'
                    ? 'Running Harness² Propose → Probe → Decision Score → Compose…'
                    : executionMode === 'auto_decision'
                      ? 'Routing with Decision Model (0 output tokens)…'
                      : `Kova is reasoning and executing tools (${thinkingLevel.toLowerCase()} depth)…`;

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
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>
                          Tip: 7B+ models run slower on laptop CPUs. For 3× faster local replies, pull{' '}
                          <span className="font-mono text-slate-700 dark:text-slate-200">
                            qwen2.5-coder:1.5b
                          </span>{' '}
                          (1 GB) or switch to Gemini 4 Cloud.
                        </span>
                        {onSwitchToCloud && (
                          <button
                            type="button"
                            onClick={() => {
                              onStopMission?.();
                              onSwitchToCloud();
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#1D4ED8]/10 text-[#1D4ED8] dark:text-[#60A5FA] font-semibold hover:bg-[#1D4ED8]/20 cursor-pointer"
                          >
                            <Cloud className="w-3 h-3" aria-hidden="true" />
                            Use Cloud Instead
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
                    setInlinePullProgress({ status: `Downloading ${quickPullModel} into Ollama…` });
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
                        <div className="rounded-lg bg-white/80 dark:bg-[#0B0F19] border border-red-200 dark:border-red-900/70 px-3 py-2 space-y-1.5 text-xs text-slate-800 dark:text-slate-200">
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
                          {typeof inlinePullProgress.percent === 'number' && (
                            <progress
                              max={100}
                              value={inlinePullProgress.percent}
                              aria-label="Model download progress"
                              className="block h-1.5 w-full overflow-hidden rounded-full accent-[#1D4ED8] [&::-webkit-progress-bar]:bg-slate-200 dark:[&::-webkit-progress-bar]:bg-slate-800 [&::-webkit-progress-value]:bg-[#1D4ED8] [&::-moz-progress-bar]:bg-[#1D4ED8]"
                            />
                          )}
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
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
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
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white cursor-pointer"
                          >
                            {inlinePulling ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            {inlinePulling
                              ? `Pulling ${quickPullModel}…`
                              : `Pull ${quickPullModel} (1.9 GB) & Retry`}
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
                            Switch to Gemini 4 Cloud &amp; Retry
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={onOpenModelHub}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-[#0B0F19] text-red-900 dark:text-red-200 hover:bg-red-100/70 dark:hover:bg-red-950/60 cursor-pointer"
                        >
                          <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
                          Open Model Engine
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
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-[#0B0F19] text-red-900 dark:text-red-200 hover:bg-red-100/70 dark:hover:bg-red-950/60 cursor-pointer"
                          >
                            <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
                            Download Fix-Ollama-For-Kova.cmd
                          </button>
                        )}

                        {lastUserMsg && (
                          <button
                            type="button"
                            onClick={() => {
                              onClearError();
                              void onSendPrompt({
                                prompt: lastUserMsg.content,
                                thinkingLevel,
                                enableWebSearch: webSearchMode !== 'off',
                                webSearchMode,
                                executionMode,
                              });
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg text-red-800 dark:text-red-200 hover:bg-red-100 dark:hover:bg-red-900/50 cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                            Retry Local LLM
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
        </div>

        {/* Mission Composer */}
        <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-4 sm:px-6 py-4">
          <form onSubmit={handleSubmit} className="max-w-3xl mx-auto">
            {validationError && (
              <p role="alert" className="text-xs text-red-600 dark:text-red-400 mb-2">
                {validationError}
              </p>
            )}
            {showUrlBar && (
              <div className="mb-2.5 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0B0F19] space-y-2">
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
                    placeholder="Paste https:// docs, paper, or article URL for Kova to read directly…"
                    className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                  />
                  <button
                    type="button"
                    onClick={handleAddReferenceUrl}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    Attach URL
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
                        className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-mono rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 max-w-full"
                      >
                        <span className="truncate max-w-[260px]">{u}</span>
                        <button
                          type="button"
                          aria-label={`Remove reference URL ${u}`}
                          onClick={() => setReferenceUrls((prev) => prev.filter((item) => item !== u))}
                          className="text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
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
              className={`rounded-xl border transition-colors ${
                isComposerDragOver
                  ? 'border-[#1D4ED8] bg-[#1D4ED8]/5 dark:bg-[#1D4ED8]/10'
                  : 'border-slate-300 dark:border-slate-700 bg-[#F8F9FA] dark:bg-[#0B0F19] focus-within:border-[#1D4ED8] dark:focus-within:border-[#3B82F6]'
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
                rows={3}
                placeholder="Assign a mission to Kova — upload files or images (+), attach URLs, solve STEM problems, or run Harness²…"
                className="w-full bg-transparent px-4 pt-3.5 pb-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 resize-none focus:outline-none"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2.5 pt-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <ChatAttachmentTrigger
                    attachmentsCount={attachments.length}
                    disabled={isRunning}
                    onAddAttachments={handleAddFiles}
                    onCaptureAttachment={handleCaptureAttachment}
                    onError={(msg) => setValidationError(msg)}
                  />

                  {/* Execution Strategy Mode */}
                  <div
                    role="group"
                    aria-label="Execution mode"
                    className="inline-flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg"
                  >
                    {EXECUTION_MODE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        title={opt.hint}
                        onClick={() => setExecutionMode(opt.value)}
                        className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          executionMode === opt.value
                            ? 'bg-white dark:bg-slate-900 text-[#1D4ED8] dark:text-[#60A5FA] shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {/* Reasoning depth segmented buttons */}
                  <div
                    role="group"
                    aria-label="Reasoning depth"
                    className="inline-flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg"
                  >
                    {DEPTH_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setThinkingLevel(opt.value)}
                        className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          thinkingLevel === opt.value
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {/* 3-Tier Web Search Selector: Off | Live | Deep */}
                  <div
                    role="group"
                    aria-label="Web search mode"
                    className="inline-flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg"
                  >
                    <Globe className="w-3.5 h-3.5 mx-1.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                    {WEB_SEARCH_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        title={opt.hint}
                        aria-pressed={webSearchMode === opt.value}
                        onClick={() => setWebSearchMode(opt.value)}
                        className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          webSearchMode === opt.value
                            ? 'bg-white dark:bg-slate-900 text-[#1D4ED8] dark:text-[#60A5FA] shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {/* URL Context Bar Toggle */}
                  <button
                    type="button"
                    aria-expanded={showUrlBar}
                    onClick={() => setShowUrlBar((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      showUrlBar || referenceUrls.length > 0
                        ? 'border-[#1D4ED8]/40 bg-[#1D4ED8]/10 text-[#1D4ED8] dark:border-[#3B82F6]/50 dark:bg-[#3B82F6]/15 dark:text-[#93C5FD]'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                    URLs{referenceUrls.length > 0 ? ` (${referenceUrls.length})` : ''}
                  </button>

                  {/* Model / Local LLM Switcher */}
                  <button
                    type="button"
                    onClick={onOpenModelHub}
                    title="Switch between Gemini Cloud and Local LLMs (Ollama, LM Studio, vLLM, llama.cpp)"
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      llmConfig.engine === 'local_llm'
                        ? localLlmStatus === 'offline' || localLlmStatus === 'no_models'
                          ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                          : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
                    {llmConfig.engine === 'local_llm' && localLlmStatus === 'no_models'
                      ? `${llmConfig.provider === 'ollama' ? 'Ollama' : 'Local'} · Pull a model`
                      : formatActiveModelBadge(llmConfig)}
                    {llmConfig.engine === 'local_llm' && localLlmStatus === 'offline' ? ' · Offline' : ''}
                  </button>

                  {/* /compact Context Compaction Button */}
                  {messages.length >= 2 && (
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() => void onCompactSession()}
                      title="Run /compact to compress older messages into a lossless Working Memory Checkpoint"
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] hover:border-[#1D4ED8]/40 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
                      /compact
                    </button>
                  )}
                </div>

                {isRunning && onStopMission ? (
                  <button
                    type="button"
                    onClick={onStopMission}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                    Stop{elapsedSec > 0 ? ` (${elapsedSec}s)` : ''}
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={isRunning}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isRunning ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        Running
                      </>
                    ) : (
                      <>
                        Run Mission
                        <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </form>
        </div>
      </div>

      {/* Split-Pane Artifact Studio */}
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
        <div className="xl:hidden fixed inset-0 z-40 bg-black/40 flex justify-end">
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
