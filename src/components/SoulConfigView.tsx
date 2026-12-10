import { useEffect, useState } from 'react';
import { Check, Download, FileCode2, Save } from 'lucide-react';
import type { AgentSoul, AutonomyMode, ThinkingDepth } from '../lib/types';

interface SoulConfigViewProps {
  soul: AgentSoul;
  onSaveSoul: (updates: Partial<Omit<AgentSoul, 'id' | 'createdAt' | 'updatedAt'>>) => void;
  onExportWorkspaceJson: () => void;
}

const AUTONOMY_MODES: Array<{ value: AutonomyMode; label: string; summary: string }> = [
  {
    value: 'supervised',
    label: 'Supervised',
    summary: 'Prioritizes concise plans and asks before major structural changes.',
  },
  {
    value: 'balanced',
    label: 'Balanced',
    summary: 'Autonomously runs search, compute, and artifacts while logging transparent traces.',
  },
  {
    value: 'autonomous',
    label: 'Autonomous',
    summary: 'Proactively stores durable memories, forges reusable skills, and delivers full specs.',
  },
];

export function SoulConfigView({
  soul,
  onSaveSoul,
  onExportWorkspaceJson,
}: SoulConfigViewProps) {
  const [agentName, setAgentName] = useState(soul.agentName);
  const [roleTitle, setRoleTitle] = useState(soul.roleTitle);
  const [soulMarkdown, setSoulMarkdown] = useState(soul.soulMarkdown);
  const [autonomyMode, setAutonomyMode] = useState<AutonomyMode>(soul.autonomyMode);
  const [defaultThinkingLevel, setDefaultThinkingLevel] = useState<ThinkingDepth>(
    soul.defaultThinkingLevel,
  );
  const [enableWebSearch, setEnableWebSearch] = useState(soul.enableWebSearch);
  const [autoSaveMemories, setAutoSaveMemories] = useState(soul.autoSaveMemories);
  const [savedNotice, setSavedNotice] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    setAgentName(soul.agentName);
    setRoleTitle(soul.roleTitle);
    setSoulMarkdown(soul.soulMarkdown);
    setAutonomyMode(soul.autonomyMode);
    setDefaultThinkingLevel(soul.defaultThinkingLevel);
    setEnableWebSearch(soul.enableWebSearch);
    setAutoSaveMemories(soul.autoSaveMemories);
  }, [soul]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!agentName.trim() || !roleTitle.trim() || !soulMarkdown.trim()) {
      setValidationError('Agent name, role title, and SOUL.md instructions are required.');
      return;
    }
    setValidationError(null);
    onSaveSoul({
      agentName: agentName.trim(),
      roleTitle: roleTitle.trim(),
      soulMarkdown: soulMarkdown.trim(),
      autonomyMode,
      defaultThinkingLevel,
      enableWebSearch,
      autoSaveMemories,
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2200);
  };

  const handleDownloadSoulMd = () => {
    const blob = new Blob([soulMarkdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'SOUL.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Soul & Identity
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Configure Kova’s core persona, operating principles, default reasoning posture, and portable repository exports.
          </p>
        </div>

        <form onSubmit={handleSave} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Identity & SOUL.md */}
          <div className="lg:col-span-8 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            {validationError && (
              <p
                role="alert"
                className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2"
              >
                {validationError}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="soul-agent-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Agent Name
                </label>
                <input
                  id="soul-agent-name"
                  type="text"
                  value={agentName}
                  onChange={(e) => setAgentName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
              <div>
                <label
                  htmlFor="soul-role-title"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Primary Role
                </label>
                <input
                  id="soul-role-title"
                  type="text"
                  value={roleTitle}
                  onChange={(e) => setRoleTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="soul-markdown"
                  className="text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Core Constitution (SOUL.md)
                </label>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {soulMarkdown.length.toLocaleString('en-US')} / 12,000 chars
                </span>
              </div>
              <textarea
                id="soul-markdown"
                rows={14}
                value={soulMarkdown}
                onChange={(e) => setSoulMarkdown(e.target.value)}
                className="w-full px-3.5 py-3 text-sm font-mono leading-relaxed bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Changes take effect immediately on the next mission turn.
              </span>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {savedNotice ? (
                  <>
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    Saved
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    Save Identity
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Right Column: Autonomy & Git Export */}
          <div className="lg:col-span-4 space-y-6">
            <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Autonomy & Runtime Policy
              </h2>

              <div className="space-y-2">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Autonomy Mode
                </span>
                <div className="space-y-2">
                  {AUTONOMY_MODES.map((mode) => (
                    <button
                      key={mode.value}
                      type="button"
                      onClick={() => setAutonomyMode(mode.value)}
                      className={`w-full text-left px-3.5 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                        autonomyMode === mode.value
                          ? 'border-[#1D4ED8] bg-[#1D4ED8]/5 dark:border-[#3B82F6] dark:bg-[#3B82F6]/10'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {mode.label}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                        {mode.summary}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="default-thinking"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Default Reasoning Depth
                </label>
                <select
                  id="default-thinking"
                  value={defaultThinkingLevel}
                  onChange={(e) => setDefaultThinkingLevel(e.target.value as ThinkingDepth)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                >
                  <option value="LOW">Fast (LOW)</option>
                  <option value="MEDIUM">Balanced (MEDIUM)</option>
                  <option value="HIGH">Deep (HIGH)</option>
                  <option value="XHIGH">Max Agentic Depth (XHIGH)</option>
                </select>
              </div>

              <div className="space-y-3 pt-1">
                <label className="flex items-start justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                      Live Web Grounding
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Enable Google Search and URL Context by default.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={enableWebSearch}
                    onChange={(e) => setEnableWebSearch(e.target.checked)}
                    className="mt-1 h-4 w-4 accent-[#1D4ED8]"
                  />
                </label>

                <label className="flex items-start justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                      Auto-Save Durable Memories
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Let Kova store new preferences and decisions via memory_store.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={autoSaveMemories}
                    onChange={(e) => setAutoSaveMemories(e.target.checked)}
                    className="mt-1 h-4 w-4 accent-[#1D4ED8]"
                  />
                </label>
              </div>
            </section>

            <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Portable Repository Export
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Download your agent’s complete memory vault, skills registry, automations, and identity for version control.
              </p>
              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  onClick={onExportWorkspaceJson}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Download kova-workspace.json
                </button>
                <button
                  type="button"
                  onClick={handleDownloadSoulMd}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Download SOUL.md
                </button>
              </div>
            </section>
          </div>
        </form>
      </div>
    </div>
  );
}
