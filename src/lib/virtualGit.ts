import {
  computeUnifiedDiff,
  inferLanguageFromPath,
  MAX_VIRTUAL_FILE_BYTES,
  MAX_VIRTUAL_FILES,
  normalizeVirtualPath,
} from './codeDiff.ts';
import type { CodeFileDiff, VirtualProjectFile } from './types.ts';

export const VIRTUAL_GIT_STORAGE_KEY = 'kova_virtual_git_v1';

export interface VirtualGitCommit {
  hash: string;
  parentHash: string | null;
  branch: string;
  message: string;
  author: string;
  timestamp: string;
  files: Record<string, string>;
}

export interface VirtualGitRepo {
  projectId: string;
  initializedAt: string;
  remoteUrl?: string;
  currentBranch: string;
  branches: Record<string, string>; // branchName -> commitHash
  commits: VirtualGitCommit[];
  staged: Record<string, string | null>; // path -> staged content, or null if staged deletion
}

export interface VirtualGitStatus {
  branch: string;
  headHash: string | null;
  remoteUrl?: string;
  staged: Array<{ path: string; status: 'added' | 'modified' | 'deleted' }>;
  unstaged: Array<{ path: string; status: 'modified' | 'deleted' }>;
  untracked: string[];
  clean: boolean;
}

function filesToMap(files: VirtualProjectFile[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const f of files) {
    map[f.path] = f.content.replace(/\r\n/g, '\n');
  }
  return map;
}

export function mapToVirtualFiles(fileMap: Record<string, string>): VirtualProjectFile[] {
  return Object.entries(fileMap)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, content]) => ({
      path,
      content,
      language: inferLanguageFromPath(path),
    }));
}

/**
 * Deterministic short 7-character commit hash (FNV-1a 32-bit mixed with timestamp/message).
 */
export function computeShortCommitHash(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex = ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0'));
  return hex.slice(0, 7);
}

export function getHeadCommit(repo: VirtualGitRepo): VirtualGitCommit | null {
  const headHash = repo.branches[repo.currentBranch];
  if (!headHash) return null;
  return repo.commits.find((c) => c.hash === headHash) ?? null;
}

/**
 * Initializes a Virtual Git repository for a Code Studio project with an initial baseline commit.
 */
export function initGitRepo(params: {
  projectId: string;
  files: VirtualProjectFile[];
  initialMessage?: string;
  remoteUrl?: string;
  author?: string;
  timestamp?: string;
}): VirtualGitRepo {
  const ts = params.timestamp ?? new Date().toISOString();
  const snapshot = filesToMap(params.files);
  const message = params.initialMessage ?? 'Initial commit';
  const hash = computeShortCommitHash(
    `${params.projectId}|${ts}|${message}|${Object.keys(snapshot).sort().join(',')}`,
  );

  const rootCommit: VirtualGitCommit = {
    hash,
    parentHash: null,
    branch: 'main',
    message,
    author: params.author ?? 'Kova Developer',
    timestamp: ts,
    files: snapshot,
  };

  return {
    projectId: params.projectId,
    initializedAt: ts,
    remoteUrl: params.remoteUrl,
    currentBranch: 'main',
    branches: { main: hash },
    commits: [rootCommit],
    staged: {},
  };
}

/**
 * Computes effective index state (HEAD files + staged overrides/deletions).
 */
export function buildIndexSnapshot(repo: VirtualGitRepo): Record<string, string> {
  const head = getHeadCommit(repo);
  const index: Record<string, string> = { ...(head?.files ?? {}) };
  for (const [path, val] of Object.entries(repo.staged)) {
    if (val === null) {
      delete index[path];
    } else {
      index[path] = val;
    }
  }
  return index;
}

/**
 * Computes full Git working-tree status comparing HEAD -> index (staged) -> working tree.
 */
