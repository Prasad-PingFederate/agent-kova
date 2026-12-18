import type { Request } from 'express';
import {
  inferLanguageFromPath,
  MAX_VIRTUAL_FILE_BYTES,
  MAX_VIRTUAL_FILES,
  normalizeVirtualPath,
} from '../src/lib/codeDiff.ts';
import {
  parseGitignoreRules,
  shouldIgnoreImportedPath,
  type GitignoreRule,
} from '../src/lib/codeFileTree.ts';
import {
  validateGitBranchName,
  validateGitHubRepoSlug,
  type GitHubPushResult,
} from '../src/lib/githubSync.ts';
import { extractBearerToken } from '../src/lib/salesAccessPolicy.ts';
import type {
  CodeProjectGitHubLink,
  VirtualProjectFile,
} from '../src/lib/types.ts';
import {
  sealPayloadAes256Gcm,
  signCapabilityToken,
  unsealPayloadAes256Gcm,
  verifyCapabilityToken,
  type SealedCiphertextEnvelope,
} from './cryptoSecurity.ts';
import { checkSalesOutboundAccess } from './salesAccessGuard.ts';

export const GITHUB_SESSION_COOKIE = 'kova_gh_session';
export const GITHUB_OAUTH_STATE_COOKIE = 'kova_gh_oauth_state';
const GITHUB_COOKIE_AAD = 'kova-gh-oauth-v1';
const GITHUB_API_BASE = 'https://api.github.com';

export interface GitHubUserSummary {
  login: string;
  name?: string;
  avatarUrl?: string;
}

export interface SealedGitHubSession {
  token: string;
  source: 'oauth_cookie' | 'pat_session';
  user: GitHubUserSummary;
  connectedAt: string;
}

export interface GitHubAuthStatus {
  connected: boolean;
  source: 'oauth_cookie' | 'pat_session' | 'server_env' | 'none';
  oauthAppConfigured: boolean;
  serverTokenConfigured: boolean;
  user: GitHubUserSummary | null;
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

export interface GitHubTreeItem {
  path: string;
  type: 'blob' | 'tree' | 'commit';
  sha: string;
  size?: number;
}

export interface GitHubImportResult {
  projectName: string;
  files: VirtualProjectFile[];
  truncated: boolean;
  totalMatchingFiles: number;
  totalRepoFiles: number;
  githubLink: CodeProjectGitHubLink;
}

const serverUserCache = new Map<string, { user: GitHubUserSummary; expiresAtMs: number }>();

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

export function serializeCookie(
  name: string,
  value: string,
  options: {
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: 'Lax' | 'Strict' | 'None';
    partitioned?: boolean;
    path?: string;
    maxAge?: number;
  } = {},
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path || '/'}`);
  if (typeof options.maxAge === 'number') {
    parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAge))}`);
  }
  if (options.httpOnly !== false) {
    parts.push('HttpOnly');
  }
  if (options.sameSite) {
    parts.push(`SameSite=${options.sameSite}`);
  }
  if (options.secure) {
    parts.push('Secure');
  }
  if (options.partitioned && options.secure) {
    parts.push('Partitioned');
  }
  return parts.join('; ');
}

