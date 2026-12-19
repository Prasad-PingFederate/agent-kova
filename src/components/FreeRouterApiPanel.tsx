import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  KeyRound,
  RefreshCw,
  Route,
  Terminal,
} from 'lucide-react';
import { getFirebaseIdToken } from '../lib/firebase';

interface RouterCandidateTelemetry {
  provider: string;
  model: string;
  label: string;
  contextLength: number;
  avgLatencyMs: number | null;
  successCount: number;
  failureCount: number;
  rateLimitCount: number;
  coolingDown: boolean;
}

interface RouterAliasTelemetry {
  id: string;
  name: string;
  shortLabel: string;
  description: string;
  availableCount: number;
  primary: {
    provider: string;
    model: string;
    label: string;
    contextLength: number;
  } | null;
  chain: RouterCandidateTelemetry[];
}

interface RouterStatusPayload {
  configuredProviderCount: number;
  routes: RouterAliasTelemetry[];
}

type SnippetLang = 'ts' | 'python' | 'curl';

function buildSnippet(lang: SnippetLang, origin: string, alias: string): {
  filename: string;
  code: string;
} {
  const baseUrl = `${origin}/api/v1`;
  if (lang === 'python') {
    return {
      filename: 'kova_client.py',
      code: `from openai import OpenAI
import os

client = OpenAI(
    base_url="${baseUrl}",
    api_key=os.environ["KOVA_API_KEY"],
)

reply = client.chat.completions.create(
    model="${alias}",
    messages=[{"role": "user", "content": "Write a debounce helper"}],
)
print(reply.choices[0].message.content)`,
    };
  }
  if (lang === 'curl') {
    return {
      filename: 'kova_request.sh',
      code: `curl -sS "${baseUrl}/chat/completions" \\
  -H "Authorization: Bearer $KOVA_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${alias}",
    "messages": [{"role": "user", "content": "Write a debounce helper"}]
  }'`,
    };
  }
  return {
    filename: 'kova.ts',
    code: `import OpenAI from "openai";

const apiKey = process.env.KOVA_API_KEY;
if (!apiKey) throw new Error("Set KOVA_API_KEY");

const kova = new OpenAI({
  baseURL: "${baseUrl}",
  apiKey,
});

const reply = await kova.chat.completions.create({
  model: "${alias}",
  messages: [{ role: "user", content: "Write a debounce helper" }],
});
console.log(reply.choices[0].message.content);`,
  };
}

