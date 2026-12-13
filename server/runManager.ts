import { generateCsprngId, signCapabilityToken } from './cryptoSecurity.ts';
import type { AgentLiveEvent } from '../src/lib/liveActivity.ts';
import type { AgentRunRequest, AgentRunResponse } from '../src/lib/types.ts';

export type ManagedRunStatus =
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed';

export interface StoredRunEvent {
  seq: number;
  event: AgentLiveEvent;
  timestamp: string;
}

export interface ManagedRunRecord {
  runId: string;
  capabilityToken: string;
  request: AgentRunRequest;
  status: ManagedRunStatus;
  events: StoredRunEvent[];
  result?: AgentRunResponse;
  error?: string;
  createdAt: string;
  updatedAt: string;
  listeners: Set<(stored: StoredRunEvent) => void>;
}

const MAX_STORED_RUNS = 40;
const RUN_TTL_MS = 30 * 60 * 1000;
const runs = new Map<string, ManagedRunRecord>();

function pruneExpiredRuns(): void {
  const now = Date.now();
  for (const [id, record] of runs.entries()) {
    if (now - new Date(record.updatedAt).getTime() > RUN_TTL_MS && record.listeners.size === 0) {
      runs.delete(id);
    }
  }
  while (runs.size > MAX_STORED_RUNS) {
    const oldestKey = runs.keys().next().value;
    if (!oldestKey) break;
    runs.delete(oldestKey);
  }
}

export function createManagedRun(request: AgentRunRequest): ManagedRunRecord {
  pruneExpiredRuns();
  const now = new Date().toISOString();
  const runId = generateCsprngId('run', 24);
  const capabilityToken = signCapabilityToken(runId, RUN_TTL_MS, 'run-capability-v1');
  const record: ManagedRunRecord = {
    runId,
    capabilityToken,
    request,
    status: 'queued',
    events: [],
    createdAt: now,
    updatedAt: now,
    listeners: new Set(),
  };
  runs.set(runId, record);
  return record;
}

export function getManagedRun(runId: string): ManagedRunRecord | undefined {
  return runs.get(runId);
}

export function appendRunEvent(runId: string, event: AgentLiveEvent): StoredRunEvent | null {
  const record = runs.get(runId);
  if (!record) return null;

  const stored: StoredRunEvent = {
    seq: record.events.length + 1,
    event,
    timestamp: new Date().toISOString(),
  };

  if (record.events.length < 400) {
    record.events.push(stored);
  }
  record.updatedAt = stored.timestamp;

  if (event.type === 'phase' && record.status === 'queued') {
    record.status = 'running';
  } else if (event.type === 'result') {
    const payload = (event.payload ?? undefined) as AgentRunResponse | undefined;
    record.result = payload;
    record.status =
      payload?.pendingApprovals && payload.pendingApprovals.length > 0
        ? 'awaiting_approval'
        : 'completed';
  } else if (event.type === 'error') {
    record.error = event.error;
    record.status = 'failed';
  }

  for (const listener of record.listeners) {
    try {
      listener(stored);
    } catch {
      // Ignore individual disconnected SSE listeners
    }
  }

  return stored;
}

export function getReplayEventsAfter(runId: string, lastEventId?: string | number): StoredRunEvent[] {
  const record = runs.get(runId);
  if (!record) return [];
  const parsed = Number(lastEventId);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return [...record.events];
  }
  return record.events.filter((e) => e.seq > parsed);
}

export function subscribeToRun(
  runId: string,
  listener: (stored: StoredRunEvent) => void,
): (() => void) | null {
  const record = runs.get(runId);
  if (!record) return null;
  record.listeners.add(listener);
  return () => {
    record.listeners.delete(listener);
  };
}

export function clearManagedRunsForTest(): void {
  runs.clear();
}
