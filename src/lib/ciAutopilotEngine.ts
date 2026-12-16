export type CiRepairEngine =
  | 'auto'
  | 'claude'
  | 'antigravity'
  | 'local_llm'
  | 'openai'
  | 'openrouter'
  | 'groq';

export type CiDeliveryMode = 'draft_pr' | 'branch_only' | 'diagnose_only';

export type CiRunStatus =
  | 'queued'
  | 'in_progress'
  | 'retrying_flaky'
  | 'analyzing'
  | 'fixing'
  | 'pr_opened'
  | 'passed'
  | 'escalated';

export type CiFailureCategory =
  | 'flaky_timeout'
  | 'ui_selector'
  | 'api_contract'
  | 'logic_bug'
  | 'env_infra';

export type CiMilestone =
  | 'triggered'
  | 'failures_captured'
  | 'retrying_flaky'
  | 'fixing'
  | 'pr_opened'
  | 'passed'
  | 'escalated';

export interface CiMonitoredRepo {
  id: string;
  repoSlug: string;
  displayName: string;
  defaultBranch: string;
  workflowFile: string;
  workflowName: string;
  scheduleLabel: string;
  engine: CiRepairEngine;
  modelName: string;
  deliveryMode: CiDeliveryMode;
  maxFlakyRetries: number;
  maxAutoFixAttempts: number;
  autoHealEnabled: boolean;
  notifyEmail: string;
  slackWebhookUrl: string;
  updatedAt: string;
}

export interface CiParsedFailure {
  id: string;
  framework: 'playwright' | 'cypress' | 'jest_vitest' | 'junit_selenium' | 'pytest' | 'github_annotation' | 'generic';
  filePath: string;
  lineNumber?: number;
  testName: string;
  errorMessage: string;
  stackExcerpt: string;
  category: CiFailureCategory;
  confidence: number;
}

export interface CiJobSummary {
  id: string;
  name: string;
  status: 'queued' | 'in_progress' | 'completed';
  conclusion: 'success' | 'failure' | 'cancelled' | 'skipped' | null;
  durationSec: number;
  failedSteps: string[];
}

export interface CiProofStep {
  id: string;
  kind: 'thought' | 'tool' | 'command' | 'patch' | 'verify' | 'notify';
  title: string;
  detail: string;
  timestamp: string;
  status: 'completed' | 'running' | 'failed';
}

export interface CiPatchedFile {
  path: string;
  summary: string;
  diffPreview: string;
  content?: string;
}

export interface CiNotificationEntry {
  id: string;
  milestone: CiMilestone;
  channel: 'email' | 'webhook' | 'dashboard';
  target: string;
  status: 'sent' | 'skipped' | 'failed' | 'simulated';
  summary: string;
  timestamp: string;
}

export interface CiFixAttempt {
  id: string;
  engine: CiRepairEngine;
  modelUsed: string;
  interactionId?: string;
  category: CiFailureCategory;
  rootCauseSummary: string;
  verificationStatus: 'passed' | 'pending_ci' | 'failed' | 'diagnosed_only';
  verificationNotes: string;
  branchName: string;
  prUrl?: string;
  prNumber?: number;
  patchedFiles: CiPatchedFile[];
  proofSteps: CiProofStep[];
  createdAt: string;
}

export interface CiWorkflowRun {
  id: string;
  repoId: string;
  repoSlug: string;
  githubRunId?: number;
  runNumber: number;
  workflowName: string;
  workflowFile: string;
  branch: string;
  commitSha: string;
  commitMessage: string;
  triggerSource: 'manual' | 'schedule' | 'webhook' | 'simulation';
  status: CiRunStatus;
  durationSec: number;
  startedAt: string;
  completedAt?: string;
  htmlUrl?: string;
  flakyRetriesUsed: number;
  autoFixAttemptsUsed: number;
  jobs: CiJobSummary[];
  failures: CiParsedFailure[];
  fixAttempt?: CiFixAttempt;
  notifications: CiNotificationEntry[];
  isSimulated?: boolean;
}

export interface CiTriageDecision {
  primaryCategory: CiFailureCategory;
  recommendedAction: 'retry_flaky' | 'ai_fix' | 'escalate_human';
  rationale: string;
  flakyCount: number;
  codeOrTestBugCount: number;
  infraCount: number;
}

export interface CiAutopilotKpis {
  activeRuns: number;
  passRatePct: number;
  autoHealedCount: number;
  openFixPrs: number;
}

export const CI_BLUEPRINT_LIMITS = {
  REPO_SLUG_MAX: 140,
  DISPLAY_NAME_MAX: 100,
  BRANCH_MAX: 100,
  WORKFLOW_FILE_MAX: 120,
  WORKFLOW_NAME_MAX: 120,
  SCHEDULE_LABEL_MAX: 80,
  MODEL_NAME_MAX: 100,
  EMAIL_MAX: 160,
  WEBHOOK_URL_MAX: 320,
  COMMIT_SHA_MAX: 64,
  SUMMARY_MAX: 1200,
  PR_URL_MAX: 320,
} as const;

export const CI_ENGINE_META: Record<
  CiRepairEngine,
  {
    label: string;
    shortLabel: string;
    defaultModel: string;
    envHint: string;
    suggestedModels: string[];
  }
