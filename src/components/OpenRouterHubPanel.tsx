import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Coins,
  Cpu,
  Gift,
  KeyRound,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { formatUsdAmount } from '../lib/budgetMath';
import {
  buildOpenRouterRequestHeaders,
  getOpenRouterSessionKey,
  setOpenRouterSessionKey,
} from '../lib/llmConfigStore';
import type { LlmRuntimeConfig, OpenRouterModelInfo } from '../lib/types';

interface OpenRouterHubPanelProps {
  draft: LlmRuntimeConfig;
  onChangeDraft: (updater: (prev: LlmRuntimeConfig) => LlmRuntimeConfig) => void;
}

interface OpenRouterStatusPayload {
  configured: boolean;
  usingSessionKey: boolean;
  defaultModel: string;
  budget: {
    maxUsd: number;
    spentUsd: number;
    requests: number;
    locked: boolean;
    hardStopEnabled: boolean;
  };
  credits?: {
    configured: boolean;
    label?: string;
    limitUsd: number | null;
    usageUsd: number | null;
    limitRemainingUsd: number | null;
    isFreeTier?: boolean;
    error?: string;
  };
}

interface OpenRouterModelsResponse {
  models: OpenRouterModelInfo[];
  totalCount: number;
  filteredCount: number;
  freeCount: number;
  freeModels?: OpenRouterModelInfo[];
  ergoModels?: OpenRouterModelInfo[];
}

