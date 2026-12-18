import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { createApiApp } from './app.ts';
import { runCodeAgent } from './codeAgentRunner.ts';
import {
  GITHUB_SESSION_COOKIE,
  parseCookies,
  sealGitHubSessionCookieValue,
  selectGitHubFilesForImport,
  unsealGitHubSessionCookieValue,
} from './githubService.ts';
import { normalizeOpenRouterCatalogPayload } from './openRouterService.ts';
import { resetBudgetUsage, updateBudgetSettings } from './budgetGuard.ts';
import { parseGitignoreRules } from '../src/lib/codeFileTree.ts';

function backupBudgetFile(): string | null {
  const p = path.resolve(process.cwd(), '.kova-budget.json');
  try {
    return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
  } catch {
    return null;
  }
}

function restoreBudgetFile(snapshot: string | null): void {
  const p = path.resolve(process.cwd(), '.kova-budget.json');
  if (snapshot !== null) {
    fs.writeFileSync(p, snapshot, 'utf8');
  } else {
    resetBudgetUsage();
    updateBudgetSettings({ openrouterMaxUsd: 5, hardStopEnabled: true });
  }
}

test('normalizeOpenRouterCatalogPayload ranks Ergo, openrouter/free, and rejects paid-per-request as free', () => {
  const catalog = normalizeOpenRouterCatalogPayload({
    data: [
      {
        id: 'google/lyria-4',
        name: 'Google Lyria 4',
        context_length: 1_048_576,
        pricing: { prompt: '0', completion: '0', request: '0.1' },
        supported_parameters: ['max_tokens'],
      },
      {
        id: 'openrouter/free',
        name: 'Free Models Router',
        context_length: 200_000,
        pricing: { prompt: '0', completion: '0' },
        supported_parameters: ['tools', 'reasoning'],
      },
      {
        id: 'amazon/ergo-1.0',
        name: 'Amazon Ergo',
        context_length: 1_048_576,
        pricing: { prompt: '0.000001', completion: '0.000003' },
        supported_parameters: ['tools', 'reasoning'],
      },
      {
        id: 'z-ai/glm-5.3:free',
        name: 'GLM 5.3 Free',
        context_length: 1_048_576,
        pricing: { prompt: '0', completion: '0' },
        supported_parameters: ['tools', 'reasoning'],
      },
    ],
  });

  assert.equal(catalog[0].id, 'amazon/ergo-1.0');
  assert.equal(catalog[0].isFree, false);
  assert.equal(catalog[1].id, 'openrouter/free');
  assert.equal(catalog[1].isFree, true);
  assert.equal(catalog[1].supportsTools, true);

  const lyria = catalog.find((m) => m.id === 'google/lyria-4');
  assert.ok(lyria);
  assert.equal(lyria.isFree, false);

  const glm = catalog.find((m) => m.id === 'z-ai/glm-5.3:free');
  assert.ok(glm);
  assert.equal(glm.isFree, true);
});

test('GitHub OAuth session cookie encrypts with AES-256-GCM and rejects tampering', () => {
  const sealed = sealGitHubSessionCookieValue({
    token: 'gho_test_secret_token_value',
    source: 'oauth_cookie',
    user: { login: 'octocat', name: 'Octo Cat' },
    connectedAt: new Date().toISOString(),
  });
  assert.ok(!sealed.includes('gho_test_secret_token_value'));

  const decoded = unsealGitHubSessionCookieValue(sealed);
  assert.ok(decoded);
  assert.equal(decoded.token, 'gho_test_secret_token_value');
  assert.equal(decoded.user.login, 'octocat');

  const tampered = `${sealed.slice(0, -4)}XXXX`;
  assert.equal(unsealGitHubSessionCookieValue(tampered), null);

  const cookies = parseCookies(`${GITHUB_SESSION_COOKIE}=${encodeURIComponent(sealed)}; foo=bar`);
  assert.equal(cookies[GITHUB_SESSION_COOKIE], sealed);
  assert.equal(cookies.foo, 'bar');
});