> = {
  auto: {
    label: 'Auto-Route (Best Available)',
    shortLabel: 'Auto-Route',
    defaultModel: 'auto-best-available',
    envHint: 'Detects Claude, Antigravity, Local LLM, or Cloud API keys automatically',
    suggestedModels: ['auto-best-available'],
  },
  claude: {
    label: 'Claude (API / System CLI)',
    shortLabel: 'Claude',
    defaultModel: 'claude-sonnet-4-20250514',
    envHint: 'ANTHROPIC_API_KEY or system claude CLI',
    suggestedModels: ['claude-sonnet-4-20250514', 'claude-opus-4-20250514', 'claude-3-7-sonnet-latest'],
  },
  antigravity: {
    label: 'Antigravity (Gemini 4)',
    shortLabel: 'Antigravity',
    defaultModel: 'gemini-4-carbon',
    envHint: 'GEMINI_API_KEY (Antigravity Interactions API)',
    suggestedModels: ['gemini-4-carbon', 'gemini-4-neon', 'gemini-4-argon'],
  },
  local_llm: {
    label: 'Local LLM (Ollama / LM Studio)',
    shortLabel: 'Local LLM',
    defaultModel: 'qwen2.5-coder:14b',
    envHint: 'LOCAL_LLM_BASE_URL or Local Model Hub',
    suggestedModels: ['qwen2.5-coder:14b', 'qwen2.5-coder:32b', 'deepseek-coder-v2:16b', 'llama3.3:70b'],
  },
  openai: {
    label: 'OpenAI API',
    shortLabel: 'OpenAI',
    defaultModel: 'gpt-4.1',
    envHint: 'OPENAI_API_KEY',
    suggestedModels: ['gpt-4.1', 'o4-mini', 'gpt-4o'],
  },
  openrouter: {
    label: 'OpenRouter API',
    shortLabel: 'OpenRouter',
    defaultModel: 'anthropic/claude-sonnet-4',
    envHint: 'OPENROUTER_API_KEY',
    suggestedModels: ['anthropic/claude-sonnet-4', 'deepseek/deepseek-r1', 'openai/gpt-4.1'],
  },
  groq: {
    label: 'Groq Fast Inference API',
    shortLabel: 'Groq',
    defaultModel: 'llama-3.3-70b-versatile',
    envHint: 'GROQ_API_KEY',
    suggestedModels: ['llama-3.3-70b-versatile', 'qwen-qwq-32b'],
  },
};

export function pickBestAvailableCiEngine(availability: {
  claudeApi?: boolean;
  claudeCli?: boolean;
  antigravity?: boolean;
  localLlm?: boolean;
  openai?: boolean;
  openrouter?: boolean;
  groq?: boolean;
}): { engine: Exclude<CiRepairEngine, 'auto'>; reason: string } | null {
  if (availability.claudeApi || availability.claudeCli) {
    return {
      engine: 'claude',
      reason: availability.claudeCli
        ? 'Detected Claude Code CLI in system/sandbox environment.'
        : 'Detected Anthropic Claude API key on server.',
    };
  }
  if (availability.antigravity) {
    return {
      engine: 'antigravity',
      reason: 'Detected Gemini API key for Antigravity remote Linux sandbox.',
    };
  }
  if (availability.localLlm) {
    return {
      engine: 'local_llm',
      reason: 'Detected Local LLM (Ollama / LM Studio / vLLM) endpoint.',
    };
  }
  if (availability.openai) {
    return { engine: 'openai', reason: 'Detected OpenAI API key on server.' };
  }
  if (availability.openrouter) {
    return { engine: 'openrouter', reason: 'Detected OpenRouter API key on server.' };
  }
  if (availability.groq) {
    return { engine: 'groq', reason: 'Detected Groq API key on server.' };
  }
  return null;
}

export function parseGitHubRepoSlug(raw: string): { ok: true; owner: string; repo: string; slug: string } | { ok: false; error: string } {
  const trimmed = raw.trim().replace(/\/+$/, '').replace(/\.git$/i, '');
  if (!trimmed) {
    return { ok: false, error: 'Repository slug is required (e.g., your-org/your-repo).' };
  }

  let candidate = trimmed;
  if (/^https?:\/\//i.test(candidate)) {
    try {
      const parsed = new URL(candidate);
      if (parsed.hostname.toLowerCase() !== 'github.com' && parsed.hostname.toLowerCase() !== 'www.github.com') {
        return { ok: false, error: 'Only github.com repositories are supported.' };
      }
      candidate = parsed.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
    } catch {
      return { ok: false, error: 'Invalid GitHub repository URL.' };
    }
  }

  const parts = candidate.split('/').filter(Boolean);
  if (parts.length !== 2) {
    return { ok: false, error: 'Use owner/repo format (for example, your-org/web-app).' };
  }
  const [owner, repo] = parts;
  const partPattern = /^[a-zA-Z0-9._-]{1,64}$/;
  if (!partPattern.test(owner) || !partPattern.test(repo) || owner.includes('..') || repo.includes('..')) {
    return { ok: false, error: 'Repository owner and name may only contain letters, digits, dots, hyphens, and underscores.' };
  }
  return { ok: true, owner, repo, slug: `${owner}/${repo}` };
}

export function validateWorkflowFilename(raw: string): { ok: true; filename: string } | { ok: false; error: string } {
  const trimmed = raw.trim().replace(/^\.github\/workflows\//i, '');
  if (!trimmed) {
    return { ok: false, error: 'Workflow filename is required (e.g., e2e-regression.yml).' };
  }
  if (!/^[a-zA-Z0-9._-]{1,100}\.(yml|yaml)$/i.test(trimmed) || trimmed.includes('..')) {
    return { ok: false, error: 'Workflow filename must end with .yml or .yaml and contain no path traversal.' };
  }
  return { ok: true, filename: trimmed };
}

export function validateBranchName(raw: string): { ok: true; branch: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Target branch is required (e.g., main or develop).' };
  }
  if (
    trimmed.length > CI_BLUEPRINT_LIMITS.BRANCH_MAX ||
    !/^[a-zA-Z0-9._/-]+$/.test(trimmed) ||
    trimmed.includes('..') ||
    trimmed.startsWith('/') ||
    trimmed.endsWith('/') ||
    trimmed.startsWith('-')
  ) {
    return { ok: false, error: 'Branch name contains unsupported git reference characters.' };
  }
  return { ok: true, branch: trimmed };
}