const QUICK_PRESETS: Array<{
  id: string;
  label: string;
  badge: string;
  free?: boolean;
}> = [
  { id: 'amazon/ergo-1.0', label: 'Amazon Ergo 1.0', badge: '1M · $1/$3' },
  { id: 'openrouter/free', label: 'Free Models Router', badge: 'Auto · $0 FREE', free: true },
  { id: 'z-ai/glm-5.3:free', label: 'GLM 5.3', badge: '1M · $0 FREE', free: true },
  { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', label: 'Nemotron 550B', badge: '1M · $0 FREE', free: true },
  { id: 'google/gemma-4-31b-it:free', label: 'Gemma 4 31B', badge: '262K · $0 FREE', free: true },
  { id: 'amazon/ergo-1.0:tee', label: 'Amazon Ergo TEE', badge: 'TEE · $0.64/$1.99' },
  { id: 'anthropic/claude-sonnet-4', label: 'Claude Sonnet 4', badge: 'Coding' },
  { id: 'openai/gpt-4.1', label: 'GPT-4.1', badge: '1M · Coding' },
];

type CatalogFilter = 'all' | 'free' | 'ergo' | 'tools';

export function OpenRouterHubPanel({ draft, onChangeDraft }: OpenRouterHubPanelProps) {
  const [models, setModels] = useState<OpenRouterModelInfo[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [freeCount, setFreeCount] = useState(0);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<CatalogFilter>('all');

  const [status, setStatus] = useState<OpenRouterStatusPayload | null>(null);
  const [loadingCredits, setLoadingCredits] = useState(false);
  const [sessionKeyInput, setSessionKeyInput] = useState(() => getOpenRouterSessionKey());

  const selectedModelId = (draft.openrouterModel || 'amazon/ergo-1.0').trim();
  const capUsd = Number.isFinite(draft.openrouterMaxUsd) ? draft.openrouterMaxUsd : 5;

  const loadStatus = async (withCredits = false, overrideKey?: string) => {
    if (withCredits) setLoadingCredits(true);
    try {
      const headers = overrideKey !== undefined
        ? (overrideKey.trim() ? { 'X-OpenRouter-Key': overrideKey.trim() } : {})
        : buildOpenRouterRequestHeaders();
      const res = await fetch(`/api/openrouter/status${withCredits ? '?credits=1' : ''}`, {
        headers,
      });
      if (res.ok) {
        const data = (await res.json()) as OpenRouterStatusPayload;
        setStatus(data);
      }
    } catch {
      // Ignore network hiccup
    } finally {
      if (withCredits) setLoadingCredits(false);
    }
  };

  const loadModels = async (forceRefresh = false) => {
    setLoadingModels(true);
    setModelsError(null);
    try {
      const res = await fetch(`/api/openrouter/models${forceRefresh ? '?refresh=1' : ''}`);
      const data = (await res.json().catch(() => ({}))) as OpenRouterModelsResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || `Failed to load OpenRouter models (${res.status}).`);
      }
      setModels(Array.isArray(data.models) ? data.models : []);
      setTotalCount(data.totalCount ?? data.models?.length ?? 0);
      setFreeCount(data.freeCount ?? 0);
    } catch (err) {
      setModelsError(err instanceof Error ? err.message : 'Unable to load OpenRouter catalog.');
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    void loadStatus(true);
    void loadModels(false);
  }, []);

  const visibleModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return models.filter((m) => {
      if (filterMode === 'free' && !m.isFree) return false;
      if (filterMode === 'ergo' && !/^amazon\/ergo/i.test(m.id)) return false;
      if (filterMode === 'tools' && !m.supportsTools) return false;
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        (m.description || '').toLowerCase().includes(q)
      );
    });
  }, [models, filterMode, searchQuery]);

  const spentUsd = status?.budget?.spentUsd ?? 0;
  const effectiveCapUsd = Math.max(0, capUsd || status?.budget?.maxUsd || 5);
  const pctUsed =
    effectiveCapUsd > 0 ? Math.min(100, Math.round((spentUsd / effectiveCapUsd) * 100)) : 100;

  return (
    <div className="space-y-4">
      {/* Status & $5 Hard Budget Cap Card */}
      <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0B0F19] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Coins className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" aria-hidden="true" />
              <span>OpenRouter Budget Guard</span>
              <span
                className={`px-1.5 py-0.5 text-[10px] font-semibold rounded-full ${
                  status?.budget?.locked
                    ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                    : status?.configured
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                }`}
              >
                {status?.budget?.locked
                  ? 'Paid Locked (:free Open)'
                  : status?.usingSessionKey
                    ? 'Session Key Ready'
                    : status?.configured
                      ? 'Server Key Connected'
                      : 'Set OPENROUTER_API_KEY'}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Tracked Kova spend stops paid models automatically at your cap.{' '}
              <strong className="text-slate-700 dark:text-slate-200">
                openrouter/free &amp; :free models remain runnable at $0.
              </strong>
            </p>
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="openrouter-cap-input"
              className="text-[11px] font-medium text-slate-600 dark:text-slate-400"
            >
              Cap (USD)
            </label>
            <input
              id="openrouter-cap-input"
              type="number"
              min={0}
              max={1000}
              step={0.5}
              value={capUsd}
              onChange={(e) => {
                const parsed = Number(e.target.value);
                onChangeDraft((prev) => ({
                  ...prev,
                  openrouterMaxUsd: Number.isFinite(parsed) && parsed >= 0 ? parsed : 5,
                }));
              }}
              className="w-20 px-2 py-1 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] font-mono">
            <span className="text-slate-700 dark:text-slate-300">
              Tracked: {formatUsdAmount(spentUsd)} / ${effectiveCapUsd.toFixed(2)} ({pctUsed}%) ·{' '}
              {status?.budget?.requests ?? 0} calls
            </span>
            {status?.credits?.configured && status.credits.limitRemainingUsd !== null && (
              <span className="text-emerald-700 dark:text-emerald-400">
                OpenRouter Key Remaining: {formatUsdAmount(status.credits.limitRemainingUsd)}
              </span>
            )}
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all ${
                pctUsed >= 90 ? 'bg-red-500' : pctUsed >= 70 ? 'bg-amber-500' : 'bg-violet-600'
              }`}
              style={{ width: `${pctUsed}%` }}
            />
          </div>
        </div>

        {/* Optional Session BYOK Override + Live Credit Check */}
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2 pt-1">
          <div className="flex items-center gap-2">
            <KeyRound className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
            <input
              type="password"
              value={sessionKeyInput}
              onChange={(e) => {
                const val = e.target.value;
                setSessionKeyInput(val);
                setOpenRouterSessionKey(val);
              }}
              placeholder="Optional session key (sk-or-v1-...) if not in .env"
              autoComplete="off"
              aria-label="Optional session OpenRouter API key"
              className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100"
            />
          </div>
          <button
            type="button"
            disabled={loadingCredits}
            onClick={() => void loadStatus(true, sessionKeyInput)}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
          >
            {loadingCredits ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            Verify Key &amp; Credits
          </button>
        </div>

        {status?.budget?.locked && (
          <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-800 dark:text-amber-200">
            <span className="inline-flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
              Paid $5 cap reached — switch to Free Models Router (`openrouter/free`) to continue at $0.
            </span>
            <button
              type="button"
              onClick={() =>
                onChangeDraft((prev) => ({ ...prev, openrouterModel: 'openrouter/free' }))
              }
              className="px-2.5 py-1 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-md cursor-pointer shrink-0"
            >
              Use openrouter/free
            </button>
          </div>
        )}
      </div>

      {/* 1-Click Presets (Ergo + Free Models Router + Coding Leaders) */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Featured Models &amp; Free Router
          </span>
          <span className="text-[11px] font-mono text-violet-600 dark:text-violet-400 truncate max-w-[260px]">
            Active: {selectedModelId}
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {QUICK_PRESETS.map((preset) => {
            const active = selectedModelId.toLowerCase() === preset.id.toLowerCase();
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() =>
                  onChangeDraft((prev) => ({ ...prev, openrouterModel: preset.id }))
                }
                className={`text-left p-2 rounded-lg border transition-colors cursor-pointer ${
                  active
                    ? 'border-violet-600 bg-violet-50/70 dark:border-violet-500 dark:bg-violet-950/35'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-[#111827]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {preset.label}
                  </span>
                  {active && <Check className="w-3 h-3 text-violet-600 dark:text-violet-400 shrink-0" />}
                </div>
                <div className="flex items-center gap-1 mt-0.5">
                  {preset.free && (
                    <Gift className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  )}
                  <span
                    className={`text-[10px] font-mono truncate ${
                      preset.free
                        ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {preset.badge}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Full Live OpenRouter Catalog Browser */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search
              className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search all ${totalCount || 470}+ OpenRouter models (ergo, free, claude, qwen, gemma)...`}
              aria-label="Search OpenRouter model catalog"
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
            />
          </div>

          <button
            type="button"
            disabled={loadingModels}
            onClick={() => void loadModels(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
          >
            {loadingModels ? (
              <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-3 h-3" aria-hidden="true" />
            )}
            Sync Catalog
          </button>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: `All (${totalCount || models.length})` },
              { id: 'free', label: `Free Models (${freeCount})` },
              { id: 'ergo', label: 'Amazon Ergo' },
              { id: 'tools', label: 'Tool-Calling Ready' },
            ] as Array<{ id: CatalogFilter; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterMode(tab.id)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-full border transition-colors cursor-pointer ${
                filterMode === tab.id
                  ? 'border-violet-600 bg-violet-600 text-white'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {modelsError && (
          <div className="p-2.5 rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
            {modelsError}
          </div>
        )}

        {/* Model List */}
        <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80 bg-white dark:bg-[#0B0F19]">
          {visibleModels.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
              {loadingModels
                ? 'Loading OpenRouter catalog…'
                : 'No models matched your filter. You can still enter any custom OpenRouter model slug below.'}
            </div>
          ) : (
            visibleModels.slice(0, 120).map((m) => {
              const isSelected = selectedModelId.toLowerCase() === m.id.toLowerCase();
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() =>
                    onChangeDraft((prev) => ({ ...prev, openrouterModel: m.id }))
                  }
                  className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-violet-50/80 dark:bg-violet-950/35'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Cpu className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {m.name}
                      </span>
                      <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        {m.id}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {m.supportsTools && (
                      <span
                        title="Native OpenRouter tool calling supported"
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                      >
                        <Wrench className="w-2.5 h-2.5" aria-hidden="true" />
                        Tools
                      </span>
                    )}
                    {m.supportsReasoning && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300">
                        <Sparkles className="w-2.5 h-2.5" aria-hidden="true" />
                        Reason
                      </span>
                    )}
                    <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                      {Math.round(m.contextLength / 1000)}K
                    </span>
                    {m.isFree ? (
                      <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">
                        $0 FREE
                      </span>
                    ) : (
                      <span className="text-[10px] font-mono text-slate-600 dark:text-slate-300">
                        ${m.promptUsdPer1M}/${m.completionUsdPer1M}
                      </span>
                    )}
                    {isSelected && (
                      <Check className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Manual custom model slug override */}
        <div>
          <label
            htmlFor="openrouter-custom-model-input"
            className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
          >
            Selected OpenRouter Model Slug (or type any OpenRouter ID, e.g. <code>openrouter/free</code>)
          </label>
          <input
            id="openrouter-custom-model-input"
            type="text"
            value={draft.openrouterModel || ''}
            onChange={(e) =>
              onChangeDraft((prev) => ({ ...prev, openrouterModel: e.target.value }))
            }
            placeholder="amazon/ergo-1.0 or openrouter/free"
            className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
          />
        </div>
      </div>
    </div>
  );
}
