import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FlaskConical,
  Moon,
  Play,
  RefreshCw,
  Sun,
} from 'lucide-react';
import {
  buildCompanionHealerWorkflowYaml,
  buildSimulatedCiFailureRun,
  CI_ENGINE_META,
  computeCiAutopilotKpis,
  formatDurationCompact,
  parseGitHubRepoSlug,
  sanitizeCiRepo,
  validateBranchName,
  validateWorkflowFilename,
  type CiMonitoredRepo,
  type CiRepairEngine,
  type CiWorkflowRun,
} from '../lib/ciAutopilotEngine';
import {
  auth,
  loadUserCiAutopilotData,
  saveCiRepoToCloud,
  saveCiRunSummaryToCloud,
  signInWithGoogle,
  signOutUser,
} from '../lib/firebase';
import {
  getLocalAuthToken,
  loadLlmRuntimeConfig,
  saveLlmRuntimeConfig,
} from '../lib/llmConfigStore';
import { discoverLocalModels } from '../lib/localLlmClient';
import type { LlmRuntimeConfig } from '../lib/types';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { LocalLlmModal } from './LocalLlmModal';
import { CiRunInspector } from './ci/CiRunInspector';
import { StandaloneRepositoriesPanel } from './ci/StandaloneRepositoriesPanel';
import { StandaloneRunnerPanel } from './ci/StandaloneRunnerPanel';

const STORAGE_REPOS_KEY = 'ci_autopilot_standalone_repos_v2';
const STORAGE_ACTIVE_REPO_KEY = 'ci_autopilot_standalone_active_repo_v2';
const STORAGE_RUNS_KEY = 'ci_autopilot_runs_v2';
const THEME_STORAGE_KEY = 'ci_autopilot_theme_v1';

type StandaloneTab = 'runs' | 'repositories' | 'runner' | 'companion';
type RunFilterTab = 'all' | 'active' | 'fixed' | 'escalated';

interface CiServerStatusResponse {
  githubConfigured: boolean;
  webhookSecretConfigured: boolean;
  mailConfigured: boolean;
  mailProviderLabel: string;
  recommendedEngine?: Exclude<CiRepairEngine, 'auto'> | null;
  localLlmServerConfigured: boolean;
  engines: Record<
    CiRepairEngine,
    { configured: boolean; label: string; envHint: string; defaultModel: string }
  >;
}

function defaultStandaloneRepo(userEmail = ''): CiMonitoredRepo {
  return sanitizeCiRepo(
    {
      id: 'repo_primary',
      repoSlug: 'your-org/your-repo',
      displayName: 'your-repo',
      defaultBranch: 'main',
      workflowFile: 'e2e-regression.yml',
      workflowName: 'Full E2E & API Regression',
      scheduleLabel: 'Nightly 11:00 PM UTC',
      engine: 'auto',
      modelName: 'auto-best-available',
      deliveryMode: 'draft_pr',
      maxFlakyRetries: 1,
      maxAutoFixAttempts: 2,
      autoHealEnabled: true,
      notifyEmail: userEmail,
    },
    userEmail,
  );
}

function loadInitialRepos(): CiMonitoredRepo[] {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(STORAGE_REPOS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((r) => sanitizeCiRepo(r as Partial<CiMonitoredRepo>));
        }
      }
    } catch {
      // ignore corrupted storage
    }
  }
  return [defaultStandaloneRepo()];
}

function loadInitialRuns(): CiWorkflowRun[] {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(STORAGE_RUNS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as CiWorkflowRun[];
      }
    } catch {
      // ignore
    }
  }
  return [];
}