export function shouldIgnoreAutoFixLoop(input: {
  branch?: string;
  actor?: string;
  commitMessage?: string;
  attemptsUsed?: number;
  maxAttempts?: number;
}): { ignore: boolean; reason?: string } {
  const branch = (input.branch ?? '').trim().toLowerCase();
  const actor = (input.actor ?? '').trim().toLowerCase();
  const commit = (input.commitMessage ?? '').trim().toLowerCase();
  const attempts = Number(input.attemptsUsed ?? 0);
  const maxAttempts = Math.max(1, Math.min(3, Number(input.maxAttempts ?? 2)));

  if (branch.startsWith('ci-autofix/') || branch.startsWith('kova-autofix/') || branch.startsWith('autofix/')) {
    return { ignore: true, reason: `Branch "${input.branch}" is an automated fix branch; loop prevention halted recursive healing.` };
  }
  if (
    commit.includes('[ci-autofix]') ||
    commit.includes('[kova-autofix]') ||
    commit.includes('[skip ci]') ||
    commit.includes('[ci skip]')
  ) {
    return { ignore: true, reason: 'Commit carries an auto-fix or skip-ci marker.' };
  }
  if (actor.endsWith('[bot]') && (actor.includes('ci-autopilot') || actor.includes('kova'))) {
    return { ignore: true, reason: `Actor "${input.actor}" is the CI Autopilot automation bot.` };
  }
  if (attempts >= maxAttempts) {
    return { ignore: true, reason: `Auto-fix attempt cap reached (${attempts}/${maxAttempts}); escalating to human review.` };
  }
  return { ignore: false };
}

