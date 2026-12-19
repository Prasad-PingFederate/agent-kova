import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  ExternalLink,
  FileCode2,
  FlaskConical,
  Play,
  RefreshCw,
  Save,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import {
  buildSimulatedCiFailureRun,
  CI_ENGINE_META,
  computeCiAutopilotKpis,
  formatDurationCompact,
  parseGitHubRepoSlug,
  sanitizeCiRepo,
  validateBranchName,
  validateWorkflowFilename,
  type CiDeliveryMode,
  type CiMonitoredRepo,
  type CiRepairEngine,
  type CiWorkflowRun,
} from '../lib/ciAutopilotEngine';
import {
  loadUserCiAutopilotData,
  saveCiRepoToCloud,
  saveCiRunSummaryToCloud,
} from '../lib/firebase';
import { getLocalAuthToken } from '../lib/llmConfigStore';
import type { LlmRuntimeConfig } from '../lib/types';
import { CiRunInspector } from './ci/CiRunInspector';
import { CompanionYamlModal } from './ci/CompanionYamlModal';

const STORAGE_REPO_KEY = 'ci_autopilot_repo_v2';
const STORAGE_RUNS_KEY = 'ci_autopilot_runs_v2';

interface CiServerStatusResponse {
  githubConfigured: boolean;
  webhookSecretConfigured: boolean;
  mailConfigured: boolean;
  mailProviderLabel: string;
  defaultNotifyEmail: string | null;
  alertWebhookConfigured: boolean;
  systemTooling?: {
    claudeCliAvailable: boolean;
    geminiCliAvailable: boolean;
    antigravityCliAvailable: boolean;
    gitCliAvailable: boolean;
  };
  recommendedEngine?: Exclude<CiRepairEngine, 'auto'> | null;
  recommendedEngineReason?: string;
  localLlmServerConfigured: boolean;
  localLlmDefaultModel: string;
  bufferedWebhookRunsCount: number;
  engines: Record<
    CiRepairEngine,
    {
      configured: boolean;
      label: string;
      envHint: string;
      defaultModel: string;
    }
  >;
}

interface CiAutopilotViewProps {
  llmConfig: LlmRuntimeConfig;
  localLlmStatus: 'idle' | 'checking' | 'connected' | 'no_models' | 'offline';
  userId?: string;
  userEmail?: string;
  externalTriggerCount?: number;
  onOpenModelHub: () => void;
}

type RunFilterTab = 'all' | 'active' | 'fixed' | 'escalated';

function loadInitialRepo(userEmail?: string): CiMonitoredRepo {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(STORAGE_REPO_KEY);
      if (raw) {
        return sanitizeCiRepo(JSON.parse(raw) as Partial<CiMonitoredRepo>, userEmail || '');
      }
    } catch {
      // ignore corrupted local storage
    }
  }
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
      notifyEmail: userEmail || '',
    },
    userEmail || '',
  );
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