export function computeGitStatus(
  repo: VirtualGitRepo,
  workingFiles: VirtualProjectFile[],
): VirtualGitStatus {
  const head = getHeadCommit(repo);
  const headFiles = head?.files ?? {};
  const indexFiles = buildIndexSnapshot(repo);
  const workFiles = filesToMap(workingFiles);

  const staged: VirtualGitStatus['staged'] = [];
  const allHeadAndIndex = Array.from(new Set([...Object.keys(headFiles), ...Object.keys(indexFiles)])).sort();
  for (const p of allHeadAndIndex) {
    const inHead = p in headFiles;
    const inIndex = p in indexFiles;
    if (!inHead && inIndex) {
      staged.push({ path: p, status: 'added' });
    } else if (inHead && !inIndex) {
      staged.push({ path: p, status: 'deleted' });
    } else if (inHead && inIndex && headFiles[p] !== indexFiles[p]) {
      staged.push({ path: p, status: 'modified' });
    }
  }

  const unstaged: VirtualGitStatus['unstaged'] = [];
  const untracked: string[] = [];
  const allIndexAndWork = Array.from(new Set([...Object.keys(indexFiles), ...Object.keys(workFiles)])).sort();

  for (const p of allIndexAndWork) {
    const inIndex = p in indexFiles;
    const inWork = p in workFiles;
    if (!inIndex && inWork) {
      untracked.push(p);
    } else if (inIndex && !inWork) {
      unstaged.push({ path: p, status: 'deleted' });
    } else if (inIndex && inWork && indexFiles[p] !== workFiles[p]) {
      unstaged.push({ path: p, status: 'modified' });
    }
  }

  return {
    branch: repo.currentBranch,
    headHash: head?.hash ?? null,
    remoteUrl: repo.remoteUrl,
    staged,
    unstaged,
    untracked,
    clean: staged.length === 0 && unstaged.length === 0 && untracked.length === 0,
  };
}

/**
 * Stages files (`.` / `-A` / `--all` or specific paths) into the Virtual Git index.
 */