export function isSecureRequest(req: Request): boolean {
  const forwardedProto = (req.header('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  if (forwardedProto === 'https') return true;
  return req.protocol === 'https';
}

export function isLoopbackRequest(req: Request): boolean {
  if (req.header('x-forwarded-host') && !/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(req.header('x-forwarded-host') || '')) {
    return false;
  }
  const host = (req.get('host') || '').split(':')[0].toLowerCase();
  const ip = (req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
  const hostOk = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  const ipOk = ip === '127.0.0.1' || ip === '::1' || ip === '';
  return hostOk && ipOk;
}

export function getRequestOrigin(req: Request): string {
  const forwardedProto = (req.header('x-forwarded-proto') || '').split(',')[0].trim();
  const proto = forwardedProto === 'https' || forwardedProto === 'http' ? forwardedProto : req.protocol || 'http';
  const host = (req.header('x-forwarded-host') || req.get('host') || 'localhost:3000').split(',')[0].trim();
  return `${proto}://${host}`;
}

export function isGitHubOAuthConfigured(): boolean {
  return Boolean(process.env.GITHUB_CLIENT_ID?.trim() && process.env.GITHUB_CLIENT_SECRET?.trim());
}

export function sealGitHubSessionCookieValue(session: SealedGitHubSession): string {
  const envelope = sealPayloadAes256Gcm(session, GITHUB_COOKIE_AAD, 'vault-aes256gcm-v1');
  return Buffer.from(JSON.stringify(envelope), 'utf8').toString('base64url');
}

export function unsealGitHubSessionCookieValue(rawCookie: string | undefined): SealedGitHubSession | null {
  if (!rawCookie || !rawCookie.trim()) return null;
  try {
    const json = Buffer.from(rawCookie.trim(), 'base64url').toString('utf8');
    const envelope = JSON.parse(json) as SealedCiphertextEnvelope;
    const decoded = unsealPayloadAes256Gcm<SealedGitHubSession>(
      envelope,
      GITHUB_COOKIE_AAD,
      'vault-aes256gcm-v1',
    );
    if (!decoded || typeof decoded.token !== 'string' || !decoded.token.trim()) return null;
    return decoded;
  } catch {
    return null;
  }
}

async function githubApiFetch<T>(
  token: string,
  apiPath: string,
  init: RequestInit = {},
): Promise<T> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    throw new Error('GitHub authentication required.');
  }
  const res = await fetch(`${GITHUB_API_BASE}${apiPath}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${cleanToken}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Agent-Kova-Code-Studio/1.0',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
    signal: init.signal ?? AbortSignal.timeout(25_000),
  });
  const text = await res.text();
  let data: unknown = {};
  if (text.trim()) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text.slice(0, 300) };
    }
  }
  if (!res.ok) {
    const msg =
      typeof (data as { message?: string })?.message === 'string'
        ? (data as { message: string }).message
        : `GitHub API HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export async function fetchGitHubUserProfile(token: string): Promise<GitHubUserSummary> {
  const cached = serverUserCache.get(token);
  if (cached && Date.now() < cached.expiresAtMs) {
    return cached.user;
  }
  const data = await githubApiFetch<{
    login: string;
    name?: string | null;
    avatar_url?: string | null;
  }>(token, '/user');
  const user: GitHubUserSummary = {
    login: data.login,
    name: data.name || undefined,
    avatarUrl: data.avatar_url || undefined,
  };
  serverUserCache.set(token, { user, expiresAtMs: Date.now() + 5 * 60 * 1000 });
  return user;
}

export async function resolveGitHubTokenForRequest(req: Request): Promise<{
  token: string;
  source: 'pat_header' | 'oauth_cookie' | 'pat_session' | 'server_env';
  user: GitHubUserSummary | null;
} | null> {
  const headerPat = (req.header('x-github-token') || '').trim();
  if (headerPat) {
    return { token: headerPat, source: 'pat_header', user: null };
  }

  const cookies = parseCookies(req.headers.cookie);
  const sealed = unsealGitHubSessionCookieValue(cookies[GITHUB_SESSION_COOKIE]);
  if (sealed) {
    return {
      token: sealed.token,
      source: sealed.source,
      user: sealed.user,
    };
  }

  const serverPat = (process.env.GITHUB_TOKEN || '').trim();
  if (!serverPat) return null;

  const access = await checkSalesOutboundAccess(extractBearerToken(req.headers.authorization));
  if (access.allowed || isLoopbackRequest(req)) {
    return { token: serverPat, source: 'server_env', user: null };
  }

  return null;
}

export async function getGitHubAuthStatus(req: Request): Promise<GitHubAuthStatus> {
  const oauthAppConfigured = isGitHubOAuthConfigured();
  const cookies = parseCookies(req.headers.cookie);
  const sealed = unsealGitHubSessionCookieValue(cookies[GITHUB_SESSION_COOKIE]);
  const serverTokenConfigured = Boolean(process.env.GITHUB_TOKEN?.trim());

  if (sealed) {
    return {
      connected: true,
      source: sealed.source,
      oauthAppConfigured,
      serverTokenConfigured,
      user: sealed.user,
    };
  }

  const resolved = await resolveGitHubTokenForRequest(req);
  if (resolved) {
    let user = resolved.user;
    if (!user && resolved.source === 'server_env') {
      try {
        user = await fetchGitHubUserProfile(resolved.token);
      } catch {
        user = null;
      }
    }
    return {
      connected: true,
      source: resolved.source === 'pat_header' ? 'pat_session' : resolved.source,
      oauthAppConfigured,
      serverTokenConfigured,
      user,
    };
  }

  return {
    connected: false,
    source: 'none',
    oauthAppConfigured,
    serverTokenConfigured,
    user: null,
  };
}

export function buildGitHubOAuthStart(req: Request): {
  authorizeUrl: string;
  stateCookieHeader: string;
} {
  const clientId = (process.env.GITHUB_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GITHUB_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    throw new Error(
      '1-click GitHub OAuth requires GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET on the server. Connect with a Personal Access Token instead.',
    );
  }
  const state = signCapabilityToken('gh-oauth', 10 * 60 * 1000, 'run-capability-v1');
  const redirectUri = `${getRequestOrigin(req)}/api/github/auth/callback`;
  const url = new URL('https://github.com/login/oauth/authorize');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', 'repo read:user');
  url.searchParams.set('state', state);

  const secure = isSecureRequest(req);
  const stateCookieHeader = serializeCookie(GITHUB_OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: secure ? 'None' : 'Lax',
    secure,
    partitioned: secure,
    maxAge: 600,
    path: '/',
  });

  return {
    authorizeUrl: url.toString(),
    stateCookieHeader,
  };
}

export async function completeGitHubOAuthCallback(req: Request): Promise<{
  sessionCookieHeader: string;
  clearStateCookieHeader: string;
  user: GitHubUserSummary;
}> {
  const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
  const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
  const oauthErr = typeof req.query.error === 'string' ? req.query.error.trim() : '';
  if (oauthErr) {
    throw new Error(
      typeof req.query.error_description === 'string'
        ? req.query.error_description
        : `GitHub authorization declined (${oauthErr}).`,
    );
  }
  if (!code || !state) {
    throw new Error('Missing OAuth code or state parameter from GitHub callback.');
  }

  const cookies = parseCookies(req.headers.cookie);
  const expectedState = cookies[GITHUB_OAUTH_STATE_COOKIE];
  if (!expectedState || expectedState !== state || !verifyCapabilityToken(state, 'gh-oauth')) {
    throw new Error('Invalid or expired GitHub OAuth state parameter. Please try connecting again.');
  }

  const clientId = (process.env.GITHUB_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GITHUB_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    throw new Error('Server GitHub OAuth credentials are not configured.');
  }

  const redirectUri = `${getRequestOrigin(req)}/api/github/auth/callback`;
  const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
      state,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const tokenData = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(
      tokenData.error_description || tokenData.error || `GitHub token exchange failed (${tokenRes.status}).`,
    );
  }

  const user = await fetchGitHubUserProfile(tokenData.access_token);
  const sealedValue = sealGitHubSessionCookieValue({
    token: tokenData.access_token,
    source: 'oauth_cookie',
    user,
    connectedAt: new Date().toISOString(),
  });

  const secure = isSecureRequest(req);
  const sessionCookieHeader = serializeCookie(GITHUB_SESSION_COOKIE, sealedValue, {
    httpOnly: true,
    sameSite: secure ? 'None' : 'Lax',
    secure,
    partitioned: secure,
    maxAge: 7 * 24 * 3600,
    path: '/',
  });
  const clearStateCookieHeader = serializeCookie(GITHUB_OAUTH_STATE_COOKIE, '', {
    httpOnly: true,
    sameSite: secure ? 'None' : 'Lax',
    secure,
    partitioned: secure,
    maxAge: 0,
    path: '/',
  });

  return { sessionCookieHeader, clearStateCookieHeader, user };
}

export async function createPatSessionCookie(
  req: Request,
  pat: string,
): Promise<{ sessionCookieHeader: string; user: GitHubUserSummary }> {
  const clean = pat.trim();
  if (!clean) {
    throw new Error('Provide a valid GitHub Personal Access Token.');
  }
  const user = await fetchGitHubUserProfile(clean);
  const sealedValue = sealGitHubSessionCookieValue({
    token: clean,
    source: 'pat_session',
    user,
    connectedAt: new Date().toISOString(),
  });
  const secure = isSecureRequest(req);
  const sessionCookieHeader = serializeCookie(GITHUB_SESSION_COOKIE, sealedValue, {
    httpOnly: true,
    sameSite: secure ? 'None' : 'Lax',
    secure,
    partitioned: secure,
    maxAge: 7 * 24 * 3600,
    path: '/',
  });
  return { sessionCookieHeader, user };
}

export function buildDisconnectGitHubCookie(req: Request): string {
  const secure = isSecureRequest(req);
  return serializeCookie(GITHUB_SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: secure ? 'None' : 'Lax',
    secure,
    partitioned: secure,
    maxAge: 0,
    path: '/',
  });
}

