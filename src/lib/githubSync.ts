import type { CodeProjectGitHubLink, VirtualProjectFile } from './types';

export interface GitHubUserSummary {
  login: string;
  name?: string;
  avatarUrl?: string;
}

export interface GitHubAuthStatusResponse {
  connected: boolean;
  source: 'oauth_cookie' | 'pat_session' | 'server_env' | 'none';
  oauthAppConfigured: boolean;
  serverTokenConfigured: boolean;
  user: GitHubUserSummary | null;
  error?: string;
}

export interface GitHubRepoSummary {
  fullName: string;
  owner: string;
  repo: string;
  defaultBranch: string;
  isPrivate: boolean;
  description: string;
  htmlUrl: string;
  updatedAt: string;
  canPush: boolean;
}

export interface GitHubBranchSummary {
  name: string;
  commitSha: string;
  isProtected: boolean;
}

export interface GitHubImportResponse {
  projectName: string;
  files: VirtualProjectFile[];
  truncated: boolean;
  totalMatchingFiles: number;
  totalRepoFiles: number;
  githubLink: CodeProjectGitHubLink;
}

export interface GitHubPushTarget {
  owner: string;
  repo: string;
  branch: string;
  baseBranch: string;
  commitMessage: string;
  createPullRequest: boolean;
  prTitle?: string;
}

export interface GitHubPushResult {
  repoUrl: string;
  commitSha: string;
  branchUrl: string;
  prUrl?: string;
  filesCommitted: number;
}

export function validateGitHubRepoSlug(input: string): {
  ok: boolean;
  error?: string;
  owner?: string;
  repo?: string;
} {
  const cleaned = (input ?? '')
    .trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/g, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length !== 2) {
    return { ok: false, error: 'Use "owner/repo" format (e.g. acme/kova-demo).' };
  }
  const [owner, repo] = parts;
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
    return { ok: false, error: 'Repository owner or name contains invalid characters.' };
  }
  return { ok: true, owner, repo };
}

export function validateGitBranchName(branch: string): { ok: boolean; error?: string; branch?: string } {
  const clean = (branch ?? '').trim();
  if (!clean) return { ok: false, error: 'Target branch name is required.' };
  if (/\s|\.\.|[\x00-\x1f~^:?*[\]\\]/.test(clean) || clean.startsWith('/') || clean.endsWith('/')) {
    return { ok: false, error: 'Invalid git branch name.' };
  }
  return { ok: true, branch: clean };
}

async function githubFetch<T>(
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  if (!token.trim()) {
    throw new Error('Enter a GitHub Personal Access Token (kept in memory for this session only).');
  }
  const res = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token.trim()}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      typeof (data as { message?: string })?.message === 'string'
        ? (data as { message: string }).message
        : `GitHub API error (${res.status}).`;
    throw new Error(msg);
  }
  return data as T;
}

/**
 * Commits all current Code Studio virtual project files onto `branch` using the
 * GitHub Git Data API (blobs -> tree -> commit -> ref), optionally creating a Pull Request.
 */
