import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  Bug,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  Code2,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FilePlus2,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GitCompare,
  Globe,
  Link2,
  Loader2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { generateEntityId, sanitizeExternalUrl } from '../lib/agentEngine';
import { estimateInrCost, formatInrAmount } from '../lib/budgetMath';
import {
  auditProjectDefects,
  buildDefectFixPrompt,
  buildFeatureTestPrompt,
} from '../lib/codeAnalyzer';
import {
  bundleHtmlProjectPreview,
  computeProjectDiffs,
  inferLanguageFromPath,
  normalizeVirtualPath,
} from '../lib/codeDiff';
import {
  buildFileTree,
  clampPaneWidths,
  collectFolderPaths,
  moveProjectFile,
  shouldIgnoreImportedPath,
  stripCommonImportRoot,
  type FileTreeNode,
} from '../lib/codeFileTree';
import {
  computeSelectionRangeForLine,
  loadStoredCodeProjects,
  saveStoredCodeProjects,
} from '../lib/codeProjectStore';
import {
  buildCompactRepoMap,
  buildDeterministicCompactionSummary,
  compactMessageHistory,
  estimateContextMetrics,
  extractContextMentions,
  parseSlashCommand,
  SLASH_COMMANDS,
} from '../lib/contextCompactor';
import {
  applyLiveEvent,
  createInitialLiveActivity,
  readNdjsonAgentStream,
  type LiveActivityState,
} from '../lib/liveActivity';
import { LiveThinkingCard } from './LiveThinkingCard';
import { getCloudOpenSessionKey, getLocalAuthToken } from '../lib/llmConfigStore';
import { formatActiveModelBadge } from '../lib/localLlm';
import { runCloudOpenCodeAgent, runCloudOpenCompaction } from '../lib/cloudOpenClient';
import { runLocalCodeAgent, runLocalCompaction } from '../lib/localLlmClient';
import { buildWindowsFixOllamaCorsCmd } from '../lib/windowsDesktopKit';
import {
  pushProjectToGitHub,
  validateGitBranchName,
  validateGitHubRepoSlug,
  type GitHubPushResult,
} from '../lib/githubSync';
import { ConfirmActionModal } from './ConfirmActionModal';
import type {
  AgentArtifact,
  ChatAttachment,
  CodeAgentMode,
  CodeAgentResponse,
  CodeDefect,
  CodeFeatureModule,
  CodeProject,
  CodeProjectMessage,
  CodeVerifyResult,
  CompactionResponse,
  LlmRuntimeConfig,
  ThinkingDepth,
  VirtualProjectFile,
  WebSearchMode,
} from '../lib/types';
import {
  DEFAULT_ATTACHMENT_ONLY_PROMPT,
  MAX_CHAT_ATTACHMENTS,
  toAttachmentRefs,
} from '../lib/chatAttachments';
import {
  ChatAttachmentTrigger,
  ComposerAttachmentList,
  MessageAttachmentChips,
  processDroppedOrPastedFiles,
} from './ChatAttachmentMenu';
import { MarkdownContent } from './MarkdownContent';

const PANE_WIDTHS_STORAGE_KEY = 'kova_code_pane_widths_v1';
const DEFAULT_EXPLORER_WIDTH = 236;
const DEFAULT_AGENT_WIDTH = 372;
const DEPTH_PADDING_CLASSES = ['pl-2', 'pl-5', 'pl-8', 'pl-11', 'pl-14'] as const;

