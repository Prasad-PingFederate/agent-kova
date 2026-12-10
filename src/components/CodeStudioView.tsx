import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  ExternalLink,
  Eye,
  FileCode2,
  FilePlus2,
  FolderPlus,
  GitCompare,
  Globe,
  Link2,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Terminal,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { generateEntityId, sanitizeExternalUrl } from '../lib/agentEngine';
import { estimateInrCost, formatInrAmount } from '../lib/budgetMath';
import {
  bundleHtmlProjectPreview,
  computeProjectDiffs,
  inferLanguageFromPath,
  normalizeVirtualPath,
} from '../lib/codeDiff';
import { createStarterCodeProjects } from '../lib/starterProjects';
import type {
  AgentArtifact,
  CodeAgentMode,
  CodeAgentResponse,
  CodeProject,
  CodeProjectMessage,
  CodeVerifyResult,
  ThinkingDepth,
  VirtualProjectFile,
  WebSearchMode,
} from '../lib/types';
import { MarkdownContent } from './MarkdownContent';

const CODE_PROJECTS_STORAGE_KEY = 'kova_code_projects_v1';

const DEPTH_OPTIONS: Array<{ value: ThinkingDepth; label: string }> = [
  { value: 'LOW', label: 'Fast' },
  { value: 'MEDIUM', label: 'Balanced' },
  { value: 'HIGH', label: 'Deep' },
  { value: 'XHIGH', label: 'Max' },
];

const SEARCH_MODES: Array<{ value: WebSearchMode; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'live', label: 'Live' },
  { value: 'deep', label: 'Deep' },
];

type CenterTab = 'code' | 'diff' | 'preview' | 'terminal';

function loadStoredProjects(): CodeProject[] {
  if (typeof window === 'undefined') return createStarterCodeProjects();
  try {
    const raw = window.localStorage.getItem(CODE_PROJECTS_STORAGE_KEY);
    if (!raw) return createStarterCodeProjects();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return createStarterCodeProjects();
    return parsed as CodeProject[];
  } catch {
    return createStarterCodeProjects();
  }
}

interface CodeStudioViewProps {
  defaultThinkingLevel: ThinkingDepth;
  externalCreateTrigger?: number;
  importedArtifact?: AgentArtifact | null;
  onClearImportedArtifact?: () => void;
}