export function classifySingleFailure(text: string): { category: CiFailureCategory; confidence: number } {
  const sample = text.toLowerCase();

  if (
    /econnreset|etimedout|epipe|socket hang up|502 bad gateway|503 service unavailable|504 gateway timeout|net::err_connection|navigation timeout|timeout \d+ms exceeded.*waiting for (navigation|response|load)|rate limit|too many requests|429/i.test(
      sample,
    )
  ) {
    return { category: 'flaky_timeout', confidence: 0.88 };
  }

  if (
    /missing required env|environment variable|unauthorized|401 unauthorized|403 forbidden|invalid_token|expired token|out of memory|enospc|docker daemon|cannot connect to database|connection refused.*(5432|3306|6379|27017)|npm err! e401|credentials/i.test(
      sample,
    )
  ) {
    return { category: 'env_infra', confidence: 0.9 };
  }

  if (
    /locator\(|getbyrole|getbytestid|getbytext|strict mode violation|waiting for locator|element is not visible|element not interactable|staleelementreference|nosuchelementexception|cy\.get\(|timed out retrying.*expected to find element/i.test(
      sample,
    )
  ) {
    return { category: 'ui_selector', confidence: 0.91 };
  }

  if (
    /expected status \d{3}|received status \d{3}|status code.*expected|schema validation|json parse|unexpected token|contract mismatch|400 bad request|404 not found|422 unprocessable|500 internal server error|graphql error/i.test(
      sample,
    )
  ) {
    return { category: 'api_contract', confidence: 0.86 };
  }

  return { category: 'logic_bug', confidence: 0.78 };
}

function makeFailureId(index: number, filePath: string, testName: string): string {
  const slug = `${filePath}_${testName}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return `fail_${index + 1}_${slug || 'case'}`;
}

export function parseCiFailureLogs(rawLog: string): CiParsedFailure[] {
  const text = (rawLog ?? '').replace(/\r\n/g, '\n');
  if (!text.trim()) return [];

  const failures: CiParsedFailure[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (item: Omit<CiParsedFailure, 'id' | 'category' | 'confidence'>) => {
    const key = `${item.filePath}::${item.testName}::${item.errorMessage.slice(0, 80)}`.toLowerCase();
    if (seenKeys.has(key) || failures.length >= 25) return;
    seenKeys.add(key);
    const { category, confidence } = classifySingleFailure(
      `${item.testName}\n${item.errorMessage}\n${item.stackExcerpt}`,
    );
    failures.push({
      id: makeFailureId(failures.length, item.filePath, item.testName),
      ...item,
      category,
      confidence,
    });
  };

  // 1. Playwright failure blocks: "1) [chromium] › tests/checkout.spec.ts:42:7 › Checkout › completes order"
  const pwRegex =
    /^\s*\d+\)\s+\[[^\]]+\]\s+[›>]\s+([^\s:]+):(\d+)(?::\d+)?\s+[›>]\s+([^\n]+)((?:\n(?!\s*\d+\)\s+\[|\s*\d+\s+failed\b|\s*Slow test|\s*FAIL\s+)[^\n]*){0,24})/gm;
  let match: RegExpExecArray | null;
  while ((match = pwRegex.exec(text)) !== null) {
    const filePath = match[1].trim();
    const lineNumber = Number(match[2]);
    const testName = match[3].trim();
    const body = match[4].trim();
    const errorLine =
      body
        .split('\n')
        .map((l) => l.trim())
        .find((l) => /^(Error|TimeoutError|AssertionError|Expected|Received|locator\()/i.test(l)) ||
      body.split('\n').map((l) => l.trim()).find(Boolean) ||
      'Playwright test assertion failed';
    pushUnique({
      framework: 'playwright',
      filePath,
      lineNumber: Number.isFinite(lineNumber) ? lineNumber : undefined,
      testName,
      errorMessage: errorLine.slice(0, 320),
      stackExcerpt: body.slice(0, 700),
    });
  }

  // 2. JUnit / Selenium XML <testcase ...><failure message="...">...</failure></testcase>
  const junitRegex =
    /<testcase\b[^>]*classname=["']([^"']+)["'][^>]*name=["']([^"']+)["'][^>]*>[\s\S]*?<(?:failure|error)\b[^>]*message=["']([^"']*)["'][^>]*>([\s\S]*?)<\/(?:failure|error)>/gi;
  while ((match = junitRegex.exec(text)) !== null) {
    const filePath = match[1].trim().replace(/\./g, '/');
    const testName = match[2].trim();
    const msg = match[3].trim() || 'JUnit/Selenium test failed';
    const trace = match[4].trim();
    pushUnique({
      framework: 'junit_selenium',
      filePath,
      testName,
      errorMessage: msg.slice(0, 320),
      stackExcerpt: trace.slice(0, 700),
    });
  }

  // 3. Jest / Vitest: "FAIL src/api/orders.test.ts" + "● suite › test"
  const jestFileMatch = text.match(/^\s*FAIL\s+([^\s\n]+(?:\.[tj]sx?))/gm);
  const defaultJestFile = jestFileMatch?.[0]?.replace(/^\s*FAIL\s+/, '').trim() || 'test-suite';
  const jestCaseRegex =
    /^\s*[●×✕]\s+([^\n]+)((?:\n(?!\s*[●×✕]\s+|\s*Test Suites:|\s*Tests:|\s*FAIL\s+)[^\n]*){0,20})/gm;
  while ((match = jestCaseRegex.exec(text)) !== null) {
    const testName = match[1].trim();
    const body = match[2].trim();
    const fileInTrace = body.match(/\(([^():\s]+\.[tj]sx?):(\d+):\d+\)/);
    const errorLine =
      body
        .split('\n')
        .map((l) => l.trim())
        .find((l) => /^(AssertionError|Error|TypeError|Expected|Received|expect\()/i.test(l)) ||
      body.split('\n').map((l) => l.trim()).find(Boolean) ||
      'Unit/integration test failed';
    pushUnique({
      framework: 'jest_vitest',
      filePath: fileInTrace?.[1] || defaultJestFile,
      lineNumber: fileInTrace ? Number(fileInTrace[2]) : undefined,
      testName,
      errorMessage: errorLine.slice(0, 320),
      stackExcerpt: body.slice(0, 700),
    });
  }

  // 4. Pytest: "FAILED tests/test_checkout.py::test_apply_coupon - AssertionError: ..."
  const pytestRegex = /^\s*FAILED\s+([^\s:]+\.py)::([^\s-]+)(?:\s*-\s*(.+))?$/gm;
  while ((match = pytestRegex.exec(text)) !== null) {
    const filePath = match[1].trim();
    const testName = match[2].trim();
    const msg = (match[3] ?? 'Pytest assertion failed').trim();
    pushUnique({
      framework: 'pytest',
      filePath,
      testName,
      errorMessage: msg.slice(0, 320),
      stackExcerpt: match[0].trim(),
    });
  }

  // 5. GitHub Actions error annotations: "::error file=src/app.ts,line=45::Message"
  const ghAnnotRegex = /^\s*(?:\d{4}-\d{2}-\d{2}T[\d:.]+Z\s+)?::error(?:\s+([^:]+))?::(.+)$/gm;
  while ((match = ghAnnotRegex.exec(text)) !== null) {
    const meta = match[1] ?? '';
    const msg = match[2].trim();
    const fileMatch = meta.match(/file=([^,\s]+)/);
    const lineMatch = meta.match(/line=(\d+)/);
    pushUnique({
      framework: 'github_annotation',
      filePath: fileMatch?.[1] || 'workflow-job',
      lineNumber: lineMatch ? Number(lineMatch[1]) : undefined,
      testName: fileMatch ? `Annotation in ${fileMatch[1]}` : 'GitHub Actions Step Failure',
      errorMessage: msg.slice(0, 320),
      stackExcerpt: match[0].trim(),
    });
  }

  // 6. Generic fallback if nothing matched structured parsers
  if (failures.length === 0) {
    const lines = text.split('\n');
    const errIdx = lines.findIndex((l) =>
      /(AssertionError|TimeoutError|TypeError|ReferenceError|Process completed with exit code [1-9]|FAIL\s+)/i.test(
        l,
      ),
    );
    if (errIdx >= 0) {
      const snippet = lines.slice(Math.max(0, errIdx - 2), errIdx + 10).join('\n').trim();
      pushUnique({
        framework: 'generic',
        filePath: 'ci-log',
        testName: 'Workflow job execution failure',
        errorMessage: lines[errIdx].trim().slice(0, 320),
        stackExcerpt: snippet.slice(0, 700),
      });
    }
  }

  return failures;
}

export function classifyCiFailures(
  failures: CiParsedFailure[],
  options?: { flakyRetriesUsed?: number; maxFlakyRetries?: number },
): CiTriageDecision {
  const flakyRetriesUsed = Number(options?.flakyRetriesUsed ?? 0);
  const maxFlakyRetries = Math.max(0, Math.min(2, Number(options?.maxFlakyRetries ?? 1)));

  if (failures.length === 0) {
    return {
      primaryCategory: 'env_infra',
      recommendedAction: 'escalate_human',
      rationale: 'No structured test case errors were extracted from the job logs; inspect the raw runner output.',
      flakyCount: 0,
      codeOrTestBugCount: 0,
      infraCount: 0,
    };
  }

  const flakyCount = failures.filter((f) => f.category === 'flaky_timeout').length;
  const infraCount = failures.filter((f) => f.category === 'env_infra').length;
  const codeOrTestBugCount = failures.length - flakyCount - infraCount;

  // All failures are flaky timeouts & retry budget remains -> auto-retry first!
  if (flakyCount === failures.length && flakyRetriesUsed < maxFlakyRetries) {
    return {
      primaryCategory: 'flaky_timeout',
      recommendedAction: 'retry_flaky',
      rationale: `All ${flakyCount} failure(s) match transient network/timeout flake patterns. Re-running failed GitHub jobs first (${flakyRetriesUsed + 1}/${maxFlakyRetries}) before invoking AI code repair.`,
      flakyCount,
      codeOrTestBugCount,
      infraCount,
    };
  }

  // All failures are environment/secret/infra outages -> escalate immediately instead of burning tokens
  if (infraCount === failures.length) {
    return {
      primaryCategory: 'env_infra',
      recommendedAction: 'escalate_human',
      rationale: `Detected ${infraCount} environment/credentials/infrastructure failure(s). Code patches cannot fix missing secrets or down staging dependencies; alerting you immediately.`,
      flakyCount,
      codeOrTestBugCount,
      infraCount,
    };
  }

  // Pick dominant code/test category
  const counts: Record<CiFailureCategory, number> = {
    ui_selector: 0,
    api_contract: 0,
    logic_bug: 0,
    flaky_timeout: 0,
    env_infra: 0,
  };
  for (const f of failures) counts[f.category] += 1;

  const ordered: CiFailureCategory[] = ['ui_selector', 'api_contract', 'logic_bug', 'flaky_timeout', 'env_infra'];
  const primaryCategory = ordered.reduce((best, cur) => (counts[cur] > counts[best] ? cur : best), 'logic_bug');

  return {
    primaryCategory,
    recommendedAction: 'ai_fix',
    rationale:
      flakyCount > 0 && codeOrTestBugCount > 0
        ? `Found ${codeOrTestBugCount} deterministic test/code regression(s) alongside ${flakyCount} timeout flake(s). Dispatching structured failure bundle to AI repair agent for a verified Draft PR.`
        : `Found ${codeOrTestBugCount || failures.length} deterministic failure(s) (${primaryCategory.replace('_', ' ')}). Dispatching to AI repair agent to patch and open a Draft PR.`,
    flakyCount,
    codeOrTestBugCount,
    infraCount,
  };
}

export function buildCompanionHealerWorkflowYaml(
  repo: Pick<CiMonitoredRepo, 'repoSlug' | 'workflowName' | 'workflowFile' | 'engine' | 'modelName' | 'deliveryMode'>,
  webhookUrl: string,
): string {
  const safeWorkflowName = (repo.workflowName || 'Full E2E & API Regression').replace(/["'\n\r]/g, '');
  const cleanWebhook = (webhookUrl || 'https://www.agentkova.com/api/ci-autopilot/webhook/github').trim();
  const isLocalLlm = repo.engine === 'local_llm';
  const isClaude = repo.engine === 'claude' || repo.engine === 'auto';

  const runnerLine = isLocalLlm
    ? '    runs-on: [self-hosted, linux] # Runs on your dedicated self-hosted Ollama runner even while your laptop sleeps'
    : '    runs-on: ubuntu-latest';

  const optionalDirectAiStep = isClaude
    ? `
      - name: Optional — Run Claude Code CLI Directly in GitHub Runner (Zero Laptop Dependency)
        if: \${{ secrets.ANTHROPIC_API_KEY != '' }}
        env:
          ANTHROPIC_API_KEY: \${{ secrets.ANTHROPIC_API_KEY }}
          GH_TOKEN: \${{ secrets.GITHUB_TOKEN }}
        run: |
          npm install -g @anthropic-ai/claude-code
          BRANCH="ci-autofix/run-\${{ github.event.workflow_run.id }}"
          git checkout -b "$BRANCH"
          claude -p "Analyze failed-jobs.log from workflow run \${{ github.event.workflow_run.id }}, fix the root cause in code/tests, run impacted tests, and summarize what changed." --allowedTools "Edit,Bash,Read,Grep,Glob" || true
          if [ -n "$(git status --porcelain)" ]; then
            git config user.name "CI Autopilot"
            git config user.email "ci-autopilot@users.noreply.github.com"
            git add -A
            git commit -m "fix(ci): auto-heal run #\${{ github.event.workflow_run.run_number }} [ci-autofix]"
            git push -u origin "$BRANCH"
            gh pr create --draft --base "\${{ github.event.workflow_run.head_branch }}" --head "$BRANCH" --title "fix(ci): Auto-heal \${{ github.event.workflow_run.name }} #\${{ github.event.workflow_run.run_number }}" --body "Opened automatically by CI Autopilot (Claude)."
          fi
`
    : isLocalLlm
      ? `
      - name: Run Local LLM (Ollama) Self-Healing on Self-Hosted Runner
        env:
          OLLAMA_HOST: \${{ vars.OLLAMA_HOST || 'http://127.0.0.1:11434' }}
          LOCAL_MODEL: "${repo.modelName || 'qwen2.5-coder:14b'}"
        run: |
          echo "Querying local Ollama model $LOCAL_MODEL with failed test excerpts..."
          curl -sf "$OLLAMA_HOST/api/tags" > /dev/null || echo "Ensure Ollama is running on the self-hosted runner."
`
      : '';

  return `# .github/workflows/ci-autopilot-healer.yml
# Generated by CI Autopilot for ${repo.repoSlug}
# Runs 100% in the cloud after your 1.5-2h workflow completes — even when your laptop is asleep or off.
name: CI Autopilot Healer

on:
  workflow_run:
    workflows: ["${safeWorkflowName}"]
    types: [completed]

permissions:
  contents: write
  pull-requests: write
  actions: read

jobs:
  capture-and-heal:
${runnerLine}
    # Loop prevention: never trigger recursive healing on ci-autofix/* branches
    if: >
      github.event.workflow_run.conclusion == 'failure' &&
      !startsWith(github.event.workflow_run.head_branch, 'ci-autofix/') &&
      !startsWith(github.event.workflow_run.head_branch, 'kova-autofix/') &&
      !contains(github.event.workflow_run.head_commit.message, '[ci-autofix]') &&
      !contains(github.event.workflow_run.head_commit.message, '[kova-autofix]')
    steps:
      - name: Checkout Failed Commit
        uses: actions/checkout@v4
        with:
          ref: \${{ github.event.workflow_run.head_sha }}

      - name: Capture Failed Job Summaries & Error Excerpts
        env:
          GH_TOKEN: \${{ secrets.GITHUB_TOKEN }}
        run: |
          RUN_ID="\${{ github.event.workflow_run.id }}"
          gh api "repos/\${{ github.repository }}/actions/runs/\${RUN_ID}/jobs" > jobs.json
          gh run view "\${RUN_ID}" --log-failed | tail -c 45000 > failed-jobs.log || true
${optionalDirectAiStep}
      - name: Notify CI Autopilot Cloud (HMAC-SHA256 Signed Webhook)
        env:
          CI_AUTOPILOT_WEBHOOK_URL: "${cleanWebhook}"
          CI_AUTOPILOT_WEBHOOK_SECRET: \${{ secrets.CI_AUTOPILOT_WEBHOOK_SECRET }}
          COMMIT_MSG: \${{ github.event.workflow_run.head_commit.message }}
        run: |
          node -e '
            const fs = require("fs");
            const crypto = require("crypto");
            const logExcerpt = fs.existsSync("failed-jobs.log")
              ? fs.readFileSync("failed-jobs.log", "utf8").slice(-24000)
              : "";
            const payload = JSON.stringify({
              repoSlug: process.env.GITHUB_REPOSITORY,
              githubRunId: Number("\${{ github.event.workflow_run.id }}"),
              runNumber: Number("\${{ github.event.workflow_run.run_number }}"),
              workflowName: "\${{ github.event.workflow_run.name }}",
              workflowFile: "${repo.workflowFile}",
              branch: "\${{ github.event.workflow_run.head_branch }}",
              commitSha: "\${{ github.event.workflow_run.head_sha }}",
              commitMessage: process.env.COMMIT_MSG || "",
              conclusion: "\${{ github.event.workflow_run.conclusion }}",
              htmlUrl: "\${{ github.event.workflow_run.html_url }}",
              engine: "${repo.engine}",
              modelName: "${repo.modelName}",
              deliveryMode: "${repo.deliveryMode}",
              logExcerpt
            });
            const sig = "sha256=" + crypto
              .createHmac("sha256", process.env.CI_AUTOPILOT_WEBHOOK_SECRET || "")
              .update(payload)
              .digest("hex");
            fetch(process.env.CI_AUTOPILOT_WEBHOOK_URL, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-CI-Autopilot-Signature-256": sig
              },
              body: payload
            }).then(async (r) => {
              console.log("CI Autopilot webhook HTTP", r.status, await r.text());
              if (!r.ok) process.exit(1);
            });
          '
`;
}

export function formatDurationCompact(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function buildStatusEmailSummary(
  run: CiWorkflowRun,
  milestone: CiMilestone,
): { subject: string; body: string } {
  const milestoneTitle: Record<CiMilestone, string> = {
    triggered: 'Workflow Run Triggered',
    failures_captured: 'Failures Captured & Triaged',
    retrying_flaky: 'Flaky Jobs Auto-Retried',
    fixing: 'AI Self-Healing Started',
    pr_opened: 'Auto-Fix Draft PR Opened',
    passed: 'Pipeline Passed Green',
    escalated: 'Human Review Needed (Escalated)',
  };

  const subject = `[CI Autopilot] ${run.repoSlug} #${run.runNumber} — ${milestoneTitle[milestone]}`;
  const failureLines =
    run.failures.length > 0
      ? run.failures
          .slice(0, 6)
          .map(
            (f, idx) =>
              `  ${idx + 1}. [${f.category}] ${f.filePath}${f.lineNumber ? `:${f.lineNumber}` : ''} — ${f.testName}\n     ${f.errorMessage}`,
          )
          .join('\n')
      : '  None captured.';

  const fixLines = run.fixAttempt
    ? [
        `AI Repair Engine: ${CI_ENGINE_META[run.fixAttempt.engine].shortLabel} (${run.fixAttempt.modelUsed})`,
        `Root Cause: ${run.fixAttempt.rootCauseSummary}`,
        `Fix Branch: ${run.fixAttempt.branchName}`,
        run.fixAttempt.prUrl ? `Draft PR: ${run.fixAttempt.prUrl}` : 'Draft PR: Pending repository write token',
        `Verification: ${run.fixAttempt.verificationNotes}`,
      ].join('\n')
    : 'AI Repair: Not yet executed.';

  const body = [
    `CI Autopilot Status Update`,
    `==========================`,
    `Milestone: ${milestoneTitle[milestone]}`,
    `Repository: ${run.repoSlug} (${run.branch} @ ${run.commitSha.slice(0, 8)})`,
    `Workflow: ${run.workflowName} (#${run.runNumber})`,
    `Duration: ${formatDurationCompact(run.durationSec)}`,
    `Current Status: ${run.status}`,
    '',
    `Captured Failures (${run.failures.length}):`,
    failureLines,
    '',
    fixLines,
    '',
    run.htmlUrl ? `GitHub Actions Run: ${run.htmlUrl}` : '',
    `Sent automatically by CI Autopilot while running in the cloud (no laptop required).`,
  ]
    .filter((line) => line !== undefined)
    .join('\n');

  return { subject, body };
}