interface WebkitFileEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
  file?: (cb: (file: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => {
    readEntries: (cb: (entries: WebkitFileEntry[]) => void, err?: (e: unknown) => void) => void;
  };
}

async function collectFilesFromDataTransfer(
  dt: DataTransfer,
): Promise<Array<{ relativePath: string; file: File }>> {
  const results: Array<{ relativePath: string; file: File }> = [];
  const items = Array.from(dt.items ?? []);

  const readEntry = async (entry: WebkitFileEntry, prefix: string): Promise<void> => {
    if (results.length >= 60) return;
    if (entry.isFile && entry.file) {
      const file = await new Promise<File | null>((resolve) => {
        entry.file!(
          (f) => resolve(f),
          () => resolve(null),
        );
      });
      if (file) {
        const rel = prefix ? `${prefix}/${file.name}` : file.name;
        results.push({ relativePath: rel, file });
      }
      return;
    }

    if (entry.isDirectory && entry.createReader) {
      const dirName = entry.name;
      if (dirName === 'node_modules' || dirName === '.git' || dirName === 'dist') return;
      const nextPrefix = prefix ? `${prefix}/${dirName}` : dirName;
      const reader = entry.createReader();
      const readBatch = (): Promise<WebkitFileEntry[]> =>
        new Promise((resolve) => {
          reader.readEntries(
            (entries) => resolve(entries),
            () => resolve([]),
          );
        });
      let batch = await readBatch();
      while (batch.length > 0 && results.length < 60) {
        for (const child of batch) {
          await readEntry(child, nextPrefix);
          if (results.length >= 60) break;
        }
        batch = await readBatch();
      }
    }
  };

  let usedEntries = false;
  for (const item of items) {
    const maybeEntry = (item as DataTransferItem & { webkitGetAsEntry?: () => WebkitFileEntry | null })
      .webkitGetAsEntry?.();
    if (maybeEntry) {
      usedEntries = true;
      await readEntry(maybeEntry, '');
    }
  }

  if (!usedEntries) {
    for (const file of Array.from(dt.files ?? []).slice(0, 60)) {
      const withRel = file as File & { webkitRelativePath?: string };
      results.push({ relativePath: withRel.webkitRelativePath || file.name, file });
    }
  }

  return results;
}

function loadSavedPaneWidths(): { explorerWidth: number; agentWidth: number } {
  if (typeof window === 'undefined') {
    return { explorerWidth: DEFAULT_EXPLORER_WIDTH, agentWidth: DEFAULT_AGENT_WIDTH };
  }
  try {
    const raw = window.localStorage.getItem(PANE_WIDTHS_STORAGE_KEY);
    if (!raw) return { explorerWidth: DEFAULT_EXPLORER_WIDTH, agentWidth: DEFAULT_AGENT_WIDTH };
    const parsed = JSON.parse(raw) as { explorerWidth?: number; agentWidth?: number };
    return {
      explorerWidth:
        typeof parsed.explorerWidth === 'number' && Number.isFinite(parsed.explorerWidth)
          ? parsed.explorerWidth
          : DEFAULT_EXPLORER_WIDTH,
      agentWidth:
        typeof parsed.agentWidth === 'number' && Number.isFinite(parsed.agentWidth)
          ? parsed.agentWidth
          : DEFAULT_AGENT_WIDTH,
    };
  } catch {
    return { explorerWidth: DEFAULT_EXPLORER_WIDTH, agentWidth: DEFAULT_AGENT_WIDTH };
  }
}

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

type CenterTab = 'code' | 'diff' | 'preview' | 'terminal' | 'defects';

interface CodeStudioViewProps {
  defaultThinkingLevel: ThinkingDepth;
  llmConfig: LlmRuntimeConfig;
  localLlmStatus?: 'idle' | 'checking' | 'connected' | 'no_models' | 'offline';
  onOpenModelHub: () => void;
  onSwitchToCloud?: () => void;
  externalCreateTrigger?: number;
  importedArtifact?: AgentArtifact | null;
  onClearImportedArtifact?: () => void;
  selectedProjectId?: string | null;
  onClearSelectedProject?: () => void;
}

export function CodeStudioView({
  defaultThinkingLevel,
  llmConfig,
  localLlmStatus = 'idle',
  onOpenModelHub,
  onSwitchToCloud,
  externalCreateTrigger = 0,
  importedArtifact,
  onClearImportedArtifact,
  selectedProjectId,
  onClearSelectedProject,
}: CodeStudioViewProps) {
  const [projects, setProjects] = useState<CodeProject[]>(() => loadStoredCodeProjects());
  const [activeProjectId, setActiveProjectId] = useState<string>(
    () => loadStoredCodeProjects()[0]?.id ?? 'proj_rate_limiter',
  );
  const [activeFilePath, setActiveFilePath] = useState<string>(
    () => loadStoredCodeProjects()[0]?.files[0]?.path ?? '',
  );
  const [centerTab, setCenterTab] = useState<CenterTab>('code');

  // Resizable IDE layout panes
  const [paneWidths, setPaneWidths] = useState(() => loadSavedPaneWidths());
  const [explorerCollapsed, setExplorerCollapsed] = useState(false);
  const [resizingHandle, setResizingHandle] = useState<'explorer' | 'agent' | null>(null);

  // Explorer folder tree & drag-and-drop state
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [draggingFilePath, setDraggingFilePath] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [isExternalFileDrag, setIsExternalFileDrag] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  // Editor / Explorer creation controls
  const [addingFile, setAddingFile] = useState(false);
  const [newFilePath, setNewFilePath] = useState('');
  const [fileError, setFileError] = useState<string | null>(null);
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectTemplate, setNewProjectTemplate] = useState<'typescript' | 'webapp' | 'custom'>(
    'typescript',
  );
  const [previewNonce, setPreviewNonce] = useState(0);

  // Verification / Test Runner & Defect Scanner state
  const [isVerifying, setIsVerifying] = useState(false);
  const [isAuditing, setIsAuditing] = useState(false);
  const [verifyResult, setVerifyResult] = useState<CodeVerifyResult | null>(null);

  // GitHub Push & PR Modal state (PAT stays strictly in memory for session only)
  const [githubModalOpen, setGithubModalOpen] = useState(false);
  const [githubRepoSlug, setGithubRepoSlug] = useState('');
  const [githubBranch, setGithubBranch] = useState('kova/update');
  const [githubBaseBranch, setGithubBaseBranch] = useState('main');
  const [githubCommitMsg, setGithubCommitMsg] = useState('Update project via Kova Code Studio');
  const [githubCreatePr, setGithubCreatePr] = useState(true);
  const [githubPat, setGithubPat] = useState('');
  const [githubConfirmOpen, setGithubConfirmOpen] = useState(false);
  const [githubBusy, setGithubBusy] = useState(false);
  const [githubError, setGithubError] = useState<string | null>(null);
  const [githubResult, setGithubResult] = useState<GitHubPushResult | null>(null);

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
  const [liveCodeActivity, setLiveCodeActivity] = useState<LiveActivityState | null>(null);
  const [isCompacting, setIsCompacting] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [expandedThoughts, setExpandedThoughts] = useState<Record<string, boolean>>({});
  const [paletteIndex, setPaletteIndex] = useState(0);

  const studioContainerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const newProjectFolderInputRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const lineGutterRef = useRef<HTMLDivElement>(null);
  const threadEndRef = useRef<HTMLDivElement>(null);
  const lastCreateTriggerRef = useRef(externalCreateTrigger);
  const externalDragDepthRef = useRef(0);
  const codeAbortRef = useRef<AbortController | null>(null);

  const handleStopCodeAgent = useCallback(() => {
    codeAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    saveStoredCodeProjects(projects);
  }, [projects]);

  useEffect(() => {
    const el = studioContainerRef.current;
    if (!el) return;
    el.style.setProperty('--kova-explorer-w', `${paneWidths.explorerWidth}px`);
    el.style.setProperty('--kova-agent-w', `${paneWidths.agentWidth}px`);
    try {
      window.localStorage.setItem(PANE_WIDTHS_STORAGE_KEY, JSON.stringify(paneWidths));
    } catch {
      // Ignore storage quota errors
    }
  }, [paneWidths]);

  useEffect(() => {
    const handleWindowResize = () => {
      const width = studioContainerRef.current?.clientWidth ?? 0;
      if (width > 0) {
        setPaneWidths((prev) =>
          clampPaneWidths({
            containerWidth: width,
            explorerWidth: prev.explorerWidth,
            agentWidth: prev.agentWidth,
            minCenter: 410,
          }),
        );
      }
    };
    window.addEventListener('resize', handleWindowResize);
    return () => window.removeEventListener('resize', handleWindowResize);
  }, []);

  const startPaneResize = useCallback(
    (which: 'explorer' | 'agent', startX: number) => {
      const startExplorer = paneWidths.explorerWidth;
      const startAgent = paneWidths.agentWidth;
      setResizingHandle(which);

      const handleMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const containerWidth = studioContainerRef.current?.clientWidth ?? 1200;
        setPaneWidths(() =>
          clampPaneWidths({
            containerWidth,
            explorerWidth: which === 'explorer' ? startExplorer + dx : startExplorer,
            agentWidth: which === 'agent' ? startAgent - dx : startAgent,
            minCenter: 410,
          }),
        );
      };

      const handleUp = () => {
        setResizingHandle(null);
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
      };

      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
    },
    [paneWidths.agentWidth, paneWidths.explorerWidth],
  );

  useEffect(() => {
    if (!selectedProjectId) return;
    const latest = loadStoredCodeProjects();
    setProjects(latest);
    if (latest.some((p) => p.id === selectedProjectId)) {
      setActiveProjectId(selectedProjectId);
      setVerifyResult(null);
      setAgentError(null);
    }
    onClearSelectedProject?.();
  }, [selectedProjectId, onClearSelectedProject]);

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
    const isActivelyStreaming =
      isRunningAgent ||
      Boolean(liveCodeActivity?.thinkingText) ||
      Boolean(liveCodeActivity?.streamedText) ||
      (liveCodeActivity?.steps.length ?? 0) > 0 ||
      (liveCodeActivity?.touchedFiles.length ?? 0) > 0;

    if (activeProject?.messages.length || isActivelyStreaming) {
      threadEndRef.current?.scrollIntoView({
        behavior: isActivelyStreaming ? 'auto' : 'smooth',
        block: 'end',
      });
    }
  }, [
    activeProject?.messages.length,
    isRunningAgent,
    liveCodeActivity?.phase,
    liveCodeActivity?.thinkingText,
    liveCodeActivity?.streamedText,
    liveCodeActivity?.steps.length,
    liveCodeActivity?.touchedFiles.length,
  ]);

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

  const auditResult = useMemo(
    () => auditProjectDefects(activeProject?.files ?? []),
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
        : newProjectTemplate === 'custom'
          ? [
              {
                path: 'README.md',
                language: 'markdown',
                content: `# ${cleaned}\n\nDrag and drop files or folders into the Explorer, or instruct Kova Code Agent to scaffold your codebase.\n`,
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
          : newProjectTemplate === 'custom'
            ? 'Blank workspace ready for files, folders, or Kova Code Agent.'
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
    setImportNotice(null);
    setFileError(null);
    setNewProjectName('');
    setCreatingProject(false);
  };

  const ingestFileEntries = async (
    entries: Array<{ relativePath: string; file: File }>,
    options?: { asNewProject?: boolean; fallbackProjectName?: string },
  ) => {
    setFileError(null);
    setImportNotice(null);

    const eligible = entries.filter((item) => !shouldIgnoreImportedPath(item.relativePath)).slice(0, 48);
    if (eligible.length === 0) {
      setFileError('No supported text/code files found (node_modules, .git, .env, and binaries are skipped).');
      return;
    }

    const rawPaths = eligible.map((e) => e.relativePath);
    const strippedMap = stripCommonImportRoot(rawPaths);
    const firstRootFolder = rawPaths[0]?.replace(/\\/g, '/').split('/').filter(Boolean)[0];

    const imported: VirtualProjectFile[] = [];
    for (const item of eligible) {
      try {
        const mappedPath = strippedMap.get(item.relativePath) || item.file.name;
        const safePath = normalizeVirtualPath(mappedPath);
        const text = await item.file.text();
        imported.push({
          path: safePath,
          language: inferLanguageFromPath(safePath),
          content: text.slice(0, 120_000),
        });
      } catch (err) {
        setFileError(err instanceof Error ? err.message : `Skipped invalid file ${item.file.name}`);
      }
    }

    if (imported.length === 0) return;
    imported.sort((a, b) => a.path.localeCompare(b.path));
    const now = new Date().toISOString();

    if (options?.asNewProject) {
      const projectName = (
        options.fallbackProjectName?.trim() ||
        firstRootFolder ||
        'Imported Folder'
      ).slice(0, 64);
      const hasHtml = imported.some((f) => f.path.toLowerCase().endsWith('.html'));
      const created: CodeProject = {
        id: generateEntityId('proj'),
        name: projectName,
        description: `Imported local folder (${imported.length} files).`,
        template: hasHtml ? 'webapp' : 'typescript',
        files: imported,
        baselineFiles: imported.map((f) => ({ ...f })),
        checkpoints: [],
        messages: [],
        createdAt: now,
        updatedAt: now,
      };
      setProjects((prev) => [created, ...prev]);
      setActiveProjectId(created.id);
      setActiveFilePath(imported[0].path);
      setCenterTab('code');
      setVerifyResult(null);
      setNewProjectName('');
      setCreatingProject(false);
      setImportNotice(`Created "${projectName}" with ${imported.length} file${imported.length === 1 ? '' : 's'}.`);
      return;
    }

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
    setImportNotice(`Imported ${imported.length} file${imported.length === 1 ? '' : 's'} into ${activeProject.name}.`);
  };

  const handleImportLocalFiles = async (
    e: React.ChangeEvent<HTMLInputElement>,
    asNewProject = false,
  ) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const entries = Array.from(fileList).map((file) => {
      const withRel = file as File & { webkitRelativePath?: string };
      return { relativePath: withRel.webkitRelativePath || file.name, file };
    });
    await ingestFileEntries(entries, {
      asNewProject,
      fallbackProjectName: newProjectName,
    });
    e.target.value = '';
  };

  const handleMoveFileToFolder = (sourcePath: string, targetFolderPath: string) => {
    setFileError(null);
    const result = moveProjectFile(activeProject.files, sourcePath, targetFolderPath);
    if (!result.ok) {
      setFileError(result.error);
      return;
    }
    if (result.newPath === sourcePath) return;
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      files: result.files,
      updatedAt: now,
    }));
    if (activeFilePath === sourcePath) {
      setActiveFilePath(result.newPath);
    }
    if (targetFolderPath) {
      setCollapsedFolders((prev) => ({ ...prev, [targetFolderPath]: false }));
    }
    setImportNotice(`Moved ${sourcePath} -> ${result.newPath}`);
  };

  const handleStudioDragEnter = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      externalDragDepthRef.current += 1;
      setIsExternalFileDrag(true);
    }
  };

  const handleStudioDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  };

  const handleStudioDragLeave = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      externalDragDepthRef.current = Math.max(0, externalDragDepthRef.current - 1);
      if (externalDragDepthRef.current === 0) {
        setIsExternalFileDrag(false);
      }
    }
  };

  const handleStudioDrop = async (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    externalDragDepthRef.current = 0;
    setIsExternalFileDrag(false);
    const entries = await collectFilesFromDataTransfer(e.dataTransfer);
    if (entries.length > 0) {
      await ingestFileEntries(entries);
    }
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

  const jumpToFileLine = (filePath: string, lineNumber: number) => {
    const file = activeProject.files.find((f) => f.path === filePath);
    if (!file) return;
    setActiveFilePath(file.path);
    setCenterTab('code');
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const textarea = editorRef.current;
        if (!textarea) return;
        const { start, end } = computeSelectionRangeForLine(file.content, lineNumber);
        textarea.focus();
        textarea.setSelectionRange(start, end);
        const totalLines = Math.max(1, file.content.split('\n').length);
        const ratio = Math.max(0, (lineNumber - 3) / totalLines);
        textarea.scrollTop = Math.floor(textarea.scrollHeight * ratio);
      });
    });
  };

  const handleDownloadProjectJson = () => {
    const payload = JSON.stringify(
      {
        schema: 'kova-code-project/1.0',
        exportedAt: new Date().toISOString(),
        project: activeProject,
      },
      null,
      2,
    );
    const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeSlug = activeProject.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
    a.download = `${safeSlug}.kova-project.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRequestGitHubPush = (e: React.FormEvent) => {
    e.preventDefault();
    setGithubError(null);
    setGithubResult(null);
    const repoCheck = validateGitHubRepoSlug(githubRepoSlug);
    if (!repoCheck.ok) {
      setGithubError(repoCheck.error || 'Enter a valid GitHub repository.');
      return;
    }
    const branchCheck = validateGitBranchName(githubBranch);
    if (!branchCheck.ok) {
      setGithubError(branchCheck.error || 'Enter a valid target branch.');
      return;
    }
    if (!githubPat.trim()) {
      setGithubError('Enter a GitHub Personal Access Token (session memory only).');
      return;
    }
    setGithubConfirmOpen(true);
  };

  const handleConfirmGitHubPush = async () => {
    const repoCheck = validateGitHubRepoSlug(githubRepoSlug);
    if (!repoCheck.ok || !repoCheck.owner || !repoCheck.repo) {
      setGithubConfirmOpen(false);
      return;
    }
    setGithubBusy(true);
    setGithubError(null);
    try {
      const result = await pushProjectToGitHub(githubPat, activeProject.files, {
        owner: repoCheck.owner,
        repo: repoCheck.repo,
        branch: githubBranch.trim(),
        baseBranch: githubBaseBranch.trim() || 'main',
        commitMessage: githubCommitMsg.trim() || `Update ${activeProject.name} from Kova Code Studio`,
        createPullRequest: githubCreatePr,
      });
      setGithubResult(result);
      setGithubConfirmOpen(false);
    } catch (err) {
      setGithubError(err instanceof Error ? err.message : 'GitHub push failed.');
      setGithubConfirmOpen(false);
    } finally {
      setGithubBusy(false);
    }
  };

  const handleReAuditProject = async () => {
    if (isAuditing) return;
    setIsAuditing(true);
    setCenterTab('defects');
    try {
      await fetch('/api/code/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: activeProject.files }),
      });
    } catch {
      // Local auditResult memo already reflects live file content
    } finally {
      setIsAuditing(false);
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

  const contextMetrics = useMemo(
    () =>
      estimateContextMetrics({
        messages: activeProject.messages,
        files: activeProject.files,
        contextLimit: llmConfig.contextWindow,
        autoCompactThreshold: llmConfig.autoCompactThreshold,
      }),
    [activeProject.messages, activeProject.files, llmConfig.contextWindow, llmConfig.autoCompactThreshold],
  );

  // Slash-command (`/`) & `@mention` autocomplete candidates
  const slashQuery = agentPrompt.startsWith('/') && !agentPrompt.includes(' ')
    ? agentPrompt.slice(1).toLowerCase()
    : null;
  const filteredSlashCommands = useMemo(() => {
    if (slashQuery === null) return [];
    return SLASH_COMMANDS.filter(
      (cmd) =>
        cmd.name.includes(slashQuery) ||
        cmd.description.toLowerCase().includes(slashQuery),
    );
  }, [slashQuery]);

  const mentionMatch = useMemo(() => {
    const m = agentPrompt.match(/(?:^|\s)@([A-Za-z0-9_./-]*)$/);
    return m ? m[1].toLowerCase() : null;
  }, [agentPrompt]);

  const mentionCandidates = useMemo(() => {
    if (mentionMatch === null) return [];
    const specials = [
      { key: 'defects', label: '@defects', desc: 'Inject active static defect audit findings' },
      { key: 'diff', label: '@diff', desc: 'Inject pending file changes vs baseline' },
      { key: 'repomap', label: '@repomap', desc: 'Inject Aider-style structural symbol map' },
    ];
    const fileItems = activeProject.files.map((f) => ({
      key: f.path,
      label: `@${f.path}`,
      desc: `${f.content.split('\n').length} lines · ${f.language || inferLanguageFromPath(f.path)}`,
    }));
    return [...specials, ...fileItems]
      .filter((item) => item.key.toLowerCase().includes(mentionMatch))
      .slice(0, 8);
  }, [mentionMatch, activeProject.files]);

  const handleCompactCodeThread = async (focus?: string): Promise<CodeProjectMessage[] | null> => {
    if (isCompacting) return null;
    if (activeProject.messages.length === 0) {
      const now = new Date().toISOString();
      const repoSummary = buildDeterministicCompactionSummary({
        messages: [],
        files: activeProject.files,
        focus,
      });
      const ckptMsg: CodeProjectMessage = {
        id: generateEntityId('ckpt'),
        role: 'assistant',
        content: repoSummary,
        modelUsed: llmConfig.engine === 'local_llm' ? `local:${llmConfig.provider}/${llmConfig.model}` : 'kova-compactor',
        compaction: {
          compactedMessageCount: 0,
          tokensBefore: contextMetrics.totalTokens,
          tokensAfter: contextMetrics.totalTokens,
          savedTokens: 0,
          focus,
          modelUsed: llmConfig.engine === 'local_llm' ? `local:${llmConfig.provider}/${llmConfig.model}` : 'kova-compactor',
          compactedAt: now,
        },
        createdAt: now,
      };
      updateActiveProject((proj) => ({
        ...proj,
        messages: [ckptMsg],
        updatedAt: now,
      }));
      return [ckptMsg];
    }

    setIsCompacting(true);
    setAgentError(null);
    try {
      const plainHistory = activeProject.messages.map((m) => ({
        role: m.role,
        content: m.content,
      }));
      let summaryText = '';
      let modelUsed = 'deterministic-compactor';

      if (llmConfig.engine === 'local_llm') {
        const localRes = await runLocalCompaction({
          config: llmConfig,
          authToken: getLocalAuthToken(),
          messages: plainHistory,
          files: activeProject.files,
          focus,
        });
        summaryText = localRes.summary;
        modelUsed = localRes.modelUsed;
      } else if (llmConfig.engine === 'cloud_open') {
        const openRes = await runCloudOpenCompaction({
          config: llmConfig,
          sessionApiKey: getCloudOpenSessionKey(),
          messages: plainHistory,
          files: activeProject.files,
          focus,
        });
        summaryText = openRes.summary;
        modelUsed = openRes.modelUsed;
      } else {
        try {
          const res = await fetch('/api/code/compact', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              projectName: activeProject.name,
              messages: plainHistory,
              files: activeProject.files,
              focus,
            }),
          });
          if (res.ok) {
            const data = (await res.json()) as CompactionResponse;
            summaryText = data.summary;
            modelUsed = data.modelUsed;
          }
        } catch {
          // Use deterministic compaction fallback below
        }
        if (!summaryText) {
          summaryText = buildDeterministicCompactionSummary({
            messages: plainHistory,
            files: activeProject.files,
            focus,
          });
        }
      }

      const { compactedMessages } = compactMessageHistory({
        messages: activeProject.messages,
        summaryText,
        checkpointId: generateEntityId('ckpt'),
        modelUsed,
        focus,
        keepTailCount: activeProject.messages.length > 2 ? 1 : 0,
      });

      const now = new Date().toISOString();
      const normalized = compactedMessages.map((m) => ({
        ...m,
        modelUsed: m.compaction ? modelUsed : m.modelUsed,
      }));

      updateActiveProject((proj) => ({
        ...proj,
        messages: normalized,
        updatedAt: now,
      }));
      return normalized;
    } catch (err) {
      setAgentError(err instanceof Error ? err.message : 'Context compaction failed.');
      return null;
    } finally {
      setIsCompacting(false);
    }
  };

  const [codeAttachments, setCodeAttachments] = useState<ChatAttachment[]>([]);
  const [isComposerDragOver, setIsComposerDragOver] = useState(false);

  const handleAddCodeAttachments = async (files: FileList | File[]) => {
    const { next, errorMessage } = await processDroppedOrPastedFiles(files, codeAttachments);
    setCodeAttachments(next);
    if (errorMessage) {
      setAgentError(errorMessage);
    } else if (agentError) {
      setAgentError(null);
    }
  };

  const handleCaptureCodeAttachment = (att: ChatAttachment) => {
    setCodeAttachments((prev) => {
      if (prev.length >= MAX_CHAT_ATTACHMENTS) {
        setAgentError(`Maximum ${MAX_CHAT_ATTACHMENTS} files can be attached per message.`);
        return prev;
      }
      setAgentError(null);
      return [...prev, att];
    });
  };

  const executeCodeAgentPrompt = async (promptText: string, overrideMode?: CodeAgentMode) => {
    const cleaned = promptText.trim();
    const pendingAttachments = overrideMode ? [] : [...codeAttachments];
    if (!cleaned && pendingAttachments.length === 0) {
      setAgentError('Enter a coding task, attach a file/image, use a slash command, or @file mention.');
      return;
    }
    if (isRunningAgent || isCompacting) return;

    // Intercept Cursor / Claude Code / Grok Build slash commands
    const slash = parseSlashCommand(cleaned);
    let promptToSend = cleaned;
    let effectiveMode = overrideMode ?? agentMode;

    if (slash) {
      setAgentPrompt('');
      setAgentError(null);
      switch (slash.command) {
        case 'compact': {
          await handleCompactCodeThread(slash.args || undefined);
          return;
        }
        case 'clear': {
          updateActiveProject((proj) => ({
            ...proj,
            messages: [],
            updatedAt: new Date().toISOString(),
          }));
          return;
        }
        case 'model': {
          onOpenModelHub();
          return;
        }
        case 'diff': {
          setCenterTab('diff');
          return;
        }
        case 'audit': {
          setCenterTab('defects');
          void handleReAuditProject();
          return;
        }
        case 'repo-map': {
          const now = new Date().toISOString();
          const mapMd = `### Repository Symbol Map (${activeProject.files.length} files)\n\n${buildCompactRepoMap(activeProject.files, 6000)}`;
          const mapMsg: CodeProjectMessage = {
            id: generateEntityId('cmsg'),
            role: 'assistant',
            content: mapMd,
            modelUsed: 'kova-repo-map',
            createdAt: now,
          };
          updateActiveProject((proj) => ({
            ...proj,
            messages: [...proj.messages, mapMsg],
            updatedAt: now,
          }));
          return;
        }
        case 'plan': {
          effectiveMode = 'plan';
          promptToSend = slash.args
            ? `Write a detailed, reviewable multi-file architecture plan (read-only) for: ${slash.args}`
            : 'Inspect the current codebase and write a clear architecture and next-steps implementation plan (read-only).';
          break;
        }
        case 'fix': {
          effectiveMode = 'build';
          promptToSend = slash.args
            ? `Inspect and surgically fix this issue, then verify with unit tests: ${slash.args}`
            : buildDefectFixPrompt(auditResult.defects, verifyResult);
          break;
        }
        case 'test': {
          effectiveMode = 'build';
          promptToSend = slash.args
            ? `Write comprehensive node:test unit tests covering edge cases for: ${slash.args}. Verify all tests pass.`
            : 'Identify untested exported functions/classes in this project, add thorough node:test unit test coverage, and verify all tests pass.';
          break;
        }
        case 'review': {
          effectiveMode = 'plan';
          promptToSend = `Perform a strict senior engineer code review of ${
            slash.args || (activeFile ? `@${activeFile.path}` : 'the project')
          } and @diff. Call out bugs, security risks, edge cases, and concrete improvements.`;
          break;
        }
        case 'refactor': {
          effectiveMode = 'build';
          promptToSend = `Refactor ${
            slash.args || (activeFile ? `@${activeFile.path}` : 'the active modules')
          } cleanly for readability, modularity, and strict TypeScript safety while keeping all tests green.`;
          break;
        }
        case 'explain': {
          effectiveMode = 'plan';
          promptToSend = `Explain the architecture, key data flows, invariants, and edge cases of ${
            slash.args || (activeFile ? `@${activeFile.path}` : '@repomap')
          }.`;
          break;
        }
      }
    }

    if (effectiveMode !== agentMode) {
      setAgentMode(effectiveMode);
    }

    // Auto-compact before running if context threshold is exceeded
    let workingMessages = activeProject.messages;
    if (llmConfig.autoCompactEnabled && contextMetrics.shouldCompact) {
      const compacted = await handleCompactCodeThread('Auto-compacted before next coding task');
      if (compacted) workingMessages = compacted;
    }

    // Resolve @file, @defects, @diff, @repomap mentions
    const effectiveTaskText = promptToSend || DEFAULT_ATTACHMENT_ONLY_PROMPT;
    const mentions = extractContextMentions({
      prompt: effectiveTaskText,
      files: activeProject.files,
      diffs: projectDiffs,
      auditResult,
    });
    const enrichedPrompt = mentions.injectedContext
      ? `${mentions.cleanedPrompt}\n\n---\nGrounded Workspace Context:\n${mentions.injectedContext}`
      : mentions.cleanedPrompt;

    codeAbortRef.current?.abort();
    const abortController = new AbortController();
    codeAbortRef.current = abortController;

    const initialPhase =
      llmConfig.engine === 'local_llm'
        ? `Thinking locally on ${llmConfig.model}…`
        : llmConfig.engine === 'cloud_open'
          ? `Running on ${llmConfig.cloudModel || 'NVIDIA Nemotron'}…`
          : effectiveMode === 'plan'
            ? 'Inspecting project files & drafting plan…'
            : 'Thinking & inspecting project files…';

    setAgentError(null);
    setIsRunningAgent(true);
    setLiveCodeActivity(
      createInitialLiveActivity(
        initialPhase,
        llmConfig.engine === 'local_llm'
          ? `${llmConfig.provider}/${llmConfig.model}`
          : llmConfig.engine === 'cloud_open'
            ? `${llmConfig.cloudProvider ?? 'huggingface'}:${llmConfig.cloudModel || 'nvidia-nemotron'}`
            : undefined,
      ),
    );
    setAgentPrompt('');
    if (!overrideMode) {
      setCodeAttachments([]);
    }

    const now = new Date().toISOString();
    const userMsg: CodeProjectMessage = {
      id: generateEntityId('cmsg'),
      role: 'user',
      content: cleaned,
      attachments: toAttachmentRefs(pendingAttachments),
      mode: effectiveMode,
      webSearchMode,
      createdAt: now,
    };

    const preRunFiles = activeProject.files.map((f) => ({ ...f }));
    const priorHistory = workingMessages.slice(-8).map((m) => ({
      role: m.role,
      content:
        m.content.trim() ||
        (m.attachments && m.attachments.length > 0
          ? `[Attached: ${m.attachments.map((a) => a.name).join(', ')}]`
          : '…'),
    }));

    updateActiveProject((proj) => ({
      ...proj,
      messages: [...workingMessages, userMsg],
      updatedAt: now,
    }));

    try {
      let payload: CodeAgentResponse;

      if (llmConfig.engine === 'local_llm') {
        payload = await runLocalCodeAgent({
          config: llmConfig,
          authToken: getLocalAuthToken(),
          projectName: activeProject.name,
          prompt: enrichedPrompt,
          files: preRunFiles,
          history: priorHistory,
          attachments: pendingAttachments.length > 0 ? pendingAttachments : undefined,
          mode: effectiveMode,
          autoRunTests: true,
          signal: abortController.signal,
          onEvent: (evt) => {
            setLiveCodeActivity((prev) =>
              applyLiveEvent(prev ?? createInitialLiveActivity(initialPhase), evt),
            );
          },
        });
      } else if (llmConfig.engine === 'cloud_open') {
        payload = await runCloudOpenCodeAgent({
          config: llmConfig,
          sessionApiKey: getCloudOpenSessionKey(),
          projectName: activeProject.name,
          prompt: enrichedPrompt,
          files: preRunFiles,
          history: priorHistory,
          attachments: pendingAttachments.length > 0 ? pendingAttachments : undefined,
          mode: effectiveMode,
          autoRunTests: true,
          signal: abortController.signal,
          onEvent: (evt) => {
            setLiveCodeActivity((prev) =>
              applyLiveEvent(prev ?? createInitialLiveActivity(initialPhase), evt),
            );
          },
        });
      } else {
        const res = await fetch('/api/code/agent/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: abortController.signal,
          body: JSON.stringify({
            projectName: activeProject.name,
            prompt: enrichedPrompt,
            files: preRunFiles,
            history: priorHistory,
            mode: effectiveMode,
            thinkingLevel,
            webSearchMode,
            referenceUrls: referenceUrls.length > 0 ? referenceUrls : undefined,
            attachments: pendingAttachments.length > 0 ? pendingAttachments : undefined,
            autoRunTests: true,
          }),
        });

        payload = await readNdjsonAgentStream<CodeAgentResponse>(res, (evt) => {
          setLiveCodeActivity((prev) =>
            applyLiveEvent(prev ?? createInitialLiveActivity(initialPhase), evt),
          );
        });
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
        thinkingTrace: payload.thinkingTrace,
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
      if (abortController.signal.aborted) {
        return;
      }
      setAgentError(err instanceof Error ? err.message : 'Coding agent request failed.');
    } finally {
      if (codeAbortRef.current === abortController) {
        codeAbortRef.current = null;
      }
      setLiveCodeActivity(null);
      setIsRunningAgent(false);
    }
  };

  const handleRunCodeAgent = async (e?: React.FormEvent) => {
    e?.preventDefault();
    await executeCodeAgentPrompt(agentPrompt);
  };

  const handleFixDefect = (defect: CodeDefect) => {
    void executeCodeAgentPrompt(buildDefectFixPrompt([defect], verifyResult), 'build');
  };

  const handleFixAllDefects = () => {
    void executeCodeAgentPrompt(
      buildDefectFixPrompt(auditResult.defects, verifyResult),
      'build',
    );
  };

  const handleFixFailingTests = () => {
    void executeCodeAgentPrompt(
      buildDefectFixPrompt(auditResult.defects, verifyResult),
      'build',
    );
  };

  const handleWriteModuleTests = (mod: CodeFeatureModule) => {
    void executeCodeAgentPrompt(buildFeatureTestPrompt(mod), 'build');
  };

  const quickPrompts =
    activeProject.template === 'webapp'
      ? [
          'Add a fuel mass ratio calculator (Tsiolkovsky rocket equation with Isp slider) and update the UI cleanly.',
          'Add a play/pause toggle and speed slider for the spacecraft animation.',
        ]
      : activeProject.id === 'proj_bug_hunt' || auditResult.defects.length > 0
        ? [
            'Fix the failing 20% discount calculation, loose equality, unguarded JSON.parse, and DOM XSS sink, then verify all tests pass.',
            'Write complete node:test unit tests for src/slugger.ts and resolve all tracked defects.',
          ]
        : [
            'Add a peek(key) method and an LRU maxBuckets eviction cap with full node:test coverage, then verify all tests pass.',
            'Review edge cases and write a plan before making edits.',
          ];

  const fileTree = useMemo(
    () => buildFileTree(activeProject?.files ?? []),
    [activeProject],
  );

  const projectFolderCount = useMemo(
    () => collectFolderPaths(activeProject?.files ?? []).length,
    [activeProject],
  );

  const renderTreeNodes = (nodes: FileTreeNode[], depth: number): React.ReactNode => {
    const padClass = DEPTH_PADDING_CLASSES[Math.min(depth, DEPTH_PADDING_CLASSES.length - 1)];

    return nodes.map((node) => {
      if (node.type === 'folder') {
        const isCollapsed = Boolean(collapsedFolders[node.path]);
        const isDropTarget = dragOverTarget === `dir:${node.path}`;
        return (
          <div key={node.id}>
            <div
              onDragOver={(e) => {
                if (draggingFilePath) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverTarget !== `dir:${node.path}`) {
                    setDragOverTarget(`dir:${node.path}`);
                  }
                }
              }}
              onDragLeave={() => {
                if (dragOverTarget === `dir:${node.path}`) setDragOverTarget(null);
              }}
              onDrop={(e) => {
                const dragged =
                  e.dataTransfer.getData('application/x-kova-file') || draggingFilePath;
                if (dragged) {
                  e.preventDefault();
                  e.stopPropagation();
                  setDraggingFilePath(null);
                  setDragOverTarget(null);
                  handleMoveFileToFolder(dragged, node.path);
                }
              }}
              className={`group flex items-center justify-between gap-1 ${padClass} pr-1.5 py-1 rounded-md text-xs transition-colors ${
                isDropTarget
                  ? 'bg-[#1D4ED8]/15 ring-1 ring-[#1D4ED8] text-[#1D4ED8] dark:text-[#93C5FD]'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
              }`}
            >
              <button
                type="button"
                aria-expanded={!isCollapsed}
                onClick={() =>
                  setCollapsedFolders((prev) => ({ ...prev, [node.path]: !prev[node.path] }))
                }
                className="flex-1 min-w-0 flex items-center gap-1.5 text-left truncate cursor-pointer"
              >
                {isCollapsed ? (
                  <ChevronRight className="w-3 h-3 shrink-0 text-slate-400" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3 h-3 shrink-0 text-slate-400" aria-hidden="true" />
                )}
                {isCollapsed ? (
                  <Folder className="w-3.5 h-3.5 shrink-0 text-amber-500 dark:text-amber-400" aria-hidden="true" />
                ) : (
                  <FolderOpen className="w-3.5 h-3.5 shrink-0 text-amber-500 dark:text-amber-400" aria-hidden="true" />
                )}
                <span className="font-mono font-medium truncate">{node.name}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewFilePath(`${node.path}/`);
                  setAddingFile(true);
                  setFileError(null);
                  setCollapsedFolders((prev) => ({ ...prev, [node.path]: false }));
                }}
                aria-label={`New file inside ${node.path}`}
                title={`New file in ${node.path}/`}
                className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 text-slate-400 hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] rounded cursor-pointer shrink-0"
              >
                <Plus className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
            {!isCollapsed && node.children && node.children.length > 0 && (
              <div>{renderTreeNodes(node.children, depth + 1)}</div>
            )}
          </div>
        );
      }

      const isSelected = node.path === activeFilePath;
      const diff = diffByPath.get(node.path);
      const isDragging = draggingFilePath === node.path;

      return (
        <div
          key={node.id}
          draggable
          onDragStart={(e) => {
            setDraggingFilePath(node.path);
            e.dataTransfer.setData('application/x-kova-file', node.path);
            e.dataTransfer.effectAllowed = 'move';
          }}
          onDragEnd={() => {
            setDraggingFilePath(null);
            setDragOverTarget(null);
          }}
          className={`group flex items-center justify-between gap-1 ${padClass} pr-1.5 py-1 rounded-md text-xs transition-colors ${
            isDragging ? 'opacity-40' : ''
          } ${
            isSelected
              ? 'bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#3B82F6]/15 dark:text-[#93C5FD] font-semibold'
              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              setActiveFilePath(node.path);
              if (centerTab !== 'code') setCenterTab('code');
            }}
            className="flex-1 min-w-0 flex items-center gap-1.5 text-left truncate cursor-pointer"
            title={`${node.path} (drag to move)`}
          >
            <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-75" aria-hidden="true" />
            <span className="font-mono truncate">{node.name}</span>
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
              onClick={() => handleDeleteFile(node.path)}
              aria-label={`Delete ${node.path}`}
              className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded cursor-pointer"
            >
              <Trash2 className="w-3 h-3" aria-hidden="true" />
            </button>
          </div>
        </div>
      );
    });
  };

  const activeFileLines = useMemo(
    () => (activeFile ? activeFile.content.split('\n') : []),
    [activeFile],
  );

  return (
    <div
      ref={studioContainerRef}
      onDragEnter={handleStudioDragEnter}
      onDragOver={handleStudioDragOver}
      onDragLeave={handleStudioDragLeave}
      onDrop={(e) => void handleStudioDrop(e)}
      className={`relative flex flex-col lg:flex-row h-full min-h-0 bg-[#F8F9FA] dark:bg-[#0B0F19] ${
        resizingHandle ? 'select-none cursor-col-resize' : ''
      }`}
    >
      {/* External OS File/Folder Drag-and-Drop Overlay */}
      {isExternalFileDrag && (
        <div
          aria-live="polite"
          className="absolute inset-3 z-40 rounded-2xl border-2 border-dashed border-[#1D4ED8] bg-[#1D4ED8]/10 dark:bg-[#1D4ED8]/20 backdrop-blur-[1px] flex flex-col items-center justify-center gap-2 pointer-events-none"
        >
          <FolderInput className="w-8 h-8 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Drop files or folder to import into {activeProject.name}
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Nested directory structure preserved · node_modules, .git &amp; secrets skipped automatically
          </p>
        </div>
      )}

      {/* Left Rail: Cursor / VS Code-Style Project & Folder Explorer */}
      {!explorerCollapsed && (
        <aside
          aria-label="Project Explorer"
          className="w-full lg:w-[var(--kova-explorer-w,236px)] shrink-0 border-b lg:border-b-0 border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col max-h-60 lg:max-h-none min-w-0"
        >
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-1.5">
              <label htmlFor="code-project-select" className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Workspace
              </label>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setCreatingProject(true)}
                  aria-label="Create new coding project"
                  title="New Project or Open Folder"
                  className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => folderInputRef.current?.click()}
                  aria-label="Import local folder"
                  title="Import Local Folder"
                  className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                >
                  <FolderInput className="w-3.5 h-3.5" aria-hidden="true" />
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
                <button
                  type="button"
                  onClick={handleDownloadProjectJson}
                  aria-label="Export project JSON"
                  title="Export Project JSON"
                  className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleImportLocalFiles(e, false)}
                />
                <input
                  ref={folderInputRef}
                  type="file"
                  multiple
                  {...({ webkitdirectory: '' } as Record<string, string>)}
                  className="hidden"
                  onChange={(e) => void handleImportLocalFiles(e, false)}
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
                setImportNotice(null);
              }}
              className="w-full px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {/* Hierarchical File & Folder Tree */}
          <div
            onDragOver={(e) => {
              if (draggingFilePath) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dragOverTarget !== 'root') setDragOverTarget('root');
              }
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target && dragOverTarget === 'root') {
                setDragOverTarget(null);
              }
            }}
            onDrop={(e) => {
              const dragged =
                e.dataTransfer.getData('application/x-kova-file') || draggingFilePath;
              if (dragged) {
                e.preventDefault();
                setDraggingFilePath(null);
                setDragOverTarget(null);
                handleMoveFileToFolder(dragged, '');
              }
            }}
            className={`flex-1 min-h-0 flex flex-col p-2.5 overflow-y-auto transition-colors ${
              dragOverTarget === 'root' ? 'bg-[#1D4ED8]/5' : ''
            }`}
          >
            <div className="flex items-center justify-between px-1.5 mb-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 tabular-nums">
                Explorer · {activeProject.files.length}
                {projectFolderCount > 0 ? ` · ${projectFolderCount} dir` : ''}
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

            {importNotice && (
              <div className="flex items-center justify-between gap-1 text-[11px] text-emerald-700 dark:text-emerald-400 px-2 py-1 mb-2 rounded bg-emerald-50 dark:bg-emerald-950/40">
                <span className="truncate">{importNotice}</span>
                <button
                  type="button"
                  aria-label="Dismiss import notice"
                  onClick={() => setImportNotice(null)}
                  className="shrink-0 hover:opacity-75 cursor-pointer"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                </button>
              </div>
            )}

            <div className="space-y-0.5 flex-1">{renderTreeNodes(fileTree, 0)}</div>

            {/* Drag & Drop Dropzone Hint */}
            <div className="mt-3 pt-2.5 border-t border-dashed border-slate-200 dark:border-slate-800 text-[11px] text-slate-400 dark:text-slate-500 px-1.5 leading-snug">
              Drag files between folders, or drop local files &amp; folders here.
            </div>

            {/* Checkpoints (Claude Code / Codex Rollback) */}
            {activeProject.checkpoints.length > 0 && (
              <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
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
      )}

      {/* Draggable Vertical Splitter: Explorer <-> Center Stage */}
      {!explorerCollapsed && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize project explorer pane"
          title="Drag to resize explorer (double-click to reset)"
          onPointerDown={(e) => {
            e.preventDefault();
            startPaneResize('explorer', e.clientX);
          }}
          onDoubleClick={() =>
            setPaneWidths((prev) => ({ ...prev, explorerWidth: DEFAULT_EXPLORER_WIDTH }))
          }
          className="relative hidden lg:flex w-2 shrink-0 cursor-col-resize items-center justify-center group bg-transparent hover:bg-[#1D4ED8]/10 transition-colors"
        >
          <span
            className={`w-px h-full transition-colors ${
              resizingHandle === 'explorer'
                ? 'bg-[#1D4ED8]'
                : 'bg-slate-200 dark:bg-slate-800 group-hover:bg-[#1D4ED8]'
            }`}
          />
          <span
            aria-hidden="true"
            className={`absolute top-1/2 -translate-y-1/2 w-1 h-8 rounded-full transition-colors ${
              resizingHandle === 'explorer'
                ? 'bg-[#1D4ED8]'
                : 'bg-slate-300 dark:bg-slate-700 group-hover:bg-[#1D4ED8]'
            }`}
          />
        </div>
      )}

      {/* Center Stage: Code Editor | Diff Review | Live Preview | Tests | Defects */}
      <section className="flex-1 min-w-0 min-h-0 flex flex-col border-b lg:border-b-0 border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E1422]">
        {/* Stage Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#111827]">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setExplorerCollapsed((c) => !c)}
              aria-label={explorerCollapsed ? 'Show project explorer' : 'Hide project explorer'}
              title={explorerCollapsed ? 'Show Explorer' : 'Hide Explorer'}
              className="hidden lg:inline-flex p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded-md cursor-pointer shrink-0"
            >
              {explorerCollapsed ? (
                <PanelLeftOpen className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <PanelLeftClose className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>

            <div role="tablist" aria-label="Code Studio views" className="inline-flex flex-wrap items-center gap-0.5 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg max-w-full">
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
              <button
                type="button"
                role="tab"
                aria-selected={centerTab === 'defects'}
                onClick={() => setCenterTab('defects')}
                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  centerTab === 'defects'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Bug className="w-3.5 h-3.5" aria-hidden="true" />
                Defects
                {auditResult.defects.length > 0 && (
                  <span
                    className={`font-mono text-[10px] font-bold tabular-nums ${
                      auditResult.criticalCount > 0
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    ({auditResult.defects.length})
                  </span>
                )}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setGithubError(null);
                setGithubResult(null);
                setGithubModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />
              Push GitHub
            </button>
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
                  <span className="font-mono font-medium text-slate-800 dark:text-slate-200 truncate">
                    {activeFile.path}
                  </span>
                  <span className="font-mono tabular-nums shrink-0">
                    {activeFileLines.length} lines ·{' '}
                    {activeFile.language || inferLanguageFromPath(activeFile.path)}
                  </span>
                </div>
                <div className="flex-1 min-h-0 flex bg-[#0F172A] overflow-hidden">
                  <div
                    ref={lineGutterRef}
                    aria-hidden="true"
                    className="w-11 shrink-0 py-4 pr-2.5 pl-2 text-right font-mono text-xs leading-relaxed text-slate-500 bg-[#0B1222] border-r border-slate-800/80 select-none overflow-hidden tabular-nums"
                  >
                    {activeFileLines.map((_, idx) => (
                      <div key={idx}>{idx + 1}</div>
                    ))}
                  </div>
                  <textarea
                    ref={editorRef}
                    aria-label={`Code editor for ${activeFile.path}`}
                    value={activeFile.content}
                    onChange={(e) => handleEditActiveFileContent(e.target.value)}
                    onScroll={(e) => {
                      if (lineGutterRef.current) {
                        lineGutterRef.current.scrollTop = e.currentTarget.scrollTop;
                      }
                    }}
                    spellCheck={false}
                    wrap="off"
                    className="flex-1 w-full py-4 px-3.5 font-mono text-xs leading-relaxed bg-[#0F172A] text-slate-100 focus:outline-none resize-none whitespace-pre overflow-auto"
                  />
                </div>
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
                    className={`flex-1 w-full bg-white border-0 ${
                      resizingHandle ? 'pointer-events-none' : ''
                    }`}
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
                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="tabular-nums opacity-80">
                        exit {verifyResult.exitCode} · {verifyResult.durationMs}ms
                      </span>
                      {!verifyResult.ok && (
                        <button
                          type="button"
                          disabled={isRunningAgent}
                          onClick={handleFixFailingTests}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
                        >
                          <Wrench className="w-3 h-3" aria-hidden="true" />
                          Auto-Fix Failing Checks
                        </button>
                      )}
                    </div>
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

          {centerTab === 'defects' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {/* Audit Summary Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div className="space-y-0.5">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Defect Scanner &amp; Feature Map
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    <span className={auditResult.criticalCount > 0 ? 'font-semibold text-red-600 dark:text-red-400' : ''}>
                      {auditResult.criticalCount} critical
                    </span>
                    {' · '}
                    <span className={auditResult.warningCount > 0 ? 'font-semibold text-amber-600 dark:text-amber-400' : ''}>
                      {auditResult.warningCount} warnings
                    </span>
                    {' · '}
                    {auditResult.infoCount} info
                    {' · '}
                    {auditResult.untestedSourceCount} untested module{auditResult.untestedSourceCount === 1 ? '' : 's'}
                    {' · '}0 LLM tokens
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isAuditing}
                    onClick={() => void handleReAuditProject()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                    {isAuditing ? 'Auditing…' : 'Audit Defects'}
                  </button>
                  {auditResult.defects.length > 0 && (
                    <button
                      type="button"
                      disabled={isRunningAgent}
                      onClick={handleFixAllDefects}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
                      Fix All Defects ({auditResult.defects.length})
                    </button>
                  )}
                </div>
              </div>

              {/* Static & Reliability Findings */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Detected Defects ({auditResult.defects.length})
                </h3>

                {auditResult.defects.length === 0 ? (
                  <div className="p-6 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20 text-center space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      Zero static defects or missing test suites detected
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      Run Tests above to verify runtime assertions in the isolated sandbox.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
                    {auditResult.defects.map((defect) => {
                      const severityTone =
                        defect.severity === 'critical'
                          ? 'text-red-600 dark:text-red-400'
                          : defect.severity === 'warning'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-sky-700 dark:text-sky-400';

                      return (
                        <div key={defect.id} className="p-3.5 space-y-2">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                                <span className={`font-semibold uppercase tracking-wide ${severityTone}`}>
                                  {defect.severity}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono text-slate-700 dark:text-slate-300">
                                  {defect.path}:{defect.line}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono">{defect.ruleId}</span>
                                <span aria-hidden="true">·</span>
                                <span>{defect.category}</span>
                              </div>
                              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                                {defect.title}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => jumpToFileLine(defect.path, defect.line)}
                                className="px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                              >
                                Open Line
                              </button>
                              <button
                                type="button"
                                disabled={isRunningAgent}
                                onClick={() => handleFixDefect(defect)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded cursor-pointer whitespace-nowrap"
                              >
                                <Wrench className="w-3 h-3" aria-hidden="true" />
                                Fix Defect
                              </button>
                            </div>
                          </div>

                          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                            {defect.message}
                          </p>

                          {defect.snippet && (
                            <pre className="px-2.5 py-1.5 rounded bg-[#0F172A] text-slate-200 font-mono text-[11px] overflow-x-auto">
                              {defect.snippet}
                            </pre>
                          )}

                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="font-semibold text-slate-700 dark:text-slate-300">
                              Fix:{' '}
                            </span>
                            {defect.suggestion}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Feature & Test Coverage Discovery */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Features &amp; Test Coverage ({auditResult.features.length} files)
                </h3>

                <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
                  {auditResult.features.map((mod) => (
                    <div key={mod.path} className="p-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 flex flex-wrap items-center gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => jumpToFileLine(mod.path, 1)}
                            className="font-mono font-semibold text-slate-900 dark:text-slate-100 hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] cursor-pointer"
                          >
                            {mod.path}
                          </button>
                          <span aria-hidden="true" className="text-slate-400">·</span>
                          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {mod.lineCount} lines
                          </span>
                          <span aria-hidden="true" className="text-slate-400">·</span>
                          {mod.isTestFile ? (
                            <span className="text-[#1D4ED8] dark:text-[#60A5FA] font-medium">
                              Test suite
                            </span>
                          ) : mod.hasTests ? (
                            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                              Tested ({mod.testFilePath})
                            </span>
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400 font-medium">
                              Missing tests
                            </span>
                          )}
                        </div>

                        {!mod.isTestFile && !mod.hasTests && /\.(ts|tsx|js|jsx|mjs)$/i.test(mod.path) && (
                          <button
                            type="button"
                            disabled={isRunningAgent}
                            onClick={() => handleWriteModuleTests(mod)}
                            className="px-2.5 py-1 text-[11px] font-semibold text-[#1D4ED8] dark:text-[#60A5FA] border border-[#1D4ED8]/30 dark:border-[#60A5FA]/30 hover:bg-[#1D4ED8]/10 rounded cursor-pointer whitespace-nowrap"
                          >
                            Write Tests
                          </button>
                        )}
                      </div>

                      {mod.symbols.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {mod.symbols.slice(0, 12).map((sym) => (
                            <button
                              key={`${mod.path}_${sym.line}_${sym.name}`}
                              type="button"
                              onClick={() => jumpToFileLine(mod.path, sym.line)}
                              className="px-2 py-0.5 text-[11px] font-mono text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded cursor-pointer"
                              title={`Jump to line ${sym.line}`}
                            >
                              {sym.kind} {sym.name}:{sym.line}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Draggable Vertical Splitter: Center Stage <-> Code Agent */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize coding agent pane"
        title="Drag to resize agent panel (double-click to reset)"
        onPointerDown={(e) => {
          e.preventDefault();
          startPaneResize('agent', e.clientX);
        }}
        onDoubleClick={() =>
          setPaneWidths((prev) => ({ ...prev, agentWidth: DEFAULT_AGENT_WIDTH }))
        }
        className="relative hidden lg:flex w-2 shrink-0 cursor-col-resize items-center justify-center group bg-transparent hover:bg-[#1D4ED8]/10 transition-colors"
      >
        <span
          className={`w-px h-full transition-colors ${
            resizingHandle === 'agent'
              ? 'bg-[#1D4ED8]'
              : 'bg-slate-200 dark:bg-slate-800 group-hover:bg-[#1D4ED8]'
          }`}
        />
        <span
          aria-hidden="true"
          className={`absolute top-1/2 -translate-y-1/2 w-1 h-8 rounded-full transition-colors ${
            resizingHandle === 'agent'
              ? 'bg-[#1D4ED8]'
              : 'bg-slate-300 dark:bg-slate-700 group-hover:bg-[#1D4ED8]'
          }`}
        />
      </div>

      {/* Right Rail: Autonomous Coding Agent */}
      <aside
        aria-label="Kova Code Agent"
        className="w-full lg:w-[var(--kova-agent-w,372px)] shrink-0 flex flex-col min-h-0 bg-white dark:bg-[#111827] min-w-0"
      >
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Kova Code Agent
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Slash commands · @mentions · /compact · Local LLMs
              </p>
            </div>
            <div
              role="group"
              aria-label="Coding agent mode"
              className="inline-flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg shrink-0"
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

          {/* Active Model Switcher + Context Window Meter */}
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              onClick={onOpenModelHub}
              aria-label="Switch model engine or configure local LLM"
              className={`inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium rounded-md border transition-colors truncate cursor-pointer ${
                llmConfig.engine === 'local_llm'
                  ? localLlmStatus === 'offline' || localLlmStatus === 'no_models'
                    ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                    : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] text-slate-700 dark:text-slate-300 hover:border-[#1D4ED8]/50'
              }`}
            >
              <Cpu className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {llmConfig.engine === 'local_llm' && localLlmStatus === 'no_models'
                  ? `${llmConfig.provider === 'ollama' ? 'Ollama' : 'Local'} · Pull a model`
                  : formatActiveModelBadge(llmConfig)}
                {llmConfig.engine === 'local_llm' && localLlmStatus === 'offline' ? ' · Offline' : ''}
              </span>
            </button>

            <div className="flex items-center gap-1.5 shrink-0">
              <span
                title={`Context usage: ~${contextMetrics.totalTokens.toLocaleString()} / ${contextMetrics.contextLimit.toLocaleString()} tokens`}
                className={`text-[10px] font-mono tabular-nums ${
                  contextMetrics.shouldCompact
                    ? 'text-amber-600 dark:text-amber-400 font-semibold'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {(contextMetrics.totalTokens / 1000).toFixed(1)}k/{Math.round(contextMetrics.contextLimit / 1000)}k ({contextMetrics.percentUsed}%)
              </span>
              <button
                type="button"
                disabled={isCompacting || isRunningAgent}
                onClick={() => void handleCompactCodeThread()}
                title="Run /compact to compress history into a lossless Working Memory Checkpoint"
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded border transition-colors disabled:opacity-50 cursor-pointer ${
                  contextMetrics.shouldCompact
                    ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#1D4ED8]/50 hover:text-[#1D4ED8] dark:hover:text-[#60A5FA]'
                }`}
              >
                {isCompacting ? (
                  <Loader2 className="w-2.5 h-2.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Minimize2 className="w-2.5 h-2.5" aria-hidden="true" />
                )}
                /compact
              </button>
            </div>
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
                    <div className="space-y-2">
                      <MessageAttachmentChips attachments={msg.attachments} />
                      {msg.content.trim() && <p className="whitespace-pre-wrap">{msg.content}</p>}
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 pb-1.5 border-b border-slate-200/70 dark:border-slate-800">
                        <div className="flex items-center gap-1.5 font-mono tabular-nums min-w-0">
                          <span className="font-sans font-semibold text-slate-900 dark:text-slate-100">
                            {msg.compaction
                              ? 'Compacted Context'
                              : msg.mode === 'plan'
                                ? 'Plan'
                                : 'Code Agent'}
                          </span>
                          {msg.compaction && (
                            <span className="text-emerald-700 dark:text-emerald-400">
                              · {msg.compaction.compactedMessageCount} turns → 1 · saved ~
                              {msg.compaction.savedTokens.toLocaleString('en-IN')} tok
                            </span>
                          )}
                          {msg.durationMs ? <span>· {(msg.durationMs / 1000).toFixed(1)}s</span> : null}
                          {msg.tokenUsage && msg.tokenUsage.totalTokens > 0 && (
                            <span>
                              · {msg.tokenUsage.totalTokens.toLocaleString('en-IN')} tok ·{' '}
                              {msg.modelUsed?.startsWith('local:') ? '₹0 Local' : formatInrAmount(costInr)}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          {msg.thinkingTrace && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedThoughts((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                              }
                              className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-[#1D4ED8] cursor-pointer"
                            >
                              <Sparkles className="w-3 h-3" aria-hidden="true" />
                              <span>Reasoning</span>
                            </button>
                          )}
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
                      </div>

                      {expandedThoughts[msg.id] && msg.thinkingTrace && (
                        <div className="rounded-lg bg-slate-900 text-slate-300 border border-slate-700 px-3 py-2 text-[11px] font-mono whitespace-pre-wrap max-h-40 overflow-y-auto">
                          {msg.thinkingTrace}
                        </div>
                      )}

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
            <LiveThinkingCard
              activity={
                liveCodeActivity ??
                createInitialLiveActivity(
                  agentMode === 'plan'
                    ? 'Inspecting files and drafting read-only plan…'
                    : 'Editing files, running isolated tests, and self-verifying…',
                )
              }
              onStop={handleStopCodeAgent}
              compact
            />
          )}

          {agentError && (
            <div role="alert" className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-200 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                  <p className="break-words leading-relaxed">{agentError}</p>
                </div>
                <button
                  type="button"
                  aria-label="Dismiss coding agent error"
                  onClick={() => setAgentError(null)}
                  className="p-0.5 hover:bg-red-100 dark:hover:bg-red-900/50 rounded cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
              {(llmConfig.engine === 'local_llm' ||
                /ollama|127\.0\.0\.1|localhost|could not reach|cors|404/i.test(agentError)) && (() => {
                const isMissingModelError =
                  /404|not downloaded|not installed|no models|model.*not found/i.test(agentError);
                return (
                  <div className="flex flex-wrap items-center gap-1.5 pl-5">
                    {onSwitchToCloud && (
                      <button
                        type="button"
                        onClick={() => {
                          onSwitchToCloud();
                          setAgentError(null);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-[#1D4ED8] hover:bg-[#1E40AF] text-white cursor-pointer"
                      >
                        <Cloud className="w-3 h-3" aria-hidden="true" />
                        Switch to Gemini 4 Cloud
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onOpenModelHub}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-[#0B0F19] text-red-900 dark:text-red-200 hover:bg-red-100/70 dark:hover:bg-red-950/60 cursor-pointer"
                    >
                      <Cpu className="w-3 h-3" aria-hidden="true" />
                      {isMissingModelError ? 'Pull Model in Model Engine' : 'Model Engine'}
                    </button>
                    {!isMissingModelError && llmConfig.provider === 'ollama' && (
                      <button
                        type="button"
                        onClick={() => {
                          const content = buildWindowsFixOllamaCorsCmd();
                          const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
                          const url = URL.createObjectURL(blob);
                          const link = document.createElement('a');
                          link.href = url;
                          link.download = 'Fix-Ollama-For-Kova.cmd';
                          document.body.appendChild(link);
                          link.click();
                          link.remove();
                          setTimeout(() => URL.revokeObjectURL(url), 1000);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-[#0B0F19] text-red-900 dark:text-red-200 hover:bg-red-100/70 dark:hover:bg-red-950/60 cursor-pointer"
                      >
                        <Wrench className="w-3 h-3" aria-hidden="true" />
                        Fix-Ollama-For-Kova.cmd
                      </button>
                    )}
                  </div>
                );
              })()}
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

          <div className="relative">
            {/* Slash-Command (/) Popover */}
            {filteredSlashCommands.length > 0 && (
              <div
                role="listbox"
                aria-label="Slash commands"
                className="absolute bottom-full left-0 right-0 mb-1.5 z-30 max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-xl divide-y divide-slate-100 dark:divide-slate-800"
              >
                {filteredSlashCommands.map((cmd, idx) => (
                  <button
                    key={cmd.name}
                    type="button"
                    role="option"
                    aria-selected={idx === paletteIndex}
                    onClick={() => {
                      if (cmd.immediate && cmd.name !== 'compact') {
                        void executeCodeAgentPrompt(`/${cmd.name}`);
                      } else {
                        setAgentPrompt(`/${cmd.name} `);
                      }
                      setPaletteIndex(0);
                    }}
                    className={`w-full text-left px-3 py-2 flex items-start justify-between gap-2 text-xs transition-colors cursor-pointer ${
                      idx === paletteIndex
                        ? 'bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#3B82F6]/20 dark:text-[#93C5FD]'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-semibold">{cmd.usage}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {cmd.description}
                      </div>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
                      {cmd.source}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {/* @file / @defects / @diff / @repomap Mention Popover */}
            {filteredSlashCommands.length === 0 && mentionCandidates.length > 0 && (
              <div
                role="listbox"
                aria-label="Context mentions"
                className="absolute bottom-full left-0 right-0 mb-1.5 z-30 max-h-52 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-xl divide-y divide-slate-100 dark:divide-slate-800"
              >
                {mentionCandidates.map((item, idx) => (
                  <button
                    key={item.key}
                    type="button"
                    role="option"
                    aria-selected={idx === paletteIndex}
                    onClick={() => {
                      const replaced = agentPrompt.replace(/@[A-Za-z0-9_./-]*$/, `${item.label} `);
                      setAgentPrompt(replaced);
                      setPaletteIndex(0);
                    }}
                    className={`w-full text-left px-3 py-1.5 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                      idx === paletteIndex
                        ? 'bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#3B82F6]/20 dark:text-[#93C5FD]'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <span className="font-mono font-medium truncate">{item.label}</span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                      {item.desc}
                    </span>
                  </button>
                ))}
              </div>
            )}

            <form
              onSubmit={(e) => void handleRunCodeAgent(e)}
              onDragOver={(e) => {
                if (e.dataTransfer?.types?.includes('Files')) {
                  e.preventDefault();
                  setIsComposerDragOver(true);
                }
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                  setIsComposerDragOver(false);
                }
              }}
              onDrop={(e) => {
                const files = e.dataTransfer?.files;
                setIsComposerDragOver(false);
                if (files && files.length > 0) {
                  e.preventDefault();
                  void handleAddCodeAttachments(files);
                }
              }}
              className={`rounded-xl border transition-colors ${
                isComposerDragOver
                  ? 'border-[#1D4ED8] bg-[#1D4ED8]/5 dark:bg-[#1D4ED8]/10'
                  : 'border-slate-300 dark:border-slate-700 bg-[#F8F9FA] dark:bg-[#0B0F19] focus-within:border-[#1D4ED8]'
              }`}
            >
              <ComposerAttachmentList
                compact
                attachments={codeAttachments}
                onRemove={(id) =>
                  setCodeAttachments((prev) => prev.filter((item) => item.id !== id))
                }
              />
              <textarea
                aria-label="Coding agent instruction"
                value={agentPrompt}
                onChange={(e) => {
                  setAgentPrompt(e.target.value);
                  setPaletteIndex(0);
                }}
                onPaste={(e) => {
                  const files: File[] = [];
                  for (const item of Array.from(e.clipboardData?.items ?? [])) {
                    if (item.kind === 'file') {
                      const f = item.getAsFile();
                      if (f) files.push(f);
                    }
                  }
                  if (files.length > 0) {
                    e.preventDefault();
                    void handleAddCodeAttachments(files);
                  }
                }}
                onKeyDown={(e) => {
                  if (filteredSlashCommands.length > 0) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setPaletteIndex((i) => (i + 1) % filteredSlashCommands.length);
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setPaletteIndex((i) => (i - 1 + filteredSlashCommands.length) % filteredSlashCommands.length);
                      return;
                    }
                    if (e.key === 'Tab') {
                      e.preventDefault();
                      const chosen = filteredSlashCommands[paletteIndex] ?? filteredSlashCommands[0];
                      setAgentPrompt(`/${chosen.name} `);
                      return;
                    }
                    if (e.key === 'Escape') {
                      setAgentPrompt('');
                      return;
                    }
                  } else if (mentionCandidates.length > 0) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setPaletteIndex((i) => (i + 1) % mentionCandidates.length);
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setPaletteIndex((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length);
                      return;
                    }
                    if (e.key === 'Tab' || e.key === 'Enter') {
                      e.preventDefault();
                      const chosen = mentionCandidates[paletteIndex] ?? mentionCandidates[0];
                      setAgentPrompt(agentPrompt.replace(/@[A-Za-z0-9_./-]*$/, `${chosen.label} `));
                      setPaletteIndex(0);
                      return;
                    }
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleRunCodeAgent();
                  }
                }}
                rows={3}
                placeholder={
                  agentMode === 'plan'
                    ? 'Type / for commands (/plan, /review, /compact) or attach screenshots/files (+)…'
                    : 'Type / for commands (/compact, /fix, /test), @file, or attach files/images (+)…'
                }
                className="w-full bg-transparent px-3 pt-2.5 pb-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 resize-none focus:outline-none"
              />
            <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 pb-2 pt-1">
              <div className="flex flex-wrap items-center gap-1">
                <ChatAttachmentTrigger
                  compact
                  attachmentsCount={codeAttachments.length}
                  disabled={isRunningAgent}
                  onAddAttachments={handleAddCodeAttachments}
                  onCaptureAttachment={handleCaptureCodeAttachment}
                  onError={(msg) => setAgentError(msg)}
                />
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
        </div>
      </aside>

      {/* Clean Centered New Project / Open Local Folder Modal */}
      {creatingProject && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-code-project-title"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2
                  id="new-code-project-title"
                  className="text-base font-semibold text-slate-900 dark:text-slate-100"
                >
                  New Code Project
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Start from a template or open a local folder from your computer.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreatingProject(false)}
                aria-label="Close new project dialog"
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleCreateProject} className="p-5 space-y-4">
              <div>
                <label
                  htmlFor="new-project-name-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Project Name
                </label>
                <input
                  id="new-project-name-input"
                  type="text"
                  autoFocus
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  placeholder="e.g., kova_training"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Starter Template
                </span>
                <div className="grid grid-cols-1 gap-2">
                  {[
                    {
                      id: 'typescript' as const,
                      title: 'TypeScript + Tests',
                      desc: 'src/ module + isolated node:test suite',
                    },
                    {
                      id: 'webapp' as const,
                      title: 'Web App (Live Preview)',
                      desc: 'HTML, CSS, JS with CSP-isolated live preview',
                    },
                    {
                      id: 'custom' as const,
                      title: 'Blank Workspace',
                      desc: 'Empty README ready for drag-and-drop files',
                    },
                  ].map((tpl) => {
                    const selected = newProjectTemplate === tpl.id;
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => setNewProjectTemplate(tpl.id)}
                        className={`text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#1D4ED8] bg-[#1D4ED8]/10 text-[#1D4ED8] dark:text-[#93C5FD]'
                            : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <div className="text-xs font-semibold">{tpl.title}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {tpl.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => newProjectFolderInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  <FolderInput className="w-3.5 h-3.5" aria-hidden="true" />
                  Open Local Folder…
                </button>
                <input
                  ref={newProjectFolderInputRef}
                  type="file"
                  multiple
                  {...({ webkitdirectory: '' } as Record<string, string>)}
                  className="hidden"
                  onChange={(e) => void handleImportLocalFiles(e, true)}
                />

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCreatingProject(false)}
                    className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!newProjectName.trim()}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer"
                  >
                    Create Project
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* GitHub Push & Pull Request Modal */}
      {githubModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="github-push-modal-title"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2
                  id="github-push-modal-title"
                  className="text-base font-semibold text-slate-900 dark:text-slate-100"
                >
                  Push to GitHub &amp; Open PR
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Commit {activeProject.files.length} files from {activeProject.name} to a GitHub branch.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGithubModalOpen(false)}
                aria-label="Close GitHub push dialog"
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleRequestGitHubPush} className="p-5 space-y-3.5">
              {githubError && (
                <div className="px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {githubError}
                </div>
              )}

              {githubResult && (
                <div className="px-3 py-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 space-y-1">
                  <div className="font-semibold">
                    Committed {githubResult.filesCommitted} files ({githubResult.commitSha.slice(0, 7)})
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <a
                      href={githubResult.branchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 underline font-medium"
                    >
                      View Branch
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                    {githubResult.prUrl && (
                      <a
                        href={githubResult.prUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 underline font-medium"
                      >
                        Open Pull Request
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="github-repo-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Repository (owner/repo or URL)
                </label>
                <input
                  id="github-repo-input"
                  type="text"
                  value={githubRepoSlug}
                  onChange={(e) => setGithubRepoSlug(e.target.value)}
                  placeholder="acme/kova-project"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="github-branch-input"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Target Branch
                  </label>
                  <input
                    id="github-branch-input"
                    type="text"
                    value={githubBranch}
                    onChange={(e) => setGithubBranch(e.target.value)}
                    placeholder="kova/update"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="github-base-input"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Base Branch
                  </label>
                  <input
                    id="github-base-input"
                    type="text"
                    value={githubBaseBranch}
                    onChange={(e) => setGithubBaseBranch(e.target.value)}
                    placeholder="main"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="github-commit-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Commit Message
                </label>
                <input
                  id="github-commit-input"
                  type="text"
                  value={githubCommitMsg}
                  onChange={(e) => setGithubCommitMsg(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="github-pat-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  GitHub Personal Access Token (session memory only)
                </label>
                <input
                  id="github-pat-input"
                  type="password"
                  value={githubPat}
                  onChange={(e) => setGithubPat(e.target.value)}
                  placeholder="github_pat_..."
                  autoComplete="off"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={githubCreatePr}
                  onChange={(e) => setGithubCreatePr(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#1D4ED8]"
                />
                <span>Open a Pull Request against {githubBaseBranch || 'main'}</span>
              </label>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setGithubModalOpen(false)}
                  className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
                >
                  <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />
                  Review &amp; Push
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmActionModal
        open={githubConfirmOpen}
        title="Confirm Push to GitHub"
        description={`Confirm committing ${activeProject.files.length} files to ${githubRepoSlug.trim()} (${githubBranch.trim()})?`}
        details={[
          `Repository: ${githubRepoSlug.trim()}`,
          `Branch: ${githubBranch.trim()} (base: ${githubBaseBranch.trim() || 'main'})`,
          `Commit: ${githubCommitMsg.trim() || 'Update project via Kova Code Studio'}`,
          `Pull Request: ${githubCreatePr && githubBranch.trim() !== (githubBaseBranch.trim() || 'main') ? 'Yes, open PR automatically' : 'Branch commit only'}`,
        ]}
        confirmLabel="Push to GitHub"
        busy={githubBusy}
        onConfirm={() => void handleConfirmGitHubPush()}
        onCancel={() => setGithubConfirmOpen(false)}
      />
    </div>
  );
}
