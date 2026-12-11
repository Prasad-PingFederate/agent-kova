import type { VirtualProjectFile } from './types';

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
