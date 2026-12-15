import { useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  CI_ENGINE_META,
  parseGitHubRepoSlug,
  sanitizeCiRepo,
  validateBranchName,
  validateWorkflowFilename,
  type CiDeliveryMode,
  type CiMonitoredRepo,
  type CiRepairEngine,
} from '../../lib/ciAutopilotEngine';

interface StandaloneRepositoriesPanelProps {
  repos: CiMonitoredRepo[];
  activeRepo: CiMonitoredRepo;
  readinessItems: Array<{ label: string; ready: boolean }>;
  recommendedEngineLabel: string;
  hasRecommendedEngine: boolean;
  isTestingGitHub: boolean;
  isSyncing: boolean;
  isSaving: boolean;
  onSelectRepo: (repoId: string) => void;
  onAddRepo: (repo: CiMonitoredRepo) => void;
  onDeleteRepo: (repoId: string) => void;
  onChangeActiveRepo: (updater: (prev: CiMonitoredRepo) => CiMonitoredRepo) => void;
  onEngineChange: (engine: CiRepairEngine) => void;
  onOpenModelHub: () => void;
  onTestGitHub: () => void;
  onSyncRuns: () => void;
  onSaveConfig: () => void;
}

export function StandaloneRepositoriesPanel({
  repos,
  activeRepo,
  readinessItems,
  recommendedEngineLabel,
  hasRecommendedEngine,
  isTestingGitHub,
  isSyncing,
  isSaving,
  onSelectRepo,
  onAddRepo,
  onDeleteRepo,
  onChangeActiveRepo,
  onEngineChange,
  onOpenModelHub,
  onTestGitHub,
  onSyncRuns,
  onSaveConfig,
}: StandaloneRepositoriesPanelProps) {
  const [newSlug, setNewSlug] = useState('');
  const [newWorkflow, setNewWorkflow] = useState('ci.yml');
  const [newBranch, setNewBranch] = useState('main');
  const [addError, setAddError] = useState<string | null>(null);

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const slugCheck = parseGitHubRepoSlug(newSlug);
    if (!slugCheck.ok) {
      setAddError(slugCheck.error);
      return;
    }
    const wfCheck = validateWorkflowFilename(newWorkflow);
    if (!wfCheck.ok) {
      setAddError(wfCheck.error);
      return;
    }
    const brCheck = validateBranchName(newBranch);
    if (!brCheck.ok) {
      setAddError(brCheck.error);
      return;
    }
    if (repos.some((r) => r.repoSlug.toLowerCase() === slugCheck.slug.toLowerCase())) {
      setAddError(`${slugCheck.slug} is already in your monitored repositories.`);
      return;
    }

    const created = sanitizeCiRepo(
      {
        id: `repo_${slugCheck.repo.toLowerCase().replace(/[^a-z0-9_-]/g, '')}_${Date.now().toString(36)}`,
        repoSlug: slugCheck.slug,
        displayName: slugCheck.repo,
        defaultBranch: brCheck.branch,
        workflowFile: wfCheck.filename,
        workflowName: `${slugCheck.repo} CI Regression`,
        engine: activeRepo.engine,
        modelName: activeRepo.modelName,
        deliveryMode: activeRepo.deliveryMode,
        notifyEmail: activeRepo.notifyEmail,
        slackWebhookUrl: activeRepo.slackWebhookUrl,
      },
      activeRepo.notifyEmail,
    );
    setAddError(null);
    setNewSlug('');
    setNewWorkflow('ci.yml');
    setNewBranch('main');
    onAddRepo(created);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* Left: Monitored Repositories List + Add Repo Form */}
      <div className="lg:col-span-4 space-y-4">
        <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Monitored Repositories
            </h2>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {repos.length} total
            </span>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {repos.map((item) => {
              const isSelected = item.id === activeRepo.id;
              return (
                <div
                  key={item.id}
                  className={`flex items-center justify-between gap-2 px-4 py-3 transition-colors ${
                    isSelected
                      ? 'bg-[#1D4ED8]/8 dark:bg-[#3B82F6]/12'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectRepo(item.id)}
                    className="flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.repoSlug}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {item.defaultBranch} · {item.workflowFile} · {CI_ENGINE_META[item.engine].shortLabel}
                    </div>
                  </button>
                  {repos.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onDeleteRepo(item.id)}
                      aria-label={`Remove ${item.repoSlug}`}
                      className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-md cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        <form
          onSubmit={handleAddSubmit}
          className="p-4 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl space-y-3"
        >
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Add Private or Public Repository
          </h3>
          {addError && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {addError}
            </p>
          )}
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Repository (owner/repo)
            </span>
            <input
              type="text"
              value={newSlug}
              onChange={(e) => setNewSlug(e.target.value)}
              placeholder="office-org/b4igo-api"
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </label>
          <div className="grid grid-cols-2 gap-2.5">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Workflow (.yml)
              </span>
              <input
                type="text"
                value={newWorkflow}
                onChange={(e) => setNewWorkflow(e.target.value)}
                placeholder="ci.yml"
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Branch
              </span>
              <input
                type="text"
                value={newBranch}
                onChange={(e) => setNewBranch(e.target.value)}
                placeholder="main"
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </label>
          </div>
          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-[#1D4ED8] hover:bg-slate-800 dark:hover:bg-[#1E40AF] rounded-lg transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add Repository
          </button>
        </form>
      </div>

      {/* Right: Selected Repository Full Settings */}
      <section className="lg:col-span-8 p-5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Configuration — <span className="font-mono">{activeRepo.repoSlug}</span>
            </h2>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              {readinessItems.map((item, idx) => (
                <span key={item.label} className="inline-flex items-center gap-1">
                  {idx > 0 && <span aria-hidden="true">·</span>}
                  <span className={item.ready ? 'text-emerald-700 dark:text-emerald-400 font-medium' : ''}>
                    {item.label}: {item.ready ? 'Ready' : 'Not set'}
                  </span>
                </span>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenModelHub}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
              Local Model Hub
            </button>
            <button
              type="button"
              disabled={isTestingGitHub}
              onClick={onTestGitHub}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              {isTestingGitHub ? 'Testing…' : 'Test GitHub'}
            </button>
            <button
              type="button"
              disabled={isSyncing}
              onClick={onSyncRuns}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} aria-hidden="true" />
              {isSyncing ? 'Syncing…' : 'Sync Runs'}
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={onSaveConfig}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 dark:bg-[#1D4ED8] hover:bg-slate-800 dark:hover:bg-[#1E40AF] rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              {isSaving ? 'Saving…' : 'Save Config'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              GitHub Repository (owner/repo)
            </span>
            <input
              type="text"
              value={activeRepo.repoSlug}
              onChange={(e) => onChangeActiveRepo((p) => ({ ...p, repoSlug: e.target.value }))}
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Target Branch
            </span>
            <input
              type="text"
              value={activeRepo.defaultBranch}
              onChange={(e) => onChangeActiveRepo((p) => ({ ...p, defaultBranch: e.target.value }))}
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Workflow File (.yml)
            </span>
            <input
              type="text"
              value={activeRepo.workflowFile}
              onChange={(e) => onChangeActiveRepo((p) => ({ ...p, workflowFile: e.target.value }))}
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Workflow Display Name
            </span>
            <input
              type="text"
              value={activeRepo.workflowName}
              onChange={(e) => onChangeActiveRepo((p) => ({ ...p, workflowName: e.target.value }))}
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              AI Repair Engine
            </span>
            <select
              value={activeRepo.engine}
              onChange={(e) => onEngineChange(e.target.value as CiRepairEngine)}
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              {(Object.keys(CI_ENGINE_META) as CiRepairEngine[]).map((eng) => (
                <option key={eng} value={eng}>
                  {CI_ENGINE_META[eng].label}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Model ID
            </span>
            <input
              type="text"
              list="standalone-ci-models"
              value={activeRepo.modelName}
              onChange={(e) => onChangeActiveRepo((p) => ({ ...p, modelName: e.target.value }))}
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
            <datalist id="standalone-ci-models">
              {CI_ENGINE_META[activeRepo.engine].suggestedModels.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Delivery Safety Mode
            </span>
            <select
              value={activeRepo.deliveryMode}
              onChange={(e) =>
                onChangeActiveRepo((p) => ({ ...p, deliveryMode: e.target.value as CiDeliveryMode }))
              }
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value="draft_pr">Draft Pull Request (Safe)</option>
              <option value="branch_only">Push Fix Branch Only</option>
              <option value="diagnose_only">Diagnose &amp; Email Only</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Status Update Email
            </span>
            <input
              type="email"
              value={activeRepo.notifyEmail}
              onChange={(e) => onChangeActiveRepo((p) => ({ ...p, notifyEmail: e.target.value }))}
              placeholder="you@company.com"
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 items-end">
          <label className="block space-y-1 md:col-span-2">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Optional Slack / Teams Alert Webhook (HTTPS)
            </span>
            <input
              type="url"
              value={activeRepo.slackWebhookUrl}
              onChange={(e) =>
                onChangeActiveRepo((p) => ({ ...p, slackWebhookUrl: e.target.value }))
              }
              placeholder="https://hooks.slack.com/services/..."
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </label>

          <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-700 rounded-lg text-xs">
            <span className="text-slate-600 dark:text-slate-300 truncate">
              Auto-route:{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {recommendedEngineLabel}
              </strong>
            </span>
            <CheckCircle2
              className={`w-4 h-4 shrink-0 ${
                hasRecommendedEngine
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-400'
              }`}
              aria-hidden="true"
            />
          </div>
        </div>
      </section>
    </div>
  );
}