export async function pushProjectToGitHub(
  token: string,
  files: VirtualProjectFile[],
  target: GitHubPushTarget,
): Promise<GitHubPushResult> {
  if (files.length === 0) {
    throw new Error('Project has no files to push.');
  }
  const branchCheck = validateGitBranchName(target.branch);
  if (!branchCheck.ok || !branchCheck.branch) {
    throw new Error(branchCheck.error || 'Invalid target branch.');
  }
  const baseCheck = validateGitBranchName(target.baseBranch || 'main');
  if (!baseCheck.ok || !baseCheck.branch) {
    throw new Error(baseCheck.error || 'Invalid base branch.');
  }
  const commitMessage = target.commitMessage.trim() || 'Update project via Kova Code Studio';
  const repoPath = `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`;

  // 1. Resolve current branch SHA, or fall back to baseBranch SHA if creating a new branch
  let parentSha = '';
  let branchExists = true;
  try {
    const targetRef = await githubFetch<{ object: { sha: string } }>(
      token,
      `${repoPath}/git/ref/heads/${encodeURIComponent(branchCheck.branch)}`,
    );
    parentSha = targetRef.object.sha;
  } catch {
    branchExists = false;
    const baseRef = await githubFetch<{ object: { sha: string } }>(
      token,
      `${repoPath}/git/ref/heads/${encodeURIComponent(baseCheck.branch)}`,
    );
    parentSha = baseRef.object.sha;
  }

  const parentCommit = await githubFetch<{ tree: { sha: string } }>(
    token,
    `${repoPath}/git/commits/${parentSha}`,
  );

  // 2. Create blobs for up to 45 files
  const filesToPush = files.slice(0, 45);
  const treeItems: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string }> = [];
  for (const file of filesToPush) {
    const cleanPath = file.path.replace(/^\/+/, '');
    if (!cleanPath || cleanPath.includes('..')) continue;
    const blob = await githubFetch<{ sha: string }>(token, `${repoPath}/git/blobs`, {
      method: 'POST',
      body: JSON.stringify({
        content: file.content,
        encoding: 'utf-8',
      }),
    });
    treeItems.push({
      path: cleanPath,
      mode: '100644',
      type: 'blob',
      sha: blob.sha,
    });
  }

  // 3. Create tree + commit
  const newTree = await githubFetch<{ sha: string }>(token, `${repoPath}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({
      base_tree: parentCommit.tree.sha,
      tree: treeItems,
    }),
  });

  const newCommit = await githubFetch<{ sha: string }>(token, `${repoPath}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({
      message: commitMessage,
      tree: newTree.sha,
      parents: [parentSha],
    }),
  });

  // 4. Create or fast-forward branch ref
  if (branchExists) {
    await githubFetch(token, `${repoPath}/git/refs/heads/${encodeURIComponent(branchCheck.branch)}`, {
      method: 'PATCH',
      body: JSON.stringify({ sha: newCommit.sha, force: false }),
    });
  } else {
    await githubFetch(token, `${repoPath}/git/refs`, {
      method: 'POST',
      body: JSON.stringify({
        ref: `refs/heads/${branchCheck.branch}`,
        sha: newCommit.sha,
      }),
    });
  }

  // 5. Optionally open Pull Request if pushing to a non-base branch
  let prUrl: string | undefined;
  if (target.createPullRequest && branchCheck.branch !== baseCheck.branch) {
    const pr = await githubFetch<{ html_url: string }>(token, `${repoPath}/pulls`, {
      method: 'POST',
      body: JSON.stringify({
        title: (target.prTitle || commitMessage).slice(0, 180),
        head: branchCheck.branch,
        base: baseCheck.branch,
        body: `Created from **Kova Code Studio** (${treeItems.length} files synced).`,
      }),
    });
    prUrl = pr.html_url;
  }

  const repoUrl = `https://github.com/${target.owner}/${target.repo}`;
  return {
    repoUrl,
    commitSha: newCommit.sha,
    branchUrl: `${repoUrl}/tree/${encodeURIComponent(branchCheck.branch)}`,
    prUrl,
    filesCommitted: treeItems.length,
  };
}

function buildOptionalPatHeaders(patToken?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (patToken?.trim()) {
    headers['X-GitHub-Token'] = patToken.trim();
  }
  return headers;
}

export async function fetchGitHubAuthStatus(idToken?: string | null): Promise<GitHubAuthStatusResponse> {
  const headers: Record<string, string> = {};
  if (idToken) headers.Authorization = `Bearer ${idToken}`;
  const res = await fetch('/api/github/auth/status', { headers, credentials: 'same-origin' });
  const data = (await res.json().catch(() => ({}))) as GitHubAuthStatusResponse;
  if (!res.ok) {
    throw new Error(data.error || `Unable to check GitHub status (${res.status}).`);
  }
  return data;
}

export async function connectGitHubWithPatSession(
  token: string,
): Promise<{ connected: boolean; source: 'pat_session'; user: GitHubUserSummary }> {
  const res = await fetch('/api/github/auth/pat', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify({ token: token.trim() }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    connected?: boolean;
    source?: 'pat_session';
    user?: GitHubUserSummary;
    error?: string;
  };
  if (!res.ok || !data.user) {
    throw new Error(data.error || `Failed to verify GitHub token (${res.status}).`);
  }
  return { connected: true, source: 'pat_session', user: data.user };
}

export async function disconnectGitHubSession(): Promise<void> {
  await fetch('/api/github/auth/disconnect', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'X-Requested-With': 'XMLHttpRequest' },
  });
}

