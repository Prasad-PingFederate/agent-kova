import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GoogleGenAI } from '@google/genai';
import {
  buildSimulatedFixAttempt,
  buildSlackWebhookPayload,
  buildStatusEmailSummary,
  CI_ENGINE_META,
  classifyCiFailures,
  parseCiFailureLogs,
  parseGitHubRepoSlug,
  pickBestAvailableCiEngine,
  shouldIgnoreAutoFixLoop,
  validateBranchName,
  validateWorkflowFilename,
  type CiDeliveryMode,
  type CiFixAttempt,
  type CiMilestone,
  type CiNotificationEntry,
  type CiParsedFailure,
  type CiPatchedFile,
  type CiProofStep,
  type CiRepairEngine,
  type CiWorkflowRun,
} from '../src/lib/ciAutopilotEngine.ts';
import { sanitizeEmailAddress } from '../src/lib/salesEngine.ts';
import {
  getGeminiOrGoogleApiKey,
  invokeExternalCloudLlm,
  validateAndResolveExternalUrl,
} from './secretsProxy.ts';
import { getSalesMailStatus, sendSalesServerEmail } from './salesMailer.ts';

const execFileAsync = promisify(execFile);

export interface DetectedSystemTooling {
  claudeCliAvailable: boolean;
  geminiCliAvailable: boolean;
  antigravityCliAvailable: boolean;
  gitCliAvailable: boolean;
  checkedAt: string;
}

let cachedSystemTooling: DetectedSystemTooling | null = null;
let cachedSystemToolingAt = 0;

async function isBinaryOnPath(binary: string): Promise<boolean> {
  if (!/^[a-z0-9_-]{1,32}$/i.test(binary)) return false;
  try {
    await execFileAsync('which', [binary], { timeout: 1500 });
    return true;
  } catch {
    return false;
  }
}

export async function detectSystemAgentTooling(): Promise<DetectedSystemTooling> {
  const now = Date.now();
  if (cachedSystemTooling && now - cachedSystemToolingAt < 60_000) {
    return cachedSystemTooling;
  }
  const [claudeCliAvailable, geminiCliAvailable, antigravityCliAvailable, gitCliAvailable] =
    await Promise.all([
      isBinaryOnPath('claude'),
      isBinaryOnPath('gemini'),
      isBinaryOnPath('antigravity'),
      isBinaryOnPath('git'),
    ]);
  cachedSystemTooling = {
    claudeCliAvailable,
    geminiCliAvailable,
    antigravityCliAvailable,
    gitCliAvailable,
    checkedAt: new Date().toISOString(),
  };
  cachedSystemToolingAt = now;
  return cachedSystemTooling;
}

export interface CiAutopilotServerStatus {
  githubConfigured: boolean;
  webhookSecretConfigured: boolean;
  mailConfigured: boolean;
  mailProviderLabel: string;
  defaultNotifyEmail: string | null;
  alertWebhookConfigured: boolean;
  systemTooling: DetectedSystemTooling;
  recommendedEngine: Exclude<CiRepairEngine, 'auto'> | null;
  recommendedEngineReason: string;
  engines: Record<
    CiRepairEngine,
    {
      configured: boolean;
      label: string;
      envHint: string;
      defaultModel: string;
    }
  >;
  localLlmServerConfigured: boolean;
  localLlmDefaultModel: string;
  bufferedWebhookRunsCount: number;
}

const MAX_BUFFERED_RUNS = 40;
const recentServerRuns: CiWorkflowRun[] = [];

export function getBufferedCiRuns(): CiWorkflowRun[] {
  return [...recentServerRuns];
}

export function upsertBufferedCiRun(run: CiWorkflowRun): void {
  const idx = recentServerRuns.findIndex((r) => r.id === run.id || (run.githubRunId && r.githubRunId === run.githubRunId));
  if (idx >= 0) {
    recentServerRuns[idx] = run;
  } else {
    recentServerRuns.unshift(run);
    if (recentServerRuns.length > MAX_BUFFERED_RUNS) {
      recentServerRuns.length = MAX_BUFFERED_RUNS;
    }
  }
}

export function clearBufferedCiRunsForTest(): void {
  recentServerRuns.length = 0;
}

export async function getCiAutopilotServerStatus(): Promise<CiAutopilotServerStatus> {
  const mail = getSalesMailStatus();
  const systemTooling = await detectSystemAgentTooling();
  const hasGemini = Boolean(getGeminiOrGoogleApiKey());
  const hasAnthropic = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const hasOpenAi = Boolean(process.env.OPENAI_API_KEY?.trim());
  const hasOpenRouter = Boolean(process.env.OPENROUTER_API_KEY?.trim());
  const hasGroq = Boolean(process.env.GROQ_API_KEY?.trim());
  const hasLocalServer = Boolean(process.env.LOCAL_LLM_BASE_URL?.trim());

  const best = pickBestAvailableCiEngine({
    claudeApi: hasAnthropic,
    claudeCli: systemTooling.claudeCliAvailable,
    antigravity: hasGemini,
    localLlm: hasLocalServer,
    openai: hasOpenAi,
    openrouter: hasOpenRouter,
    groq: hasGroq,
  });

  return {
    githubConfigured: Boolean(process.env.GITHUB_TOKEN?.trim()),
    webhookSecretConfigured: Boolean(process.env.CI_WEBHOOK_SECRET?.trim()),
    mailConfigured: mail.configured,
    mailProviderLabel: mail.providerLabel,
    defaultNotifyEmail: process.env.CI_DEFAULT_NOTIFY_EMAIL?.trim() || null,
    alertWebhookConfigured: Boolean(process.env.CI_ALERT_WEBHOOK_URL?.trim()),
    systemTooling,
    recommendedEngine: best?.engine ?? null,
    recommendedEngineReason:
      best?.reason ??
      'No server API key or system CLI detected yet. Connect Ollama/LM Studio in Local Model Hub or add ANTHROPIC_API_KEY / GEMINI_API_KEY in Settings > Secrets.',
    localLlmServerConfigured: hasLocalServer,
    localLlmDefaultModel: process.env.LOCAL_LLM_MODEL?.trim() || 'qwen2.5-coder:14b',
    bufferedWebhookRunsCount: recentServerRuns.length,
    engines: {
      auto: {
        configured: Boolean(best),
        label: CI_ENGINE_META.auto.label,
        envHint: CI_ENGINE_META.auto.envHint,
        defaultModel: best ? CI_ENGINE_META[best.engine].defaultModel : 'auto-best-available',
      },
      claude: {
        configured: hasAnthropic || systemTooling.claudeCliAvailable,
        label: CI_ENGINE_META.claude.label,
        envHint: systemTooling.claudeCliAvailable ? 'System claude CLI detected' : CI_ENGINE_META.claude.envHint,
        defaultModel: CI_ENGINE_META.claude.defaultModel,
      },
      antigravity: {
        configured: hasGemini,
        label: CI_ENGINE_META.antigravity.label,
        envHint: CI_ENGINE_META.antigravity.envHint,
        defaultModel: CI_ENGINE_META.antigravity.defaultModel,
      },
      local_llm: {
        configured: hasLocalServer,
        label: CI_ENGINE_META.local_llm.label,
        envHint: CI_ENGINE_META.local_llm.envHint,
        defaultModel: process.env.LOCAL_LLM_MODEL?.trim() || CI_ENGINE_META.local_llm.defaultModel,
      },
      openai: {
        configured: hasOpenAi,
        label: CI_ENGINE_META.openai.label,
        envHint: CI_ENGINE_META.openai.envHint,
        defaultModel: CI_ENGINE_META.openai.defaultModel,
      },
      openrouter: {
        configured: hasOpenRouter,
        label: CI_ENGINE_META.openrouter.label,
        envHint: CI_ENGINE_META.openrouter.envHint,
        defaultModel: CI_ENGINE_META.openrouter.defaultModel,
      },
      groq: {
        configured: hasGroq,
        label: CI_ENGINE_META.groq.label,
        envHint: CI_ENGINE_META.groq.envHint,
        defaultModel: CI_ENGINE_META.groq.defaultModel,
      },
    },
  };
}

