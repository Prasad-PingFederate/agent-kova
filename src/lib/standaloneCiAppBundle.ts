import {
  CI_ENGINE_META,
  parseGitHubRepoSlug,
  sanitizeCiRepo,
  validateBranchName,
  validateWorkflowFilename,
  type CiMonitoredRepo,
} from './ciAutopilotEngine';

export type StandaloneGitHubAuthMode = 'gh_cli' | 'github_token';

export interface StandaloneRunnerOptions {
  repo: CiMonitoredRepo;
  authMode: StandaloneGitHubAuthMode;
  pollIntervalSec: number;
  scheduleCron: string;
  includeDocker: boolean;
}

export interface GeneratedStandaloneFile {
  filename: string;
  language: 'javascript' | 'json' | 'dockerfile' | 'yaml' | 'batch' | 'dotenv' | 'markdown';
  description: string;
  content: string;
}

function escapeSingleQuotedJs(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, ' ');
}

function sanitizePollInterval(sec: number): number {
  if (!Number.isFinite(sec)) return 60;
  return Math.max(15, Math.min(600, Math.round(sec)));
}

function sanitizeCronExpression(cron: string): string {
  const cleaned = cron.trim().replace(/[^0-9*/,\- ]/g, '').slice(0, 40);
  const parts = cleaned.split(/\s+/).filter(Boolean);
  return parts.length === 5 ? parts.join(' ') : '0 23 * * *';
}

