import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  FileCode2,
  GitBranch,
  Globe,
  Link2,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
  Wrench,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  createWorkflowId,
  NODE_TYPE_META,
  type KnowledgeDataset,
  type StartInputField,
  type WorkflowConditionOperator,
  type WorkflowDefinition,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowNodeStatus,
  type WorkflowNodeTrace,
  type WorkflowNodeType,
  type WorkflowRunTrace,
  type WorkflowTransformOperation,
} from '../../lib/workflowEngine.ts';

interface WorkflowCanvasTabProps {
  workflow: WorkflowDefinition;
  datasets: KnowledgeDataset[];
  activeEngineLabel: string;
  isRunning: boolean;
  liveNodeTraces: Record<string, WorkflowNodeTrace>;
  latestRun: WorkflowRunTrace | null;
  runInputs: Record<string, string>;
  onChangeRunInputs: (next: Record<string, string>) => void;
  onUpdateWorkflow: (updater: (wf: WorkflowDefinition) => WorkflowDefinition) => void;
  onRunWorkflow: () => void;
}

const NODE_WIDTH = 208;
const NODE_HEIGHT = 82;

const ADDABLE_NODE_TYPES: WorkflowNodeType[] = [
  'knowledge',
  'http',
  'llm',
  'ifelse',
  'transform',
  'template',
  'output',
];

function renderNodeIcon(type: WorkflowNodeType) {
  switch (type) {
    case 'start':
      return <Play className="w-3.5 h-3.5" />;
    case 'knowledge':
      return <Database className="w-3.5 h-3.5" />;
    case 'http':
      return <Globe className="w-3.5 h-3.5" />;
    case 'llm':
      return <Sparkles className="w-3.5 h-3.5" />;
    case 'ifelse':
      return <GitBranch className="w-3.5 h-3.5" />;
    case 'transform':
      return <Wrench className="w-3.5 h-3.5" />;
    case 'template':
      return <FileCode2 className="w-3.5 h-3.5" />;
    case 'output':
      return <Terminal className="w-3.5 h-3.5" />;
  }
}

function statusDotClass(status: WorkflowNodeStatus): string {
  switch (status) {
    case 'running':
      return 'bg-blue-500';
    case 'completed':
      return 'bg-emerald-500';
    case 'skipped':
      return 'bg-zinc-400 dark:bg-zinc-600';
    case 'error':
      return 'bg-red-500';
    default:
      return 'bg-zinc-300 dark:bg-zinc-700';
  }
}

function statusLabel(status: WorkflowNodeStatus): string {
  switch (status) {
    case 'running':
      return 'Running';
    case 'completed':
      return 'Done';
    case 'skipped':
      return 'Skipped';
    case 'error':
      return 'Error';
    default:
      return 'Idle';
  }
}