export function verifyCiWebhookSignature(
  rawPayload: string,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  const cleanSecret = secret.trim();
  const sig = (signatureHeader ?? '').trim();
  if (!cleanSecret || !sig) return false;
  const expected = `sha256=${crypto.createHmac('sha256', cleanSecret).update(rawPayload, 'utf8').digest('hex')}`;
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(sig, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

function requireGitHubToken(): string {
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!token) {
    throw new Error(
      'GITHUB_TOKEN is not configured on the server. Add a GitHub token with Actions, Contents, and Pull Requests scopes in Settings > Secrets.',
    );
  }
  return token;
}

async function githubApiFetch<T = unknown>(
  path: string,
  options: { method?: 'GET' | 'POST' | 'PUT'; body?: unknown; expectText?: boolean } = {},
): Promise<{ status: number; data: T }> {
  const token = requireGitHubToken();
  const url = `https://api.github.com${path.startsWith('/') ? path : `/${path}`}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(url, {
      method: options.method ?? 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'AgentKova-CI-Autopilot/1.0',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`GitHub API ${res.status}: ${text.slice(0, 320)}`);
    }
    if (options.expectText) {
      return { status: res.status, data: text as unknown as T };
    }
    const parsed = text.trim() ? (JSON.parse(text) as T) : ({} as T);
    return { status: res.status, data: parsed };
  } finally {
    clearTimeout(timer);
  }
}

export async function testGitHubRepository(repoSlugRaw: string): Promise<{
  ok: true;
  repoSlug: string;
  defaultBranch: string;
  privateRepo: boolean;
  workflows: Array<{ id: number; name: string; path: string; state: string }>;
}> {
  const parsed = parseGitHubRepoSlug(repoSlugRaw);
  if (!parsed.ok) throw new Error(parsed.error);

  const repoRes = await githubApiFetch<{ default_branch?: string; private?: boolean }>(
    `/repos/${parsed.owner}/${parsed.repo}`,
  );
  const wfRes = await githubApiFetch<{
    workflows?: Array<{ id: number; name: string; path: string; state: string }>;
  }>(`/repos/${parsed.owner}/${parsed.repo}/actions/workflows?per_page=30`);

  return {
    ok: true,
    repoSlug: parsed.slug,
    defaultBranch: repoRes.data.default_branch || 'main',
    privateRepo: Boolean(repoRes.data.private),
    workflows: (wfRes.data.workflows ?? []).map((w) => ({
      id: w.id,
      name: w.name,
      path: w.path,
      state: w.state,
    })),
  };
}

export async function triggerGitHubWorkflow(input: {
  repoSlug: string;
  workflowFile: string;
  branch: string;
  inputs?: Record<string, string>;
}): Promise<{ ok: true; repoSlug: string; workflowFile: string; branch: string; triggeredAt: string }> {
  const parsed = parseGitHubRepoSlug(input.repoSlug);
  if (!parsed.ok) throw new Error(parsed.error);
  const wf = validateWorkflowFilename(input.workflowFile);
  if (!wf.ok) throw new Error(wf.error);
  const br = validateBranchName(input.branch);
  if (!br.ok) throw new Error(br.error);

  const safeInputs: Record<string, string> = {};
  if (input.inputs && typeof input.inputs === 'object') {
    for (const [k, v] of Object.entries(input.inputs).slice(0, 10)) {
      if (/^[a-zA-Z0-9_-]{1,40}$/.test(k) && typeof v === 'string') {
        safeInputs[k] = v.slice(0, 200);
      }
    }
  }

  await githubApiFetch(
    `/repos/${parsed.owner}/${parsed.repo}/actions/workflows/${encodeURIComponent(wf.filename)}/dispatches`,
    {
      method: 'POST',
      body: {
        ref: br.branch,
        ...(Object.keys(safeInputs).length > 0 ? { inputs: safeInputs } : {}),
      },
    },
  );

  return {
    ok: true,
    repoSlug: parsed.slug,
    workflowFile: wf.filename,
    branch: br.branch,
    triggeredAt: new Date().toISOString(),
  };
}

export async function rerunFailedGitHubJobs(input: {
  repoSlug: string;
  githubRunId: number;
}): Promise<{ ok: true; githubRunId: number }> {
  const parsed = parseGitHubRepoSlug(input.repoSlug);
  if (!parsed.ok) throw new Error(parsed.error);
  if (!Number.isInteger(input.githubRunId) || input.githubRunId <= 0) {
    throw new Error('Provide a valid positive GitHub workflow run ID.');
  }
  await githubApiFetch(
    `/repos/${parsed.owner}/${parsed.repo}/actions/runs/${input.githubRunId}/rerun-failed-jobs`,
    { method: 'POST' },
  );
  return { ok: true, githubRunId: input.githubRunId };
}

export async function syncGitHubWorkflowRuns(input: {
  repoId: string;
  repoSlug: string;
  workflowFile?: string;
}): Promise<CiWorkflowRun[]> {
  const parsed = parseGitHubRepoSlug(input.repoSlug);
  if (!parsed.ok) throw new Error(parsed.error);

  const listPath = input.workflowFile?.trim()
    ? `/repos/${parsed.owner}/${parsed.repo}/actions/workflows/${encodeURIComponent(
        input.workflowFile.trim().replace(/^\.github\/workflows\//i, ''),
      )}/runs?per_page=8`
    : `/repos/${parsed.owner}/${parsed.repo}/actions/runs?per_page=8`;

  const runsRes = await githubApiFetch<{
    workflow_runs?: Array<{
      id: number;
      run_number: number;
      name: string;
      path?: string;
      head_branch: string;
      head_sha: string;
      head_commit?: { message?: string };
      event?: string;
      status: string;
      conclusion: string | null;
      run_started_at?: string;
      updated_at?: string;
      html_url?: string;
    }>;
  }>(listPath);

  const rawRuns = runsRes.data.workflow_runs ?? [];
  const results: CiWorkflowRun[] = [];

  for (const r of rawRuns.slice(0, 6)) {
    const startedMs = r.run_started_at ? Date.parse(r.run_started_at) : Date.now();
    const endedMs = r.updated_at ? Date.parse(r.updated_at) : Date.now();
    const durationSec = Math.max(0, Math.round((endedMs - startedMs) / 1000));

    let status: CiWorkflowRun['status'] = 'in_progress';
    if (r.status === 'queued') status = 'queued';
    else if (r.status === 'completed') {
      status = r.conclusion === 'success' ? 'passed' : 'analyzing';
    }

    const jobs: CiWorkflowRun['jobs'] = [];
    let failures: CiParsedFailure[] = [];

    if (r.status === 'completed' && r.conclusion === 'failure' && results.length < 2) {
      try {
        const jobsRes = await githubApiFetch<{
          jobs?: Array<{
            id: number;
            name: string;
            status: 'queued' | 'in_progress' | 'completed';
            conclusion: 'success' | 'failure' | 'cancelled' | 'skipped' | null;
            started_at?: string;
            completed_at?: string;
            steps?: Array<{ name: string; conclusion: string | null }>;
          }>;
        }>(`/repos/${parsed.owner}/${parsed.repo}/actions/runs/${r.id}/jobs?per_page=20`);

        for (const j of jobsRes.data.jobs ?? []) {
          const jStart = j.started_at ? Date.parse(j.started_at) : startedMs;
          const jEnd = j.completed_at ? Date.parse(j.completed_at) : endedMs;
          const failedSteps = (j.steps ?? [])
            .filter((s) => s.conclusion === 'failure')
            .map((s) => s.name);
          jobs.push({
            id: String(j.id),
            name: j.name,
            status: j.status,
            conclusion: j.conclusion,
            durationSec: Math.max(0, Math.round((jEnd - jStart) / 1000)),
            failedSteps,
          });
          if (j.conclusion === 'failure' && failures.length < 10) {
            try {
              const logRes = await githubApiFetch<string>(
                `/repos/${parsed.owner}/${parsed.repo}/actions/jobs/${j.id}/logs`,
                { expectText: true },
              );
              const parsedLogFailures = parseCiFailureLogs(logRes.data.slice(-45_000));
              failures = [...failures, ...parsedLogFailures].slice(0, 15);
            } catch {
              // Job log download may expire after retention window
            }
          }
        }
      } catch {
        // Non-fatal job list fetch failure
      }
    }

    results.push({
      id: `gh_run_${r.id}`,
      repoId: input.repoId,
      repoSlug: parsed.slug,
      githubRunId: r.id,
      runNumber: r.run_number,
      workflowName: r.name || 'GitHub Actions Workflow',
      workflowFile: (r.path || input.workflowFile || 'workflow.yml').replace(/^\.github\/workflows\//i, ''),
      branch: r.head_branch || 'main',
      commitSha: r.head_sha || 'unknown',
      commitMessage: (r.head_commit?.message || '').split('\n')[0].slice(0, 180),
      triggerSource: r.event === 'schedule' ? 'schedule' : r.event === 'workflow_dispatch' ? 'manual' : 'webhook',
      status,
      durationSec,
      startedAt: r.run_started_at || new Date().toISOString(),
      completedAt: r.status === 'completed' ? r.updated_at : undefined,
      htmlUrl: r.html_url,
      flakyRetriesUsed: 0,
      autoFixAttemptsUsed: 0,
      jobs,
      failures,
      notifications: [],
    });
  }

  return results;
}

export async function dispatchCiStatusNotification(input: {
  run: CiWorkflowRun;
  milestone: CiMilestone;
  notifyEmail?: string;
  slackWebhookUrl?: string;
}): Promise<CiNotificationEntry[]> {
  const entries: CiNotificationEntry[] = [];
  const now = new Date().toISOString();
  const { subject, body } = buildStatusEmailSummary(input.run, input.milestone);

  const emailTarget = sanitizeEmailAddress(
    input.notifyEmail || process.env.CI_DEFAULT_NOTIFY_EMAIL || '',
  );
  if (emailTarget) {
    const mailStatus = getSalesMailStatus();
    if (mailStatus.configured) {
      try {
        await sendSalesServerEmail({
          to: emailTarget,
          subject,
          body,
          senderName: 'Agent Kova CI Autopilot',
        });
        entries.push({
          id: `notif_email_${Date.now().toString(36)}`,
          milestone: input.milestone,
          channel: 'email',
          target: emailTarget,
          status: 'sent',
          summary: `${subject} delivered via ${mailStatus.providerLabel}.`,
          timestamp: now,
        });
      } catch (err) {
        entries.push({
          id: `notif_email_err_${Date.now().toString(36)}`,
          milestone: input.milestone,
          channel: 'email',
          target: emailTarget,
          status: 'failed',
          summary: err instanceof Error ? err.message : 'Email delivery failed.',
          timestamp: now,
        });
      }
    } else {
      entries.push({
        id: `notif_email_skip_${Date.now().toString(36)}`,
        milestone: input.milestone,
        channel: 'email',
        target: emailTarget,
        status: 'skipped',
        summary: 'Mail provider not configured on server (add BREVO_API_KEY, RESEND_API_KEY, or SMTP_* in Settings > Secrets).',
        timestamp: now,
      });
    }
  }

  const webhookRaw = (input.slackWebhookUrl || process.env.CI_ALERT_WEBHOOK_URL || '').trim();
  if (webhookRaw) {
    try {
      const safeUrl = await validateAndResolveExternalUrl(webhookRaw);
      const payload = buildSlackWebhookPayload(input.run, input.milestone);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      try {
        const res = await fetch(safeUrl.toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          redirect: 'error',
          signal: controller.signal,
        });
        entries.push({
          id: `notif_wh_${Date.now().toString(36)}`,
          milestone: input.milestone,
          channel: 'webhook',
          target: safeUrl.hostname,
          status: res.ok ? 'sent' : 'failed',
          summary: res.ok
            ? `Posted ${input.milestone} update to ${safeUrl.hostname}.`
            : `Webhook returned HTTP ${res.status}.`,
          timestamp: now,
        });
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      entries.push({
        id: `notif_wh_err_${Date.now().toString(36)}`,
        milestone: input.milestone,
        channel: 'webhook',
        target: 'webhook',
        status: 'failed',
        summary: err instanceof Error ? err.message : 'Blocked or unreachable webhook URL.',
        timestamp: now,
      });
    }
  }

  if (entries.length === 0) {
    entries.push({
      id: `notif_dash_${Date.now().toString(36)}`,
      milestone: input.milestone,
      channel: 'dashboard',
      target: 'Kova Dashboard',
      status: 'sent',
      summary: subject,
      timestamp: now,
    });
  }

  return entries;
}

interface ParsedAiRepairPlan {
  rootCauseSummary: string;
  verificationNotes: string;
  patchedFiles: CiPatchedFile[];
}

function extractRepairPlanJson(rawText: string): ParsedAiRepairPlan {
  const jsonMatch =
    rawText.match(/```json\s*([\s\S]*?)\s*```/i) ||
    rawText.match(/(\{[\s\S]*\})/);

  if (jsonMatch) {
    try {
      const cleaned = jsonMatch[1].replace(/,\s*([}\]])/g, '$1');
      const parsed = JSON.parse(cleaned) as {
        rootCauseSummary?: unknown;
        verificationNotes?: unknown;
        patchedFiles?: Array<{
          path?: unknown;
          summary?: unknown;
          diffPreview?: unknown;
          content?: unknown;
        }>;
      };
      const files: CiPatchedFile[] = Array.isArray(parsed.patchedFiles)
        ? parsed.patchedFiles
            .filter((f) => typeof f?.path === 'string' && f.path.trim())
            .slice(0, 8)
            .map((f) => ({
              path: String(f.path).trim().replace(/^\/+/, ''),
              summary: String(f.summary || 'Updated file to fix failing test case.').slice(0, 300),
              diffPreview: String(f.diffPreview || '').slice(0, 4000),
              content: typeof f.content === 'string' ? f.content.slice(0, 120_000) : undefined,
            }))
        : [];
      return {
        rootCauseSummary:
          typeof parsed.rootCauseSummary === 'string' && parsed.rootCauseSummary.trim()
            ? parsed.rootCauseSummary.trim().slice(0, 800)
            : rawText.trim().slice(0, 500),
        verificationNotes:
          typeof parsed.verificationNotes === 'string' && parsed.verificationNotes.trim()
            ? parsed.verificationNotes.trim().slice(0, 600)
            : 'Patch generated; verify on Draft PR CI run.',
        patchedFiles: files,
      };
    } catch {
      // Fall through to plain-text summary
    }
  }

  return {
    rootCauseSummary: rawText.trim().slice(0, 800) || 'AI engine completed root-cause diagnosis.',
    verificationNotes: 'Review diagnostic summary and apply suggested patch in repository.',
    patchedFiles: [],
  };
}

function buildRepairPrompt(run: CiWorkflowRun): string {
  const failureBlock = run.failures
    .slice(0, 10)
    .map(
      (f, i) =>
        `Failure ${i + 1} [${f.framework} / ${f.category}]:\n` +
        `File: ${f.filePath}${f.lineNumber ? `:${f.lineNumber}` : ''}\n` +
        `Test: ${f.testName}\n` +
        `Error: ${f.errorMessage}\n` +
        `Stack/Log:\n${f.stackExcerpt}`,
    )
    .join('\n\n---\n\n');

  return [
    `You are an autonomous senior QA & Software Engineer fixing CI failures for repository "${run.repoSlug}" on branch "${run.branch}" (commit ${run.commitSha.slice(0, 10)}).`,
    `Workflow: ${run.workflowName} (#${run.runNumber}), Commit message: "${run.commitMessage}"`,
    '',
    'Captured Failing Test Cases:',
    failureBlock || 'No structured test failures extracted.',
    '',
    'Instructions:',
    '1. Identify the exact root cause for each deterministic failure (ignore purely transient 503 timeouts if already retried).',
    '2. Propose minimal, production-safe file patches (never weaken assertions to hide real bugs).',
    '3. Return a valid JSON block wrapped in ```json ... ``` with exact keys:',
    '{',
    '  "rootCauseSummary": "Concise 2-3 sentence root cause explanation",',
    '  "verificationNotes": "Exact test command(s) run or recommended to verify the fix",',
    '  "patchedFiles": [',
    '    { "path": "relative/file/path.ts", "summary": "What changed", "diffPreview": "@@ ... @@\\n-old\\n+new", "content": "Optional full updated file content when complete file is known" }',
    '  ]',
    '}',
  ].join('\n');
}

async function runAntigravityRepair(
  run: CiWorkflowRun,
  modelName: string,
): Promise<{
  plan: ParsedAiRepairPlan;
  proofSteps: CiProofStep[];
  interactionId: string;
  modelUsed: string;
}> {
  const apiKey = getGeminiOrGoogleApiKey();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add a paid Gemini API key in Settings > Secrets to run Antigravity.',
    );
  }

  const ai = new GoogleGenAI({ apiKey });
  const allowedModels = new Set([
    'gemini-4-carbon',
    'gemini-4-neon',
    'gemini-4-argon',
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
  ]);
  const safeModel = allowedModels.has(modelName) ? modelName : 'gemini-4-carbon';
  const prompt = buildRepairPrompt(run);

  const githubToken = process.env.GITHUB_TOKEN?.trim();
  const parsedRepo = parseGitHubRepoSlug(run.repoSlug);
  const credentialId = 'kova-ci-github';
  let hasGithubCredential = false;

  if (githubToken && parsedRepo.ok) {
    try {
      await ai.credentials.create({
        id: credentialId,
        type: 'bearer_token',
        token: githubToken,
      });
      hasGithubCredential = true;
    } catch {
      try {
        await ai.credentials.update(credentialId, {
          type: 'bearer_token',
          token: githubToken,
        });
        hasGithubCredential = true;
      } catch {
        hasGithubCredential = false;
      }
    }
  }

  const environmentConfig: Record<string, unknown> =
    parsedRepo.ok && hasGithubCredential
      ? {
          type: 'remote',
          sources: [
            {
              type: 'repository',
              source: `https://github.com/${parsedRepo.slug}`,
              target: '/workspace/repo',
            },
          ],
          network: {
            allowlist: [
              { domain: 'github.com', credential: credentialId },
              { domain: 'api.github.com', credential: credentialId },
              { domain: 'registry.npmjs.org' },
              { domain: 'pypi.org' },
            ],
          },
        }
      : { type: 'remote' };

  const interaction = await ai.interactions.create(
    {
      agent: 'antigravity-preview-09-2026',
      input: prompt,
      environment: environmentConfig as never,
      agent_config: {
        type: 'antigravity',
        model: safeModel,
        max_total_tokens: '250000',
      },
    } as never,
    { timeout: 300_000 },
  );

  // Combine ALL model_output steps (never rely solely on interaction.output_text)
  let fullOutput = '';
  const proofSteps: CiProofStep[] = [];
  const rawSteps = Array.isArray((interaction as { steps?: unknown[] }).steps)
    ? ((interaction as { steps: Array<Record<string, unknown>> }).steps)
    : [];

  rawSteps.forEach((step, idx) => {
    const stepType = String(step.type || '');
    const ts = new Date().toISOString();
    if (stepType === 'thought') {
      const summaryArr = Array.isArray(step.summary) ? step.summary : [];
      const text = summaryArr
        .map((c: { text?: string }) => (typeof c?.text === 'string' ? c.text : ''))
        .join('')
        .trim();
      if (text) {
        proofSteps.push({
          id: `ag_thought_${idx}`,
          kind: 'thought',
          title: 'Antigravity reasoning',
          detail: text.slice(0, 420),
          timestamp: ts,
          status: 'completed',
        });
      }
    } else if (stepType === 'code_execution_call') {
      proofSteps.push({
        id: `ag_cmd_${idx}`,
        kind: 'command',
        title: 'Executed command in remote Linux sandbox',
        detail: String(step.code || step.arguments || 'Running diagnostics & tests').slice(0, 320),
        timestamp: ts,
        status: 'completed',
      });
    } else if (stepType === 'code_execution_result') {
      const resVal = typeof step.result === 'string' ? step.result : JSON.stringify(step.result ?? '');
      proofSteps.push({
        id: `ag_res_${idx}`,
        kind: 'verify',
        title: 'Sandbox command output',
        detail: resVal.slice(0, 320),
        timestamp: ts,
        status: 'completed',
      });
    } else if (stepType === 'model_output') {
      const contentArr = Array.isArray(step.content) ? step.content : [];
      for (const c of contentArr as Array<{ type?: string; text?: string }>) {
        if (c?.type === 'text' && typeof c.text === 'string') {
          fullOutput += c.text;
        }
      }
    }
  });

  if (!fullOutput && typeof (interaction as { output_text?: string | null }).output_text === 'string') {
    fullOutput = (interaction as { output_text: string }).output_text;
  }

  const plan = extractRepairPlanJson(fullOutput);
  if (proofSteps.length === 0) {
    proofSteps.push({
      id: 'ag_done',
      kind: 'patch',
      title: `Antigravity (${safeModel}) completed analysis`,
      detail: plan.rootCauseSummary.slice(0, 300),
      timestamp: new Date().toISOString(),
      status: 'completed',
    });
  }

  return {
    plan,
    proofSteps,
    interactionId: String((interaction as { id?: string }).id || `ag_${Date.now().toString(36)}`),
    modelUsed: safeModel,
  };
}

