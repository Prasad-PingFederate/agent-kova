import React, { useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  History,
  Play,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  exportWorkflowDsl,
  parseWorkflowDsl,
  type KnowledgeDataset,
  type WorkflowDefinition,
  type WorkflowRunTrace,
} from '../../lib/workflowEngine.ts';

interface WorkflowLogsApiTabProps {
  workflow: WorkflowDefinition;
  datasets: KnowledgeDataset[];
  runLogs: WorkflowRunTrace[];
  runInputs: Record<string, string>;
  onClearLogs: () => void;
  onImportWorkflow: (wf: WorkflowDefinition) => void;
  onRecordApiTrace: (trace: WorkflowRunTrace) => void;
}

export const WorkflowLogsApiTab: React.FC<WorkflowLogsApiTabProps> = ({
  workflow,
  datasets,
  runLogs,
  runInputs,
  onClearLogs,
  onImportWorkflow,
  onRecordApiTrace,
}) => {
  const [selectedRunId, setSelectedRunId] = useState<string>(runLogs[0]?.runId ?? '');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [importText, setImportText] = useState<string>('');
  const [importFeedback, setImportFeedback] = useState<{ ok: boolean; message: string } | null>(
    null,
  );
  const [apiTesting, setApiTesting] = useState<boolean>(false);
  const [apiTestMessage, setApiTestMessage] = useState<string | null>(null);

  const selectedRun = useMemo(
    () => runLogs.find((r) => r.runId === selectedRunId) ?? runLogs[0] ?? null,
    [runLogs, selectedRunId],
  );

  const dslJson = useMemo(() => exportWorkflowDsl(workflow), [workflow]);

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://www.agentkova.com';

  const curlSnippet = useMemo(() => {
    const startNode = workflow.nodes.find((n) => n.type === 'start');
    const sampleInputs: Record<string, string> = {};
    for (const f of startNode?.config.inputs ?? []) {
      sampleInputs[f.key] = runInputs[f.key] ?? f.defaultValue ?? '';
    }
    const compactPayload = JSON.stringify(
      {
        workflow: {
          id: workflow.id,
          name: workflow.name,
          nodes: workflow.nodes,
          edges: workflow.edges,
        },
        inputs: sampleInputs,
      },
      null,
      2,
    );
    return `curl -X POST "${origin}/api/workflows/run" \\\n  -H "Content-Type: application/json" \\\n  -d '${compactPayload.replace(/'/g, "'\\''")}'`;
  }, [workflow, runInputs, origin]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownloadDsl = () => {
    const blob = new Blob([dslJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${workflow.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.kova-dsl.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!importText.trim()) {
      setImportFeedback({ ok: false, message: 'Paste a workflow DSL JSON payload first.' });
      return;
    }
    const parsed = parseWorkflowDsl(importText);
    if (!parsed.ok) {
      setImportFeedback({ ok: false, message: parsed.error });
      return;
    }
    onImportWorkflow(parsed.workflow);
    setImportText('');
    setImportFeedback({
      ok: true,
      message: `Imported "${parsed.workflow.name}" (${parsed.workflow.nodes.length} nodes).`,
    });
  };

  const handleTestLiveBaaS = async () => {
    setApiTesting(true);
    setApiTestMessage(null);
    try {
      const res = await fetch('/api/workflows/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflow,
          inputs: runInputs,
          datasets,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; trace?: WorkflowRunTrace; error?: string };
      if (!res.ok || !data.trace) {
        throw new Error(data.error || 'BaaS endpoint returned an error.');
      }
      onRecordApiTrace(data.trace);
      setSelectedRunId(data.trace.runId);
      setApiTestMessage(
        `HTTP 200 OK · Executed ${data.trace.nodeTraces.length} steps in ${data.trace.totalDurationMs}ms via /api/workflows/run`,
      );
    } catch (err) {
      setApiTestMessage(err instanceof Error ? err.message : 'API test failed.');
    } finally {
      setApiTesting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] gap-4">
      {/* Left: LLMOps Run Logs & Trace Inspector */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              LLMOps Execution Logs
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              · {runLogs.length} runs
            </span>
          </div>
          {runLogs.length > 0 && (
            <button
              type="button"
              onClick={onClearLogs}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-red-600 dark:hover:text-red-400"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Logs
            </button>
          )}
        </div>

        {runLogs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No workflow runs logged yet. Execute a workflow in the Canvas tab or click &ldquo;Test Live API&rdquo; on the right to capture full node-by-node traces.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-[240px_minmax(0,1fr)] flex-1 min-h-[460px]">
            {/* Run History List */}
            <div className="border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-y-auto max-h-[520px]">
              {runLogs.map((run) => {
                const active = run.runId === selectedRun?.runId;
                return (
                  <button
                    key={run.runId}
                    type="button"
                    onClick={() => setSelectedRunId(run.runId)}
                    className={`w-full text-left px-3.5 py-2.5 transition-colors ${
                      active
                        ? 'bg-blue-50/70 dark:bg-blue-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {run.workflowName}
                      </span>
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          run.status === 'completed' ? 'bg-emerald-500' : 'bg-red-500'
                        }`}
                      />
                    </div>
                    <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {new Date(run.startedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}{' '}
                      · {run.totalDurationMs}ms
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Selected Run Node Waterfall */}
            {selectedRun && (
              <div className="p-4 space-y-3 overflow-y-auto max-h-[520px]">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {selectedRun.workflowName}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {selectedRun.engineSummary} · {selectedRun.totalDurationMs}ms total
                    </div>
                  </div>
                  <span className="text-xs font-mono text-slate-600 dark:text-slate-300">
                    {selectedRun.status === 'completed' ? 'COMPLETED' : 'FAILED'}
                  </span>
                </div>

                <div className="space-y-2">
                  {selectedRun.nodeTraces.map((step) => (
                    <details
                      key={step.nodeId}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50"
                    >
                      <summary className="px-3 py-2 cursor-pointer flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {step.title} ({step.nodeType})
                        </span>
                        <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                          {step.status.toUpperCase()} · {step.durationMs}ms
                        </span>
                      </summary>
                      <div className="px-3 pb-3 pt-1 border-t border-slate-200/70 dark:border-slate-800 space-y-2">
                        {step.summary && (
                          <p className="text-[11px] text-slate-600 dark:text-slate-300">
                            {step.summary}
                          </p>
                        )}
                        {step.outputs && (
                          <pre className="text-[11px] font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded p-2 overflow-x-auto max-h-40 text-slate-700 dark:text-slate-300">
                            {JSON.stringify(step.outputs, null, 2)}
                          </pre>
                        )}
                      </div>
                    </details>
                  ))}
                </div>

                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                    Final Deliverable
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-3 text-xs whitespace-pre-wrap text-slate-800 dark:text-slate-200 max-h-48 overflow-y-auto">
                    {selectedRun.finalOutput}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right: BaaS REST API & Portable DSL Export / Import */}
      <div className="space-y-4">
        {/* BaaS Endpoint Card */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Backend-as-a-Service REST API
              </h3>
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                POST /api/workflows/run
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy('curl', curlSnippet)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {copiedKey === 'curl' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedKey === 'curl' ? 'Copied' : 'Copy cURL'}
              </button>
              <button
                type="button"
                disabled={apiTesting}
                onClick={() => void handleTestLiveBaaS()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                {apiTesting ? 'Calling API…' : 'Test Live API'}
              </button>
            </div>
          </div>

          {apiTestMessage && (
            <p className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
              {apiTestMessage}
            </p>
          )}

          <pre className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-[11px] font-mono text-slate-700 dark:text-slate-300 overflow-x-auto max-h-44">
            {curlSnippet}
          </pre>
        </div>

        {/* Portable DSL Export & Import */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Code2 className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Portable Workflow DSL (JSON)
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy('dsl', dslJson)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {copiedKey === 'dsl' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedKey === 'dsl' ? 'Copied' : 'Copy DSL'}
              </button>
              <button
                type="button"
                onClick={handleDownloadDsl}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                <Download className="w-3.5 h-3.5" />
                Export
              </button>
            </div>
          </div>

          <form onSubmit={handleImportSubmit} className="space-y-2">
            <label
              htmlFor="dsl-import-input"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Import Workflow DSL JSON
            </label>
            <textarea
              id="dsl-import-input"
              rows={4}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder='Paste exported "kova.dify-dsl.v1" JSON here to clone or share pipelines…'
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
            />
            {importFeedback && (
              <p
                className={`text-xs ${
                  importFeedback.ok
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {importFeedback.message}
              </p>
            )}
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold"
            >
              <Upload className="w-3.5 h-3.5" />
              Import DSL Workflow
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
