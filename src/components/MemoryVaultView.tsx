import { useMemo, useState } from 'react';
import { Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import type { MemoryCategory, MemoryItem } from '../lib/types';
import { formatRelativeDate } from '../lib/agentEngine';

const CATEGORY_TABS: Array<{ value: 'all' | MemoryCategory; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'preference', label: 'Preference' },
  { value: 'fact', label: 'Fact' },
  { value: 'procedure', label: 'Procedure' },
  { value: 'project', label: 'Project' },
];

interface MemoryVaultViewProps {
  memories: MemoryItem[];
  onAddMemory: (input: {
    title: string;
    content: string;
    category: MemoryCategory;
    tags: string[];
  }) => { ok: boolean; error?: string };
  onUpdateMemory: (
    id: string,
    input: { title: string; content: string; category: MemoryCategory; tags: string[] },
  ) => { ok: boolean; error?: string };
  onDeleteMemory: (id: string) => void;
  externalModalOpen: boolean;
  onCloseExternalModal: () => void;
}

export function MemoryVaultView({
  memories,
  onAddMemory,
  onUpdateMemory,
  onDeleteMemory,
  externalModalOpen,
  onCloseExternalModal,
}: MemoryVaultViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MemoryCategory>('all');
  const [editingMemory, setEditingMemory] = useState<MemoryItem | null>(null);
  const [localModalOpen, setLocalModalOpen] = useState(false);

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [category, setCategory] = useState<MemoryCategory>('preference');
  const [tagsText, setTagsText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const isModalVisible = externalModalOpen || localModalOpen;

  const openCreateModal = () => {
    setEditingMemory(null);
    setTitle('');
    setContent('');
    setCategory('preference');
    setTagsText('');
    setFormError(null);
    setLocalModalOpen(true);
  };

  const openEditModal = (item: MemoryItem) => {
    setEditingMemory(item);
    setTitle(item.title);
    setContent(item.content);
    setCategory(item.category);
    setTagsText(item.tags.join(', '));
    setFormError(null);
    setLocalModalOpen(true);
  };

  const closeModal = () => {
    setLocalModalOpen(false);
    setEditingMemory(null);
    setFormError(null);
    onCloseExternalModal();
  };

  const dialogRef = useDialogFocusTrap<HTMLDivElement>({
    open: isModalVisible,
    onClose: closeModal,
  });

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const tags = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    const res = editingMemory
      ? onUpdateMemory(editingMemory.id, { title, content, category, tags })
      : onAddMemory({ title, content, category, tags });

    if (!res.ok) {
      setFormError(res.error || 'Please fill in all required fields.');
      return;
    }

    setTitle('');
    setContent('');
    setTagsText('');
    closeModal();
  };

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return memories.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.content.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [memories, searchQuery, categoryFilter]);

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 py-6 bg-[#FAFAFA] dark:bg-[#111114]">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Intro & Summary */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Memory Vault
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
              Long-term preferences, facts, and procedures automatically recalled and updated during Kova runs.
            </p>
          </div>
          <div className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums shrink-0">
            {memories.length} stored {memories.length === 1 ? 'entry' : 'entries'}
            <span className="mx-1.5" aria-hidden="true">·</span>
            {memories.filter((m) => m.source === 'agent').length} agent-learned
          </div>
        </div>

        {/* Search & Category Filter */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search
              className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search memories"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search titles, notes, or tags..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-[#1D4ED8] dark:focus:border-[#3B82F6]"
            />
          </div>

          <div
            role="group"
            aria-label="Filter memories by category"
            className="flex items-center gap-1 p-1 bg-zinc-200/70 dark:bg-zinc-800 rounded-lg overflow-x-auto max-w-full snap-x"
          >
            {CATEGORY_TABS.map((tab) => (
              <button
                key={tab.value}
                type="button"
                onClick={() => setCategoryFilter(tab.value)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  categoryFilter === tab.value
                    ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Memory List */}
        {filtered.length === 0 ? (
          <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl px-6 py-12 text-center">
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              {memories.length === 0 ? 'No memories stored yet' : 'No matching memories'}
            </h2>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1 max-w-md mx-auto">
              {memories.length === 0
                ? 'Add your engineering preferences, project context, or recurring rules so Kova recalls them automatically.'
                : 'Adjust your search query or category filter to view other stored entries.'}
            </p>
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add First Memory
            </button>
          </div>
        ) : (
          <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl divide-y divide-zinc-200 dark:divide-zinc-800">
            {filtered.map((item) => (
              <div
                key={item.id}
                className="px-5 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4 hover:bg-zinc-50/70 dark:hover:bg-zinc-800/30 transition-colors"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    <span className="capitalize font-medium text-zinc-700 dark:text-zinc-300">
                      {item.category}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{item.source === 'agent' ? 'Agent-learned' : 'Manual'}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatRelativeDate(item.updatedAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {item.useCount} {item.useCount === 1 ? 'recall' : 'recalls'}
                    </span>
                  </div>
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {item.title}
                  </h2>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    {item.content}
                  </p>
                  {item.tags.length > 0 && (
                    <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400 pt-0.5">
                      {item.tags.join(' / ')}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditModal(item)}
                    aria-label={`Edit memory ${item.title}`}
                    className="p-2 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer"
                  >
                    <Pencil className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteMemory(item.id)}
                    aria-label={`Delete memory ${item.title}`}
                    className="p-2 text-zinc-500 hover:text-red-600 dark:text-zinc-400 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Create / Edit Memory Modal */}
      {isModalVisible && (
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="memory-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-200 dark:border-zinc-800">
              <h2
                id="memory-modal-title"
                className="text-base font-semibold text-zinc-900 dark:text-zinc-100"
              >
                {editingMemory ? 'Edit Memory Entry' : 'Add Memory Entry'}
              </h2>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Close memory dialog"
                className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4">
              {formError && (
                <p
                  role="alert"
                  className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2"
                >
                  {formError}
                </p>
              )}

              <div>
                <label
                  htmlFor="memory-title"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Title
                </label>
                <input
                  id="memory-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Strict TypeScript Code Style"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div>
                <label
                  htmlFor="memory-category"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Category
                </label>
                <select
                  id="memory-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as MemoryCategory)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                >
                  <option value="preference">Preference</option>
                  <option value="fact">Fact</option>
                  <option value="procedure">Procedure</option>
                  <option value="project">Project</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="memory-content"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Memory Detail
                </label>
                <textarea
                  id="memory-content"
                  rows={4}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Describe the preference, decision, or procedure Kova should recall..."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div>
                <label
                  htmlFor="memory-tags"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Tags (comma-separated)
                </label>
                <input
                  id="memory-tags"
                  type="text"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="typescript, backend, security"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-4 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors cursor-pointer"
                >
                  {editingMemory ? 'Save Changes' : 'Save Memory'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
