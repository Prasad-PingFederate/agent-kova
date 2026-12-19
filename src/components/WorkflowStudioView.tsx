import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Database,
  GitBranch,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  createWorkflowId,
  executeWorkflowGraph,
  loadWorkflowStudioStore,
  saveWorkflowStudioStore,
  type KnowledgeDataset,
  type PromptIdeState,
  type WorkflowDefinition,
  type WorkflowNodeTrace,
  type WorkflowRunTrace,
  type WorkflowStudioStore,
} from '../lib/workflowEngine.ts';
import { runLocalWorkflowPrompt } from '../lib/localLlmClient.ts';
import type { LlmRuntimeConfig } from '../lib/types.ts';
import { WorkflowCanvasTab } from './workflow/WorkflowCanvasTab.tsx';
import { KnowledgeBaseTab } from './workflow/KnowledgeBaseTab.tsx';
import { PromptIdeTab, type PromptEvalResult } from './workflow/PromptIdeTab.tsx';
import { WorkflowLogsApiTab } from './workflow/WorkflowLogsApiTab.tsx';

export type WorkflowStudioTabId = 'canvas' | 'knowledge' | 'prompt_ide' | 'logs_api';

interface WorkflowStudioViewProps {
  llmConfig: LlmRuntimeConfig;
  localLlmAuthToken?: string;
  externalCreateTrigger?: number;
  onOpenModelHub?: () => void;
}