async function runServerLocalLlmRepair(
  run: CiWorkflowRun,
  modelName: string,
): Promise<{ plan: ParsedAiRepairPlan; proofSteps: CiProofStep[]; modelUsed: string }> {
  const baseUrl = (process.env.LOCAL_LLM_BASE_URL ?? '').trim().replace(/\/+$/, '');
  if (!baseUrl) {
    throw new Error(
      'LOCAL_LLM_BASE_URL is not set on this cloud server. Either connect Ollama/LM Studio in Kova Local Model Hub (runs directly from your browser) or set LOCAL_LLM_BASE_URL in .env for 24/7 self-hosted runner inference.',
    );
  }
  const model = (modelName || process.env.LOCAL_LLM_MODEL || 'qwen2.5-coder:14b').trim();
  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : baseUrl.endsWith('/v1')
      ? `${baseUrl}/chat/completions`
      : `${baseUrl}/v1/chat/completions`;

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const apiKey = process.env.LOCAL_LLM_API_KEY?.trim();
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'system',
            content:
              'You are a senior QA and software engineer. Return concise root-cause analysis and minimal patches in strict JSON wrapped in ```json ... ```.',
          },
          { role: 'user', content: buildRepairPrompt(run) },
        ],
      }),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Local LLM endpoint returned HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    const parsed = JSON.parse(text) as { choices?: Array<{ message?: { content?: string } }> };
    const reply = parsed.choices?.[0]?.message?.content || text;
    const plan = extractRepairPlanJson(reply);
    return {
      plan,
      modelUsed: model,
      proofSteps: [
        {
          id: 'local_1',
          kind: 'thought',
          title: `Queried self-hosted Local LLM (${model})`,
          detail: `Sent ${run.failures.length} parsed CI failure(s) to configured local/self-hosted model.`,
          timestamp: new Date().toISOString(),
          status: 'completed',
        },
        {
          id: 'local_2',
          kind: 'patch',
          title: `Generated ${plan.patchedFiles.length} file patch(es)`,
          detail: plan.rootCauseSummary.slice(0, 300),
          timestamp: new Date().toISOString(),
          status: 'completed',
        },
      ],
    };
  } finally {
    clearTimeout(timer);
  }
}