export function FreeRouterApiPanel() {
  const [status, setStatus] = useState<RouterStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedAlias, setSelectedAlias] = useState('auto/coding:free');
  const [snippetLang, setSnippetLang] = useState<SnippetLang>('ts');
  const [copiedKey, setCopiedKey] = useState<'snippet' | 'token' | null>(null);

  const [tokenBusy, setTokenBusy] = useState(false);
  const [issuedToken, setIssuedToken] = useState<{ token: string; expiresAt: string } | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);

  const origin =
    typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? window.location.origin
      : 'https://www.agentkova.com';

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/router/status');
      if (res.ok) {
        setStatus((await res.json()) as RouterStatusPayload);
      }
    } catch {
      // Leave previous snapshot visible
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const snippet = buildSnippet(snippetLang, origin, selectedAlias);

  const handleCopy = async (text: string, target: 'snippet' | 'token') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(target);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  const handleDownloadSnippet = () => {
    const blob = new Blob([snippet.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = snippet.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleGenerateToken = async () => {
    setTokenBusy(true);
    setTokenError(null);
    try {
      const idToken = await getFirebaseIdToken();
      const headers: Record<string, string> = {};
      if (idToken) headers.Authorization = `Bearer ${idToken}`;
      const res = await fetch('/api/v1/tokens', { method: 'POST', headers });
      const data = (await res.json().catch(() => ({}))) as {
        token?: string;
        expiresAt?: string;
        error?: string;
      };
      if (!res.ok || !data.token) {
        throw new Error(
          res.status === 401 || res.status === 403
            ? data.error || 'Sign in with your authorized Google account to generate an editor token.'
            : data.error || 'Could not generate editor token.',
        );
      }
      setIssuedToken({ token: data.token, expiresAt: data.expiresAt ?? '' });
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : 'Unable to generate editor token.');
    } finally {
      setTokenBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="free-router-api-title"
      className="scroll-mt-4 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <h2
            id="free-router-api-title"
            className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2"
          >
            <Route className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
            <span>Auto-Router &amp; OpenAI-Compatible API</span>
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            Automatically routes <code className="font-mono">auto/*:free</code> requests across healthy providers with live failover, and exposes <code className="font-mono">/api/v1/chat/completions</code> for Cursor, VS Code, or scripts.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {/* Live Auto-Route Table */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-lg divide-y divide-zinc-100 dark:divide-zinc-800/80 overflow-hidden">
        {(status?.routes ?? []).map((route) => {
          const isSelected = selectedAlias === route.id;
          return (
            <button
              key={route.id}
              type="button"
              onClick={() => setSelectedAlias(route.id)}
              className={`w-full text-left px-3.5 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-blue-50/70 dark:bg-blue-950/30'
                  : 'bg-white dark:bg-[#18181B] hover:bg-zinc-50 dark:hover:bg-zinc-900/60'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <code className="text-xs font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                    {route.id}
                  </code>
                  {isSelected && (
                    <span className="text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA]">
                      Selected
                    </span>
                  )}
                </div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                  {route.primary
                    ? `Primary: ${route.primary.label} (${route.primary.provider})`
                    : 'No configured provider yet — add a key in Model Hub or server env.'}
                </div>
              </div>
              <div className="text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-300 shrink-0">
                {route.availableCount === 1
                  ? '1 model'
                  : route.availableCount > 1
                    ? `${route.availableCount} models`
                    : '0 ready'}
              </div>
            </button>
          );
        })}
      </div>

      {/* Use Kova in Your Editor */}
      <div className="space-y-2.5 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            <Terminal className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
            <span>Use Kova in Your Editor</span>
          </div>

          <div role="tablist" aria-label="Code language" className="flex items-center gap-1">
            {([
              ['ts', 'TypeScript'],
              ['python', 'Python'],
              ['curl', 'curl'],
            ] as Array<[SnippetLang, string]>).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={snippetLang === id}
                onClick={() => setSnippetLang(id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  snippetLang === id
                    ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                    : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#111114] overflow-hidden">
          <div className="flex items-center justify-between px-3 py-1.5 border-b border-zinc-200 dark:border-zinc-800 text-xs">
            <span className="font-mono text-zinc-500 dark:text-zinc-400">{snippet.filename}</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleDownloadSnippet}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 rounded cursor-pointer"
              >
                <Download className="w-3 h-3" aria-hidden="true" />
                Download
              </button>
              <button
                type="button"
                onClick={() => void handleCopy(snippet.code, 'snippet')}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 rounded cursor-pointer"
              >
                {copiedKey === 'snippet' ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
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
          <pre className="p-3 text-xs font-mono text-zinc-800 dark:text-zinc-200 overflow-x-auto leading-relaxed">
            <code>{snippet.code}</code>
          </pre>
        </div>
      </div>

      {/* Token Generator & Discovery Links */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <button
          type="button"
          onClick={() => void handleGenerateToken()}
          disabled={tokenBusy}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
        >
          <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
          {tokenBusy ? 'Generating…' : 'Generate Editor Token'}
        </button>

        <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-zinc-600 dark:text-zinc-400">
          <a href="/api/v1/models" target="_blank" rel="noopener noreferrer" className="hover:text-zinc-900 dark:hover:text-zinc-100 hover:underline">
            /api/v1/models
          </a>
          <a href="/llms.txt" target="_blank" rel="noopener noreferrer" className="hover:text-zinc-900 dark:hover:text-zinc-100 hover:underline">
            llms.txt
          </a>
          <a href="/openapi.json" target="_blank" rel="noopener noreferrer" className="hover:text-zinc-900 dark:hover:text-zinc-100 hover:underline">
            openapi.json
          </a>
        </div>
      </div>

      {tokenError && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {tokenError}
        </p>
      )}

      {issuedToken && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-emerald-800 dark:text-emerald-300">
              Scoped editor token ready (expires {new Date(issuedToken.expiresAt).toLocaleDateString()})
            </span>
            <button
              type="button"
              onClick={() => void handleCopy(issuedToken.token, 'token')}
              className="inline-flex items-center gap-1 font-medium text-emerald-800 dark:text-emerald-300 hover:underline cursor-pointer"
            >
              {copiedKey === 'token' ? (
                <>
                  <Check className="w-3 h-3" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" aria-hidden="true" />
                  Copy token
                </>
              )}
            </button>
          </div>
          <code className="block text-[11px] font-mono break-all text-zinc-800 dark:text-zinc-200">
            {issuedToken.token}
          </code>
          <p className="text-[11px] text-zinc-600 dark:text-zinc-400">
            Save this in <code className="font-mono">KOVA_API_KEY</code> now. It is not stored in browser storage.
          </p>
        </div>
      )}
    </section>
  );
}
