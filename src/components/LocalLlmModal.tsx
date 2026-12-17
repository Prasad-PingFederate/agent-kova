import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  Cloud,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  Radar,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import {
  getCloudOpenSessionKey,
  getLocalAuthToken,
  saveLlmRuntimeConfig,
  setCloudOpenSessionKey,
  setLocalAuthToken,
} from '../lib/llmConfigStore';
import {
  CLOUD_OPEN_PROVIDERS,
  CURATED_NVIDIA_AND_FREE_MODELS,
  detectCloudProviderFromApiKey,
  getCloudOpenProviderSpec,
  getDefaultCloudModel,
  mapHfModelToNvidiaNimId,
  mergeAndRankCloudModels,
  validateCloudModelId,
  type CuratedCloudModel,
} from '../lib/cloudOpenModels';
import {
  discoverCloudOpenModels,
  fetchCloudOpenStatus,
  type CloudOpenStatusResponse,
} from '../lib/cloudOpenClient';
import {
  buildConnectionTroubleshootingGuide,
  detectBrowserEnvironment,
  getAlternateLoopbackUrl,
  getModelDownloadInfo,
  getProviderPreset,
  LOCAL_LLM_PROVIDERS,
  selectBestInstalledModel,
  validateLocalLlmBaseUrl,
  type LocalConnectionDiagnosisKind,
} from '../lib/localLlm';
import {
  autoDetectLocalEngines,
  discoverLocalModels,
  pullOllamaModel,
  type LocalDiscoveryResult,
  type OllamaPullProgress,
} from '../lib/localLlmClient';
import { buildWindowsFixOllamaCorsCmd } from '../lib/windowsDesktopKit';
import type {
  CloudOpenProviderId,
  LlmRuntimeConfig,
  LocalLlmProviderId,
} from '../lib/types';
import { ErgoSetupPanel } from './ErgoSetupPanel';

interface LocalLlmModalProps {
  open: boolean;
  config: LlmRuntimeConfig;
  onClose: () => void;
  onSaveConfig: (next: LlmRuntimeConfig) => void;
}

const CONTEXT_OPTIONS = [
  { value: 8192, label: '8K (7B–8B fast)' },
  { value: 16384, label: '16K (Balanced)' },
  { value: 32768, label: '32K (Coding default)' },
  { value: 65536, label: '64K (Large repo)' },
  { value: 131072, label: '128K (Long context)' },
  { value: 262144, label: '256K (Extended Ergo)' },
  { value: 1048576, label: '1M (Ergo Full Context)' },
];

