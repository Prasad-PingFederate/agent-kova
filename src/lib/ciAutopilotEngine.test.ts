import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCompanionHealerWorkflowYaml,
  buildSimulatedCiFailureRun,
  buildSimulatedFixAttempt,
  buildStatusEmailSummary,
  classifyCiFailures,
  computeCiAutopilotKpis,
  parseCiFailureLogs,
  parseGitHubRepoSlug,
  pickBestAvailableCiEngine,
  SAMPLE_CI_FAILED_LOG,
  sanitizeCiRepo,
  shouldIgnoreAutoFixLoop,
  validateBranchName,
  validateWorkflowFilename,
} from './ciAutopilotEngine';

test('parseGitHubRepoSlug validates owner/repo and full GitHub URLs while rejecting unsafe inputs', () => {
  const plain = parseGitHubRepoSlug('your-org/web-app');
  assert.equal(plain.ok, true);
  if (plain.ok) {
    assert.equal(plain.owner, 'your-org');
    assert.equal(plain.repo, 'web-app');
    assert.equal(plain.slug, 'your-org/web-app');
  }

  const fromUrl = parseGitHubRepoSlug('https://github.com/your-org/web-app.git/');
  assert.equal(fromUrl.ok, true);
  if (fromUrl.ok) assert.equal(fromUrl.slug, 'your-org/web-app');

  assert.equal(parseGitHubRepoSlug('https://evil.example/org/repo').ok, false);
  assert.equal(parseGitHubRepoSlug('../etc/passwd').ok, false);
  assert.equal(parseGitHubRepoSlug('just-one-segment').ok, false);
});

test('validateWorkflowFilename and validateBranchName reject path traversal and unsafe refs', () => {
  const wf = validateWorkflowFilename('.github/workflows/e2e-regression.yml');
  assert.equal(wf.ok, true);
  if (wf.ok) assert.equal(wf.filename, 'e2e-regression.yml');

  assert.equal(validateWorkflowFilename('../../secrets.yml').ok, false);
  assert.equal(validateWorkflowFilename('script.sh').ok, false);

  assert.equal(validateBranchName('release/app-v2').ok, true);
  assert.equal(validateBranchName('main..HEAD').ok, false);
  assert.equal(validateBranchName('-bad-flag').ok, false);
});

test('shouldIgnoreAutoFixLoop blocks recursive healing on auto-fix branches, markers, and capped attempts', () => {
  assert.equal(shouldIgnoreAutoFixLoop({ branch: 'ci-autofix/run-418' }).ignore, true);
  assert.equal(shouldIgnoreAutoFixLoop({ branch: 'kova-autofix/run-418' }).ignore, true);
  assert.equal(
    shouldIgnoreAutoFixLoop({ branch: 'main', commitMessage: 'fix: test [ci-autofix]' }).ignore,
    true,
  );
  assert.equal(
    shouldIgnoreAutoFixLoop({ branch: 'main', attemptsUsed: 2, maxAttempts: 2 }).ignore,
    true,
  );
  assert.equal(
    shouldIgnoreAutoFixLoop({ branch: 'main', commitMessage: 'feat: checkout flow', attemptsUsed: 0, maxAttempts: 2 }).ignore,
    false,
  );
});

test('parseCiFailureLogs parses Playwright, Jest/Vitest, Pytest, JUnit XML, and GitHub annotations', () => {
  const sampleFailures = parseCiFailureLogs(SAMPLE_CI_FAILED_LOG);
  assert.equal(sampleFailures.length, 3);
  assert.equal(sampleFailures[0].framework, 'playwright');
  assert.equal(sampleFailures[0].category, 'ui_selector');
  assert.equal(sampleFailures[1].category, 'flaky_timeout');
  assert.equal(sampleFailures[2].framework, 'jest_vitest');
  assert.equal(sampleFailures[2].category, 'api_contract');

  const junitAndPytest = `
    <testcase classname="com.example.OrderIT" name="testCancellationPolicy">
      <failure message="NoSuchElementException: cancel button missing">stack trace here</failure>
    </testcase>
    FAILED tests/test_invoice.py::test_tax_rounding - AssertionError: 100 != 101
    ::error file=src/api/client.ts,line=19::401 Unauthorized: missing staging API token
  `;
  const multi = parseCiFailureLogs(junitAndPytest);
  assert.equal(multi.length, 3);
  assert.equal(multi[0].framework, 'junit_selenium');
  assert.equal(multi[0].category, 'ui_selector');
  assert.equal(multi[1].framework, 'pytest');
  assert.equal(multi[2].framework, 'github_annotation');
  assert.equal(multi[2].category, 'env_infra');
});

