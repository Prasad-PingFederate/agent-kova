import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { Shield, Server, Play, CheckCircle2, XCircle, Trash2, Cloud } from 'lucide-react';
import {
  auth,
  deleteMcpServerFromCloud,
  getFirebaseIdToken,
  loadMcpServersFromCloud,
  saveMcpServerToCloud,
} from '../lib/firebase';

interface EvalCaseResult {
  name: string;
  passed: boolean;
  durationMs: number;
  details: string;
}

interface EvalReport {
  passed: number;
  total: number;
  passRate: number;
  results: EvalCaseResult[];
}

interface McpServerSummary {
  name: string;
  url: string;
}

export const HarnessPanel: React.FC = () => {
  const [servers, setServers] = useState<McpServerSummary[]>([]);
  const [mcpName, setMcpName] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpStatus, setMcpStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [evalReport, setEvalReport] = useState<EvalReport | null>(null);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [runningEvals, setRunningEvals] = useState(false);
  const [cloudSynced, setCloudSynced] = useState(false);

  const loadServers = useCallback(async () => {
    const merged = new Map<string, McpServerSummary>();
    try {
      const res = await fetch('/api/mcp/servers');
      if (res.ok) {
        const data = (await res.json()) as { servers?: McpServerSummary[] };
        for (const s of data.servers ?? []) {
          if (s?.name && s?.url) merged.set(s.name, { name: s.name, url: s.url });
        }
      }
    } catch {
      // Ignore network hiccup
    }

    const user = auth.currentUser;
    if (user && user.emailVerified) {
      try {
        const cloudRows = await loadMcpServersFromCloud(user.uid);
        for (const row of cloudRows) {
          merged.set(row.name, { name: row.name, url: row.url });
        }
        setCloudSynced(true);
      } catch {
        setCloudSynced(false);
      }
    } else {
      setCloudSynced(false);
    }
    setServers(Array.from(merged.values()));
  }, []);

  useEffect(() => {
    void loadServers();
    const unsub = onAuthStateChanged(auth, () => {
      void loadServers();
    });
    return () => unsub();
  }, [loadServers]);

  const registerMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    setMcpStatus(null);
    const cleanName = mcpName.trim();
    const cleanUrl = mcpUrl.trim();
    if (!cleanName || !cleanUrl) {
      setMcpStatus({ kind: 'error', text: 'Enter both a server name and an HTTPS URL.' });
      return;
    }
    try {
      const idToken = await getFirebaseIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (idToken) headers.Authorization = `Bearer ${idToken}`;

      const res = await fetch('/api/mcp/servers', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: cleanName, url: cleanUrl }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        server?: McpServerSummary;
        servers?: McpServerSummary[];
      };
      if (res.ok) {
        const verifiedUrl = data.server?.url || cleanUrl;
        if (Array.isArray(data.servers)) setServers(data.servers);

        const user = auth.currentUser;
        if (user && user.emailVerified) {
          try {
            await saveMcpServerToCloud(user.uid, { name: cleanName, url: verifiedUrl });
            setCloudSynced(true);
            setMcpStatus({ kind: 'ok', text: `Registered & synced "${cleanName}"` });
          } catch {
            setMcpStatus({
              kind: 'ok',
              text: `Registered "${cleanName}" for this session (cloud sync unavailable).`,
            });
          }
        } else {
          setMcpStatus({ kind: 'ok', text: `Registered "${cleanName}"` });
        }

        setMcpName('');
        setMcpUrl('');
      } else if (res.status === 401 || res.status === 403) {
        setMcpStatus({
          kind: 'error',
          text: data.error || 'Sign in with an authorized Google account to manage MCP servers.',
        });
      } else {
        setMcpStatus({ kind: 'error', text: data.error || 'Failed to register MCP server.' });
      }
    } catch {
      setMcpStatus({ kind: 'error', text: 'Network error registering MCP server.' });
    }
  };

  const removeMcp = async (name: string) => {
    setMcpStatus(null);
    try {
      const idToken = await getFirebaseIdToken();
      const headers: Record<string, string> = {};
      if (idToken) headers.Authorization = `Bearer ${idToken}`;

      const res = await fetch(`/api/mcp/servers/${encodeURIComponent(name)}`, {
        method: 'DELETE',
        headers,
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        servers?: McpServerSummary[];
      };

      const user = auth.currentUser;
      if (res.ok || res.status === 404) {
        if (user && user.emailVerified) {
          await deleteMcpServerFromCloud(user.uid, name).catch(() => {});
        }
        if (Array.isArray(data.servers)) {
          setServers(data.servers);
        } else {
          setServers((prev) => prev.filter((s) => s.name !== name));
        }
        setMcpStatus({ kind: 'ok', text: `Removed "${name}"` });
      } else if (res.status === 401 || res.status === 403) {
        setMcpStatus({
          kind: 'error',
          text: data.error || 'Sign in with an authorized Google account to remove MCP servers.',
        });
      } else {
        setMcpStatus({ kind: 'error', text: data.error || `Failed to remove "${name}".` });
      }
    } catch {
      setMcpStatus({ kind: 'error', text: 'Network error removing MCP server.' });
    }
  };

  const runEvals = async () => {
    setRunningEvals(true);
    setEvalError(null);
    try {
      const idToken = await getFirebaseIdToken();
      const headers: Record<string, string> = {};
      if (idToken) headers.Authorization = `Bearer ${idToken}`;

      const res = await fetch('/api/evals/run', { method: 'POST', headers });
      const data = (await res.json().catch(() => ({}))) as EvalReport & { error?: string };
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          throw new Error(
            data.error || 'Sign in with an authorized Google account to run Harness evals.',
          );
        }
        throw new Error(data.error || 'Harness eval suite failed to execute.');
      }
      setEvalReport(data);
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'Unable to run eval suite.');
    } finally {
      setRunningEvals(false);
    }
  };

  return (
    <section className="space-y-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-5 text-sm text-zinc-800 dark:text-zinc-200">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            <Shield className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span>Harness Evals &amp; MCP Registry</span>
            {cloudSynced && (
              <span className="inline-flex items-center gap-1 text-xs font-normal text-emerald-700 dark:text-emerald-400">
                <Cloud className="h-3 w-3" aria-hidden="true" />
                Synced
              </span>
            )}
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Register verified HTTPS MCP tool servers and run deterministic sandbox, policy, and loop-guard checks.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void runEvals()}
          disabled={runningEvals}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Play className="h-3.5 w-3.5" aria-hidden="true" />
          {runningEvals ? 'Running…' : 'Run Evals'}
        </button>
      </div>

      <form onSubmit={(e) => void registerMcp(e)} className="flex flex-col sm:flex-row sm:items-center gap-2">
        <div className="flex items-center gap-2 sm:w-44">
          <Server className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
          <input
            value={mcpName}
            onChange={(e) => setMcpName(e.target.value)}
            placeholder="Server name"
            aria-label="MCP server name"
            className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#111114] px-2.5 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
          />
        </div>
        <input
          value={mcpUrl}
          onChange={(e) => setMcpUrl(e.target.value)}
          placeholder="https://mcp.example.com/rpc"
          aria-label="MCP server HTTPS URL"
          className="min-w-0 flex-1 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#111114] px-2.5 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
        />
        <button
          type="submit"
          className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-700 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Add MCP
        </button>
      </form>

      {mcpStatus && (
        <p
          role={mcpStatus.kind === 'error' ? 'alert' : 'status'}
          className={`text-xs ${
            mcpStatus.kind === 'error'
              ? 'text-red-600 dark:text-red-400'
              : 'text-emerald-700 dark:text-emerald-400'
          }`}
        >
          {mcpStatus.text}
        </p>
      )}

      {servers.length > 0 && (
        <div className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-lg border border-zinc-200 dark:border-zinc-800">
          {servers.map((srv) => (
            <div key={srv.name} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
              <div className="min-w-0">
                <span className="font-semibold text-zinc-900 dark:text-zinc-100">{srv.name}</span>
                <span className="mx-1.5 text-zinc-400" aria-hidden="true">·</span>
                <span className="font-mono text-zinc-500 dark:text-zinc-400 truncate">{srv.url}</span>
              </div>
              <button
                type="button"
                onClick={() => void removeMcp(srv.name)}
                aria-label={`Remove MCP server ${srv.name}`}
                className="p-1 text-zinc-400 hover:text-red-600 dark:hover:text-red-400 rounded cursor-pointer shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}

      {evalError && (
        <p
          role="alert"
          className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2"
        >
          {evalError}
        </p>
      )}

      {evalReport && (
        <div className="space-y-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#111114] p-3">
          <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 tabular-nums">
            Passed {evalReport.passed}/{evalReport.total} ({evalReport.passRate}%)
          </div>
          {evalReport.results.map((r) => (
            <div key={r.name} className="flex items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 min-w-0 truncate">
                {r.passed ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
                )}
                <span className="font-mono truncate text-zinc-700 dark:text-zinc-300">{r.name}</span>
              </span>
              <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400 shrink-0">
                {r.durationMs}ms
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