export async function listAccessibleGitHubRepos(
  token: string,
  query?: string,
): Promise<GitHubRepoSummary[]> {
  const data = await githubApiFetch<
    Array<{
      full_name: string;
      name: string;
      default_branch: string;
      private: boolean;
      description?: string | null;
      html_url: string;
      updated_at?: string;
      owner?: { login?: string };
      permissions?: { push?: boolean; admin?: boolean };
    }>
  >(
    token,
    '/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member',
  );

  const q = (query || '').trim().toLowerCase();
  const mapped: GitHubRepoSummary[] = data
    .map((r) => {
      const [fallbackOwner, fallbackRepo] = (r.full_name || '').split('/');
      return {
        fullName: r.full_name,
        owner: r.owner?.login || fallbackOwner || '',
        repo: r.name || fallbackRepo || '',
        defaultBranch: r.default_branch || 'main',
        isPrivate: Boolean(r.private),
        description: (r.description || '').slice(0, 220),
        htmlUrl: r.html_url,
        updatedAt: r.updated_at || '',
        canPush: r.permissions ? Boolean(r.permissions.push || r.permissions.admin) : true,
      };
    })
    .filter((r) => r.owner && r.repo);

  if (!q) return mapped;
  return mapped.filter(
    (r) =>
      r.fullName.toLowerCase().includes(q) ||
      r.description.toLowerCase().includes(q),
  );
}