async function openDraftPrWithPatches(input: {
  repoSlug: string;
  baseBranch: string;
  runNumber: number;
  branchName: string;
  patchedFiles: CiPatchedFile[];
  rootCauseSummary: string;
  verificationNotes: string;
  deliveryMode: CiDeliveryMode;
}): Promise<{ prUrl?: string; prNumber?: number }> {
  const writableFiles = input.patchedFiles.filter((f) => typeof f.content === 'string' && f.content.trim().length > 0);
  if (writableFiles.length === 0 || input.deliveryMode === 'diagnose_only') {
    return {};
  }

  const parsed = parseGitHubRepoSlug(input.repoSlug);
  if (!parsed.ok) throw new Error(parsed.error);

  const refRes = await githubApiFetch<{ object?: { sha?: string } }>(
    `/repos/${parsed.owner}/${parsed.repo}/git/ref/heads/${encodeURIComponent(input.baseBranch)}`,
  );
  const baseSha = refRes.data.object?.sha;
  if (!baseSha) throw new Error(`Could not resolve base branch "${input.baseBranch}" SHA.`);

  try {
    await githubApiFetch(`/repos/${parsed.owner}/${parsed.repo}/git/refs`, {
      method: 'POST',
      body: { ref: `refs/heads/${input.branchName}`, sha: baseSha },
    });
  } catch {
    // Branch may already exist from a prior attempt
  }

  for (const file of writableFiles) {
    const cleanRelPath = file.path.replace(/^\/+/, '').trim();
    if (
      !cleanRelPath ||
      cleanRelPath.includes('..') ||
      cleanRelPath.includes('\\') ||
      cleanRelPath.includes('\0') ||
      /^\.github\/workflows\//i.test(cleanRelPath)
    ) {
      continue;
    }
    const encodedPath = cleanRelPath
      .split('/')
      .filter(Boolean)
      .map((seg) => encodeURIComponent(seg))
      .join('/');

    let existingSha: string | undefined;
    try {
      const existing = await githubApiFetch<{ sha?: string }>(
        `/repos/${parsed.owner}/${parsed.repo}/contents/${encodedPath}?ref=${encodeURIComponent(input.branchName)}`,
      );
      existingSha = existing.data.sha;
    } catch {
      existingSha = undefined;
    }

    await githubApiFetch(`/repos/${parsed.owner}/${parsed.repo}/contents/${encodedPath}`, {
      method: 'PUT',
      body: {
        message: `fix(ci): auto-heal run #${input.runNumber} (${cleanRelPath}) [kova-autofix]`,
        content: Buffer.from(file.content!, 'utf8').toString('base64'),
        branch: input.branchName,
        ...(existingSha ? { sha: existingSha } : {}),
      },
    });
  }

  if (input.deliveryMode !== 'draft_pr') {
    return {};
  }

  const prRes = await githubApiFetch<{ html_url?: string; number?: number }>(
    `/repos/${parsed.owner}/${parsed.repo}/pulls`,
    {
      method: 'POST',
      body: {
        title: `fix(ci): Auto-heal run #${input.runNumber}`,
        head: input.branchName,
        base: input.baseBranch,
        draft: true,
        body: [
          `## Agent Kova CI Autopilot Fix`,
          '',
          `### Root Cause`,
          input.rootCauseSummary,
          '',
          `### Verification`,
          input.verificationNotes,
          '',
          `### Patched Files`,
          ...writableFiles.map((f) => `- \`${f.path}\`: ${f.summary}`),
        ].join('\n'),
      },
    },
  );

  return { prUrl: prRes.data.html_url, prNumber: prRes.data.number };
}