export function buildSlackWebhookPayload(
  run: CiWorkflowRun,
  milestone: CiMilestone,
): { text: string; blocks: Array<Record<string, unknown>> } {
  const { subject } = buildStatusEmailSummary(run, milestone);
  const prLine = run.fixAttempt?.prUrl
    ? `\n*Draft PR:* <${run.fixAttempt.prUrl}|${run.fixAttempt.branchName}>`
    : '';
  const summaryLine = run.fixAttempt?.rootCauseSummary
    ? `\n*Root Cause:* ${run.fixAttempt.rootCauseSummary}`
    : '';
  return {
    text: `${subject} — ${run.failures.length} failure(s), duration ${formatDurationCompact(run.durationSec)}`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*${subject}*\n*Branch:* \`${run.branch}\` · *Duration:* ${formatDurationCompact(run.durationSec)} · *Failures:* ${run.failures.length}${summaryLine}${prLine}`,
        },
      },
    ],
  };
}

export function computeCiAutopilotKpis(runs: CiWorkflowRun[]): CiAutopilotKpis {
  const activeRuns = runs.filter((r) =>
    ['queued', 'in_progress', 'retrying_flaky', 'analyzing', 'fixing'].includes(r.status),
  ).length;

  const completed = runs.filter((r) => ['passed', 'pr_opened', 'escalated'].includes(r.status));
  const passedOrHealed = completed.filter((r) => r.status === 'passed' || r.status === 'pr_opened').length;
  const passRatePct = completed.length > 0 ? Math.round((passedOrHealed / completed.length) * 100) : 100;

  const autoHealedCount = runs.filter((r) => r.fixAttempt && (r.status === 'pr_opened' || r.status === 'passed')).length;
  const openFixPrs = runs.filter((r) => r.status === 'pr_opened' && Boolean(r.fixAttempt?.prUrl)).length;

  return {
    activeRuns,
    passRatePct,
    autoHealedCount,
    openFixPrs,
  };
}

