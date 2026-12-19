import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Cloud,
  Cpu,
  FolderGit2,
  GitBranch,
  Play,
  Square,
  Terminal as TerminalIcon,
  Trash2,
} from 'lucide-react';
import { generateEntityId } from '../lib/agentEngine';
import { auditProjectDefects } from '../lib/codeAnalyzer';
import { grepProjectFiles } from '../lib/codeDiff';
import { loadStoredCodeProjects, saveStoredCodeProjects } from '../lib/codeProjectStore';
import { getFirebaseIdToken } from '../lib/firebase';
import {
  getCloudOpenSessionKey,
  getLocalAuthToken,
  saveLlmRuntimeConfig,
} from '../lib/llmConfigStore';
import { formatActiveModelBadge, LOCAL_LLM_PROVIDERS } from '../lib/localLlm';
import { runCloudOpenWorkspaceChat } from '../lib/cloudOpenClient';
import {
  deleteOllamaModel,
  discoverLocalModels,
  getOllamaRunningModels,
  pullOllamaModel,
  runLocalWorkspaceChat,
  showOllamaModel,
  stopOllamaModel,
  warmUpOllamaModel,
} from '../lib/localLlmClient';
import {
  execLocalBridgeCommand,
  LOCAL_BRIDGE_DEFAULT_URL,
  probeLocalBridge,
} from '../lib/localBridge';
import { evaluateExpression } from '../lib/safeMath';
import {
  autocompleteTerminalInput,
  buildVirtualTree,
  computeVirtualFileStats,
  copyVirtualFile,
  findVirtualFiles,
  formatByteSize,
  listVirtualDir,
  moveVirtualFile,
  normalizeTerminalPath,
  parseTerminalCommand,
  readVirtualFile,
  recommendComputeTier,
  removeVirtualFile,
  sliceVirtualFileLines,
  TERMINAL_COMMANDS,
  touchVirtualFile,
  virtualDirExists,
} from '../lib/terminalEngine';
import {
  clonePublicGitHubRepo,
  computeGitStatus,
  formatUnifiedDiffText,
  gitAdd,
  gitBranch,
  gitCheckout,
  gitCommit,
  gitDiff,
  gitLog,
  gitReset,
  initGitRepo,
  loadStoredGitRepos,
  saveStoredGitRepos,
  type VirtualGitRepo,
} from '../lib/virtualGit';
import type {
  AgentSession,
  AgentSkill,
  AgentSoul,
  AutomationJob,
  CodeProject,
  CodeVerifyResult,
  LlmRuntimeConfig,
  MemoryCategory,
  MemoryItem,
  VirtualProjectFile,
} from '../lib/types';

interface TerminalEntry {
  id: string;
  kind: 'command' | 'output' | 'success' | 'warn' | 'error' | 'stream';
  promptPrefix?: string;
  text: string;
  meta?: string;
}

interface TerminalViewProps {
  llmConfig: LlmRuntimeConfig;
  localLlmStatus: 'idle' | 'checking' | 'connected' | 'no_models' | 'offline';
  onUpdateLlmConfig: (next: LlmRuntimeConfig) => void;
  onOpenModelHub: () => void;
  soul: AgentSoul;
  memories: MemoryItem[];
  skills: AgentSkill[];
  automations: AutomationJob[];
  sessions: AgentSession[];
  onAddMemory: (input: { title: string; content: string; category: MemoryCategory; tags: string[] }) => void;
  clearTrigger?: number;
}

let entryCounter = 1;
function nextEntryId(): string {
  entryCounter += 1;
  return `term_${Date.now()}_${entryCounter}`;
}

const QUICK_COMMANDS: Array<{ label: string; cmd: string }> = [
  { label: 'git status', cmd: 'git status' },
  { label: 'git log', cmd: 'git log' },
  { label: 'ollama list', cmd: 'ollama list' },
  { label: 'ollama ps', cmd: 'ollama ps' },
  { label: 'sysinfo', cmd: 'sysinfo' },
  { label: 'ls', cmd: 'ls' },
  { label: 'test', cmd: 'test' },
  { label: 'model cloud', cmd: 'model cloud' },
];

