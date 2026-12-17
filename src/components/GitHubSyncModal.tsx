import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FolderGit2,
  GitBranch,
  GitPullRequest,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  connectGitHubWithPatSession,
  disconnectGitHubSession,
  fetchGitHubAuthStatus,
  fetchGitHubBranches,
  fetchGitHubRepos,
  importGitHubRepoIntoStudio,
  openGitHubOAuthPopup,
  pushStudioProjectViaServer,
  validateGitBranchName,
  validateGitHubRepoSlug,
  type GitHubAuthStatusResponse,
  type GitHubBranchSummary,
  type GitHubImportResponse,
  type GitHubPushResult,
  type GitHubRepoSummary,
} from '../lib/githubSync';
import { getFirebaseIdToken } from '../lib/firebase';
import type { CodeFileDiff, CodeProject, VirtualProjectFile } from '../lib/types';

interface GitHubSyncModalProps {
  open: boolean;
  initialTab?: 'push' | 'import';
  activeProject: CodeProject;
  projectDiffs: CodeFileDiff[];
  deletedBaselinePaths: string[];
  onClose: () => void;
  onImportedProject: (
    imported: GitHubImportResponse,
    mode: 'new_project' | 'replace_current',
  ) => void;
  onPushComplete: (result: GitHubPushResult, branch: string, owner: string, repo: string) => void;
}

