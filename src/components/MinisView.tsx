import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Code2,
  Download,
  Eye,
  LayoutGrid,
  Loader2,
  Pin,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import { buildSandboxedMiniHtml } from '../lib/miniSandbox';
import type { KovaMini, MiniCategory } from '../lib/types';

interface MinisViewProps {
  minis: KovaMini[];
  onAddMini: (input: {
    name: string;
    description: string;
    category: MiniCategory;
    prompt: string;
    html: string;
  }) => { ok: boolean; error?: string; mini?: KovaMini };
  onUpdateMini: (
    id: string,
    input: {
      name: string;
      description: string;
      category: MiniCategory;
      prompt?: string;
      html: string;
    },
  ) => { ok: boolean; error?: string };
  onTogglePin: (id: string) => void;
  onDeleteMini: (id: string) => void;
  externalCreateTrigger?: number;
}

const MINI_IDEA_PROMPTS = [
  'Interactive Loan & EMI Calculator with monthly breakdown',
  'Flashcard Quiz App for System Design interviews',
  'Expense Splitter for trips with equal and custom shares',
  'JSON Formatter, Validator & Tree Viewer',
] as const;

export function MinisView({
  minis,
  onAddMini,
  onUpdateMini,
  onTogglePin,
  onDeleteMini,
  externalCreateTrigger = 0,
}: MinisViewProps) {
  const [selectedId, setSelectedId] = useState<string>(() => minis[0]?.id ?? '');
  const [viewMode, setViewMode] = useState<'preview' | 'code'>('preview');
  const [mobilePane, setMobilePane] = useState<'canvas' | 'library'>('canvas');

  // Create new Mini modal / composer state
  const [createOpen, setCreateOpen] = useState(false);
  const [createPrompt, setCreatePrompt] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  // Iterate / refine active Mini state
  const [refinePrompt, setRefinePrompt] = useState('');
  const [isRefining, setIsRefining] = useState(false);

  // Manual source edit buffer
  const [codeDraft, setCodeDraft] = useState('');
  const [codeDirty, setCodeDirty] = useState(false);

  useEffect(() => {
    if (externalCreateTrigger > 0) {
      setCreateOpen(true);
    }
  }, [externalCreateTrigger]);

  const createDialogRef = useDialogFocusTrap<HTMLDivElement>({
    open: createOpen,
    onClose: () => setCreateOpen(false),
    disabled: isGenerating,
  });

  const sortedMinis = useMemo(
    () =>
      [...minis].sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      }),
    [minis],
  );

  const activeMini =
    sortedMinis.find((m) => m.id === selectedId) ?? sortedMinis[0] ?? null;

  useEffect(() => {
    if (activeMini) {
      setCodeDraft(activeMini.html);
      setCodeDirty(false);
    }
  }, [activeMini?.id, activeMini?.html]);

  const sandboxedSrcDoc = useMemo(() => {
    if (!activeMini) return '';
    return buildSandboxedMiniHtml(activeMini.html, activeMini.name);
  }, [activeMini]);

  const handleGenerateMini = async (promptToUse?: string) => {
    const cleanPrompt = (promptToUse ?? createPrompt).trim();
    if (!cleanPrompt || isGenerating) return;
    setGenError(null);
    setIsGenerating(true);

    try {
      const res = await fetch('/api/minis/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: cleanPrompt }),
      });
      const payload = (await res.json()) as {
        name?: string;
        description?: string;
        category?: MiniCategory;
        html?: string;
        error?: string;
      };
      if (!res.ok || !payload.html) {
        throw new Error(payload.error || `Mini generation failed (${res.status}).`);
      }

      const added = onAddMini({
        name: payload.name || 'Custom Spark',
        description: payload.description || cleanPrompt,
        category: payload.category || 'custom',
        prompt: cleanPrompt,
        html: payload.html,
      });

      if (!added.ok || !added.mini) {
        throw new Error(added.error || 'Could not save generated Spark.');
      }

      setSelectedId(added.mini.id);
      setViewMode('preview');
      setCreatePrompt('');
      setCreateOpen(false);
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'Unable to generate Spark.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRefineMini = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMini || !refinePrompt.trim() || isRefining) return;
    setGenError(null);
    setIsRefining(true);

    try {
      const res = await fetch('/api/minis/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: refinePrompt.trim(),
          existingHtml: activeMini.html,
          existingName: activeMini.name,
        }),
      });
      const payload = (await res.json()) as {
        name?: string;
        description?: string;
        category?: MiniCategory;
        html?: string;
        error?: string;
      };
      if (!res.ok || !payload.html) {
        throw new Error(payload.error || `Mini update failed (${res.status}).`);
      }

      onUpdateMini(activeMini.id, {
        name: payload.name || activeMini.name,
        description: payload.description || activeMini.description,
        category: payload.category || activeMini.category,
        prompt: `${activeMini.prompt} -> ${refinePrompt.trim()}`,
        html: payload.html,
      });
      setRefinePrompt('');
      setViewMode('preview');
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'Unable to update Spark.');
    } finally {
      setIsRefining(false);
    }
  };

  const handleSaveManualCode = () => {
    if (!activeMini) return;
    const res = onUpdateMini(activeMini.id, {
      name: activeMini.name,
      description: activeMini.description,
      category: activeMini.category,
      html: codeDraft,
    });
    if (res.ok) {
      setCodeDirty(false);
      setViewMode('preview');
    } else if (res.error) {
      setGenError(res.error);
    }
  };

  const handleExportHtml = () => {
    if (!activeMini) return;
    const blob = new Blob([buildSandboxedMiniHtml(activeMini.html, activeMini.name)], {
      type: 'text/html;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeMini.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'kova-mini'}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="h-full flex flex-col lg:flex-row min-h-0 bg-[#FAFAFA] dark:bg-[#111114]">
      <div className="lg:hidden shrink-0 flex items-center gap-1 p-1.5 bg-white dark:bg-[#18181B] border-b border-zinc-200 dark:border-zinc-800">
        <button
          type="button"
          onClick={() => setMobilePane('canvas')}
          className={`flex-1 py-1.5 px-2 text-xs font-semibold rounded-lg cursor-pointer ${
            mobilePane === 'canvas'
              ? 'bg-[#1D4ED8] text-white'
              : 'text-zinc-600 dark:text-zinc-300'
          }`}
        >
          Live Spark
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('library')}
          className={`flex-1 py-1.5 px-2 text-xs font-semibold rounded-lg cursor-pointer ${
            mobilePane === 'library'
              ? 'bg-[#1D4ED8] text-white'
              : 'text-zinc-600 dark:text-zinc-300'
          }`}
        >
          Library ({sortedMinis.length})
        </button>
      </div>

      {/* Left Library Rail */}
      <aside
        className={`${
          mobilePane === 'library' ? 'flex flex-1 min-h-0' : 'hidden'
        } lg:flex lg:flex-none w-full lg:w-72 shrink-0 lg:border-r border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] flex-col`}
      >
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <LayoutGrid className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" aria-hidden="true" />
            <span className="font-display text-sm font-bold text-zinc-900 dark:text-zinc-100 truncate">
              Sparks Library
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setGenError(null);
              setCreateOpen(true);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            New Spark
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800/80">
          {sortedMinis.map((mini) => {
            const isSelected = mini.id === activeMini?.id;
            return (
              <div
                key={mini.id}
                className={`group flex items-start justify-between gap-2 px-4 py-3 transition-colors ${
                  isSelected
                    ? 'bg-[#1D4ED8]/8 dark:bg-[#3B82F6]/12'
                    : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(mini.id);
                    setGenError(null);
                    setMobilePane('canvas');
                  }}
                  className="flex-1 min-w-0 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-xs font-semibold truncate ${
                        isSelected
                          ? 'text-[#1D4ED8] dark:text-[#93C5FD]'
                          : 'text-zinc-900 dark:text-zinc-100'
                      }`}
                    >
                      {mini.name}
                    </span>
                    {mini.pinned && (
                      <Pin
                        className="w-3 h-3 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0"
                        aria-label="Pinned"
                      />
                    )}
                  </div>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 line-clamp-2 mt-0.5 leading-snug">
                    {mini.description}
                  </p>
                  <div className="text-xs font-mono text-zinc-400 mt-1">
                    {mini.category}
                  </div>
                </button>

                <div className="flex items-center gap-0.5 shrink-0 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-within:opacity-100 transition-opacity">
                  <button
                    type="button"
                    onClick={() => onTogglePin(mini.id)}
                    aria-label={mini.pinned ? `Unpin ${mini.name}` : `Pin ${mini.name}`}
                    className="p-1 text-zinc-400 hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] rounded cursor-pointer"
                  >
                    <Pin className="w-3 h-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteMini(mini.id)}
                    aria-label={`Delete ${mini.name}`}
                    className="p-1 text-zinc-400 hover:text-red-600 dark:hover:text-red-400 rounded cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </aside>

      {/* Main Sandboxed Mini Canvas */}
      <div
        className={`${
          mobilePane === 'canvas' ? 'flex flex-1' : 'hidden'
        } lg:flex flex-1 min-w-0 min-h-0 flex-col bg-[#FAFAFA] dark:bg-[#111114]`}
      >
        {activeMini ? (
          <>
            {/* Canvas Header */}
            <div className="px-4 sm:px-6 py-3 bg-white dark:bg-[#18181B] border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h1 className="font-display text-sm sm:text-base font-bold text-zinc-900 dark:text-zinc-100 truncate">
                  {activeMini.name}
                </h1>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                  {activeMini.description} · Isolated offline sandbox
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="inline-flex rounded-lg border border-zinc-200 dark:border-zinc-700 overflow-hidden bg-zinc-50 dark:bg-zinc-900">
                  <button
                    type="button"
                    onClick={() => setViewMode('preview')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                      viewMode === 'preview'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 font-semibold'
                        : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    Live App
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('code')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                      viewMode === 'code'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 font-semibold'
                        : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Source
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleExportHtml}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Export HTML
                </button>
              </div>
            </div>

            {genError && (
              <div className="mx-4 sm:mx-6 mt-3 flex items-start gap-2.5 px-3.5 py-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-lg text-xs text-red-700 dark:text-red-300 shrink-0">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span className="flex-1 min-w-0 break-words">{genError}</span>
                <button
                  type="button"
                  onClick={() => setGenError(null)}
                  aria-label="Dismiss error"
                  className="p-0.5 hover:opacity-80 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {/* Sandboxed Live Mini Viewport or Source Editor */}
            <div className="flex-1 min-h-0 p-4 sm:p-5 flex flex-col">
              {viewMode === 'preview' ? (
                <div className="flex-1 min-h-[360px] bg-white border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden shadow-xs">
                  <iframe
                    key={`${activeMini.id}:${activeMini.updatedAt}`}
                    title={activeMini.name}
                    srcDoc={sandboxedSrcDoc}
                    sandbox="allow-scripts allow-forms"
                    referrerPolicy="no-referrer"
                    className="w-full h-full border-0 bg-white"
                  />
                </div>
              ) : (
                <div className="flex-1 min-h-[360px] flex flex-col bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2 bg-zinc-50 dark:bg-zinc-900/60">
                    <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                      Single-file HTML5 · Strict CSP enforced on render
                    </span>
                    <button
                      type="button"
                      disabled={!codeDirty}
                      onClick={handleSaveManualCode}
                      className="px-3 py-1 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Apply Changes
                    </button>
                  </div>
                  <textarea
                    aria-label="Spark HTML source code"
                    value={codeDraft}
                    onChange={(e) => {
                      setCodeDraft(e.target.value);
                      setCodeDirty(true);
                    }}
                    spellCheck={false}
                    className="flex-1 w-full p-4 font-mono text-xs text-zinc-800 dark:text-zinc-200 bg-transparent focus:outline-none resize-none leading-relaxed"
                  />
                </div>
              )}
            </div>

            {/* Iterate / Refine Bar */}
            <form
              onSubmit={handleRefineMini}
              className="px-4 sm:px-6 py-3 bg-white dark:bg-[#18181B] border-t border-zinc-200 dark:border-zinc-800 flex items-center gap-2 shrink-0"
            >
              <input
                type="text"
                value={refinePrompt}
                onChange={(e) => setRefinePrompt(e.target.value)}
                placeholder="Describe a tweak or feature to add…"
                className="flex-1 min-w-0 px-3 py-2 text-xs sm:text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
              />
              <button
                type="submit"
                disabled={isRefining || !refinePrompt.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isRefining ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    Updating…
                  </>
                ) : (
                  <>
                    <Wand2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Refine Spark
                  </>
                )}
              </button>
            </form>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center p-6 text-center">
            <div className="max-w-sm space-y-3">
              <Sparkles className="w-7 h-7 text-[#1D4ED8] mx-auto" aria-hidden="true" />
              <h2 className="font-display text-base font-bold text-zinc-900 dark:text-zinc-100">
                Build your first Kova Spark
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Describe any calculator, tracker, quiz, or interactive utility and Kova builds a live sandboxed Spark app in seconds.
              </p>
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Build New Spark
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Generate New Spark Modal */}
      {createOpen && (
        <div
          ref={createDialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="build-mini-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isGenerating) setCreateOpen(false);
          }}
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-200 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                <h2
                  id="build-mini-title"
                  className="font-display text-sm font-bold text-zinc-900 dark:text-zinc-100"
                >
                  Generate Instant Kova Spark
                </h2>
              </div>
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => setCreateOpen(false)}
                aria-label="Close Spark builder"
                className="p-1 text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 rounded cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {genError && (
                <div className="flex items-start gap-2 px-3 py-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-lg text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="break-words">{genError}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="mini-prompt-input"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  What interactive Spark should Kova build?
                </label>
                <textarea
                  id="mini-prompt-input"
                  rows={3}
                  value={createPrompt}
                  onChange={(e) => setCreatePrompt(e.target.value)}
                  placeholder="Describe inputs, calculations, or interactions (e.g. an interactive study flashcard deck with spaced repetition score)..."
                  className="w-full px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                />
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  Quick ideas
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {MINI_IDEA_PROMPTS.map((idea) => (
                    <button
                      key={idea}
                      type="button"
                      disabled={isGenerating}
                      onClick={() => setCreatePrompt(idea)}
                      className="text-left px-2.5 py-2 text-xs text-zinc-700 dark:text-zinc-300 bg-zinc-50 dark:bg-zinc-900/70 hover:bg-zinc-100 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg transition-colors cursor-pointer"
                    >
                      {idea}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => setCreateOpen(false)}
                  className="px-3.5 py-2 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isGenerating || !createPrompt.trim()}
                  onClick={() => void handleGenerateMini()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      Building Spark…
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      Generate Spark
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