export function buildStandaloneAgentScript(options: StandaloneRunnerOptions): string {
  const cleanRepo = sanitizeCiRepo(options.repo, options.repo.notifyEmail);
  const slugParsed = parseGitHubRepoSlug(cleanRepo.repoSlug);
  const safeSlug = slugParsed.ok ? slugParsed.slug : 'your-org/your-repo';
  const wfCheck = validateWorkflowFilename(cleanRepo.workflowFile);
  const safeWorkflow = wfCheck.ok ? wfCheck.filename : 'e2e-regression.yml';
  const brCheck = validateBranchName(cleanRepo.defaultBranch);
  const safeBranch = brCheck.ok ? brCheck.branch : 'main';
  const pollSec = sanitizePollInterval(options.pollIntervalSec);
  const authMode = options.authMode === 'github_token' ? 'github_token' : 'gh_cli';
  const engine = cleanRepo.engine;
  const modelName = cleanRepo.modelName || CI_ENGINE_META[engine].defaultModel;

  return `#!/usr/bin/env node
/**
 * CI Autopilot — Independent 24/7 Self-Healing GitHub Actions Agent
 * Target Repository: ${safeSlug} (${safeBranch})
 * Workflow: ${safeWorkflow}
 * Auth Mode: ${authMode === 'gh_cli' ? 'GitHub CLI (gh auth login — private repo ready)' : 'Fine-Grained GITHUB_TOKEN'}
 *
 * Run once (trigger + wait up to 2.5h + heal):  node ci-autopilot-agent.mjs --trigger
 * Monitor latest run:                           node ci-autopilot-agent.mjs --watch
 * Run 24/7 daemon (survives laptop sleep on VM): node ci-autopilot-agent.mjs --daemon
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const CONFIG = {
  repoSlug: process.env.CI_REPO_SLUG || '${escapeSingleQuotedJs(safeSlug)}',
  workflowFile: process.env.CI_WORKFLOW_FILE || '${escapeSingleQuotedJs(safeWorkflow)}',
  branch: process.env.CI_BRANCH || '${escapeSingleQuotedJs(safeBranch)}',
  authMode: process.env.CI_GITHUB_AUTH_MODE || '${authMode}',
  engine: process.env.CI_REPAIR_ENGINE || '${escapeSingleQuotedJs(engine)}',
  modelName: process.env.CI_MODEL_NAME || '${escapeSingleQuotedJs(modelName)}',
  deliveryMode: process.env.CI_DELIVERY_MODE || '${escapeSingleQuotedJs(cleanRepo.deliveryMode)}',
  pollIntervalMs: Math.max(15, Number(process.env.CI_POLL_INTERVAL_SEC || ${pollSec})) * 1000,
  maxWaitMs: 3 * 60 * 60 * 1000, // supports 1.5–2+ hour regression suites
  maxFlakyRetries: Math.min(3, Math.max(0, Number(process.env.CI_MAX_FLAKY_RETRIES || ${cleanRepo.maxFlakyRetries}))),
  notifyWebhookUrl: (process.env.CI_ALERT_WEBHOOK_URL || '').trim(),
  notifyEmail: (process.env.CI_NOTIFY_EMAIL || '${escapeSingleQuotedJs(cleanRepo.notifyEmail)}').trim(),
  localLlmBaseUrl: (process.env.LOCAL_LLM_BASE_URL || 'http://127.0.0.1:11434/v1').trim(),
  workspaceDir: path.resolve(process.env.CI_WORKSPACE_DIR || './workspace-repo'),
};

function log(level, msg, meta = '') {
  const ts = new Date().toISOString();
  console.log(\`[\${ts}] [\${level}] \${msg}\${meta ? ' ' + meta : ''}\`);
}

function assertSafeRepoSlug(slug) {
  if (!/^[A-Za-z0-9_.-]{1,100}\\/[A-Za-z0-9_.-]{1,100}$/.test(slug) || slug.includes('..')) {
    throw new Error(\`Invalid repository slug: \${slug}\`);
  }
}

function assertSafeBranch(branch) {
  if (!/^[A-Za-z0-9._/-]{1,100}$/.test(branch) || branch.includes('..') || branch.startsWith('-')) {
    throw new Error(\`Invalid branch name: \${branch}\`);
  }
}

function isAutoFixLoopBranch(branch, commitMsg = '') {
  return (
    branch.startsWith('kova-autofix/') ||
    branch.startsWith('ci-autofix/') ||
    /\\[kova-autofix\\]|\\[ci-autofix\\]/i.test(commitMsg)
  );
}

async function hasBinary(bin) {
  if (!/^[a-z0-9_-]{1,32}$/i.test(bin)) return false;
  const locator = process.platform === 'win32' ? 'where' : 'which';
  try {
    await execFileAsync(locator, [bin], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

async function runGh(args, cwd = process.cwd()) {
  const { stdout } = await execFileAsync('gh', args, {
    cwd,
    timeout: 120_000,
    maxBuffer: 10 * 1024 * 1024,
  });
  return stdout.trim();
}

async function ghApi(endpoint, { method = 'GET', body } = {}) {
  if (CONFIG.authMode === 'gh_cli' && (await hasBinary('gh'))) {
    const args = ['api', endpoint, '--method', method];
    if (body) {
      for (const [k, v] of Object.entries(body)) {
        args.push('-f', \`\${k}=\${typeof v === 'string' ? v : JSON.stringify(v)}\`);
      }
    }
    const out = await runGh(args);
    return out ? JSON.parse(out) : {};
  }

  const token = (process.env.GITHUB_TOKEN || '').trim();
  if (!token) {
    throw new Error(
      'GitHub credentials missing. Run "gh auth login" for private repo CLI access or set GITHUB_TOKEN in .env.',
    );
  }
  const url = \`https://api.github.com\${endpoint.startsWith('/') ? endpoint : '/' + endpoint}\`;
  const res = await fetch(url, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: \`Bearer \${token}\`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'CI-Autopilot-Standalone/1.0',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(\`GitHub API \${res.status}: \${text.slice(0, 300)}\`);
  return text.trim() ? JSON.parse(text) : {};
}

async function verifyGitHubAuth() {
  assertSafeRepoSlug(CONFIG.repoSlug);
  assertSafeBranch(CONFIG.branch);
  if (CONFIG.authMode === 'gh_cli' && (await hasBinary('gh'))) {
    await runGh(['auth', 'status']);
    log('INFO', 'Verified private GitHub access via gh auth login.');
    return;
  }
  if (!(process.env.GITHUB_TOKEN || '').trim()) {
    throw new Error('Not authenticated: run "gh auth login" or set GITHUB_TOKEN in .env.');
  }
  await ghApi(\`/repos/\${CONFIG.repoSlug}\`);
  log('INFO', 'Verified GitHub API access via GITHUB_TOKEN.');
}

async function triggerWorkflowRun() {
  log('INFO', \`Triggering \${CONFIG.workflowFile} on \${CONFIG.repoSlug} (\${CONFIG.branch})...\`);
  if (CONFIG.authMode === 'gh_cli' && (await hasBinary('gh'))) {
    await runGh([
      'workflow',
      'run',
      CONFIG.workflowFile,
      '--repo',
      CONFIG.repoSlug,
      '--ref',
      CONFIG.branch,
    ]);
  } else {
    await ghApi(
      \`/repos/\${CONFIG.repoSlug}/actions/workflows/\${encodeURIComponent(CONFIG.workflowFile)}/dispatches\`,
      { method: 'POST', body: { ref: CONFIG.branch } },
    );
  }
  await new Promise((r) => setTimeout(r, 4000));
  const latest = await fetchLatestRun();
  await sendAlert(\`Triggered \${CONFIG.workflowFile} on \${CONFIG.repoSlug} (Run #\${latest?.run_number ?? 'pending'})\`);
  return latest;
}

async function fetchLatestRun() {
  const data = await ghApi(
    \`/repos/\${CONFIG.repoSlug}/actions/workflows/\${encodeURIComponent(CONFIG.workflowFile)}/runs?branch=\${encodeURIComponent(CONFIG.branch)}&per_page=5\`,
  );
  return (data.workflow_runs || [])[0] || null;
}

async function waitForRunCompletion(runId) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < CONFIG.maxWaitMs) {
    const run = await ghApi(\`/repos/\${CONFIG.repoSlug}/actions/runs/\${runId}\`);
    const elapsedMin = Math.round((Date.now() - startedAt) / 60000);
    log('INFO', \`Run #\${run.run_number} status=\${run.status} conclusion=\${run.conclusion || 'running'} (waited \${elapsedMin}m)\`);
    if (run.status === 'completed') return run;
    await new Promise((r) => setTimeout(r, CONFIG.pollIntervalMs));
  }
  throw new Error(\`Timed out waiting for GitHub Actions run \${runId} after 3 hours.\`);
}

async function captureFailedLogs(runId) {
  if (CONFIG.authMode === 'gh_cli' && (await hasBinary('gh'))) {
    try {
      const out = await runGh(['run', 'view', String(runId), '--repo', CONFIG.repoSlug, '--log-failed']);
      if (out) return out.slice(-50_000);
    } catch {
      // Fallback to REST job log summary
    }
  }
  const jobsData = await ghApi(\`/repos/\${CONFIG.repoSlug}/actions/runs/\${runId}/jobs?per_page=30\`);
  const failedJobs = (jobsData.jobs || []).filter((j) => j.conclusion === 'failure');
  return failedJobs
    .map((j) => {
      const failedSteps = (j.steps || []).filter((s) => s.conclusion === 'failure').map((s) => s.name);
      return \`Job FAILED: \${j.name}\\nFailed Steps: \${failedSteps.join(', ') || 'unknown'}\`;
    })
    .join('\\n\\n');
}

function looksFlakyOnly(logText) {
  const hasTransient = /(502|503|504|ECONNRESET|ETIMEDOUT|Timeout \\d+ms exceeded|rate limit)/i.test(logText);
  const hasDeterministic = /(AssertionError|TypeError|SyntaxError|Expected:|strict mode violation|locator\\()/i.test(logText);
  return hasTransient && !hasDeterministic;
}

async function detectRepairEngine() {
  if (CONFIG.engine !== 'auto') return CONFIG.engine;
  if (await hasBinary('claude')) return 'claude_cli';
  if ((process.env.ANTHROPIC_API_KEY || '').trim()) return 'claude_api';
  if (await hasBinary('antigravity')) return 'antigravity_cli';
  if (await hasBinary('gemini')) return 'gemini_cli';
  if ((process.env.GEMINI_API_KEY || '').trim()) return 'gemini_api';
  if ((process.env.OPENAI_API_KEY || '').trim()) return 'openai';
  if ((process.env.OPENROUTER_API_KEY || '').trim()) return 'openrouter';
  if ((process.env.GROQ_API_KEY || '').trim()) return 'groq';
  return 'local_llm';
}

async function ensureLocalClone() {
  const exists = await fs.access(path.join(CONFIG.workspaceDir, '.git')).then(() => true).catch(() => false);
  if (!exists) {
    await fs.mkdir(path.dirname(CONFIG.workspaceDir), { recursive: true });
    if (CONFIG.authMode === 'gh_cli' && (await hasBinary('gh'))) {
      await runGh(['repo', 'clone', CONFIG.repoSlug, CONFIG.workspaceDir]);
    } else {
      await execFileAsync('git', ['clone', \`https://github.com/\${CONFIG.repoSlug}.git\`, CONFIG.workspaceDir], {
        timeout: 180_000,
      });
    }
  }
  await execFileAsync('git', ['fetch', 'origin', CONFIG.branch], { cwd: CONFIG.workspaceDir });
  await execFileAsync('git', ['checkout', CONFIG.branch], { cwd: CONFIG.workspaceDir });
  await execFileAsync('git', ['reset', '--hard', \`origin/\${CONFIG.branch}\`], { cwd: CONFIG.workspaceDir });
}

async function dispatchRepair(run, failedLogs) {
  const engine = await detectRepairEngine();
  const branchName = \`ci-autofix/run-\${run.run_number}\`;
  log('INFO', \`Dispatching failures for run #\${run.run_number} to engine: \${engine}\`);

  const prompt = [
    \`Fix the failing CI test cases for \${CONFIG.repoSlug} (branch \${CONFIG.branch}, run #\${run.run_number}).\`,
    'Rules: Apply minimal, production-safe fixes only. Never weaken assertions to hide real bugs. Never modify .github/workflows/.',
    '',
    'Captured Failure Logs:',
    failedLogs.slice(0, 24_000),
  ].join('\\n');

  await ensureLocalClone();
  await execFileAsync('git', ['checkout', '-B', branchName], { cwd: CONFIG.workspaceDir });

  if (engine === 'claude_cli' || (engine === 'claude' && (await hasBinary('claude')))) {
    log('INFO', 'Invoking system Claude Code CLI inside cloned repository...');
    await execFileAsync('claude', ['-p', prompt], {
      cwd: CONFIG.workspaceDir,
      timeout: 600_000,
      maxBuffer: 8 * 1024 * 1024,
    });
  } else if (engine === 'antigravity_cli' || engine === 'gemini_cli') {
    const bin = engine === 'antigravity_cli' ? 'antigravity' : 'gemini';
    log('INFO', \`Invoking system \${bin} CLI inside cloned repository...\`);
    await execFileAsync(bin, ['-p', prompt], {
      cwd: CONFIG.workspaceDir,
      timeout: 600_000,
      maxBuffer: 8 * 1024 * 1024,
    });
  } else {
    // Cloud API or Local Ollama/LM Studio diagnosis + patch proposal
    const diagnosis = await callLlmRepairApi(engine, prompt);
    const reportPath = path.join(CONFIG.workspaceDir, \`ci-autofix-report-run-\${run.run_number}.md\`);
    await fs.writeFile(reportPath, \`# CI Autopilot Diagnosis — Run #\${run.run_number}\\n\\n\${diagnosis}\\n\`, 'utf8');
  }

  // Check if files changed & open Draft PR safely
  const { stdout: statusOut } = await execFileAsync('git', ['status', '--porcelain'], { cwd: CONFIG.workspaceDir });
  if (!statusOut.trim()) {
    await sendAlert(\`Run #\${run.run_number} analyzed by \${engine}, but no automatic code diff was produced. Escalated for review.\`);
    return;
  }

  // Block accidental workflow file edits
  const changedFiles = statusOut
    .split('\\n')
    .map((line) => line.slice(3).trim())
    .filter(Boolean);
  for (const file of changedFiles) {
    if (/^\\.github\\/workflows\\//i.test(file) || file.includes('..')) {
      await execFileAsync('git', ['checkout', '--', file], { cwd: CONFIG.workspaceDir });
    }
  }

  await execFileAsync('git', ['add', '-A'], { cwd: CONFIG.workspaceDir });
  await execFileAsync(
    'git',
    ['commit', '-m', \`fix(ci): auto-heal run #\${run.run_number} [ci-autofix]\`],
    { cwd: CONFIG.workspaceDir },
  );

  if (CONFIG.deliveryMode === 'diagnose_only') {
    await sendAlert(\`Run #\${run.run_number} diagnosed locally on branch \${branchName} (diagnose_only mode).\`);
    return;
  }

  await execFileAsync('git', ['push', '-u', 'origin', branchName, '--force-with-lease'], {
    cwd: CONFIG.workspaceDir,
  });

  if (CONFIG.deliveryMode === 'draft_pr') {
    let prUrl = '';
    if (CONFIG.authMode === 'gh_cli' && (await hasBinary('gh'))) {
      prUrl = await runGh(
        [
          'pr',
          'create',
          '--repo',
          CONFIG.repoSlug,
          '--draft',
          '--base',
          CONFIG.branch,
          '--head',
          branchName,
          '--title',
          \`fix(ci): Auto-heal run #\${run.run_number}\`,
          '--body',
          \`Automated repair generated by CI Autopilot (\${engine}) for failed GitHub Actions run #\${run.run_number}.\`,
        ],
        CONFIG.workspaceDir,
      );
    } else {
      const pr = await ghApi(\`/repos/\${CONFIG.repoSlug}/pulls\`, {
        method: 'POST',
        body: {
          title: \`fix(ci): Auto-heal run #\${run.run_number}\`,
          head: branchName,
          base: CONFIG.branch,
          draft: true,
          body: \`Automated repair generated by CI Autopilot (\${engine}) for failed run #\${run.run_number}.\`,
        },
      });
      prUrl = pr.html_url || '';
    }
    log('INFO', \`Opened Draft PR: \${prUrl}\`);
    await sendAlert(\`Draft PR opened for \${CONFIG.repoSlug} run #\${run.run_number} (\${engine}): \${prUrl}\`);
  }
}

async function callLlmRepairApi(engine, prompt) {
  if (engine === 'claude_api' || engine === 'claude') {
    const key = (process.env.ANTHROPIC_API_KEY || '').trim();
    if (!key) throw new Error('ANTHROPIC_API_KEY not set.');
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: CONFIG.modelName.startsWith('claude') ? CONFIG.modelName : 'claude-sonnet-4-20250514',
        max_tokens: 4096,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    const data = await res.json();
    return data?.content?.[0]?.text || JSON.stringify(data);
  }

  const endpointMap = {
    openai: { url: 'https://api.openai.com/v1/chat/completions', key: process.env.OPENAI_API_KEY, model: 'gpt-4.1' },
    openrouter: { url: 'https://openrouter.ai/api/v1/chat/completions', key: process.env.OPENROUTER_API_KEY, model: 'anthropic/claude-sonnet-4' },
    groq: { url: 'https://api.groq.com/openai/v1/chat/completions', key: process.env.GROQ_API_KEY, model: 'llama-3.3-70b-versatile' },
    local_llm: {
      url: CONFIG.localLlmBaseUrl.endsWith('/chat/completions')
        ? CONFIG.localLlmBaseUrl
        : \`\${CONFIG.localLlmBaseUrl.replace(/\\/+$/, '')}/chat/completions\`,
      key: process.env.LOCAL_LLM_API_KEY || '',
      model: CONFIG.modelName || 'qwen2.5-coder:14b',
    },
  };
  const target = endpointMap[engine] || endpointMap.local_llm;
  const headers = { 'Content-Type': 'application/json' };
  if (target.key) headers.Authorization = \`Bearer \${target.key.trim()}\`;
  const res = await fetch(target.url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: target.model,
      messages: [
        { role: 'system', content: 'You are an expert QA and software engineer. Provide exact root cause and unified diffs.' },
        { role: 'user', content: prompt },
      ],
    }),
  });
  const data = await res.json();
  return data?.choices?.[0]?.message?.content || JSON.stringify(data);
}

async function sendAlert(text) {
  log('ALERT', text);
  if (!CONFIG.notifyWebhookUrl) return;
  let parsedUrl;
  try {
    parsedUrl = new URL(CONFIG.notifyWebhookUrl);
  } catch {
    return;
  }
  if (parsedUrl.protocol !== 'https:') return;
  await fetch(parsedUrl.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: \`[CI Autopilot] \${text}\` }),
  }).catch(() => {});
}

async function processRun(run, flakyRetriesLeft = CONFIG.maxFlakyRetries) {
  if (!run) {
    log('WARN', 'No workflow run found yet.');
    return;
  }
  if (isAutoFixLoopBranch(run.head_branch || '', run.head_commit?.message || '')) {
    log('INFO', \`Skipping auto-fix branch \${run.head_branch} (loop prevention).\`);
    return;
  }
  const finalRun = run.status === 'completed' ? run : await waitForRunCompletion(run.id);
  if (finalRun.conclusion === 'success') {
    await sendAlert(\`PASSED GREEN: \${CONFIG.repoSlug} run #\${finalRun.run_number} (\${finalRun.html_url || ''})\`);
    return;
  }

  const failedLogs = await captureFailedLogs(finalRun.id);
  if (looksFlakyOnly(failedLogs) && flakyRetriesLeft > 0) {
    log('INFO', \`Detected transient flaky failure on #\${finalRun.run_number}. Retrying failed jobs once...\`);
    if (CONFIG.authMode === 'gh_cli' && (await hasBinary('gh'))) {
      await runGh(['run', 'rerun', String(finalRun.id), '--repo', CONFIG.repoSlug, '--failed']);
    } else {
      await ghApi(\`/repos/\${CONFIG.repoSlug}/actions/runs/\${finalRun.id}/rerun-failed-jobs\`, { method: 'POST' });
    }
    await new Promise((r) => setTimeout(r, 8000));
    const retried = await waitForRunCompletion(finalRun.id);
    return processRun(retried, flakyRetriesLeft - 1);
  }

  await dispatchRepair(finalRun, failedLogs);
}

async function main() {
  const args = new Set(process.argv.slice(2));
  await verifyGitHubAuth();

  if (args.has('--trigger')) {
    const run = await triggerWorkflowRun();
    await processRun(run);
    return;
  }

  if (args.has('--daemon')) {
    log('INFO', \`CI Autopilot 24/7 daemon active for \${CONFIG.repoSlug}. Polling every \${CONFIG.pollIntervalMs / 1000}s...\`);
    const seenIds = new Set();
    while (true) {
      try {
        const latest = await fetchLatestRun();
        if (latest && !seenIds.has(latest.id)) {
          seenIds.add(latest.id);
          await processRun(latest);
        }
      } catch (err) {
        log('ERROR', err instanceof Error ? err.message : String(err));
      }
      await new Promise((r) => setTimeout(r, CONFIG.pollIntervalMs));
    }
  }

  const latest = await fetchLatestRun();
  await processRun(latest);
}

main().catch((err) => {
  log('FATAL', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
`;
}

