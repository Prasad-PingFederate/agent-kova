/**
 * Pure live thinking & build-progress state machine for real-time agent streaming
 * across both Gemini Cloud NDJSON streams and Local Ollama runs.
 */

export type LiveStepStatus = 'running' | 'completed' | 'error';

export interface LiveBuildStep {
  id: string;
  toolName: string;
  label: string;
  target?: string;
  detail?: string;
  status: LiveStepStatus;
  durationMs?: number;
  kind: 'read' | 'write' | 'test' | 'search' | 'artifact' | 'compute' | 'tool';
}

export interface LiveActivityState {
  phase: string;
  detail?: string;
  model?: string;
  thinkingText: string;
  streamedText: string;
  tokensPerSec?: number;
  outputTokens: number;
  steps: LiveBuildStep[];
  touchedFiles: Array<{ path: string; action: 'created' | 'edited' | 'deleted' }>;
  startedAt: number;
}

export type AgentLiveEvent =
  | { type: 'phase'; label?: string; phase?: string; detail?: string; model?: string }
  | { type: 'thought'; text: string; append?: boolean }
  | {
      type: 'tool_start';
      id: string;
      toolName: string;
      label: string;
      detail?: string;
      target?: string;
      targetPath?: string;
    }
  | {
      type: 'tool_done';
      id: string;
      toolName: string;
      label: string;
      detail?: string;
      target?: string;
      outputSummary?: string;
      status: 'completed' | 'error';
      durationMs: number;
    }
  | { type: 'file_change'; path: string; action: 'created' | 'edited' | 'deleted' }
  | { type: 'text_delta'; text: string; tokensPerSec?: number; outputTokens?: number; model?: string }
  | { type: 'result'; payload: unknown }
  | { type: 'error'; error: string };

export function createInitialLiveActivity(
  phase: string,
  model?: string,
  startedAt = Date.now(),
): LiveActivityState {
  return {
    phase,
    model,
    thinkingText: '',
    streamedText: '',
    outputTokens: 0,
    steps: [],
    touchedFiles: [],
    startedAt,
  };
}

export function classifyToolKind(toolName: string): LiveBuildStep['kind'] {
  const n = toolName.toLowerCase();
  if (n.includes('artifact')) {
    return 'artifact';
  }
  if (n.includes('write') || n.includes('patch') || n.includes('edit') || n.includes('delete')) {
    return 'write';
  }
  if (n.includes('verify') || n.includes('test') || n.includes('audit')) {
    return 'test';
  }
  if (n.includes('read') || n.includes('list') || n.includes('grep') || n.includes('find') || n.includes('recall')) {
    return 'read';
  }
  if (n.includes('web') || n.includes('search')) {
    return 'search';
  }
  if (n.includes('compute') || n.includes('stem')) {
    return 'compute';
  }
  return 'tool';
}

/**
 * Produces a concise, human-friendly "what Kova is doing right now" label when a tool begins.
 */
export function describeToolStartAction(
  toolName: string,
  args: Record<string, unknown>,
): { label: string; target?: string; detail?: string; targetPath?: string } {
  const path = typeof args.path === 'string' ? args.path.trim() : undefined;
  const query = typeof args.query === 'string' ? args.query.trim() : undefined;
  const pattern = typeof args.pattern === 'string' ? args.pattern.trim() : undefined;
  const title = typeof args.title === 'string' ? args.title.trim() : undefined;

  switch (toolName) {
    case 'code_list_files':
      return { label: 'Scanning project file structure…' };
    case 'code_read_file':
      return { label: `Reading ${path || 'file'}…`, target: path };
    case 'code_grep':
      return { label: `Searching codebase for "${(pattern || '').slice(0, 36)}"…`, target: pattern };
    case 'code_edit_patch':
      return { label: `Editing ${path || 'file'}…`, target: path };
    case 'code_write_file':
      return { label: `Building ${path || 'file'}…`, target: path };
    case 'code_delete_file':
      return { label: `Removing ${path || 'file'}…`, target: path };
    case 'code_run_verify':
      return { label: 'Running TypeScript & unit tests in isolated sandbox…' };
    case 'code_audit_defects':
      return { label: 'Auditing code for security & logic defects…' };
    case 'code_find_features':
      return { label: 'Mapping exported functions & test coverage…' };
    case 'artifact_write':
      return { label: `Building artifact: ${(title || 'deliverable').slice(0, 48)}…`, target: title };
    case 'web_research':
      return { label: `Researching web: "${(query || '').slice(0, 44)}"…`, target: query };
    case 'memory_recall':
      return { label: `Recalling memory: "${(query || '').slice(0, 40)}"…`, target: query };
    case 'memory_store':
      return { label: `Saving to Memory Vault: ${(title || 'note').slice(0, 42)}…`, target: title };
    case 'skill_load':
      return { label: `Loading skill instructions (${String(args.slug ?? '')})…` };
    case 'skill_create':
      return { label: `Creating reusable skill: ${String(args.name ?? '').slice(0, 40)}…` };
    case 'sandbox_compute':
    case 'stem_solve':
      return { label: 'Running deterministic math/STEM solver…' };
    case 'delegate_subtask':
      return { label: `Delegating subtask: ${String(args.task ?? '').slice(0, 42)}…` };
    case 'session_search':
      return { label: `Searching prior sessions for "${(query || '').slice(0, 36)}"…` };
    case 'schedule_create':
      return { label: `Scheduling task: ${String(args.name ?? '').slice(0, 40)}…` };
    default:
      return { label: `Running ${toolName}…` };
  }
}