export function gitAdd(
  repo: VirtualGitRepo,
  workingFiles: VirtualProjectFile[],
  targets: string[],
  cwd = '',
): { ok: true; repo: VirtualGitRepo; stagedPaths: string[] } | { ok: false; error: string } {
  if (targets.length === 0) {
    return { ok: false, error: 'Nothing specified, nothing added. Try: git add .  or  git add <file>' };
  }

  const headFiles = getHeadCommit(repo)?.files ?? {};
  const workFiles = filesToMap(workingFiles);
  const nextStaged: Record<string, string | null> = { ...repo.staged };
  const stagedPaths: string[] = [];

  const stageAll = targets.some((t) => t === '.' || t === '-A' || t === '--all' || t === '*');
  if (stageAll) {
    const allPaths = Array.from(new Set([...Object.keys(headFiles), ...Object.keys(workFiles)])).sort();
    for (const p of allPaths) {
      const inHead = p in headFiles;
      const inWork = p in workFiles;
      if (inWork) {
        if (!inHead || headFiles[p] !== workFiles[p]) {
          nextStaged[p] = workFiles[p];
          stagedPaths.push(p);
        } else {
          delete nextStaged[p];
        }
      } else if (inHead) {
        nextStaged[p] = null;
        stagedPaths.push(p);
      }
    }
    return { ok: true, repo: { ...repo, staged: nextStaged }, stagedPaths };
  }

  for (const rawTarget of targets) {
    const joined = cwd ? `${cwd}/${rawTarget}` : rawTarget;
    let resolved: string;
    try {
      resolved = normalizeVirtualPath(joined);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    const inWork = resolved in workFiles;
    const inHead = resolved in headFiles;

    if (!inWork && !inHead) {
      // Directory prefix match?
      const prefix = `${resolved}/`;
      const matching = Array.from(
        new Set([
          ...Object.keys(workFiles).filter((p) => p.startsWith(prefix)),
          ...Object.keys(headFiles).filter((p) => p.startsWith(prefix)),
        ]),
      ).sort();
      if (matching.length === 0) {
        return { ok: false, error: `fatal: pathspec '${rawTarget}' did not match any files` };
      }
      for (const p of matching) {
        if (p in workFiles) {
          if (headFiles[p] !== workFiles[p]) {
            nextStaged[p] = workFiles[p];
            stagedPaths.push(p);
          }
        } else if (p in headFiles) {
          nextStaged[p] = null;
          stagedPaths.push(p);
        }
      }
      continue;
    }

    if (inWork) {
      if (!inHead || headFiles[resolved] !== workFiles[resolved]) {
        nextStaged[resolved] = workFiles[resolved];
        stagedPaths.push(resolved);
      } else {
        delete nextStaged[resolved];
      }
    } else if (inHead) {
      nextStaged[resolved] = null;
      stagedPaths.push(resolved);
    }
  }

  return { ok: true, repo: { ...repo, staged: nextStaged }, stagedPaths };
}

/**
 * Commits staged changes (or auto-stages modified tracked files with `-a` / `-am`).
 */
export function gitCommit(
  repo: VirtualGitRepo,
  workingFiles: VirtualProjectFile[],
  params: { message: string; stageAllTracked?: boolean; author?: string; timestamp?: string },
):
  | {
      ok: true;
      repo: VirtualGitRepo;
      commit: VirtualGitCommit;
      filesChanged: number;
      insertions: number;
      deletions: number;
    }
  | { ok: false; error: string } {
  const msg = params.message.trim();
  if (!msg) {
    return { ok: false, error: 'Aborting commit due to empty commit message. Use: git commit -m "your message"' };
  }

  let workingRepo = repo;
  if (params.stageAllTracked) {
    const headFiles = getHeadCommit(repo)?.files ?? {};
    const workFiles = filesToMap(workingFiles);
    const nextStaged = { ...repo.staged };
    for (const p of Object.keys(headFiles)) {
      if (!(p in workFiles)) {
        nextStaged[p] = null;
      } else if (workFiles[p] !== headFiles[p]) {
        nextStaged[p] = workFiles[p];
      }
    }
    workingRepo = { ...repo, staged: nextStaged };
  }

  const status = computeGitStatus(workingRepo, workingFiles);
  if (status.staged.length === 0) {
    return {
      ok: false,
      error: 'nothing staged to commit. Run "git add ." first, or use "git commit -am \\"message\\"".',
    };
  }

  const head = getHeadCommit(workingRepo);
  const headFiles = head?.files ?? {};
  const nextSnapshot = buildIndexSnapshot(workingRepo);

  let insertions = 0;
  let deletions = 0;
  for (const s of status.staged) {
    const diff = computeUnifiedDiff(headFiles[s.path] ?? '', nextSnapshot[s.path] ?? '', s.path, 0);
    if (diff) {
      insertions += diff.additions;
      deletions += diff.deletions;
    }
  }

  const ts = params.timestamp ?? new Date().toISOString();
  const hash = computeShortCommitHash(
    `${workingRepo.projectId}|${head?.hash ?? 'root'}|${ts}|${msg}|${status.staged.map((s) => s.path).join(',')}`,
  );

  const commit: VirtualGitCommit = {
    hash,
    parentHash: head?.hash ?? null,
    branch: workingRepo.currentBranch,
    message: msg,
    author: params.author ?? 'Kova Developer',
    timestamp: ts,
    files: nextSnapshot,
  };

  const nextRepo: VirtualGitRepo = {
    ...workingRepo,
    branches: {
      ...workingRepo.branches,
      [workingRepo.currentBranch]: hash,
    },
    commits: [commit, ...workingRepo.commits].slice(0, 60),
    staged: {},
  };

  return {
    ok: true,
    repo: nextRepo,
    commit,
    filesChanged: status.staged.length,
    insertions,
    deletions,
  };
}

/**
 * Computes unified diffs for working tree vs index (default) or index vs HEAD (--staged).
 */
export function gitDiff(
  repo: VirtualGitRepo,
  workingFiles: VirtualProjectFile[],
  options: { staged?: boolean; pathFilter?: string } = {},
): CodeFileDiff[] {
  const headFiles = getHeadCommit(repo)?.files ?? {};
  const indexFiles = buildIndexSnapshot(repo);
  const workFiles = filesToMap(workingFiles);

  const beforeMap = options.staged ? headFiles : indexFiles;
  const afterMap = options.staged ? indexFiles : workFiles;

  const allPaths = Array.from(new Set([...Object.keys(beforeMap), ...Object.keys(afterMap)])).sort();
  const diffs: CodeFileDiff[] = [];

  for (const p of allPaths) {
    if (options.pathFilter && p !== options.pathFilter && !p.startsWith(`${options.pathFilter}/`)) {
      continue;
    }
    // Untracked files only appear in `git status`, not unstaged `git diff`
    if (!options.staged && !(p in indexFiles)) continue;

    const diff = computeUnifiedDiff(beforeMap[p] ?? '', afterMap[p] ?? '', p, 2);
    if (diff) diffs.push(diff);
  }
  return diffs;
}

export function formatUnifiedDiffText(diffs: CodeFileDiff[]): string {
  if (diffs.length === 0) return '';
  return diffs
    .map((d) => {
      const header = [
        `diff --git a/${d.path} b/${d.path}`,
        `--- ${d.status === 'added' ? '/dev/null' : `a/${d.path}`}`,
        `+++ ${d.status === 'deleted' ? '/dev/null' : `b/${d.path}`}`,
        `@@ ${d.status} (+${d.additions} -${d.deletions}) @@`,
      ];
      const body = d.lines.slice(0, 80).map((line) => {
        const prefix = line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' ';
        return `${prefix}${line.text}`;
      });
      if (d.lines.length > 80) {
        body.push(`... (${d.lines.length - 80} more diff lines omitted)`);
      }
      return [...header, ...body].join('\n');
    })
    .join('\n\n');
}

/**
 * Walks parent chain from current branch HEAD (or a specified branch/hash).
 */
export function gitLog(repo: VirtualGitRepo, limit = 15): VirtualGitCommit[] {
  const byHash = new Map(repo.commits.map((c) => [c.hash, c]));
  const out: VirtualGitCommit[] = [];
  let cursor: string | null = repo.branches[repo.currentBranch] ?? null;
  const seen = new Set<string>();

  while (cursor && out.length < limit && !seen.has(cursor)) {
    seen.add(cursor);
    const commit = byHash.get(cursor);
    if (!commit) break;
    out.push(commit);
    cursor = commit.parentHash;
  }
  return out;
}

/**
 * Lists, creates, or deletes Virtual Git branches.
 */
export function gitBranch(
  repo: VirtualGitRepo,
  options: { createName?: string; deleteName?: string } = {},
):
  | { ok: true; repo: VirtualGitRepo; message: string; branches: string[] }
  | { ok: false; error: string } {
  if (options.createName) {
    const name = options.createName.trim();
    if (!/^[A-Za-z0-9._/-]{1,60}$/.test(name) || name.startsWith('-') || name.includes('..')) {
      return { ok: false, error: `fatal: '${name}' is not a valid branch name.` };
    }
    if (name in repo.branches) {
      return { ok: false, error: `fatal: a branch named '${name}' already exists.` };
    }
    const headHash = repo.branches[repo.currentBranch];
    if (!headHash) {
      return { ok: false, error: 'fatal: not a valid object name: HEAD (make an initial commit first).' };
    }
    const nextRepo: VirtualGitRepo = {
      ...repo,
      branches: { ...repo.branches, [name]: headHash },
    };
    return {
      ok: true,
      repo: nextRepo,
      message: `Created branch '${name}' at ${headHash}.`,
      branches: Object.keys(nextRepo.branches).sort(),
    };
  }

  if (options.deleteName) {
    const name = options.deleteName.trim();
    if (name === repo.currentBranch) {
      return { ok: false, error: `error: cannot delete branch '${name}' currently checked out.` };
    }
    if (!(name in repo.branches)) {
      return { ok: false, error: `error: branch '${name}' not found.` };
    }
    const nextBranches = { ...repo.branches };
    delete nextBranches[name];
    return {
      ok: true,
      repo: { ...repo, branches: nextBranches },
      message: `Deleted branch '${name}'.`,
      branches: Object.keys(nextBranches).sort(),
    };
  }

  const names = Object.keys(repo.branches).sort();
  return {
    ok: true,
    repo,
    message: names.map((b) => `${b === repo.currentBranch ? '* ' : '  '}${b} (${repo.branches[b]})`).join('\n'),
    branches: names,
  };
}

/**
 * Checks out an existing branch, creates+switches (`-b`), or restores a single file from HEAD.
 */
export function gitCheckout(
  repo: VirtualGitRepo,
  workingFiles: VirtualProjectFile[],
  target: string,
  options: { createBranch?: boolean; restoreFile?: boolean } = {},
):
  | { ok: true; repo: VirtualGitRepo; updatedFiles: VirtualProjectFile[]; message: string }
  | { ok: false; error: string } {
  const cleanTarget = target.trim();
  if (!cleanTarget) {
    return { ok: false, error: 'Usage: git checkout <branch> | git checkout -b <new-branch> | git checkout -- <file>' };
  }

  if (options.restoreFile) {
    const head = getHeadCommit(repo);
    if (!head || !(cleanTarget in head.files)) {
      return { ok: false, error: `error: pathspec '${cleanTarget}' did not match any tracked file in HEAD` };
    }
    const workMap = filesToMap(workingFiles);
    workMap[cleanTarget] = head.files[cleanTarget];
    return {
      ok: true,
      repo,
      updatedFiles: mapToVirtualFiles(workMap),
      message: `Restored '${cleanTarget}' from HEAD (${head.hash}).`,
    };
  }

  if (options.createBranch) {
    const created = gitBranch(repo, { createName: cleanTarget });
    if (!created.ok) return created;
    const nextRepo: VirtualGitRepo = {
      ...created.repo,
      currentBranch: cleanTarget,
    };
    return {
      ok: true,
      repo: nextRepo,
      updatedFiles: workingFiles,
      message: `Switched to a new branch '${cleanTarget}'`,
    };
  }

  const branchHash = repo.branches[cleanTarget];
  if (!branchHash) {
    return {
      ok: false,
      error: `error: pathspec '${cleanTarget}' did not match any branch. Use "git checkout -b ${cleanTarget}" to create it.`,
    };
  }

  const commit = repo.commits.find((c) => c.hash === branchHash);
  if (!commit) {
    return { ok: false, error: `fatal: commit ${branchHash} not found in repository.` };
  }

  return {
    ok: true,
    repo: {
      ...repo,
      currentBranch: cleanTarget,
      staged: {},
    },
    updatedFiles: mapToVirtualFiles(commit.files),
    message: `Switched to branch '${cleanTarget}' (${commit.hash} ${commit.message})`,
  };
}

/**
 * Resets staging area (`git reset`) or hard-resets working files to HEAD / commit hash (`git reset --hard [ref]`).
 */
export function gitReset(
  repo: VirtualGitRepo,
  workingFiles: VirtualProjectFile[],
  options: { hard?: boolean; ref?: string } = {},
):
  | { ok: true; repo: VirtualGitRepo; updatedFiles: VirtualProjectFile[]; message: string }
  | { ok: false; error: string } {
  const ref = options.ref?.trim() || 'HEAD';
  let targetCommit: VirtualGitCommit | null = null;

  if (ref === 'HEAD') {
    targetCommit = getHeadCommit(repo);
  } else if (ref === 'HEAD~1' || ref === 'HEAD^') {
    const head = getHeadCommit(repo);
    targetCommit = head?.parentHash
      ? repo.commits.find((c) => c.hash === head.parentHash) ?? null
      : null;
  } else {
    targetCommit = repo.commits.find((c) => c.hash.startsWith(ref)) ?? null;
  }

  if (!targetCommit) {
    return { ok: false, error: `fatal: ambiguous argument '${ref}': unknown revision` };
  }

  const nextRepo: VirtualGitRepo = {
    ...repo,
    branches: {
      ...repo.branches,
      [repo.currentBranch]: targetCommit.hash,
    },
    staged: {},
  };

  if (options.hard) {
    return {
      ok: true,
      repo: nextRepo,
      updatedFiles: mapToVirtualFiles(targetCommit.files),
      message: `HEAD is now at ${targetCommit.hash} ${targetCommit.message}`,
    };
  }

  return {
    ok: true,
    repo: nextRepo,
    updatedFiles: workingFiles,
    message: `Unstaged changes; HEAD at ${targetCommit.hash} ${targetCommit.message}`,
  };
}

/**
 * Strictly parses a public GitHub repository URL or owner/repo shorthand.
 * Blocks non-GitHub hosts, credentials, traversal segments, and unsafe schemes.
 */
export function parsePublicGitHubRepoRef(
  raw: string,
): { ok: true; owner: string; repo: string; canonicalUrl: string } | { ok: false; error: string } {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { ok: false, error: 'Usage: git clone <https://github.com/owner/repo | owner/repo>' };
  }

  let owner = '';
  let repo = '';

  if (/^https?:\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { ok: false, error: 'Invalid GitHub repository URL.' };
    }
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'Only https://github.com/<owner>/<repo> URLs are permitted.' };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: 'Embedded credentials in repository URLs are not allowed.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') {
      return { ok: false, error: 'Only public github.com repositories can be cloned into Code Studio.' };
    }
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) {
      return { ok: false, error: 'Expected URL format: https://github.com/<owner>/<repo>' };
    }
    owner = parts[0];
    repo = parts[1].replace(/\.git$/i, '');
  } else {
    const parts = trimmed.split('/').filter(Boolean);
    if (parts.length !== 2) {
      return { ok: false, error: 'Use "owner/repo" or "https://github.com/owner/repo".' };
    }
    owner = parts[0];
    repo = parts[1].replace(/\.git$/i, '');
  }

  const safeSegment = /^[A-Za-z0-9._-]{1,100}$/;
  if (!safeSegment.test(owner) || !safeSegment.test(repo) || owner === '..' || repo === '..') {
    return { ok: false, error: 'Repository owner or name contains invalid characters.' };
  }

  return {
    ok: true,
    owner,
    repo,
    canonicalUrl: `https://github.com/${owner}/${repo}`,
  };
}

