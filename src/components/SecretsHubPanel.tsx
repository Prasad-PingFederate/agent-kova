import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Globe,
  KeyRound,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  KNOWN_SECRET_PROVIDERS,
  type SecretAuthMode,
  type SecretStatusItem,
} from '../lib/secretsCatalog';

interface SecretsStatusResponse {
  secrets: SecretStatusItem[];
  configuredCount: number;
  customBaseUrlConfigured: boolean;
}

interface ProxyCallResult {
  ok: boolean;
  statusCode: number;
  url: string;
  contentType: string;
  bodyText: string;
  durationMs: number;
  secretEnvVarUsed: string | null;
  secretRedacted: boolean;
}

const ENV_EXAMPLE_CONTENT = [
  '# Kova Server-Side Secrets (add to AI Studio Settings -> Secrets or local .env)',
  'GEMINI_API_KEY=',
  'GOOGLE_API_KEY=',
  'OPENAI_API_KEY=',
  'ANTHROPIC_API_KEY=',
  'OPENROUTER_API_KEY=',
  'GROQ_API_KEY=',
  'AWS_BEARER_TOKEN_BEDROCK=',
  'HF_TOKEN=',
  'GITHUB_TOKEN=',
  'SLACK_BOT_TOKEN=',
  'NOTION_API_KEY=',
  'STRIPE_SECRET_KEY=',
  'SERPER_API_KEY=',
  'CUSTOM_API_BASE_URL=',
  'CUSTOM_API_KEY=',
  '',
].join('\n');