/**
 * Pure reducer that applies a streaming AgentLiveEvent to the current LiveActivityState.
 */
export function applyLiveEvent(
  state: LiveActivityState,
  event: AgentLiveEvent,
): LiveActivityState {
  switch (event.type) {
    case 'phase':
      return {
        ...state,
        phase: event.label ?? event.phase ?? state.phase,
        detail: event.detail ?? state.detail,
        model: event.model ?? state.model,
      };

    case 'thought': {
      const incoming = event.text.trim();
      if (!incoming) return state;
      const shouldAppend = event.append !== false;
      const nextThinking = shouldAppend
        ? state.thinkingText
          ? `${state.thinkingText}\n\n${incoming}`
          : incoming
        : incoming;
      return {
        ...state,
        thinkingText: nextThinking,
      };
    }

    case 'tool_start': {
      const step: LiveBuildStep = {
        id: event.id,
        toolName: event.toolName,
        label: event.label,
        target: event.target ?? event.targetPath,
        detail: event.detail,
        status: 'running',
        kind: classifyToolKind(event.toolName),
      };
      return {
        ...state,
        phase: event.label,
        steps: [...state.steps, step],
      };
    }

    case 'tool_done': {
      const detailText = event.outputSummary ?? event.detail;
      const exists = state.steps.some((s) => s.id === event.id);
      const nextSteps: LiveBuildStep[] = exists
        ? state.steps.map((s) =>
            s.id === event.id
              ? {
                  ...s,
                  label: event.label,
                  detail: detailText ?? s.detail,
                  status: event.status,
                  durationMs: event.durationMs,
                }
              : s,
          )
        : [
            ...state.steps,
            {
              id: event.id,
              toolName: event.toolName,
              label: event.label,
              target: event.target,
              detail: detailText,
              status: event.status,
              durationMs: event.durationMs,
              kind: classifyToolKind(event.toolName),
            },
          ];
      return {
        ...state,
        steps: nextSteps,
      };
    }

    case 'file_change': {
      const existing = state.touchedFiles.find((f) => f.path === event.path);
      if (existing) {
        return {
          ...state,
          touchedFiles: state.touchedFiles.map((f) =>
            f.path === event.path ? { path: event.path, action: event.action } : f,
          ),
        };
      }
      return {
        ...state,
        touchedFiles: [...state.touchedFiles, { path: event.path, action: event.action }],
      };
    }

    case 'text_delta':
      return {
        ...state,
        streamedText: event.text,
        tokensPerSec: event.tokensPerSec ?? state.tokensPerSec,
        outputTokens: event.outputTokens ?? state.outputTokens,
        model: event.model ?? state.model,
      };

    default:
      return state;
  }
}

/**
 * Safely parses a single NDJSON line emitted by /api/agent/stream or /api/code/agent/stream.
 */
export function parseLiveEventLine(rawLine: string): AgentLiveEvent | null {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;
  try {
    const obj = JSON.parse(trimmed) as { type?: string };
    if (!obj || typeof obj.type !== 'string') return null;
    return obj as AgentLiveEvent;
  } catch {
    return null;
  }
}

/**
 * Reads an NDJSON stream from /api/agent/stream or /api/code/agent/stream, dispatching
 * incremental AgentLiveEvent updates and resolving with the final result payload.
 */
export async function readNdjsonAgentStream<T>(
  res: Response,
  onEvent: (evt: AgentLiveEvent) => void,
): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    let errorMsg = `Agent server responded with status ${res.status}`;
    try {
      const errJson = (await res.json()) as { error?: string };
      if (errJson.error) errorMsg = errJson.error;
    } catch {
      // Ignore parse error
    }
    throw new Error(errorMsg);
  }

  // Fallback if an endpoint or mock returned standard JSON directly
  if (contentType.includes('application/json') && !contentType.includes('ndjson')) {
    const json = (await res.json()) as T & { error?: string };
    if (json && typeof json === 'object' && 'error' in json && typeof json.error === 'string') {
      throw new Error(json.error);
    }
    return json;
  }

  if (!res.body) {
    throw new Error('Streaming response body unavailable.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalPayload: T | null = null;
  let streamError: string | null = null;

  const processLine = (line: string) => {
    const evt = parseLiveEventLine(line);
    if (!evt) return;
    if (evt.type === 'result') {
      finalPayload = evt.payload as T;
    } else if (evt.type === 'error') {
      streamError = evt.error;
    } else {
      onEvent(evt);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newlineIdx = buffer.indexOf('\n');
    while (newlineIdx !== -1) {
      const line = buffer.slice(0, newlineIdx);
      buffer = buffer.slice(newlineIdx + 1);
      processLine(line);
      newlineIdx = buffer.indexOf('\n');
    }
  }

  const remainder = buffer + decoder.decode();
  if (remainder.trim()) {
    for (const line of remainder.split('\n')) {
      processLine(line);
    }
  }

  if (streamError) {
    throw new Error(streamError);
  }
  if (finalPayload === null) {
    throw new Error('Agent stream ended before returning a final response.');
  }
  return finalPayload;
}