const CLONE_TEXT_EXTENSIONS =
  /\.(ts|tsx|js|jsx|mjs|cjs|json|md|txt|html|htm|css|scss|yml|yaml|toml|py|go|rs|sql|sh|gitignore)$/i;

/**
 * Clones a public GitHub repository's text/source files directly from GitHub's public API
 * into a bounded set of Code Studio VirtualProjectFiles (max 24 files, <= 100 KB each).
 */
export async function clonePublicGitHubRepo(
  repoInput: string,
  options: { signal?: AbortSignal; onProgress?: (status: string) => void } = {},
): Promise<
  | {
      ok: true;
      owner: string;
      repoName: string;
      defaultBranch: string;
      canonicalUrl: string;
      description: string;
      files: VirtualProjectFile[];
      skippedCount: number;
    }
  | { ok: false; error: string }
> {
  const parsed = parsePublicGitHubRepoRef(repoInput);
  if (!parsed.ok) return parsed;

  const { owner, repo, canonicalUrl } = parsed;
  options.onProgress?.(`Fetching metadata for ${owner}/${repo}...`);

  try {
    const metaRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: options.signal,
    });
    if (!metaRes.ok) {
      if (metaRes.status === 404) {
        return { ok: false, error: `Repository "${owner}/${repo}" not found (or is private).` };
      }
      if (metaRes.status === 403) {
        return { ok: false, error: 'GitHub public API rate limit reached. Try again in a minute.' };
      }
      return { ok: false, error: `GitHub API returned HTTP ${metaRes.status}.` };
    }

    const meta = (await metaRes.json()) as {
      default_branch?: string;
      description?: string;
      name?: string;
    };
    const branch = meta.default_branch || 'main';
    options.onProgress?.(`Reading file tree (${branch})...`);

    const treeRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      {
        headers: { Accept: 'application/vnd.github+json' },
        signal: options.signal,
      },
    );
    if (!treeRes.ok) {
      return { ok: false, error: `Could not read repository file tree (HTTP ${treeRes.status}).` };
    }

    const treeData = (await treeRes.json()) as {
      tree?: Array<{ path?: string; type?: string; size?: number }>;
    };
    const blobs = (treeData.tree ?? []).filter((item) => item.type === 'blob' && item.path);

    const maxFilesToClone = Math.min(24, MAX_VIRTUAL_FILES);
    const maxFileBytes = Math.min(100_000, MAX_VIRTUAL_FILE_BYTES);

    const eligible: Array<{ path: string; size: number }> = [];
    let skippedCount = 0;

    for (const blob of blobs) {
      const rawPath = blob.path!;
      const size = typeof blob.size === 'number' ? blob.size : 0;
      if (size > maxFileBytes || !CLONE_TEXT_EXTENSIONS.test(rawPath)) {
        skippedCount += 1;
        continue;
      }
      try {
        const safePath = normalizeVirtualPath(rawPath);
        eligible.push({ path: safePath, size });
      } catch {
        skippedCount += 1;
      }
    }

    // Prioritize top-level README, package.json, and src/ files first
    eligible.sort((a, b) => {
      const score = (p: string) =>
        /^readme\.md$/i.test(p)
          ? 0
          : p === 'package.json'
            ? 1
            : p.startsWith('src/')
              ? 2
              : p.split('/').length + 2;
      return score(a.path) - score(b.path) || a.path.localeCompare(b.path);
    });

    const selected = eligible.slice(0, maxFilesToClone);
    skippedCount += Math.max(0, eligible.length - selected.length);

    if (selected.length === 0) {
      return { ok: false, error: `No compatible text/source files found in ${owner}/${repo}.` };
    }

    const files: VirtualProjectFile[] = [];
    for (let i = 0; i < selected.length; i++) {
      const entry = selected[i];
      options.onProgress?.(`Cloning ${owner}/${repo} (${i + 1}/${selected.length}): ${entry.path}`);
      const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/${entry.path
        .split('/')
        .map(encodeURIComponent)
        .join('/')}`;
      const fRes = await fetch(rawUrl, { signal: options.signal });
      if (!fRes.ok) {
        skippedCount += 1;
        continue;
      }
      const text = await fRes.text();
      if (text.length > maxFileBytes) {
        skippedCount += 1;
        continue;
      }
      files.push({
        path: entry.path,
        content: text,
        language: inferLanguageFromPath(entry.path),
      });
    }

    if (files.length === 0) {
      return { ok: false, error: `Failed to download source files from ${owner}/${repo}.` };
    }

    return {
      ok: true,
      owner,
      repoName: meta.name || repo,
      defaultBranch: branch,
      canonicalUrl,
      description: meta.description || `Cloned from ${canonicalUrl}`,
      files,
      skippedCount,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, error: 'git clone cancelled.' };
    }
    return {
      ok: false,
      error: `git clone failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function loadStoredGitRepos(): Record<string, VirtualGitRepo> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(VIRTUAL_GIT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, VirtualGitRepo>) : {};
  } catch {
    return {};
  }
}

export function saveStoredGitRepos(repos: Record<string, VirtualGitRepo>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VIRTUAL_GIT_STORAGE_KEY, JSON.stringify(repos));
  } catch {
    // Ignore storage quota errors
  }
}
