import { useMemo, useState } from 'react';
import { Download, FileUp, Pencil, Plus, Search, Sparkles, Trash2, X } from 'lucide-react';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import { parseSkillMarkdown, serializeSkillMarkdown } from '../lib/agentEngine';
import { HERMES_STARTER_SKILLS } from '../lib/starterSkills';
import type { AgentSkill, SkillCategory } from '../lib/types';

const SKILL_TABS: Array<{ value: 'all' | SkillCategory; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'research', label: 'Research' },
  { value: 'engineering', label: 'Engineering' },
  { value: 'strategy', label: 'Strategy' },
  { value: 'operations', label: 'Operations' },
  { value: 'custom', label: 'Custom' },
];

interface SkillsRegistryViewProps {
  skills: AgentSkill[];
  onAddSkill: (input: {
    name: string;
    description: string;
    instructions: string;
    category: SkillCategory;
    triggers: string[];
  }) => { ok: boolean; error?: string };
  onUpdateSkill: (
    id: string,
    input: {
      name: string;
      description: string;
      instructions: string;
      category: SkillCategory;
      triggers: string[];
      enabled: boolean;
    },
  ) => { ok: boolean; error?: string };
  onToggleSkill: (id: string) => void;
  onDeleteSkill: (id: string) => void;
  externalModalOpen: boolean;
  onCloseExternalModal: () => void;
}