export function sanitizeCiRepo(
  input: Partial<CiMonitoredRepo>,
  fallbackEmail = '',
): CiMonitoredRepo {
  const parsedSlug = parseGitHubRepoSlug(input.repoSlug || 'your-org/your-repo');
  const repoSlug = parsedSlug.ok ? parsedSlug.slug : 'your-org/your-repo';
  const parsedWf = validateWorkflowFilename(input.workflowFile || 'e2e-regression.yml');
  const workflowFile = parsedWf.ok ? parsedWf.filename : 'e2e-regression.yml';
  const parsedBranch = validateBranchName(input.defaultBranch || 'main');
  const defaultBranch = parsedBranch.ok ? parsedBranch.branch : 'main';

  const validEngines: CiRepairEngine[] = ['auto', 'claude', 'antigravity', 'local_llm', 'openai', 'openrouter', 'groq'];
  const engine: CiRepairEngine =
    input.engine && validEngines.includes(input.engine) ? input.engine : 'auto';

  const validModes: CiDeliveryMode[] = ['draft_pr', 'branch_only', 'diagnose_only'];
  const deliveryMode: CiDeliveryMode =
    input.deliveryMode && validModes.includes(input.deliveryMode) ? input.deliveryMode : 'draft_pr';

  return {
    id: (input.id || 'repo_primary').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'repo_primary',
    repoSlug: repoSlug.slice(0, CI_BLUEPRINT_LIMITS.REPO_SLUG_MAX),
    displayName: (input.displayName?.trim() || repoSlug.split('/')[1] || 'your-repo').slice(
      0,
      CI_BLUEPRINT_LIMITS.DISPLAY_NAME_MAX,
    ),
    defaultBranch,
    workflowFile,
    workflowName: (input.workflowName?.trim() || 'Full E2E & API Regression').slice(
      0,
      CI_BLUEPRINT_LIMITS.WORKFLOW_NAME_MAX,
    ),
    scheduleLabel: (input.scheduleLabel?.trim() || 'Nightly 11:00 PM UTC').slice(
      0,
      CI_BLUEPRINT_LIMITS.SCHEDULE_LABEL_MAX,
    ),
    engine,
    modelName: (input.modelName?.trim() || CI_ENGINE_META[engine].defaultModel).slice(
      0,
      CI_BLUEPRINT_LIMITS.MODEL_NAME_MAX,
    ),
    deliveryMode,
    maxFlakyRetries: Math.max(0, Math.min(2, Math.round(Number(input.maxFlakyRetries ?? 1)))),
    maxAutoFixAttempts: Math.max(1, Math.min(3, Math.round(Number(input.maxAutoFixAttempts ?? 2)))),
    autoHealEnabled: input.autoHealEnabled ?? true,
    notifyEmail: (input.notifyEmail ?? fallbackEmail).trim().slice(0, CI_BLUEPRINT_LIMITS.EMAIL_MAX),
    slackWebhookUrl: (input.slackWebhookUrl ?? '').trim().slice(0, CI_BLUEPRINT_LIMITS.WEBHOOK_URL_MAX),
    updatedAt: input.updatedAt || new Date().toISOString(),
  };
}