export async function listGitHubRepoBranches(
  token: string,
  ownerRepoSlugOrOwner: string,
  maybeRepo?: string,
): Promise<GitHubBranchSummary[]> {
  const check = maybeRepo
    ? validateGitHubRepoSlug(`${ownerRepoSlugOrOwner}/${maybeRepo}`)
    : validateGitHubRepoSlug(ownerRepoSlugOrOwner);
  if (!check.ok || !check.owner || !check.repo) {
    throw new Error(check.error || 'Invalid GitHub repository.');
  }

  const branches = await githubApiFetch<
    Array<{
      name: string;
      commit?: { sha?: string };
      protected?: boolean;
    }>
  >(
    token,
    `/repos/${encodeURIComponent(check.owner)}/${encodeURIComponent(check.repo)}/branches?per_page=100`,
  );

  return branches.map((b) => ({
    name: b.name,
    commitSha: b.commit?.sha || '',
    isProtected: Boolean(b.protected),
  }));
}

function filePriorityScore(relPath: string): number {
  const lower = relPath.toLowerCase();
  if (lower === 'package.json') return 1000;
  if (lower === 'tsconfig.json' || lower === 'vite.config.ts' || lower === 'vercel.json') return 950;
  if (lower === 'readme.md' || lower === '.env.example') return 900;
  if (/^(src|server|app|lib)\//i.test(lower)) {
    const depth = lower.split('/').length;
    return 850 - depth * 12;
  }
  if (/(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|composer\.lock)$/i.test(lower)) return 10;
  if (/\.test\.(ts|tsx|js|jsx|mjs)$/i.test(lower)) return 720;
  return 600 - lower.split('/').length * 10;
}

/**
 * Normalizes and prioritizes Git tree blob entries for loading into Code Studio's virtual workspace.
 */
