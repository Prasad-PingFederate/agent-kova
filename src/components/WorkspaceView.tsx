import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  PanelRightOpen,
  Terminal,
  X,
} from 'lucide-react';
import type {
  AgentArtifact,
  AgentMessage,
  AgentSession,
  AgentSkill,
  MemoryItem,
  ThinkingDepth,
} from '../lib/types';
import { STARTER_MISSIONS } from '../lib/seedData';
import { formatRelativeDate } from '../lib/agentEngine';
import { ArtifactStudio } from './ArtifactStudio';
import { MarkdownContent } from './MarkdownContent';

const EMBLEM_SRC = '/src/assets/images/kova_agent_emblem_1796844536616.jpg';

const DEPTH_OPTIONS: Array<{ value: ThinkingDepth; label: string }> = [
  { value: 'LOW', label: 'Fast' },
  { value: 'MEDIUM', label: 'Balanced' },
  { value: 'HIGH', label: 'Deep' },
  { value: 'XHIGH', label: 'Max' },
];

interface WorkspaceViewProps {
  session: AgentSession;
  messages: AgentMessage[];
  artifacts: AgentArtifact[];
  activeArtifactId: string | null;
  onSelectArtifact: (id: string | null) => void;
  skills: AgentSkill[];
  memories: MemoryItem[];
  defaultThinkingLevel: ThinkingDepth;
  defaultWebSearch: boolean;
  isRunning: boolean;
  error: string | null;
  onClearError: () => void;
  onSendPrompt: (params: {
    prompt: string;
    thinkingLevel: ThinkingDepth;
    enableWebSearch: boolean;
  }) => Promise<unknown>;
}

export function WorkspaceView({
  session,
  messages,
  artifacts,
  activeArtifactId,
  onSelectArtifact,
  skills,
  memories,
  defaultThinkingLevel,
  defaultWebSearch,
  isRunning,
  error,
  onClearError,
  onSendPrompt,
}: WorkspaceViewProps) {
  const [prompt, setPrompt] = useState('');
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingDepth>(defaultThinkingLevel);
  const [enableWebSearch, setEnableWebSearch] = useState(defaultWebSearch);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [emblemFailed, setEmblemFailed] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const threadEndRef = useRef<HTMLDivElement>(null);
  const prevMessageCountRef = useRef<number>(messages.length);
  const prevSessionIdRef = useRef<string>(session.id);

  useEffect(() => {
    setThinkingLevel(defaultThinkingLevel);
  }, [defaultThinkingLevel]);

  useEffect(() => {
    setEnableWebSearch(defaultWebSearch);
  }, [defaultWebSearch]);

  useEffect(() => {
    if (prevSessionIdRef.current !== session.id) {
      prevSessionIdRef.current = session.id;
      prevMessageCountRef.current = messages.length;
      return;
    }
    if (messages.length > prevMessageCountRef.current || isRunning) {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
    prevMessageCountRef.current = messages.length;
  }, [messages.length, isRunning, session.id]);

  const enabledSkillsCount = skills.filter((s) => s.enabled).length;
  const sessionArtifacts = artifacts.filter(
    (a) => a.sessionId === session.id || a.id === activeArtifactId,
  );
  const showStudio = Boolean(activeArtifactId && artifacts.some((a) => a.id === activeArtifactId));

  const toggleTrace = (messageId: string) => {
    setExpandedTraces((prev) => ({ ...prev, [messageId]: !prev[messageId] }));
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = prompt.trim();
    if (!cleaned) {
      setValidationError('Enter a mission or question for Kova to execute.');
      return;
    }
    if (isRunning) return;
    setValidationError(null);
    setPrompt('');
    await onSendPrompt({ prompt: cleaned, thinkingLevel, enableWebSearch });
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
                      Autonomous tool loop with live search, deterministic compute, persistent memory, and artifact generation.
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
                      <p className="text-[15px] leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                    ) : (
                      <div className="space-y-3.5">
                        {/* Assistant metadata header (zero pills) */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800/80">
                          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-display font-semibold text-slate-900 dark:text-slate-100">
                              Kova
                            </span>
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
                          </div>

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

                        {/* Grounded Web Citations */}
                        {msg.citations && msg.citations.length > 0 && (
                          <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80">
                            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                              Grounded Sources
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
                      </div>
                    )}
                  </article>
                );
              })
            )}

            {/* Live Running State */}
            {isRunning && (
              <div
                role="status"
                aria-live="polite"
                className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl px-5 py-4"
              >
                <div className="flex items-center gap-3 text-sm text-slate-700 dark:text-slate-300">
                  <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                  <span>
                    Kova is reasoning and executing tools ({thinkingLevel.toLowerCase()} depth)…
                  </span>
                </div>
              </div>
            )}

            {/* Error State */}
            {error && (
              <div
                role="alert"
                className="flex items-start justify-between gap-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl px-4 py-3 text-sm text-red-800 dark:text-red-200 overflow-hidden"
              >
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
            <div className="rounded-xl border border-slate-300 dark:border-slate-700 bg-[#F8F9FA] dark:bg-[#0B0F19] focus-within:border-[#1D4ED8] dark:focus-within:border-[#3B82F6] transition-colors">
              <textarea
                aria-label="Mission prompt"
                value={prompt}
                onChange={(e) => {
                  setPrompt(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                onKeyDown={handleKeyDown}
                rows={3}
                placeholder="Assign a mission to Kova — research competitors, compute unit economics, forge a new skill, or architect code..."
                className="w-full bg-transparent px-4 pt-3.5 pb-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 resize-none focus:outline-none"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2.5 pt-1">
                <div className="flex flex-wrap items-center gap-1.5">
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

                  {/* Web Grounding Toggle */}
                  <button
                    type="button"
                    aria-pressed={enableWebSearch}
                    onClick={() => setEnableWebSearch((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      enableWebSearch
                        ? 'border-[#1D4ED8]/40 bg-[#1D4ED8]/10 text-[#1D4ED8] dark:border-[#3B82F6]/50 dark:bg-[#3B82F6]/15 dark:text-[#93C5FD]'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                    Web Search {enableWebSearch ? 'On' : 'Off'}
                  </button>
                </div>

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
              </div>
            </div>
          </form>
        </div>
      </div>

      {/* Split-Pane Artifact Studio */}
      {showStudio && (
        <div className="hidden xl:block w-[46%] max-w-[640px] min-w-[400px] h-full min-h-0">
          <ArtifactStudio
            artifacts={artifacts}
            activeArtifactId={activeArtifactId}
            onSelectArtifact={(id) => onSelectArtifact(id)}
            onClose={() => onSelectArtifact(null)}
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
            />
          </div>
        </div>
      )}
    </div>
  );
}