test('selectGitHubFilesForImport filters secrets, node_modules, applies subdir, and caps cleanly', () => {
  const selected = selectGitHubFilesForImport([
    { path: 'apps/web/src/index.ts', type: 'blob', sha: '1', size: 200 },
    { path: 'apps/web/package.json', type: 'blob', sha: '2', size: 120 },
    { path: 'apps/web/.env', type: 'blob', sha: '3', size: 80 },
    { path: 'apps/web/node_modules/pkg/index.js', type: 'blob', sha: '4', size: 100 },
    { path: 'apps/other/README.md', type: 'blob', sha: '5', size: 100 },
  ], { subdir: 'apps/web', maxFiles: 64 });

  assert.equal(selected.selected.length, 2);
  assert.equal(selected.selected[0].projectPath, 'package.json');
  assert.equal(selected.selected[1].projectPath, 'src/index.ts');
  assert.equal(selected.truncated, false);
});

test('selectGitHubFilesForImport scopes root .gitignore to repoPath and subdirGitignoreRules to relativePath', () => {
  const rootRules = [
    ...parseGitignoreRules('/README.md\n/config/\n'),
  ];
  const subdirRules = parseGitignoreRules('local-notes.md\n');
  const selected = selectGitHubFilesForImport(
    [
      { path: 'README.md', type: 'blob', sha: '0', size: 100 },
      { path: 'apps/web/README.md', type: 'blob', sha: '1', size: 100 },
      { path: 'apps/web/config/app.json', type: 'blob', sha: '2', size: 100 },
      { path: 'apps/web/local-notes.md', type: 'blob', sha: '3', size: 100 },
      { path: 'apps/web/src/main.ts', type: 'blob', sha: '4', size: 100 },
    ],
    {
      subdir: 'apps/web',
      maxFiles: 64,
      gitignoreRules: rootRules,
      subdirGitignoreRules: subdirRules,
    },
  );

  const paths = selected.selected.map((f) => f.projectPath).sort();
  assert.deepEqual(paths, ['README.md', 'config/app.json', 'src/main.ts']);
});