export async function runCiSelfHealing(input: {
  run: CiWorkflowRun;
  engine: CiRepairEngine;
  modelName?: string;
  deliveryMode?: CiDeliveryMode;
  notifyEmail?: string;
  slackWebhookUrl?: string;
  simulationMode?: boolean;
}): Promise<{
  run: CiWorkflowRun;
  fixAttempt: CiFixAttempt;
  notifications: CiNotificationEntry[];
}> {
  const deliveryMode: CiDeliveryMode = input.deliveryMode ?? 'draft_pr';
  let resolvedEngine: Exclude<CiRepairEngine, 'auto'>;
  let autoRouteNote: string | null = null;

  if (input.engine === 'auto') {
    const status = await getCiAutopilotServerStatus();
    if (input.simulationMode || input.run.isSimulated) {
      resolvedEngine = status.recommendedEngine ?? 'antigravity';
      autoRouteNote = status.recommendedEngine
        ? `Auto-routed to ${CI_ENGINE_META[resolvedEngine].shortLabel}: ${status.recommendedEngineReason}`
        : 'Auto-routed to Antigravity for simulation preview.';
    } else {
      if (!status.recommendedEngine) {
        throw new Error(
          'No server AI engine (Claude, Antigravity, Local LLM, OpenAI, OpenRouter, or Groq) is configured yet. Connect Ollama/LM Studio in Kova Local Model Hub or add an API key in Settings > Secrets.',
        );
      }
      resolvedEngine = status.recommendedEngine;
      autoRouteNote = `Auto-routed to ${CI_ENGINE_META[resolvedEngine].shortLabel}: ${status.recommendedEngineReason}`;
    }
  } else {
    resolvedEngine = input.engine;
  }

  const modelName =
    input.modelName?.trim() && input.modelName.trim() !== 'auto-best-available'
      ? input.modelName.trim()
      : CI_ENGINE_META[resolvedEngine].defaultModel;

  if (input.simulationMode || input.run.isSimulated) {
    const fixAttempt = buildSimulatedFixAttempt(input.run, resolvedEngine, modelName);
    if (autoRouteNote) {
      fixAttempt.proofSteps.unshift({
        id: 'step_autoroute',
        kind: 'thought',
        title: `Auto-selected ${CI_ENGINE_META[resolvedEngine].shortLabel} from detected environment`,
        detail: autoRouteNote,
        timestamp: new Date().toISOString(),
        status: 'completed',
      });
    }
    const updatedRun: CiWorkflowRun = {
      ...input.run,
      status: deliveryMode === 'diagnose_only' ? 'escalated' : 'pr_opened',
      autoFixAttemptsUsed: input.run.autoFixAttemptsUsed + 1,
      fixAttempt:
        deliveryMode === 'diagnose_only'
          ? { ...fixAttempt, verificationStatus: 'diagnosed_only', prUrl: undefined, prNumber: undefined }
          : fixAttempt,
    };
    const notifications = await dispatchCiStatusNotification({
      run: updatedRun,
      milestone: deliveryMode === 'diagnose_only' ? 'escalated' : 'pr_opened',
      notifyEmail: input.notifyEmail,
      slackWebhookUrl: input.slackWebhookUrl,
    });
    const finalRun: CiWorkflowRun = {
      ...updatedRun,
      notifications: [...input.run.notifications, ...notifications],
    };
    upsertBufferedCiRun(finalRun);
    return { run: finalRun, fixAttempt: finalRun.fixAttempt!, notifications };
  }

  const branchName = `kova-autofix/run-${input.run.runNumber}`;
  let plan: ParsedAiRepairPlan;
  let proofSteps: CiProofStep[] = [];
  let interactionId: string | undefined;
  let modelUsed = modelName;

  if (autoRouteNote) {
    proofSteps.push({
      id: `autoroute_${Date.now().toString(36)}`,
      kind: 'thought',
      title: `Auto-routed repair task to ${CI_ENGINE_META[resolvedEngine].shortLabel}`,
      detail: autoRouteNote,
      timestamp: new Date().toISOString(),
      status: 'completed',
    });
  }

  if (resolvedEngine === 'antigravity') {
    const out = await runAntigravityRepair(input.run, modelName);
    plan = out.plan;
    proofSteps = [...proofSteps, ...out.proofSteps];
    interactionId = out.interactionId;
    modelUsed = out.modelUsed;
  } else if (resolvedEngine === 'local_llm') {
    const out = await runServerLocalLlmRepair(input.run, modelName);
    plan = out.plan;
    proofSteps = [...proofSteps, ...out.proofSteps];
    modelUsed = out.modelUsed;
  } else if (resolvedEngine === 'claude' && !process.env.ANTHROPIC_API_KEY?.trim() && (await detectSystemAgentTooling()).claudeCliAvailable) {
    // Dispatch directly to system-installed Claude Code CLI (`claude -p`) with safe execFile (no shell!)
    const { stdout } = await execFileAsync('claude', ['-p', buildRepairPrompt(input.run)], {
      timeout: 180_000,
      maxBuffer: 2 * 1024 * 1024,
    });
    modelUsed = 'claude-code-cli';
    plan = extractRepairPlanJson(stdout);
    proofSteps.push({
      id: `claude_cli_${Date.now().toString(36)}`,
      kind: 'command',
      title: 'Dispatched failure bundle to system Claude Code CLI',
      detail: plan.rootCauseSummary.slice(0, 320),
      timestamp: new Date().toISOString(),
      status: 'completed',
    });
  } else {
    const secretMap: Record<'claude' | 'openai' | 'openrouter' | 'groq', string> = {
      claude: 'ANTHROPIC_API_KEY',
      openai: 'OPENAI_API_KEY',
      openrouter: 'OPENROUTER_API_KEY',
      groq: 'GROQ_API_KEY',
    };
    const llmOut = await invokeExternalCloudLlm({
      secretEnvVar: secretMap[resolvedEngine],
      model: modelName,
      systemPrompt:
        'You are an autonomous CI & QA self-healing engineer. Analyze failing tests carefully and return minimal, production-safe patches in strict JSON wrapped in ```json ... ```.',
      prompt: buildRepairPrompt(input.run),
    });
    modelUsed = llmOut.modelUsed;
    plan = extractRepairPlanJson(llmOut.reply);
    proofSteps.push(
      {
        id: `llm_1_${Date.now().toString(36)}`,
        kind: 'thought',
        title: `Analyzed ${input.run.failures.length} failure(s) with ${CI_ENGINE_META[resolvedEngine].shortLabel} (${modelUsed})`,
        detail: `Completed cloud inference in ${Math.round(llmOut.durationMs / 100) / 10}s.`,
        timestamp: new Date().toISOString(),
        status: 'completed',
      },
      {
        id: `llm_2_${Date.now().toString(36)}`,
        kind: 'patch',
        title: `Generated ${plan.patchedFiles.length} patch proposal(s)`,
        detail: plan.rootCauseSummary.slice(0, 320),
        timestamp: new Date().toISOString(),
        status: 'completed',
      },
    );
  }

  let prUrl: string | undefined;
  let prNumber: number | undefined;
  if (process.env.GITHUB_TOKEN?.trim() && deliveryMode !== 'diagnose_only') {
    try {
      const pr = await openDraftPrWithPatches({
        repoSlug: input.run.repoSlug,
        baseBranch: input.run.branch,
        runNumber: input.run.runNumber,
        branchName,
        patchedFiles: plan.patchedFiles,
        rootCauseSummary: plan.rootCauseSummary,
        verificationNotes: plan.verificationNotes,
        deliveryMode,
      });
      prUrl = pr.prUrl;
      prNumber = pr.prNumber;
      if (prUrl) {
        proofSteps.push({
          id: `pr_${Date.now().toString(36)}`,
          kind: 'verify',
          title: `Opened Draft PR #${prNumber} on ${branchName}`,
          detail: prUrl,
          timestamp: new Date().toISOString(),
          status: 'completed',
        });
      }
    } catch (err) {
      proofSteps.push({
        id: `pr_warn_${Date.now().toString(36)}`,
        kind: 'verify',
        title: 'Patch generated (Draft PR creation skipped)',
        detail: err instanceof Error ? err.message : 'Unable to push branch to GitHub.',
        timestamp: new Date().toISOString(),
        status: 'failed',
      });
    }
  }

  const triage = classifyCiFailures(input.run.failures);
  const fixAttempt: CiFixAttempt = {
    id: `fix_${input.run.runNumber}_${Date.now().toString(36)}`,
    engine: resolvedEngine,
    modelUsed,
    interactionId,
    category: triage.primaryCategory,
    rootCauseSummary: plan.rootCauseSummary,
    verificationStatus: prUrl ? 'pending_ci' : 'diagnosed_only',
    verificationNotes: plan.verificationNotes,
    branchName,
    prUrl,
    prNumber,
    patchedFiles: plan.patchedFiles,
    proofSteps,
    createdAt: new Date().toISOString(),
  };

  const milestone: CiMilestone = prUrl ? 'pr_opened' : 'escalated';
  const updatedRun: CiWorkflowRun = {
    ...input.run,
    status: prUrl ? 'pr_opened' : 'escalated',
    autoFixAttemptsUsed: input.run.autoFixAttemptsUsed + 1,
    fixAttempt,
  };
  const notifications = await dispatchCiStatusNotification({
    run: updatedRun,
    milestone,
    notifyEmail: input.notifyEmail,
    slackWebhookUrl: input.slackWebhookUrl,
  });
  const finalRun: CiWorkflowRun = {
    ...updatedRun,
    notifications: [...input.run.notifications, ...notifications],
  };
  upsertBufferedCiRun(finalRun);
  return { run: finalRun, fixAttempt, notifications };
}

