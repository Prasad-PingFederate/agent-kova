import React, { useState } from 'react';
import { Shield, Server, Play, CheckCircle2, XCircle } from 'lucide-react';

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

export const HarnessPanel: React.FC = () => {
  const [policy, setPolicy] = useState<'read_only' | 'ask_on_write' | 'allow_all'>('allow_all');
  const [mcpName, setMcpName] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpStatus, setMcpStatus] = useState<string | null>(null);
  const [evalReport, setEvalReport] = useState<EvalReport | null>(null);
  const [runningEvals, setRunningEvals] = useState(false);

  const registerMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mcpName.trim() || !mcpUrl.trim()) return;
    const res = await fetch('/api/mcp/servers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: mcpName.trim(), url: mcpUrl.trim() }),
    });
    if (res.ok) {
      setMcpStatus(`Registered "${mcpName.trim()}"`);
      setMcpName('');
      setMcpUrl('');
    } else {
      setMcpStatus('Failed to register MCP server');
    }
  };

  const runEvals = async () => {
    setRunningEvals(true);
    try {
      const res = await fetch('/api/evals/run', { method: 'POST' });
      if (res.ok) {
        setEvalReport((await res.json()) as EvalReport);
      }
    } finally {
      setRunningEvals(false);
    }
  };

  return (
    <div className="space-y-4 rounded-xl border border-white/10 bg-zinc-900/70 p-4 text-sm text-zinc-200">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 font-semibold text-white">
          <Shield className="h-4 w-4 text-emerald-400" />
          <span>Agent Harness Controls</span>
        </div>
        <select
          value={policy}
          onChange={(e) => setPolicy(e.target.value as typeof policy)}
          className="rounded-lg border border-white/10 bg-zinc-800 px-2.5 py-1 text-xs text-zinc-100"
        >
          <option value="allow_all">Policy: Allow All</option>
          <option value="ask_on_write">Policy: Ask on Write</option>
          <option value="read_only">Policy: Read Only</option>
        </select>
      </div>

      <form onSubmit={registerMcp} className="flex flex-wrap items-center gap-2">
        <Server className="h-4 w-4 text-sky-400" />
        <input
          value={mcpName}
          onChange={(e) => setMcpName(e.target.value)}
          placeholder="MCP server name"
          className="rounded-lg border border-white/10 bg-zinc-800 px-2.5 py-1 text-xs text-zinc-100"
        />
        <input
          value={mcpUrl}
          onChange={(e) => setMcpUrl(e.target.value)}
          placeholder="https://mcp.example.com/rpc"
          className="min-w-[200px] flex-1 rounded-lg border border-white/10 bg-zinc-800 px-2.5 py-1 text-xs text-zinc-100"
        />
        <button
          type="submit"
          className="rounded-lg bg-[#1D4ED8] px-3 py-1 text-xs font-semibold text-white hover:bg-[#1E40AF] cursor-pointer"
        >
          Add MCP
        </button>
        {mcpStatus && <span className="text-xs text-emerald-400">{mcpStatus}</span>}
      </form>

      <div className="flex items-center justify-between border-t border-white/10 pt-3">
        <span className="text-xs text-zinc-400">Harness Regression Evals</span>
        <button
          type="button"
          onClick={runEvals}
          disabled={runningEvals}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 py-1 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50 cursor-pointer"
        >
          <Play className="h-3.5 w-3.5" />
          {runningEvals ? 'Running...' : 'Run Evals'}
        </button>
      </div>

      {evalReport && (
        <div className="space-y-1.5 rounded-lg bg-zinc-950/70 p-3">
          <div className="text-xs font-medium text-zinc-300">
            Passed {evalReport.passed}/{evalReport.total} ({evalReport.passRate}%)
          </div>
          {evalReport.results.map((r) => (
            <div key={r.name} className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5">
                {r.passed ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 text-rose-400" />
                )}
                {r.name}
              </span>
              <span className="text-zinc-500">{r.durationMs}ms</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
