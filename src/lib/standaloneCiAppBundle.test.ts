import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeCiRepo } from './ciAutopilotEngine';
import {
  buildStandaloneAgentScript,
  buildStandaloneCiAppBundle,
} from './standaloneCiAppBundle';

test('buildStandaloneAgentScript supports gh auth login for private repos and avoids unsafe shell execution', () => {
  const repo = sanitizeCiRepo({
    repoSlug: 'office-org/b4igo',
    defaultBranch: 'main',
    workflowFile: 'e2e-regression.yml',
    engine: 'auto',
    notifyEmail: 'qa@b4igo.example',
  });

  const script = buildStandaloneAgentScript({
    repo,
    authMode: 'gh_cli',
    pollIntervalSec: 45,
    scheduleCron: '0 23 * * *',
    includeDocker: true,
  });

  // Uses safe execFile, never shell exec()
  assert.match(script, /execFileAsync\('gh'/);
  assert.match(script, /gh auth login/);
  assert.equal(/\bexec\s*\(/.test(script), false);

  // Supports auto-detection of claude, antigravity, gemini, and local LLM
  assert.match(script, /hasBinary\('claude'\)/);
  assert.match(script, /hasBinary\('antigravity'\)/);
  assert.match(script, /hasBinary\('gemini'\)/);
  assert.match(script, /LOCAL_LLM_BASE_URL/);

  // Includes loop-prevention and workflow file tamper guard
  assert.match(script, /kova-autofix\//);
  assert.match(script, /\.github\\\/workflows\\\//);

  // Never embeds hardcoded API keys
  assert.equal(/sk-ant-|AIzaSy|ghp_/.test(script), false);
});

test('buildStandaloneCiAppBundle emits complete independent package including Docker and Windows launcher', () => {
  const repo = sanitizeCiRepo({
    repoSlug: 'office-org/b4igo',
    engine: 'claude',
  });

  const files = buildStandaloneCiAppBundle({
    repo,
    authMode: 'gh_cli',
    pollIntervalSec: 60,
    scheduleCron: '0 22 * * *',
    includeDocker: true,
  });

  const names = files.map((f) => f.filename);
  assert.deepEqual(names, [
    'ci-autopilot-agent.mjs',
    'package.json',
    '.env.example',
    'start-windows.cmd',
    'Dockerfile',
    'docker-compose.yml',
    'README.md',
  ]);

  const pkg = JSON.parse(files.find((f) => f.filename === 'package.json')!.content);
  assert.equal(pkg.name, 'ci-autopilot-standalone');
  assert.equal(pkg.type, 'module');

  const envFile = files.find((f) => f.filename === '.env.example')!.content;
  assert.match(envFile, /^GITHUB_TOKEN=$/m);
  assert.match(envFile, /^ANTHROPIC_API_KEY=$/m);
  assert.match(envFile, /^CI_GITHUB_AUTH_MODE=gh_cli$/m);
});