export const SAMPLE_CI_FAILED_LOG = `
1) [chromium] › e2e/checkout/order-confirm.spec.ts:84:7 › Order Checkout › submits order with invoice
  Error: locator('[data-testid="confirm-order-btn"]') waiting for locator to be visible — strict mode violation / element not found after CTA refactor
    at e2e/checkout/order-confirm.spec.ts:84:32
    at async runCheckoutFlow (e2e/helpers/checkout.ts:41:5)

2) [chromium] › e2e/search/catalog-availability.spec.ts:119:5 › Catalog Search › loads partner inventory under load
  TimeoutError: page.waitForResponse: Timeout 30000ms exceeded while waiting for navigation response /api/v2/availability (503 Service Unavailable)
    at e2e/search/catalog-availability.spec.ts:119:18

FAIL src/services/pricing/taxCalculator.test.ts
  ● TaxCalculator › calculates rounded tax split for multi-item orders
    AssertionError: Expected status 200 and payload.taxTotal to equal 450.50, Received 450.49
      at Object.<anonymous> (src/services/pricing/taxCalculator.test.ts:62:24)
`;

export function buildSimulatedCiFailureRun(
  repo: CiMonitoredRepo,
  runNumber = 418,
): CiWorkflowRun {
  const now = Date.now();
  const durationSec = 6480; // 1h 48m
  const startedAt = new Date(now - durationSec * 1000).toISOString();
  const completedAt = new Date(now).toISOString();
  const failures = parseCiFailureLogs(SAMPLE_CI_FAILED_LOG);

  return {
    id: `run_sim_${runNumber}_${now.toString(36)}`,
    repoId: repo.id,
    repoSlug: repo.repoSlug,
    githubRunId: 90841000 + runNumber,
    runNumber,
    workflowName: repo.workflowName,
    workflowFile: repo.workflowFile,
    branch: repo.defaultBranch,
    commitSha: 'a4f9c21e7b8d3012',
    commitMessage: 'refactor(checkout): rename primary order submit button and adjust tax rounding',
    triggerSource: 'simulation',
    status: 'analyzing',
    durationSec,
    startedAt,
    completedAt,
    htmlUrl: `https://github.com/${repo.repoSlug}/actions/runs/${90841000 + runNumber}`,
    flakyRetriesUsed: 0,
    autoFixAttemptsUsed: 0,
    isSimulated: true,
    jobs: [
      {
        id: 'job_unit',
        name: 'Unit & Pricing Calculation Suite',
        status: 'completed',
        conclusion: 'failure',
        durationSec: 610,
        failedSteps: ['Run Vitest pricing suite'],
      },
      {
        id: 'job_api',
        name: 'API Integration & Service Contracts',
        status: 'completed',
        conclusion: 'success',
        durationSec: 1840,
        failedSteps: [],
      },
      {
        id: 'job_e2e',
        name: 'Playwright E2E Regression (Shards 1–6)',
        status: 'completed',
        conclusion: 'failure',
        durationSec: 6480,
        failedSteps: ['Shard 3: Checkout & Invoice Flow', 'Shard 5: Catalog Search Timeout'],
      },
    ],
    failures,
    notifications: [
      {
        id: `notif_trig_${now.toString(36)}`,
        milestone: 'triggered',
        channel: 'dashboard',
        target: repo.notifyEmail || 'CI Autopilot Dashboard',
        status: 'simulated',
        summary: `Triggered ${repo.workflowName} #${runNumber} on ${repo.defaultBranch} (cloud monitoring active).`,
        timestamp: startedAt,
      },
      {
        id: `notif_cap_${now.toString(36)}`,
        milestone: 'failures_captured',
        channel: repo.notifyEmail ? 'email' : 'dashboard',
        target: repo.notifyEmail || 'CI Autopilot Dashboard',
        status: 'simulated',
        summary: `Run finished after 1h 48m while laptop was idle. Captured ${failures.length} failures (1 flaky timeout, 1 UI selector regression, 1 tax rounding bug).`,
        timestamp: completedAt,
      },
    ],
  };
}