export function buildStandaloneCiAppBundle(
  options: StandaloneRunnerOptions,
): GeneratedStandaloneFile[] {
  const cleanRepo = sanitizeCiRepo(options.repo, options.repo.notifyEmail);
  const slugParsed = parseGitHubRepoSlug(cleanRepo.repoSlug);
  const safeSlug = slugParsed.ok ? slugParsed.slug : 'your-org/your-repo';
  const wfCheck = validateWorkflowFilename(cleanRepo.workflowFile);
  const safeWorkflow = wfCheck.ok ? wfCheck.filename : 'e2e-regression.yml';
  const brCheck = validateBranchName(cleanRepo.defaultBranch);
  const safeBranch = brCheck.ok ? brCheck.branch : 'main';
  const safeCron = sanitizeCronExpression(options.scheduleCron);
  const pollSec = sanitizePollInterval(options.pollIntervalSec);

  const files: GeneratedStandaloneFile[] = [
    {
      filename: 'ci-autopilot-agent.mjs',
      language: 'javascript',
      description:
        'Zero-dependency Node.js 20+ independent agent supporting gh auth login (private repos), 2-hour run polling, flaky retries, Claude/Antigravity/Local LLM repair, Draft PRs, and alerts.',
      content: buildStandaloneAgentScript(options),
    },
    {
      filename: 'package.json',
      language: 'json',
      description: 'Independent package scripts to run one-off triggers, watch active runs, or launch the 24/7 daemon.',
      content: JSON.stringify(
        {
          name: 'ci-autopilot-standalone',
          version: '1.0.0',
          private: true,
          type: 'module',
          description: `Independent 24/7 GitHub Actions self-healing agent for ${safeSlug}`,
          engines: { node: '>=20.0.0' },
          scripts: {
            trigger: 'node ci-autopilot-agent.mjs --trigger',
            watch: 'node ci-autopilot-agent.mjs --watch',
            daemon: 'node ci-autopilot-agent.mjs --daemon',
          },
        },
        null,
        2,
      ),
    },
    {
      filename: '.env.example',
      language: 'dotenv',
      description: 'Environment template (copy to .env — never commit real tokens or API keys).',
      content: [
        `CI_REPO_SLUG=${safeSlug}`,
        `CI_WORKFLOW_FILE=${safeWorkflow}`,
        `CI_BRANCH=${safeBranch}`,
        `CI_GITHUB_AUTH_MODE=${options.authMode}`,
        `CI_REPAIR_ENGINE=${cleanRepo.engine}`,
        `CI_MODEL_NAME=${cleanRepo.modelName}`,
        `CI_DELIVERY_MODE=${cleanRepo.deliveryMode}`,
        `CI_POLL_INTERVAL_SEC=${pollSec}`,
        `CI_MAX_FLAKY_RETRIES=${cleanRepo.maxFlakyRetries}`,
        `CI_NOTIFY_EMAIL=${cleanRepo.notifyEmail}`,
        'CI_ALERT_WEBHOOK_URL=',
        '',
        '# GitHub token (only needed if CI_GITHUB_AUTH_MODE=github_token instead of "gh auth login")',
        'GITHUB_TOKEN=',
        '',
        '# AI Repair Engine secrets (configure any one, or install system claude / gemini / antigravity CLI)',
        'ANTHROPIC_API_KEY=',
        'GEMINI_API_KEY=',
        'OPENAI_API_KEY=',
        'OPENROUTER_API_KEY=',
        'GROQ_API_KEY=',
        '',
        '# Local LLM endpoint (Ollama / LM Studio / vLLM)',
        'LOCAL_LLM_BASE_URL=http://127.0.0.1:11434/v1',
        'LOCAL_LLM_API_KEY=',
      ].join('\n'),
    },
    {
      filename: 'start-windows.cmd',
      language: 'batch',
      description: 'One-click Windows launcher that checks gh auth login and starts the 24/7 CI Autopilot daemon.',
      content: [
        '@echo off',
        'setlocal',
        'title CI Autopilot — Standalone Agent',
        'echo ======================================================',
        `echo   CI Autopilot Standalone Agent (${safeSlug})`,
        'echo ======================================================',
        'where node >nul 2>nul || (echo ERROR: Install Node.js 20+ first. & pause & exit /b 1)',
        ...(options.authMode === 'gh_cli'
          ? [
              'where gh >nul 2>nul && gh auth status >nul 2>nul || (',
              '  echo GitHub CLI not logged in. Starting private-repo login...',
              '  gh auth login',
              ')',
            ]
          : []),
        'echo Starting CI Autopilot 24/7 monitor...',
        'node ci-autopilot-agent.mjs --daemon',
        'pause',
      ].join('\r\n'),
    },
  ];

  if (options.includeDocker) {
    files.push(
      {
        filename: 'Dockerfile',
        language: 'dockerfile',
        description: 'Sleep-proof always-on container image with Node 22, git, and GitHub CLI (gh) pre-installed.',
        content: [
          'FROM node:22-bookworm-slim',
          '',
          'RUN apt-get update && apt-get install -y --no-install-recommends \\',
          '    git ca-certificates curl gh \\',
          '    && rm -rf /var/lib/apt/lists/*',
          '',
          'WORKDIR /app',
          'COPY package.json ci-autopilot-agent.mjs ./',
          '',
          'USER node',
          'CMD ["node", "ci-autopilot-agent.mjs", "--daemon"]',
        ].join('\n'),
      },
      {
        filename: 'docker-compose.yml',
        language: 'yaml',
        description: 'Run 24/7 on a dedicated Linux server, cloud VM, or NAS with automatic restart.',
        content: [
          'services:',
          '  ci-autopilot:',
          '    build: .',
          '    container_name: ci-autopilot-agent',
          '    restart: unless-stopped',
          '    env_file:',
          '      - .env',
          '    volumes:',
          '      - ./workspace-repo:/app/workspace-repo',
          '      - ~/.config/gh:/home/node/.config/gh:ro',
        ].join('\n'),
      },
    );
  }

  files.push({
    filename: 'README.md',
    language: 'markdown',
    description: 'Step-by-step quickstart for private repos using gh auth login, Docker, or systemd.',
    content: [
      `# CI Autopilot — Standalone Agent (${safeSlug})`,
      '',
      'Run CI Autopilot completely independently on your dedicated server, cloud VM, Docker host, or workstation.',
      '',
      '## 1. Authenticate Private Repo Access',
      options.authMode === 'gh_cli'
        ? '```bash\ngh auth login\ngh auth status\n```'
        : 'Copy `.env.example` to `.env` and set `GITHUB_TOKEN` (Fine-Grained PAT with Actions, Contents, and Pull Requests read/write scoped to this repo).',
      '',
      '## 2. Configure Repair Engine',
      '- **System CLI (Recommended):** Install `claude` (Claude Code CLI) or `gemini` / `antigravity` CLI on the host; CI Autopilot auto-detects them.',
      '- **Local LLM:** Start Ollama (`ollama serve`) and set `LOCAL_LLM_BASE_URL=http://127.0.0.1:11434/v1`.',
      '- **Cloud API Keys:** Set `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, or `GROQ_API_KEY` in `.env`.',
      '',
      '## 3. Run 24/7 (Even When Your Laptop Sleeps)',
      '```bash',
      '# Trigger now, wait through the 1.5–2h suite, retry flakes, and auto-open Draft PRs',
      'npm run trigger',
      '',
      '# Or run continuously in Docker / dedicated server',
      'docker compose up -d --build',
      '```',
      '',
      `Suggested server crontab for nightly scheduled runs: \`${safeCron} cd /opt/ci-autopilot && npm run trigger >> autopilot.log 2>&1\``,
    ].join('\n'),
  });

  return files;
}
