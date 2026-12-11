import { useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Layers,
  Server,
  Terminal,
  Wrench,
} from 'lucide-react';
import {
  buildErgoSnapshotDownloadCommand,
  ERGO_DIY_ROUTES,
  ERGO_HUGGINGFACE_URL,
  ERGO_PRODUCT_URL,
  ERGO_SPECS,
  ERGO_WEIGHT_VARIANTS,
  getErgoRoute,
  getErgoScriptForRoute,
  getErgoWeightVariant,
  type ErgoDeploymentRouteId,
} from '../lib/ergoGuide';

interface ErgoSetupPanelProps {
  currentBaseUrl: string;
  currentModel: string;
  onApplyPreset: (baseUrl: string, modelId: string) => void;
}

export function ErgoSetupPanel({
  currentBaseUrl,
  currentModel,
  onApplyPreset,
}: ErgoSetupPanelProps) {
  const [selectedRouteId, setSelectedRouteId] = useState<ErgoDeploymentRouteId>(() => {
    if (currentBaseUrl.includes(':4000') || /ergo-1\.0/i.test(currentModel)) {
      return 'bedrock_litellm';
    }
    if (currentBaseUrl.includes(':30000')) {
      return 'sglang';
    }
    return 'vllm';
  });
  const [selectedRepoId, setSelectedRepoId] = useState<string>(() => {
    const matched = ERGO_WEIGHT_VARIANTS.find(
      (v) => v.repoId.toLowerCase() === currentModel.trim().toLowerCase(),
    );
    return matched?.repoId ?? 'Amazon-FMR/Ergo';
  });
  const [includeHfToken, setIncludeHfToken] = useState<boolean>(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [downloadedFile, setDownloadedFile] = useState<string | null>(null);

  const route = getErgoRoute(selectedRouteId);
  const activeVariant = getErgoWeightVariant(selectedRepoId);
  const generatedFile = getErgoScriptForRoute(selectedRouteId, {
    modelId: selectedRouteId === 'bedrock_litellm' ? undefined : activeVariant.repoId,
  });

  const targetModelId =
    selectedRouteId === 'bedrock_litellm' ? route.defaultModelId : activeVariant.repoId;
  const isRouteActiveInDraft =
    currentBaseUrl.replace(/\/+$/, '') === route.defaultBaseUrl &&
    currentModel.trim() === targetModelId;

  const psDownloadCmd = buildErgoSnapshotDownloadCommand({
    repoId: activeVariant.repoId,
    localDir: activeVariant.localDir,
    shell: 'powershell',
    includeTokenEnv: includeHfToken,
  });
  const unixDownloadCmd = buildErgoSnapshotDownloadCommand({
    repoId: activeVariant.repoId,
    localDir: activeVariant.localDir,
    shell: 'unix',
    includeTokenEnv: includeHfToken,
  });

  const handleCopy = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleDownloadConfig = () => {
    const blob = new Blob([generatedFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = generatedFile.filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setDownloadedFile(generatedFile.filename);
    setTimeout(() => setDownloadedFile(null), 2500);
  };

  return (
    <section
      aria-label="Amazon Ergo DIY Setup Guide"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0B0F19] p-4 space-y-3.5"
    >
      {/* Header & Model Specs */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5 min-w-[220px] flex-1">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Amazon Ergo 1.0 · DIY Setup &amp; Hosting Guide
            </h3>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
            {ERGO_SPECS.totalParams} ({ERGO_SPECS.activeParams}) · {ERGO_SPECS.experts} · 1M context ·{' '}
            {ERGO_SPECS.weightsFootprintMxfp4} / {ERGO_SPECS.weightsFootprintBf16}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <a
            href={ERGO_PRODUCT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-[#1D4ED8]/50 hover:text-[#1D4ED8] dark:hover:text-[#60A5FA]"
          >
            AWS Ergo
            <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
          </a>
          <a
            href={ERGO_HUGGINGFACE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-[#1D4ED8]/50 hover:text-[#1D4ED8] dark:hover:text-[#60A5FA]"
          >
            Weights (HF)
            <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
          </a>
        </div>
      </div>

      {/* Deployment Route Tabs */}
      <div
        role="tablist"
        aria-label="Amazon Ergo deployment routes"
        className="grid grid-cols-1 sm:grid-cols-3 gap-1.5"
      >
        {ERGO_DIY_ROUTES.map((item) => {
          const active = item.id === selectedRouteId;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSelectedRouteId(item.id)}
              className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                active
                  ? 'border-[#1D4ED8] bg-[#1D4ED8]/8 text-[#1D4ED8] dark:border-[#3B82F6] dark:bg-[#3B82F6]/15 dark:text-[#93C5FD]'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="text-[11px] font-semibold leading-tight">{item.shortTitle}</div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {item.defaultBaseUrl.replace(/^https?:\/\//, '')}
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected Route Summary + 1-Click Apply & Config Download */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3 space-y-2.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1 flex-1 min-w-[200px]">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              {route.title}
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              {route.summary}
            </p>
            <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 pt-0.5">
              <Cpu className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              <span>{route.hardwareRequirement}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onApplyPreset(route.defaultBaseUrl, targetModelId)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg transition-colors cursor-pointer ${
                isRouteActiveInDraft
                  ? 'bg-emerald-600 text-white'
                  : 'bg-[#1D4ED8] hover:bg-[#1E40AF] text-white'
              }`}
            >
              {isRouteActiveInDraft ? (
                <>
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  Route Applied
                </>
              ) : (
                <>
                  <Server className="w-3.5 h-3.5" aria-hidden="true" />
                  Use This Route
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownloadConfig}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:border-[#1D4ED8]/50 hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] cursor-pointer"
            >
              {downloadedFile === generatedFile.filename ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
                  Downloaded
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  {generatedFile.filename}
                </>
              )}
            </button>
          </div>
        </div>

        {/* huggingface_hub 2.x Safe Weight Downloader (for open-weights routes) */}
        {selectedRouteId !== 'bedrock_litellm' && (
          <div className="rounded-lg border border-blue-200/80 dark:border-blue-900/60 bg-blue-50/50 dark:bg-blue-950/20 p-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
                <span className="text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                  huggingface_hub 2.x Weight Downloader (Python snapshot_download)
                </span>
              </div>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeHfToken}
                  onChange={(e) => setIncludeHfToken(e.target.checked)}
                  className="rounded border-slate-300 text-[#1D4ED8] focus:ring-[#1D4ED8]"
                />
                Include HF_TOKEN (faster downloads)
              </label>
            </div>

            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              In <code className="font-mono">huggingface_hub 2.x</code>,{' '}
              <code className="font-mono">huggingface_hub.cli.cli_utils</code> was removed. Use{' '}
              <code className="font-mono">snapshot_download()</code> directly in Python instead of legacy CLI wrappers:
            </p>

            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Weight precision variant">
              {ERGO_WEIGHT_VARIANTS.map((variant) => {
                const isSelected = variant.repoId === activeVariant.repoId;
                return (
                  <button
                    key={variant.repoId}
                    type="button"
                    onClick={() => setSelectedRepoId(variant.repoId)}
                    className={`px-2 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-[#1D4ED8] bg-[#1D4ED8] text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                    }`}
                  >
                    {variant.precision} · {variant.sizeLabel}
                  </button>
                );
              })}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-start justify-between gap-2 bg-slate-900 text-slate-100 rounded-lg px-2.5 py-2 text-[11px] font-mono">
                <code className="min-w-0 flex-1 whitespace-pre-wrap break-all leading-relaxed">
                  PowerShell: {psDownloadCmd}
                </code>
                <button
                  type="button"
                  onClick={() => handleCopy('hf-ps', psDownloadCmd)}
                  aria-label="Copy PowerShell snapshot_download command"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-sans font-medium rounded bg-slate-800 hover:bg-slate-700 text-slate-200 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'hf-ps' ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" aria-hidden="true" />
                      Copy PS
                    </>
                  )}
                </button>
              </div>

              <div className="flex items-start justify-between gap-2 bg-slate-800 text-slate-100 rounded-lg px-2.5 py-2 text-[11px] font-mono">
                <code className="min-w-0 flex-1 whitespace-pre-wrap break-all leading-relaxed">
                  Linux/macOS: {unixDownloadCmd}
                </code>
                <button
                  type="button"
                  onClick={() => handleCopy('hf-unix', unixDownloadCmd)}
                  aria-label="Copy Linux snapshot_download command"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-sans font-medium rounded bg-slate-700 hover:bg-slate-600 text-slate-200 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'hf-unix' ? (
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
            </div>
          </div>
        )}

        {/* Ordered DIY Steps */}
        <ol className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          {route.steps.map((step) => (
            <li key={step.stepNumber} className="space-y-1">
              <div className="text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                {step.title}
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                {step.detail}
              </p>

              {step.command && (
                <div className="flex items-start justify-between gap-2 bg-slate-900 text-slate-100 rounded-lg px-2.5 py-2 text-[11px] font-mono">
                  <code className="min-w-0 flex-1 whitespace-pre-wrap break-all leading-relaxed">
                    {step.command}
                  </code>
                  <button
                    type="button"
                    onClick={() => handleCopy(`${route.id}-step-${step.stepNumber}`, step.command!)}
                    aria-label={`Copy command for step ${step.stepNumber}`}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-sans font-medium rounded bg-slate-800 hover:bg-slate-700 text-slate-200 shrink-0 cursor-pointer"
                  >
                    {copiedKey === `${route.id}-step-${step.stepNumber}` ? (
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

              {step.windowsCommand && (
                <div className="flex items-start justify-between gap-2 bg-slate-800 text-slate-100 rounded-lg px-2.5 py-2 text-[11px] font-mono">
                  <code className="min-w-0 flex-1 whitespace-pre-wrap break-all leading-relaxed">
                    PowerShell: {step.windowsCommand}
                  </code>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy(`${route.id}-win-${step.stepNumber}`, step.windowsCommand!)
                    }
                    aria-label={`Copy PowerShell command for step ${step.stepNumber}`}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-sans font-medium rounded bg-slate-700 hover:bg-slate-600 text-slate-200 shrink-0 cursor-pointer"
                  >
                    {copiedKey === `${route.id}-win-${step.stepNumber}` ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" aria-hidden="true" />
                        Copy PS
                      </>
                    )}
                  </button>
                </div>
              )}

              {step.note && (
                <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 leading-relaxed break-all">
                  {step.note}
                </p>
              )}
            </li>
          ))}
        </ol>

        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-start gap-2 text-[11px] text-slate-600 dark:text-slate-400">
          <Wrench className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Tool calls &amp; reasoning traces work automatically when vLLM uses{' '}
            <code className="font-mono text-slate-800 dark:text-slate-200">
              --tool-call-parser ergo --reasoning-parser ergo
            </code>{' '}
            (or with SGLang / Bedrock LiteLLM out of the box).
          </span>
        </div>
      </div>
    </section>
  );
}