export function SkillsRegistryView({
  skills,
  onAddSkill,
  onUpdateSkill,
  onToggleSkill,
  onDeleteSkill,
  externalModalOpen,
  onCloseExternalModal,
}: SkillsRegistryViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | SkillCategory>('all');
  const [editingSkill, setEditingSkill] = useState<AgentSkill | null>(null);
  const [localModalOpen, setLocalModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importMarkdown, setImportMarkdown] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [starterHubOpen, setStarterHubOpen] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [category, setCategory] = useState<SkillCategory>('engineering');
  const [triggersText, setTriggersText] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const isModalVisible = externalModalOpen || localModalOpen;
  const installedSlugs = useMemo(() => new Set(skills.map((s) => s.slug.toLowerCase())), [skills]);

  const openCreateModal = () => {
    setEditingSkill(null);
    setName('');
    setDescription('');
    setInstructions('');
    setCategory('engineering');
    setTriggersText('');
    setEnabled(true);
    setFormError(null);
    setLocalModalOpen(true);
  };

  const openEditModal = (skill: AgentSkill) => {
    setEditingSkill(skill);
    setName(skill.name);
    setDescription(skill.description);
    setInstructions(skill.instructions);
    setCategory(skill.category);
    setTriggersText(skill.triggers.join(', '));
    setEnabled(skill.enabled);
    setFormError(null);
    setLocalModalOpen(true);
  };

  const closeModal = () => {
    setLocalModalOpen(false);
    setEditingSkill(null);
    setFormError(null);
    onCloseExternalModal();
  };

  const skillDialogRef = useDialogFocusTrap<HTMLDivElement>({
    open: isModalVisible && !importModalOpen,
    onClose: closeModal,
  });

  const importDialogRef = useDialogFocusTrap<HTMLDivElement>({
    open: importModalOpen,
    onClose: () => setImportModalOpen(false),
  });

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const triggers = triggersText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    const res = editingSkill
      ? onUpdateSkill(editingSkill.id, {
          name,
          description,
          instructions,
          category,
          triggers,
          enabled,
        })
      : onAddSkill({ name, description, instructions, category, triggers });

    if (!res.ok) {
      setFormError(res.error || 'Please complete all required skill fields.');
      return;
    }

    setName('');
    setDescription('');
    setInstructions('');
    setTriggersText('');
    closeModal();
  };

  const handleExportSkillMd = (skill: AgentSkill) => {
    const md = serializeSkillMarkdown(skill);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${skill.slug}.SKILL.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportSkillMd = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseSkillMarkdown(importMarkdown);
    if (!parsed.ok || !parsed.data) {
      setImportError(parsed.error || 'Unable to parse SKILL.md frontmatter.');
      return;
    }
    const res = onAddSkill({
      name: parsed.data.name,
      description: parsed.data.description,
      instructions: parsed.data.instructions,
      category: parsed.data.category,
      triggers: parsed.data.triggers,
    });
    if (!res.ok) {
      setImportError(res.error || 'Unable to save imported skill.');
      return;
    }
    setImportMarkdown('');
    setImportError(null);
    setImportModalOpen(false);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImportMarkdown(reader.result);
        setImportError(null);
      }
    };
    reader.readAsText(file);
  };

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return skills.filter((s) => {
      if (categoryFilter !== 'all' && s.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q) ||
        s.triggers.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [skills, searchQuery, categoryFilter]);

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 py-6 bg-[#FAFAFA] dark:bg-[#111114]">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Skills Registry
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
              Open <span className="font-mono">SKILL.md</span> playbooks disclosed on demand to keep prompts focused.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setStarterHubOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
              Starter Hub
            </button>
            <button
              type="button"
              onClick={() => {
                setImportError(null);
                setImportModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer"
            >
              <FileUp className="w-3.5 h-3.5" aria-hidden="true" />
              Import SKILL.md
            </button>
            <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums pl-1">
              {skills.filter((s) => s.enabled).length}/{skills.length} active
            </span>
          </div>
        </div>

        {/* Starter Skills Hub */}
        {starterHubOpen && (
          <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Featured Skills Starter Pack
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Install battle-tested agent playbooks with 1 click. Loaded on demand whenever a task matches.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStarterHubOpen(false)}
                aria-label="Close starter hub"
                className="p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {HERMES_STARTER_SKILLS.map((tpl) => {
                const alreadyInstalled = installedSlugs.has(tpl.slug.toLowerCase());
                return (
                  <div
                    key={tpl.slug}
                    className="p-3.5 rounded-lg bg-[#FAFAFA] dark:bg-[#111114] border border-zinc-200 dark:border-zinc-800 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        {tpl.name}
                      </div>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                        {tpl.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={alreadyInstalled}
                      onClick={() =>
                        onAddSkill({
                          name: tpl.name,
                          description: tpl.description,
                          instructions: tpl.instructions,
                          category: tpl.category,
                          triggers: tpl.triggers,
                        })
                      }
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white"
                    >
                      {alreadyInstalled ? 'Installed' : 'Install'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Search & Filter */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search
              className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search skills"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search skills or trigger phrases..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-[#1D4ED8] dark:focus:border-[#3B82F6]"
            />
          </div>

          <div
            role="group"
            aria-label="Filter skills by category"
            className="flex items-center gap-1 p-1 bg-zinc-200/70 dark:bg-zinc-800 rounded-lg overflow-x-auto max-w-full w-full sm:w-auto snap-x"
          >
            {SKILL_TABS.map((tab) => (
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

        {/* Skills Grid */}
        {filtered.length === 0 ? (
          <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl px-6 py-12 text-center">
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              No matching skills found
            </h2>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
              Create a custom skill playbook, import a SKILL.md file, or browse the Starter Hub.
            </p>
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Create Skill
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filtered.map((skill) => (
              <section
                key={skill.id}
                className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <div className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                      <span className="capitalize font-medium text-zinc-700 dark:text-zinc-300">
                        {skill.category}
                      </span>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span className="font-mono">{skill.slug}</span>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={skill.enabled}
                      aria-label={`Toggle skill ${skill.name}`}
                      onClick={() => onToggleSkill(skill.id)}
                      className={`text-xs font-medium px-2.5 py-1 rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        skill.enabled
                          ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                          : 'border-zinc-200 dark:border-zinc-700 text-zinc-500 dark:text-zinc-400'
                      }`}
                    >
                      {skill.enabled ? 'Active' : 'Paused'}
                    </button>
                  </div>

                  <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    {skill.name}
                  </h2>

                  <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    {skill.description}
                  </p>

                  {skill.triggers.length > 0 && (
                    <div className="text-xs text-zinc-500 dark:text-zinc-400 pt-1">
                      <span className="font-medium text-zinc-600 dark:text-zinc-300">Triggers: </span>
                      <span className="font-mono">{skill.triggers.join(' · ')}</span>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-zinc-100 dark:border-zinc-800">
                  <span className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                    {skill.instructions.length.toLocaleString('en-US')} chars SOP
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleExportSkillMd(skill)}
                      aria-label={`Export ${skill.name} as SKILL.md`}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-md transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      .md
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(skill)}
                      aria-label={`Edit skill ${skill.name}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-md transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSkill(skill.id)}
                      aria-label={`Delete skill ${skill.name}`}
                      className="p-1.5 text-zinc-500 hover:text-red-600 dark:text-zinc-400 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {/* Create / Edit Skill Modal */}
      {isModalVisible && (
        <div
          ref={skillDialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="skill-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xl max-h-[90vh] flex flex-col bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-200 dark:border-zinc-800">
              <h2
                id="skill-modal-title"
                className="text-base font-semibold text-zinc-900 dark:text-zinc-100"
              >
                {editingSkill ? 'Edit Modular Skill' : 'Create Modular Skill'}
              </h2>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Close skill dialog"
                className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4 overflow-y-auto">
              {formError && (
                <p
                  role="alert"
                  className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2"
                >
                  {formError}
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="skill-name"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                  >
                    Skill Name
                  </label>
                  <input
                    id="skill-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g., API Security Auditor"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="skill-category"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                  >
                    Category
                  </label>
                  <select
                    id="skill-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as SkillCategory)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                  >
                    <option value="research">Research</option>
                    <option value="engineering">Engineering</option>
                    <option value="strategy">Strategy</option>
                    <option value="operations">Operations</option>
                    <option value="custom">Custom</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="skill-description"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Short Description
                </label>
                <input
                  id="skill-description"
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="One-sentence summary of what this playbook enables."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div>
                <label
                  htmlFor="skill-triggers"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Trigger Phrases (comma-separated)
                </label>
                <input
                  id="skill-triggers"
                  type="text"
                  value={triggersText}
                  onChange={(e) => setTriggersText(e.target.value)}
                  placeholder="audit, security, threat model, review"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div>
                <label
                  htmlFor="skill-instructions"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Playbook Instructions (SKILL.md)
                </label>
                <textarea
                  id="skill-instructions"
                  rows={6}
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="1. Inspect constraints...&#10;2. Execute tools...&#10;3. Deliver artifact..."
                  className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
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
                  {editingSkill ? 'Update Skill' : 'Register Skill'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import SKILL.md Modal */}
      {importModalOpen && (
        <div
          ref={importDialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="import-skill-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setImportModalOpen(false);
          }}
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xl bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-200 dark:border-zinc-800">
              <h2
                id="import-skill-title"
                className="text-base font-semibold text-zinc-900 dark:text-zinc-100"
              >
                Import Open SKILL.md
              </h2>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                aria-label="Close import modal"
                className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleImportSkillMd} className="p-6 space-y-4">
              {importError && (
                <p
                  role="alert"
                  className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2"
                >
                  {importError}
                </p>
              )}

              <div>
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                  Upload `.md` file or paste SKILL.md below
                </label>
                <input
                  type="file"
                  accept=".md,.txt,text/markdown"
                  onChange={handleFileUpload}
                  className="block w-full text-xs text-zinc-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-zinc-300 dark:file:border-zinc-700 file:text-xs file:font-medium file:bg-zinc-50 dark:file:bg-zinc-800 file:text-zinc-700 dark:file:text-zinc-200 cursor-pointer"
                />
              </div>

              <textarea
                rows={9}
                value={importMarkdown}
                onChange={(e) => setImportMarkdown(e.target.value)}
                placeholder={`---\nname: "Architecture Reviewer"\ndescription: "Reviews API boundaries and latency budgets."\ncategory: "engineering"\ntriggers: ["architecture", "api", "review"]\n---\n\n1. Inspect boundaries...\n2. Identify risks...`}
                className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#111114] border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#1D4ED8]"
              />

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setImportModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
                >
                  Import Skill
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