export function SecretsHubPanel() {
  const [secrets, setSecrets] = useState<SecretStatusItem[]>(() =>
    KNOWN_SECRET_PROVIDERS.map((p) => ({ ...p, configured: false })),
  );
  const [configuredCount, setConfiguredCount] = useState(0);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [selectedEnvVar, setSelectedEnvVar] = useState<string>('GOOGLE_API_KEY');
  const [method, setMethod] = useState<'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'>('GET');
  const [authMode, setAuthMode] = useState<'auto' | SecretAuthMode>('auto');
  const [customHeaderName, setCustomHeaderName] = useState('X-API-Key');
  const [endpointUrl, setEndpointUrl] = useState(
    'https://www.googleapis.com/books/v1/volumes?q=autonomous+agents',
  );
  const [bodyText, setBodyText] = useState('');
  const [proxyBusy, setProxyBusy] = useState(false);
  const [proxyError, setProxyError] = useState<string | null>(null);
  const [proxyResult, setProxyResult] = useState<ProxyCallResult | null>(null);

  const [llmSecretVar, setLlmSecretVar] = useState('OPENAI_API_KEY');
  const [llmModel, setLlmModel] = useState('');
  const [llmPrompt, setLlmPrompt] = useState('');
  const [llmBusy, setLlmBusy] = useState(false);
  const [llmOutput, setLlmOutput] = useState<string | null>(null);
  const [llmError, setLlmError] = useState<string | null>(null);

  const fetchSecretsStatus = useCallback(async () => {
    setLoadingStatus(true);
    setStatusError(null);
    try {
      const res = await fetch('/api/secrets/status');
      const raw = await res.text();
      let data: Partial<SecretsStatusResponse> & { error?: string } = {};
      try {
        data = JSON.parse(raw) as typeof data;
      } catch {
        throw new Error(raw.trim().slice(0, 140) || `HTTP ${res.status}`);
      }
      if (!res.ok || !Array.isArray(data.secrets)) {
        throw new Error(data.error || 'Could not load server secrets status.');
      }
      setSecrets(data.secrets);
      setConfiguredCount(Number(data.configuredCount ?? 0));
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to check server secrets.');
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void fetchSecretsStatus();
  }, [fetchSecretsStatus]);

  const handleSelectEnvVar = (nextVar: string) => {
    setSelectedEnvVar(nextVar);
    const match = secrets.find((s) => s.envVar === nextVar);
    if (match?.sampleEndpoint) {
      setEndpointUrl(match.sampleEndpoint);
    }
  };

  const handleDownloadEnvExample = () => {
    const blob = new Blob([ENV_EXAMPLE_CONTENT], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '.env.example';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleRunProxy = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUrl = endpointUrl.trim();
    if (!/^https:\/\/[^\s]+$/i.test(trimmedUrl)) {
      const targetSecret = selectedEnvVar === 'NONE' ? 'your chosen secret' : selectedEnvVar;
      const sample = secrets.find((s) => s.envVar === selectedEnvVar)?.sampleEndpoint ?? 'https://openrouter.ai/api/v1/models';
      setProxyError(
        `Enter a valid https:// API web address (not your API key). Save your key as ${targetSecret} in AI Studio → Settings → Secrets, Vercel → Environment Variables, or .env, then enter an endpoint URL like ${sample}.`,
      );
      setProxyResult(null);
      return;
    }
    setProxyBusy(true);
    setProxyError(null);
    setProxyResult(null);
    try {
      let parsedBody: unknown;
      if (method !== 'GET' && method !== 'DELETE' && bodyText.trim()) {
        try {
          parsedBody = JSON.parse(bodyText);
        } catch {
          parsedBody = bodyText;
        }
      }
      const res = await fetch('/api/integrations/proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: endpointUrl.trim(),
          method,
          secretEnvVar: selectedEnvVar === 'NONE' ? undefined : selectedEnvVar,
          authMode: authMode === 'auto' ? undefined : authMode,
          customHeaderName: authMode === 'custom-header' ? customHeaderName : undefined,
          body: parsedBody,
        }),
      });
      const raw = await res.text();
      let data: Partial<ProxyCallResult> & { error?: string } = {};
      try {
        data = JSON.parse(raw) as typeof data;
      } catch {
        throw new Error(raw.trim().slice(0, 180) || `HTTP ${res.status}`);
      }
      if (!res.ok) {
        throw new Error(data.error || `Proxy request failed (${res.status}).`);
      }
      setProxyResult(data as ProxyCallResult);
    } catch (err) {
      setProxyError(err instanceof Error ? err.message : 'External API call failed.');
    } finally {
      setProxyBusy(false);
    }
  };

  const handleRunExternalLlm = async (e: React.FormEvent) => {
    e.preventDefault();
    setLlmBusy(true);
    setLlmError(null);
    setLlmOutput(null);
    try {
      const res = await fetch('/api/integrations/llm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          secretEnvVar: llmSecretVar,
          model: llmModel.trim() || undefined,
          prompt: llmPrompt.trim(),
        }),
      });
      const raw = await res.text();
      let data: { reply?: string; modelUsed?: string; durationMs?: number; error?: string } = {};
      try {
        data = JSON.parse(raw) as typeof data;
      } catch {
        throw new Error(raw.trim().slice(0, 180) || `HTTP ${res.status}`);
      }
      if (!res.ok) {
        throw new Error(data.error || `External LLM failed (${res.status}).`);
      }
      setLlmOutput(`[${data.modelUsed ?? llmSecretVar} · ${data.durationMs ?? 0}ms]\n\n${data.reply ?? ''}`);
    } catch (err) {
      setLlmError(err instanceof Error ? err.message : 'Failed to run external LLM.');
    } finally {
      setLlmBusy(false);
    }
  };

  const externalLlmSecrets = secrets.filter(
    (s) =>
      s.envVar === 'OPENAI_API_KEY' ||
      s.envVar === 'ANTHROPIC_API_KEY' ||
      s.envVar === 'OPENROUTER_API_KEY' ||
      s.envVar === 'GROQ_API_KEY' ||
      s.envVar === 'CUSTOM_API_KEY',
  );

  return (
    <section
      aria-label="Server Secrets and Any-API Hub"
      className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Server Secrets &amp; Any-API Proxy Hub
            </h2>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-2xl">
            API keys stay exclusively on the server in <strong>Settings → Secrets</strong> (or{' '}
            <code className="font-mono">.env</code>) and are never stored in browser state or exposed to the UI.
            Use any configured secret (Google API, OpenAI, Anthropic, Groq, Hugging Face, GitHub, Slack, Notion, Stripe,
            or any custom HTTPS API) directly from Kova’s agent tools, Terminal (<code className="font-mono">secrets</code> /{' '}
            <code className="font-mono">api</code>), and the proxy tester below.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void fetchSecretsStatus()}
            disabled={loadingStatus}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh ({configuredCount} active)
          </button>
          <button
            type="button"
            onClick={handleDownloadEnvExample}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            .env.example
          </button>
        </div>
      </div>

      {statusError && (
        <p
          role="alert"
          className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2"
        >
          {statusError}
        </p>
      )}

      {/* Secret availability matrix (read-only boolean status; zero raw key inputs) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {secrets.map((secret) => (
          <div
            key={secret.envVar}
            className={`rounded-lg border p-3 space-y-1 transition-colors ${
              secret.configured
                ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/40 dark:bg-emerald-950/20'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#0B0F19]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {secret.label}
              </span>
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold rounded shrink-0 ${
                  secret.configured
                    ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                {secret.configured && <CheckCircle2 className="w-2.5 h-2.5" aria-hidden="true" />}
                {secret.configured ? 'Configured' : 'Not Set'}
              </span>
            </div>
            <div className="text-[11px] font-mono text-[#1D4ED8] dark:text-[#60A5FA] truncate">
              {secret.envVar}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
              {secret.docsHint}
            </p>
          </div>
        ))}
      </div>

      {/* Safeguard Callout */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] px-3.5 py-2.5 flex items-start gap-2 text-[11px] text-slate-600 dark:text-slate-300">
        <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
        <span>
          <strong>Where to paste your API key:</strong> Never paste API keys into the Endpoint URL field below. Add{' '}
          <code className="font-mono">OPENROUTER_API_KEY</code>, <code className="font-mono">HF_TOKEN</code>,{' '}
          <code className="font-mono">GOOGLE_API_KEY</code>, or any <code className="font-mono">KOVA_SECRET_*</code> in{' '}
          <strong>AI Studio → Settings → Secrets</strong>, <strong>Vercel → Settings → Environment Variables</strong> (then redeploy), or your local{' '}
          <code className="font-mono">.env</code> file, and click <strong>Refresh</strong>.
        </span>
      </div>

      {/* Universal Any-API Server Proxy Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-2 border-t border-slate-100 dark:border-slate-800">
        <form onSubmit={handleRunProxy} className="lg:col-span-7 space-y-3">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Any-API Server Proxy Workbench
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-5">
              <label
                htmlFor="proxy-secret-var"
                className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Server Secret Env Var
              </label>
              <select
                id="proxy-secret-var"
                value={selectedEnvVar}
                onChange={(e) => handleSelectEnvVar(e.target.value)}
                className="w-full px-2.5 py-2 text-xs font-mono bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
              >
                <option value="NONE">None (Public HTTPS)</option>
                {secrets.map((s) => (
                  <option key={s.envVar} value={s.envVar}>
                    {s.envVar} {s.configured ? '✓' : '(not set)'}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="proxy-method"
                className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Method
              </label>
              <select
                id="proxy-method"
                value={method}
                onChange={(e) => setMethod(e.target.value as typeof method)}
                className="w-full px-2.5 py-2 text-xs font-mono bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
              >
                <option value="GET">GET</option>
                <option value="POST">POST</option>
                <option value="PUT">PUT</option>
                <option value="PATCH">PATCH</option>
                <option value="DELETE">DELETE</option>
              </select>
            </div>

            <div className="sm:col-span-4">
              <label
                htmlFor="proxy-auth-mode"
                className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Auth Placement
              </label>
              <select
                id="proxy-auth-mode"
                value={authMode}
                onChange={(e) => setAuthMode(e.target.value as typeof authMode)}
                className="w-full px-2.5 py-2 text-xs font-mono bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
              >
                <option value="auto">Auto (Provider default)</option>
                <option value="bearer">Authorization: Bearer</option>
                <option value="x-goog-api-key">x-goog-api-key</option>
                <option value="x-api-key">X-API-Key</option>
                <option value="anthropic">Anthropic x-api-key</option>
                <option value="query-key">Query Param (?key=)</option>
                <option value="custom-header">Custom Header</option>
              </select>
            </div>
          </div>

          {authMode === 'custom-header' && (
            <div>
              <label
                htmlFor="proxy-custom-header"
                className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Custom Header Name
              </label>
              <input
                id="proxy-custom-header"
                type="text"
                value={customHeaderName}
                onChange={(e) => setCustomHeaderName(e.target.value)}
                placeholder="X-Custom-Auth"
                className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="proxy-endpoint-url"
              className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
            >
              Target API Endpoint URL (https:// web address — NOT your API key)
            </label>
            <input
              id="proxy-endpoint-url"
              type="url"
              value={endpointUrl}
              onChange={(e) => setEndpointUrl(e.target.value)}
              placeholder="https://openrouter.ai/api/v1/models"
              className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              Auto-fills when you pick a provider above. For OpenRouter/OpenAI/Anthropic chat without typing a URL, use the right-hand LLM Runner.
            </p>
          </div>

          {method !== 'GET' && method !== 'DELETE' && (
            <div>
              <label
                htmlFor="proxy-json-body"
                className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                JSON Request Body (optional)
              </label>
              <textarea
                id="proxy-json-body"
                rows={3}
                value={bodyText}
                onChange={(e) => setBodyText(e.target.value)}
                placeholder='{"query": "latest AI engineering papers"}'
                className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0B0F19] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={proxyBusy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer"
          >
            {proxyBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Play className="w-3.5 h-3.5" aria-hidden="true" />}
            Run via Server Proxy
          </button>

          {proxyError && (
            <p
              role="alert"
              className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2"
            >
              {proxyError}
            </p>
          )}

          {proxyResult && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-900 text-slate-100 p-3 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-300">
                <span>
                  HTTP {proxyResult.statusCode} · {proxyResult.durationMs}ms
                  {proxyResult.secretEnvVarUsed ? ` · Secret: ${proxyResult.secretEnvVarUsed}` : ''}
                </span>
                {proxyResult.secretRedacted && (
                  <span className="text-emerald-400">Echoed secret masked</span>
                )}
              </div>
              <pre className="text-[11px] font-mono whitespace-pre-wrap break-all max-h-52 overflow-y-auto text-slate-100">
                {proxyResult.bodyText.slice(0, 3000)}
              </pre>
            </div>
          )}
        </form>

        {/* External Cloud LLM Multi-Provider Runner */}
        <form
          onSubmit={handleRunExternalLlm}
          className="lg:col-span-5 space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F19] p-4"
        >
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              External Cloud LLM Secret Runner
            </h3>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
            No Endpoint URL needed — pick OpenRouter, OpenAI, Anthropic, or Groq and send a prompt directly once its key is set in Secrets or Environment Variables.
          </p>

          <div>
            <label
              htmlFor="ext-llm-secret"
              className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
            >
              Provider Secret
            </label>
            <select
              id="ext-llm-secret"
              value={llmSecretVar}
              onChange={(e) => setLlmSecretVar(e.target.value)}
              className="w-full px-2.5 py-2 text-xs font-mono bg-white dark:bg-[#111827] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
            >
              {externalLlmSecrets.map((s) => (
                <option key={s.envVar} value={s.envVar}>
                  {s.label} ({s.envVar}) {s.configured ? '✓' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="ext-llm-model"
              className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
            >
              Model Override (optional)
            </label>
            <input
              id="ext-llm-model"
              type="text"
              value={llmModel}
              onChange={(e) => setLlmModel(e.target.value)}
              placeholder="e.g. gpt-4o-mini, claude-sonnet-4-20250514"
              className="w-full px-2.5 py-2 text-xs font-mono bg-white dark:bg-[#111827] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <div>
            <label
              htmlFor="ext-llm-prompt"
              className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
            >
              Prompt
            </label>
            <textarea
              id="ext-llm-prompt"
              rows={3}
              value={llmPrompt}
              onChange={(e) => setLlmPrompt(e.target.value)}
              placeholder="Ask the external provider using its server-side secret..."
              className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#111827] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <button
            type="submit"
            disabled={llmBusy || !llmPrompt.trim()}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-[#1D4ED8] hover:bg-slate-800 dark:hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer"
          >
            {llmBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />}
            Run via External API Secret
          </button>

          {llmError && (
            <p
              role="alert"
              className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2"
            >
              {llmError}
            </p>
          )}

          {llmOutput && (
            <pre className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3 text-xs whitespace-pre-wrap break-words max-h-48 overflow-y-auto text-slate-800 dark:text-slate-200">
              {llmOutput}
            </pre>
          )}
        </form>
      </div>
    </section>
  );
}