export function CiAutopilotStandaloneApp() {
  const [activeTab, setActiveTab] = useState<StandaloneTab>('runs');
  const [repos, setRepos] = useState<CiMonitoredRepo[]>(() => loadInitialRepos());
  const [activeRepoId, setActiveRepoId] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem(STORAGE_ACTIVE_REPO_KEY);
      if (saved) return saved;
    }
    return loadInitialRepos()[0].id;
  });
  const [runs, setRuns] = useState<CiWorkflowRun[]>(() => loadInitialRuns());
  const [selectedRunId, setSelectedRunId] = useState<string | null>(() => loadInitialRuns()[0]?.id ?? null);
  const [filterTab, setFilterTab] = useState<RunFilterTab>('all');

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(THEME_STORAGE_KEY) === 'dark';
  });
  const [user, setUser] = useState<User | null>(null);
  const [repoExistsInCloud, setRepoExistsInCloud] = useState(false);

  const [llmConfig, setLlmConfig] = useState<LlmRuntimeConfig>(() => loadLlmRuntimeConfig());
  const [localLlmStatus, setLocalLlmStatus] = useState<'idle' | 'checking' | 'connected' | 'no_models' | 'offline'>('idle');
  const [modelHubOpen, setModelHubOpen] = useState(false);

  const [serverStatus, setServerStatus] = useState<CiServerStatusResponse | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [copiedYaml, setCopiedYaml] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const [isTestingGitHub, setIsTestingGitHub] = useState(false);
  const [isTriggering, setIsTriggering] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isHealing, setIsHealing] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [isNotifying, setIsNotifying] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const activeRepo = useMemo(
    () => repos.find((r) => r.id === activeRepoId) ?? repos[0],
    [repos, activeRepoId],
  );

  const webhookUrl = useMemo(() => {
    if (typeof window === 'undefined') {
      return 'https://www.agentkova.com/api/ci-autopilot/webhook/github';
    }
    return `${window.location.origin}/api/ci-autopilot/webhook/github`;
  }, []);

  const companionYaml = useMemo(
    () => buildCompanionHealerWorkflowYaml(activeRepo, webhookUrl),
    [activeRepo, webhookUrl],
  );

  // Set standalone document title
  useEffect(() => {
    const prevTitle = document.title;
    document.title = 'CI Autopilot — Autonomous GitHub Actions Monitor & Self-Healer';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  // Sync light/dark theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    } else {
      root.classList.remove('dark');
      window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    }
  }, [darkMode]);

  // Persist repos, activeRepoId, and runs locally
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_REPOS_KEY, JSON.stringify(repos));
      window.localStorage.setItem(STORAGE_ACTIVE_REPO_KEY, activeRepo.id);
    } catch {
      // ignore quota errors
    }
  }, [repos, activeRepo.id]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_RUNS_KEY, JSON.stringify(runs.slice(0, 30)));
    } catch {
      // ignore
    }
  }, [runs]);

  // Firebase Auth listener for optional Cloud Sync
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
    });
    return () => unsub();
  }, []);

  // Load cloud config when signed in
  useEffect(() => {
    if (!user?.uid) return;
    let active = true;
    void loadUserCiAutopilotData(user.uid, user.email ?? '')
      .then((res) => {
        if (!active) return;
        if (res.repo) {
          setRepoExistsInCloud(res.repoExistsInCloud);
          setRepos((prev) => {
            const exists = prev.some((r) => r.repoSlug.toLowerCase() === res.repo!.repoSlug.toLowerCase());
            if (exists) return prev;
            return [res.repo!, ...prev];
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.uid, user?.email]);

  // Probe local Ollama / LM Studio if configured in Local Model Hub
  useEffect(() => {
    if (llmConfig.engine !== 'local_llm') {
      setLocalLlmStatus('idle');
      return;
    }
    let active = true;
    void discoverLocalModels({
      provider: llmConfig.provider,
      baseUrl: llmConfig.baseUrl,
      authToken: getLocalAuthToken(),
      timeoutMs: 2200,
    }).then((res) => {
      if (!active) return;
      setLocalLlmStatus(res.ok ? (res.models.length > 0 ? 'connected' : 'no_models') : 'offline');
    });
    return () => {
      active = false;
    };
  }, [llmConfig.engine, llmConfig.provider, llmConfig.baseUrl]);

  // Load server readiness and overnight webhook runs
  useEffect(() => {
    let active = true;
    const loadServer = async () => {
      try {
        const [statusRes, runsRes] = await Promise.all([
          fetch('/api/ci-autopilot/status'),
          fetch('/api/ci-autopilot/runs'),
        ]);
        if (!active) return;
        if (statusRes.ok) {
          setServerStatus((await statusRes.json()) as CiServerStatusResponse);
        }
        if (runsRes.ok) {
          const data = (await runsRes.json()) as { runs?: CiWorkflowRun[] };
          if (Array.isArray(data.runs) && data.runs.length > 0) {
            setRuns((prev) => {
              const byId = new Map<string, CiWorkflowRun>();
              for (const r of [...data.runs!, ...prev]) byId.set(r.id, r);
              return Array.from(byId.values()).slice(0, 30);
            });
          }
        }
      } catch {
        // Offline / preview fallback
      }
    };
    void loadServer();
    return () => {
      active = false;
    };
  }, []);

  const updateActiveRepo = (updater: (prev: CiMonitoredRepo) => CiMonitoredRepo) => {
    setRepos((prev) =>
      prev.map((item) => (item.id === activeRepo.id ? updater(item) : item)),
    );
  };

  const handleEngineChange = (nextEngine: CiRepairEngine) => {
    const nextDefaultModel =
      nextEngine === 'local_llm' && llmConfig.model
        ? llmConfig.model
        : CI_ENGINE_META[nextEngine].defaultModel;
    updateActiveRepo((prev) => ({
      ...prev,
      engine: nextEngine,
      modelName: nextDefaultModel,
      updatedAt: new Date().toISOString(),
    }));
  };

  const upsertRun = (nextRun: CiWorkflowRun) => {
    setRuns((prev) => {
      const idx = prev.findIndex((r) => r.id === nextRun.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = nextRun;
        return copy;
      }
      return [nextRun, ...prev].slice(0, 30);
    });
    setSelectedRunId(nextRun.id);
    if (user?.uid) {
      void saveCiRunSummaryToCloud(user.uid, nextRun).catch(() => {});
    }
  };

  const kpis = useMemo(() => computeCiAutopilotKpis(runs), [runs]);

  const filteredRuns = useMemo(() => {
    return runs.filter((r) => {
      if (filterTab === 'active') {
        return ['queued', 'in_progress', 'retrying_flaky', 'analyzing', 'fixing'].includes(r.status);
      }
      if (filterTab === 'fixed') return r.status === 'pr_opened' || r.status === 'passed';
      if (filterTab === 'escalated') return r.status === 'escalated';
      return true;
    });
  }, [runs, filterTab]);

  const selectedRun = useMemo(
    () => runs.find((r) => r.id === selectedRunId) ?? filteredRuns[0] ?? runs[0] ?? null,
    [runs, filteredRuns, selectedRunId],
  );

  const handleSaveConfig = async () => {
    const slugCheck = parseGitHubRepoSlug(activeRepo.repoSlug);
    if (!slugCheck.ok) {
      setNotice({ kind: 'error', text: slugCheck.error });
      return;
    }
    const wfCheck = validateWorkflowFilename(activeRepo.workflowFile);
    if (!wfCheck.ok) {
      setNotice({ kind: 'error', text: wfCheck.error });
      return;
    }
    const brCheck = validateBranchName(activeRepo.defaultBranch);
    if (!brCheck.ok) {
      setNotice({ kind: 'error', text: brCheck.error });
      return;
    }
    const cleaned = sanitizeCiRepo(
      {
        ...activeRepo,
        repoSlug: slugCheck.slug,
        workflowFile: wfCheck.filename,
        defaultBranch: brCheck.branch,
        updatedAt: new Date().toISOString(),
      },
      user?.email ?? '',
    );
    updateActiveRepo(() => cleaned);
    setIsSaving(true);
    try {
      if (user?.uid) {
        await saveCiRepoToCloud(user.uid, cleaned, repoExistsInCloud);
        setRepoExistsInCloud(true);
        setNotice({ kind: 'success', text: `Saved ${cleaned.repoSlug} configuration to cloud.` });
      } else {
        setNotice({ kind: 'success', text: `Saved ${cleaned.repoSlug} configuration locally.` });
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Saved locally; cloud sync failed.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestGitHub = async () => {
    const slugCheck = parseGitHubRepoSlug(activeRepo.repoSlug);
    if (!slugCheck.ok) {
      setNotice({ kind: 'error', text: slugCheck.error });
      return;
    }
    setIsTestingGitHub(true);
    setNotice(null);
    try {
      const res = await fetch('/api/ci-autopilot/test-github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoSlug: slugCheck.slug }),
      });
      const data = (await res.json()) as {
        error?: string;
        defaultBranch?: string;
        workflows?: Array<{ name: string; path: string }>;
      };
      if (!res.ok) throw new Error(data.error || 'GitHub repository check failed.');
      const firstWf = data.workflows?.[0];
      if (firstWf) {
        updateActiveRepo((prev) => ({
          ...prev,
          repoSlug: slugCheck.slug,
          defaultBranch: data.defaultBranch || prev.defaultBranch,
          workflowName: firstWf.name || prev.workflowName,
          workflowFile: firstWf.path.replace(/^\.github\/workflows\//i, '') || prev.workflowFile,
        }));
      }
      setNotice({
        kind: 'success',
        text: `Connected to ${slugCheck.slug}. Detected ${data.workflows?.length ?? 0} workflow(s).`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'GitHub check failed.',
      });
    } finally {
      setIsTestingGitHub(false);
    }
  };

  const handleTriggerRun = async () => {
    if (!serverStatus?.githubConfigured) {
      handleSimulate2hRun();
      return;
    }
    const slugCheck = parseGitHubRepoSlug(activeRepo.repoSlug);
    if (!slugCheck.ok) {
      setNotice({ kind: 'error', text: slugCheck.error });
      return;
    }
    const wfCheck = validateWorkflowFilename(activeRepo.workflowFile);
    if (!wfCheck.ok) {
      setNotice({ kind: 'error', text: wfCheck.error });
      return;
    }
    const brCheck = validateBranchName(activeRepo.defaultBranch);
    if (!brCheck.ok) {
      setNotice({ kind: 'error', text: brCheck.error });
      return;
    }

    setIsTriggering(true);
    setNotice(null);
    setActiveTab('runs');
    try {
      const res = await fetch('/api/ci-autopilot/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoSlug: slugCheck.slug,
          workflowFile: wfCheck.filename,
          branch: brCheck.branch,
          notifyEmail: activeRepo.notifyEmail,
          slackWebhookUrl: activeRepo.slackWebhookUrl,
        }),
      });
      const data = (await res.json()) as { error?: string; run?: CiWorkflowRun };
      if (!res.ok) throw new Error(data.error || 'Trigger failed.');
      if (data.run) upsertRun(data.run);
      setNotice({
        kind: 'success',
        text: `Triggered ${wfCheck.filename} on ${slugCheck.slug} (${brCheck.branch}). Monitoring continues in the cloud.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to trigger run.',
      });
    } finally {
      setIsTriggering(false);
    }
  };

  const handleSyncRuns = async () => {
    const slugCheck = parseGitHubRepoSlug(activeRepo.repoSlug);
    if (!slugCheck.ok) {
      setNotice({ kind: 'error', text: slugCheck.error });
      return;
    }
    setIsSyncing(true);
    setNotice(null);
    try {
      const res = await fetch('/api/ci-autopilot/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoId: activeRepo.id,
          repoSlug: slugCheck.slug,
          workflowFile: activeRepo.workflowFile,
        }),
      });
      const data = (await res.json()) as { error?: string; runs?: CiWorkflowRun[] };
      if (!res.ok) throw new Error(data.error || 'Sync failed.');
      const fetched = data.runs ?? [];
      if (fetched.length > 0) {
        setRuns((prev) => {
          const byId = new Map<string, CiWorkflowRun>();
          for (const r of [...fetched, ...prev]) byId.set(r.id, r);
          return Array.from(byId.values()).slice(0, 30);
        });
        setSelectedRunId(fetched[0].id);
      }
      setNotice({
        kind: 'success',
        text: `Synced ${fetched.length} workflow run(s) from ${slugCheck.slug}.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not sync runs.',
      });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSimulate2hRun = () => {
    const nextNum = 418 + runs.length;
    const sim = buildSimulatedCiFailureRun(activeRepo, nextNum);
    upsertRun(sim);
    setActiveTab('runs');
    setFilterTab('all');
    setNotice({
      kind: 'info',
      text: `Simulated a 1h 48m failed ${activeRepo.repoSlug} run (#${nextNum}) with 3 parsed failures. Click Auto-Fix to generate a Draft PR and execution trace.`,
    });
  };

  const handleRetryFlaky = async (run: CiWorkflowRun) => {
    setIsRetrying(true);
    setNotice(null);
    try {
      const res = await fetch('/api/ci-autopilot/rerun-failed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          run,
          notifyEmail: activeRepo.notifyEmail,
          slackWebhookUrl: activeRepo.slackWebhookUrl,
        }),
      });
      const data = (await res.json()) as { error?: string; run?: CiWorkflowRun };
      if (!res.ok) throw new Error(data.error || 'Retry failed.');
      if (data.run) upsertRun(data.run);
      setNotice({ kind: 'success', text: `Re-ran failed jobs for #${run.runNumber}.` });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Retry failed.',
      });
    } finally {
      setIsRetrying(false);
    }
  };

  const handleHealRun = async (run: CiWorkflowRun) => {
    setIsHealing(true);
    setNotice(null);
    try {
      const res = await fetch('/api/ci-autopilot/heal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          run,
          engine: activeRepo.engine,
          modelName: activeRepo.modelName,
          deliveryMode: activeRepo.deliveryMode,
          notifyEmail: activeRepo.notifyEmail,
          slackWebhookUrl: activeRepo.slackWebhookUrl,
          simulationMode: Boolean(run.isSimulated),
        }),
      });
      const data = (await res.json()) as { error?: string; run?: CiWorkflowRun };
      if (!res.ok) throw new Error(data.error || 'Self-healing failed.');
      if (data.run) upsertRun(data.run);
      setNotice({
        kind: 'success',
        text: `Self-healing completed for #${run.runNumber} via ${CI_ENGINE_META[data.run?.fixAttempt?.engine ?? activeRepo.engine].shortLabel}. Draft PR & status update ready.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Self-healing failed.',
      });
    } finally {
      setIsHealing(false);
    }
  };

  const handleSendStatusUpdate = async (run: CiWorkflowRun) => {
    setIsNotifying(true);
    setNotice(null);
    try {
      const milestone =
        run.status === 'pr_opened'
          ? 'pr_opened'
          : run.status === 'passed'
            ? 'passed'
            : run.status === 'retrying_flaky'
              ? 'retrying_flaky'
              : run.status === 'escalated'
                ? 'escalated'
                : 'failures_captured';
      const res = await fetch('/api/ci-autopilot/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          run,
          milestone,
          notifyEmail: activeRepo.notifyEmail,
          slackWebhookUrl: activeRepo.slackWebhookUrl,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        notifications?: CiWorkflowRun['notifications'];
      };
      if (!res.ok) throw new Error(data.error || 'Notification failed.');
      upsertRun({ ...run, notifications: [...run.notifications, ...(data.notifications ?? [])] });
      setNotice({ kind: 'success', text: `Status update recorded for #${run.runNumber}.` });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Status update failed.',
      });
    } finally {
      setIsNotifying(false);
    }
  };

  const readinessItems = useMemo(
    () => [
      { label: 'GitHub Actions', ready: Boolean(serverStatus?.githubConfigured) },
      { label: 'Claude', ready: Boolean(serverStatus?.engines?.claude?.configured) },
      { label: 'Antigravity', ready: Boolean(serverStatus?.engines?.antigravity?.configured) },
      {
        label: 'Local LLM',
        ready: Boolean(serverStatus?.localLlmServerConfigured || localLlmStatus === 'connected'),
      },
      { label: 'Email Alerts', ready: Boolean(serverStatus?.mailConfigured) },
    ],
    [serverStatus, localLlmStatus],
  );

  const recommendedEngineLabel = serverStatus?.recommendedEngine
    ? CI_ENGINE_META[serverStatus.recommendedEngine].shortLabel
    : localLlmStatus === 'connected'
      ? 'Local LLM'
      : 'Add Secret / CLI';

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAFA] dark:bg-[#111114] text-zinc-900 dark:text-zinc-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="h-14 sticky top-0 z-30 flex items-center justify-between gap-8 px-4 sm:px-6 bg-white dark:bg-[#18181B] border-b border-zinc-200 dark:border-zinc-800">
        {/* Zone 1: Single-line Brand Wordmark */}
        <a
          href="/ci-autopilot"
          className="font-display text-base font-bold tracking-tight text-zinc-900 dark:text-zinc-100 whitespace-nowrap shrink-0"
        >
          CI Autopilot
        </a>

        {/* Zone 2: 4 Single-line Navigation Links */}
        <nav aria-label="CI Autopilot navigation" className="flex items-center gap-6 overflow-x-auto">
          {(
            [
              { id: 'runs', label: 'Runs' },
              { id: 'repositories', label: 'Repositories' },
              { id: 'runner', label: 'Self-Host Runner' },
              { id: 'companion', label: 'Companion YAML' },
            ] as const
          ).map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => setActiveTab(item.id)}
                className={`text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer py-1 ${
                  isActive
                    ? 'font-semibold text-[#1D4ED8] dark:text-[#60A5FA] underline underline-offset-8 decoration-2'
                    : 'font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            disabled={isTriggering}
            onClick={() => void handleTriggerRun()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            {isTriggering ? 'Triggering…' : 'Trigger CI Run'}
          </button>
        </div>
      </header>

      {/* Main Independent Workspace */}
      <main className="flex-1 w-full max-w-[1400px] mx-auto px-4 sm:px-6 py-5 space-y-5">
        {/* Workspace Utility Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <label className="inline-flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
              <span className="whitespace-nowrap">Active Repo</span>
              <select
                aria-label="Active monitored repository"
                value={activeRepo.id}
                onChange={(e) => setActiveRepoId(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-mono font-medium bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100"
              >
                {repos.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.repoSlug} ({r.defaultBranch})
                  </option>
                ))}
              </select>
            </label>
            <span className="text-xs text-zinc-500 dark:text-zinc-400 hidden sm:inline">
              Engine: <strong className="text-zinc-900 dark:text-zinc-200">{CI_ENGINE_META[activeRepo.engine].shortLabel}</strong>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSimulate2hRun}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FlaskConical className="w-3.5 h-3.5" aria-hidden="true" />
              Simulate Failed 2h Run
            </button>

            <button
              type="button"
              disabled={isSyncing}
              onClick={() => void handleSyncRuns()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} aria-hidden="true" />
              {isSyncing ? 'Syncing…' : 'Sync Runs'}
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              className="p-2 text-zinc-600 dark:text-zinc-300 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg cursor-pointer shrink-0"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" aria-hidden="true" /> : <Moon className="w-3.5 h-3.5" aria-hidden="true" />}
            </button>

            {user ? (
              <button
                type="button"
                onClick={() => void signOutUser()}
                className="px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sign out ({user.email?.split('@')[0]})
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                className="px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                Cloud Sync Sign-In
              </button>
            )}
          </div>
        </div>

        {/* Inline Notice */}
        {notice && (
          <div
            role="status"
            className={`px-4 py-2.5 text-xs rounded-lg border flex items-center justify-between gap-3 ${
              notice.kind === 'error'
                ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/70 text-red-800 dark:text-red-200'
                : notice.kind === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900/70 text-emerald-800 dark:text-emerald-200'
                  : 'bg-zinc-100 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-200'
            }`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-xs font-medium underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* TAB 1: RUNS (LIVE OPERATIONS DESK) */}
        {activeTab === 'runs' && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="p-4 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl">
                <div className="text-xs text-zinc-500 dark:text-zinc-400">Active Runs</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-zinc-900 dark:text-zinc-100 mt-1">
                  {kpis.activeRuns}
                </div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                  Monitored 24/7
                </div>
              </div>
              <div className="p-4 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl">
                <div className="text-xs text-zinc-500 dark:text-zinc-400">7d Pass &amp; Heal Rate</div>
                <div
                  className={`font-mono tabular-nums text-2xl font-semibold mt-1 ${
                    runs.length === 0
                      ? 'text-zinc-500 dark:text-zinc-400 text-xl'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {runs.length === 0 ? 'No data yet' : `${kpis.passRatePct}%`}
                </div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                  {runs.length === 0
                    ? 'Trigger or sync runs to measure'
                    : `Across ${runs.length} tracked run${runs.length === 1 ? '' : 's'}`}
                </div>
              </div>
              <div className="p-4 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl">
                <div className="text-xs text-zinc-500 dark:text-zinc-400">Failures Auto-Healed</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-zinc-900 dark:text-zinc-100 mt-1">
                  {kpis.autoHealedCount}
                </div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                  Auto-route: {recommendedEngineLabel}
                </div>
              </div>
              <div className="p-4 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl">
                <div className="text-xs text-zinc-500 dark:text-zinc-400">Open Auto-Fix PRs</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-[#1D4ED8] dark:text-[#60A5FA] mt-1">
                  {kpis.openFixPrs}
                </div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                  Draft PR safety default
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch min-h-[560px]">
              <div className="lg:col-span-4 flex flex-col bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                <div className="p-3.5 border-b border-zinc-200 dark:border-zinc-800 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h1 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Monitored Runs
                    </h1>
                    <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                      {filteredRuns.length} shown
                    </span>
                  </div>
                  <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-lg">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'active', label: 'Active' },
                        { id: 'fixed', label: 'Fixed' },
                        { id: 'escalated', label: 'Escalated' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setFilterTab(tab.id)}
                        className={`flex-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          filterTab === tab.id
                            ? 'bg-white dark:bg-[#18181B] text-zinc-900 dark:text-zinc-100 shadow-xs'
                            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800/70">
                  {filteredRuns.length === 0 ? (
                    <div className="p-6 text-center space-y-3">
                      <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                        No workflow runs captured yet
                      </p>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                        Use the Self-Host Runner with <code className="font-mono">gh auth login</code> for private repos, trigger a live GitHub Actions workflow, or run a 1h 48m failure simulation.
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={handleSimulate2hRun}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg whitespace-nowrap cursor-pointer"
                        >
                          <FlaskConical className="w-3.5 h-3.5" aria-hidden="true" />
                          Simulate Failed 2h Run
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveTab('runner')}
                          className="px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg whitespace-nowrap cursor-pointer"
                        >
                          Setup Private Repo CLI
                        </button>
                      </div>
                    </div>
                  ) : (
                    filteredRuns.map((run) => {
                      const isSelected = selectedRun?.id === run.id;
                      return (
                        <button
                          key={run.id}
                          type="button"
                          onClick={() => setSelectedRunId(run.id)}
                          className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-[#1D4ED8]/8 dark:bg-[#3B82F6]/12'
                              : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                              #{run.runNumber} · {run.workflowName}
                            </span>
                            <span className="font-mono tabular-nums text-xs text-zinc-500 dark:text-zinc-400 shrink-0">
                              {formatDurationCompact(run.durationSec)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                            <span className="font-mono truncate">{run.repoSlug}</span>
                            <span aria-hidden="true">·</span>
                            <span>{run.failures.length} failed</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={`font-medium ${
                                run.status === 'pr_opened' || run.status === 'passed'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : run.status === 'analyzing' || run.status === 'escalated'
                                    ? 'text-red-600 dark:text-red-400'
                                    : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {run.status === 'pr_opened'
                                ? 'PR Opened'
                                : run.status === 'passed'
                                  ? 'Passed'
                                  : run.status === 'analyzing'
                                    ? 'Failed'
                                    : run.status === 'retrying_flaky'
                                      ? 'Retrying'
                                      : run.status === 'escalated'
                                        ? 'Needs Review'
                                        : 'Running'}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="lg:col-span-8">
                {selectedRun ? (
                  <CiRunInspector
                    run={selectedRun}
                    selectedEngine={activeRepo.engine}
                    selectedModel={activeRepo.modelName}
                    isHealing={isHealing}
                    isRetrying={isRetrying}
                    isNotifying={isNotifying}
                    onRetryFlaky={(r) => void handleRetryFlaky(r)}
                    onHealRun={(r) => void handleHealRun(r)}
                    onSendStatusUpdate={(r) => void handleSendStatusUpdate(r)}
                  />
                ) : (
                  <div className="h-full min-h-[380px] flex flex-col items-center justify-center text-center p-8 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl space-y-3">
                    <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                      Ready to Monitor {activeRepo.repoSlug}
                    </h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md leading-relaxed">
                      Trigger a GitHub Actions workflow, connect your private repo via the Self-Host Runner (<code className="font-mono">gh auth login</code>), or simulate a 1h 48m failed suite to inspect automated diagnosis, execution trace, and Draft PR diffs.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: MULTI-REPO MANAGER */}
        {activeTab === 'repositories' && (
          <StandaloneRepositoriesPanel
            repos={repos}
            activeRepo={activeRepo}
            readinessItems={readinessItems}
            recommendedEngineLabel={recommendedEngineLabel}
            hasRecommendedEngine={Boolean(
              serverStatus?.recommendedEngine || localLlmStatus === 'connected',
            )}
            isTestingGitHub={isTestingGitHub}
            isSyncing={isSyncing}
            isSaving={isSaving}
            onSelectRepo={setActiveRepoId}
            onAddRepo={(created) => {
              setRepos((prev) => [created, ...prev]);
              setActiveRepoId(created.id);
              setNotice({ kind: 'success', text: `Added ${created.repoSlug} to monitored repositories.` });
            }}
            onDeleteRepo={(id) => {
              setRepos((prev) => {
                const next = prev.filter((r) => r.id !== id);
                if (activeRepoId === id && next[0]) setActiveRepoId(next[0].id);
                return next;
              });
            }}
            onChangeActiveRepo={updateActiveRepo}
            onEngineChange={handleEngineChange}
            onOpenModelHub={() => setModelHubOpen(true)}
            onTestGitHub={() => void handleTestGitHub()}
            onSyncRuns={() => void handleSyncRuns()}
            onSaveConfig={() => void handleSaveConfig()}
          />
        )}

        {/* TAB 3: SELF-HOST RUNNER (gh auth login + DOCKER + INDEPENDENT CLI) */}
        {activeTab === 'runner' && <StandaloneRunnerPanel repo={activeRepo} />}

        {/* TAB 4: SLEEP-PROOF GITHUB COMPANION YAML */}
        {activeTab === 'companion' && (
          <section className="p-5 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-zinc-200 dark:border-zinc-800">
              <div>
                <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Sleep-Proof GitHub Actions Companion Workflow
                </h2>
                <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1 max-w-2xl">
                  Commit <code className="font-mono">.github/workflows/ci-autopilot-healer.yml</code> to{' '}
                  <code className="font-mono">{activeRepo.repoSlug}</code>. GitHub wakes this workflow automatically after your 1.5–2h test suite finishes—even when your laptop is shut down—and sends a signed HMAC-SHA256 alert to CI Autopilot.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(companionYaml);
                    setCopiedYaml(true);
                    setTimeout(() => setCopiedYaml(false), 1800);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg whitespace-nowrap cursor-pointer"
                >
                  {copiedYaml ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedYaml ? 'Copied YAML' : 'Copy YAML'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const blob = new Blob([companionYaml], { type: 'text/yaml;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'ci-autopilot-healer.yml';
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Download .yml
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 rounded-lg">
              <div className="min-w-0">
                <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  Signed Webhook Endpoint (HMAC-SHA256)
                </div>
                <div className="font-mono text-xs text-zinc-900 dark:text-zinc-100 truncate">
                  {webhookUrl}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(webhookUrl);
                  setCopiedUrl(true);
                  setTimeout(() => setCopiedUrl(false), 1800);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-700 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedUrl ? 'Copied' : 'Copy URL'}
              </button>
            </div>

            <pre className="p-4 text-xs font-mono leading-relaxed text-zinc-800 dark:text-zinc-200 bg-zinc-50 dark:bg-[#111114] border border-zinc-200 dark:border-zinc-800 rounded-lg overflow-x-auto max-h-[540px]">
              {companionYaml}
            </pre>
          </section>
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] px-4 sm:px-6 py-3">
        <div className="max-w-[1400px] mx-auto flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-500 dark:text-zinc-400">
          <span>CI Autopilot — Standalone Autonomous QA &amp; GitHub Actions Monitor</span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setModelHubOpen(true)}
              className="hover:text-zinc-900 dark:hover:text-zinc-200 hover:underline underline-offset-2 cursor-pointer"
            >
              Local Model Hub
            </button>
            <a
              href="/"
              className="hover:text-zinc-900 dark:hover:text-zinc-200 hover:underline underline-offset-2"
            >
              Main Workspace
            </a>
          </div>
        </div>
      </footer>

      <LocalLlmModal
        open={modelHubOpen}
        config={llmConfig}
        onClose={() => setModelHubOpen(false)}
        onSaveConfig={(next) => {
          saveLlmRuntimeConfig(next);
          setLlmConfig(next);
        }}
      />
    </div>
  );
}
