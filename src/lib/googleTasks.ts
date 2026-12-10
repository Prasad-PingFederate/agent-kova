import type { GoogleTaskItem, GoogleTaskList } from './types';

const TASKS_API_BASE = 'https://tasks.googleapis.com/tasks/v1';

export class GoogleTasksAuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = 'GoogleTasksAuthError';
    this.status = status;
  }
}

export interface ValidatedTaskInput {
  title: string;
  notes?: string;
  due?: string;
}

export function validateTaskInput(input: {
  title: string;
  notes?: string;
  dueDate?: string;
}): { ok: boolean; error?: string; data?: ValidatedTaskInput } {
  const title = (input.title ?? '').trim();
  if (!title) {
    return { ok: false, error: 'Task title is required.' };
  }
  if (title.length > 200) {
    return { ok: false, error: 'Task title must be 200 characters or fewer.' };
  }

  const notes = (input.notes ?? '').trim().slice(0, 2000);
  const dueDateRaw = (input.dueDate ?? '').trim();
  let due: string | undefined;

  if (dueDateRaw) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDateRaw)) {
      return { ok: false, error: 'Due date must use YYYY-MM-DD format.' };
    }
    due = `${dueDateRaw}T00:00:00.000Z`;
  }

  return {
    ok: true,
    data: {
      title,
      ...(notes ? { notes } : {}),
      ...(due ? { due } : {}),
    },
  };
}

export function formatTaskDueLabel(isoDue?: string): string {
  if (!isoDue) return '';
  const datePart = isoDue.slice(0, 10);
  const parsed = new Date(`${datePart}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return datePart;
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function toDateInputValue(isoDue?: string): string {
  if (!isoDue) return '';
  const match = isoDue.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

export function filterGoogleTasks(
  tasks: GoogleTaskItem[],
  statusFilter: 'all' | 'open' | 'completed',
  searchQuery: string,
): GoogleTaskItem[] {
  const needle = searchQuery.trim().toLowerCase();
  return tasks.filter((task) => {
    if (statusFilter === 'open' && task.status !== 'needsAction') return false;
    if (statusFilter === 'completed' && task.status !== 'completed') return false;
    if (!needle) return true;
    const haystack = `${task.title} ${task.notes ?? ''}`.toLowerCase();
    return haystack.includes(needle);
  });
}

export function summarizeTasksForAgent(
  listTitle: string,
  tasks: GoogleTaskItem[],
): string {
  const openTasks = tasks.filter((t) => t.status === 'needsAction');
  const completedCount = tasks.length - openTasks.length;
  const header = `Google Tasks list "${listTitle}" (${openTasks.length} open, ${completedCount} completed):`;
  if (openTasks.length === 0) {
    return `${header}\n- No open tasks.`;
  }
  const lines = openTasks.slice(0, 25).map((t, idx) => {
    const due = t.due ? ` [due ${formatTaskDueLabel(t.due)}]` : '';
    const notes = t.notes ? ` — ${t.notes.replace(/\s+/g, ' ').slice(0, 140)}` : '';
    return `${idx + 1}. ${t.title}${due}${notes}`;
  });
  return [header, ...lines].join('\n');
}

async function tasksFetch<T>(
  accessToken: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  if (!accessToken) {
    throw new GoogleTasksAuthError('Sign in with Google to access Google Tasks.', 401);
  }

  const res = await fetch(`${TASKS_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

  if (res.status === 401 || res.status === 403) {
    throw new GoogleTasksAuthError(
      'Google Tasks permission expired or not granted. Please sign in with Google again.',
      res.status,
    );
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg =
      typeof data?.error?.message === 'string'
        ? data.error.message
        : `Google Tasks request failed (${res.status}).`;
    throw new Error(errMsg);
  }
  return data as T;
}

export async function fetchTaskLists(accessToken: string): Promise<GoogleTaskList[]> {
  const data = await tasksFetch<{ items?: Array<{ id?: string; title?: string; updated?: string }> }>(
    accessToken,
    '/users/@me/lists?maxResults=50',
  );
  return (data.items ?? [])
    .filter((item): item is { id: string; title: string; updated?: string } =>
      Boolean(item.id && item.title),
    )
    .map((item) => ({
      id: item.id,
      title: item.title,
      updated: item.updated,
    }));
}

export async function fetchTasks(
  accessToken: string,
  taskListId: string,
): Promise<GoogleTaskItem[]> {
  const encodedListId = encodeURIComponent(taskListId);
  const data = await tasksFetch<{
    items?: Array<{
      id?: string;
      title?: string;
      notes?: string;
      status?: string;
      due?: string;
      completed?: string;
      updated?: string;
    }>;
  }>(
    accessToken,
    `/lists/${encodedListId}/tasks?showCompleted=true&showHidden=true&maxResults=100`,
  );

  return (data.items ?? [])
    .filter((item): item is { id: string; title: string; notes?: string; status?: string; due?: string; completed?: string; updated?: string } =>
      Boolean(item.id && typeof item.title === 'string' && item.title.trim().length > 0),
    )
    .map((item) => ({
      id: item.id,
      title: item.title,
      notes: item.notes,
      status: item.status === 'completed' ? 'completed' : 'needsAction',
      due: item.due,
      completed: item.completed,
      updated: item.updated,
    }));
}

export async function createGoogleTaskList(
  accessToken: string,
  title: string,
): Promise<GoogleTaskList> {
  const cleanTitle = title.trim().slice(0, 120);
  if (!cleanTitle) {
    throw new Error('Task list name is required.');
  }
  const data = await tasksFetch<{ id: string; title: string; updated?: string }>(
    accessToken,
    '/users/@me/lists',
    {
      method: 'POST',
      body: JSON.stringify({ title: cleanTitle }),
    },
  );
  return { id: data.id, title: data.title, updated: data.updated };
}

export async function createGoogleTask(
  accessToken: string,
  taskListId: string,
  payload: ValidatedTaskInput,
): Promise<GoogleTaskItem> {
  const encodedListId = encodeURIComponent(taskListId);
  const data = await tasksFetch<GoogleTaskItem>(
    accessToken,
    `/lists/${encodedListId}/tasks`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  return {
    id: data.id,
    title: data.title,
    notes: data.notes,
    status: data.status === 'completed' ? 'completed' : 'needsAction',
    due: data.due,
    completed: data.completed,
    updated: data.updated,
  };
}

export async function updateGoogleTask(
  accessToken: string,
  taskListId: string,
  taskId: string,
  patch: Partial<{
    title: string;
    notes: string;
    status: 'needsAction' | 'completed';
    due: string | null;
    completed: string | null;
  }>,
): Promise<GoogleTaskItem> {
  const encodedListId = encodeURIComponent(taskListId);
  const encodedTaskId = encodeURIComponent(taskId);
  const data = await tasksFetch<GoogleTaskItem>(
    accessToken,
    `/lists/${encodedListId}/tasks/${encodedTaskId}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
  );
  return {
    id: data.id,
    title: data.title,
    notes: data.notes,
    status: data.status === 'completed' ? 'completed' : 'needsAction',
    due: data.due,
    completed: data.completed,
    updated: data.updated,
  };
}

export async function deleteGoogleTask(
  accessToken: string,
  taskListId: string,
  taskId: string,
): Promise<void> {
  const encodedListId = encodeURIComponent(taskListId);
  const encodedTaskId = encodeURIComponent(taskId);
  await tasksFetch<void>(
    accessToken,
    `/lists/${encodedListId}/tasks/${encodedTaskId}`,
    {
      method: 'DELETE',
    },
  );
}