export function openGitHubOAuthPopup(): Promise<{ ok: boolean; user?: GitHubUserSummary; error?: string }> {
  return new Promise((resolve) => {
    const w = 620;
    const h = 720;
    const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - w) / 2));
    const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - h) / 2));
    const popup = window.open(
      '/api/github/auth/start',
      'kova_github_oauth',
      `width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=yes`,
    );
    if (!popup) {
      resolve({ ok: false, error: 'Popup blocked by browser. Allow popups for Kova or paste a PAT token.' });
      return;
    }

    let settled = false;
    const cleanup = () => {
      window.removeEventListener('message', onMsg);
      window.clearInterval(pollTimer);
      window.clearTimeout(timeoutTimer);
    };
    const onMsg = (evt: MessageEvent) => {
      if (evt.origin !== window.location.origin) return;
      const d = evt.data as { type?: string; ok?: boolean; user?: GitHubUserSummary; error?: string };
      if (!d || d.type !== 'kova:github-oauth') return;
      settled = true;
      cleanup();
      resolve({ ok: Boolean(d.ok), user: d.user, error: d.error });
    };
    window.addEventListener('message', onMsg);

    const pollTimer = window.setInterval(() => {
      if (popup.closed && !settled) {
        settled = true;
        cleanup();
        resolve({ ok: true });
      }
    }, 500);

    const timeoutTimer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve({ ok: false, error: 'GitHub OAuth window timed out.' });
      }
    }, 180_000);
  });
}

export async function fetchGitHubRepos(options?: {
  query?: string;
  patToken?: string;
  idToken?: string | null;
}): Promise<{ repos: GitHubRepoSummary[]; source: string; user: GitHubUserSummary | null }> {
  const headers: Record<string, string> = {};
  if (options?.patToken?.trim()) headers['X-GitHub-Token'] = options.patToken.trim();
  if (options?.idToken) headers.Authorization = `Bearer ${options.idToken}`;
  const qs = options?.query?.trim() ? `?q=${encodeURIComponent(options.query.trim())}` : '';
  const res = await fetch(`/api/github/repos${qs}`, { headers });
  const data = (await res.json().catch(() => ({}))) as {
    repos?: GitHubRepoSummary[];
    source?: string;
    user?: GitHubUserSummary | null;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Failed to load GitHub repositories (${res.status}).`);
  }
  return {
    repos: Array.isArray(data.repos) ? data.repos : [],
    source: data.source || 'none',
    user: data.user ?? null,
  };
}

export async function fetchGitHubBranches(options: {
  owner: string;
  repo: string;
  patToken?: string;
  idToken?: string | null;
}): Promise<GitHubBranchSummary[]> {
  const headers: Record<string, string> = {};
  if (options.patToken?.trim()) headers['X-GitHub-Token'] = options.patToken.trim();
  if (options.idToken) headers.Authorization = `Bearer ${options.idToken}`;
  const res = await fetch(
    `/api/github/repos/${encodeURIComponent(options.owner)}/${encodeURIComponent(options.repo)}/branches`,
    { headers },
  );
  const data = (await res.json().catch(() => ({}))) as {
    branches?: GitHubBranchSummary[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Failed to load branches (${res.status}).`);
  }
  return Array.isArray(data.branches) ? data.branches : [];
}

export async function importGitHubRepoIntoStudio(options: {
  ownerRepo: string;
  branch?: string;
  subdir?: string;
  paths?: string[];
  patToken?: string;
  idToken?: string | null;
}): Promise<GitHubImportResponse> {
  const headers = buildOptionalPatHeaders(options.patToken);
  if (options.idToken) headers.Authorization = `Bearer ${options.idToken}`;
  const res = await fetch('/api/github/import', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      ownerRepo: options.ownerRepo,
      branch: options.branch,
      subdir: options.subdir,
      paths: options.paths,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as GitHubImportResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `GitHub import failed (${res.status}).`);
  }
  return data;
}

export async function pushStudioProjectViaServer(options: {
  ownerRepo: string;
  branch: string;
  baseBranch?: string;
  commitMessage: string;
  createPullRequest?: boolean;
  prTitle?: string;
  subdir?: string;
  files: VirtualProjectFile[];
  deletedPaths?: string[];
  patToken?: string;
  idToken?: string | null;
}): Promise<GitHubPushResult> {
  const headers = buildOptionalPatHeaders(options.patToken);
  if (options.idToken) headers.Authorization = `Bearer ${options.idToken}`;
  const res = await fetch('/api/github/push', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      ownerRepo: options.ownerRepo,
      branch: options.branch,
      baseBranch: options.baseBranch || 'main',
      commitMessage: options.commitMessage,
      createPullRequest: Boolean(options.createPullRequest),
      prTitle: options.prTitle,
      subdir: options.subdir,
      files: options.files,
      deletedPaths: options.deletedPaths,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as GitHubPushResult & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `GitHub push failed (${res.status}).`);
  }
  return data;
}