export function LocalLlmModal({ open, config, onClose, onSaveConfig }: LocalLlmModalProps) {
  const [draft, setDraft] = useState<LlmRuntimeConfig>(config);
  const [authToken, setAuthToken] = useState<string>(() => getLocalAuthToken());
  const [scanning, setScanning] = useState(false);
  const [autoDetecting, setAutoDetecting] = useState(false);
  const [autoResults, setAutoResults] = useState<LocalDiscoveryResult[] | null>(null);
  const [probeStatus, setProbeStatus] = useState<{
    ok: boolean;
    message: string;
    latencyMs?: number;
    diagnosisKind?: LocalConnectionDiagnosisKind;
    localNetworkPermission?: 'granted' | 'prompt' | 'denied' | 'unsupported';
  } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [downloadedFixer, setDownloadedFixer] = useState(false);
  const [showCorsHelp, setShowCorsHelp] = useState(false);
  const [pullingModel, setPullingModel] = useState(false);
  const [pullProgress, setPullProgress] = useState<OllamaPullProgress | null>(null);
  const pullAbortRef = useRef<AbortController | null>(null);
  const autoScannedOnOpenRef = useRef(false);

  // Cloud Open-Weights (Hugging Face Inference Router / NVIDIA NIM / OpenRouter Free / Groq)
  const [cloudSessionKey, setCloudSessionKeyState] = useState<string>(() =>
    getCloudOpenSessionKey(),
  );
  const [cloudStatus, setCloudStatus] = useState<CloudOpenStatusResponse | null>(null);
  const [cloudDiscoveredModels, setCloudDiscoveredModels] = useState<CuratedCloudModel[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [cloudLiveCount, setCloudLiveCount] = useState<number | null>(null);
  const [cloudSearch, setCloudSearch] = useState('');
  const [nvidiaOnly, setNvidiaOnly] = useState(true);
  const cloudSessionKeyRef = useRef(cloudSessionKey);
  cloudSessionKeyRef.current = cloudSessionKey;

  const loadCloudModels = useCallback(
    async (provider: CloudOpenProviderId, queryText = '', keyOverride?: string) => {
      setCloudLoading(true);
      setCloudError(null);
      try {
        const res = await discoverCloudOpenModels({
          provider,
          search: queryText.trim() || undefined,
          sessionApiKey: keyOverride ?? cloudSessionKeyRef.current,
        });
        setCloudDiscoveredModels(res.models);
        setCloudLiveCount(res.liveDiscoveredCount);
      } catch (err) {
        setCloudError(err instanceof Error ? err.message : 'Unable to fetch live model list.');
      } finally {
        setCloudLoading(false);
      }
    },
    [],
  );

  const runProviderScan = async (
    providerId: LocalLlmProviderId,
    targetUrl: string,
    token: string,
    currentModel: string,
  ) => {
    setScanning(true);
    setProbeStatus(null);
    const res = await discoverLocalModels({
      provider: providerId,
      baseUrl: targetUrl,
      authToken: token,
    });
    setScanning(false);

    const targetPreset = getProviderPreset(providerId);
    if (res.ok) {
      const nextModel =
        res.models.length > 0
          ? selectBestInstalledModel(currentModel, res.models)
          : currentModel;
      setDraft((prev) => ({
        ...prev,
        baseUrl: res.baseUrl,
        model: nextModel,
        discoveredModels: res.models,
        lastConnectedAt: new Date().toISOString(),
      }));
      const switchedNote = res.autoSwitchedFromUrl
        ? ` Auto-switched to ${res.baseUrl} for IPv4 compatibility.`
        : '';
      const proxyNote = res.usedLocalProxy ? ' Connected via local zero-CORS bridge.' : '';
      setProbeStatus({
        ok: true,
        latencyMs: res.latencyMs,
        message:
          res.models.length > 0
            ? `Connected to ${targetPreset.name} (${res.latencyMs}ms) · Found ${res.models.length} local model${res.models.length === 1 ? '' : 's'}.${switchedNote}${proxyNote}`
            : `Connected to ${targetPreset.name} (${res.latencyMs}ms), but no models are currently pulled/loaded.${switchedNote}${proxyNote}`,
      });
    } else {
      setShowCorsHelp(true);
      setProbeStatus({
        ok: false,
        message: res.error || 'Could not reach local LLM server.',
        diagnosisKind: res.diagnosisKind ?? 'server_offline',
        localNetworkPermission: res.localNetworkPermission,
      });
    }
  };

  useEffect(() => {
    if (open) {
      const token = getLocalAuthToken();
      const cloudKey = getCloudOpenSessionKey();
      const detectedKeyProvider = detectCloudProviderFromApiKey(cloudKey);
      const initialProvider: CloudOpenProviderId =
        detectedKeyProvider ?? config.cloudProvider ?? 'nvidia';
      const initialModel =
        detectedKeyProvider && detectedKeyProvider !== config.cloudProvider
          ? detectedKeyProvider === 'nvidia'
            ? mapHfModelToNvidiaNimId(config.cloudModel ?? '')
            : getDefaultCloudModel(detectedKeyProvider)
          : config.cloudModel || getDefaultCloudModel(initialProvider);

      setDraft({
        ...config,
        cloudProvider: initialProvider,
        cloudModel: initialModel,
        cloudRoutingPreference: config.cloudRoutingPreference ?? 'default',
      });
      setAuthToken(token);
      setCloudSessionKeyState(cloudKey);
      setProbeStatus(null);
      setCloudError(null);
      setPullProgress(null);
      setDownloadedFixer(false);

      void fetchCloudOpenStatus()
        .then((status) => {
          setCloudStatus(status);
          // If the active provider has no server key & no session key, automatically switch
          // to a configured server provider (preferring NVIDIA NIM when NVIDIA_API_KEY is set).
          if (
            !cloudKey.trim() &&
            !status.configuredMap[initialProvider] &&
            status.configuredMap[status.defaultProvider]
          ) {
            const nextProvider = status.defaultProvider;
            const nextModel =
              nextProvider === 'nvidia'
                ? mapHfModelToNvidiaNimId(initialModel)
                : getDefaultCloudModel(nextProvider);
            setDraft((prev) => ({
              ...prev,
              cloudProvider: nextProvider,
              cloudModel: nextModel,
            }));
            setNvidiaOnly(nextProvider !== 'groq');
            if (config.engine === 'cloud_open') {
              void loadCloudModels(nextProvider, '', cloudKey);
            }
          }
        })
        .catch(() => {
          // Non-fatal if status check unavailable
        });

      if (config.engine === 'cloud_open') {
        void loadCloudModels(initialProvider, '', cloudKey);
      } else if (config.engine === 'local_llm' && !autoScannedOnOpenRef.current) {
        autoScannedOnOpenRef.current = true;
        void runProviderScan(config.provider, config.baseUrl, token, config.model);
      }
    } else {
      autoScannedOnOpenRef.current = false;
      pullAbortRef.current?.abort();
      pullAbortRef.current = null;
      setPullingModel(false);
    }
  }, [open, config, loadCloudModels]);

  // Auto re-scan when returning to this browser tab after running Fix-Ollama-For-Kova.cmd
  useEffect(() => {
    if (!open || draft.engine !== 'local_llm' || !probeStatus || probeStatus.ok) return;
    const handleFocus = () => {
      if (!scanning) {
        void runProviderScan(draft.provider, draft.baseUrl, authToken, draft.model);
      }
    };
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [open, draft.engine, draft.provider, draft.baseUrl, draft.model, authToken, probeStatus, scanning]);

  const activeCloudProvider: CloudOpenProviderId = draft.cloudProvider ?? 'nvidia';
  const activeCloudSpec = getCloudOpenProviderSpec(activeCloudProvider);

  const visibleCloudModels = useMemo(() => {
    return mergeAndRankCloudModels(
      activeCloudProvider,
      CURATED_NVIDIA_AND_FREE_MODELS,
      cloudDiscoveredModels,
      {
        search: cloudSearch,
        nvidiaOnly: activeCloudProvider === 'groq' ? false : nvidiaOnly,
      },
    );
  }, [activeCloudProvider, cloudDiscoveredModels, cloudSearch, nvidiaOnly]);

  if (!open) return null;

  const preset = getProviderPreset(draft.provider);
  const activeModelInfo = getModelDownloadInfo(draft.provider, draft.model);
  const browserEnv = detectBrowserEnvironment();
  const alternateLoopbackUrl = getAlternateLoopbackUrl(draft.baseUrl);
  const activeGuide =
    probeStatus && !probeStatus.ok
      ? buildConnectionTroubleshootingGuide({
          provider: draft.provider,
          baseUrl: draft.baseUrl,
          kind: probeStatus.diagnosisKind ?? 'server_offline',
          env: browserEnv,
        })
      : null;

  const handleSelectProvider = (providerId: LocalLlmProviderId) => {
    const nextPreset = getProviderPreset(providerId);
    setDraft((prev) => ({
      ...prev,
      engine: 'local_llm',
      provider: providerId,
      baseUrl: nextPreset.defaultBaseUrl,
      model: nextPreset.recommendedModels[0] ?? prev.model,
    }));
    setProbeStatus(null);
  };

  const handleScanCurrentProvider = async (overrideBaseUrl?: string) => {
    const targetUrl = overrideBaseUrl ?? draft.baseUrl;
    if (overrideBaseUrl) {
      setDraft((prev) => ({ ...prev, baseUrl: overrideBaseUrl }));
    }
    await runProviderScan(draft.provider, targetUrl, authToken, draft.model);
  };

  const handleDownloadFixOllamaCmd = () => {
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
    setDownloadedFixer(true);
    setTimeout(() => setDownloadedFixer(false), 3500);
  };

  const handleAutoDetectAll = async () => {
    setAutoDetecting(true);
    setProbeStatus(null);
    const results = await autoDetectLocalEngines();
    setAutoDetecting(false);
    setAutoResults(results);

    const firstLive = results.find((r) => r.ok && r.models.length > 0) ?? results.find((r) => r.ok);
    if (firstLive) {
      const livePreset = getProviderPreset(firstLive.provider);
      setDraft((prev) => ({
        ...prev,
        engine: 'local_llm',
        provider: firstLive.provider,
        baseUrl: firstLive.baseUrl,
        model: firstLive.models[0]?.id ?? prev.model,
        discoveredModels: firstLive.models,
        lastConnectedAt: new Date().toISOString(),
      }));
      setProbeStatus({
        ok: true,
        latencyMs: firstLive.latencyMs,
        message: `Auto-detected ${livePreset.name} at ${firstLive.baseUrl} (${firstLive.models.length} models ready).`,
      });
    } else {
      const corsHit = results.find((r) => r.diagnosisKind === 'cors_blocked');
      const primaryDiagnosis =
        corsHit?.diagnosisKind ?? results[0]?.diagnosisKind ?? 'server_offline';
      setShowCorsHelp(true);
      setProbeStatus({
        ok: false,
        diagnosisKind: primaryDiagnosis,
        message:
          corsHit
            ? `${getProviderPreset(corsHit.provider).name} IS running on your PC, but blocked browser access (CORS). Run the 1-click fixer below and click Scan Models.`
            : 'No local LLM ports responded directly (11434, 1234, 8080, 8000, 1337, 4000). Follow the step-by-step fix below.',
      });
    }
  };

  const handleCopyCommand = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedCmd(key);
    setTimeout(() => setCopiedCmd(null), 1800);
  };

  const handlePullOllamaModel = async (targetModel?: string) => {
    const modelToPull = (targetModel ?? draft.model).trim();
    if (!modelToPull) {
      setProbeStatus({ ok: false, message: 'Enter or select a model name to pull.' });
      return;
    }
    pullAbortRef.current?.abort();
    const controller = new AbortController();
    pullAbortRef.current = controller;
    setPullingModel(true);
    setPullProgress({ status: `Requesting ${modelToPull}…` });
    setProbeStatus(null);

    const res = await pullOllamaModel({
      baseUrl: draft.baseUrl,
      model: modelToPull,
      authToken,
      signal: controller.signal,
      onProgress: (p) => setPullProgress(p),
    });

    setPullingModel(false);
    pullAbortRef.current = null;

    if (res.ok) {
      setPullProgress({ status: 'Download complete', percent: 100 });
      setProbeStatus({ ok: true, message: res.message });
      await handleScanCurrentProvider();
    } else {
      setPullProgress(null);
      setShowCorsHelp(true);
      setProbeStatus({ ok: false, message: res.message });
    }
  };

  const handleSelectCloudProvider = (providerId: CloudOpenProviderId) => {
    const defaultModel = getDefaultCloudModel(providerId);
    setDraft((prev) => ({
      ...prev,
      engine: 'cloud_open',
      cloudProvider: providerId,
      cloudModel: defaultModel,
    }));
    setNvidiaOnly(providerId !== 'groq');
    setCloudError(null);
    void loadCloudModels(providerId, cloudSearch);
  };

  const handleSave = () => {
    if (draft.engine === 'cloud_open') {
      const provider = draft.cloudProvider ?? 'nvidia';
      const checked = validateCloudModelId(
        draft.cloudModel || getDefaultCloudModel(provider),
      );
      if (!checked.ok) {
        setCloudError(checked.error);
        return;
      }
      setCloudOpenSessionKey(cloudSessionKey);
      const finalized: LlmRuntimeConfig = {
        ...draft,
        engine: 'cloud_open',
        cloudProvider: provider,
        cloudModel: checked.model,
        cloudRoutingPreference: draft.cloudRoutingPreference ?? 'default',
      };
      saveLlmRuntimeConfig(finalized);
      onSaveConfig(finalized);
      onClose();
      return;
    }

    if (draft.engine === 'local_llm') {
      const check = validateLocalLlmBaseUrl(draft.baseUrl);
      if (!check.ok) {
        setProbeStatus({ ok: false, message: check.error });
        return;
      }
      if (!draft.model.trim()) {
        setProbeStatus({ ok: false, message: 'Select or type a local model name first.' });
        return;
      }
      setLocalAuthToken(authToken);
      const finalized: LlmRuntimeConfig = {
        ...draft,
        baseUrl: check.url,
        model: draft.model.trim(),
      };
      saveLlmRuntimeConfig(finalized);
      onSaveConfig(finalized);
      onClose();
      return;
    }

    saveLlmRuntimeConfig(draft);
    onSaveConfig(draft);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Model Engine & Local LLM Hub"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#3B82F6]/15 dark:text-[#60A5FA] flex items-center justify-center shrink-0">
              <Cpu className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Model Engine Hub
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Switch between Gemini 4 Cloud, Hugging Face &amp; NVIDIA Nemotron Free Cloud, or Local LLMs.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close model engine modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Primary Engine Mode Switch (3 clear options) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => setDraft((prev) => ({ ...prev, engine: 'cloud_gemini' }))}
              className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                draft.engine === 'cloud_gemini'
                  ? 'border-[#1D4ED8] bg-[#1D4ED8]/5 dark:border-[#3B82F6] dark:bg-[#3B82F6]/10'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <Cloud className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                  Kova Cloud (Gemini 4)
                </span>
                {draft.engine === 'cloud_gemini' && (
                  <span className="text-[10px] font-semibold text-[#1D4ED8] dark:text-[#60A5FA]">
                    Active
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Managed Gemini tools, Google Search &amp; deep reasoning.
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                const currentProv = draft.cloudProvider ?? 'nvidia';
                const detectedKeyProv = detectCloudProviderFromApiKey(cloudSessionKey);
                const preferredServerProv =
                  cloudStatus?.defaultProvider && cloudStatus.configuredMap[cloudStatus.defaultProvider]
                    ? cloudStatus.defaultProvider
                    : 'nvidia';
                const provider: CloudOpenProviderId =
                  detectedKeyProv ??
                  (cloudStatus?.configuredMap[currentProv] ? currentProv : preferredServerProv);
                const nextModel =
                  provider !== currentProv || !draft.cloudModel
                    ? provider === 'nvidia' && draft.cloudModel
                      ? mapHfModelToNvidiaNimId(draft.cloudModel)
                      : getDefaultCloudModel(provider)
                    : draft.cloudModel;
                setDraft((prev) => ({
                  ...prev,
                  engine: 'cloud_open',
                  cloudProvider: provider,
                  cloudModel: nextModel,
                }));
                setNvidiaOnly(provider !== 'groq');
                if (provider !== currentProv || (cloudDiscoveredModels.length === 0 && !cloudLoading)) {
                  void loadCloudModels(provider, cloudSearch);
                }
              }}
              className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                draft.engine === 'cloud_open'
                  ? 'border-indigo-600 bg-indigo-50/60 dark:border-indigo-400 dark:bg-indigo-950/30'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                  NVIDIA &amp; HF Free
                </span>
                {draft.engine === 'cloud_open' ? (
                  <span className="text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
                    Active
                  </span>
                ) : cloudStatus?.configuredMap.nvidia ||
                  cloudStatus?.configuredMap.huggingface ||
                  cloudStatus?.configuredMap.openrouter ||
                  cloudStatus?.configuredMap.groq ? (
                  <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                    Key Ready
                  </span>
                ) : null}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Nemotron 3.5 / v3 via <span className="font-mono">NVIDIA_API_KEY</span>, <span className="font-mono">HF_TOKEN</span> &amp; OpenRouter <span className="font-mono">:free</span>.
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                const alreadyLocal = draft.engine === 'local_llm';
                setDraft((prev) => ({ ...prev, engine: 'local_llm' }));
                if (!alreadyLocal && !scanning) {
                  void runProviderScan(draft.provider, draft.baseUrl, authToken, draft.model);
                }
              }}
              className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                draft.engine === 'local_llm'
                  ? 'border-emerald-600 bg-emerald-50/70 dark:border-emerald-500 dark:bg-emerald-950/30'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <Server className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  Local LLM (Your PC)
                </span>
                {draft.engine === 'local_llm' && (
                  <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                    Active
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Direct localhost Ollama / LM Studio / vLLM / Ergo runtime.
              </p>
            </button>
          </div>

          {/* Cloud Open-Weights (Hugging Face & NVIDIA NIM) Section */}
          {draft.engine === 'cloud_open' && (
            <div className="space-y-4">
              {/* Cloud Provider Cards */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Select Cloud Provider Route
                  </span>
                  <a
                    href={activeCloudSpec.catalogUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                  >
                    Browse {activeCloudSpec.shortName} Catalog
                    <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                  </a>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {CLOUD_OPEN_PROVIDERS.map((prov) => {
                    const selected = activeCloudProvider === prov.id;
                    const configured = Boolean(cloudStatus?.configuredMap[prov.id]) || Boolean(cloudSessionKey.trim());
                    return (
                      <button
                        key={prov.id}
                        type="button"
                        onClick={() => handleSelectCloudProvider(prov.id)}
                        className={`px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                          selected
                            ? 'border-indigo-600 bg-indigo-50/70 text-indigo-800 dark:border-indigo-400 dark:bg-indigo-950/40 dark:text-indigo-200'
                            : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-xs font-semibold truncate">{prov.shortName}</span>
                          <span
                            className={`shrink-0 text-[9px] font-mono px-1.5 py-0.5 rounded ${
                              cloudStatus?.configuredMap[prov.id]
                                ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {cloudStatus?.configuredMap[prov.id]
                              ? 'Server ✓'
                              : configured
                                ? 'Session'
                                : prov.id === 'openrouter'
                                  ? 'Free'
                                  : prov.id === 'nvidia'
                                    ? 'NIM'
                                    : prov.id === 'huggingface'
                                      ? 'HF'
                                      : 'Groq'}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {prov.envVar}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-2 rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 flex-1 min-w-[220px]">
                    {activeCloudSpec.freeTierHint}
                  </p>
                  <a
                    href={activeCloudSpec.keySetupUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-500 shrink-0"
                  >
                    <KeyRound className="w-3 h-3" aria-hidden="true" />
                    Token Settings
                    <ExternalLink className="w-2.5 h-2.5 opacity-75" aria-hidden="true" />
                  </a>
                </div>

                {cloudStatus && !cloudStatus.configuredMap[activeCloudProvider] && !cloudSessionKey.trim() && (
                  <div className="mt-2 rounded-lg bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 px-3 py-2 flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <p className="text-[11px] text-amber-900 dark:text-amber-200 leading-snug">
                      <strong>{activeCloudSpec.envVar}</strong> is not set on this server runtime yet. For live Vercel deployments, add{' '}
                      <span className="font-mono font-semibold">{activeCloudSpec.envVar}</span> in{' '}
                      <strong>Vercel → Settings → Environment Variables</strong> (GitHub Actions secrets do not reach the live app), or paste your key in <strong>Session Key</strong> below right now.
                    </p>
                  </div>
                )}
              </div>

              {/* Active Model Input + Routing + Optional Memory-Only Fallback Token */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                <div className="sm:col-span-6">
                  <label
                    htmlFor="cloud-open-model-id"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1 truncate"
                  >
                    Active NVIDIA / Open Model ID
                  </label>
                  <input
                    id="cloud-open-model-id"
                    type="text"
                    value={draft.cloudModel ?? ''}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, cloudModel: e.target.value }))
                    }
                    placeholder={activeCloudSpec.defaultModel}
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                {activeCloudProvider === 'huggingface' && (
                  <div className="sm:col-span-3">
                    <label
                      htmlFor="hf-routing-mode"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1 truncate"
                    >
                      HF Router Mode
                    </label>
                    <select
                      id="hf-routing-mode"
                      value={draft.cloudRoutingPreference ?? 'default'}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          cloudRoutingPreference: e.target.value as LlmRuntimeConfig['cloudRoutingPreference'],
                        }))
                      }
                      className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                    >
                      <option value="default">Auto Provider</option>
                      <option value="fastest">:fastest</option>
                      <option value="cheapest">:cheapest</option>
                    </select>
                  </div>
                )}

                <div className={activeCloudProvider === 'huggingface' ? 'sm:col-span-3' : 'sm:col-span-6'}>
                  <label
                    htmlFor="cloud-session-key"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1 truncate"
                  >
                    Session Key (Optional)
                  </label>
                  <input
                    id="cloud-session-key"
                    type="password"
                    value={cloudSessionKey}
                    onChange={(e) => {
                      const val = e.target.value;
                      cloudSessionKeyRef.current = val;
                      setCloudSessionKeyState(val);
                      const detected = detectCloudProviderFromApiKey(val);
                      if (detected && detected !== activeCloudProvider) {
                        const mappedModel =
                          detected === 'nvidia'
                            ? mapHfModelToNvidiaNimId(draft.cloudModel ?? '')
                            : getDefaultCloudModel(detected);
                        setDraft((prev) => ({
                          ...prev,
                          engine: 'cloud_open',
                          cloudProvider: detected,
                          cloudModel: mappedModel,
                        }));
                        setNvidiaOnly(detected !== 'groq');
                        setCloudError(null);
                        void loadCloudModels(detected, cloudSearch, val);
                      }
                    }}
                    placeholder={
                      cloudStatus?.configuredMap[activeCloudProvider]
                        ? `Using server ${activeCloudSpec.envVar}`
                        : `Paste ${activeCloudSpec.envVar} (RAM only)`
                    }
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              {cloudError && (
                <div
                  role="alert"
                  className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2"
                >
                  {cloudError}
                </div>
              )}

              {/* Search, NVIDIA Filter & Live Sync */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search
                      className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={cloudSearch}
                      onChange={(e) => setCloudSearch(e.target.value)}
                      placeholder="Search NVIDIA Nemotron 3.5, v3, Llama, Qwen…"
                      aria-label="Filter NVIDIA and free cloud models"
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  {activeCloudProvider !== 'groq' && (
                    <button
                      type="button"
                      onClick={() => setNvidiaOnly((v) => !v)}
                      className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border transition-colors cursor-pointer ${
                        nvidiaOnly
                          ? 'border-emerald-600 bg-emerald-600/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      NVIDIA Only
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={cloudLoading}
                    onClick={() => void loadCloudModels(activeCloudProvider, cloudSearch)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 disabled:opacity-50 cursor-pointer"
                  >
                    {cloudLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    Sync Live NVIDIA Catalog
                  </button>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>
                    Showing {visibleCloudModels.length} model{visibleCloudModels.length === 1 ? '' : 's'} for{' '}
                    <strong className="text-slate-700 dark:text-slate-200">{activeCloudSpec.shortName}</strong>
                    {cloudLiveCount !== null && cloudLiveCount > 0 ? ` (${cloudLiveCount} synced live)` : ''}
                  </span>
                  <span>Click any model to select</span>
                </div>

                <div className="max-h-60 overflow-y-auto pr-1 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {visibleCloudModels.map((item) => {
                    const isSelected = (draft.cloudModel ?? '').trim() === item.id;
                    return (
                      <button
                        key={`${item.provider}-${item.id}`}
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            engine: 'cloud_open',
                            cloudProvider: item.provider,
                            cloudModel: item.id,
                          }))
                        }
                        className={`text-left p-2.5 rounded-xl border transition-colors cursor-pointer space-y-1 ${
                          isSelected
                            ? 'border-indigo-600 bg-indigo-50/70 dark:border-indigo-400 dark:bg-indigo-950/35'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span
                            className={`text-xs font-semibold truncate ${
                              isSelected
                                ? 'text-indigo-700 dark:text-indigo-200'
                                : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {item.name}
                          </span>
                          <span
                            className={`shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded ${
                              item.inferenceReady && item.supportsChat
                                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {item.badge}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-[#1D4ED8] dark:text-[#60A5FA] truncate">
                          {item.id}
                        </div>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 line-clamp-2">
                          {item.description}
                          {!item.supportsChat ? ' (Retrieval/embedding endpoint only)' : ''}
                        </p>
                      </button>
                    );
                  })}
                  {visibleCloudModels.length === 0 && (
                    <div className="col-span-full text-center py-6 text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                      No models match "{cloudSearch}". Clear search or paste any NVIDIA repo ID above.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Local LLM Configuration Section */}
          {draft.engine === 'local_llm' && (
            <div className="space-y-4">
              {/* Auto-detect bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800">
                <div className="text-xs text-slate-700 dark:text-slate-300 min-w-0">
                  <div className="font-semibold">Auto-Detect Local Runtimes</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Scans Ollama, LM Studio, llama.cpp, vLLM, Jan &amp; Ergo Bridge on localhost
                  </div>
                </div>
                <button
                  type="button"
                  disabled={autoDetecting}
                  onClick={() => void handleAutoDetectAll()}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                >
                  {autoDetecting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Radar className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {autoDetecting ? 'Scanning…' : 'Auto-Detect'}
                </button>
              </div>

              {autoResults && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {autoResults.map((r) => {
                    const p = getProviderPreset(r.provider);
                    return (
                      <button
                        key={r.provider}
                        type="button"
                        onClick={() => handleSelectProvider(r.provider)}
                        className={`px-2 py-1.5 rounded-lg border text-left text-[11px] cursor-pointer ${
                          r.ok
                            ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                            : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <div className="font-semibold truncate">{p.shortName}</div>
                        <div className="font-mono text-[10px]">
                          {r.ok ? `${r.models.length} models` : 'Offline'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Provider Selector Grid */}
              <div>
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                  Local LLM Runtime Provider
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {LOCAL_LLM_PROVIDERS.map((p) => {
                    const selected = draft.provider === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleSelectProvider(p.id)}
                        className={`px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#1D4ED8] bg-[#1D4ED8]/5 text-[#1D4ED8] dark:border-[#3B82F6] dark:bg-[#3B82F6]/15 dark:text-[#93C5FD]'
                            : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="text-xs font-semibold truncate">{p.shortName}</div>
                        <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {p.defaultBaseUrl.replace(/^https?:\/\//, '')}
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800 px-3 py-2">
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 flex-1 min-w-[200px]">
                    {preset.description}
                  </p>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={preset.downloadUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-[#1D4ED8]/10 text-[#1D4ED8] hover:bg-[#1D4ED8]/20 dark:bg-[#3B82F6]/15 dark:text-[#93C5FD] dark:hover:bg-[#3B82F6]/25 transition-colors"
                    >
                      <Download className="w-3 h-3" aria-hidden="true" />
                      {preset.downloadLabel}
                      <ExternalLink className="w-2.5 h-2.5 opacity-75" aria-hidden="true" />
                    </a>
                    <a
                      href={preset.modelsCatalogUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-[#1D4ED8]/50 hover:text-[#1D4ED8] dark:hover:text-[#93C5FD] transition-colors"
                    >
                      Model Library
                      <ExternalLink className="w-2.5 h-2.5 opacity-75" aria-hidden="true" />
                    </a>
                  </div>
                </div>
              </div>

              {draft.provider === 'ergo' && (
                <ErgoSetupPanel
                  currentBaseUrl={draft.baseUrl}
                  currentModel={draft.model}
                  onApplyPreset={(nextUrl, nextModel) => {
                    setDraft((prev) => ({
                      ...prev,
                      baseUrl: nextUrl,
                      model: nextModel,
                    }));
                    setProbeStatus(null);
                  }}
                />
              )}

              {/* Endpoint URL + Scan Button */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-8">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label
                      htmlFor="local-llm-url"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Endpoint Base URL
                    </label>
                    <a
                      href={preset.downloadUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                    >
                      Need {preset.shortName}? Download
                      <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                    </a>
                  </div>
                  <div className="flex gap-2">
                    <input
                      id="local-llm-url"
                      type="text"
                      value={draft.baseUrl}
                      onChange={(e) => setDraft((prev) => ({ ...prev, baseUrl: e.target.value }))}
                      placeholder={preset.defaultBaseUrl}
                      className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                    />
                    <button
                      type="button"
                      disabled={scanning}
                      onClick={() => void handleScanCurrentProvider()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      {scanning ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      Scan Models
                    </button>
                  </div>
                </div>

                <div className="sm:col-span-4">
                  <label
                    htmlFor="local-llm-token"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Optional Local Token
                  </label>
                  <input
                    id="local-llm-token"
                    type="password"
                    value={authToken}
                    onChange={(e) => setAuthToken(e.target.value)}
                    placeholder="Memory-only (optional)"
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
              </div>

              {probeStatus && probeStatus.ok && (
                <div
                  role="status"
                  className="text-xs rounded-lg px-3 py-2.5 border leading-relaxed bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300 space-y-2"
                >
                  <div>{probeStatus.message}</div>
                  {draft.provider === 'ollama' && draft.discoveredModels.length === 0 && !pullingModel && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setDraft((prev) => ({ ...prev, model: 'qwen2.5-coder:3b' }));
                          void handlePullOllamaModel('qwen2.5-coder:3b');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        Pull Fast Starter Model (qwen2.5-coder:3b · 1.9 GB)
                      </button>
                    </div>
                  )}
                </div>
              )}

              {probeStatus && !probeStatus.ok && activeGuide && (
                <div
                  role="alert"
                  className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/30 p-3.5 space-y-3"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-xs font-semibold text-amber-950 dark:text-amber-200">
                        {activeGuide.headline}
                      </div>
                      <p className="text-[11px] leading-relaxed text-amber-900/90 dark:text-amber-300/90">
                        {activeGuide.summary}
                      </p>
                    </div>
                  </div>

                  {/* 1-Click Quick Fix Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    {probeStatus.diagnosisKind === 'local_network_permission_blocked' && (
                      <button
                        type="button"
                        disabled={scanning}
                        onClick={() => void handleScanCurrentProvider()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white cursor-pointer"
                      >
                        {scanning ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        {probeStatus.localNetworkPermission === 'denied'
                          ? 'Re-check After Allowing Permission'
                          : 'Allow Local Network Access & Scan'}
                      </button>
                    )}
                    {draft.provider === 'ollama' && (
                      <button
                        type="button"
                        onClick={handleDownloadFixOllamaCmd}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white cursor-pointer"
                      >
                        {downloadedFixer ? (
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        {downloadedFixer
                          ? 'Downloaded Fix-Ollama-For-Kova.cmd'
                          : 'Download Fix-Ollama-For-Kova.cmd (Windows 1-Click Fix)'}
                      </button>
                    )}
                    {alternateLoopbackUrl && (
                      <button
                        type="button"
                        disabled={scanning}
                        onClick={() => void handleScanCurrentProvider(alternateLoopbackUrl)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border border-amber-400/70 dark:border-amber-700 bg-white dark:bg-[#0B0F19] text-amber-950 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-950/60 cursor-pointer"
                      >
                        <ArrowRightLeft className="w-3 h-3" aria-hidden="true" />
                        Try {alternateLoopbackUrl.replace(/^https?:\/\//, '')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const cloudNext: LlmRuntimeConfig = {
                          ...draft,
                          engine: 'cloud_gemini',
                        };
                        saveLlmRuntimeConfig(cloudNext);
                        onSaveConfig(cloudNext);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Cloud className="w-3 h-3 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                      Switch to Gemini 4 Cloud
                    </button>
                  </div>

                  {/* Step-by-Step Resolution */}
                  <div className="space-y-2 pt-1 border-t border-amber-200/80 dark:border-amber-900/70">
                    {activeGuide.steps.map((step, idx) => (
                      <div key={step.title} className="space-y-1">
                        <div className="text-[11px] font-semibold text-amber-950 dark:text-amber-200">
                          {step.title}
                        </div>
                        <p className="text-[11px] text-amber-900/85 dark:text-amber-300/85 leading-relaxed">
                          {step.detail}
                        </p>
                        {step.command && (
                          <div className="flex items-center justify-between gap-2 bg-slate-900 text-slate-100 rounded-lg px-2.5 py-1.5 text-[11px] font-mono">
                            <span className="truncate">{step.command}</span>
                            <button
                              type="button"
                              onClick={() => handleCopyCommand(`diag-step-${idx}`, step.command!)}
                              aria-label={`Copy fix command for step ${idx + 1}`}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-sans font-medium rounded bg-slate-800 hover:bg-slate-700 text-slate-200 shrink-0 cursor-pointer"
                            >
                              {copiedCmd === `diag-step-${idx}` ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" aria-hidden="true" />
                                  Copy
                                </>
                              )}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Model Picker (Discovered + Recommended + Download Links + Direct Ollama Pull) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="local-llm-model"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Active Local Model ID
                  </label>
                  <a
                    href={activeModelInfo.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                  >
                    Download Page ({activeModelInfo.sizeLabel})
                    <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                  </a>
                </div>

                <div className="flex gap-2">
                  <input
                    id="local-llm-model"
                    type="text"
                    value={draft.model}
                    onChange={(e) => setDraft((prev) => ({ ...prev, model: e.target.value }))}
                    placeholder="e.g. qwen2.5-coder:14b, Amazon-FMR/Ergo, or global.amazon.ergo-1.0"
                    className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                  />
                  {draft.provider === 'ollama' && (
                    pullingModel ? (
                      <button
                        type="button"
                        onClick={() => pullAbortRef.current?.abort()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                        Cancel Pull
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handlePullOllamaModel()}
                        title="Download this model directly into your running local Ollama"
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        Pull to Ollama
                      </button>
                    )
                  )}
                </div>

                {/* Copyable Download / Pull Command Bar for Active Model */}
                <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-900 text-slate-100 px-3 py-1.5 text-[11px] font-mono">
                  <span className="truncate">{activeModelInfo.pullCommand}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleCopyCommand('active-pull', activeModelInfo.pullCommand)}
                      aria-label="Copy model download command"
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-sans font-medium rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                    >
                      {copiedCmd === 'active-pull' ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" aria-hidden="true" />
                          Copy
                        </>
                      )}
                    </button>
                    <a
                      href={activeModelInfo.downloadUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open official download URL for ${activeModelInfo.id}`}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-sans font-medium rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white"
                    >
                      URL
                      <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                    </a>
                  </div>
                </div>

                {pullProgress && (
                  <div className="rounded-lg border border-[#1D4ED8]/30 bg-[#1D4ED8]/5 px-3 py-2 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-700 dark:text-slate-300">
                      <span className="inline-flex items-center gap-1.5 font-medium truncate">
                        {pullingModel && (
                          <Loader2 className="w-3 h-3 animate-spin text-[#1D4ED8]" aria-hidden="true" />
                        )}
                        {pullProgress.status}
                      </span>
                      {typeof pullProgress.percent === 'number' && (
                        <span className="font-mono font-semibold text-[#1D4ED8] dark:text-[#60A5FA]">
                          {pullProgress.percent}%
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {draft.discoveredModels.length > 0 && (
                  <div>
                    <span className="block text-[11px] font-medium text-emerald-700 dark:text-emerald-400 mb-1">
                      Installed on your device ({draft.discoveredModels.length})
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {draft.discoveredModels.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setDraft((prev) => ({ ...prev, model: m.id }))}
                          className={`px-2 py-1 text-[11px] font-mono rounded-md border transition-colors cursor-pointer ${
                            draft.model === m.id
                              ? 'border-emerald-600 bg-emerald-600 text-white'
                              : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-emerald-500'
                          }`}
                        >
                          {m.id}
                          {m.parameterSize ? ` (${m.parameterSize})` : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                    Top Coding Models for {preset.shortName} (Select or open official download link)
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {preset.modelDownloadCatalog.map((item) => {
                      const isSelected = draft.model === item.id;
                      return (
                        <div
                          key={item.id}
                          className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border transition-colors ${
                            isSelected
                              ? 'border-[#1D4ED8] bg-[#1D4ED8]/5 dark:border-[#3B82F6] dark:bg-[#3B82F6]/10'
                              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setDraft((prev) => ({ ...prev, model: item.id }))}
                            className="flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <div
                              className={`text-[11px] font-mono font-semibold truncate ${
                                isSelected
                                  ? 'text-[#1D4ED8] dark:text-[#93C5FD]'
                                  : 'text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {item.id}
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                              {item.sizeLabel}
                            </div>
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleCopyCommand(`cmd-${item.id}`, item.pullCommand)}
                              title={`Copy: ${item.pullCommand}`}
                              aria-label={`Copy download command for ${item.id}`}
                              className="p-1 rounded text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              {copiedCmd === `cmd-${item.id}` ? (
                                <Check className="w-3 h-3 text-emerald-500" aria-hidden="true" />
                              ) : (
                                <Copy className="w-3 h-3" aria-hidden="true" />
                              )}
                            </button>
                            <a
                              href={item.downloadUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`Download ${item.id}: ${item.downloadUrl}`}
                              aria-label={`Download page for ${item.id}`}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium rounded border border-slate-200 dark:border-slate-700 text-[#1D4ED8] dark:text-[#60A5FA] hover:bg-[#1D4ED8]/10 transition-colors"
                            >
                              Get
                              <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Local Setup, 1-Click Fixer & Future Troubleshooting Guide */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F19] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowCorsHelp((v) => !v)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                    Connection Troubleshooter &amp; CORS Setup for {preset.name}
                  </span>
                  <span className="text-[11px] text-[#1D4ED8] dark:text-[#60A5FA]">
                    {showCorsHelp ? 'Hide guide' : 'Show fix guide'}
                  </span>
                </button>
                {showCorsHelp && (
                  <div className="px-3.5 pb-3.5 space-y-3 border-t border-slate-200 dark:border-slate-800 pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 flex-1 min-w-[220px]">
                        Kova connects directly from your browser to your PC’s local LLM (even from{' '}
                        <span className="font-mono">www.agentkova.com</span>). If it says{' '}
                        <span className="font-medium">Could not reach</span> even though {preset.shortName} is running:
                      </p>
                      {draft.provider === 'ollama' && (
                        <button
                          type="button"
                          onClick={handleDownloadFixOllamaCmd}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white cursor-pointer shrink-0"
                        >
                          <Wrench className="w-3 h-3" aria-hidden="true" />
                          Download Fix-Ollama-For-Kova.cmd
                        </button>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 bg-slate-900 text-slate-100 rounded-lg px-3 py-2 text-[11px] font-mono">
                        <span className="truncate">Windows PowerShell: {preset.corsHelpWin}</span>
                        <button
                          type="button"
                          onClick={() => handleCopyCommand('win', preset.corsHelpWin)}
                          aria-label="Copy Windows PowerShell CORS fix command"
                          className="p-1 text-slate-400 hover:text-white shrink-0 cursor-pointer"
                        >
                          {copiedCmd === 'win' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-2 bg-slate-900 text-slate-100 rounded-lg px-3 py-2 text-[11px] font-mono">
                        <span className="truncate">macOS / Linux: {preset.corsHelpUnix}</span>
                        <button
                          type="button"
                          onClick={() => handleCopyCommand('unix', preset.corsHelpUnix)}
                          aria-label="Copy macOS/Linux command"
                          className="p-1 text-slate-400 hover:text-white shrink-0 cursor-pointer"
                        >
                          {copiedCmd === 'unix' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Permanent Future Reference Checklist */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-2.5 space-y-1">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          1. Windows System Tray Conflict
                        </div>
                        <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                          Right-click the Ollama icon near the Windows clock and click{' '}
                          <span className="font-medium text-slate-800 dark:text-slate-200">Quit Ollama</span>{' '}
                          before running the PowerShell command (otherwise port 11434 is still bound without CORS).
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-2.5 space-y-1">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          2. Firefox / Brave / Chrome Permissions
                        </div>
                        <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                          Firefox &amp; Brave Shields often block HTTPS → <span className="font-mono">http://localhost</span>. Use{' '}
                          <span className="font-medium text-slate-800 dark:text-slate-200">Edge, Chrome, or Kova Desktop</span>, or turn off Shields / allow Local Network Access.
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-2.5 space-y-1">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          3. Windows 11 IPv6 vs 127.0.0.1
                        </div>
                        <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                          If <span className="font-mono">localhost</span> fails, switch URL to{' '}
                          <span className="font-mono">http://127.0.0.1:11434</span> (Kova now also retries this automatically).
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-2.5 space-y-1">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          4. Never Use Inside Preview iFrames
                        </div>
                        <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                          Embedded preview frames block local ports. Always open{' '}
                          <span className="font-mono">www.agentkova.com</span> directly in its own tab or the Windows Desktop app.
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Context Window & /compact Tuning (applies to both Cloud & Local) */}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Context Window &amp; Coding Tool Tuning
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                {draft.engine === 'local_llm'
                  ? 'Direct browser-to-PC connection'
                  : draft.engine === 'cloud_open'
                    ? 'Host-pinned server proxy (secrets never exposed)'
                    : 'Managed Gemini Cloud'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="ctx-window-select"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Context Budget
                </label>
                <select
                  id="ctx-window-select"
                  value={draft.contextWindow}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, contextWindow: Number(e.target.value) }))
                  }
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  {CONTEXT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="tool-mode-select"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Local Tool Protocol
                </label>
                <select
                  id="tool-mode-select"
                  value={draft.toolCallingMode}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      toolCallingMode: e.target.value as LlmRuntimeConfig['toolCallingMode'],
                    }))
                  }
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  <option value="auto">Auto (Native + JSON Fallback)</option>
                  <option value="native">Strict Native OpenAI Tools</option>
                  <option value="prompt_fallback">Prompt JSON Blocks (7B/R1)</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="temp-select"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Coding Temperature
                </label>
                <select
                  id="temp-select"
                  value={draft.temperature}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, temperature: Number(e.target.value) }))
                  }
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  <option value={0}>0.0 (Deterministic patches)</option>
                  <option value={0.2}>0.2 (Recommended coding)</option>
                  <option value={0.5}>0.5 (Balanced exploration)</option>
                  <option value={0.7}>0.7 (Creative brainstorm)</option>
                </select>
              </div>
            </div>

            <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
              <div>
                <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Auto-Compact Context at 80% Window
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Automatically runs Claude Code-style /compact before smaller local context windows overflow.
                </div>
              </div>
              <input
                type="checkbox"
                checked={draft.autoCompactEnabled}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, autoCompactEnabled: e.target.checked }))
                }
                className="h-4 w-4 accent-[#1D4ED8]"
              />
            </label>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D1321] flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 shrink-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Applies immediately to Code Studio, /compact, and Workspace.
          </span>
          <div className="flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              Save &amp; Activate
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