export function CodeStudioView({
  defaultThinkingLevel,
  externalCreateTrigger = 0,
  importedArtifact,
  onClearImportedArtifact,
}: CodeStudioViewProps) {
  const [projects, setProjects] = useState<CodeProject[]>(() => loadStoredProjects());
  const [activeProjectId, setActiveProjectId] = useState<string>(
    () => loadStoredProjects()[0]?.id ?? 'proj_rate_limiter',
  );
  const [activeFilePath, setActiveFilePath] = useState<string>(
    () => loadStoredProjects()[0]?.files[0]?.path ?? '',
  );
  const [centerTab, setCenterTab] = useState<CenterTab>('code');

  // Editor / Explorer creation controls
  const [addingFile, setAddingFile] = useState(false);
  const [newFilePath, setNewFilePath] = useState('');
  const [fileError, setFileError] = useState<string | null>(null);
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectTemplate, setNewProjectTemplate] = useState<'typescript' | 'webapp'>('typescript');
  const [previewNonce, setPreviewNonce] = useState(0);

  // Verification / Test Runner state
  const [isVerifying, setIsVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<CodeVerifyResult | null>(null);

  // Coding Agent state
  const [agentPrompt, setAgentPrompt] = useState('');
  const [agentMode, setAgentMode] = useState<CodeAgentMode>('build');
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingDepth>(defaultThinkingLevel);
  const [webSearchMode, setWebSearchMode] = useState<WebSearchMode>('live');
  const [showUrlBar, setShowUrlBar] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [referenceUrls, setReferenceUrls] = useState<string[]>([]);
  const [isRunningAgent, setIsRunningAgent] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});

  const fileInputRef = useRef<HTMLInputElement>(null);
  const threadEndRef = useRef<HTMLDivElement>(null);
  const lastCreateTriggerRef = useRef(externalCreateTrigger);

  useEffect(() => {
    try {
      window.localStorage.setItem(CODE_PROJECTS_STORAGE_KEY, JSON.stringify(projects));
    } catch {
      // Ignore storage quota errors in restricted frames
    }
  }, [projects]);

  useEffect(() => {
    if (externalCreateTrigger !== lastCreateTriggerRef.current) {
      lastCreateTriggerRef.current = externalCreateTrigger;
      setCreatingProject(true);
    }
  }, [externalCreateTrigger]);

  // Handle one-click import from Artifact Studio
  useEffect(() => {
    if (!importedArtifact) return;
    const ext =
      importedArtifact.language === 'typescript'
        ? 'ts'
        : importedArtifact.language === 'javascript'
          ? 'js'
          : importedArtifact.language === 'html'
            ? 'html'
            : importedArtifact.language === 'css'
              ? 'css'
              : importedArtifact.language === 'json'
                ? 'json'
                : importedArtifact.language === 'python'
                  ? 'py'
                  : 'md';
    const slug =
      importedArtifact.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 36) || 'artifact';
    const filePath = ext === 'html' ? 'index.html' : `src/${slug}.${ext}`;
    const now = new Date().toISOString();
    const initialFiles: VirtualProjectFile[] = [
      {
        path: filePath,
        language: inferLanguageFromPath(filePath),
        content: importedArtifact.content,
      },
    ];
    const newProj: CodeProject = {
      id: generateEntityId('proj'),
      name: importedArtifact.title.slice(0, 64),
      description: `Imported from Artifact Studio (${importedArtifact.kind}).`,
      template: ext === 'html' ? 'webapp' : 'custom',
      files: initialFiles,
      baselineFiles: initialFiles.map((f) => ({ ...f })),
      checkpoints: [],
      messages: [],
      createdAt: now,
      updatedAt: now,
    };
    setProjects((prev) => [newProj, ...prev]);
    setActiveProjectId(newProj.id);
    setActiveFilePath(filePath);
    setCenterTab(ext === 'html' ? 'preview' : 'code');
    setVerifyResult(null);
    onClearImportedArtifact?.();
  }, [importedArtifact, onClearImportedArtifact]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0],
    [projects, activeProjectId],
  );

  // Ensure activeFilePath stays valid when switching projects
  useEffect(() => {
    if (!activeProject) return;
    if (!activeProject.files.some((f) => f.path === activeFilePath)) {
      setActiveFilePath(activeProject.files[0]?.path ?? '');
    }
  }, [activeProject, activeFilePath]);

  useEffect(() => {
    if (activeProject?.messages.length || isRunningAgent) {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeProject?.messages.length, isRunningAgent]);

  const activeFile = activeProject?.files.find((f) => f.path === activeFilePath) ?? null;

  const projectDiffs = useMemo(
    () =>
      activeProject ? computeProjectDiffs(activeProject.baselineFiles, activeProject.files) : [],
    [activeProject],
  );

  const diffByPath = useMemo(() => {
    const map = new Map<string, (typeof projectDiffs)[number]>();
    for (const d of projectDiffs) map.set(d.path, d);
    return map;
  }, [projectDiffs]);

  const previewHtml = useMemo(
    () =>
      activeProject ? bundleHtmlProjectPreview(activeProject.files, activeProject.name) : null,
    [activeProject],
  );

  const updateActiveProject = (updater: (project: CodeProject) => CodeProject) => {
    setProjects((prev) =>
      prev.map((p) => (p.id === activeProject.id ? updater(p) : p)),
    );
  };

  const handleEditActiveFileContent = (nextContent: string) => {
    if (!activeFile) return;
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      files: proj.files.map((f) =>
        f.path === activeFile.path ? { ...f, content: nextContent } : f,
      ),
      updatedAt: now,
    }));
  };

  const handleAddFile = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const safePath = normalizeVirtualPath(newFilePath);
      if (activeProject.files.some((f) => f.path === safePath)) {
        setFileError(`"${safePath}" already exists in this project.`);
        return;
      }
      const now = new Date().toISOString();
      const created: VirtualProjectFile = {
        path: safePath,
        language: inferLanguageFromPath(safePath),
        content: '',
      };
      updateActiveProject((proj) => ({
        ...proj,
        files: [...proj.files, created].sort((a, b) => a.path.localeCompare(b.path)),
        updatedAt: now,
      }));
      setActiveFilePath(safePath);
      setNewFilePath('');
      setAddingFile(false);
      setFileError(null);
      setCenterTab('code');
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Invalid file path.');
    }
  };

  const handleDeleteFile = (filePath: string) => {
    if (activeProject.files.length <= 1) {
      setFileError('Keep at least one file in the project.');
      return;
    }
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      files: proj.files.filter((f) => f.path !== filePath),
      updatedAt: now,
    }));
  };

  const handleCreateProject = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newProjectName.trim();
    if (!cleaned) return;
    const now = new Date().toISOString();
    const initialFiles: VirtualProjectFile[] =
      newProjectTemplate === 'webapp'
        ? [
            {
              path: 'index.html',
              language: 'html',
              content: `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <title>${cleaned.replace(/[<>&"]/g, '')}</title>\n  <link rel="stylesheet" href="styles.css" />\n</head>\n<body>\n  <main class="app">\n    <h1>${cleaned.replace(/[<>&"]/g, '')}</h1>\n    <p id="status">Ready to build with Kova Code Agent.</p>\n    <button id="actionBtn" type="button">Run Action</button>\n  </main>\n  <script src="app.js"></script>\n</body>\n</html>\n`,
            },
            {
              path: 'styles.css',
              language: 'css',
              content: `body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; padding: 24px; }\n.app { max-width: 680px; margin: 0 auto; background: #1e293b; border-radius: 12px; padding: 24px; }\nbutton { margin-top: 12px; padding: 8px 14px; border-radius: 8px; border: 0; background: #2563eb; color: #fff; font-weight: 600; cursor: pointer; }\n`,
            },
            {
              path: 'app.js',
              language: 'javascript',
              content: `let count = 0;\ndocument.getElementById('actionBtn').addEventListener('click', () => {\n  count += 1;\n  document.getElementById('status').textContent = 'Action clicked ' + count + ' time(s).';\n});\n`,
            },
          ]
        : [
            {
              path: 'src/index.ts',
              language: 'typescript',
              content: `export function greet(name: string): string {\n  return \`Hello, \${name.trim() || 'Kova'}!\`;\n}\n`,
            },
            {
              path: 'src/index.test.ts',
              language: 'typescript',
              content: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greet } from './index';\n\ntest('greet returns personalized message', () => {\n  assert.equal(greet('Engineer'), 'Hello, Engineer!');\n});\n`,
            },
          ];

    const created: CodeProject = {
      id: generateEntityId('proj'),
      name: cleaned.slice(0, 64),
      description:
        newProjectTemplate === 'webapp'
          ? 'Interactive HTML/CSS/JS project with live preview.'
          : 'TypeScript project with isolated node:test verification.',
      template: newProjectTemplate,
      files: initialFiles,
      baselineFiles: initialFiles.map((f) => ({ ...f })),
      checkpoints: [],
      messages: [],
      createdAt: now,
      updatedAt: now,
    };

    setProjects((prev) => [created, ...prev]);
    setActiveProjectId(created.id);
    setActiveFilePath(initialFiles[0].path);
    setCenterTab(newProjectTemplate === 'webapp' ? 'preview' : 'code');
    setVerifyResult(null);
    setNewProjectName('');
    setCreatingProject(false);
  };

  const handleImportLocalFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setFileError(null);
    const imported: VirtualProjectFile[] = [];
    for (const file of Array.from(fileList).slice(0, 12)) {
      try {
        const safePath = normalizeVirtualPath(file.name);
        const text = await file.text();
        imported.push({
          path: safePath,
          language: inferLanguageFromPath(safePath),
          content: text.slice(0, 100_000),
        });
      } catch (err) {
        setFileError(err instanceof Error ? err.message : `Skipped invalid file ${file.name}`);
      }
    }
    if (imported.length > 0) {
      const now = new Date().toISOString();
      updateActiveProject((proj) => {
        const merged = new Map(proj.files.map((f) => [f.path, f]));
        for (const f of imported) merged.set(f.path, f);
        return {
          ...proj,
          files: Array.from(merged.values()).sort((a, b) => a.path.localeCompare(b.path)),
          updatedAt: now,
        };
      });
      setActiveFilePath(imported[0].path);
      setCenterTab('code');
    }
    e.target.value = '';
  };

  const handleAcceptAllDiffs = () => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      baselineFiles: proj.files.map((f) => ({ ...f })),
      updatedAt: now,
    }));
  };

  const handleAcceptFileDiff = (filePath: string) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => {
      const current = proj.files.find((f) => f.path === filePath);
      const nextBaseline = proj.baselineFiles.filter((f) => f.path !== filePath);
      if (current) nextBaseline.push({ ...current });
      return {
        ...proj,
        baselineFiles: nextBaseline.sort((a, b) => a.path.localeCompare(b.path)),
        updatedAt: now,
      };
    });
  };

  const handleRevertFileDiff = (filePath: string) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => {
      const base = proj.baselineFiles.find((f) => f.path === filePath);
      const nextFiles = proj.files.filter((f) => f.path !== filePath);
      if (base) nextFiles.push({ ...base });
      return {
        ...proj,
        files: nextFiles.sort((a, b) => a.path.localeCompare(b.path)),
        updatedAt: now,
      };
    });
  };

  const handleRevertAllDiffs = () => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      files: proj.baselineFiles.map((f) => ({ ...f })),
      updatedAt: now,
    }));
  };

  const handleRestoreCheckpoint = (checkpointId: string) => {
    const cp = activeProject.checkpoints.find((c) => c.id === checkpointId);
    if (!cp) return;
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      files: cp.files.map((f) => ({ ...f })),
      updatedAt: now,
    }));
  };

  const handleRunVerify = async () => {
    if (isVerifying) return;
    setIsVerifying(true);
    setCenterTab('terminal');
    try {
      const res = await fetch('/api/code/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          files: activeProject.files,
          runTests: true,
        }),
      });
      const data = (await res.json()) as CodeVerifyResult & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || `Sandbox verification failed (${res.status}).`);
      }
      setVerifyResult(data);
    } catch (err) {
      setVerifyResult({
        ok: false,
        syntaxOk: false,
        testsExecuted: false,
        testsPassed: false,
        exitCode: 1,
        durationMs: 1,
        diagnostics: [],
        stdout: '',
        stderr: err instanceof Error ? err.message : 'Unable to reach verification sandbox.',
        summary: 'Verification request failed.',
      });
    } finally {
      setIsVerifying(false);
    }
  };

  const handleAddReferenceUrl = () => {
    const safe = sanitizeExternalUrl(urlInput);
    if (!safe) {
      setUrlError('Enter a valid https:// or http:// URL.');
      return;
    }
    if (referenceUrls.includes(safe)) {
      setUrlError('This URL is already attached.');
      return;
    }
    if (referenceUrls.length >= 5) {
      setUrlError('Maximum of 5 reference URLs per coding task.');
      return;
    }
    setReferenceUrls((prev) => [...prev, safe]);
    setUrlInput('');
    setUrlError(null);
  };

  const handleRunCodeAgent = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = agentPrompt.trim();
    if (!cleaned) {
      setAgentError('Enter a coding task, bug fix, refactor, or build request.');
      return;
    }
    if (isRunningAgent) return;

    setAgentError(null);
    setIsRunningAgent(true);
    setAgentPrompt('');

    const now = new Date().toISOString();
    const userMsg: CodeProjectMessage = {
      id: generateEntityId('cmsg'),
      role: 'user',
      content: cleaned,
      mode: agentMode,
      webSearchMode,
      createdAt: now,
    };

    const preRunFiles = activeProject.files.map((f) => ({ ...f }));
    const priorHistory = activeProject.messages.slice(-6).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    updateActiveProject((proj) => ({
      ...proj,
      messages: [...proj.messages, userMsg],
      updatedAt: now,
    }));

    try {
      const res = await fetch('/api/code/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectName: activeProject.name,
          prompt: cleaned,
          files: preRunFiles,
          history: priorHistory,
          mode: agentMode,
          thinkingLevel,
          webSearchMode,
          referenceUrls: referenceUrls.length > 0 ? referenceUrls : undefined,
          autoRunTests: true,
        }),
      });

      const payload = (await res.json()) as CodeAgentResponse & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || `Coding agent failed (${res.status}).`);
      }

      const replyTime = new Date().toISOString();
      const assistantMsg: CodeProjectMessage = {
        id: generateEntityId('cmsg'),
        role: 'assistant',
        content: payload.reply,
        mode: payload.mode,
        webSearchMode,
        modelUsed: payload.modelUsed,
        durationMs: payload.durationMs,
        toolTraces: payload.toolTraces,
        citations: payload.citations,
        searchQueries: payload.searchQueries,
        fetchedUrls: payload.fetchedUrls,
        diffs: payload.diffs,
        verifyResult: payload.verifyResult,
        tokenUsage: payload.tokenUsage,
        createdAt: replyTime,
      };

      updateActiveProject((proj) => {
        const nextCheckpoints =
          payload.diffs.length > 0
            ? [
                {
                  id: generateEntityId('cp'),
                  label: `Before: ${cleaned.slice(0, 42)}`,
                  createdAt: replyTime,
                  files: preRunFiles,
                },
                ...proj.checkpoints,
              ].slice(0, 8)
            : proj.checkpoints;

        return {
          ...proj,
          files: payload.mode === 'build' ? payload.updatedFiles : proj.files,
          checkpoints: nextCheckpoints,
          messages: [...proj.messages, assistantMsg],
          updatedAt: replyTime,
        };
      });

      if (payload.verifyResult) {
        setVerifyResult(payload.verifyResult);
      }

      if (payload.mode === 'build' && payload.diffs.length > 0) {
        const hasHtml = payload.updatedFiles.some((f) => f.path.toLowerCase().endsWith('.html'));
        if (hasHtml && activeProject.template === 'webapp') {
          setCenterTab('preview');
          setPreviewNonce((n) => n + 1);
        } else {
          setCenterTab('diff');
        }
      }
    } catch (err) {
      setAgentError(err instanceof Error ? err.message : 'Coding agent request failed.');
    } finally {
      setIsRunningAgent(false);
    }
  };

  const quickPrompts =
    activeProject.template === 'webapp'
      ? [
          'Add a fuel mass ratio calculator (Tsiolkovsky rocket equation with Isp slider) and update the UI cleanly.',
          'Add a play/pause toggle and speed slider for the spacecraft animation.',
        ]
      : [
          'Add a peek(key) method and an LRU maxBuckets eviction cap with full node:test coverage, then verify all tests pass.',
          'Review edge cases and write a plan before making edits.',
        ];

  return (
    <div className="flex flex-col lg:flex-row h-full min-h-0 bg-[#F8F9FA] dark:bg-[#0B0F19]">
      {/* Left Rail: Project Switcher + File Tree Explorer */}
      <aside className="w-full lg:w-52 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col max-h-56 lg:max-h-none">
        <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between gap-1.5">
            <label htmlFor="code-project-select" className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Project
            </label>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setCreatingProject((v) => !v)}
                aria-label="Create new coding project"
                title="New Project"
                className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Import local files"
                title="Import Local Files"
                className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => void handleImportLocalFiles(e)}
              />
            </div>
          </div>

          <select
            id="code-project-select"
            value={activeProject.id}
            onChange={(e) => {
              setActiveProjectId(e.target.value);
              setVerifyResult(null);
              setAgentError(null);
            }}
            className="w-full px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          {creatingProject && (
            <form onSubmit={handleCreateProject} className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-700 space-y-2">
              <input
                type="text"
                aria-label="New project name"
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
                placeholder="Project name…"
                className="w-full px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Project template"
                  value={newProjectTemplate}
                  onChange={(e) => setNewProjectTemplate(e.target.value as 'typescript' | 'webapp')}
                  className="flex-1 px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="typescript">TypeScript + Tests</option>
                  <option value="webapp">Web App (Live Preview)</option>
                </select>
                <button
                  type="submit"
                  className="px-2.5 py-1 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded cursor-pointer"
                >
                  Create
                </button>
              </div>
            </form>
          )}
        </div>

        {/* File Tree */}
        <div className="flex-1 min-h-0 flex flex-col p-2.5 overflow-y-auto">
          <div className="flex items-center justify-between px-1.5 mb-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Files ({activeProject.files.length})
            </span>
            <button
              type="button"
              onClick={() => {
                setAddingFile((v) => !v);
                setFileError(null);
              }}
              aria-label="Add new file"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline cursor-pointer"
            >
              <FilePlus2 className="w-3 h-3" aria-hidden="true" />
              New
            </button>
          </div>

          {addingFile && (
            <form onSubmit={handleAddFile} className="mb-2 space-y-1.5">
              <input
                type="text"
                aria-label="New file relative path"
                value={newFilePath}
                onChange={(e) => setNewFilePath(e.target.value)}
                placeholder="src/helper.ts"
                className="w-full px-2 py-1 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
              <div className="flex items-center gap-1.5">
                <button
                  type="submit"
                  className="px-2 py-1 text-[11px] font-semibold text-white bg-[#1D4ED8] rounded cursor-pointer"
                >
                  Add File
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddingFile(false);
                    setFileError(null);
                  }}
                  className="px-2 py-1 text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {fileError && (
            <p role="alert" className="text-[11px] text-red-600 dark:text-red-400 px-1.5 mb-2">
              {fileError}
            </p>
          )}

          <div className="space-y-0.5">
            {activeProject.files.map((file) => {
              const isSelected = file.path === activeFilePath;
              const diff = diffByPath.get(file.path);
              return (
                <div
                  key={file.path}
                  className={`group flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg text-xs transition-colors ${
                    isSelected
                      ? 'bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#3B82F6]/15 dark:text-[#93C5FD] font-semibold'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveFilePath(file.path);
                      if (centerTab !== 'code') setCenterTab('code');
                    }}
                    className="flex-1 min-w-0 flex items-center gap-1.5 text-left truncate cursor-pointer"
                  >
                    <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-75" aria-hidden="true" />
                    <span className="font-mono truncate">{file.path}</span>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    {diff && (
                      <span
                        title={`${diff.status}: +${diff.additions} -${diff.deletions}`}
                        className="font-mono text-[10px] font-bold text-amber-600 dark:text-amber-400"
                      >
                        {diff.status === 'added' ? 'A' : 'M'}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteFile(file.path)}
                      aria-label={`Delete ${file.path}`}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Checkpoints (Claude Code / Codex Rollback) */}
          {activeProject.checkpoints.length > 0 && (
            <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="px-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Checkpoints
              </div>
              {activeProject.checkpoints.slice(0, 4).map((cp) => (
                <button
                  key={cp.id}
                  type="button"
                  onClick={() => handleRestoreCheckpoint(cp.id)}
                  className="w-full flex items-center gap-1.5 px-2 py-1 text-left text-[11px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">{cp.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* Center Stage: Code Editor | Diff Review | Live Preview | Terminal & Tests */}
      <section className="flex-1 min-w-0 min-h-0 flex flex-col border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E1422]">
        {/* Stage Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#111827]">
          <div role="tablist" aria-label="Code Studio views" className="inline-flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              role="tab"
              aria-selected={centerTab === 'code'}
              onClick={() => setCenterTab('code')}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                centerTab === 'code'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
              Code
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={centerTab === 'diff'}
              onClick={() => setCenterTab('diff')}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                centerTab === 'diff'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <GitCompare className="w-3.5 h-3.5" aria-hidden="true" />
              Diff
              {projectDiffs.length > 0 && (
                <span className="font-mono text-[10px] font-bold text-[#1D4ED8] dark:text-[#60A5FA]">
                  ({projectDiffs.length})
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={centerTab === 'preview'}
              onClick={() => setCenterTab('preview')}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                centerTab === 'preview'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
              Preview
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={centerTab === 'terminal'}
              onClick={() => setCenterTab('terminal')}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                centerTab === 'terminal'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
              Tests
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleRunVerify()}
              disabled={isVerifying}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              {isVerifying ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  Verifying…
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  Run Tests
                </>
              )}
            </button>
          </div>
        </div>

        {/* Center Viewport Body */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {centerTab === 'code' && (
            activeFile ? (
              <div className="flex-1 min-h-0 flex flex-col">
                <div className="flex items-center justify-between px-4 py-1.5 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-white dark:bg-[#0D1321]">
                  <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                    {activeFile.path}
                  </span>
                  <span className="font-mono tabular-nums">
                    {activeFile.content.split('\n').length} lines ·{' '}
                    {activeFile.language || inferLanguageFromPath(activeFile.path)}
                  </span>
                </div>
                <textarea
                  aria-label={`Code editor for ${activeFile.path}`}
                  value={activeFile.content}
                  onChange={(e) => handleEditActiveFileContent(e.target.value)}
                  spellCheck={false}
                  className="flex-1 w-full p-4 font-mono text-xs leading-relaxed bg-[#0F172A] text-slate-100 focus:outline-none resize-none"
                />
              </div>
            ) : (
              <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
                Select or create a file to start editing.
              </div>
            )
          )}

          {centerTab === 'diff' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Unified Patch Review
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Inspect every line modified by you or Kova Code Agent, then Accept or Revert.
                  </p>
                </div>
                {projectDiffs.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleRevertAllDiffs}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      Revert All
                    </button>
                    <button
                      type="button"
                      onClick={handleAcceptAllDiffs}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      Accept All ({projectDiffs.length})
                    </button>
                  </div>
                )}
              </div>

              {projectDiffs.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                  Working tree is clean — no uncommitted edits against baseline.
                </div>
              ) : (
                projectDiffs.map((diff) => (
                  <div
                    key={diff.path}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-slate-50 dark:bg-[#111827] border-b border-slate-200 dark:border-slate-800 text-xs">
                      <div className="flex items-center gap-2 font-mono">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {diff.path}
                        </span>
                        <span className="text-emerald-700 dark:text-emerald-400">
                          +{diff.additions}
                        </span>
                        <span className="text-red-600 dark:text-red-400">
                          -{diff.deletions}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleRevertFileDiff(diff.path)}
                          className="px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                        >
                          Revert
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAcceptFileDiff(diff.path)}
                          className="px-2 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 rounded hover:bg-emerald-100 cursor-pointer"
                        >
                          Accept Patch
                        </button>
                      </div>
                    </div>

                    <div className="overflow-x-auto bg-[#0F172A] text-slate-200 font-mono text-xs leading-5">
                      {diff.lines.map((line, idx) => (
                        <div
                          key={`${diff.path}_${idx}`}
                          className={`flex px-3 py-0.5 whitespace-pre ${
                            line.type === 'add'
                              ? 'bg-emerald-950/60 text-emerald-200'
                              : line.type === 'remove'
                                ? 'bg-red-950/60 text-red-200'
                                : 'text-slate-400'
                          }`}
                        >
                          <span className="w-9 shrink-0 select-none text-right pr-2 opacity-50 tabular-nums">
                            {line.oldLine ?? ''}
                          </span>
                          <span className="w-9 shrink-0 select-none text-right pr-2 opacity-50 tabular-nums">
                            {line.newLine ?? ''}
                          </span>
                          <span className="w-4 shrink-0 select-none font-bold">
                            {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                          </span>
                          <span>{line.text}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {centerTab === 'preview' && (
            <div className="flex-1 min-h-0 flex flex-col">
              {previewHtml ? (
                <>
                  <div className="flex items-center justify-between px-4 py-1.5 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-white dark:bg-[#0D1321]">
                    <span>Sandboxed Live Preview (CSP-isolated · Local CSS/JS bundled)</span>
                    <button
                      type="button"
                      onClick={() => setPreviewNonce((n) => n + 1)}
                      className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300 hover:text-[#1D4ED8] cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" aria-hidden="true" />
                      Reload
                    </button>
                  </div>
                  <iframe
                    key={`${activeProject.id}_${previewNonce}`}
                    title={`${activeProject.name} Live Preview`}
                    sandbox="allow-scripts"
                    srcDoc={previewHtml}
                    className="flex-1 w-full bg-white border-0"
                  />
                </>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    No HTML entry file in this project
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
                    Switch to &ldquo;Orbital Transfer Lab&rdquo; or add an{' '}
                    <code className="font-mono">index.html</code> file (or ask Kova Code Agent to build a web UI) to render an interactive live preview.
                  </p>
                </div>
              )}
            </div>
          )}

          {centerTab === 'terminal' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-[#0B1120] text-slate-100 font-mono text-xs">
              {!verifyResult ? (
                <div className="py-12 text-center text-slate-400 space-y-2">
                  <p>Isolated esbuild + Node test sandbox ready (0 LLM tokens).</p>
                  <p className="text-[11px] text-slate-500">
                    Click &ldquo;Run Tests &amp; Check&rdquo; above to validate TypeScript syntax and execute all *.test.ts suites.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg border ${
                      verifyResult.ok
                        ? 'bg-emerald-950/50 border-emerald-800 text-emerald-200'
                        : 'bg-red-950/50 border-red-800 text-red-200'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-semibold">
                      {verifyResult.ok ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                      ) : (
                        <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                      )}
                      <span>{verifyResult.summary}</span>
                    </div>
                    <span className="tabular-nums opacity-80">
                      exit {verifyResult.exitCode} · {verifyResult.durationMs}ms
                    </span>
                  </div>

                  {verifyResult.diagnostics.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] uppercase tracking-wider text-amber-400">
                        Syntax &amp; Build Diagnostics
                      </div>
                      {verifyResult.diagnostics.map((d, i) => (
                        <div
                          key={`${d.path}_${d.line}_${i}`}
                          className="p-2.5 rounded bg-slate-900 border border-slate-800 text-red-300"
                        >
                          {d.path}:{d.line}:{d.column} — {d.message}
                        </div>
                      ))}
                    </div>
                  )}

                  {verifyResult.stdout && (
                    <div className="space-y-1">
                      <div className="text-[11px] uppercase tracking-wider text-slate-400">
                        STDOUT
                      </div>
                      <pre className="p-3 rounded-lg bg-slate-950 border border-slate-800 whitespace-pre-wrap break-words leading-5 text-slate-200">
                        {verifyResult.stdout}
                      </pre>
                    </div>
                  )}

                  {verifyResult.stderr && (
                    <div className="space-y-1">
                      <div className="text-[11px] uppercase tracking-wider text-red-400">
                        STDERR
                      </div>
                      <pre className="p-3 rounded-lg bg-slate-950 border border-red-900/50 whitespace-pre-wrap break-words leading-5 text-red-200">
                        {verifyResult.stderr}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Right Rail: Claude Code / Codex Autonomous Coding Agent */}
      <aside className="w-full lg:w-[360px] xl:w-[395px] shrink-0 flex flex-col min-h-0 bg-white dark:bg-[#111827]">
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Kova Code Agent
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Surgical patches · Auto-test self-healing · Live docs search
            </p>
          </div>
          <div
            role="group"
            aria-label="Coding agent mode"
            className="inline-flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg"
          >
            <button
              type="button"
              onClick={() => setAgentMode('build')}
              className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                agentMode === 'build'
                  ? 'bg-white dark:bg-slate-900 text-[#1D4ED8] dark:text-[#60A5FA] shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Build
            </button>
            <button
              type="button"
              onClick={() => setAgentMode('plan')}
              className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                agentMode === 'plan'
                  ? 'bg-white dark:bg-slate-900 text-[#1D4ED8] dark:text-[#60A5FA] shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Plan
            </button>
          </div>
        </div>

        {/* Agent Thread */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {activeProject.messages.length === 0 ? (
            <div className="space-y-3 py-2">
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Ask Kova to inspect files, implement features, write unit tests, self-fix failures in the isolated sandbox, or build live HTML/CSS/JS apps.
              </p>
              <div className="space-y-2">
                {quickPrompts.map((qp) => (
                  <button
                    key={qp}
                    type="button"
                    onClick={() => setAgentPrompt(qp)}
                    className="w-full text-left p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-[#1D4ED8]/50 dark:hover:border-[#3B82F6]/50 bg-slate-50/60 dark:bg-[#0B0F19] text-xs text-slate-700 dark:text-slate-300 leading-relaxed cursor-pointer transition-colors"
                  >
                    {qp}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            activeProject.messages.map((msg) => {
              const isUser = msg.role === 'user';
              const tracesOpen = Boolean(expandedTraces[msg.id]);
              const costInr =
                msg.tokenUsage && msg.tokenUsage.totalTokens > 0
                  ? msg.tokenUsage.costInr ??
                    estimateInrCost({
                      model: msg.modelUsed || 'gemini-4-hydrogen',
                      promptTokens: msg.tokenUsage.promptTokens,
                      outputTokens: msg.tokenUsage.outputTokens,
                      thoughtTokens: msg.tokenUsage.thoughtTokens,
                    })
                  : 0;

              return (
                <article
                  key={msg.id}
                  className={
                    isUser
                      ? 'ml-6 bg-slate-900 dark:bg-[#1E293B] text-white rounded-xl px-3.5 py-2.5 text-xs leading-relaxed'
                      : 'bg-slate-50/70 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-3 space-y-2.5'
                  }
                >
                  {isUser ? (
                    <p className="whitespace-pre-wrap">{msg.content}</p>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 pb-1.5 border-b border-slate-200/70 dark:border-slate-800">
                        <div className="flex items-center gap-1.5 font-mono tabular-nums">
                          <span className="font-sans font-semibold text-slate-900 dark:text-slate-100">
                            {msg.mode === 'plan' ? 'Plan' : 'Code Agent'}
                          </span>
                          {msg.durationMs ? <span>· {(msg.durationMs / 1000).toFixed(1)}s</span> : null}
                          {msg.tokenUsage && msg.tokenUsage.totalTokens > 0 && (
                            <span>
                              · {msg.tokenUsage.totalTokens.toLocaleString('en-IN')} tok ·{' '}
                              {formatInrAmount(costInr)}
                            </span>
                          )}
                        </div>
                        {msg.toolTraces && msg.toolTraces.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTraces((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                            }
                            className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-[#1D4ED8] cursor-pointer"
                          >
                            <span>{msg.toolTraces.length} steps</span>
                            {tracesOpen ? (
                              <ChevronDown className="w-3 h-3" aria-hidden="true" />
                            ) : (
                              <ChevronRight className="w-3 h-3" aria-hidden="true" />
                            )}
                          </button>
                        )}
                      </div>

                      {tracesOpen && msg.toolTraces && (
                        <div className="rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800 text-[11px]">
                          {msg.toolTraces.map((step) => (
                            <div key={step.id} className="px-2.5 py-2">
                              <div className="flex items-center justify-between font-mono">
                                <span className="font-semibold text-slate-800 dark:text-slate-200">
                                  {step.toolName}
                                </span>
                                <span className="text-slate-400">{step.durationMs}ms</span>
                              </div>
                              <div className="text-slate-600 dark:text-slate-300 mt-0.5">
                                {step.label}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="text-xs">
                        <MarkdownContent content={msg.content} />
                      </div>

                      {/* Inline Diff + Verification Shortcuts */}
                      {(msg.diffs && msg.diffs.length > 0) || msg.verifyResult ? (
                        <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800 text-[11px]">
                          {msg.diffs && msg.diffs.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setCenterTab('diff')}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-slate-800 dark:text-slate-200 hover:border-[#1D4ED8] cursor-pointer"
                            >
                              <GitCompare className="w-3 h-3 text-[#1D4ED8]" aria-hidden="true" />
                              {msg.diffs.length} file{msg.diffs.length === 1 ? '' : 's'} changed
                            </button>
                          )}
                          {msg.verifyResult && (
                            <button
                              type="button"
                              onClick={() => {
                                setVerifyResult(msg.verifyResult ?? null);
                                setCenterTab('terminal');
                              }}
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded border font-mono cursor-pointer ${
                                msg.verifyResult.ok
                                  ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                                  : 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                              }`}
                            >
                              {msg.verifyResult.ok ? (
                                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                              ) : (
                                <XCircle className="w-3 h-3" aria-hidden="true" />
                              )}
                              {msg.verifyResult.ok ? 'Sandbox Verified' : 'Checks Failed'}
                            </button>
                          )}
                        </div>
                      ) : null}

                      {/* Web Docs Citations */}
                      {msg.citations && msg.citations.length > 0 && (
                        <div className="pt-1.5 border-t border-slate-200/70 dark:border-slate-800 space-y-1 text-[11px]">
                          <div className="font-medium text-slate-500 dark:text-slate-400">
                            Docs &amp; Web Sources
                          </div>
                          {msg.citations.slice(0, 4).map((c, idx) => (
                            <a
                              key={`${c.uri}_${idx}`}
                              href={c.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-1 text-[#1D4ED8] dark:text-[#60A5FA] hover:underline truncate"
                            >
                              <span className="font-mono text-slate-400">[{idx + 1}]</span>
                              <span className="truncate">{c.title}</span>
                              <ExternalLink className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                            </a>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </article>
              );
            })
          )}

          {isRunningAgent && (
            <div role="status" className="flex items-center gap-2 p-3 rounded-xl bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" aria-hidden="true" />
              <span>
                {agentMode === 'plan'
                  ? 'Inspecting files and drafting read-only plan…'
                  : 'Editing files, running isolated tests, and self-verifying…'}
              </span>
            </div>
          )}

          {agentError && (
            <div role="alert" className="flex items-start justify-between gap-2 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-200">
              <div className="flex items-start gap-2 min-w-0">
                <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                <p className="break-words">{agentError}</p>
              </div>
              <button
                type="button"
                aria-label="Dismiss coding agent error"
                onClick={() => setAgentError(null)}
                className="p-0.5 hover:bg-red-100 dark:hover:bg-red-900/50 rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
          <div ref={threadEndRef} />
        </div>

        {/* Coding Agent Composer */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
          {showUrlBar && (
            <div className="p-2 rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="flex items-center gap-1.5">
                <input
                  type="url"
                  aria-label="Docs reference URL"
                  value={urlInput}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    if (urlError) setUrlError(null);
                  }}
                  placeholder="https://docs.example.com/api"
                  className="flex-1 px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={handleAddReferenceUrl}
                  className="px-2 py-1 text-xs font-semibold text-white bg-[#1D4ED8] rounded cursor-pointer"
                >
                  Add
                </button>
              </div>
              {urlError && <p className="text-[11px] text-red-600 dark:text-red-400">{urlError}</p>}
              {referenceUrls.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {referenceUrls.map((u) => (
                    <span
                      key={u}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded max-w-full truncate"
                    >
                      <span className="truncate max-w-[180px]">{u}</span>
                      <button
                        type="button"
                        aria-label={`Remove URL ${u}`}
                        onClick={() => setReferenceUrls((prev) => prev.filter((x) => x !== u))}
                        className="text-slate-400 hover:text-red-500 cursor-pointer"
                      >
                        <X className="w-2.5 h-2.5" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          <form
            onSubmit={(e) => void handleRunCodeAgent(e)}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-[#F8F9FA] dark:bg-[#0B0F19] focus-within:border-[#1D4ED8] transition-colors"
          >
            <textarea
              aria-label="Coding agent instruction"
              value={agentPrompt}
              onChange={(e) => setAgentPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleRunCodeAgent();
                }
              }}
              rows={3}
              placeholder={
                agentMode === 'plan'
                  ? 'Ask for an architecture plan, security audit, or refactor strategy (read-only)…'
                  : 'Instruct Kova Code Agent to edit files, add features, write tests, or fix bugs…'
              }
              className="w-full bg-transparent px-3 pt-2.5 pb-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 resize-none focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 pb-2 pt-1">
              <div className="flex flex-wrap items-center gap-1">
                <select
                  aria-label="Coding reasoning depth"
                  value={thinkingLevel}
                  onChange={(e) => setThinkingLevel(e.target.value as ThinkingDepth)}
                  className="px-1.5 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300"
                >
                  {DEPTH_OPTIONS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>

                <div
                  role="group"
                  aria-label="Web docs search mode"
                  className="inline-flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md"
                >
                  <Globe className="w-3 h-3 mx-1 text-slate-500" aria-hidden="true" />
                  {SEARCH_MODES.map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => setWebSearchMode(m.value)}
                      className={`px-1.5 py-0.5 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                        webSearchMode === m.value
                          ? 'bg-white dark:bg-slate-900 text-[#1D4ED8] dark:text-[#60A5FA]'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setShowUrlBar((v) => !v)}
                  className={`inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                    showUrlBar || referenceUrls.length > 0
                      ? 'border-[#1D4ED8]/40 text-[#1D4ED8] dark:text-[#60A5FA] bg-[#1D4ED8]/5'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Link2 className="w-3 h-3" aria-hidden="true" />
                  URLs{referenceUrls.length > 0 ? ` (${referenceUrls.length})` : ''}
                </button>
              </div>

              <button
                type="submit"
                disabled={isRunningAgent}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {isRunningAgent ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <>
                    {agentMode === 'plan' ? 'Plan' : 'Run'}
                    <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </aside>
    </div>
  );
}