test('classifyCiFailures prioritizes flaky retry when all failures are transient timeouts', () => {
  const flakyOnly = parseCiFailureLogs(`
1) [chromium] › e2e/search.spec.ts:12:5 › Search › loads results
  TimeoutError: page.waitForResponse: Timeout 30000ms exceeded while waiting for navigation response (503 Service Unavailable)
`);
  const retryDecision = classifyCiFailures(flakyOnly, { flakyRetriesUsed: 0, maxFlakyRetries: 1 });
  assert.equal(retryDecision.recommendedAction, 'retry_flaky');

  const afterRetry = classifyCiFailures(flakyOnly, { flakyRetriesUsed: 1, maxFlakyRetries: 1 });
  assert.equal(afterRetry.recommendedAction, 'ai_fix');

  const infraOnly = parseCiFailureLogs(
    '::error file=deploy.ts,line=4::401 Unauthorized: expired token for staging database',
  );
  const escalateDecision = classifyCiFailures(infraOnly);
  assert.equal(escalateDecision.recommendedAction, 'escalate_human');
});

test('buildCompanionHealerWorkflowYaml generates loop-safe YAML for Claude, Antigravity, and Local LLM', () => {
  const baseRepo = sanitizeCiRepo({
    repoSlug: 'acme-corp/web-app',
    workflowName: 'Nightly E2E Suite',
    workflowFile: 'nightly.yml',
    engine: 'claude',
    modelName: 'claude-sonnet-4-20250514',
  });
  const claudeYaml = buildCompanionHealerWorkflowYaml(
    baseRepo,
    'https://www.agentkova.com/api/ci-autopilot/webhook/github',
  );
  assert.match(claudeYaml, /workflow_run:/);
  assert.match(claudeYaml, /!startsWith\(github\.event\.workflow_run\.head_branch, 'ci-autofix\/'\)/);
  assert.match(claudeYaml, /X-CI-Autopilot-Signature-256/);
  assert.match(claudeYaml, /@anthropic-ai\/claude-code/);

  const localYaml = buildCompanionHealerWorkflowYaml(
    { ...baseRepo, engine: 'local_llm', modelName: 'qwen2.5-coder:14b' },
    'https://www.agentkova.com/api/ci-autopilot/webhook/github',
  );
  assert.match(localYaml, /runs-on: \[self-hosted, linux\]/);
  assert.match(localYaml, /qwen2\.5-coder:14b/);
});

test('CI failure simulator, email status builder, and KPI computation produce consistent outputs', () => {
  const repo = sanitizeCiRepo({ repoSlug: 'acme-corp/web-app', notifyEmail: 'qa@example.com' });
  const run = buildSimulatedCiFailureRun(repo, 418);
  assert.equal(run.failures.length, 3);
  assert.equal(run.durationSec, 6480);

  const fix = buildSimulatedFixAttempt(run, 'local_llm', 'qwen2.5-coder:14b');
  assert.equal(fix.patchedFiles.length, 2);
  assert.equal(fix.proofSteps.length, 5);

  const healedRun = { ...run, status: 'pr_opened' as const, fixAttempt: fix };
  const mail = buildStatusEmailSummary(healedRun, 'pr_opened');
  assert.match(mail.subject, /acme-corp\/web-app #418/);
  assert.match(mail.body, /Draft PR:/);

  const kpis = computeCiAutopilotKpis([healedRun]);
  assert.equal(kpis.autoHealedCount, 1);
  assert.equal(kpis.openFixPrs, 1);
  assert.equal(kpis.passRatePct, 100);
});

test('pickBestAvailableCiEngine prioritizes system Claude CLI / API, Antigravity, Local LLM, then external APIs', () => {
  const cli = pickBestAvailableCiEngine({
    claudeApi: false,
    claudeCli: true,
    antigravity: true,
    localLlm: true,
    openai: true,
    openrouter: false,
    groq: false,
  });
  assert.equal(cli?.engine, 'claude');

  const ag = pickBestAvailableCiEngine({
    claudeApi: false,
    claudeCli: false,
    antigravity: true,
    localLlm: true,
    openai: true,
    openrouter: false,
    groq: false,
  });
  assert.equal(ag?.engine, 'antigravity');

  const local = pickBestAvailableCiEngine({
    claudeApi: false,
    claudeCli: false,
    antigravity: false,
    localLlm: true,
    openai: true,
    openrouter: false,
    groq: false,
  });
  assert.equal(local?.engine, 'local_llm');

  const none = pickBestAvailableCiEngine({
    claudeApi: false,
    claudeCli: false,
    antigravity: false,
    localLlm: false,
    openai: false,
    openrouter: false,
    groq: false,
  });
  assert.equal(none, null);
});