export function CiAutopilotView({
  llmConfig,
  localLlmStatus,
  userId,
  userEmail,
  externalTriggerCount = 0,
  onOpenModelHub,
}: CiAutopilotViewProps) {
  const [repo, setRepo] = useState<CiMonitoredRepo>(() => loadInitialRepo(userEmail));
  const [runs, setRuns] = useState<CiWorkflowRun[]>(() => loadInitialRuns());
  const [selectedRunId, setSelectedRunId] = useState<string | null>(() => loadInitialRuns()[0]?.id ?? null);
  const [filterTab, setFilterTab] = useState<RunFilterTab>('all');
  const [configOpen, setConfigOpen] = useState(() => loadInitialRuns().length === 0);
  const [yamlModalOpen, setYamlModalOpen] = useState(false);

  const [serverStatus, setServerStatus] = useState<CiServerStatusResponse | null>(null);
  const [repoExistsInCloud, setRepoExistsInCloud] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);

  const [isTestingGitHub, setIsTestingGitHub] = useState(false);
  const [isTriggering, setIsTriggering] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isHealing, setIsHealing] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [isNotifying, setIsNotifying] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const lastExternalTriggerRef = useRef(externalTriggerCount);

  const webhookUrl = useMemo(() => {
    if (typeof window === 'undefined') {
      return 'https://www.agentkova.com/api/ci-autopilot/webhook/github';
    }
    return `${window.location.origin}/api/ci-autopilot/webhook/github`;
  }, []);

  // Persist locally on changes
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_REPO_KEY, JSON.stringify(repo));
    } catch {
      // ignore storage quota errors
    }
  }, [repo]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_RUNS_KEY, JSON.stringify(runs.slice(0, 30)));
    } catch {
      // ignore
    }
  }, [runs]);

  // Fetch server engine/GitHub readiness and overnight webhook runs on mount
  useEffect(() => {
    let active = true;
    const loadServerData = async () => {
      try {
        const [statusRes, runsRes] = await Promise.all([
          fetch('/api/ci-autopilot/status'),
          fetch('/api/ci-autopilot/runs'),
        ]);
        if (!active) return;
        if (statusRes.ok) {
          const data = (await statusRes.json()) as CiServerStatusResponse;
          setServerStatus(data);
        }
        if (runsRes.ok) {
          const data = (await runsRes.json()) as { runs?: CiWorkflowRun[] };
          if (Array.isArray(data.runs) && data.runs.length > 0) {
            setRuns((prev) => {
              const byId = new Map<string, CiWorkflowRun>();
              for (const r of [...data.runs!, ...prev]) {
                byId.set(r.id, r);
              }
              return Array.from(byId.values()).slice(0, 30);
            });
          }
        }
      } catch {
        // Offline / local preview fallback
      }
    };
    void loadServerData();
    return () => {
      active = false;
    };
  }, []);

  // Sync repository profile with Firestore when signed in
  useEffect(() => {
    if (!userId) return;
    let active = true;
    void loadUserCiAutopilotData(userId, userEmail)
      .then((res) => {
        if (!active) return;
        if (res.repo) {
          setRepo(res.repo);
          setRepoExistsInCloud(res.repoExistsInCloud);
        }
      })
      .catch(() => {
        // Keep local state if cloud sync fails
      });
    return () => {
      active = false;
    };
  }, [userId, userEmail]);

  const kpis = useMemo(() => computeCiAutopilotKpis(runs), [runs]);

  const filteredRuns = useMemo(() => {
    return runs.filter((r) => {
      if (filterTab === 'active') {
        return ['queued', 'in_progress', 'retrying_flaky', 'analyzing', 'fixing'].includes(r.status);
      }
      if (filterTab === 'fixed') {
        return r.status === 'pr_opened' || r.status === 'passed';
      }
      if (filterTab === 'escalated') {
        return r.status === 'escalated';
      }
      return true;
    });
  }, [runs, filterTab]);

  const selectedRun = useMemo(
    () => runs.find((r) => r.id === selectedRunId) ?? filteredRuns[0] ?? runs[0] ?? null,
    [runs, filteredRuns, selectedRunId],
  );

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
    if (userId) {
      void saveCiRunSummaryToCloud(userId, nextRun).catch(() => {});
    }
  };

  const handleEngineChange = (nextEngine: CiRepairEngine) => {
    const nextDefaultModel =
      nextEngine === 'local_llm' && llmConfig.model
        ? llmConfig.model
        : CI_ENGINE_META[nextEngine].defaultModel;
    setRepo((prev) => ({
      ...prev,
      engine: nextEngine,
      modelName: nextDefaultModel,
      updatedAt: new Date().toISOString(),
    }));
  };

  const handleSaveConfig = async () => {
    const slugCheck = parseGitHubRepoSlug(repo.repoSlug);
    if (!slugCheck.ok) {
      setNotice({ kind: 'error', text: slugCheck.error });
      return;
    }
    const wfCheck = validateWorkflowFilename(repo.workflowFile);
    if (!wfCheck.ok) {
      setNotice({ kind: 'error', text: wfCheck.error });
      return;
    }
    const brCheck = validateBranchName(repo.defaultBranch);
    if (!brCheck.ok) {
      setNotice({ kind: 'error', text: brCheck.error });
      return;
    }

    const cleaned = sanitizeCiRepo(
      {
        ...repo,
        repoSlug: slugCheck.slug,
        workflowFile: wfCheck.filename,
        defaultBranch: brCheck.branch,
        updatedAt: new Date().toISOString(),
      },
      userEmail || '',
    );
    setRepo(cleaned);
    setIsSaving(true);
    try {
      if (userId) {
        await saveCiRepoToCloud(userId, cleaned, repoExistsInCloud);
        setRepoExistsInCloud(true);
        setNotice({ kind: 'success', text: `Saved ${cleaned.repoSlug} CI Autopilot configuration to cloud.` });
      } else {
        setNotice({ kind: 'success', text: `Saved ${cleaned.repoSlug} configuration locally (sign in with Google to sync across devices).` });
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Saved locally, but cloud sync failed.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestGitHub = async () => {
    const slugCheck = parseGitHubRepoSlug(repo.repoSlug);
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
        setRepo((prev) => ({
          ...prev,
          repoSlug: slugCheck.slug,
          defaultBranch: data.defaultBranch || prev.defaultBranch,
          workflowName: firstWf.name || prev.workflowName,
          workflowFile: firstWf.path.replace(/^\.github\/workflows\//i, '') || prev.workflowFile,
        }));
      }
      setNotice({
        kind: 'success',
        text: `Connected to ${slugCheck.slug}. Found ${data.workflows?.length ?? 0} GitHub Actions workflow(s).`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'GitHub repository connection failed.',
      });
    } finally {
      setIsTestingGitHub(false);
    }
  };

  const handleTriggerRun = async () => {
    const slugCheck = parseGitHubRepoSlug(repo.repoSlug);
    if (!slugCheck.ok) {
      setNotice({ kind: 'error', text: slugCheck.error });
      return;
    }
    const wfCheck = validateWorkflowFilename(repo.workflowFile);
    if (!wfCheck.ok) {
      setNotice({ kind: 'error', text: wfCheck.error });
      return;
    }
    const brCheck = validateBranchName(repo.defaultBranch);
    if (!brCheck.ok) {
      setNotice({ kind: 'error', text: brCheck.error });
      return;
    }

    setIsTriggering(true);
    setNotice(null);
    try {
      const res = await fetch('/api/ci-autopilot/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoSlug: slugCheck.slug,
          workflowFile: wfCheck.filename,
          branch: brCheck.branch,
          notifyEmail: repo.notifyEmail,
          slackWebhookUrl: repo.slackWebhookUrl,
        }),
      });
      const data = (await res.json()) as { error?: string; run?: CiWorkflowRun };
      if (!res.ok) throw new Error(data.error || 'Failed to trigger GitHub Actions run.');
      if (data.run) upsertRun(data.run);
      setNotice({
        kind: 'success',
        text: `Triggered ${wfCheck.filename} on ${slugCheck.slug} (${brCheck.branch}). Cloud monitoring is active — you can safely sleep or close your laptop.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to trigger workflow.',
      });
    } finally {
      setIsTriggering(false);
    }
  };

  // Wire top header primary CTA ("Trigger CI Run")
  useEffect(() => {
    if (externalTriggerCount > lastExternalTriggerRef.current) {
      lastExternalTriggerRef.current = externalTriggerCount;
      if (serverStatus?.githubConfigured) {
        void handleTriggerRun();
      } else {
        handleSimulate2hRun();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalTriggerCount]);

  const handleSyncRuns = async () => {
    const slugCheck = parseGitHubRepoSlug(repo.repoSlug);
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
          repoId: repo.id,
          repoSlug: slugCheck.slug,
          workflowFile: repo.workflowFile,
        }),
      });
      const data = (await res.json()) as { error?: string; runs?: CiWorkflowRun[] };
      if (!res.ok) throw new Error(data.error || 'Failed to sync GitHub runs.');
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
        text: `Synced ${fetched.length} recent GitHub Actions run(s) from ${slugCheck.slug}.`,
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
    const sim = buildSimulatedCiFailureRun(repo, nextNum);
    upsertRun(sim);
    setFilterTab('all');
    setConfigOpen(false);
    setNotice({
      kind: 'info',
      text: `Simulated a 1h 48m failed ${repo.repoSlug} run (#${nextNum}) with 3 parsed failures. Click Auto-Fix to test self-healing, Draft PR creation, and status updates.`,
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
          notifyEmail: repo.notifyEmail,
          slackWebhookUrl: repo.slackWebhookUrl,
        }),
      });
      const data = (await res.json()) as { error?: string; run?: CiWorkflowRun };
      if (!res.ok) throw new Error(data.error || 'Failed to re-run failed jobs.');
      if (data.run) upsertRun(data.run);
      setNotice({
        kind: 'success',
        text: `Re-ran failed jobs for #${run.runNumber} and logged a status update.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Retry failed.',
      });
    } finally {
      setIsRetrying(false);
    }
  };

  const runBrowserLocalLlmRepair = async (run: CiWorkflowRun): Promise<CiWorkflowRun> => {
    const base = (llmConfig.baseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
    const model = repo.modelName || llmConfig.model || 'qwen2.5-coder:14b';
    const endpoint = base.endsWith('/v1')
      ? `${base}/chat/completions`
      : `${base}/v1/chat/completions`;

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const authToken = getLocalAuthToken();
    if (authToken) headers.Authorization = `Bearer ${authToken}`;

    const failureText = run.failures
      .map((f, i) => `${i + 1}. [${f.category}] ${f.filePath} - ${f.testName}: ${f.errorMessage}`)
      .join('\n');

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'system',
            content:
              'You are a senior QA engineer. Return JSON inside ```json ... ``` with keys rootCauseSummary, verificationNotes, and patchedFiles ([{path, summary, diffPreview}]).',
          },
          {
            role: 'user',
            content: `Repository: ${run.repoSlug} (${run.branch})\nFailures:\n${failureText}`,
          },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`Browser Local LLM (${base}) returned HTTP ${res.status}.`);
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const reply = data.choices?.[0]?.message?.content || '';
    const jsonMatch = reply.match(/```json\s*([\s\S]*?)\s*```/i) || reply.match(/(\{[\s\S]*\})/);
    let rootCauseSummary = reply.slice(0, 600) || 'Local LLM completed root-cause diagnosis.';
    let verificationNotes = 'Verify patch locally or push branch to trigger GitHub Actions.';
    let patchedFiles: NonNullable<CiWorkflowRun['fixAttempt']>['patchedFiles'] = [];
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[1]) as {
          rootCauseSummary?: string;
          verificationNotes?: string;
          patchedFiles?: Array<{ path: string; summary: string; diffPreview: string }>;
        };
        if (parsed.rootCauseSummary) rootCauseSummary = parsed.rootCauseSummary;
        if (parsed.verificationNotes) verificationNotes = parsed.verificationNotes;
        if (Array.isArray(parsed.patchedFiles)) patchedFiles = parsed.patchedFiles;
      } catch {
        // use raw text summary
      }
    }

    const now = new Date().toISOString();
    const updated: CiWorkflowRun = {
      ...run,
      status: 'pr_opened',
      autoFixAttemptsUsed: run.autoFixAttemptsUsed + 1,
      fixAttempt: {
        id: `fix_local_${Date.now().toString(36)}`,
        engine: 'local_llm',
        modelUsed: `${model} (Local Browser Hub)`,
        category: run.failures[0]?.category || 'logic_bug',
        rootCauseSummary,
        verificationStatus: 'pending_ci',
        verificationNotes,
        branchName: `ci-autofix/run-${run.runNumber}`,
        patchedFiles,
        proofSteps: [
          {
            id: 'loc_1',
            kind: 'thought',
            title: `Ran Local LLM (${model}) via ${base}`,
            detail: `Analyzed ${run.failures.length} failure(s) directly against your local model server.`,
            timestamp: now,
            status: 'completed',
          },
          {
            id: 'loc_2',
            kind: 'patch',
            title: `Generated ${patchedFiles.length} patch proposal(s)`,
            detail: rootCauseSummary.slice(0, 300),
            timestamp: now,
            status: 'completed',
          },
        ],
        createdAt: now,
      },
    };

    // Send milestone status notification via server
    try {
      const notifyRes = await fetch('/api/ci-autopilot/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          run: updated,
          milestone: 'pr_opened',
          notifyEmail: repo.notifyEmail,
          slackWebhookUrl: repo.slackWebhookUrl,
        }),
      });
      if (notifyRes.ok) {
        const nd = (await notifyRes.json()) as { notifications?: CiWorkflowRun['notifications'] };
        if (nd.notifications) {
          updated.notifications = [...run.notifications, ...nd.notifications];
        }
      }
    } catch {
      // ignore notification failure
    }
    return updated;
  };

  const handleHealRun = async (run: CiWorkflowRun) => {
    setIsHealing(true);
    setNotice(null);
    try {
      // If user chose Local LLM (or Auto with no server engine configured) and browser Local LLM Hub is connected, run directly via local browser Ollama/LM Studio
      const useBrowserLocal =
        !run.isSimulated &&
        localLlmStatus === 'connected' &&
        ((repo.engine === 'local_llm' && !serverStatus?.localLlmServerConfigured) ||
          (repo.engine === 'auto' && !serverStatus?.recommendedEngine));

      if (useBrowserLocal) {
        const repaired = await runBrowserLocalLlmRepair(run);
        upsertRun(repaired);
        setNotice({
          kind: 'success',
          text: `Local LLM (${repo.modelName || llmConfig.model}) analyzed run #${run.runNumber} and prepared repair patches.`,
        });
        return;
      }

      const res = await fetch('/api/ci-autopilot/heal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          run,
          engine: repo.engine,
          modelName: repo.modelName,
          deliveryMode: repo.deliveryMode,
          notifyEmail: repo.notifyEmail,
          slackWebhookUrl: repo.slackWebhookUrl,
          simulationMode: Boolean(run.isSimulated),
        }),
      });
      const data = (await res.json()) as { error?: string; run?: CiWorkflowRun };
      if (!res.ok) throw new Error(data.error || 'Self-healing repair failed.');
      if (data.run) upsertRun(data.run);
      setNotice({
        kind: 'success',
        text: `Self-healing completed for #${run.runNumber} via ${CI_ENGINE_META[data.run?.fixAttempt?.engine ?? repo.engine].shortLabel}. Draft PR & status update ready.`,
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
          notifyEmail: repo.notifyEmail,
          slackWebhookUrl: repo.slackWebhookUrl,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        notifications?: CiWorkflowRun['notifications'];
      };
      if (!res.ok) throw new Error(data.error || 'Status update failed.');
      const updatedRun: CiWorkflowRun = {
        ...run,
        notifications: [...run.notifications, ...(data.notifications ?? [])],
      };
      upsertRun(updatedRun);
      setNotice({
        kind: 'success',
        text: `Status update recorded for #${run.runNumber}.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not send status update.',
      });
    } finally {
      setIsNotifying(false);
    }
  };

  const readinessItems = useMemo(() => {
    const items: Array<{ label: string; ready: boolean }> = [
      { label: 'GitHub Actions', ready: Boolean(serverStatus?.githubConfigured) },
      { label: 'Claude', ready: Boolean(serverStatus?.engines?.claude?.configured) },
      { label: 'Antigravity', ready: Boolean(serverStatus?.engines?.antigravity?.configured) },
      {
        label: 'Local LLM',
        ready: Boolean(serverStatus?.localLlmServerConfigured || localLlmStatus === 'connected'),
      },
      {
        label: 'OpenAI / OpenRouter / Groq',
        ready: Boolean(
          serverStatus?.engines?.openai?.configured ||
            serverStatus?.engines?.openrouter?.configured ||
            serverStatus?.engines?.groq?.configured,
        ),
      },
      { label: 'Email Alerts', ready: Boolean(serverStatus?.mailConfigured) },
    ];
    return items;
  }, [serverStatus, localLlmStatus]);

  return (
      <div className="h-full overflow-y-auto px-4 sm:px-6 py-6 bg-[#FAFAFA] dark:bg-[#111114]">
        <div className="max-w-6xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-display text-xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              CI Autopilot
            </h1>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5 max-w-xl">
              24/7 cloud monitor &amp; self-healing QA agent for{' '}
              <span className="font-mono font-medium text-zinc-900 dark:text-zinc-200">{repo.repoSlug}</span>{' '}
              — tracks long GitHub Actions runs while your laptop sleeps and opens verified Draft PRs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            <button
              type="button"
              onClick={() => setConfigOpen((o) => !o)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
              {configOpen ? 'Hide Setup' : 'Repo Setup'}
            </button>

            <button
              type="button"
              onClick={() => setYamlModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileCode2 className="w-3.5 h-3.5" aria-hidden="true" />
              Companion YAML
            </button>

            <a
              href="/ci-autopilot"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              Standalone App
            </a>

            <button
              type="button"
              onClick={handleSimulate2hRun}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FlaskConical className="w-3.5 h-3.5" aria-hidden="true" />
              Simulate Failed Run
            </button>

            {serverStatus?.githubConfigured && (
              <button
                type="button"
                disabled={isTriggering}
                onClick={() => void handleTriggerRun()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                {isTriggering ? 'Triggering…' : 'Trigger Live Run'}
              </button>
            )}
          </div>
        </div>

        {/* Top 4-Card KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="p-4 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl">
            <div className="text-xs text-zinc-500 dark:text-zinc-400">Active Runs</div>
            <div className="font-mono tabular-nums text-2xl font-semibold text-zinc-900 dark:text-zinc-100 mt-1">
              {kpis.activeRuns}
            </div>
            <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              Monitored in cloud
            </div>
          </div>

          <div className="p-4 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl">
            <div className="text-xs text-zinc-500 dark:text-zinc-400">7d Pass &amp; Heal Rate</div>
            <div
              className={`font-mono tabular-nums text-2xl font-semibold mt-1 ${
                runs.length === 0
                  ? 'text-zinc-400 dark:text-zinc-500'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {runs.length === 0 ? '—' : `${kpis.passRatePct}%`}
            </div>
            <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              {runs.length === 0
                ? 'No data yet · Trigger or sync runs'
                : `Across ${runs.length} tracked run${runs.length === 1 ? '' : 's'}`}
            </div>
          </div>

          <div className="p-4 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl">
            <div className="text-xs text-zinc-500 dark:text-zinc-400">Failures Auto-Healed</div>
            <div className="font-mono tabular-nums text-2xl font-semibold text-zinc-900 dark:text-zinc-100 mt-1">
              {kpis.autoHealedCount}
            </div>
            <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              Engine: {CI_ENGINE_META[repo.engine].shortLabel}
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

      {/* Inline Status Notice */}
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

      {/* Repository, Engine & Notification Setup Panel */}
      {configOpen && (
        <section className="p-5 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-zinc-200 dark:border-zinc-800">
            <div>
              <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Repository, AI Repair Engine &amp; Status Alerts
              </h2>
              <div className="space-y-1.5 mt-1">
                <p className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                  {readinessItems.filter((i) => i.ready).length} of {readinessItems.length} integrations configured
                </p>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                  {readinessItems.map((item) => (
                    <span
                      key={item.label}
                      className={`inline-flex items-center gap-1 ${
                        item.ready
                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                          : 'text-zinc-500 dark:text-zinc-400'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          item.ready ? 'bg-emerald-500' : 'bg-zinc-300 dark:bg-zinc-600'
                        }`}
                        aria-hidden="true"
                      />
                      <span>{item.label}</span>
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenModelHub}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
                Local Model Hub
              </button>
              <button
                type="button"
                disabled={isTestingGitHub}
                onClick={() => void handleTestGitHub()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                {isTestingGitHub ? 'Testing…' : 'Test GitHub'}
              </button>
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => void handleSyncRuns()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} aria-hidden="true" />
                {isSyncing ? 'Syncing…' : 'Sync Runs'}
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleSaveConfig()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                {isSaving ? 'Saving…' : 'Save Config'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                GitHub Repository (owner/repo)
              </span>
              <input
                type="text"
                value={repo.repoSlug}
                onChange={(e) => setRepo((p) => ({ ...p, repoSlug: e.target.value }))}
                placeholder="your-org/your-repo"
                className="w-full px-3 py-2 text-xs font-mono bg-zinc-50 dark:bg-[#111114] border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Target Branch
              </span>
              <input
                type="text"
                value={repo.defaultBranch}
                onChange={(e) => setRepo((p) => ({ ...p, defaultBranch: e.target.value }))}
                placeholder="main"
                className="w-full px-3 py-2 text-xs font-mono bg-zinc-50 dark:bg-[#111114] border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Workflow File (.yml)
              </span>
              <input
                type="text"
                value={repo.workflowFile}
                onChange={(e) => setRepo((p) => ({ ...p, workflowFile: e.target.value }))}
                placeholder="e2e-regression.yml"
                className="w-full px-3 py-2 text-xs font-mono bg-zinc-50 dark:bg-[#111114] border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Workflow Display Name
              </span>
              <input
                type="text"
                value={repo.workflowName}
                onChange={(e) => setRepo((p) => ({ ...p, workflowName: e.target.value }))}
                placeholder="Full E2E & API Regression"
                className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-[#111114] border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                AI Repair Engine (Auto / Local / API)
              </span>
              <select
                value={repo.engine}
                onChange={(e) => handleEngineChange(e.target.value as CiRepairEngine)}
                className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-[#111114] border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
              >
                {(Object.keys(CI_ENGINE_META) as CiRepairEngine[]).map((eng) => (
                  <option key={eng} value={eng}>
                    {CI_ENGINE_META[eng].label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Model ID
              </span>
              <input
                type="text"
                list="ci-engine-models"
                value={repo.modelName}
                onChange={(e) => setRepo((p) => ({ ...p, modelName: e.target.value }))}
                placeholder={CI_ENGINE_META[repo.engine].defaultModel}
                className="w-full px-3 py-2 text-xs font-mono bg-zinc-50 dark:bg-[#111114] border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
              />
              <datalist id="ci-engine-models">
                {CI_ENGINE_META[repo.engine].suggestedModels.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Delivery Safety Mode
              </span>
              <select
                value={repo.deliveryMode}
                onChange={(e) => setRepo((p) => ({ ...p, deliveryMode: e.target.value as CiDeliveryMode }))}
                className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-[#111114] border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
              >
                <option value="draft_pr">Draft Pull Request (Safe)</option>
                <option value="branch_only">Push Fix Branch Only</option>
                <option value="diagnose_only">Diagnose &amp; Email Only</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Status Update Email
              </span>
              <input
                type="email"
                value={repo.notifyEmail}
                onChange={(e) => setRepo((p) => ({ ...p, notifyEmail: e.target.value }))}
                placeholder="you@company.com"
                className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-[#111114] border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 pt-1 items-end">
            <label className="block space-y-1 md:col-span-2">
              <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Optional Slack / Teams / Webhook Alert URL (HTTPS)
              </span>
              <input
                type="url"
                value={repo.slackWebhookUrl}
                onChange={(e) => setRepo((p) => ({ ...p, slackWebhookUrl: e.target.value }))}
                placeholder="https://hooks.slack.com/services/..."
                className="w-full px-3 py-2 text-xs font-mono bg-zinc-50 dark:bg-[#111114] border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
              />
            </label>

            <div className="flex items-center justify-between gap-3 px-3 py-2 bg-zinc-50 dark:bg-[#111114] border border-zinc-200 dark:border-zinc-700 rounded-lg text-xs">
              <span className="text-zinc-600 dark:text-zinc-300">
                Auto-route detected:{' '}
                <strong className="text-zinc-900 dark:text-zinc-100">
                  {serverStatus?.recommendedEngine
                    ? CI_ENGINE_META[serverStatus.recommendedEngine].shortLabel
                    : localLlmStatus === 'connected'
                      ? 'Local LLM'
                      : 'Add Secret / Local Model'}
                </strong>
              </span>
              <CheckCircle2
                className={`w-4 h-4 shrink-0 ${
                  serverStatus?.recommendedEngine || localLlmStatus === 'connected'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-zinc-400'
                }`}
                aria-hidden="true"
              />
            </div>
          </div>
        </section>
      )}

      {/* 2-Column Operations Desk */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch lg:min-h-[520px]">
        {/* Left: Monitored Runs List */}
        <div className="lg:col-span-4 flex flex-col bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden">
          <div className="p-3.5 border-b border-zinc-200 dark:border-zinc-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Monitored Runs
              </h2>
              <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                {filteredRuns.length} shown
              </span>
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-900 rounded-lg">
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
                      ? 'bg-[#1D4ED8] text-white shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="lg:flex-1 lg:overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800/70">
            {filteredRuns.length === 0 ? (
              <div className="p-6 text-center space-y-3">
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  No runs in this view yet
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                  Trigger a live GitHub Actions workflow, sync existing runs from{' '}
                  <code className="font-mono">{repo.repoSlug}</code>, or run a realistic 1h 48m failed suite simulation.
                </p>
                <button
                  type="button"
                  onClick={handleSimulate2hRun}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <FlaskConical className="w-3.5 h-3.5" aria-hidden="true" />
                  Simulate Failed 2h Run
                </button>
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
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        #{run.runNumber} · {run.workflowName}
                      </span>
                      <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400 shrink-0">
                        {formatDurationCompact(run.durationSec)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                      <span className="font-mono">{run.branch}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{run.failures.length} failed</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-medium ${
                          run.status === 'pr_opened' || run.status === 'passed'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : run.status === 'escalated' || run.status === 'analyzing'
                              ? 'text-red-700 dark:text-red-400'
                              : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {run.status === 'pr_opened'
                          ? 'PR Opened'
                          : run.status === 'analyzing'
                            ? 'Failed'
                            : run.status === 'retrying_flaky'
                              ? 'Retrying'
                              : run.status}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Run Inspector */}
        <div className="lg:col-span-8 lg:min-h-[520px]">
          {selectedRun ? (
            <CiRunInspector
              run={selectedRun}
              selectedEngine={repo.engine}
              selectedModel={repo.modelName}
              isHealing={isHealing}
              isRetrying={isRetrying}
              isNotifying={isNotifying}
              onRetryFlaky={(r) => void handleRetryFlaky(r)}
              onHealRun={(r) => void handleHealRun(r)}
              onSendStatusUpdate={(r) => void handleSendStatusUpdate(r)}
            />
          ) : (
            <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl space-y-3">
              <h3 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Select or Simulate a Workflow Run
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md leading-relaxed">
                Once a 1.5–2h GitHub Actions run completes in the cloud, Kova captures all failing Playwright, Cypress, Selenium, or unit test cases here and routes them to your configured AI repair engine.
              </p>
              <button
                type="button"
                onClick={handleSimulate2hRun}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <FlaskConical className="w-3.5 h-3.5" aria-hidden="true" />
                Simulate Failed 2h Run
              </button>
            </div>
          )}
        </div>
      </div>

      <CompanionYamlModal
        open={yamlModalOpen}
        repo={repo}
        webhookUrl={webhookUrl}
        onClose={() => setYamlModalOpen(false)}
      />
      </div>
    </div>
  );
}