export const WorkflowStudioView: React.FC<WorkflowStudioViewProps> = ({
  llmConfig,
  localLlmAuthToken,
  externalCreateTrigger = 0,
  onOpenModelHub,
}) => {
  const [store, setStore] = useState<WorkflowStudioStore>(() => loadWorkflowStudioStore());
  const [activeTab, setActiveTab] = useState<WorkflowStudioTabId>('canvas');
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string>(
    () => loadWorkflowStudioStore().workflows[0]?.id ?? '',
  );
  const [runInputsByWorkflow, setRunInputsByWorkflow] = useState<
    Record<string, Record<string, string>>
  >({});
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [liveNodeTraces, setLiveNodeTraces] = useState<Record<string, WorkflowNodeTrace>>({});
  const [latestRun, setLatestRun] = useState<WorkflowRunTrace | null>(null);
  const lastCreateTriggerRef = useRef<number>(externalCreateTrigger);

  useEffect(() => {
    saveWorkflowStudioStore(store);
  }, [store]);

  const activeWorkflow = useMemo(
    () =>
      store.workflows.find((w) => w.id === selectedWorkflowId) ?? store.workflows[0] ?? null,
    [store.workflows, selectedWorkflowId],
  );

  const activeEngineLabel = useMemo(() => {
    if (llmConfig.engine === 'local_llm') {
      return `Local ${llmConfig.provider} · ${llmConfig.model || 'model'}`;
    }
    return 'Gemini Cloud';
  }, [llmConfig.engine, llmConfig.provider, llmConfig.model]);

  const currentRunInputs = useMemo(() => {
    if (!activeWorkflow) return {};
    const saved = runInputsByWorkflow[activeWorkflow.id] ?? {};
    const startNode = activeWorkflow.nodes.find((n) => n.type === 'start');
    const merged: Record<string, string> = { ...saved };
    for (const f of startNode?.config.inputs ?? []) {
      if (merged[f.key] === undefined) {
        merged[f.key] = f.defaultValue ?? '';
      }
    }
    return merged;
  }, [activeWorkflow, runInputsByWorkflow]);

  const handleCreateBlankWorkflow = useCallback(() => {
    const now = new Date().toISOString();
    const id = createWorkflowId('wf');
    const blank: WorkflowDefinition = {
      id,
      name: `Custom Workflow ${store.workflows.length + 1}`,
      description: 'Visual AI & RAG pipeline built in Kova Workflow Studio.',
      category: 'custom',
      version: '1.0.0',
      createdAt: now,
      updatedAt: now,
      nodes: [
        {
          id: 'start',
          type: 'start',
          title: 'Start Inputs',
          subtitle: 'Entry variables',
          x: 60,
          y: 160,
          config: {
            inputs: [
              {
                key: 'topic',
                label: 'Topic / Input',
                type: 'text',
                required: true,
                defaultValue: 'Best budget earbuds under ₹2,000 in India',
              },
            ],
          },
        },
        {
          id: 'llm_1',
          type: 'llm',
          title: 'LLM Generator',
          subtitle: 'Local Ollama / Gemini',
          x: 380,
          y: 160,
          config: {
            engineOverride: 'auto',
            temperature: 0.35,
            maxTokens: 700,
            systemPrompt: 'You are a crisp strategist. Return a clear, structured brief.',
            userPrompt: 'Create a 5-point outline for: {{#start.topic#}}',
          },
        },
        {
          id: 'output_1',
          type: 'output',
          title: 'Final Deliverable',
          subtitle: 'Final output',
          x: 700,
          y: 160,
          config: {
            outputLabel: 'Result',
            outputTemplate: '{{#llm_1.text#}}',
          },
        },
      ],
      edges: [
        { id: createWorkflowId('e'), source: 'start', target: 'llm_1', sourceHandle: 'default' },
        { id: createWorkflowId('e'), source: 'llm_1', target: 'output_1', sourceHandle: 'default' },
      ],
    };

    setStore((prev) => ({
      ...prev,
      workflows: [blank, ...prev.workflows],
    }));
    setSelectedWorkflowId(id);
    setLiveNodeTraces({});
    setLatestRun(null);
    setActiveTab('canvas');
  }, [store.workflows.length]);

  useEffect(() => {
    if (externalCreateTrigger > lastCreateTriggerRef.current) {
      lastCreateTriggerRef.current = externalCreateTrigger;
      handleCreateBlankWorkflow();
    }
  }, [externalCreateTrigger, handleCreateBlankWorkflow]);

  const handleUpdateActiveWorkflow = useCallback(
    (updater: (wf: WorkflowDefinition) => WorkflowDefinition) => {
      if (!activeWorkflow) return;
      setStore((prev) => ({
        ...prev,
        workflows: prev.workflows.map((wf) =>
          wf.id === activeWorkflow.id ? updater(wf) : wf,
        ),
      }));
    },
    [activeWorkflow],
  );

  const handleDeleteActiveWorkflow = () => {
    if (!activeWorkflow || store.workflows.length <= 1) return;
    const remaining = store.workflows.filter((w) => w.id !== activeWorkflow.id);
    setStore((prev) => ({ ...prev, workflows: remaining }));
    setSelectedWorkflowId(remaining[0]?.id ?? '');
    setLiveNodeTraces({});
    setLatestRun(null);
  };

  const executeLlmStep = useCallback(
    async (params: {
      systemPrompt: string;
      userPrompt: string;
      temperature: number;
      maxTokens: number;
      engineOverride: 'auto' | 'local' | 'cloud';
    }): Promise<PromptEvalResult> => {
      const useLocal =
        params.engineOverride === 'local' ||
        (params.engineOverride === 'auto' && llmConfig.engine === 'local_llm');

      if (useLocal) {
        return runLocalWorkflowPrompt({
          config: llmConfig,
          authToken: localLlmAuthToken,
          systemPrompt: params.systemPrompt,
          userPrompt: params.userPrompt,
          temperature: params.temperature,
          maxTokens: params.maxTokens,
        });
      }

      const res = await fetch('/api/workflows/llm-step', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemPrompt: params.systemPrompt,
          userPrompt: params.userPrompt,
          temperature: params.temperature,
          maxTokens: params.maxTokens,
        }),
      });
      const data = (await res.json()) as Partial<PromptEvalResult> & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Cloud LLM step failed.');
      }
      return {
        text: data.text ?? '',
        durationMs: data.durationMs ?? 0,
        promptTokens: data.promptTokens ?? 0,
        outputTokens: data.outputTokens ?? 0,
        engineLabel: data.engineLabel ?? 'Gemini Cloud',
      };
    },
    [llmConfig, localLlmAuthToken],
  );

  const handleRunWorkflow = useCallback(async () => {
    if (!activeWorkflow || isRunning) return;
    setIsRunning(true);
    setLiveNodeTraces({});

    try {
      const trace = await executeWorkflowGraph({
        workflow: activeWorkflow,
        inputs: currentRunInputs,
        datasets: store.datasets,
        handlers: {
          runLlmStep: async ({ systemPrompt, userPrompt, temperature, maxTokens, engineOverride }) =>
            executeLlmStep({
              systemPrompt,
              userPrompt,
              temperature,
              maxTokens,
              engineOverride,
            }),
          fetchUrlStep: async ({ url, maxChars }) => {
            const res = await fetch('/api/workflows/fetch-url', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url, maxChars }),
            });
            const data = (await res.json()) as {
              url?: string;
              title?: string;
              text?: string;
              status?: number;
              error?: string;
            };
            if (!res.ok) {
              throw new Error(data.error || 'Failed to fetch public URL.');
            }
            return {
              url: data.url ?? url,
              title: data.title ?? url,
              text: data.text ?? '',
              status: data.status ?? 200,
            };
          },
          onNodeProgress: (nodeTrace) => {
            setLiveNodeTraces((prev) => ({ ...prev, [nodeTrace.nodeId]: nodeTrace }));
          },
        },
      });

      setLatestRun(trace);
      setStore((prev) => ({
        ...prev,
        runLogs: [trace, ...prev.runLogs].slice(0, 40),
      }));
    } finally {
      setIsRunning(false);
    }
  }, [activeWorkflow, isRunning, currentRunInputs, store.datasets, executeLlmStep]);

  const handleUpdateDatasets = useCallback(
    (updater: (prev: KnowledgeDataset[]) => KnowledgeDataset[]) => {
      setStore((prev) => ({ ...prev, datasets: updater(prev.datasets) }));
    },
    [],
  );

  const handleUpdatePromptIde = useCallback((next: PromptIdeState) => {
    setStore((prev) => ({ ...prev, promptIde: next }));
  }, []);

  const handleImportWorkflow = useCallback((wf: WorkflowDefinition) => {
    setStore((prev) => ({ ...prev, workflows: [wf, ...prev.workflows] }));
    setSelectedWorkflowId(wf.id);
    setLiveNodeTraces({});
    setLatestRun(null);
    setActiveTab('canvas');
  }, []);

  const handleRecordApiTrace = useCallback((trace: WorkflowRunTrace) => {
    setStore((prev) => ({ ...prev, runLogs: [trace, ...prev.runLogs].slice(0, 40) }));
  }, []);

  const totalDocs = useMemo(
    () => store.datasets.reduce((acc, d) => acc + d.documents.length, 0),
    [store.datasets],
  );

  const tabs: Array<{ id: WorkflowStudioTabId; label: string; icon: React.ReactNode; count?: number }> = [
    { id: 'canvas', label: 'Workflow Canvas', icon: <GitBranch className="w-4 h-4" /> },
    { id: 'knowledge', label: 'Knowledge (RAG)', icon: <Database className="w-4 h-4" />, count: totalDocs },
    { id: 'prompt_ide', label: 'Prompt IDE', icon: <Sparkles className="w-4 h-4" /> },
    { id: 'logs_api', label: 'Logs & API', icon: <Activity className="w-4 h-4" />, count: store.runLogs.length },
  ];

  return (
    <div className="h-full overflow-y-auto bg-[#FAFAFA] dark:bg-[#111114]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-4">
        {/* Top Studio Control Bar */}
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] px-4 py-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <label htmlFor="workflow-selector" className="sr-only">
                Select Workflow Pipeline
              </label>
              <select
                id="workflow-selector"
                value={activeWorkflow?.id ?? ''}
                onChange={(e) => {
                  setSelectedWorkflowId(e.target.value);
                  setLiveNodeTraces({});
                  setLatestRun(null);
                }}
                className="rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#111114] px-3 py-1.5 text-sm font-semibold text-zinc-900 dark:text-zinc-100 max-w-full sm:max-w-sm focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30"
              >
                {store.workflows.map((wf) => (
                  <option key={wf.id} value={wf.id}>
                    {wf.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={handleCreateBlankWorkflow}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                New Flow
              </button>

              {store.workflows.length > 1 && activeWorkflow && (
                <button
                  type="button"
                  onClick={handleDeleteActiveWorkflow}
                  aria-label={`Delete workflow ${activeWorkflow.name}`}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {onOpenModelHub && (
                <button
                  type="button"
                  onClick={onOpenModelHub}
                  className="text-xs font-mono text-zinc-600 dark:text-zinc-300 hover:text-blue-600 dark:hover:text-blue-400 whitespace-nowrap"
                >
                  Engine: {activeEngineLabel}
                </button>
              )}
            </div>
          </div>

          {activeWorkflow && (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {activeWorkflow.description}
            </p>
          )}

          {/* 4-Tab Segmented Navigation */}
          <div
            role="tablist"
            aria-label="Workflow Studio Sections"
            className="flex flex-nowrap sm:flex-wrap items-center gap-1 pt-2 border-t border-zinc-100 dark:border-zinc-800 overflow-x-auto pb-0.5 -mx-1 px-1"
          >
            {tabs.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selected
                      ? 'bg-[#1D4ED8] text-white'
                      : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/80'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                  {typeof tab.count === 'number' && (
                    <span
                      className={`font-mono tabular-nums text-xs ${
                        selected ? 'text-white/85' : 'text-zinc-500 dark:text-zinc-400'
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Section */}
        {activeTab === 'canvas' && activeWorkflow && (
          <WorkflowCanvasTab
            workflow={activeWorkflow}
            datasets={store.datasets}
            activeEngineLabel={activeEngineLabel}
            isRunning={isRunning}
            liveNodeTraces={liveNodeTraces}
            latestRun={latestRun}
            runInputs={currentRunInputs}
            onChangeRunInputs={(next) =>
              setRunInputsByWorkflow((prev) => ({ ...prev, [activeWorkflow.id]: next }))
            }
            onUpdateWorkflow={handleUpdateActiveWorkflow}
            onRunWorkflow={() => void handleRunWorkflow()}
          />
        )}

        {activeTab === 'knowledge' && (
          <KnowledgeBaseTab
            datasets={store.datasets}
            onUpdateDatasets={handleUpdateDatasets}
          />
        )}

        {activeTab === 'prompt_ide' && (
          <PromptIdeTab
            state={store.promptIde}
            activeEngineLabel={activeEngineLabel}
            onChangeState={handleUpdatePromptIde}
            onExecutePrompt={executeLlmStep}
          />
        )}

        {activeTab === 'logs_api' && activeWorkflow && (
          <WorkflowLogsApiTab
            workflow={activeWorkflow}
            datasets={store.datasets}
            runLogs={store.runLogs}
            runInputs={currentRunInputs}
            onClearLogs={() => setStore((prev) => ({ ...prev, runLogs: [] }))}
            onImportWorkflow={handleImportWorkflow}
            onRecordApiTrace={handleRecordApiTrace}
          />
        )}
      </div>
    </div>
  );
};