test('runCodeAgent with OpenRouter amazon/ergo-1.0 writes code, verifies in sandbox, and enforces $5 cap', async () => {
  const budgetSnap = backupBudgetFile();
  resetBudgetUsage();
  updateBudgetSettings({ openrouterMaxUsd: 5, hardStopEnabled: true });

  const originalFetch = globalThis.fetch;
  let turnCounter = 0;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url.startsWith('https://openrouter.ai/api/v1/models')) {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'amazon/ergo-1.0',
              name: 'Amazon Ergo',
              context_length: 1_048_576,
              pricing: { prompt: '0.000001', completion: '0.000003' },
              supported_parameters: ['tools', 'reasoning'],
            },
            {
              id: 'openrouter/free',
              name: 'Free Models Router',
              context_length: 200_000,
              pricing: { prompt: '0', completion: '0' },
              supported_parameters: ['tools', 'reasoning'],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url === 'https://openrouter.ai/api/v1/chat/completions') {
      const reqBody = JSON.parse(String(init?.body || '{}')) as { model?: string };
      turnCounter += 1;

      if (turnCounter === 1) {
        return new Response(
          JSON.stringify({
            model: reqBody.model || 'amazon/ergo-1.0',
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'tc_write_1',
                      type: 'function',
                      function: {
                        name: 'code_write_file',
                        arguments: JSON.stringify({
                          path: 'src/sum.ts',
                          content: 'export function sum(a: number, b: number): number { return a + b; }\n',
                        }),
                      },
                    },
                    {
                      id: 'tc_write_2',
                      type: 'function',
                      function: {
                        name: 'code_write_file',
                        arguments: JSON.stringify({
                          path: 'src/sum.test.ts',
                          content:
                            "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { sum } from './sum.ts';\ntest('sum adds numbers', () => { assert.equal(sum(2, 3), 5); });\n",
                        }),
                      },
                    },
                  ],
                },
              },
            ],
            usage: { prompt_tokens: 1000, completion_tokens: 200, cost: 0.002 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (turnCounter === 2) {
        return new Response(
          JSON.stringify({
            model: reqBody.model || 'amazon/ergo-1.0',
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'tc_verify_1',
                      type: 'function',
                      function: { name: 'code_run_verify', arguments: '{}' },
                    },
                  ],
                },
              },
            ],
            usage: { prompt_tokens: 1200, completion_tokens: 80, cost: 0.001 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(
        JSON.stringify({
          model: reqBody.model || 'amazon/ergo-1.0',
          choices: [
            {
              message: {
                role: 'assistant',
                content: 'Implemented `src/sum.ts` with tests and verified passing.',
              },
            },
          ],
          usage: { prompt_tokens: 1400, completion_tokens: 60, cost: 5.5 }, // intentionally pushes total past $5 cap!
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return originalFetch(input as never, init);
  }) as typeof fetch;

  try {
    const result = await runCodeAgent(
      {
        projectName: 'SimProject',
        prompt: 'Create sum helper with unit test and verify it',
        files: [],
        history: [],
        mode: 'build',
        thinkingLevel: 'HIGH',
        webSearchMode: 'off',
        engine: 'openrouter',
        openrouterModel: 'amazon/ergo-1.0',
      },
      { openrouterApiKeyOverride: 'sk-or-test-sim' },
    );

    assert.equal(result.modelUsed, 'amazon/ergo-1.0');
    assert.ok(result.updatedFiles.some((f) => f.path === 'src/sum.ts'));
    assert.ok(result.updatedFiles.some((f) => f.path === 'src/sum.test.ts'));
    assert.equal(result.verifyResult?.testsPassed, true);

    // Next paid call must be strictly blocked at $5 cap
    await assert.rejects(
      () =>
        runCodeAgent(
          {
            projectName: 'SimProject',
            prompt: 'Another paid call',
            files: result.updatedFiles,
            history: [],
            mode: 'build',
            thinkingLevel: 'LOW',
            webSearchMode: 'off',
            engine: 'openrouter',
            openrouterModel: 'amazon/ergo-1.0',
          },
          { openrouterApiKeyOverride: 'sk-or-test-sim' },
        ),
      /BUDGET_LIMIT_REACHED/,
    );

    // openrouter/free must STILL run cleanly at $0 even while paid cap is locked!
    const freeResult = await runCodeAgent(
      {
        projectName: 'SimProject',
        prompt: 'Run free model check',
        files: result.updatedFiles,
        history: [],
        mode: 'plan',
        thinkingLevel: 'LOW',
        webSearchMode: 'off',
        engine: 'openrouter',
        openrouterModel: 'openrouter/free',
      },
      { openrouterApiKeyOverride: 'sk-or-test-sim' },
    );
    assert.equal(freeResult.modelUsed, 'openrouter/free');
  } finally {
    globalThis.fetch = originalFetch;
    restoreBudgetFile(budgetSnap);
  }
});

test('Express API server simulates OpenRouter catalog, $5 status, and GitHub Import/Push roundtrip', async () => {
  const originalFetch = globalThis.fetch;
  const pushedTrees: Array<Record<string, unknown>> = [];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    // Allow local Express requests directly to proceed if fetch hits localhost, wait: node fetch hits socket cleanly
    if (url.startsWith('http://127.0.0.1:')) {
      return originalFetch(input as never, init);
    }

    if (url.startsWith('https://openrouter.ai/api/v1/models')) {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'amazon/ergo-1.0',
              name: 'Amazon Ergo',
              context_length: 1_048_576,
              pricing: { prompt: '0.000001', completion: '0.000003' },
              supported_parameters: ['tools', 'reasoning'],
            },
            {
              id: 'openrouter/free',
              name: 'Free Models Router',
              context_length: 200_000,
              pricing: { prompt: '0', completion: '0' },
              supported_parameters: ['tools', 'reasoning'],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url === 'https://api.github.com/user') {
      return new Response(
        JSON.stringify({ login: 'prasad-test', name: 'Prasad', avatar_url: 'https://example.com/a.png' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.startsWith('https://api.github.com/user/repos')) {
      return new Response(
        JSON.stringify([
          {
            full_name: 'Prasad-PingFederate/agent-kova',
            name: 'agent-kova',
            default_branch: 'main',
            private: false,
            html_url: 'https://github.com/Prasad-PingFederate/agent-kova',
            owner: { login: 'Prasad-PingFederate' },
            permissions: { push: true },
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url === 'https://api.github.com/repos/Prasad-PingFederate/agent-kova') {
      return new Response(
        JSON.stringify({
          name: 'agent-kova',
          full_name: 'Prasad-PingFederate/agent-kova',
          default_branch: 'main',
          html_url: 'https://github.com/Prasad-PingFederate/agent-kova',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url === 'https://api.github.com/repos/Prasad-PingFederate/agent-kova/git/ref/heads/main') {
      return new Response(JSON.stringify({ object: { sha: 'commit_main_sha' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url === 'https://api.github.com/repos/Prasad-PingFederate/agent-kova/git/ref/heads/feat/kova-test') {
      return new Response(JSON.stringify({ message: 'Not Found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url === 'https://api.github.com/repos/Prasad-PingFederate/agent-kova/git/commits/commit_main_sha') {
      return new Response(JSON.stringify({ tree: { sha: 'tree_main_sha' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url === 'https://api.github.com/repos/Prasad-PingFederate/agent-kova/git/trees/tree_main_sha?recursive=1') {
      return new Response(
        JSON.stringify({
          tree: [{ path: 'README.md', type: 'blob', sha: 'blob_readme', size: 30 }],
          truncated: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url === 'https://api.github.com/repos/Prasad-PingFederate/agent-kova/git/blobs/blob_readme') {
      return new Response(
        JSON.stringify({
          encoding: 'base64',
          content: Buffer.from('# Agent Kova\n', 'utf8').toString('base64'),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url === 'https://api.github.com/repos/Prasad-PingFederate/agent-kova/git/blobs') {
      return new Response(JSON.stringify({ sha: 'new_blob_sha' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url === 'https://api.github.com/repos/Prasad-PingFederate/agent-kova/git/trees') {
      pushedTrees.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
      return new Response(JSON.stringify({ sha: 'new_tree_sha' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url === 'https://api.github.com/repos/Prasad-PingFederate/agent-kova/git/commits') {
      return new Response(JSON.stringify({ sha: 'new_commit_sha' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url === 'https://api.github.com/repos/Prasad-PingFederate/agent-kova/git/refs') {
      return new Response(JSON.stringify({ ref: 'refs/heads/feat/kova-test' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url === 'https://api.github.com/repos/Prasad-PingFederate/agent-kova/pulls') {
      return new Response(
        JSON.stringify({ html_url: 'https://github.com/Prasad-PingFederate/agent-kova/pull/99' }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return originalFetch(input as never, init);
  }) as typeof fetch;

  const app = createApiApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    const health = await (await fetch(`${base}/api/health`)).json() as Record<string, unknown>;
    assert.equal(health.status, 'ok');
    assert.equal('openrouterConfigured' in health, true);

    const modelsRes = await (await fetch(`${base}/api/openrouter/models?freeOnly=1`)).json() as {
      models: Array<{ id: string }>;
    };
    assert.ok(modelsRes.models.some((m) => m.id === 'openrouter/free'));

    // Connect GitHub PAT -> receive HttpOnly encrypted cookie
    const patRes = await fetch(`${base}/api/github/auth/pat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'ghp_sim_token' }),
    });
    assert.equal(patRes.status, 200);
    const setCookie = patRes.headers.get('set-cookie') || '';
    const cookiePair = setCookie.split(';')[0];
    assert.ok(cookiePair.startsWith(`${GITHUB_SESSION_COOKIE}=`));

    // List repos using encrypted HttpOnly cookie
    const reposRes = await (
      await fetch(`${base}/api/github/repos`, { headers: { Cookie: cookiePair } })
    ).json() as { repos: Array<{ fullName: string }> };
    assert.equal(reposRes.repos[0]?.fullName, 'Prasad-PingFederate/agent-kova');

    // Import repo -> verify README.md pulled
    const importRes = await (
      await fetch(`${base}/api/github/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
        body: JSON.stringify({ ownerRepo: 'Prasad-PingFederate/agent-kova', branch: 'main' }),
      })
    ).json() as { files: Array<{ path: string; content: string }> };
    assert.equal(importRes.files[0]?.path, 'README.md');
    assert.equal(importRes.files[0]?.content, '# Agent Kova\n');

    // Push updated file -> verify base_tree preserved and PR created
    const pushRes = await (
      await fetch(`${base}/api/github/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
        body: JSON.stringify({
          ownerRepo: 'Prasad-PingFederate/agent-kova',
          branch: 'feat/kova-test',
          baseBranch: 'main',
          commitMessage: 'feat: simulated studio commit',
          createPullRequest: true,
          files: [{ path: 'README.md', content: '# Agent Kova Updated\n' }],
        }),
      })
    ).json() as { commitSha: string; prUrl?: string };
    assert.equal(pushRes.commitSha, 'new_commit_sha');
    assert.equal(pushRes.prUrl, 'https://github.com/Prasad-PingFederate/agent-kova/pull/99');
    assert.equal(pushedTrees[0]?.base_tree, 'tree_main_sha');
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