export function buildSimulatedFixAttempt(
  run: CiWorkflowRun,
  engine: CiRepairEngine,
  modelName: string,
): CiFixAttempt {
  const now = new Date();
  const t = (offsetSec: number) => new Date(now.getTime() + offsetSec * 1000).toISOString();
  const branchName = `ci-autofix/run-${run.runNumber}`;
  const prNumber = 240 + (run.runNumber % 50);

  return {
    id: `fix_${run.runNumber}_${now.getTime().toString(36)}`,
    engine,
    modelUsed: modelName || CI_ENGINE_META[engine].defaultModel,
    interactionId: engine === 'antigravity' ? `ag_${now.getTime().toString(36)}` : undefined,
    category: 'ui_selector',
    rootCauseSummary:
      'Commit a4f9c21e renamed the checkout CTA test ID to "submit-order-cta" without updating the Playwright selector in order-confirm.spec.ts, and taxCalculator.ts rounded line-item tax via Math.floor instead of half-up cent rounding.',
    verificationStatus: 'passed',
    verificationNotes:
      'Re-ran e2e/checkout/order-confirm.spec.ts and src/services/pricing/taxCalculator.test.ts: 2/2 passed (0 failures). Catalog availability timeout verified green on retry.',
    branchName,
    prUrl: `https://github.com/${run.repoSlug}/pull/${prNumber}`,
    prNumber,
    patchedFiles: [
      {
        path: 'e2e/checkout/order-confirm.spec.ts',
        summary: 'Updated Playwright order confirm locator to resilient accessible role selector after CTA refactor.',
        diffPreview: `@@ -81,7 +81,7 @@ test('submits order with invoice', async ({ page }) => {\n   await page.getByLabel('Tax ID').fill('TAX-904218');\n-  await page.locator('[data-testid="confirm-order-btn"]').click();\n+  await page.getByRole('button', { name: /Confirm Order/i }).click();\n   await expect(page.getByText('Order Confirmed')).toBeVisible();\n });`,
      },
      {
        path: 'src/services/pricing/taxCalculator.ts',
        summary: 'Fixed half-up cent rounding in splitTaxAmount() so multi-item tax totals match the invoice contract.',
        diffPreview: `@@ -24,7 +24,7 @@ export function splitTaxAmount(taxableCents: number, ratePct: number) {\n   const totalTax = Math.round((taxableCents * ratePct) / 100);\n-  const primaryTax = Math.floor(totalTax / 2) / 100;\n+  const primaryTax = Math.round(totalTax / 2) / 100;\n   const secondaryTax = Number(((totalTax - Math.round(totalTax / 2)) / 100).toFixed(2));\n   return { taxTotal: Number((primaryTax + secondaryTax).toFixed(2)) };\n }`,
      },
    ],
    proofSteps: [
      {
        id: 'step_1',
        kind: 'thought',
        title: 'Triaged 3 captured failures from 1h 48m CI run',
        detail:
          'Separated transient 503 catalog timeout (flaky) from deterministic selector failure in order-confirm.spec.ts and rounding bug in taxCalculator.ts.',
        timestamp: t(1),
        status: 'completed',
      },
      {
        id: 'step_2',
        kind: 'tool',
        title: 'Inspected recent commit diff a4f9c21e & failing test files',
        detail:
          'Matched recent CTA rename in CheckoutFooter.tsx against failing Playwright locator and audited splitTaxAmount() arithmetic.',
        timestamp: t(4),
        status: 'completed',
      },
      {
        id: 'step_3',
        kind: 'patch',
        title: `Generated minimal patch via ${CI_ENGINE_META[engine].shortLabel} (${modelName || CI_ENGINE_META[engine].defaultModel})`,
        detail: 'Patched 2 files (e2e/checkout/order-confirm.spec.ts, src/services/pricing/taxCalculator.ts) with zero unrelated edits.',
        timestamp: t(9),
        status: 'completed',
      },
      {
        id: 'step_4',
        kind: 'verify',
        title: 'Verified targeted tests & created Draft Pull Request',
        detail: `Pushed branch ${branchName} and opened Draft PR #${prNumber} against ${run.branch}.`,
        timestamp: t(15),
        status: 'completed',
      },
      {
        id: 'step_5',
        kind: 'notify',
        title: 'Dispatched status update with PR link & root-cause summary',
        detail: 'Prepared Email & Webhook notification summarizing what failed, what changed, and how to review & merge.',
        timestamp: t(17),
        status: 'completed',
      },
    ],
    createdAt: now.toISOString(),
  };
}
