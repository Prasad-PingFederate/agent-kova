import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  Check,
  CheckSquare,
  FolderPlus,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  createGoogleTask,
  createGoogleTaskList,
  deleteGoogleTask,
  fetchTaskLists,
  fetchTasks,
  filterGoogleTasks,
  formatTaskDueLabel,
  GoogleTasksAuthError,
  summarizeTasksForAgent,
  toDateInputValue,
  updateGoogleTask,
  validateTaskInput,
} from '../lib/googleTasks';
import type { GoogleTaskItem, GoogleTaskList } from '../lib/types';
import { ConfirmActionModal } from './ConfirmActionModal';
import { GoogleSignInButton } from './GoogleSignInButton';

interface GoogleTasksViewProps {
  googleAccessToken: string | null;
  onRequestGoogleSignIn: () => Promise<string | null>;
  onClearGoogleToken: () => void;
  onPrioritizeInWorkspace: (prompt: string, contextBrief: string) => void;
  externalCreateTrigger?: number;
}

type PendingTaskMutation =
  | {
      kind: 'create_task';
      listId: string;
      listTitle: string;
      title: string;
      notes?: string;
      due?: string;
    }
  | {
      kind: 'toggle_task';
      listId: string;
      task: GoogleTaskItem;
      nextStatus: 'needsAction' | 'completed';
    }
  | {
      kind: 'edit_task';
      listId: string;
      taskId: string;
      title: string;
      notes: string;
      due: string | null;
    }
  | {
      kind: 'delete_task';
      listId: string;
      task: GoogleTaskItem;
    }
  | {
      kind: 'create_list';
      title: string;
    };