export const WorkflowCanvasTab: React.FC<WorkflowCanvasTabProps> = ({
  workflow,
  datasets,
  activeEngineLabel,
  isRunning,
  liveNodeTraces,
  latestRun,
  runInputs,
  onChangeRunInputs,
  onUpdateWorkflow,
  onRunWorkflow,
}) => {
  const [selectedNodeId, setSelectedNodeId] = useState<string>(workflow.nodes[0]?.id ?? 'start');
  const [rightPanelMode, setRightPanelMode] = useState<'run' | 'inspect'>('run');
  const [zoom, setZoom] = useState<number>(0.82);
  const [connectTargetId, setConnectTargetId] = useState<string>('');
  const [connectHandle, setConnectHandle] = useState<'default' | 'true' | 'false'>('default');
  const [copiedOutput, setCopiedOutput] = useState<boolean>(false);
  const canvasScrollRef = useRef<HTMLDivElement | null>(null);

  const dragRef = useRef<{
    nodeId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const effectiveSelectedId = workflow.nodes.some((n) => n.id === selectedNodeId)
    ? selectedNodeId
    : workflow.nodes[0]?.id ?? '';

  const selectedNode = useMemo(
    () => workflow.nodes.find((n) => n.id === effectiveSelectedId) ?? null,
    [workflow.nodes, effectiveSelectedId],
  );

  const startNode = useMemo(
    () => workflow.nodes.find((n) => n.type === 'start') ?? null,
    [workflow.nodes],
  );

  const startFields: StartInputField[] = startNode?.config.inputs ?? [];

  // Compute canvas bounding size dynamically so all nodes fit without excess right scroll overflow
  const canvasBounds = useMemo(() => {
    const maxX = workflow.nodes.reduce((acc, n) => Math.max(acc, n.x + NODE_WIDTH + 48), 960);
    const maxY = workflow.nodes.reduce((acc, n) => Math.max(acc, n.y + NODE_HEIGHT + 72), 400);
    return { width: maxX, height: maxY };
  }, [workflow.nodes]);

  const handleFitView = () => {
    const containerWidth = canvasScrollRef.current?.clientWidth ?? 960;
    const fitted = Math.min(1.0, Math.max(0.76, Math.floor(((containerWidth - 24) / canvasBounds.width) * 100) / 100));
    setZoom(fitted);
  };

  useEffect(() => {
    const el = canvasScrollRef.current;
    if (!el) return;
    const cw = el.clientWidth;
    if (cw > 120) {
      const fitted = Math.min(1.0, Math.max(0.78, Math.floor(((cw - 24) / canvasBounds.width) * 100) / 100));
      setZoom(fitted);
    }
  }, [workflow.id, canvasBounds.width]);

  // Available upstream variable chips for quick insertion
  const availableVariableChips = useMemo(() => {
    const chips: string[] = [];
    for (const n of workflow.nodes) {
      if (n.id === effectiveSelectedId) continue;
      if (n.type === 'start') {
        for (const f of n.config.inputs ?? []) {
          chips.push(`{{#start.${f.key}#}}`);
        }
      } else if (n.type === 'knowledge') {
        chips.push(`{{#${n.id}.context#}}`, `{{#${n.id}.top_match#}}`, `{{#${n.id}.citations#}}`);
      } else if (n.type === 'http') {
        chips.push(`{{#${n.id}.body#}}`, `{{#${n.id}.title#}}`, `{{#${n.id}.url#}}`);
      } else if (n.type === 'llm') {
        chips.push(`{{#${n.id}.text#}}`);
      } else if (n.type === 'transform') {
        chips.push(`{{#${n.id}.result#}}`);
      } else if (n.type === 'template') {
        chips.push(`{{#${n.id}.output#}}`);
      } else if (n.type === 'ifelse') {
        chips.push(`{{#${n.id}.branch#}}`);
      }
    }
    return chips.slice(0, 14);
  }, [workflow.nodes, effectiveSelectedId]);

  const handlePointerDownNode = (e: React.PointerEvent, node: WorkflowNode) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelectedNodeId(node.id);
    dragRef.current = {
      nodeId: node.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: node.x,
      origY: node.y,
    };
  };

  const handlePointerMoveNode = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = (e.clientX - drag.startClientX) / zoom;
    const dy = (e.clientY - drag.startClientY) / zoom;
    const nextX = Math.max(20, Math.round((drag.origX + dx) / 10) * 10);
    const nextY = Math.max(20, Math.round((drag.origY + dy) / 10) * 10);
    onUpdateWorkflow((wf) => ({
      ...wf,
      nodes: wf.nodes.map((n) => (n.id === drag.nodeId ? { ...n, x: nextX, y: nextY } : n)),
    }));
  };

  const handlePointerUpNode = () => {
    dragRef.current = null;
  };

  const handleAddNode = (type: WorkflowNodeType) => {
    const id = createWorkflowId(type);
    const maxX = workflow.nodes.reduce((acc, n) => Math.max(acc, n.x), 40);
    const baseNode: WorkflowNode = {
      id,
      type,
      title: NODE_TYPE_META[type].label,
      subtitle: NODE_TYPE_META[type].shortLabel,
      x: Math.min(maxX + 240, 1280),
      y: 140 + ((workflow.nodes.length * 45) % 180),
      config:
        type === 'knowledge'
          ? { datasetId: datasets[0]?.id ?? '', queryTemplate: '{{#start.question#}}', topK: 3, minScore: 0.08 }
          : type === 'http'
            ? { urlTemplate: 'https://example.com', httpMethod: 'GET', maxChars: 3000 }
            : type === 'llm'
              ? {
                  engineOverride: 'auto',
                  temperature: 0.35,
                  maxTokens: 700,
                  systemPrompt: 'You are a concise analytical assistant.',
                  userPrompt: 'Summarize the upstream context clearly.',
                }
              : type === 'ifelse'
                ? { leftTemplate: '', operator: 'contains', rightValue: '' }
                : type === 'transform'
                  ? { operation: 'bullet_list', inputTemplate: '', expression: '' }
                  : type === 'template'
                    ? { templateBody: '## Summary\n\n' }
                    : type === 'output'
                      ? { outputLabel: 'Final Answer', outputTemplate: '' }
                      : {},
    };

    onUpdateWorkflow((wf) => {
      const nextEdges = [...wf.edges];
      if (effectiveSelectedId && effectiveSelectedId !== id) {
        const src = wf.nodes.find((n) => n.id === effectiveSelectedId);
        if (src && src.type !== 'output') {
          nextEdges.push({
            id: createWorkflowId('edge'),
            source: src.id,
            target: id,
            sourceHandle: src.type === 'ifelse' ? 'true' : 'default',
          });
        }
      }
      return {
        ...wf,
        updatedAt: new Date().toISOString(),
        nodes: [...wf.nodes, baseNode],
        edges: nextEdges,
      };
    });
    setSelectedNodeId(id);
    setRightPanelMode('inspect');
  };

  const handleDeleteNode = (nodeId: string) => {
    const target = workflow.nodes.find((n) => n.id === nodeId);
    if (!target || target.type === 'start') return;
    onUpdateWorkflow((wf) => ({
      ...wf,
      updatedAt: new Date().toISOString(),
      nodes: wf.nodes.filter((n) => n.id !== nodeId),
      edges: wf.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
    }));
    setSelectedNodeId(workflow.nodes[0]?.id ?? 'start');
  };

  const updateSelectedNode = (patch: Partial<WorkflowNode>) => {
    if (!selectedNode) return;
    onUpdateWorkflow((wf) => ({
      ...wf,
      updatedAt: new Date().toISOString(),
      nodes: wf.nodes.map((n) => (n.id === selectedNode.id ? { ...n, ...patch } : n)),
    }));
  };

  const updateSelectedConfig = (patch: Partial<WorkflowNode['config']>) => {
    if (!selectedNode) return;
    updateSelectedNode({ config: { ...selectedNode.config, ...patch } });
  };

  const handleAddEdge = () => {
    if (!selectedNode || !connectTargetId || connectTargetId === selectedNode.id) return;
    const handle = selectedNode.type === 'ifelse' ? connectHandle : 'default';
    const exists = workflow.edges.some(
      (e) => e.source === selectedNode.id && e.target === connectTargetId && (e.sourceHandle ?? 'default') === handle,
    );
    if (exists) return;
    onUpdateWorkflow((wf) => ({
      ...wf,
      updatedAt: new Date().toISOString(),
      edges: [
        ...wf.edges,
        {
          id: createWorkflowId('edge'),
          source: selectedNode.id,
          target: connectTargetId,
          sourceHandle: handle,
        },
      ],
    }));
    setConnectTargetId('');
  };

  const handleRemoveEdge = (edgeId: string) => {
    onUpdateWorkflow((wf) => ({
      ...wf,
      updatedAt: new Date().toISOString(),
      edges: wf.edges.filter((e) => e.id !== edgeId),
    }));
  };

  const handleCopyFinalOutput = async () => {
    if (!latestRun?.finalOutput) return;
    try {
      await navigator.clipboard.writeText(latestRun.finalOutput);
      setCopiedOutput(true);
      setTimeout(() => setCopiedOutput(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const nodeMap = useMemo(() => {
    const map = new Map<string, WorkflowNode>();
    for (const n of workflow.nodes) map.set(n.id, n);
    return map;
  }, [workflow.nodes]);

  const outgoingEdges = useMemo(
    () => (selectedNode ? workflow.edges.filter((e) => e.source === selectedNode.id) : []),
    [workflow.edges, selectedNode],
  );

  return (
    <div className="space-y-4">
      {/* Top: Full-Width Visual DAG Canvas */}
      <div className="flex flex-col rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] overflow-hidden">
        {/* Canvas Toolbar */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 px-3.5 py-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#111114]/70">
          <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 min-w-0 overflow-x-auto pb-0.5 sm:pb-0">
            <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400 mr-1 whitespace-nowrap shrink-0">
              Add node
            </span>
            {ADDABLE_NODE_TYPES.map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => handleAddNode(type)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                {NODE_TYPE_META[type].shortLabel}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400 mr-1">
              {workflow.nodes.length} nodes · {workflow.edges.length} edges
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.1) * 100) / 100))}
              aria-label="Zoom out canvas"
              className="p-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-300 w-10 text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.25, Math.round((z + 0.1) * 100) / 100))}
              aria-label="Zoom in canvas"
              className="p-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleFitView}
              aria-label="Fit workflow to view"
              className="px-2 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              Fit
            </button>
          </div>
        </div>

        {/* Scrollable Interactive Canvas Surface */}
        <div
          ref={canvasScrollRef}
          data-testid="workflow-canvas-surface"
          className="relative flex-1 overflow-auto bg-[#FAFAFA] dark:bg-[#111114] min-h-[360px] sm:min-h-[420px]"
          style={{
            backgroundImage:
              'radial-gradient(circle, rgba(148, 163, 184, 0.28) 1px, transparent 1px)',
            backgroundSize: '22px 22px',
          }}
        >
          <div
            className="relative origin-top-left"
            style={{
              width: `${canvasBounds.width * zoom}px`,
              height: `${canvasBounds.height * zoom}px`,
            }}
          >
            <div
              className="absolute inset-0 origin-top-left"
              style={{
                width: `${canvasBounds.width}px`,
                height: `${canvasBounds.height}px`,
                transform: `scale(${zoom})`,
              }}
            >
              {/* SVG Cubic Bezier Connectors */}
              <svg
                width={canvasBounds.width}
                height={canvasBounds.height}
                className="absolute inset-0 pointer-events-none"
                aria-hidden="true"
              >
                {workflow.edges.map((edge: WorkflowEdge) => {
                  const src = nodeMap.get(edge.source);
                  const tgt = nodeMap.get(edge.target);
                  if (!src || !tgt) return null;

                  const x1 = src.x + NODE_WIDTH;
                  const yOffset =
                    src.type === 'ifelse'
                      ? edge.sourceHandle === 'false'
                        ? NODE_HEIGHT * 0.72
                        : NODE_HEIGHT * 0.3
                      : NODE_HEIGHT / 2;
                  const y1 = src.y + yOffset;
                  const x2 = tgt.x;
                  const y2 = tgt.y + NODE_HEIGHT / 2;
                  const dx = Math.max(54, Math.abs(x2 - x1) * 0.45);
                  const pathD = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

                  const targetTrace = liveNodeTraces[tgt.id];
                  const isExecuted = targetTrace?.status === 'completed';
                  const isSkipped = targetTrace?.status === 'skipped';

                  const strokeColor = isExecuted
                    ? '#10B981'
                    : isSkipped
                      ? '#94A3B8'
                      : edge.sourceHandle === 'true'
                        ? '#2563EB'
                        : edge.sourceHandle === 'false'
                          ? '#D97706'
                          : '#64748B';

                  return (
                    <g key={edge.id}>
                      <path
                        d={pathD}
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth={isExecuted ? 2.5 : 1.75}
                        strokeDasharray={isSkipped ? '5 4' : undefined}
                        opacity={isSkipped ? 0.45 : 0.85}
                      />
                      <circle cx={x2} cy={y2} r={3.5} fill={strokeColor} />
                    </g>
                  );
                })}
              </svg>

              {/* Draggable Workflow Nodes */}
              {workflow.nodes.map((node) => {
                const meta = NODE_TYPE_META[node.type];
                const isSelected = node.id === effectiveSelectedId;
                const trace = liveNodeTraces[node.id];
                const status: WorkflowNodeStatus = trace?.status ?? 'idle';

                return (
                  <div
                    key={node.id}
                    data-testid={`workflow-node-${node.id}`}
                    style={{
                      left: `${node.x}px`,
                      top: `${node.y}px`,
                      width: `${NODE_WIDTH}px`,
                      minHeight: `${NODE_HEIGHT}px`,
                    }}
                    onPointerDown={(e) => handlePointerDownNode(e, node)}
                    onPointerMove={handlePointerMoveNode}
                    onPointerUp={handlePointerUpNode}
                    onClick={() => {
                      setSelectedNodeId(node.id);
                      setRightPanelMode('inspect');
                    }}
                    className={`absolute select-none cursor-grab active:cursor-grabbing rounded-lg border bg-white dark:bg-[#18181B] p-3 transition-shadow ${
                      isSelected
                        ? 'border-blue-600 dark:border-blue-500 ring-2 ring-blue-500/20 shadow-md'
                        : status === 'completed'
                          ? 'border-emerald-500/70 dark:border-emerald-500/60 shadow-sm'
                          : status === 'error'
                            ? 'border-red-500 shadow-sm'
                            : 'border-zinc-200 dark:border-zinc-700/90 hover:border-zinc-300 dark:hover:border-zinc-600 shadow-sm'
                    } ${status === 'skipped' ? 'opacity-55' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <div className={`inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase ${meta.accentText}`}>
                        {renderNodeIcon(node.type)}
                        <span>{meta.shortLabel}</span>
                      </div>
                      <div className="inline-flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                        <span className={`w-2 h-2 rounded-full ${statusDotClass(status)}`} />
                        <span>
                          {status === 'completed' && trace
                            ? `${trace.durationMs}ms`
                            : statusLabel(status)}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedNodeId(node.id);
                        setRightPanelMode('inspect');
                      }}
                      className="block w-full text-left text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate hover:text-blue-600 dark:hover:text-blue-400"
                    >
                      {node.title}
                    </button>

                    <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 truncate">
                      {trace?.summary || node.subtitle || meta.description}
                    </div>
                  </div>
                );
              })}

              {/* Branch Labels Layer (above nodes so tight horizontal spacing never clips TRUE/FALSE) */}
              {workflow.edges.map((edge: WorkflowEdge) => {
                const src = nodeMap.get(edge.source);
                const tgt = nodeMap.get(edge.target);
                if (!src || !tgt || src.type !== 'ifelse') return null;

                const x1 = src.x + NODE_WIDTH;
                const y1 = src.y + (edge.sourceHandle === 'false' ? NODE_HEIGHT * 0.72 : NODE_HEIGHT * 0.3);
                const x2 = tgt.x;
                const y2 = tgt.y + NODE_HEIGHT / 2;
                const midX = (x1 + x2) / 2;
                const midY = (y1 + y2) / 2;
                const isFalse = edge.sourceHandle === 'false';

                return (
                  <span
                    key={`label-${edge.id}`}
                    style={{
                      left: `${midX}px`,
                      top: `${midY}px`,
                    }}
                    className={`pointer-events-none select-none absolute -translate-x-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded text-[11px] font-semibold leading-none border shadow-sm z-10 ${
                      isFalse
                        ? 'bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border-amber-400 dark:border-amber-700'
                        : 'bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border-blue-400 dark:border-blue-700'
                    }`}
                  >
                    {isFalse ? 'FALSE' : 'TRUE'}
                  </span>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bottom Canvas Hint Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/60 text-xs text-zinc-500 dark:text-zinc-400">
          <span>Drag nodes to arrange · Click any node to edit prompts, RAG retrieval, or branch logic</span>
          <span className="font-mono text-xs">Active LLM: {activeEngineLabel}</span>
        </div>
      </div>

      {/* Bottom: Test Run & Node Inspector Panel */}
      <div className="flex flex-col rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] overflow-hidden">
        {/* Mode Switcher */}
        <div className="flex items-center border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#111114] px-2 pt-2 gap-1">
          <button
            type="button"
            onClick={() => setRightPanelMode('run')}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              rightPanelMode === 'run'
                ? 'border-[#1D4ED8] text-[#1D4ED8] dark:text-[#60A5FA] bg-white dark:bg-[#18181B]'
                : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            <Play className="w-3.5 h-3.5" />
            Test Run
          </button>
          <button
            type="button"
            onClick={() => setRightPanelMode('inspect')}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              rightPanelMode === 'inspect'
                ? 'border-[#1D4ED8] text-[#1D4ED8] dark:text-[#60A5FA] bg-white dark:bg-[#18181B]'
                : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Node Inspector
          </button>
        </div>

        {/* Panel Body */}
        <div className="p-4 space-y-4">
          {rightPanelMode === 'run' ? (
            <>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Workflow Inputs
                  </h3>
                  <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                    {startFields.length} field{startFields.length === 1 ? '' : 's'}
                  </span>
                </div>

                {startFields.length === 0 ? (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    No input fields defined on the Start node.
                  </p>
                ) : (
                  startFields.map((field) => {
                    const inputId = `wf-input-${field.key}`;
                    const val = runInputs[field.key] ?? field.defaultValue ?? '';
                    return (
                      <div key={field.key} className="space-y-1">
                        <label
                          htmlFor={inputId}
                          className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                        >
                          {field.label}
                          <span className="ml-1.5 font-mono text-xs text-zinc-400 dark:text-zinc-500">
                            {field.key}
                          </span>
                        </label>
                        {field.type === 'select' && field.options?.length ? (
                          <select
                            id={inputId}
                            value={val}
                            onChange={(e) =>
                              onChangeRunInputs({ ...runInputs, [field.key]: e.target.value })
                            }
                            className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                          >
                            {field.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : field.type === 'textarea' ? (
                          <textarea
                            id={inputId}
                            rows={3}
                            value={val}
                            placeholder={field.placeholder}
                            onChange={(e) =>
                              onChangeRunInputs({ ...runInputs, [field.key]: e.target.value })
                            }
                            className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        ) : (
                          <input
                            id={inputId}
                            type={field.type === 'number' ? 'number' : 'text'}
                            value={val}
                            placeholder={field.placeholder}
                            onChange={(e) =>
                              onChangeRunInputs({ ...runInputs, [field.key]: e.target.value })
                            }
                            className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        )}
                      </div>
                    );
                  })
                )}

                <button
                  type="button"
                  disabled={isRunning}
                  onClick={onRunWorkflow}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white px-4 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                  {isRunning ? 'Executing Pipeline…' : 'Run Workflow'}
                </button>
              </div>

              {/* Execution Result & Step Timeline */}
              {latestRun && latestRun.workflowId === workflow.id && (
                <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      {latestRun.status === 'completed' ? 'Run Completed' : 'Run Failed'}
                      <span className="ml-2 font-mono font-normal tabular-nums text-zinc-500 dark:text-zinc-400">
                        {latestRun.totalDurationMs}ms
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyFinalOutput}
                      className="inline-flex items-center gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-blue-600 dark:hover:text-blue-400"
                    >
                      {copiedOutput ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedOutput ? 'Copied' : 'Copy Output'}
                    </button>
                  </div>

                  <div
                    data-testid="workflow-final-output"
                    className="rounded-lg border border-zinc-200 dark:border-zinc-700/80 bg-zinc-50 dark:bg-zinc-900/70 p-3 text-xs leading-relaxed text-zinc-800 dark:text-zinc-200 whitespace-pre-wrap max-h-56 overflow-y-auto"
                  >
                    {latestRun.finalOutput}
                  </div>

                  <div className="space-y-1.5">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      Step Execution Trace
                    </h4>
                    <div className="divide-y divide-zinc-100 dark:divide-zinc-800 rounded-lg border border-zinc-200 dark:border-zinc-800">
                      {latestRun.nodeTraces.map((step) => (
                        <div key={step.nodeId} className="px-3 py-2 flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className={`w-2 h-2 rounded-full shrink-0 ${statusDotClass(step.status)}`} />
                              <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200 truncate">
                                {step.title}
                              </span>
                            </div>
                            {step.summary && (
                              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                                {step.summary}
                              </p>
                            )}
                          </div>
                          <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400 shrink-0">
                            {step.status === 'skipped' ? 'Skipped' : `${step.durationMs}ms`}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : selectedNode ? (
            <div className="space-y-4">
              {/* Node Header */}
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-zinc-200 dark:border-zinc-800">
                <div className="min-w-0">
                  <div className={`inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider ${NODE_TYPE_META[selectedNode.type].accentText}`}>
                    {renderNodeIcon(selectedNode.type)}
                    {NODE_TYPE_META[selectedNode.type].label}
                  </div>
                  <p className="text-xs font-mono text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Node ID: {selectedNode.id}
                  </p>
                </div>
                {selectedNode.type !== 'start' && (
                  <button
                    type="button"
                    onClick={() => handleDeleteNode(selectedNode.id)}
                    aria-label={`Delete node ${selectedNode.title}`}
                    className="p-1.5 rounded-md text-zinc-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Title & Subtitle */}
              <div className="space-y-2.5">
                <div>
                  <label
                    htmlFor="node-title-input"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                  >
                    Node Title
                  </label>
                  <input
                    id="node-title-input"
                    type="text"
                    value={selectedNode.title}
                    onChange={(e) => updateSelectedNode({ title: e.target.value })}
                    className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-100"
                  />
                </div>
              </div>

              {/* Upstream Variable Pool Reference */}
              {selectedNode.type !== 'start' && availableVariableChips.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Available Upstream Variables (Click to Copy)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {availableVariableChips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(chip);
                        }}
                        title="Copy variable placeholder"
                        className="px-2 py-0.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/80 text-xs font-mono text-blue-700 dark:text-blue-300 hover:border-blue-400"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Type-Specific Configuration */}
              {selectedNode.type === 'start' && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Input Fields
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const existing = selectedNode.config.inputs ?? [];
                        const nextKey = `input_${existing.length + 1}`;
                        updateSelectedConfig({
                          inputs: [
                            ...existing,
                            { key: nextKey, label: `Input ${existing.length + 1}`, type: 'text', defaultValue: '' },
                          ],
                        });
                      }}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Field
                    </button>
                  </div>
                  {(selectedNode.config.inputs ?? []).map((field, idx) => (
                    <div
                      key={`${field.key}-${idx}`}
                      className="rounded-lg border border-zinc-200 dark:border-zinc-700 p-2.5 space-y-2 bg-zinc-50/50 dark:bg-zinc-900/40"
                    >
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          aria-label={`Field key ${idx + 1}`}
                          value={field.key}
                          onChange={(e) => {
                            const next = [...(selectedNode.config.inputs ?? [])];
                            next[idx] = { ...field, key: e.target.value.replace(/[^a-zA-Z0-9_]/g, '') };
                            updateSelectedConfig({ inputs: next });
                          }}
                          placeholder="var_key"
                          className="rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                        />
                        <input
                          type="text"
                          aria-label={`Field label ${idx + 1}`}
                          value={field.label}
                          onChange={(e) => {
                            const next = [...(selectedNode.config.inputs ?? [])];
                            next[idx] = { ...field, label: e.target.value };
                            updateSelectedConfig({ inputs: next });
                          }}
                          placeholder="Display label"
                          className="rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1 text-xs text-zinc-900 dark:text-zinc-100"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          aria-label={`Default value ${idx + 1}`}
                          value={field.defaultValue ?? ''}
                          onChange={(e) => {
                            const next = [...(selectedNode.config.inputs ?? [])];
                            next[idx] = { ...field, defaultValue: e.target.value };
                            updateSelectedConfig({ inputs: next });
                          }}
                          placeholder="Default value"
                          className="flex-1 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1 text-xs text-zinc-900 dark:text-zinc-100"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = (selectedNode.config.inputs ?? []).filter((_, i) => i !== idx);
                            updateSelectedConfig({ inputs: next });
                          }}
                          aria-label={`Remove input field ${field.label}`}
                          className="p-1 text-zinc-400 hover:text-red-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {selectedNode.type === 'knowledge' && (
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="rag-dataset-select"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                    >
                      Knowledge Base Dataset
                    </label>
                    <select
                      id="rag-dataset-select"
                      value={selectedNode.config.datasetId ?? datasets[0]?.id ?? ''}
                      onChange={(e) => updateSelectedConfig({ datasetId: e.target.value })}
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-100"
                    >
                      {datasets.map((ds) => (
                        <option key={ds.id} value={ds.id}>
                          {ds.name} ({ds.documents.length} docs)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="rag-query-template"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                    >
                      Query Template
                    </label>
                    <textarea
                      id="rag-query-template"
                      rows={2}
                      value={selectedNode.config.queryTemplate ?? ''}
                      onChange={(e) => updateSelectedConfig({ queryTemplate: e.target.value })}
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="rag-topk-input"
                        className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                      >
                        Top-K Chunks
                      </label>
                      <input
                        id="rag-topk-input"
                        type="number"
                        min={1}
                        max={10}
                        value={selectedNode.config.topK ?? 3}
                        onChange={(e) => updateSelectedConfig({ topK: Number(e.target.value) || 3 })}
                        className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-sm font-mono tabular-nums text-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="rag-minscore-input"
                        className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                      >
                        Min Score (0–1)
                      </label>
                      <input
                        id="rag-minscore-input"
                        type="number"
                        step={0.05}
                        min={0}
                        max={0.95}
                        value={selectedNode.config.minScore ?? 0.08}
                        onChange={(e) => updateSelectedConfig({ minScore: Number(e.target.value) || 0.08 })}
                        className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-sm font-mono tabular-nums text-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                  </div>
                </div>
              )}

              {selectedNode.type === 'http' && (
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="http-url-template"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                    >
                      Public URL Template (GET, SSRF-Protected)
                    </label>
                    <input
                      id="http-url-template"
                      type="text"
                      value={selectedNode.config.urlTemplate ?? ''}
                      onChange={(e) => updateSelectedConfig({ urlTemplate: e.target.value })}
                      placeholder="{{#start.website_url#}}"
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="http-maxchars"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                    >
                      Max Extracted Characters
                    </label>
                    <input
                      id="http-maxchars"
                      type="number"
                      min={300}
                      max={12000}
                      step={200}
                      value={selectedNode.config.maxChars ?? 3200}
                      onChange={(e) => updateSelectedConfig({ maxChars: Number(e.target.value) || 3200 })}
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-sm font-mono tabular-nums text-zinc-900 dark:text-zinc-100"
                    />
                  </div>
                </div>
              )}

              {selectedNode.type === 'llm' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="llm-engine-override"
                        className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                      >
                        Model Engine
                      </label>
                      <select
                        id="llm-engine-override"
                        value={selectedNode.config.engineOverride ?? 'auto'}
                        onChange={(e) =>
                          updateSelectedConfig({
                            engineOverride: e.target.value as 'auto' | 'local' | 'cloud',
                          })
                        }
                        className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-900 dark:text-zinc-100"
                      >
                        <option value="auto">Auto ({activeEngineLabel})</option>
                        <option value="local">Local LLM (Ollama)</option>
                        <option value="cloud">Gemini Cloud</option>
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="llm-temp-input"
                        className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                      >
                        Temperature ({selectedNode.config.temperature ?? 0.35})
                      </label>
                      <input
                        id="llm-temp-input"
                        type="range"
                        min={0}
                        max={1.2}
                        step={0.05}
                        value={selectedNode.config.temperature ?? 0.35}
                        onChange={(e) => updateSelectedConfig({ temperature: Number(e.target.value) })}
                        className="w-full mt-1.5 accent-blue-600"
                      />
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="llm-system-prompt"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                    >
                      System Prompt
                    </label>
                    <textarea
                      id="llm-system-prompt"
                      rows={3}
                      value={selectedNode.config.systemPrompt ?? ''}
                      onChange={(e) => updateSelectedConfig({ systemPrompt: e.target.value })}
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="llm-user-prompt"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                    >
                      User Prompt Template
                    </label>
                    <textarea
                      id="llm-user-prompt"
                      rows={5}
                      value={selectedNode.config.userPrompt ?? ''}
                      onChange={(e) => updateSelectedConfig({ userPrompt: e.target.value })}
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                    />
                  </div>
                </div>
              )}

              {selectedNode.type === 'ifelse' && (
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="ifelse-left"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                    >
                      Left Expression / Variable
                    </label>
                    <input
                      id="ifelse-left"
                      type="text"
                      value={selectedNode.config.leftTemplate ?? ''}
                      onChange={(e) => updateSelectedConfig({ leftTemplate: e.target.value })}
                      placeholder="{{#start.brand_tier#}}"
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="ifelse-op"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                    >
                      Operator
                    </label>
                    <select
                      id="ifelse-op"
                      value={selectedNode.config.operator ?? 'contains'}
                      onChange={(e) =>
                        updateSelectedConfig({ operator: e.target.value as WorkflowConditionOperator })
                      }
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-100"
                    >
                      <option value="contains">Contains</option>
                      <option value="not_contains">Does not contain</option>
                      <option value="equals">Equals</option>
                      <option value="not_equals">Not equals</option>
                      <option value="gt">Greater than (&gt;)</option>
                      <option value="lt">Less than (&lt;)</option>
                      <option value="is_not_empty">Is not empty</option>
                      <option value="is_empty">Is empty</option>
                      <option value="regex">Matches regex</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="ifelse-right"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                    >
                      Comparison Value
                    </label>
                    <input
                      id="ifelse-right"
                      type="text"
                      value={selectedNode.config.rightValue ?? ''}
                      onChange={(e) => updateSelectedConfig({ rightValue: e.target.value })}
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                    />
                  </div>
                </div>
              )}

              {selectedNode.type === 'transform' && (
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="transform-op"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                    >
                      Deterministic Operation (Zero-Eval)
                    </label>
                    <select
                      id="transform-op"
                      value={selectedNode.config.operation ?? 'bullet_list'}
                      onChange={(e) =>
                        updateSelectedConfig({
                          operation: e.target.value as WorkflowTransformOperation,
                        })
                      }
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-100"
                    >
                      <option value="bullet_list">Format as Bullet List</option>
                      <option value="extract_json_path">Extract JSON Path</option>
                      <option value="regex_extract">Regex Extract Matches</option>
                      <option value="math_eval">Safe Math Expression</option>
                      <option value="word_count">Word Count</option>
                      <option value="split_lines">Split Lines to JSON Array</option>
                      <option value="trim">Normalize Whitespace</option>
                      <option value="uppercase">Uppercase</option>
                      <option value="lowercase">Lowercase</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="transform-input"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                    >
                      Input Template
                    </label>
                    <textarea
                      id="transform-input"
                      rows={2}
                      value={selectedNode.config.inputTemplate ?? ''}
                      onChange={(e) => updateSelectedConfig({ inputTemplate: e.target.value })}
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                    />
                  </div>
                  {(selectedNode.config.operation === 'extract_json_path' ||
                    selectedNode.config.operation === 'regex_extract' ||
                    selectedNode.config.operation === 'math_eval') && (
                    <div>
                      <label
                        htmlFor="transform-expr"
                        className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                      >
                        Path / Pattern / Math Formula
                      </label>
                      <input
                        id="transform-expr"
                        type="text"
                        value={selectedNode.config.expression ?? ''}
                        onChange={(e) => updateSelectedConfig({ expression: e.target.value })}
                        placeholder="e.g. data.price or (1999 - 1499) / 1999 * 100"
                        className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                  )}
                </div>
              )}

              {selectedNode.type === 'template' && (
                <div>
                  <label
                    htmlFor="template-body"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                  >
                    Template Body (Markdown / Text)
                  </label>
                  <textarea
                    id="template-body"
                    rows={6}
                    value={selectedNode.config.templateBody ?? ''}
                    onChange={(e) => updateSelectedConfig({ templateBody: e.target.value })}
                    className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                  />
                </div>
              )}

              {selectedNode.type === 'output' && (
                <div>
                  <label
                    htmlFor="output-template"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                  >
                    Output Variable Template
                  </label>
                  <textarea
                    id="output-template"
                    rows={4}
                    value={selectedNode.config.outputTemplate ?? ''}
                    onChange={(e) => updateSelectedConfig({ outputTemplate: e.target.value })}
                    className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                  />
                </div>
              )}

              {/* Outgoing Connections Editor */}
              {selectedNode.type !== 'output' && (
                <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    <Link2 className="w-3.5 h-3.5" />
                    Outgoing Connections
                  </div>
                  {outgoingEdges.length > 0 && (
                    <div className="space-y-1">
                      {outgoingEdges.map((edge) => {
                        const targetNode = nodeMap.get(edge.target);
                        return (
                          <div
                            key={edge.id}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 text-xs"
                          >
                            <span className="truncate text-zinc-700 dark:text-zinc-200">
                              {selectedNode.type === 'ifelse'
                                ? `${(edge.sourceHandle ?? 'true').toUpperCase()} → `
                                : '→ '}
                              {targetNode?.title ?? edge.target}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemoveEdge(edge.id)}
                              aria-label={`Remove edge to ${targetNode?.title ?? edge.target}`}
                              className="text-zinc-400 hover:text-red-500 shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="flex items-center gap-1.5">
                    {selectedNode.type === 'ifelse' && (
                      <select
                        aria-label="Branch handle"
                        value={connectHandle}
                        onChange={(e) =>
                          setConnectHandle(e.target.value as 'default' | 'true' | 'false')
                        }
                        className="rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs text-zinc-900 dark:text-zinc-100"
                      >
                        <option value="true">TRUE</option>
                        <option value="false">FALSE</option>
                      </select>
                    )}
                    <select
                      aria-label="Target node to connect"
                      value={connectTargetId}
                      onChange={(e) => setConnectTargetId(e.target.value)}
                      className="flex-1 min-w-0 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-xs text-zinc-900 dark:text-zinc-100"
                    >
                      <option value="">Connect to node…</option>
                      {workflow.nodes
                        .filter((n) => n.id !== selectedNode.id && n.type !== 'start')
                        .map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.title} ({n.type})
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleAddEdge}
                      disabled={!connectTargetId}
                      className="px-2.5 py-1.5 rounded-md bg-[#1D4ED8] hover:bg-[#1E40AF] text-white disabled:opacity-40 text-xs font-medium whitespace-nowrap"
                    >
                      Link
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};