export function selectGitHubFilesForImport(
  treeEntries: GitHubTreeItem[],
  options: {
    subdir?: string;
    requestedPaths?: string[];
    maxFiles?: number;
    gitignoreRules?: GitignoreRule[];
    subdirGitignoreRules?: GitignoreRule[];
  } = {},
): {
  selected: Array<{ repoPath: string; projectPath: string; sha: string; size: number }>;
  totalMatchingFiles: number;
  truncated: boolean;
} {
  const cleanSubdir = (options.subdir || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  const subdirPrefix = cleanSubdir ? `${cleanSubdir}/` : '';
  const requestedSet =
    Array.isArray(options.requestedPaths) && options.requestedPaths.length > 0
      ? new Set(options.requestedPaths.map((p) => p.replace(/^\/+/, '')))
      : null;

  const candidates: Array<{ repoPath: string; projectPath: string; sha: string; size: number }> = [];

  for (const item of treeEntries) {
    if (item.type !== 'blob' || !item.path || !item.sha) continue;
    const repoPath = item.path.replace(/\\/g, '/').replace(/^\/+/, '');
    if (subdirPrefix && !repoPath.startsWith(subdirPrefix)) continue;

    const relativePath = subdirPrefix ? repoPath.slice(subdirPrefix.length) : repoPath;
    if (!relativePath) continue;
    // Match root .gitignore strictly against repo-root paths so rules like `/README.md` or `/config/` don't falsely exclude subfolder files.
    if (shouldIgnoreImportedPath(repoPath, options.gitignoreRules)) continue;
    if (shouldIgnoreImportedPath(relativePath, options.subdirGitignoreRules)) continue;
    if (requestedSet && !requestedSet.has(relativePath) && !requestedSet.has(repoPath)) continue;
    if (typeof item.size === 'number' && item.size > MAX_VIRTUAL_FILE_BYTES) continue;

    let safeProjectPath: string;
    try {
      safeProjectPath = normalizeVirtualPath(relativePath);
    } catch {
      continue;
    }

    candidates.push({
      repoPath,
      projectPath: safeProjectPath,
      sha: item.sha,
      size: item.size ?? 0,
    });
  }

  candidates.sort((a, b) => {
    const scoreDiff = filePriorityScore(b.projectPath) - filePriorityScore(a.projectPath);
    if (scoreDiff !== 0) return scoreDiff;
    return a.projectPath.localeCompare(b.projectPath);
  });

  const cap = Math.max(1, Math.min(MAX_VIRTUAL_FILES, options.maxFiles ?? MAX_VIRTUAL_FILES));
  return {
    selected: candidates.slice(0, cap),
    totalMatchingFiles: candidates.length,
    truncated: candidates.length > cap,
  };
}

export async function importGitHubRepository(
  token: string,
  input: {
    ownerRepo: string;
    branch?: string;
    subdir?: string;
    paths?: string[];
  },
): Promise<GitHubImportResult> {
  const slugCheck = validateGitHubRepoSlug(input.ownerRepo);
  if (!slugCheck.ok || !slugCheck.owner || !slugCheck.repo) {
    throw new Error(slugCheck.error || 'Invalid repository owner/name.');
  }
  const { owner, repo } = slugCheck;
  const repoBase = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  const repoMeta = await githubApiFetch<{
    name: string;
    full_name: string;
    default_branch: string;
    html_url: string;
  }>(token, repoBase);

  const requestedBranch = (input.branch || repoMeta.default_branch || 'main').trim();
  const branchCheck = validateGitBranchName(requestedBranch);
  if (!branchCheck.ok || !branchCheck.branch) {
    throw new Error(branchCheck.error || 'Invalid branch name.');
  }

  const refData = await githubApiFetch<{ object: { sha: string } }>(
    token,
    `${repoBase}/git/ref/heads/${encodeURIComponent(branchCheck.branch)}`,
  );
  const commitSha = refData.object.sha;
  const commitData = await githubApiFetch<{ tree: { sha: string } }>(
    token,
    `${repoBase}/git/commits/${commitSha}`,
  );

  const treeData = await githubApiFetch<{
    tree: GitHubTreeItem[];
    truncated?: boolean;
  }>(token, `${repoBase}/git/trees/${commitData.tree.sha}?recursive=1`);

  const blobItems = (treeData.tree || []).filter((t) => t.type === 'blob');

  const fetchGitignoreRules = async (blobSha?: string): Promise<GitignoreRule[]> => {
    if (!blobSha) return [];
    try {
      const giBlob = await githubApiFetch<{ content?: string; encoding?: string }>(
        token,
        `${repoBase}/git/blobs/${blobSha}`,
      );
      const giText =
        giBlob.encoding === 'base64' && typeof giBlob.content === 'string'
          ? Buffer.from(giBlob.content.replace(/\n/g, ''), 'base64').toString('utf8')
          : typeof giBlob.content === 'string'
            ? giBlob.content
            : '';
      return giText ? parseGitignoreRules(giText.slice(0, 32_000)) : [];
    } catch {
      return [];
    }
  };

  const cleanSubdirForIgnore = (input.subdir || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  const rootGitignore = blobItems.find((t) => t.path === '.gitignore');
  const subdirGitignore = cleanSubdirForIgnore
    ? blobItems.find((t) => t.path === `${cleanSubdirForIgnore}/.gitignore`)
    : undefined;

  // Parse root (and optional subdir) .gitignore so ignored artifacts (dist, dev-dist, logs, etc.) are excluded automatically
  const [gitignoreRules, subdirGitignoreRules] = await Promise.all([
    fetchGitignoreRules(rootGitignore?.sha),
    fetchGitignoreRules(subdirGitignore?.sha),
  ]);

  const { selected, totalMatchingFiles, truncated } = selectGitHubFilesForImport(
    treeData.tree || [],
    {
      subdir: input.subdir,
      requestedPaths: input.paths,
      maxFiles: MAX_VIRTUAL_FILES,
      gitignoreRules,
      subdirGitignoreRules,
    },
  );

  if (selected.length === 0) {
    throw new Error(
      input.subdir
        ? `No supported text/code files found inside "${input.subdir}" on ${owner}/${repo}@${branchCheck.branch}.`
        : `No supported text/code files found in ${owner}/${repo}@${branchCheck.branch}.`,
    );
  }

  const files: VirtualProjectFile[] = [];
  const batchSize = 8;
  for (let i = 0; i < selected.length; i += batchSize) {
    const batch = selected.slice(i, i + batchSize);
    const loaded = await Promise.all(
      batch.map(async (entry) => {
        const blob = await githubApiFetch<{
          content?: string;
          encoding?: string;
          size?: number;
        }>(token, `${repoBase}/git/blobs/${entry.sha}`);

        let decoded = '';
        if (blob.encoding === 'base64' && typeof blob.content === 'string') {
          decoded = Buffer.from(blob.content.replace(/\n/g, ''), 'base64').toString('utf8');
        } else if (typeof blob.content === 'string') {
          decoded = blob.content;
        }
        if (decoded.includes('\u0000')) {
          return null;
        }
        return {
          path: entry.projectPath,
          content: decoded.slice(0, MAX_VIRTUAL_FILE_BYTES),
          language: inferLanguageFromPath(entry.projectPath),
        } satisfies VirtualProjectFile;
      }),
    );
    for (const file of loaded) {
      if (file) files.push(file);
    }
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  const cleanSubdir = (input.subdir || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');

  const githubLink: CodeProjectGitHubLink = {
    owner,
    repo,
    branch: branchCheck.branch,
    defaultBranch: repoMeta.default_branch || branchCheck.branch,
    subdir: cleanSubdir || undefined,
    lastCommitSha: commitSha,
    lastSyncedAt: new Date().toISOString(),
    repoUrl: repoMeta.html_url || `https://github.com/${owner}/${repo}`,
  };

  return {
    projectName: cleanSubdir ? `${repo}/${cleanSubdir.split('/').pop()}` : repo,
    files,
    truncated: Boolean(truncated || treeData.truncated),
    totalMatchingFiles,
    totalRepoFiles: blobItems.length,
    githubLink,
  };
}

export async function pushProjectToGitHubWithToken(
  token: string,
  input: {
    ownerRepo: string;
    branch: string;
    baseBranch?: string;
    commitMessage: string;
    createPullRequest?: boolean;
    prTitle?: string;
    files: VirtualProjectFile[];
    subdir?: string;
    deletedPaths?: string[];
  },
): Promise<GitHubPushResult> {
  const slugCheck = validateGitHubRepoSlug(input.ownerRepo);
  if (!slugCheck.ok || !slugCheck.owner || !slugCheck.repo) {
    throw new Error(slugCheck.error || 'Invalid repository slug (use owner/repo).');
  }
  const branchCheck = validateGitBranchName(input.branch);
  if (!branchCheck.ok || !branchCheck.branch) {
    throw new Error(branchCheck.error || 'Invalid target branch.');
  }
  const baseCheck = validateGitBranchName(input.baseBranch || 'main');
  if (!baseCheck.ok || !baseCheck.branch) {
    throw new Error(baseCheck.error || 'Invalid base branch.');
  }
  if (!Array.isArray(input.files) || input.files.length === 0) {
    throw new Error('Project has no files to push.');
  }

  const { owner, repo } = slugCheck;
  const repoBase = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const cleanSubdir = (input.subdir || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  const prefix = cleanSubdir ? `${cleanSubdir}/` : '';
  const commitMessage = (input.commitMessage || '').trim() || 'feat: push changes from Kova Code Studio';

  let branchExists = true;
  let parentSha: string;
  try {
    const targetRef = await githubApiFetch<{ object: { sha: string } }>(
      token,
      `${repoBase}/git/ref/heads/${encodeURIComponent(branchCheck.branch)}`,
    );
    parentSha = targetRef.object.sha;
  } catch {
    branchExists = false;
    const baseRef = await githubApiFetch<{ object: { sha: string } }>(
      token,
      `${repoBase}/git/ref/heads/${encodeURIComponent(baseCheck.branch)}`,
    );
    parentSha = baseRef.object.sha;
  }

  const parentCommit = await githubApiFetch<{ tree: { sha: string } }>(
    token,
    `${repoBase}/git/commits/${parentSha}`,
  );

  const filesToPush = input.files.slice(0, MAX_VIRTUAL_FILES);
  const treeItems: Array<{
    path: string;
    mode: '100644';
    type: 'blob';
    sha: string | null;
  }> = [];

  const batchSize = 8;
  for (let i = 0; i < filesToPush.length; i += batchSize) {
    const batch = filesToPush.slice(i, i + batchSize);
    const created = await Promise.all(
      batch.map(async (file) => {
        const safeRel = normalizeVirtualPath(file.path);
        const fullRepoPath = `${prefix}${safeRel}`;
        const blob = await githubApiFetch<{ sha: string }>(token, `${repoBase}/git/blobs`, {
          method: 'POST',
          body: JSON.stringify({
            content: typeof file.content === 'string' ? file.content.slice(0, MAX_VIRTUAL_FILE_BYTES) : '',
            encoding: 'utf-8',
          }),
        });
        return {
          path: fullRepoPath,
          mode: '100644' as const,
          type: 'blob' as const,
          sha: blob.sha,
        };
      }),
    );
    treeItems.push(...created);
  }

  if (Array.isArray(input.deletedPaths)) {
    const existingSet = new Set(treeItems.map((t) => t.path));
    for (const delRaw of input.deletedPaths.slice(0, 32)) {
      if (typeof delRaw !== 'string') continue;
      let safeDel: string;
      try {
        safeDel = `${prefix}${normalizeVirtualPath(delRaw)}`;
      } catch {
        continue;
      }
      if (!existingSet.has(safeDel)) {
        treeItems.push({
          path: safeDel,
          mode: '100644',
          type: 'blob',
          sha: null,
        });
      }
    }
  }

  const newTree = await githubApiFetch<{ sha: string }>(token, `${repoBase}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({
      base_tree: parentCommit.tree.sha,
      tree: treeItems,
    }),
  });

  const newCommit = await githubApiFetch<{ sha: string }>(token, `${repoBase}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({
      message: commitMessage,
      tree: newTree.sha,
      parents: [parentSha],
    }),
  });

  if (branchExists) {
    await githubApiFetch(
      token,
      `${repoBase}/git/refs/heads/${encodeURIComponent(branchCheck.branch)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ sha: newCommit.sha, force: false }),
      },
    );
  } else {
    await githubApiFetch(token, `${repoBase}/git/refs`, {
      method: 'POST',
      body: JSON.stringify({
        ref: `refs/heads/${branchCheck.branch}`,
        sha: newCommit.sha,
      }),
    });
  }

  let prUrl: string | undefined;
  if (input.createPullRequest && branchCheck.branch !== baseCheck.branch) {
    const pr = await githubApiFetch<{ html_url: string }>(token, `${repoBase}/pulls`, {
      method: 'POST',
      body: JSON.stringify({
        title: (input.prTitle || commitMessage).slice(0, 180),
        head: branchCheck.branch,
        base: baseCheck.branch,
        body: `Created from **Kova Code Studio** (${treeItems.length} file changes synced).`,
      }),
    });
    prUrl = pr.html_url;
  }

  const repoUrl = `https://github.com/${owner}/${repo}`;
  return {
    repoUrl,
    commitSha: newCommit.sha,
    branchUrl: `${repoUrl}/tree/${encodeURIComponent(branchCheck.branch)}`,
    prUrl,
    filesCommitted: filesToPush.length,
  };
}