export function GoogleTasksView({
  googleAccessToken,
  onRequestGoogleSignIn,
  onClearGoogleToken,
  onPrioritizeInWorkspace,
  externalCreateTrigger = 0,
}: GoogleTasksViewProps) {
  const [taskLists, setTaskLists] = useState<GoogleTaskList[]>([]);
  const [selectedListId, setSelectedListId] = useState<string>('');
  const [tasks, setTasks] = useState<GoogleTaskItem[]>([]);
  const [loadingLists, setLoadingLists] = useState(false);
  const [loadingTasks, setLoadingTasks] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'completed'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Create Task form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [newDueDate, setNewDueDate] = useState('');

  // Create List form state
  const [showNewListForm, setShowNewListForm] = useState(false);
  const [newListTitle, setNewListTitle] = useState('');

  // Edit Task inline state
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editDueDate, setEditDueDate] = useState('');

  // Mandatory explicit confirmation dialog state for every mutation
  const [pendingMutation, setPendingMutation] = useState<PendingTaskMutation | null>(null);
  const [applyingMutation, setApplyingMutation] = useState(false);

  useEffect(() => {
    if (externalCreateTrigger > 0 && googleAccessToken) {
      setShowAddForm(true);
    }
  }, [externalCreateTrigger, googleAccessToken]);

  const loadTasksForList = useCallback(
    async (token: string, listId: string) => {
      if (!listId) return;
      setLoadingTasks(true);
      setError(null);
      try {
        const loaded = await fetchTasks(token, listId);
        setTasks(loaded);
      } catch (err) {
        if (err instanceof GoogleTasksAuthError) {
          onClearGoogleToken();
          setError(err.message);
        } else {
          setError(err instanceof Error ? err.message : 'Unable to load Google Tasks.');
        }
      } finally {
        setLoadingTasks(false);
      }
    },
    [onClearGoogleToken],
  );

  const loadListsAndTasks = useCallback(
    async (token: string, preferredListId?: string) => {
      setLoadingLists(true);
      setError(null);
      try {
        const lists = await fetchTaskLists(token);
        setTaskLists(lists);
        const nextId =
          preferredListId && lists.some((l) => l.id === preferredListId)
            ? preferredListId
            : lists[0]?.id ?? '';
        setSelectedListId(nextId);
        if (nextId) {
          await loadTasksForList(token, nextId);
        } else {
          setTasks([]);
        }
      } catch (err) {
        if (err instanceof GoogleTasksAuthError) {
          onClearGoogleToken();
          setError(err.message);
        } else {
          setError(err instanceof Error ? err.message : 'Unable to fetch Google Task lists.');
        }
      } finally {
        setLoadingLists(false);
      }
    },
    [loadTasksForList, onClearGoogleToken],
  );

  useEffect(() => {
    if (!googleAccessToken) {
      setTaskLists([]);
      setTasks([]);
      setSelectedListId('');
      return;
    }
    void loadListsAndTasks(googleAccessToken);
  }, [googleAccessToken, loadListsAndTasks]);

  const handleSignInClick = async () => {
    setSigningIn(true);
    setError(null);
    try {
      await onRequestGoogleSignIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in was cancelled.');
    } finally {
      setSigningIn(false);
    }
  };

  const selectedList = taskLists.find((l) => l.id === selectedListId) ?? taskLists[0] ?? null;

  const filteredTasks = useMemo(
    () => filterGoogleTasks(tasks, statusFilter, searchQuery),
    [tasks, statusFilter, searchQuery],
  );

  const openCount = useMemo(
    () => tasks.filter((t) => t.status === 'needsAction').length,
    [tasks],
  );
  const completedCount = tasks.length - openCount;

  // Stage mutations into ConfirmActionModal (never execute silently!)
  const stageCreateTask = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!selectedList) {
      setError('Select a task list first.');
      return;
    }
    const validated = validateTaskInput({
      title: newTitle,
      notes: newNotes,
      dueDate: newDueDate,
    });
    if (!validated.ok || !validated.data) {
      setError(validated.error ?? 'Invalid task details.');
      return;
    }
    setPendingMutation({
      kind: 'create_task',
      listId: selectedList.id,
      listTitle: selectedList.title,
      title: validated.data.title,
      notes: validated.data.notes,
      due: validated.data.due,
    });
  };

  const stageCreateList = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const clean = newListTitle.trim();
    if (!clean) {
      setError('Enter a name for the new Google Tasks list.');
      return;
    }
    setPendingMutation({
      kind: 'create_list',
      title: clean.slice(0, 120),
    });
  };

  const stageEditSave = (taskId: string) => {
    setError(null);
    if (!selectedList) return;
    const validated = validateTaskInput({
      title: editTitle,
      notes: editNotes,
      dueDate: editDueDate,
    });
    if (!validated.ok || !validated.data) {
      setError(validated.error ?? 'Invalid task details.');
      return;
    }
    setPendingMutation({
      kind: 'edit_task',
      listId: selectedList.id,
      taskId,
      title: validated.data.title,
      notes: validated.data.notes ?? '',
      due: validated.data.due ?? null,
    });
  };

  const executeConfirmedMutation = async () => {
    if (!pendingMutation || !googleAccessToken) return;
    setApplyingMutation(true);
    setError(null);
    setNotice(null);

    try {
      switch (pendingMutation.kind) {
        case 'create_task': {
          const created = await createGoogleTask(googleAccessToken, pendingMutation.listId, {
            title: pendingMutation.title,
            notes: pendingMutation.notes,
            due: pendingMutation.due,
          });
          setTasks((prev) => [created, ...prev]);
          setNewTitle('');
          setNewNotes('');
          setNewDueDate('');
          setShowAddForm(false);
          setNotice(`Created "${created.title}" in ${pendingMutation.listTitle}.`);
          break;
        }
        case 'toggle_task': {
          const updated = await updateGoogleTask(
            googleAccessToken,
            pendingMutation.listId,
            pendingMutation.task.id,
            {
              status: pendingMutation.nextStatus,
              completed:
                pendingMutation.nextStatus === 'completed' ? new Date().toISOString() : null,
            },
          );
          setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
          setNotice(
            pendingMutation.nextStatus === 'completed'
              ? `Marked "${updated.title}" as completed.`
              : `Reopened "${updated.title}".`,
          );
          break;
        }
        case 'edit_task': {
          const updated = await updateGoogleTask(
            googleAccessToken,
            pendingMutation.listId,
            pendingMutation.taskId,
            {
              title: pendingMutation.title,
              notes: pendingMutation.notes,
              due: pendingMutation.due,
            },
          );
          setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
          setEditingTaskId(null);
          setNotice(`Updated "${updated.title}".`);
          break;
        }
        case 'delete_task': {
          await deleteGoogleTask(
            googleAccessToken,
            pendingMutation.listId,
            pendingMutation.task.id,
          );
          setTasks((prev) => prev.filter((t) => t.id !== pendingMutation.task.id));
          setNotice(`Deleted "${pendingMutation.task.title}" from Google Tasks.`);
          break;
        }
        case 'create_list': {
          const createdList = await createGoogleTaskList(
            googleAccessToken,
            pendingMutation.title,
          );
          setNewListTitle('');
          setShowNewListForm(false);
          setNotice(`Created Google Tasks list "${createdList.title}".`);
          await loadListsAndTasks(googleAccessToken, createdList.id);
          break;
        }
      }
      setPendingMutation(null);
    } catch (err) {
      if (err instanceof GoogleTasksAuthError) {
        onClearGoogleToken();
      }
      setError(err instanceof Error ? err.message : 'Google Tasks update failed.');
      setPendingMutation(null);
    } finally {
      setApplyingMutation(false);
    }
  };

  // Confirmation modal copy
  const confirmProps = useMemo(() => {
    if (!pendingMutation) return null;
    switch (pendingMutation.kind) {
      case 'create_task':
        return {
          title: 'Create Google Task',
          description: `Add this new task to your "${pendingMutation.listTitle}" list in Google Tasks?`,
          details: [
            `Title: ${pendingMutation.title}`,
            ...(pendingMutation.due ? [`Due: ${formatTaskDueLabel(pendingMutation.due)}`] : []),
            ...(pendingMutation.notes ? [`Notes: ${pendingMutation.notes}`] : []),
          ],
          confirmLabel: 'Create Task',
          variant: 'primary' as const,
        };
      case 'toggle_task':
        return {
          title:
            pendingMutation.nextStatus === 'completed'
              ? 'Mark Task Completed'
              : 'Reopen Completed Task',
          description:
            pendingMutation.nextStatus === 'completed'
              ? 'Update this task status to completed in Google Tasks?'
              : 'Reopen this task in Google Tasks?',
          details: [`Task: ${pendingMutation.task.title}`],
          confirmLabel:
            pendingMutation.nextStatus === 'completed' ? 'Mark Completed' : 'Reopen Task',
          variant: 'primary' as const,
        };
      case 'edit_task':
        return {
          title: 'Save Changes to Google Task',
          description: 'Overwrite this task in Google Tasks with your updated details?',
          details: [
            `Title: ${pendingMutation.title}`,
            ...(pendingMutation.due ? [`Due: ${formatTaskDueLabel(pendingMutation.due)}`] : []),
            ...(pendingMutation.notes ? [`Notes: ${pendingMutation.notes}`] : []),
          ],
          confirmLabel: 'Save Changes',
          variant: 'primary' as const,
        };
      case 'delete_task':
        return {
          title: 'Delete Task from Google Tasks',
          description:
            'Permanently delete this task from Google Tasks? This action cannot be undone.',
          details: [`Task: ${pendingMutation.task.title}`],
          confirmLabel: 'Delete Task',
          variant: 'danger' as const,
        };
      case 'create_list':
        return {
          title: 'Create Google Task List',
          description: 'Create a new task list in your Google Tasks account?',
          details: [`List name: ${pendingMutation.title}`],
          confirmLabel: 'Create List',
          variant: 'primary' as const,
        };
    }
  }, [pendingMutation]);

  if (!googleAccessToken) {
    return (
      <div className="h-full overflow-y-auto px-2 sm:px-6 py-6 sm:py-10 flex items-center justify-center">
        <div className="w-full max-w-md bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 text-center space-y-5">
          <img
            src="/src/assets/images/kova_google_sync_1797648789848.jpg"
            alt="Connected Google Tasks and Workspace illustration"
            className="w-full max-w-[220px] h-36 object-contain mx-auto rounded-xl dark:opacity-90"
          />
          <div className="space-y-1.5">
            <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-zinc-100">
              Connect Google Tasks
            </h2>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
              Sign in with Google to organize your real Task lists, Gmail, Drive, and Calendar directly inside Kova. Every change requires your confirmation.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 text-left text-xs text-zinc-600 dark:text-zinc-300">
            <div className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-[#111114] border border-zinc-200/70 dark:border-zinc-800">
              <span className="font-semibold text-zinc-900 dark:text-zinc-100 block">Task Lists</span>
              Create, check &amp; sort
            </div>
            <div className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-[#111114] border border-zinc-200/70 dark:border-zinc-800">
              <span className="font-semibold text-zinc-900 dark:text-zinc-100 block">Gmail &amp; Drive</span>
              Read &amp; attach context
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 text-left px-3.5 py-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-lg text-xs text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex justify-center pt-1">
            <GoogleSignInButton
              onClick={() => void handleSignInClick()}
              disabled={signingIn}
              label={signingIn ? 'Connecting…' : 'Sign in with Google'}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="w-full space-y-5">
        {/* Top Controls Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-zinc-200 dark:border-zinc-800">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="task-list-select" className="sr-only">
              Google Task List
            </label>
            <select
              id="task-list-select"
              value={selectedListId}
              disabled={loadingLists}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedListId(nextId);
                if (googleAccessToken) {
                  void loadTasksForList(googleAccessToken, nextId);
                }
              }}
              className="px-3 py-1.5 text-sm font-medium bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30"
            >
              {taskLists.map((list) => (
                <option key={list.id} value={list.id}>
                  {list.title}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setShowNewListForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
              New List
            </button>

            <button
              type="button"
              disabled={loadingLists || loadingTasks}
              onClick={() => {
                if (googleAccessToken) {
                  void loadListsAndTasks(googleAccessToken, selectedListId);
                }
              }}
              aria-label="Refresh Google Tasks"
              className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingLists || loadingTasks ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add Task
            </button>
            <button
              type="button"
              disabled={!selectedList || tasks.length === 0}
              onClick={() => {
                if (!selectedList) return;
                const brief = summarizeTasksForAgent(selectedList.title, tasks);
                onPrioritizeInWorkspace(
                  `Prioritize my open Google Tasks from "${selectedList.title}" into a focused execution plan for today.`,
                  brief,
                );
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              Prioritize with Kova
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {error && (
          <div className="flex items-start gap-2.5 px-4 py-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-xl text-sm text-red-700 dark:text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="flex-1 min-w-0 break-words">{error}</span>
          </div>
        )}

        {notice && (
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 rounded-xl text-xs text-emerald-800 dark:text-emerald-300">
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss notice"
              className="p-0.5 hover:opacity-80 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* New List Inline Form */}
        {showNewListForm && (
          <form
            onSubmit={stageCreateList}
            className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 p-3.5 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl"
          >
            <input
              type="text"
              value={newListTitle}
              onChange={(e) => setNewListTitle(e.target.value)}
              placeholder="New Google Tasks list name (e.g. Kova Missions)..."
              className="flex-1 px-3 py-1.5 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30"
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                Create List
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowNewListForm(false);
                  setNewListTitle('');
                }}
                className="px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {/* Add Task Composer */}
        {showAddForm && (
          <form
            onSubmit={stageCreateTask}
            className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-zinc-900 dark:text-zinc-100">
                New Task in {selectedList?.title ?? 'Google Tasks'}
              </h3>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                aria-label="Close new task form"
                className="p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 rounded cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-8">
                <label
                  htmlFor="new-task-title"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                >
                  Title
                </label>
                <input
                  id="new-task-title"
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="What needs to get done?"
                  className="w-full px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30"
                />
              </div>

              <div className="sm:col-span-4">
                <label
                  htmlFor="new-task-due"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                >
                  Due Date (optional)
                </label>
                <input
                  id="new-task-due"
                  type="date"
                  value={newDueDate}
                  onChange={(e) => setNewDueDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="new-task-notes"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
              >
                Notes (optional)
              </label>
              <textarea
                id="new-task-notes"
                rows={2}
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="Additional details or context..."
                className="w-full px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="px-3.5 py-2 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                Review & Add Task
              </button>
            </div>
          </form>
        )}

        {/* Filter & Search Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search
              className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter tasks..."
              className="w-full pl-9 pr-3 py-1.5 text-sm bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30"
            />
          </div>

          <div className="flex items-center gap-4 text-xs">
            {(
              [
                { id: 'all', label: `All (${tasks.length})` },
                { id: 'open', label: `Open (${openCount})` },
                { id: 'completed', label: `Completed (${completedCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`pb-1 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                  statusFilter === tab.id
                    ? 'border-[#1D4ED8] text-[#1D4ED8] dark:border-[#60A5FA] dark:text-[#93C5FD] font-semibold'
                    : 'border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Task List */}
        <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden divide-y divide-zinc-100 dark:divide-zinc-800">
          {loadingLists || loadingTasks ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-zinc-500 dark:text-zinc-400">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              Loading Google Tasks…
            </div>
          ) : filteredTasks.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-1.5">
              <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                {tasks.length === 0 ? 'No tasks in this list yet' : 'No matching tasks'}
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Click Add Task above or add suggestions directly from the Screen Monitor.
              </p>
            </div>
          ) : (
            filteredTasks.map((task) => {
              const isCompleted = task.status === 'completed';
              const isEditing = editingTaskId === task.id;

              if (isEditing) {
                return (
                  <div key={task.id} className="p-4 space-y-3 bg-zinc-50/70 dark:bg-zinc-900/40">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="sm:col-span-8 px-3 py-1.5 text-sm bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                      />
                      <input
                        type="date"
                        value={editDueDate}
                        onChange={(e) => setEditDueDate(e.target.value)}
                        className="sm:col-span-4 px-3 py-1.5 text-sm bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                    <textarea
                      rows={2}
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      placeholder="Notes..."
                      className="w-full px-3 py-1.5 text-sm bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingTaskId(null)}
                        className="px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => stageEditSave(task.id)}
                        className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
                      >
                        Review & Save
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={task.id}
                  className="group flex items-start justify-between gap-3 px-4 py-3.5 hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40 transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <button
                      type="button"
                      aria-label={
                        isCompleted ? `Reopen task ${task.title}` : `Complete task ${task.title}`
                      }
                      onClick={() => {
                        if (!selectedList) return;
                        setPendingMutation({
                          kind: 'toggle_task',
                          listId: selectedList.id,
                          task,
                          nextStatus: isCompleted ? 'needsAction' : 'completed',
                        });
                      }}
                      className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                        isCompleted
                          ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                          : 'border-zinc-300 dark:border-zinc-600 hover:border-[#1D4ED8]'
                      }`}
                    >
                      {isCompleted && <Check className="w-3 h-3" aria-hidden="true" />}
                    </button>

                    <div className="min-w-0 flex-1">
                      <div
                        className={`text-sm font-medium break-words ${
                          isCompleted
                            ? 'line-through text-zinc-400 dark:text-zinc-500'
                            : 'text-zinc-900 dark:text-zinc-100'
                        }`}
                      >
                        {task.title}
                      </div>

                      {task.notes && (
                        <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400 whitespace-pre-wrap break-words leading-relaxed">
                          {task.notes}
                        </p>
                      )}

                      {task.due && (
                        <div className="mt-1 inline-flex items-center gap-1 text-xs font-mono text-zinc-500 dark:text-zinc-400">
                          <Calendar className="w-3 h-3" aria-hidden="true" />
                          <span>Due {formatTaskDueLabel(task.due)}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      aria-label={`Edit task ${task.title}`}
                      onClick={() => {
                        setEditingTaskId(task.id);
                        setEditTitle(task.title);
                        setEditNotes(task.notes ?? '');
                        setEditDueDate(toDateInputValue(task.due));
                      }}
                      className="p-1.5 text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-md transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete task ${task.title}`}
                      onClick={() => {
                        if (!selectedList) return;
                        setPendingMutation({
                          kind: 'delete_task',
                          listId: selectedList.id,
                          task,
                        });
                      }}
                      className="p-1.5 text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-md transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Explicit Confirmation Modal for ALL Google Tasks Mutations */}
      <ConfirmActionModal
        open={Boolean(pendingMutation && confirmProps)}
        title={confirmProps?.title ?? ''}
        description={confirmProps?.description ?? ''}
        details={confirmProps?.details}
        confirmLabel={confirmProps?.confirmLabel ?? 'Confirm'}
        variant={confirmProps?.variant ?? 'primary'}
        busy={applyingMutation}
        onConfirm={() => void executeConfirmedMutation()}
        onCancel={() => setPendingMutation(null)}
      />
    </div>
  );
}