export function GitHubSyncModal({
  open,
  initialTab = 'push',
  activeProject,
  projectDiffs,
  deletedBaselinePaths,
  onClose,
  onImportedProject,
  onPushComplete,
}: GitHubSyncModalProps) {
  const [tab, setTab] = useState<'push' | 'import'>(initialTab);
  const [authStatus, setAuthStatus] = useState<GitHubAuthStatusResponse | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(false);

  const [repos, setRepos] = useState<GitHubRepoSummary[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [branches, setBranches] = useState<GitHubBranchSummary[]>([]);
  const [loadingBranches, setLoadingBranches] = useState(false);

  const [patInput, setPatInput] = useState('');
  const [patBusy, setPatBusy] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);

  // Import state
  const [importRepoSlug, setImportRepoSlug] = useState('');
  const [importBranch, setImportBranch] = useState('main');
  const [importSubdir, setImportSubdir] = useState('');
  const [importTargetMode, setImportTargetMode] = useState<'new_project' | 'replace_current'>(
    'new_project',
  );
  const [importing, setImporting] = useState(false);

  // Push state
  const [pushRepoSlug, setPushRepoSlug] = useState('');
  const [pushBranch, setPushBranch] = useState('kova/update');
  const [pushBaseBranch, setPushBaseBranch] = useState('main');
  const [pushSubdir, setPushSubdir] = useState('');
  const [pushCommitMsg, setPushCommitMsg] = useState('');
  const [pushCreatePr, setPushCreatePr] = useState(true);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushResult, setPushResult] = useState<GitHubPushResult | null>(null);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setErrorMsg(null);
    setPushResult(null);

    const linked = activeProject.githubLink;
    if (linked) {
      const slug = `${linked.owner}/${linked.repo}`;
      setPushRepoSlug(slug);
      setImportRepoSlug(slug);
      setPushBaseBranch(linked.defaultBranch || linked.branch || 'main');
      setPushBranch(linked.branch && linked.branch !== linked.defaultBranch ? linked.branch : 'kova/update');
      setPushSubdir(linked.subdir || '');
      setImportBranch(linked.branch || linked.defaultBranch || 'main');
      setImportSubdir(linked.subdir || '');
    } else {
      setPushCommitMsg(`Update ${activeProject.name} via Kova Code Studio`);
    }
    setPushCommitMsg((prev) => prev || `Update ${activeProject.name} via Kova Code Studio`);
    void refreshAuthAndRepos();
  }, [open, initialTab, activeProject]);

  const refreshAuthAndRepos = async () => {
    setLoadingAuth(true);
    try {
      const idToken = await getFirebaseIdToken();
      const st = await fetchGitHubAuthStatus(idToken);
      setAuthStatus(st);
      if (st.connected) {
        setLoadingRepos(true);
        try {
          const list = await fetchGitHubRepos({ idToken });
          setRepos(list.repos);
        } catch {
          setRepos([]);
        } finally {
          setLoadingRepos(false);
        }
      } else {
        setRepos([]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to check GitHub connection.');
    } finally {
      setLoadingAuth(false);
    }
  };

  const loadBranchesForSlug = async (slug: string, forTab: 'import' | 'push') => {
    const check = validateGitHubRepoSlug(slug);
    if (!check.ok || !check.owner || !check.repo) return;
    setLoadingBranches(true);
    try {
      const idToken = await getFirebaseIdToken();
      const list = await fetchGitHubBranches({ owner: check.owner, repo: check.repo, idToken });
      setBranches(list);
      const repoMatch = repos.find((r) => r.fullName.toLowerCase() === `${check.owner}/${check.repo}`.toLowerCase());
      if (forTab === 'import' && list.length > 0) {
        const def = repoMatch?.defaultBranch || list[0].name;
        setImportBranch(def);
      } else if (forTab === 'push' && repoMatch?.defaultBranch) {
        setPushBaseBranch(repoMatch.defaultBranch);
      }
    } catch {
      setBranches([]);
    } finally {
      setLoadingBranches(false);
    }
  };

  const handleConnectOAuth = async () => {
    setErrorMsg(null);
    setOauthBusy(true);
    try {
      const res = await openGitHubOAuthPopup();
      if (!res.ok) {
        setErrorMsg(res.error || 'GitHub OAuth failed.');
      }
      await refreshAuthAndRepos();
    } finally {
      setOauthBusy(false);
    }
  };

  const handleConnectPat = async () => {
    if (!patInput.trim()) {
      setErrorMsg('Paste a GitHub Personal Access Token (repo scope).');
      return;
    }
    setErrorMsg(null);
    setPatBusy(true);
    try {
      await connectGitHubWithPatSession(patInput.trim());
      setPatInput('');
      await refreshAuthAndRepos();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to verify GitHub token.');
    } finally {
      setPatBusy(false);
    }
  };

  const handleDisconnect = async () => {
    await disconnectGitHubSession();
    setRepos([]);
    await refreshAuthAndRepos();
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const repoCheck = validateGitHubRepoSlug(importRepoSlug);
    if (!repoCheck.ok || !repoCheck.owner || !repoCheck.repo) {
      setErrorMsg(repoCheck.error || 'Select or enter owner/repo.');
      return;
    }
    const brCheck = validateGitBranchName(importBranch || 'main');
    if (!brCheck.ok || !brCheck.branch) {
      setErrorMsg(brCheck.error || 'Invalid branch name.');
      return;
    }
    setImporting(true);
    try {
      const idToken = await getFirebaseIdToken();
      const imported = await importGitHubRepoIntoStudio({
        ownerRepo: `${repoCheck.owner}/${repoCheck.repo}`,
        branch: brCheck.branch,
        subdir: importSubdir.trim() || undefined,
        idToken,
      });
      onImportedProject(imported, importTargetMode);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to pull files from GitHub.');
    } finally {
      setImporting(false);
    }
  };

  const handlePushSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setPushResult(null);

    const repoCheck = validateGitHubRepoSlug(pushRepoSlug);
    if (!repoCheck.ok || !repoCheck.owner || !repoCheck.repo) {
      setErrorMsg(repoCheck.error || 'Enter a valid GitHub repository (owner/repo).');
      return;
    }
    const brCheck = validateGitBranchName(pushBranch);
    if (!brCheck.ok || !brCheck.branch) {
      setErrorMsg(brCheck.error || 'Enter a valid target branch.');
      return;
    }
    const baseCheck = validateGitBranchName(pushBaseBranch || 'main');
    if (!baseCheck.ok || !baseCheck.branch) {
      setErrorMsg(baseCheck.error || 'Enter a valid base branch.');
      return;
    }

    setPushBusy(true);
    try {
      const idToken = await getFirebaseIdToken();
      const result = await pushStudioProjectViaServer({
        ownerRepo: `${repoCheck.owner}/${repoCheck.repo}`,
        branch: brCheck.branch,
        baseBranch: baseCheck.branch,
        commitMessage: pushCommitMsg.trim() || `Update ${activeProject.name} via Kova Code Studio`,
        createPullRequest: pushCreatePr,
        subdir: pushSubdir.trim() || undefined,
        files: activeProject.files as VirtualProjectFile[],
        deletedPaths: deletedBaselinePaths,
        idToken,
      });
      setPushResult(result);
      onPushComplete(result, brCheck.branch, repoCheck.owner, repoCheck.repo);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'GitHub push failed.');
    } finally {
      setPushBusy(false);
    }
  };

  if (!open) return null;

  const isConnected = Boolean(authStatus?.connected);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="GitHub Studio Sync"
    >
      <div className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                GitHub Studio Sync (Pull, Edit &amp; Push)
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Encrypted OAuth session or PAT · non-destructive <code>base_tree</code> commits
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close GitHub sync modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Connection Status Banner */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0B0F19] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                {loadingAuth ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />
                ) : (
                  <ShieldCheck
                    className={`w-4 h-4 ${
                      isConnected
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-400'
                    }`}
                  />
                )}
                {isConnected ? (
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Connected as @{authStatus?.user?.login || 'github-user'}{' '}
                    <span className="font-normal text-[11px] text-slate-500 dark:text-slate-400">
                      ({authStatus?.source === 'oauth_cookie'
                        ? 'OAuth Session'
                        : authStatus?.source === 'server_env'
                          ? 'Server Token'
                          : 'Encrypted Session PAT'})
                    </span>
                  </span>
                ) : (
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Not connected to GitHub yet
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {authStatus?.oauthAppConfigured && (
                  <button
                    type="button"
                    disabled={oauthBusy}
                    onClick={() => void handleConnectOAuth()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-white bg-zinc-900 hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 rounded-md cursor-pointer"
                  >
                    {oauthBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <GitBranch className="w-3 h-3" />}
                    {isConnected ? 'Switch Account' : 'Connect GitHub OAuth'}
                  </button>
                )}
                {isConnected && authStatus?.source !== 'server_env' && (
                  <button
                    type="button"
                    onClick={() => void handleDisconnect()}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-md cursor-pointer"
                  >
                    <LogOut className="w-3 h-3" />
                    Disconnect
                  </button>
                )}
              </div>
            </div>

            {(!isConnected || !authStatus?.oauthAppConfigured) && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <input
                    type="password"
                    value={patInput}
                    onChange={(e) => setPatInput(e.target.value)}
                    placeholder="Paste GitHub PAT (ghp_... / github_pat_... with repo scope)"
                    autoComplete="off"
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    disabled={patBusy}
                    onClick={() => void handleConnectPat()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg cursor-pointer shrink-0"
                  >
                    {patBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3 h-3" />}
                    Verify &amp; Save Cookie
                  </button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                  <span>
                    {authStatus?.serverTokenConfigured && !isConnected
                      ? 'Server GITHUB_TOKEN found — sign in with your authorized account or paste a PAT.'
                      : 'Encrypted with AES-256-GCM in an HttpOnly cookie (or set GITHUB_TOKEN in Vercel/server env).'}
                  </span>
                  <span className="inline-flex items-center gap-2.5 shrink-0">
                    <a
                      href="https://github.com/settings/tokens/new?scopes=repo,read:user&description=Agent%20Kova%20Code%20Studio"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                    >
                      Get Classic PAT
                      <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                    </a>
                    <a
                      href="https://github.com/settings/personal-access-tokens/new"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                    >
                      Fine-Grained PAT
                      <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                    </a>
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Mode Tabs: Push vs Pull/Import */}
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setTab('push');
                setErrorMsg(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                tab === 'push'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              Push Changes ({activeProject.files.length} files)
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('import');
                setErrorMsg(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                tab === 'import'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Pull / Import Repo
            </button>
          </div>

          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {errorMsg}
            </div>
          )}

          {pushResult && tab === 'push' && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200 space-y-1.5">
              <div className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="w-4 h-4" />
                Pushed {pushResult.filesCommitted} files · Commit {pushResult.commitSha.slice(0, 7)}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <a
                  href={pushResult.branchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 underline font-medium"
                >
                  Open Branch
                  <ExternalLink className="w-3 h-3" />
                </a>
                {pushResult.prUrl && (
                  <a
                    href={pushResult.prUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 underline font-medium"
                  >
                    Open Pull Request
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          )}

          {tab === 'import' ? (
            <form onSubmit={(e) => void handleImportSubmit(e)} className="space-y-3">
              {repos.length > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="gh-import-picker"
                      className="text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Your Repositories
                    </label>
                    <button
                      type="button"
                      onClick={() => void refreshAuthAndRepos()}
                      className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {loadingRepos ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                      Refresh
                    </button>
                  </div>
                  <select
                    id="gh-import-picker"
                    value={importRepoSlug}
                    onChange={(e) => {
                      const val = e.target.value;
                      setImportRepoSlug(val);
                      if (val) void loadBranchesForSlug(val, 'import');
                    }}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  >
                    <option value="">— Select repository —</option>
                    {repos.map((r) => (
                      <option key={r.fullName} value={r.fullName}>
                        {r.fullName} {r.isPrivate ? '🔒' : ''} ({r.defaultBranch})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="gh-import-slug"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Repository (owner/repo)
                  </label>
                  <input
                    id="gh-import-slug"
                    type="text"
                    value={importRepoSlug}
                    onChange={(e) => setImportRepoSlug(e.target.value)}
                    placeholder="Prasad-PingFederate/agent-kova"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="gh-import-branch"
                      className="text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Branch
                    </label>
                    {loadingBranches && <Loader2 className="w-3 h-3 animate-spin text-slate-400" />}
                  </div>
                  {branches.length > 0 ? (
                    <select
                      id="gh-import-branch"
                      value={importBranch}
                      onChange={(e) => setImportBranch(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                    >
                      {branches.map((b) => (
                        <option key={b.name} value={b.name}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id="gh-import-branch"
                      type="text"
                      value={importBranch}
                      onChange={(e) => setImportBranch(e.target.value)}
                      placeholder="main"
                      className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                    />
                  )}
                </div>
              </div>

              <div>
                <label
                  htmlFor="gh-import-subdir"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Optional Subfolder (recommended for large monorepos; up to 64 files loaded)
                </label>
                <input
                  id="gh-import-subdir"
                  type="text"
                  value={importSubdir}
                  onChange={(e) => setImportSubdir(e.target.value)}
                  placeholder="e.g. src/components or leave blank for repo root"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="flex items-center gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
                  <input
                    type="radio"
                    name="importMode"
                    checked={importTargetMode === 'new_project'}
                    onChange={() => setImportTargetMode('new_project')}
                    className="accent-[#1D4ED8]"
                  />
                  <span>Create new linked project</span>
                </label>
                <label className="flex items-center gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
                  <input
                    type="radio"
                    name="importMode"
                    checked={importTargetMode === 'replace_current'}
                    onChange={() => setImportTargetMode('replace_current')}
                    className="accent-[#1D4ED8]"
                  />
                  <span>Pull into {activeProject.name}</span>
                </label>
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={importing || !isConnected}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderGit2 className="w-3.5 h-3.5" />}
                  {importing ? 'Pulling Repo…' : 'Pull from GitHub'}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={(e) => void handlePushSubmit(e)} className="space-y-3">
              {/* Diff preview summary */}
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F19] text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    Workspace Diffs: {projectDiffs.length} modified/added
                    {deletedBaselinePaths.length > 0 ? ` · ${deletedBaselinePaths.length} deleted` : ''}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                    <Lock className="w-3 h-3" />
                    Untouched repo files preserved
                  </span>
                </div>
                {projectDiffs.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {projectDiffs.slice(0, 6).map((d) => (
                      <span
                        key={d.path}
                        className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                      >
                        {d.status === 'added' ? '+' : '~'} {d.path}
                      </span>
                    ))}
                    {projectDiffs.length > 6 && (
                      <span className="text-[10px] text-slate-500">
                        +{projectDiffs.length - 6} more
                      </span>
                    )}
                  </div>
                )}
              </div>

              {repos.length > 0 && (
                <div>
                  <label
                    htmlFor="gh-push-picker"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Quick Select Repository
                  </label>
                  <select
                    id="gh-push-picker"
                    value={pushRepoSlug}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPushRepoSlug(val);
                      if (val) void loadBranchesForSlug(val, 'push');
                    }}
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  >
                    <option value="">— Select repository —</option>
                    {repos.map((r) => (
                      <option key={r.fullName} value={r.fullName}>
                        {r.fullName} {r.isPrivate ? '🔒' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="gh-push-repo"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Repository (owner/repo)
                  </label>
                  <input
                    id="gh-push-repo"
                    type="text"
                    value={pushRepoSlug}
                    onChange={(e) => setPushRepoSlug(e.target.value)}
                    placeholder="acme/kova-project"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="gh-push-subdir"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Subfolder Prefix (optional)
                  </label>
                  <input
                    id="gh-push-subdir"
                    type="text"
                    value={pushSubdir}
                    onChange={(e) => setPushSubdir(e.target.value)}
                    placeholder="e.g. src/app or root"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="gh-push-branch"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Target Branch (commit here)
                  </label>
                  <input
                    id="gh-push-branch"
                    type="text"
                    value={pushBranch}
                    onChange={(e) => setPushBranch(e.target.value)}
                    placeholder="kova/update"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="gh-push-base"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Base Branch
                  </label>
                  <input
                    id="gh-push-base"
                    type="text"
                    value={pushBaseBranch}
                    onChange={(e) => setPushBaseBranch(e.target.value)}
                    placeholder="main"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="gh-push-commit"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Commit Message
                </label>
                <input
                  id="gh-push-commit"
                  type="text"
                  value={pushCommitMsg}
                  onChange={(e) => setPushCommitMsg(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pushCreatePr}
                  onChange={(e) => setPushCreatePr(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#1D4ED8]"
                />
                <span>Open a Pull Request against {pushBaseBranch || 'main'} (when branch differs)</span>
              </label>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={pushBusy || !isConnected}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  {pushBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitPullRequest className="w-3.5 h-3.5" />}
                  {pushBusy ? 'Pushing…' : 'Push to GitHub'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