export async function handleInboundCiWebhook(payload: {
  repoSlug?: string;
  githubRunId?: number;
  runNumber?: number;
  workflowName?: string;
  workflowFile?: string;
  branch?: string;
  commitSha?: string;
  commitMessage?: string;
  conclusion?: string;
  htmlUrl?: string;
  engine?: CiRepairEngine;
  modelName?: string;
  deliveryMode?: CiDeliveryMode;
  logExcerpt?: string;
  notifyEmail?: string;
  slackWebhookUrl?: string;
  autoHeal?: boolean;
}): Promise<{
  accepted: boolean;
  ignoredLoop?: boolean;
  actionTaken: string;
  run?: CiWorkflowRun;
}> {
  const parsedRepo = parseGitHubRepoSlug(payload.repoSlug || '');
  if (!parsedRepo.ok) {
    throw new Error(parsedRepo.error);
  }

  const loopCheck = shouldIgnoreAutoFixLoop({
    branch: payload.branch,
    commitMessage: payload.commitMessage,
  });
  if (loopCheck.ignore) {
    return {
      accepted: true,
      ignoredLoop: true,
      actionTaken: loopCheck.reason || 'Ignored by loop prevention.',
    };
  }

  const failures = parseCiFailureLogs(String(payload.logExcerpt ?? '').slice(0, 60_000));
  const now = new Date().toISOString();
  const runNumber = Number(payload.runNumber) || Math.floor(Date.now() / 1000) % 10_000;
  const githubRunId = Number(payload.githubRunId) || undefined;

  const baseRun: CiWorkflowRun = {
    id: githubRunId ? `gh_run_${githubRunId}` : `wh_run_${Date.now().toString(36)}`,
    repoId: `repo_${parsedRepo.repo.toLowerCase()}`,
    repoSlug: parsedRepo.slug,
    githubRunId,
    runNumber,
    workflowName: String(payload.workflowName || 'GitHub Actions Suite').slice(0, 120),
    workflowFile: String(payload.workflowFile || 'ci.yml').slice(0, 120),
    branch: String(payload.branch || 'main').slice(0, 100),
    commitSha: String(payload.commitSha || 'unknown').slice(0, 64),
    commitMessage: String(payload.commitMessage || '').slice(0, 200),
    triggerSource: 'webhook',
    status: payload.conclusion === 'success' ? 'passed' : 'analyzing',
    durationSec: 0,
    startedAt: now,
    completedAt: now,
    htmlUrl: typeof payload.htmlUrl === 'string' && payload.htmlUrl.startsWith('https://github.com/')
      ? payload.htmlUrl.slice(0, 300)
      : undefined,
    flakyRetriesUsed: 0,
    autoFixAttemptsUsed: 0,
    jobs: [],
    failures,
    notifications: [],
  };

  if (payload.conclusion === 'success') {
    const notes = await dispatchCiStatusNotification({
      run: baseRun,
      milestone: 'passed',
      notifyEmail: payload.notifyEmail,
      slackWebhookUrl: payload.slackWebhookUrl,
    });
    const passedRun = { ...baseRun, notifications: notes };
    upsertBufferedCiRun(passedRun);
    return { accepted: true, actionTaken: 'Recorded green run and dispatched status update.', run: passedRun };
  }

  const triage = classifyCiFailures(failures, { flakyRetriesUsed: 0, maxFlakyRetries: 1 });
  if (triage.recommendedAction === 'retry_flaky' && githubRunId && process.env.GITHUB_TOKEN?.trim()) {
    try {
      await rerunFailedGitHubJobs({ repoSlug: parsedRepo.slug, githubRunId });
      const retryingRun: CiWorkflowRun = {
        ...baseRun,
        status: 'retrying_flaky',
        flakyRetriesUsed: 1,
      };
      const notes = await dispatchCiStatusNotification({
        run: retryingRun,
        milestone: 'retrying_flaky',
        notifyEmail: payload.notifyEmail,
        slackWebhookUrl: payload.slackWebhookUrl,
      });
      const finalRun = { ...retryingRun, notifications: notes };
      upsertBufferedCiRun(finalRun);
      return {
        accepted: true,
        actionTaken: 'Classified as flaky timeout and triggered GitHub rerun-failed-jobs automatically.',
        run: finalRun,
      };
    } catch {
      // Fall through to capture & notify
    }
  }

  const captureNotes = await dispatchCiStatusNotification({
    run: baseRun,
    milestone: triage.recommendedAction === 'escalate_human' ? 'escalated' : 'failures_captured',
    notifyEmail: payload.notifyEmail,
    slackWebhookUrl: payload.slackWebhookUrl,
  });
  const capturedRun: CiWorkflowRun = {
    ...baseRun,
    status: triage.recommendedAction === 'escalate_human' ? 'escalated' : 'analyzing',
    notifications: captureNotes,
  };
  upsertBufferedCiRun(capturedRun);

  if (payload.autoHeal && triage.recommendedAction === 'ai_fix') {
    const engine: CiRepairEngine = payload.engine || 'claude';
    try {
      const healed = await runCiSelfHealing({
        run: capturedRun,
        engine,
        modelName: payload.modelName,
        deliveryMode: payload.deliveryMode ?? 'draft_pr',
        notifyEmail: payload.notifyEmail,
        slackWebhookUrl: payload.slackWebhookUrl,
      });
      return {
        accepted: true,
        actionTaken: `Auto-healed via ${engine} and notified user.`,
        run: healed.run,
      };
    } catch (err) {
      return {
        accepted: true,
        actionTaken: `Captured ${failures.length} failure(s); auto-heal deferred: ${
          err instanceof Error ? err.message : 'Engine not configured'
        }`,
        run: capturedRun,
      };
    }
  }

  return {
    accepted: true,
    actionTaken: `Captured ${failures.length} failure(s) (${triage.primaryCategory}); status update dispatched.`,
    run: capturedRun,
  };
}