export function TerminalView({
  llmConfig,
  localLlmStatus,
  onUpdateLlmConfig,
  onOpenModelHub,
  soul,
  memories,
  skills,
  automations,
  sessions,
  onAddMemory,
  clearTrigger,
}: TerminalViewProps) {
  const [projects, setProjects] = useState<CodeProject[]>(() => loadStoredCodeProjects());
  const [activeProjectId, setActiveProjectId] = useState<string>(() => {
    const initial = loadStoredCodeProjects();
    return initial[0]?.id ?? '';
  });
  const [gitRepos, setGitRepos] = useState<Record<string, VirtualGitRepo>>(() => loadStoredGitRepos());
  const [cwd, setCwd] = useState<string>('');
  const [input, setInput] = useState<string>('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [tabHint, setTabHint] = useState<string>('');
  const [bridgeToken, setBridgeToken] = useState<string>('');
  const [entries, setEntries] = useState<TerminalEntry[]>(() => [
    {
      id: nextEntryId(),
      kind: 'output',
      text: [
        'Kova Interactive Terminal  (Ctrl+` toggle · Tab autocomplete · Ctrl+L clear · Ctrl+C stop)',
        'Supports built-in Git (git status | diff | add | commit | log | branch | checkout | clone), local Ollama CLI (ollama list | ps | pull | run | show | stop | rm), Code Studio files (ls | cat | head | tail | wc | touch | cp | mv | rm | audit | test), and AI (ask <prompt>).',
        'Type "help" to see all commands.',
      ].join('\n'),
    },
  ]);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setProjects(loadStoredCodeProjects());
  }, []);

  useEffect(() => {
    if (clearTrigger && clearTrigger > 0) {
      setEntries([]);
    }
  }, [clearTrigger]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null,
    [projects, activeProjectId],
  );

  const activeFiles = useMemo(() => activeProject?.files ?? [], [activeProject]);

  const activeGitRepo = useMemo(
    () => (activeProject ? gitRepos[activeProject.id] ?? null : null),
    [activeProject, gitRepos],
  );

  const activeBranch = activeGitRepo?.currentBranch ?? 'main';

  const promptPath = useMemo(() => {
    const slug = (activeProject?.name ?? 'workspace')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 20);
    return cwd ? `~/${slug}/${cwd}` : `~/${slug}`;
  }, [activeProject, cwd]);

  const promptPrefix = `kova:${promptPath} (${activeBranch}) $`;

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [entries]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const appendEntry = useCallback((entry: Omit<TerminalEntry, 'id'>): string => {
    const id = nextEntryId();
    setEntries((prev) => [...prev.slice(-260), { ...entry, id }]);
    return id;
  }, []);

  const updateEntry = useCallback((id: string, patch: Partial<Omit<TerminalEntry, 'id'>>) => {
    setEntries((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const persistActiveProjectFiles = useCallback(
    (nextFiles: VirtualProjectFile[]) => {
      if (!activeProject) return;
      const now = new Date().toISOString();
      setProjects((prev) => {
        const updated = prev.map((p) =>
          p.id === activeProject.id ? { ...p, files: nextFiles, updatedAt: now } : p,
        );
        saveStoredCodeProjects(updated);
        return updated;
      });
    },
    [activeProject],
  );

  const ensureGitRepo = useCallback(
    (project: CodeProject): VirtualGitRepo => {
      const existing = gitRepos[project.id];
      if (existing) return existing;
      const initialized = initGitRepo({
        projectId: project.id,
        files: project.files,
        initialMessage: `Initial snapshot (${project.name})`,
      });
      const updatedMap = { ...gitRepos, [project.id]: initialized };
      setGitRepos(updatedMap);
      saveStoredGitRepos(updatedMap);
      return initialized;
    },
    [gitRepos],
  );

  const saveGitRepo = useCallback((repo: VirtualGitRepo) => {
    setGitRepos((prev) => {
      const next = { ...prev, [repo.projectId]: repo };
      saveStoredGitRepos(next);
      return next;
    });
  }, []);

  const stopRunning = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      setIsBusy(false);
    }
  }, []);

  const getOllamaBaseUrl = useCallback(() => {
    if (llmConfig.provider === 'ollama' && llmConfig.baseUrl) {
      return llmConfig.baseUrl;
    }
    const preset = LOCAL_LLM_PROVIDERS.find((p) => p.id === 'ollama');
    return preset?.defaultBaseUrl ?? 'http://localhost:11434';
  }, [llmConfig.baseUrl, llmConfig.provider]);

  const executeCommand = useCallback(
    async (rawLine: string) => {
      const parsed = parseTerminalCommand(rawLine);
      if (!parsed.cmd) return;

      setTabHint('');
      setHistory((prev) => (prev[prev.length - 1] === parsed.raw ? prev : [...prev.slice(-99), parsed.raw]));
      setHistoryIndex(-1);
      setInput('');

      appendEntry({
        kind: 'command',
        promptPrefix,
        text: parsed.raw,
      });

      const { cmd, args, rawArgs } = parsed;

      if (cmd === 'clear' || cmd === 'cls') {
        setEntries([]);
        return;
      }

      if (cmd === 'help') {
        const filter = args[0]?.toLowerCase();
        if (filter) {
          const match = TERMINAL_COMMANDS.find((c) => c.name === filter);
          if (!match) {
            appendEntry({ kind: 'error', text: `help: unknown command "${filter}". Type "help" for all commands.` });
            return;
          }
          appendEntry({
            kind: 'output',
            text: `${match.usage}\n  ${match.summary}${match.subcommands ? `\n  Subcommands: ${match.subcommands.join(', ')}` : ''}`,
          });
          return;
        }
        const groups: Array<{ title: string; cat: 'git' | 'ollama' | 'code' | 'workspace' | 'system' }> = [
          { title: 'Built-in Git (Code Studio + Public GitHub Clone)', cat: 'git' },
          { title: 'Local Ollama CLI (direct localhost)', cat: 'ollama' },
          { title: 'Code Studio Files & Sandbox', cat: 'code' },
          { title: 'Kova Workspace & Model Engine', cat: 'workspace' },
          { title: 'System & Utilities', cat: 'system' },
        ];
        const lines: string[] = [];
        for (const g of groups) {
          lines.push(`── ${g.title} ──`);
          for (const spec of TERMINAL_COMMANDS.filter((c) => c.category === g.cat)) {
            lines.push(`  ${spec.usage.padEnd(40, ' ')} ${spec.summary}`);
          }
          lines.push('');
        }
        appendEntry({ kind: 'output', text: lines.join('\n').trimEnd() });
        return;
      }

      if (cmd === 'echo') {
        appendEntry({ kind: 'output', text: rawArgs });
        return;
      }

      if (cmd === 'date') {
        appendEntry({ kind: 'output', text: new Date().toString() });
        return;
      }

      if (cmd === 'history') {
        const list = [...history, parsed.raw].map((h, idx) => `${String(idx + 1).padStart(3, ' ')}  ${h}`);
        appendEntry({ kind: 'output', text: list.join('\n') || '(empty)' });
        return;
      }

      if (cmd === 'calc') {
        if (!rawArgs) {
          appendEntry({ kind: 'warn', text: 'Usage: calc <expression>  (e.g. calc 2^10 + 42, calc sqrt(144) * pi)' });
          return;
        }
        try {
          const result = evaluateExpression(rawArgs);
          appendEntry({ kind: 'success', text: `${result.expression} = ${result.formatted}` });
        } catch (err) {
          appendEntry({ kind: 'error', text: `calc: ${err instanceof Error ? err.message : String(err)}` });
        }
        return;
      }

      // ────────────────────────────────────────────────────────────────
      // BUILT-IN GIT COMMANDS
      // ────────────────────────────────────────────────────────────────
      if (cmd === 'git') {
        const sub = args[0]?.toLowerCase();
        if (!sub || sub === 'help' || sub === '--help') {
          appendEntry({
            kind: 'output',
            text: [
              'Kova Built-in Git (persisted per Code Studio project):',
              '  git init                           Initialize or reset baseline Git repo',
              '  git status                         Show branch, staged, modified, and untracked files',
              '  git diff [--staged] [path]         Show unified line diffs',
              '  git add <. | file...>              Stage changes for commit',
              '  git commit -m "<message>"          Create a new commit (also supports -am)',
              '  git log [-n N]                     Show commit history on current branch',
              '  git show [hash]                    Inspect commit metadata and file diffs',
              '  git branch [name | -d name]        List, create, or delete branches',
              '  git checkout [-b] <branch>         Switch or create branch (or: git checkout -- <file>)',
              '  git reset [--hard] [HEAD|hash]     Unstage changes or reset working files',
              '  git clone <github-url|owner/repo>  Clone a public GitHub repo into Code Studio',
            ].join('\n'),
          });
          return;
        }

        if (sub === 'clone') {
          const repoRef = args[1]?.trim();
          if (!repoRef) {
            appendEntry({
              kind: 'warn',
              text: 'Usage: git clone <https://github.com/owner/repo | owner/repo>',
            });
            return;
          }
          const controller = new AbortController();
          abortRef.current = controller;
          setIsBusy(true);
          const id = appendEntry({ kind: 'stream', text: `Cloning ${repoRef}...` });
          try {
            const res = await clonePublicGitHubRepo(repoRef, {
              signal: controller.signal,
              onProgress: (status) => updateEntry(id, { text: status }),
            });
            if (!res.ok) {
              updateEntry(id, { kind: 'error', text: res.error });
              return;
            }
            const now = new Date().toISOString();
            const newProject: CodeProject = {
              id: generateEntityId('codeproj'),
              name: `${res.owner}/${res.repoName}`,
              description: res.description,
              template: 'custom',
              files: res.files,
              baselineFiles: res.files.map((f) => ({ ...f })),
              checkpoints: [],
              messages: [],
              createdAt: now,
              updatedAt: now,
            };
            setProjects((prev) => {
              const updated = [newProject, ...prev];
              saveStoredCodeProjects(updated);
              return updated;
            });
            setActiveProjectId(newProject.id);
            setCwd('');
            const repo = initGitRepo({
              projectId: newProject.id,
              files: res.files,
              initialMessage: `Cloned ${res.owner}/${res.repoName} (${res.defaultBranch})`,
              remoteUrl: res.canonicalUrl,
            });
            saveGitRepo(repo);
            updateEntry(id, {
              kind: 'success',
              text: [
                `Cloned ${res.canonicalUrl} into Code Studio project "${newProject.name}".`,
                `Imported ${res.files.length} source file(s) on branch "${res.defaultBranch}"${res.skippedCount > 0 ? ` (${res.skippedCount} binary/oversized/extra files skipped)` : ''}.`,
                'Run "ls", "tree", "audit", or "git log" to explore it.',
              ].join('\n'),
              meta: `origin: ${res.canonicalUrl}`,
            });
          } finally {
            abortRef.current = null;
            setIsBusy(false);
          }
          return;
        }

        if (!activeProject) {
          appendEntry({ kind: 'warn', text: 'No active Code Studio project selected.' });
          return;
        }

        if (sub === 'init') {
          const existing = gitRepos[activeProject.id];
          if (existing) {
            appendEntry({
              kind: 'output',
              text: `Reinitialized existing Kova Git repository for "${activeProject.name}" on branch ${existing.currentBranch}.`,
            });
            return;
          }
          const created = ensureGitRepo(activeProject);
          appendEntry({
            kind: 'success',
            text: `Initialized Git repository for "${activeProject.name}" (branch main, initial commit ${created.branches.main}).`,
          });
          return;
        }

        const repo = ensureGitRepo(activeProject);

        if (sub === 'status') {
          const st = computeGitStatus(repo, activeFiles);
          const lines: string[] = [
            `On branch ${st.branch}${st.headHash ? ` (HEAD ${st.headHash})` : ''}`,
          ];
          if (st.remoteUrl) {
            lines.push(`Remote origin: ${st.remoteUrl}`);
          }
          if (st.clean) {
            lines.push('nothing to commit, working tree clean');
          } else {
            if (st.staged.length > 0) {
              lines.push('', 'Changes to be committed:');
              for (const item of st.staged) {
                lines.push(`  staged (${item.status}):   ${item.path}`);
              }
            }
            if (st.unstaged.length > 0) {
              lines.push('', 'Changes not staged for commit (use "git add <file>"):');
              for (const item of st.unstaged) {
                lines.push(`  ${item.status.padEnd(10, ' ')} ${item.path}`);
              }
            }
            if (st.untracked.length > 0) {
              lines.push('', 'Untracked files (use "git add ." to include):');
              for (const p of st.untracked) {
                lines.push(`  untracked  ${p}`);
              }
            }
          }
          appendEntry({ kind: st.clean ? 'success' : 'output', text: lines.join('\n') });
          return;
        }

        if (sub === 'diff') {
          const stagedFlag = args.includes('--staged') || args.includes('--cached');
          const pathArg = args.slice(1).find((a) => !a.startsWith('-'));
          const pathFilter = pathArg ? normalizeTerminalPath(cwd, pathArg) : undefined;
          const diffs = gitDiff(repo, activeFiles, { staged: stagedFlag, pathFilter });
          if (diffs.length === 0) {
            appendEntry({
              kind: 'output',
              text: stagedFlag ? '(no staged diff)' : '(no unstaged working-tree diff)',
            });
            return;
          }
          appendEntry({
            kind: 'output',
            text: formatUnifiedDiffText(diffs),
            meta: `${diffs.length} file(s) changed`,
          });
          return;
        }

        if (sub === 'add') {
          const targets = args.slice(1);
          const res = gitAdd(repo, activeFiles, targets, cwd);
          if (!res.ok) {
            appendEntry({ kind: 'error', text: res.error });
            return;
          }
          saveGitRepo(res.repo);
          appendEntry({
            kind: 'success',
            text:
              res.stagedPaths.length > 0
                ? `Staged ${res.stagedPaths.length} file(s): ${res.stagedPaths.join(', ')}`
                : 'No modified or untracked files needed staging.',
          });
          return;
        }

        if (sub === 'commit') {
          let message = '';
          let stageAllTracked = false;
          for (let i = 1; i < args.length; i++) {
            const tok = args[i];
            if (tok === '-m' && args[i + 1] !== undefined) {
              message = args[++i];
            } else if (tok === '-am' || tok === '-ma') {
              stageAllTracked = true;
              if (args[i + 1] !== undefined) message = args[++i];
            } else if (tok === '-a' || tok === '--all') {
              stageAllTracked = true;
            }
          }
          const res = gitCommit(repo, activeFiles, { message, stageAllTracked });
          if (!res.ok) {
            appendEntry({ kind: 'warn', text: res.error });
            return;
          }
          saveGitRepo(res.repo);
          appendEntry({
            kind: 'success',
            text: `[${res.commit.branch} ${res.commit.hash}] ${res.commit.message}\n ${res.filesChanged} file(s) changed, ${res.insertions} insertions(+), ${res.deletions} deletions(-)`,
          });
          return;
        }

        if (sub === 'log') {
          let limit = 15;
          const nIdx = args.indexOf('-n');
          if (nIdx !== -1 && args[nIdx + 1]) {
            limit = Math.max(1, Math.min(50, Number(args[nIdx + 1]) || 15));
          }
          const oneline = args.includes('--oneline');
          const commits = gitLog(repo, limit);
          if (commits.length === 0) {
            appendEntry({ kind: 'output', text: '(no commits yet)' });
            return;
          }
          const text = oneline
            ? commits.map((c) => `${c.hash} ${c.message}`).join('\n')
            : commits
                .map(
                  (c, idx) =>
                    `commit ${c.hash}${idx === 0 ? ` (HEAD -> ${repo.currentBranch})` : ''}\nAuthor: ${c.author}\nDate:   ${new Date(c.timestamp).toLocaleString()}\n\n    ${c.message}`,
                )
                .join('\n\n');
          appendEntry({ kind: 'output', text, meta: `${commits.length} commit(s)` });
          return;
        }

        if (sub === 'show') {
          const ref = args[1]?.trim();
          const commits = gitLog(repo, 60);
          const target = !ref || ref === 'HEAD'
            ? commits[0]
            : repo.commits.find((c) => c.hash.startsWith(ref));
          if (!target) {
            appendEntry({ kind: 'error', text: `fatal: bad object ${ref || 'HEAD'}` });
            return;
          }
          const parent = target.parentHash
            ? repo.commits.find((c) => c.hash === target.parentHash)
            : null;
          const parentFiles = parent?.files ?? {};
          const fileDiffs = Object.keys({ ...parentFiles, ...target.files })
            .sort()
            .map((p) => {
              const before = parentFiles[p] ?? '';
              const after = target.files[p] ?? '';
              return before === after
                ? null
                : `${!(p in parentFiles) ? 'A' : !(p in target.files) ? 'D' : 'M'}  ${p}`;
            })
            .filter(Boolean);
          appendEntry({
            kind: 'output',
            text: [
              `commit ${target.hash} (${target.branch})`,
              `Author: ${target.author}`,
              `Date:   ${new Date(target.timestamp).toLocaleString()}`,
              '',
              `    ${target.message}`,
              '',
              fileDiffs.length > 0 ? fileDiffs.join('\n') : '(no file changes)',
            ].join('\n'),
          });
          return;
        }

        if (sub === 'branch') {
          if (args[1] === '-d' || args[1] === '-D') {
            const delName = args[2];
            if (!delName) {
              appendEntry({ kind: 'warn', text: 'Usage: git branch -d <branch-name>' });
              return;
            }
            const res = gitBranch(repo, { deleteName: delName });
            if (!res.ok) {
              appendEntry({ kind: 'error', text: res.error });
              return;
            }
            saveGitRepo(res.repo);
            appendEntry({ kind: 'success', text: res.message });
            return;
          }
          if (args[1] && !args[1].startsWith('-')) {
            const res = gitBranch(repo, { createName: args[1] });
            if (!res.ok) {
              appendEntry({ kind: 'error', text: res.error });
              return;
            }
            saveGitRepo(res.repo);
            appendEntry({ kind: 'success', text: res.message });
            return;
          }
          const res = gitBranch(repo);
          if (res.ok) {
            appendEntry({ kind: 'output', text: res.message });
          }
          return;
        }

        if (sub === 'checkout' || sub === 'switch') {
          if (args[1] === '-b' || args[1] === '-c') {
            const name = args[2] ?? '';
            const res = gitCheckout(repo, activeFiles, name, { createBranch: true });
            if (!res.ok) {
              appendEntry({ kind: 'error', text: res.error });
              return;
            }
            saveGitRepo(res.repo);
            appendEntry({ kind: 'success', text: res.message });
            return;
          }
          if (args[1] === '--' && args[2]) {
            const targetFile = normalizeTerminalPath(cwd, args[2]);
            const res = gitCheckout(repo, activeFiles, targetFile, { restoreFile: true });
            if (!res.ok) {
              appendEntry({ kind: 'error', text: res.error });
              return;
            }
            persistActiveProjectFiles(res.updatedFiles);
            appendEntry({ kind: 'success', text: res.message });
            return;
          }
          const targetBranch = args[1] ?? '';
          const res = gitCheckout(repo, activeFiles, targetBranch);
          if (!res.ok) {
            appendEntry({ kind: 'error', text: res.error });
            return;
          }
          saveGitRepo(res.repo);
          persistActiveProjectFiles(res.updatedFiles);
          appendEntry({ kind: 'success', text: res.message });
          return;
        }

        if (sub === 'reset') {
          const hard = args.includes('--hard');
          const refArg = args.slice(1).find((a) => !a.startsWith('-'));
          const res = gitReset(repo, activeFiles, { hard, ref: refArg });
          if (!res.ok) {
            appendEntry({ kind: 'error', text: res.error });
            return;
          }
          saveGitRepo(res.repo);
          if (hard) {
            persistActiveProjectFiles(res.updatedFiles);
          }
          appendEntry({ kind: 'success', text: res.message });
          return;
        }

        if (sub === 'push' || sub === 'pull') {
          appendEntry({
            kind: 'warn',
            text: `git ${sub}: Use Code Studio → "Push GitHub" to commit branches & open Pull Requests with a session token, or run "git clone <owner/repo>" to import public repos here.`,
          });
          return;
        }

        appendEntry({
          kind: 'warn',
          text: `git: '${sub}' is not a built-in git command. Run "git help" to see supported Git commands.`,
        });
        return;
      }

      // ────────────────────────────────────────────────────────────────
      // AI DIRECT CLI (`ask <prompt>`)
      // ────────────────────────────────────────────────────────────────
      if (cmd === 'ask') {
        if (!rawArgs) {
          appendEntry({ kind: 'warn', text: 'Usage: ask <prompt>  (runs on your active Gemini 4 Cloud or Local Ollama engine)' });
          return;
        }
        const controller = new AbortController();
        abortRef.current = controller;
        setIsBusy(true);
        const badge = formatActiveModelBadge(llmConfig);
        const id = appendEntry({
          kind: 'stream',
          text: `Thinking with ${badge}...`,
          meta: badge,
        });

        try {
          if (llmConfig.engine === 'local_llm') {
            const res = await runLocalWorkspaceChat({
              config: llmConfig,
              authToken: getLocalAuthToken(),
              soulMarkdown: `You are ${soul.agentName} answering inside a developer terminal. Be accurate and concise.`,
              prompt: rawArgs,
              history: [],
              thinkingLevel: 'LOW',
              signal: controller.signal,
              onDelta: (delta) => {
                updateEntry(id, {
                  kind: 'stream',
                  text: delta.text || 'Generating...',
                  meta: `${delta.model} · ${delta.tokensPerSec} tok/s · ${delta.outputTokens} tok`,
                });
              },
            });
            updateEntry(id, {
              kind: res.stoppedByUser ? 'warn' : 'success',
              text: res.reply || '(Generation stopped)',
              meta: `${badge} · ${(res.durationMs / 1000).toFixed(1)}s`,
            });
          } else if (llmConfig.engine === 'cloud_open') {
            const res = await runCloudOpenWorkspaceChat({
              config: llmConfig,
              sessionApiKey: getCloudOpenSessionKey(),
              soulMarkdown: `You are ${soul.agentName} answering inside a developer terminal. Be accurate and concise.`,
              prompt: rawArgs,
              history: [],
              thinkingLevel: 'LOW',
              signal: controller.signal,
              onDelta: (delta) => {
                updateEntry(id, {
                  kind: 'stream',
                  text: delta.text || 'Generating...',
                  meta: `${delta.model} · ${delta.tokensPerSec} tok/s · ${delta.outputTokens} tok`,
                });
              },
            });
            updateEntry(id, {
              kind: res.stoppedByUser ? 'warn' : 'success',
              text: res.reply || '(Generation stopped)',
              meta: `${badge} · ${(res.durationMs / 1000).toFixed(1)}s`,
            });
          } else {
            const res = await fetch('/api/agent/run', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                prompt: rawArgs,
                history: [],
                soul,
                skills: skills.filter((s) => s.enabled).slice(0, 4),
                memories: memories.slice(0, 4),
                thinkingLevel: 'LOW',
                enableWebSearch: false,
                webSearchMode: 'off',
              }),
              signal: controller.signal,
            });
            if (!res.ok) {
              const errData = (await res.json().catch(() => ({}))) as { error?: string };
              updateEntry(id, { kind: 'error', text: errData.error || `Cloud agent returned HTTP ${res.status}` });
              return;
            }
            const data = (await res.json()) as { reply?: string; modelUsed?: string; durationMs?: number };
            updateEntry(id, {
              kind: 'success',
              text: data.reply || 'No response returned.',
              meta: `${data.modelUsed || 'Gemini 4 Cloud'}${data.durationMs ? ` · ${(data.durationMs / 1000).toFixed(1)}s` : ''}`,
            });
          }
        } catch (err) {
          updateEntry(id, {
            kind: 'error',
            text:
              err instanceof Error && err.name === 'AbortError'
                ? 'Request stopped.'
                : err instanceof Error
                  ? err.message
                  : String(err),
          });
        } finally {
          abortRef.current = null;
          setIsBusy(false);
        }
        return;
      }

      if (cmd === 'sysinfo') {
        const nav = navigator as Navigator & { deviceMemory?: number; gpu?: unknown };
        const cores = typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : undefined;
        const memoryGb = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined;
        const hasWebGpu = Boolean(nav.gpu);
        const rec = recommendComputeTier({ cores, memoryGb, hasWebGpu });
        const ollamaUrl = getOllamaBaseUrl();

        setIsBusy(true);
        const streamId = appendEntry({ kind: 'output', text: 'Inspecting local compute & Ollama runtime...' });
        try {
          const [disc, ps] = await Promise.all([
            discoverLocalModels({
              provider: 'ollama',
              baseUrl: ollamaUrl,
              authToken: getLocalAuthToken(),
              timeoutMs: 2200,
            }),
            getOllamaRunningModels({
              baseUrl: ollamaUrl,
              authToken: getLocalAuthToken(),
              timeoutMs: 2200,
            }),
          ]);

          const loadedLine =
            ps.ok && ps.models.length > 0
              ? ps.models
                  .map((m) => {
                    const gpuPct =
                      m.sizeBytes > 0 ? Math.round((m.sizeVramBytes / m.sizeBytes) * 100) : 0;
                    const mode = gpuPct >= 80 ? `GPU ${gpuPct}%` : gpuPct > 0 ? `Hybrid ${gpuPct}% GPU` : 'CPU only';
                    return `${m.name} (${formatByteSize(m.sizeBytes)}, ${mode})`;
                  })
                  .join(', ')
              : ps.ok
                ? 'None loaded in RAM/VRAM'
                : 'Ollama unreachable';

          const out = [
            `Active Engine : ${formatActiveModelBadge(llmConfig)}${llmConfig.engine === 'local_llm' ? ` (${localLlmStatus})` : ''}`,
            `CPU Cores     : ${cores ?? 'Unknown'} logical threads`,
            `Device Memory : ${memoryGb ? `~${memoryGb} GB (browser cap)` : 'Not reported by browser'}`,
            `WebGPU API    : ${hasWebGpu ? 'Available' : 'Unavailable / software'}`,
            `Ollama Server : ${disc.ok ? `Online at ${disc.baseUrl} (${disc.models.length} model(s) installed, ${disc.latencyMs}ms)` : `Offline at ${ollamaUrl}`}`,
            `Loaded Models : ${loadedLine}`,
            '',
            `Recommendation: ${rec.headline}`,
            `Note          : ${rec.detail}`,
          ].join('\n');

          updateEntry(streamId, { kind: 'success', text: out });
        } finally {
          setIsBusy(false);
        }
        return;
      }

      if (cmd === 'model') {
        const sub = args[0]?.toLowerCase();
        if (!sub) {
          appendEntry({
            kind: 'output',
            text: [
              `Active engine : ${llmConfig.engine === 'cloud_gemini' ? 'Gemini 4 Cloud' : llmConfig.engine === 'cloud_open' ? `Cloud Open (${llmConfig.cloudProvider ?? 'nvidia'})` : `Local LLM (${llmConfig.provider})`}`,
              `Selected model: ${llmConfig.engine === 'cloud_gemini' ? 'gemini-3.1-pro / gemini-2.5-flash' : llmConfig.engine === 'cloud_open' ? (llmConfig.cloudModel || 'nvidia/nemotron-3.5-super-vl-120b-a12b') : llmConfig.model}`,
              `Endpoint      : ${llmConfig.engine === 'cloud_gemini' ? 'Managed Cloud API' : llmConfig.engine === 'cloud_open' ? 'Server Proxy (HF / NVIDIA NIM / OpenRouter)' : llmConfig.baseUrl}`,
              '',
              'Switch anytime:',
              '  model cloud                         Switch to fast Gemini 4 Cloud',
              '  model hf [nvidia/model-id]          Switch to Hugging Face Router (HF_TOKEN)',
              '  model nvidia [model-id]             Switch to NVIDIA NIM Free API (NVIDIA_API_KEY)',
              '  model openrouter [model-id]         Switch to OpenRouter :free NVIDIA models',
              '  model local [model_name]            Switch to local Ollama model',
              '  model ergo [bedrock|vllm|sglang]    Switch to Amazon Ergo 1.0 DIY route',
            ].join('\n'),
          });
          return;
        }
        if (sub === 'cloud') {
          const next: LlmRuntimeConfig = { ...llmConfig, engine: 'cloud_gemini' };
          saveLlmRuntimeConfig(next);
          onUpdateLlmConfig(next);
          appendEntry({
            kind: 'success',
            text: 'Switched Kova to Gemini 4 Cloud (fast cloud compute with full tool & web search support).',
          });
          return;
        }
        if (sub === 'hf' || sub === 'huggingface') {
          const requestedModel =
            args[1]?.trim() || 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16';
          const next: LlmRuntimeConfig = {
            ...llmConfig,
            engine: 'cloud_open',
            cloudProvider: 'huggingface',
            cloudModel: requestedModel,
          };
          saveLlmRuntimeConfig(next);
          onUpdateLlmConfig(next);
          appendEntry({
            kind: 'success',
            text: `Switched Kova to Hugging Face Inference Router (${requestedModel} via HF_TOKEN).`,
          });
          return;
        }
        if (sub === 'nvidia' || sub === 'nim') {
          const requestedModel = args[1]?.trim() || 'nvidia/nemotron-3.5-super-vl-120b-a12b';
          const next: LlmRuntimeConfig = {
            ...llmConfig,
            engine: 'cloud_open',
            cloudProvider: 'nvidia',
            cloudModel: requestedModel,
          };
          saveLlmRuntimeConfig(next);
          onUpdateLlmConfig(next);
          appendEntry({
            kind: 'success',
            text: `Switched Kova to NVIDIA NIM Free API (${requestedModel} via NVIDIA_API_KEY).`,
          });
          return;
        }
        if (sub === 'openrouter' || sub === 'free') {
          const requestedModel = args[1]?.trim() || 'nvidia/nemotron-3-super-120b-a12b:free';
          const next: LlmRuntimeConfig = {
            ...llmConfig,
            engine: 'cloud_open',
            cloudProvider: 'openrouter',
            cloudModel: requestedModel,
          };
          saveLlmRuntimeConfig(next);
          onUpdateLlmConfig(next);
          appendEntry({
            kind: 'success',
            text: `Switched Kova to OpenRouter Free Tier (${requestedModel} via OPENROUTER_API_KEY).`,
          });
          return;
        }
        if (sub === 'local') {
          const requestedModel = args[1]?.trim() || llmConfig.model || 'qwen2.5-coder:1.5b';
          const next: LlmRuntimeConfig = {
            ...llmConfig,
            engine: 'local_llm',
            provider: 'ollama',
            baseUrl: getOllamaBaseUrl(),
            model: requestedModel,
          };
          saveLlmRuntimeConfig(next);
          onUpdateLlmConfig(next);
          appendEntry({
            kind: 'success',
            text: `Switched Kova to Local Ollama (${requestedModel} at ${next.baseUrl}).`,
          });
          return;
        }
        if (sub === 'ergo') {
          const routeArg = (args[1] ?? 'bedrock').toLowerCase();
          const routePreset =
            routeArg === 'sglang'
              ? {
                  label: 'SGLang Native Self-Host',
                  baseUrl: 'http://localhost:30000/v1',
                  model: 'Amazon-FMR/Ergo',
                  cmdHint:
                    'python3 -m sglang.launch_server --model-path Amazon-FMR/Ergo --tp 8 --host 127.0.0.1 --port 30000 --allowed-origins "*"',
                }
              : routeArg === 'vllm'
                ? {
                    label: 'vLLM Open-Weights Self-Host',
                    baseUrl: 'http://localhost:8000/v1',
                    model: 'Amazon-FMR/Ergo',
                    cmdHint:
                      'VLLM_USE_RUST_FRONTEND=1 vllm serve Amazon-FMR/Ergo --enable-auto-tool-choice --tool-call-parser ergo --reasoning-parser ergo --allowed-origins \'["*"]\' --port 8000',
                  }
                : {
                    label: 'LiteLLM → Amazon Bedrock Bridge (Any PC)',
                    baseUrl: 'http://localhost:4000/v1',
                    model: 'global.amazon.ergo-1.0',
                    cmdHint: 'litellm --config ergo-litellm.yaml --port 4000 --host 127.0.0.1',
                  };
          const next: LlmRuntimeConfig = {
            ...llmConfig,
            engine: 'local_llm',
            provider: 'ergo',
            baseUrl: routePreset.baseUrl,
            model: routePreset.model,
          };
          saveLlmRuntimeConfig(next);
          onUpdateLlmConfig(next);
          appendEntry({
            kind: 'success',
            text: [
              `Switched Kova to Amazon Ergo (${routePreset.label}).`,
              `Endpoint : ${next.baseUrl}`,
              `Model ID : ${next.model}`,
              `Run local: ${routePreset.cmdHint}`,
              'Tip: Open Model Engine modal → AWS Ergo to download ergo-litellm.yaml or launch scripts.',
            ].join('\n'),
          });
          return;
        }
        appendEntry({
          kind: 'warn',
          text: 'Usage: model [cloud | hf [model_id] | nvidia [model_id] | openrouter [model_id] | local [model_name] | ergo [bedrock|vllm|sglang]]',
        });
        return;
      }

      // ────────────────────────────────────────────────────────────────
      // OLLAMA CLI
      // ────────────────────────────────────────────────────────────────
      if (cmd === 'ollama') {
        const sub = args[0]?.toLowerCase();
        const ollamaUrl = getOllamaBaseUrl();
        const authToken = getLocalAuthToken();

        if (!sub || sub === 'help') {
          appendEntry({
            kind: 'output',
            text: [
              'Ollama commands (run directly from your browser to local Ollama):',
              '  ollama list                    List installed models and sizes',
              '  ollama ps                      Show models currently loaded in RAM/GPU VRAM',
              '  ollama show <model>            Inspect model architecture, quantization, and context length',
              '  ollama pull <model>            Download a model (e.g. ollama pull qwen2.5-coder:1.5b)',
              '  ollama run <model> <prompt>    Stream a live response directly in this terminal',
              '  ollama use <model>             Set Kova active local model to <model>',
              '  ollama warm [model]            Pre-load model weights into RAM/VRAM (keep_alive 30m)',
              '  ollama stop [model]            Unload a model from RAM/VRAM immediately',
              '  ollama rm <model>              Delete a downloaded model from local disk',
            ].join('\n'),
          });
          return;
        }

        if (sub === 'list' || sub === 'ls') {
          setIsBusy(true);
          const id = appendEntry({ kind: 'output', text: `Querying ${ollamaUrl}/api/tags ...` });
          try {
            const res = await discoverLocalModels({
              provider: 'ollama',
              baseUrl: ollamaUrl,
              authToken,
              timeoutMs: 3500,
            });
            if (!res.ok) {
              updateEntry(id, { kind: 'error', text: res.error || 'Could not reach Ollama.' });
              return;
            }
            if (res.models.length === 0) {
              updateEntry(id, {
                kind: 'warn',
                text: `Ollama is online at ${res.baseUrl}, but 0 models are downloaded.\nRun: ollama pull qwen2.5-coder:1.5b`,
              });
              return;
            }
            const header = `${'NAME'.padEnd(32, ' ')} ${'SIZE'.padEnd(10, ' ')} ${'PARAMS'.padEnd(8, ' ')} QUANT`;
            const rows = res.models.map(
              (m) =>
                `${m.id.padEnd(32, ' ')} ${formatByteSize(m.sizeBytes).padEnd(10, ' ')} ${(m.parameterSize || '—').padEnd(8, ' ')} ${m.quantization || '—'}`,
            );
            updateEntry(id, {
              kind: 'success',
              text: `${header}\n${rows.join('\n')}`,
              meta: `${res.models.length} model(s) · ${res.latencyMs}ms`,
            });
          } finally {
            setIsBusy(false);
          }
          return;
        }

        if (sub === 'ps') {
          setIsBusy(true);
          const id = appendEntry({ kind: 'output', text: `Querying ${ollamaUrl}/api/ps ...` });
          try {
            const res = await getOllamaRunningModels({ baseUrl: ollamaUrl, authToken, timeoutMs: 3500 });
            if (!res.ok) {
              updateEntry(id, { kind: 'error', text: res.error });
              return;
            }
            if (res.models.length === 0) {
              updateEntry(id, {
                kind: 'output',
                text: `No models are currently loaded in memory at ${res.baseUrl}.\nTip: Run "ollama warm ${llmConfig.model}" to pre-load weights.`,
              });
              return;
            }
            const header = `${'NAME'.padEnd(30, ' ')} ${'SIZE'.padEnd(10, ' ')} ${'PROCESSOR'.padEnd(18, ' ')} UNTIL`;
            const rows = res.models.map((m) => {
              const gpuPct = m.sizeBytes > 0 ? Math.round((m.sizeVramBytes / m.sizeBytes) * 100) : 0;
              const proc =
                gpuPct >= 95
                  ? '100% GPU'
                  : gpuPct === 0
                    ? '100% CPU'
                    : `${gpuPct}% GPU / ${100 - gpuPct}% CPU`;
              const until = m.expiresAt ? new Date(m.expiresAt).toLocaleTimeString() : 'active';
              return `${m.name.padEnd(30, ' ')} ${formatByteSize(m.sizeBytes).padEnd(10, ' ')} ${proc.padEnd(18, ' ')} ${until}`;
            });
            updateEntry(id, {
              kind: 'success',
              text: `${header}\n${rows.join('\n')}`,
              meta: `${res.models.length} running`,
            });
          } finally {
            setIsBusy(false);
          }
          return;
        }

        if (sub === 'show') {
          const targetModel = args[1]?.trim() || llmConfig.model;
          setIsBusy(true);
          const id = appendEntry({ kind: 'output', text: `Inspecting ${targetModel}...` });
          try {
            const res = await showOllamaModel({ baseUrl: ollamaUrl, model: targetModel, authToken });
            if (!res.ok) {
              updateEntry(id, { kind: 'error', text: res.error });
              return;
            }
            const d = res.details;
            updateEntry(id, {
              kind: 'success',
              text: [
                `Model         : ${d.name}`,
                `Family        : ${d.family || '—'}`,
                `Parameters    : ${d.parameterSize || '—'}`,
                `Quantization  : ${d.quantization || '—'}`,
                `Format        : ${d.format || '—'}`,
                `Context Window: ${d.contextLength ? `${d.contextLength.toLocaleString()} tokens` : '—'}`,
              ].join('\n'),
            });
          } finally {
            setIsBusy(false);
          }
          return;
        }

        if (sub === 'stop') {
          const targetModel = args[1]?.trim() || llmConfig.model;
          setIsBusy(true);
          const id = appendEntry({ kind: 'output', text: `Unloading ${targetModel} from RAM/VRAM...` });
          try {
            const res = await stopOllamaModel({ baseUrl: ollamaUrl, model: targetModel, authToken });
            updateEntry(id, { kind: res.ok ? 'success' : 'error', text: res.message });
          } finally {
            setIsBusy(false);
          }
          return;
        }

        if (sub === 'rm' || sub === 'delete') {
          const targetModel = args[1]?.trim();
          if (!targetModel) {
            appendEntry({ kind: 'warn', text: 'Usage: ollama rm <model_name>' });
            return;
          }
          setIsBusy(true);
          const id = appendEntry({ kind: 'output', text: `Deleting ${targetModel} from Ollama...` });
          try {
            const res = await deleteOllamaModel({ baseUrl: ollamaUrl, model: targetModel, authToken });
            updateEntry(id, { kind: res.ok ? 'success' : 'error', text: res.message });
          } finally {
            setIsBusy(false);
          }
          return;
        }

        if (sub === 'use') {
          const targetModel = args[1]?.trim();
          if (!targetModel) {
            appendEntry({ kind: 'warn', text: 'Usage: ollama use <model_name>  (e.g. ollama use qwen2.5-coder:1.5b)' });
            return;
          }
          const next: LlmRuntimeConfig = {
            ...llmConfig,
            engine: 'local_llm',
            provider: 'ollama',
            baseUrl: ollamaUrl,
            model: targetModel,
          };
          saveLlmRuntimeConfig(next);
          onUpdateLlmConfig(next);
          appendEntry({
            kind: 'success',
            text: `Active model set to Local Ollama · ${targetModel}. Pre-warming in background...`,
          });
          void warmUpOllamaModel({ baseUrl: ollamaUrl, model: targetModel, authToken });
          return;
        }

        if (sub === 'warm') {
          const targetModel = args[1]?.trim() || llmConfig.model;
          appendEntry({ kind: 'output', text: `Pre-loading ${targetModel} into Ollama RAM/VRAM (keep_alive: 30m)...` });
          void warmUpOllamaModel({ baseUrl: ollamaUrl, model: targetModel, authToken });
          return;
        }

        if (sub === 'pull') {
          const targetModel = args[1]?.trim();
          if (!targetModel) {
            appendEntry({
              kind: 'warn',
              text: 'Usage: ollama pull <model>  (Fast recommendation: ollama pull qwen2.5-coder:1.5b)',
            });
            return;
          }
          const controller = new AbortController();
          abortRef.current = controller;
          setIsBusy(true);
          const id = appendEntry({ kind: 'stream', text: `pulling ${targetModel}...` });
          try {
            const res = await pullOllamaModel({
              baseUrl: ollamaUrl,
              model: targetModel,
              authToken,
              signal: controller.signal,
              onProgress: (p) => {
                const barWidth = 24;
                const filled =
                  typeof p.percent === 'number' ? Math.round((p.percent / 100) * barWidth) : 0;
                const bar =
                  typeof p.percent === 'number'
                    ? `[${'█'.repeat(filled)}${'░'.repeat(barWidth - filled)}] ${p.percent}%`
                    : '';
                const bytesInfo =
                  p.totalBytes && p.completedBytes
                    ? ` (${formatByteSize(p.completedBytes)} / ${formatByteSize(p.totalBytes)})`
                    : '';
                updateEntry(id, {
                  text: `pulling ${targetModel}: ${p.status} ${bar}${bytesInfo}`.trim(),
                });
              },
            });
            if (res.ok) {
              updateEntry(id, {
                kind: 'success',
                text: `${res.message}\nTip: Run "ollama use ${targetModel}" to switch Kova to this model.`,
              });
            } else {
              updateEntry(id, { kind: 'error', text: res.message });
            }
          } finally {
            abortRef.current = null;
            setIsBusy(false);
          }
          return;
        }

        if (sub === 'run') {
          const targetModel = args[1]?.trim();
          const promptText = args.slice(2).join(' ').trim();
          if (!targetModel || !promptText) {
            appendEntry({
              kind: 'warn',
              text: 'Usage: ollama run <model> <prompt>  (e.g. ollama run qwen2.5-coder:1.5b "explain async/await")',
            });
            return;
          }

          const controller = new AbortController();
          abortRef.current = controller;
          setIsBusy(true);
          const id = appendEntry({
            kind: 'stream',
            text: `Loading ${targetModel}... (press Ctrl+C or Stop to cancel)`,
            meta: targetModel,
          });
          const runConfig: LlmRuntimeConfig = {
            ...llmConfig,
            engine: 'local_llm',
            provider: 'ollama',
            baseUrl: ollamaUrl,
            model: targetModel,
          };

          try {
            const res = await runLocalWorkspaceChat({
              config: runConfig,
              authToken,
              soulMarkdown:
                'You are Kova operating inside an interactive developer terminal. Answer accurately, concisely, and directly.',
              prompt: promptText,
              history: [],
              thinkingLevel: 'LOW',
              signal: controller.signal,
              onDelta: (delta) => {
                updateEntry(id, {
                  kind: 'stream',
                  text: delta.text || 'Generating...',
                  meta: `${delta.model} · ${delta.tokensPerSec} tok/s · ${delta.outputTokens} tok`,
                });
              },
            });
            updateEntry(id, {
              kind: res.stoppedByUser ? 'warn' : 'success',
              text: res.reply || '(Generation stopped)',
              meta: `${targetModel} · ${(res.durationMs / 1000).toFixed(1)}s · ${res.tokenUsage.outputTokens} tok`,
            });
          } catch (err) {
            updateEntry(id, {
              kind: 'error',
              text: err instanceof Error ? err.message : String(err),
            });
          } finally {
            abortRef.current = null;
            setIsBusy(false);
          }
          return;
        }

        appendEntry({
          kind: 'warn',
          text: `ollama: unknown subcommand "${sub}". Try: ollama list | ps | show | pull | run | use | warm | stop | rm`,
        });
        return;
      }

      // ────────────────────────────────────────────────────────────────
      // CODE STUDIO PROJECTS & FILESYSTEM
      // ────────────────────────────────────────────────────────────────
      if (cmd === 'projects') {
        const latest = loadStoredCodeProjects();
        setProjects(latest);
        const lines = latest.map((p, idx) => {
          const marker = p.id === activeProject?.id ? '*' : ' ';
          return `${marker} [${idx + 1}] ${p.name} (${p.files.length} files)`;
        });
        appendEntry({
          kind: 'output',
          text: `${lines.join('\n')}\n\nSwitch with: project <number or name>`,
        });
        return;
      }

      if (cmd === 'project') {
        const latest = loadStoredCodeProjects();
        setProjects(latest);
        if (!rawArgs) {
          appendEntry({
            kind: 'output',
            text: `Active project: ${activeProject?.name ?? '(none)'} (${activeFiles.length} files)`,
          });
          return;
        }
        const num = Number(rawArgs);
        let match: CodeProject | undefined;
        if (Number.isInteger(num) && num >= 1 && num <= latest.length) {
          match = latest[num - 1];
        } else {
          const q = rawArgs.toLowerCase();
          match = latest.find((p) => p.name.toLowerCase().includes(q) || p.id.toLowerCase() === q);
        }
        if (!match) {
          appendEntry({ kind: 'error', text: `project: no Code Studio project matched "${rawArgs}". Run "projects" to list.` });
          return;
        }
        setActiveProjectId(match.id);
        setCwd('');
        appendEntry({
          kind: 'success',
          text: `Switched active project to "${match.name}" (${match.files.length} files).`,
        });
        return;
      }

      if (cmd === 'pwd') {
        appendEntry({ kind: 'output', text: cwd ? `/${cwd}` : '/' });
        return;
      }

      if (cmd === 'cd') {
        const target = args[0] ?? '';
        const nextDir = normalizeTerminalPath(cwd, target || '/');
        if (!virtualDirExists(activeFiles, nextDir)) {
          appendEntry({ kind: 'error', text: `cd: ${target}: No such directory` });
          return;
        }
        setCwd(nextDir);
        return;
      }

      if (cmd === 'ls') {
        const res = listVirtualDir(activeFiles, cwd, args[0]);
        if (!res.ok) {
          appendEntry({ kind: 'error', text: res.error });
          return;
        }
        if (res.entries.length === 0) {
          appendEntry({ kind: 'output', text: '(empty directory)' });
          return;
        }
        const lines = res.entries.map((e) =>
          e.kind === 'dir'
            ? `dir   ${e.name}`
            : `file  ${e.name.padEnd(28, ' ')} ${String(e.lines ?? 0).padStart(4, ' ')} lines  ${formatByteSize(e.bytes)}`,
        );
        appendEntry({ kind: 'output', text: lines.join('\n') });
        return;
      }

      if (cmd === 'tree') {
        appendEntry({
          kind: 'output',
          text: buildVirtualTree(activeFiles, activeProject?.name ?? '.'),
        });
        return;
      }

      if (cmd === 'cat') {
        if (!args[0]) {
          appendEntry({ kind: 'warn', text: 'Usage: cat <file>' });
          return;
        }
        const res = readVirtualFile(activeFiles, cwd, args[0]);
        if (!res.ok) {
          appendEntry({ kind: 'error', text: res.error });
          return;
        }
        appendEntry({
          kind: 'output',
          text: `${res.text}${res.truncated ? `\n... (truncated, showing first 160 of ${res.totalLines} lines)` : ''}`,
          meta: `${res.path} (${res.totalLines} lines)`,
        });
        return;
      }

      if (cmd === 'head' || cmd === 'tail') {
        let count = 15;
        let target = args[0];
        if (args[0] === '-n' && args[1] && args[2]) {
          count = Number(args[1]) || 15;
          target = args[2];
        } else if (args[0]?.startsWith('-') && /^\-\d+$/.test(args[0]) && args[1]) {
          count = Number(args[0].slice(1)) || 15;
          target = args[1];
        }
        if (!target) {
          appendEntry({ kind: 'warn', text: `Usage: ${cmd} [-n N] <file>` });
          return;
        }
        const res = sliceVirtualFileLines(activeFiles, cwd, target, cmd, count);
        if (!res.ok) {
          appendEntry({ kind: 'error', text: res.error });
          return;
        }
        appendEntry({ kind: 'output', text: res.text, meta: `${res.path} (${res.totalLines} total lines)` });
        return;
      }

      if (cmd === 'wc') {
        const res = computeVirtualFileStats(activeFiles, cwd, args[0]);
        if (!res.ok) {
          appendEntry({ kind: 'error', text: res.error });
          return;
        }
        const fmt = (r: { lines: number; words: number; bytes: number; path: string }) =>
          `${String(r.lines).padStart(6, ' ')}  ${String(r.words).padStart(7, ' ')}  ${String(r.bytes).padStart(8, ' ')}  ${r.path}`;
        const lines = [
          ' LINES    WORDS     BYTES  FILE',
          ...res.rows.map(fmt),
          ...(res.rows.length > 1 ? ['────────────────────────────────────────', fmt(res.total)] : []),
        ];
        appendEntry({ kind: 'output', text: lines.join('\n') });
        return;
      }

      if (cmd === 'touch') {
        if (!args[0]) {
          appendEntry({ kind: 'warn', text: 'Usage: touch <file> [initial text]' });
          return;
        }
        const initialContent = args.length > 1 ? args.slice(1).join(' ') : undefined;
        if (activeProject) ensureGitRepo(activeProject);
        const res = touchVirtualFile(activeFiles, cwd, args[0], initialContent);
        if (!res.ok) {
          appendEntry({ kind: 'error', text: res.error });
          return;
        }
        persistActiveProjectFiles(res.files);
        appendEntry({
          kind: 'success',
          text: res.created
            ? `Created ${res.path}.`
            : initialContent !== undefined
              ? `Updated ${res.path}.`
              : `File ${res.path} already exists.`,
        });
        return;
      }

      if (cmd === 'cp') {
        if (!args[0] || !args[1]) {
          appendEntry({ kind: 'warn', text: 'Usage: cp <source> <dest>' });
          return;
        }
        if (activeProject) ensureGitRepo(activeProject);
        const res = copyVirtualFile(activeFiles, cwd, args[0], args[1]);
        if (!res.ok) {
          appendEntry({ kind: 'error', text: res.error });
          return;
        }
        persistActiveProjectFiles(res.files);
        appendEntry({ kind: 'success', text: `Copied ${res.src} -> ${res.dest}.` });
        return;
      }

      if (cmd === 'mv') {
        if (!args[0] || !args[1]) {
          appendEntry({ kind: 'warn', text: 'Usage: mv <source> <dest>' });
          return;
        }
        if (activeProject) ensureGitRepo(activeProject);
        const res = moveVirtualFile(activeFiles, cwd, args[0], args[1]);
        if (!res.ok) {
          appendEntry({ kind: 'error', text: res.error });
          return;
        }
        persistActiveProjectFiles(res.files);
        appendEntry({ kind: 'success', text: `Moved ${res.src} -> ${res.dest}.` });
        return;
      }

      if (cmd === 'rm') {
        if (!args[0]) {
          appendEntry({ kind: 'warn', text: 'Usage: rm <file>' });
          return;
        }
        if (activeProject) ensureGitRepo(activeProject);
        const res = removeVirtualFile(activeFiles, cwd, args[0]);
        if (!res.ok) {
          appendEntry({ kind: 'error', text: res.error });
          return;
        }
        persistActiveProjectFiles(res.files);
        appendEntry({ kind: 'success', text: `Removed ${res.path}.` });
        return;
      }

      if (cmd === 'grep') {
        if (!rawArgs) {
          appendEntry({ kind: 'warn', text: 'Usage: grep <pattern>' });
          return;
        }
        const matches = grepProjectFiles(activeFiles, rawArgs, { maxMatches: 40 });
        if (matches.length === 0) {
          appendEntry({ kind: 'output', text: `No matches for "${rawArgs}" in ${activeProject?.name ?? 'project'}.` });
          return;
        }
        appendEntry({
          kind: 'output',
          text: matches.map((m) => `${m.path}:${m.line}: ${m.text}`).join('\n'),
          meta: `${matches.length} match(es)`,
        });
        return;
      }

      if (cmd === 'find') {
        const hits = findVirtualFiles(activeFiles, rawArgs);
        appendEntry({
          kind: 'output',
          text: hits.length > 0 ? hits.map((f) => f.path).join('\n') : `No files matched "${rawArgs}".`,
        });
        return;
      }

      if (cmd === 'audit') {
        const result = auditProjectDefects(activeFiles);
        if (result.defects.length === 0) {
          appendEntry({ kind: 'success', text: result.summary });
          return;
        }
        const lines = [
          result.summary,
          '',
          ...result.defects
            .slice(0, 20)
            .map((d) => `[${d.severity.toUpperCase()}] ${d.path}:${d.line}  ${d.title} — ${d.suggestion}`),
        ];
        appendEntry({
          kind: result.criticalCount > 0 ? 'error' : 'warn',
          text: lines.join('\n'),
        });
        return;
      }

      if (cmd === 'test' || cmd === 'verify') {
        if (!activeProject || activeFiles.length === 0) {
          appendEntry({ kind: 'warn', text: 'No active Code Studio project loaded.' });
          return;
        }
        const controller = new AbortController();
        abortRef.current = controller;
        setIsBusy(true);
        const id = appendEntry({
          kind: 'stream',
          text: `Running isolated sandbox verification for "${activeProject.name}"...`,
        });
        try {
          const res = await fetch('/api/code/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ files: activeFiles, runTests: true }),
            signal: controller.signal,
          });
          if (!res.ok) {
            updateEntry(id, { kind: 'error', text: `Verification endpoint returned HTTP ${res.status}` });
            return;
          }
          const data = (await res.json()) as CodeVerifyResult;
          const outputLines = [
            data.summary,
            data.stdout ? `\n${data.stdout.trim()}` : '',
            data.stderr ? `\n${data.stderr.trim()}` : '',
          ]
            .filter(Boolean)
            .join('\n');
          updateEntry(id, {
            kind: data.ok ? 'success' : 'error',
            text: outputLines,
            meta: `exit ${data.exitCode} · ${data.durationMs}ms`,
          });
        } catch (err) {
          updateEntry(id, {
            kind: 'error',
            text:
              err instanceof Error && err.name === 'AbortError'
                ? 'Verification cancelled.'
                : `Verification failed: ${err instanceof Error ? err.message : String(err)}`,
          });
        } finally {
          abortRef.current = null;
          setIsBusy(false);
        }
        return;
      }

      if (cmd === 'memory') {
        const sub = args[0]?.toLowerCase() ?? 'list';
        if (sub === 'list') {
          if (memories.length === 0) {
            appendEntry({ kind: 'output', text: 'Memory Vault is empty.' });
            return;
          }
          const lines = memories.map(
            (m, i) => `[${i + 1}] (${m.category}) ${m.title}: ${m.content.slice(0, 110)}`,
          );
          appendEntry({ kind: 'output', text: lines.join('\n'), meta: `${memories.length} memories` });
          return;
        }
        if (sub === 'add') {
          const text = args.slice(1).join(' ').trim();
          if (!text) {
            appendEntry({ kind: 'warn', text: 'Usage: memory add <fact or note>' });
            return;
          }
          onAddMemory({
            title: text.slice(0, 56),
            content: text,
            category: 'fact',
            tags: ['terminal'],
          });
          appendEntry({ kind: 'success', text: `Saved to Memory Vault: "${text}"` });
          return;
        }
        appendEntry({ kind: 'warn', text: 'Usage: memory <list | add <text>>' });
        return;
      }

      if (cmd === 'skills') {
        const lines = skills.map(
          (s) => `[${s.enabled ? 'ON ' : 'OFF'}] ${s.name.padEnd(28, ' ')} (${s.category})`,
        );
        appendEntry({ kind: 'output', text: lines.join('\n') || 'No skills configured.' });
        return;
      }

      if (cmd === 'automations') {
        const lines = automations.map(
          (a) => `[${a.status.toUpperCase().padEnd(6, ' ')}] ${a.name.padEnd(28, ' ')} (${a.cadence})`,
        );
        appendEntry({ kind: 'output', text: lines.join('\n') || 'No scheduled tasks configured.' });
        return;
      }

      if (cmd === 'sessions') {
        const lines = sessions.map(
          (s, i) => `[${i + 1}] ${s.title} (${s.messageCount} msgs)`,
        );
        appendEntry({ kind: 'output', text: lines.join('\n') || 'No sessions yet.' });
        return;
      }

      if (cmd === 'browse' || cmd === 'curl') {
        const urlArg = args[0]?.trim();
        if (!urlArg) {
          appendEntry({ kind: 'warn', text: `Usage: ${cmd} <https://url>` });
          return;
        }
        setIsBusy(true);
        const id = appendEntry({ kind: 'stream', text: `Fetching ${urlArg}...` });
        try {
          const res = await fetch('/api/web/extract', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: urlArg }),
          });
          const raw = await res.text();
          let data: {
            finalUrl?: string;
            statusCode?: number;
            title?: string;
            headings?: string[];
            links?: Array<{ text: string; href: string }>;
            textContent?: string;
            wordCount?: number;
            error?: string;
          } = {};
          try {
            data = JSON.parse(raw) as typeof data;
          } catch {
            throw new Error(raw.trim().slice(0, 180) || `HTTP ${res.status}`);
          }
          if (!res.ok) {
            throw new Error(data.error || `Request failed (${res.status})`);
          }
          const lines = [
            `Title : ${data.title || urlArg}`,
            `URL   : ${data.finalUrl || urlArg} (HTTP ${data.statusCode ?? 200}, ${data.wordCount ?? 0} words)`,
            ...(data.headings && data.headings.length > 0
              ? ['', 'Headings:', ...data.headings.slice(0, 8).map((h) => `  • ${h}`)]
              : []),
            ...(data.links && data.links.length > 0
              ? ['', 'Top Links:', ...data.links.slice(0, 6).map((l) => `  • ${l.text} -> ${l.href}`)]
              : []),
            '',
            (data.textContent || '').slice(0, 1600),
          ];
          updateEntry(id, { kind: 'success', text: lines.join('\n') });
        } catch (err) {
          updateEntry(id, {
            kind: 'error',
            text: err instanceof Error ? err.message : 'Unable to fetch webpage.',
          });
        } finally {
          setIsBusy(false);
        }
        return;
      }

      if (cmd === 'secrets') {
        setIsBusy(true);
        const id = appendEntry({ kind: 'output', text: 'Checking server-side Secrets status...' });
        try {
          const idToken = await getFirebaseIdToken();
          const headers: Record<string, string> = {};
          if (idToken) headers.Authorization = `Bearer ${idToken}`;
          const res = await fetch('/api/secrets/status', { headers });
          const raw = await res.text();
          const data = JSON.parse(raw) as {
            configuredCount?: number;
            secrets?: Array<{ envVar: string; label: string; configured: boolean }>;
            error?: string;
          };
          if (!res.ok || !Array.isArray(data.secrets)) {
            throw new Error(data.error || `HTTP ${res.status}`);
          }
          const lines = [
            `Connected API Secrets (${data.configuredCount ?? 0} active · server-managed credentials):`,
            ...data.secrets.map(
              (s) =>
                `  [${s.configured ? 'SET' : '---'}] ${s.envVar.padEnd(26, ' ')} ${s.label}`,
            ),
          ];
          updateEntry(id, { kind: 'success', text: lines.join('\n') });
        } catch (err) {
          updateEntry(id, {
            kind: 'error',
            text: err instanceof Error ? err.message : 'Unable to check server secrets.',
          });
        } finally {
          setIsBusy(false);
        }
        return;
      }

      if (cmd === 'api') {
        const methodArg = (args[0] ?? '').toUpperCase();
        const isMethod = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(methodArg);
        const method = isMethod ? methodArg : 'GET';
        const urlArg = isMethod ? args[1] : args[0];
        const secretArg = isMethod ? args[2] : args[1];
        const jsonArg = isMethod ? args.slice(3).join(' ') : args.slice(2).join(' ');

        if (!urlArg) {
          appendEntry({
            kind: 'warn',
            text: 'Usage: api [GET|POST] <https://url> [SECRET_ENV_VAR] [jsonBody]\nExample: api GET https://api.github.com/zen GITHUB_TOKEN',
          });
          return;
        }
        setIsBusy(true);
        const id = appendEntry({
          kind: 'stream',
          text: `Proxying ${method} ${urlArg}${secretArg ? ` with ${secretArg}` : ''}...`,
        });
        try {
          let parsedBody: unknown;
          if (jsonArg.trim()) {
            try {
              parsedBody = JSON.parse(jsonArg);
            } catch {
              parsedBody = jsonArg;
            }
          }
          const idToken = await getFirebaseIdToken();
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (idToken) headers.Authorization = `Bearer ${idToken}`;
          const res = await fetch('/api/integrations/proxy', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              url: urlArg,
              method,
              secretEnvVar: secretArg && secretArg !== '-' ? secretArg : undefined,
              body: parsedBody,
            }),
          });
          const raw = await res.text();
          const data = JSON.parse(raw) as {
            statusCode?: number;
            durationMs?: number;
            url?: string;
            secretEnvVarUsed?: string | null;
            bodyText?: string;
            error?: string;
          };
          if (!res.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
          }
          updateEntry(id, {
            kind: 'success',
            text: [
              `HTTP ${data.statusCode} · ${data.durationMs ?? 0}ms${data.secretEnvVarUsed ? ` · Secret: ${data.secretEnvVarUsed}` : ''}`,
              `URL: ${data.url ?? urlArg}`,
              '',
              (data.bodyText ?? '').slice(0, 2200),
            ].join('\n'),
          });
        } catch (err) {
          updateEntry(id, {
            kind: 'error',
            text: err instanceof Error ? err.message : 'Proxied API request failed.',
          });
        } finally {
          setIsBusy(false);
        }
        return;
      }

      if (cmd === 'local') {
        const sub = args[0]?.toLowerCase() ?? 'status';
        if (sub === 'token') {
          const tok = args[1]?.trim();
          if (!tok) {
            appendEntry({
              kind: 'warn',
              text: 'Usage: local token <your-bridge-token>  (get the token from Device Monitor -> Web Agent & OS Bridge)',
            });
            return;
          }
          setBridgeToken(tok);
          appendEntry({ kind: 'success', text: 'Local OS Bridge session token updated.' });
          return;
        }
        if (sub === 'status') {
          const tok = args[1]?.trim() || bridgeToken;
          if (!tok) {
            appendEntry({
              kind: 'warn',
              text: 'Set your bridge token first with: local token <token> (download kova-local-bridge.mjs from Get Windows Desktop App or Device Monitor).',
            });
            return;
          }
          setIsBusy(true);
          const id = appendEntry({ kind: 'output', text: `Probing ${LOCAL_BRIDGE_DEFAULT_URL}...` });
          try {
            const health = await probeLocalBridge(tok, LOCAL_BRIDGE_DEFAULT_URL);
            updateEntry(id, {
              kind: health.ok ? 'success' : 'error',
              text: health.ok
                ? `Connected: ${health.hostname} (${health.platform}, Node ${health.nodeVersion})\nCWD: ${health.cwd}`
                : health.error || 'Local OS bridge offline.',
            });
          } finally {
            setIsBusy(false);
          }
          return;
        }
        if (sub === 'exec') {
          const shellCmd = args.slice(1).join(' ').trim();
          if (!shellCmd) {
            appendEntry({ kind: 'warn', text: 'Usage: local exec <shell command>' });
            return;
          }
          if (!bridgeToken) {
            appendEntry({
              kind: 'warn',
              text: 'Set your bridge token first with: local token <token>',
            });
            return;
          }
          setIsBusy(true);
          const id = appendEntry({ kind: 'stream', text: `Executing "${shellCmd}" on local bridge...` });
          try {
            const res = await execLocalBridgeCommand(bridgeToken, shellCmd, LOCAL_BRIDGE_DEFAULT_URL);
            updateEntry(id, {
              kind: res.ok ? 'success' : 'error',
              text: `${res.stdout}${res.stderr ? `\nSTDERR:\n${res.stderr}` : ''}` || `(exit ${res.exitCode})`,
              meta: `exit ${res.exitCode} · ${res.cwd || ''}`,
            });
          } catch (err) {
            updateEntry(id, {
              kind: 'error',
              text: err instanceof Error ? err.message : 'Local bridge execution failed.',
            });
          } finally {
            setIsBusy(false);
          }
          return;
        }
        appendEntry({
          kind: 'warn',
          text: 'Usage: local <status|token <tok>|exec <command>>',
        });
        return;
      }

      appendEntry({
        kind: 'error',
        text: `Command not found: "${cmd}". Type "help" to list supported Kova Terminal commands.`,
      });
    },
    [
      activeFiles,
      activeProject,
      appendEntry,
      automations,
      bridgeToken,
      cwd,
      ensureGitRepo,
      getOllamaBaseUrl,
      gitRepos,
      history,
      llmConfig,
      localLlmStatus,
      memories,
      onAddMemory,
      onUpdateLlmConfig,
      persistActiveProjectFiles,
      promptPrefix,
      saveGitRepo,
      sessions,
      skills,
      soul,
      updateEntry,
    ],
  );

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      setEntries([]);
      return;
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      if (isBusy) {
        stopRunning();
        appendEntry({ kind: 'warn', text: '^C (stopped)' });
      } else if (input) {
        setInput('');
      }
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const res = autocompleteTerminalInput(input, activeFiles, cwd);
      setInput(res.completed);
      if (res.matches.length > 1) {
        setTabHint(res.matches.slice(0, 8).join('   '));
      } else {
        setTabHint('');
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const nextIdx = historyIndex === -1 ? history.length - 1 : Math.max(0, historyIndex - 1);
      setHistoryIndex(nextIdx);
      setInput(history[nextIdx] ?? '');
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIndex === -1) return;
      if (historyIndex >= history.length - 1) {
        setHistoryIndex(-1);
        setInput('');
      } else {
        const nextIdx = historyIndex + 1;
        setHistoryIndex(nextIdx);
        setInput(history[nextIdx] ?? '');
      }
      return;
    }
    if (e.key === 'Enter' && !isBusy) {
      e.preventDefault();
      void executeCommand(input);
    }
  };

  return (
    <div className="h-full flex flex-col bg-[#111114] text-zinc-100">
      <h1 className="sr-only">Terminal</h1>
      {/* Terminal Toolbar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-[#18181B] border-b border-zinc-800">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 text-xs font-mono font-semibold text-zinc-200">
            <TerminalIcon className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <span>kova-shell</span>
          </div>

          <div className="h-4 w-px bg-zinc-700" aria-hidden="true" />

          <label className="flex items-center gap-1.5 text-xs text-zinc-400 min-w-0">
            <FolderGit2 className="w-3.5 h-3.5 text-sky-400 shrink-0" aria-hidden="true" />
            <span className="sr-only">Active Code Studio project</span>
            <select
              value={activeProject?.id ?? ''}
              onChange={(e) => {
                setActiveProjectId(e.target.value);
                setCwd('');
              }}
              className="bg-zinc-900 border border-zinc-700 rounded-md px-2 py-1 text-xs font-mono text-zinc-200 focus:outline-none focus:border-sky-500 max-w-[200px]"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>

          <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-800/90 border border-zinc-700 text-xs font-mono text-amber-300">
            <GitBranch className="w-3 h-3" aria-hidden="true" />
            {activeBranch}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenModelHub}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono border transition-colors cursor-pointer ${
              llmConfig.engine === 'local_llm'
                ? 'bg-emerald-950/50 border-emerald-800 text-emerald-300 hover:bg-emerald-950'
                : 'bg-blue-950/50 border-blue-800 text-blue-300 hover:bg-blue-950'
            }`}
          >
            {llmConfig.engine === 'local_llm' ? (
              <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{formatActiveModelBadge(llmConfig)}</span>
          </button>

          {isBusy && (
            <button
              type="button"
              onClick={stopRunning}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-mono font-semibold bg-red-600 hover:bg-red-500 text-white cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" aria-hidden="true" />
              Stop
            </button>
          )}

          <button
            type="button"
            onClick={() => setEntries([])}
            aria-label="Clear terminal"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-mono text-zinc-300 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Clear
          </button>
        </div>
      </div>

      {/* Quick-Run Command Strip */}
      <div className="shrink-0 flex items-center gap-1.5 px-3 sm:px-4 py-2 bg-[#111114] border-b border-zinc-800/80 overflow-x-auto snap-x">
        <span className="text-xs font-mono text-zinc-500 shrink-0 mr-1">Quick run:</span>
        {QUICK_COMMANDS.map((q) => (
          <button
            key={q.cmd}
            type="button"
            disabled={isBusy}
            onClick={() => void executeCommand(q.cmd)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-mono text-zinc-300 bg-zinc-800/80 hover:bg-zinc-700 hover:text-white border border-zinc-700/80 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            <Play className="w-2.5 h-2.5 text-emerald-400" aria-hidden="true" />
            {q.label}
          </button>
        ))}
      </div>

      {/* Scrollable Output Buffer */}
      <div
        ref={scrollRef}
        onClick={() => inputRef.current?.focus()}
        className="flex-1 min-h-0 overflow-y-auto px-4 py-4 font-mono text-[13px] leading-relaxed space-y-3"
      >
        {entries.map((entry) => {
          if (entry.kind === 'command') {
            return (
              <div key={entry.id} className="flex items-start gap-2 pt-1">
                <span className="text-emerald-400 font-semibold shrink-0 select-none">
                  {entry.promptPrefix}
                </span>
                <span className="text-white break-all">{entry.text}</span>
              </div>
            );
          }

          const toneClass =
            entry.kind === 'error'
              ? 'text-red-400'
              : entry.kind === 'warn'
                ? 'text-amber-300'
                : entry.kind === 'success'
                  ? 'text-emerald-300'
                  : entry.kind === 'stream'
                    ? 'text-sky-200'
                    : 'text-zinc-300';

          return (
            <div key={entry.id} className="pl-3">
              {entry.meta && (
                <div className="text-xs text-zinc-500 mb-0.5 select-none">{entry.meta}</div>
              )}
              <pre className={`whitespace-pre-wrap break-words font-mono text-[13px] ${toneClass}`}>
                {entry.text}
              </pre>
            </div>
          );
        })}
      </div>

      {/* Tab Autocomplete Hint */}
      {tabHint && (
        <div className="shrink-0 px-4 py-1.5 bg-zinc-900 border-t border-zinc-800 font-mono text-xs text-sky-300 truncate">
          {tabHint}
        </div>
      )}

      {/* Command Input Prompt */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!isBusy) void executeCommand(input);
        }}
        className="shrink-0 px-3 sm:px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-[#18181B] border-t border-zinc-800 font-mono text-sm space-y-1"
      >
        <div className="sm:hidden text-[11px] text-emerald-400/85 truncate select-none">
          {promptPrefix.replace(/\s*\$$/, '')}
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden sm:inline text-emerald-400 font-semibold shrink-0 select-none">
            {promptPrefix}
          </span>
          <span className="sm:hidden text-emerald-400 font-semibold shrink-0 select-none">
            $
          </span>
          <input
            ref={inputRef}
            type="text"
            value={input}
            disabled={isBusy}
            onChange={(e) => {
              setInput(e.target.value);
              if (tabHint) setTabHint('');
            }}
            onKeyDown={handleKeyDown}
            placeholder={isBusy ? 'Running... (Ctrl+C to stop)' : 'Type a command (help, git status, ask)...'}
            aria-label="Terminal command input"
            autoComplete="off"
            spellCheck={false}
            className="flex-1 min-w-0 bg-transparent text-zinc-100 placeholder-zinc-500 focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={isBusy || !input.trim()}
            className="px-3 py-1 rounded-md text-xs font-semibold bg-[#1D4ED8] hover:bg-[#1E40AF] text-white disabled:opacity-40 cursor-pointer shrink-0"
          >
            Run
          </button>
        </div>
      </form>
    </div>
  );
}
