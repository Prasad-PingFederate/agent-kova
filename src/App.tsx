import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  Brain,
  Briefcase,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Cloud,
  Code2,
  Cpu,
  Download,
  GitBranch,
  Laptop,
  Layers,
  LogOut,
  Menu,
  MessageSquare,
  Monitor,
  Moon,
  MoreHorizontal,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Scale,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { ConnectionStatusBadge } from './components/ConnectionStatusBadge';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { WorkspaceView } from './components/WorkspaceView';

// Lazy-load secondary views and heavy modals to keep initial bundle lean
const AutomationsView = lazy(() =>
  import('./components/AutomationsView').then((m) => ({ default: m.AutomationsView })),
);
const CiAutopilotStandaloneApp = lazy(() =>
  import('./components/CiAutopilotStandaloneApp').then((m) => ({ default: m.CiAutopilotStandaloneApp })),
);
const CiAutopilotView = lazy(() =>
  import('./components/CiAutopilotView').then((m) => ({ default: m.CiAutopilotView })),
);
const CodeStudioView = lazy(() =>
  import('./components/CodeStudioView').then((m) => ({ default: m.CodeStudioView })),
);
const CreativeStudioView = lazy(() =>
  import('./components/CreativeStudioView').then((m) => ({ default: m.CreativeStudioView })),
);
const DecisionModelView = lazy(() =>
  import('./components/DecisionModelView').then((m) => ({ default: m.DecisionModelView })),
);
const GoogleWorkspaceView = lazy(() =>
  import('./components/GoogleWorkspaceView').then((m) => ({ default: m.GoogleWorkspaceView })),
);
const LocalLlmModal = lazy(() =>
  import('./components/LocalLlmModal').then((m) => ({ default: m.LocalLlmModal })),
);
const MemoryVaultView = lazy(() =>
  import('./components/MemoryVaultView').then((m) => ({ default: m.MemoryVaultView })),
);
const MinisView = lazy(() =>
  import('./components/MinisView').then((m) => ({ default: m.MinisView })),
);
const MonitorView = lazy(() =>
  import('./components/MonitorView').then((m) => ({ default: m.MonitorView })),
);
const PublicVoiceCallRoom = lazy(() =>
  import('./components/PublicVoiceCallRoom').then((m) => ({ default: m.PublicVoiceCallRoom })),
);
const SalesAgentView = lazy(() =>
  import('./components/SalesAgentView').then((m) => ({ default: m.SalesAgentView })),
);
const SkillsRegistryView = lazy(() =>
  import('./components/SkillsRegistryView').then((m) => ({ default: m.SkillsRegistryView })),
);
const SoulConfigView = lazy(() =>
  import('./components/SoulConfigView').then((m) => ({ default: m.SoulConfigView })),
);
const TerminalView = lazy(() =>
  import('./components/TerminalView').then((m) => ({ default: m.TerminalView })),
);
const WindowsDesktopModal = lazy(() =>
  import('./components/WindowsDesktopModal').then((m) => ({ default: m.WindowsDesktopModal })),
);
const WorkflowStudioView = lazy(() =>
  import('./components/WorkflowStudioView').then((m) => ({ default: m.WorkflowStudioView })),
);
import { useKovaWorkspace } from './hooks/useKovaWorkspace';
import { usePWAInstall, useServerHealthStatus } from './hooks/usePWAInstall';
import { buildWorkspaceExportBundle } from './lib/agentEngine';
import { fetchCloudOpenStatus } from './lib/cloudOpenClient';
import { getDefaultCloudModel, mapHfModelToNvidiaNimId } from './lib/cloudOpenModels';
import {
  getCloudOpenSessionKey,
  getLocalAuthToken,
  loadLlmRuntimeConfig,
  saveLlmRuntimeConfig,
} from './lib/llmConfigStore';
import { selectBestInstalledModel } from './lib/localLlm';
import { discoverLocalModels, warmUpOllamaModel } from './lib/localLlmClient';
import { collectPendingNeedsYouItems } from './lib/approvalPolicyStore';
import { formatCompactModelChip } from './lib/workspaceControls';
import type { AgentArtifact, LlmRuntimeConfig, WorkspaceView as ActiveView } from './lib/types';

const EMBLEM_SRC = '/src/assets/images/agent_kova_logo_1796987745146.jpg';
const THEME_STORAGE_KEY = 'kova_theme_v1';
const SIDEBAR_COLLAPSED_KEY = 'kova_sidebar_collapsed_v1';
const SIDEBAR_MODE_KEY = 'kova_sidebar_mode_v1';
const CORE_FOCUSED_VIEWS: ActiveView[] = ['workspace', 'code', 'tasks', 'memory', 'soul'];
const APP_MODULE_VIEWS: ActiveView[] = ['minis', 'monitor', 'creative', 'decisions'];

function ViewLoadingFallback({ label }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="h-full w-full flex items-center justify-center bg-[#FAFAFA] dark:bg-[#111114] text-xs text-zinc-500 dark:text-zinc-400"
    >
      <div className="flex items-center gap-2.5">
        <span
          className="w-3.5 h-3.5 rounded-full border-2 border-zinc-300 dark:border-zinc-700 border-t-[#1D4ED8] animate-spin"
          aria-hidden="true"
        />
        <span>{label ? `Loading ${label}…` : 'Loading view…'}</span>
      </div>
    </div>
  );
}

function KovaAppShell() {
  const {
    workspace,
    activeSessionId,
    setActiveSessionId,
    activeArtifactId,
    setActiveArtifactId,
    user,
    googleAccessToken,
    clearGoogleAccessToken,
    cloudSynced,
    syncNotice,
    authDomainIssue,
    clearSyncNotice,
    isRunningAgent,
    streamingReply,
    liveActivity,
    stopAgentMission,
    runningAutomationId,
    agentError,
    setAgentError,
    handleSignIn,
    handleSignOut,
    createSession,
    deleteSession,
    addMemory,
    updateMemory,
    deleteMemory,
    addSkill,
    updateSkill,
    toggleSkill,
    deleteSkill,
    addAutomation,
    toggleAutomationStatus,
    toggleAutomationAutoRun,
    deleteAutomation,
    addMini,
    updateMini,
    toggleMiniPin,
    deleteMini,
    updateSoul,
    approvalPolicy,
    approvalAuditLog,
    resolvedApprovals,
    updateApprovalPolicy,
    resetApprovalPolicy,
    revokeApprovalRule,
    resolvePendingApproval,
    applyHarnessEvolution,
    runAgentMission,
    compactSessionHistory,
    runAutomationNow,
    runDueAutomationsNow,
  } = useKovaWorkspace();

  const { isInstalled: isPwaInstalled } = usePWAInstall();
  const serverReachable = useServerHealthStatus();
  const [activeView, setActiveView] = useState<ActiveView>('workspace');
  const [appsDrawerOpen, setAppsDrawerOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
  });
  const [sidebarMode, setSidebarMode] = useState<'full' | 'focused'>(() => {
    if (typeof window === 'undefined') return 'full';
    return window.localStorage.getItem(SIDEBAR_MODE_KEY) === 'focused' ? 'focused' : 'full';
  });
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [emblemFailed, setEmblemFailed] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(THEME_STORAGE_KEY) === 'dark';
  });
  const [llmConfig, setLlmConfig] = useState<LlmRuntimeConfig>(() => loadLlmRuntimeConfig());
  const [localLlmStatus, setLocalLlmStatus] = useState<'idle' | 'checking' | 'connected' | 'no_models' | 'offline'>('idle');
  const [modelHubOpen, setModelHubOpen] = useState(false);
  const [windowsDesktopOpen, setWindowsDesktopOpen] = useState(false);

  // External modal triggers from the top contextual CTA button
  const [memoryModalOpen, setMemoryModalOpen] = useState(false);
  const [skillModalOpen, setSkillModalOpen] = useState(false);
  const [automationModalOpen, setAutomationModalOpen] = useState(false);
  const [tasksCreateTrigger, setTasksCreateTrigger] = useState(0);
  const [sparksCreateTrigger, setSparksCreateTrigger] = useState(0);
  const [codeCreateTrigger, setCodeCreateTrigger] = useState(0);
  const [terminalClearTrigger, setTerminalClearTrigger] = useState(0);
  const [salesCreateTrigger, setSalesCreateTrigger] = useState(0);
  const [workflowCreateTrigger, setWorkflowCreateTrigger] = useState(0);
  const [ciTriggerCount, setCiTriggerCount] = useState(0);
  const [codeImportedArtifact, setCodeImportedArtifact] = useState<AgentArtifact | null>(null);
  const [selectedCodeProjectId, setSelectedCodeProjectId] = useState<string | null>(null);
  const lastNonTerminalViewRef = useRef<ActiveView>('workspace');
  const resourcesRef = useRef<HTMLDivElement>(null);

  // Global Ctrl+` shortcut to toggle the integrated Terminal
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.altKey && !e.metaKey && e.key === '`') {
        e.preventDefault();
        setActiveView((prev) => {
          if (prev === 'terminal') {
            return lastNonTerminalViewRef.current || 'workspace';
          }
          lastNonTerminalViewRef.current = prev;
          return 'terminal';
        });
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, []);

  useEffect(() => {
    if (APP_MODULE_VIEWS.includes(activeView)) {
      setAppsDrawerOpen(true);
    }
  }, [activeView]);

  useEffect(() => {
    if (!resourcesOpen) return;
    const onDown = (e: MouseEvent) => {
      if (resourcesRef.current && !resourcesRef.current.contains(e.target as Node)) {
        setResourcesOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setResourcesOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [resourcesOpen]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, sidebarCollapsed ? 'true' : 'false');
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(SIDEBAR_MODE_KEY, sidebarMode);
    }
  }, [sidebarMode]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    } else {
      root.classList.remove('dark');
      window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    }
  }, [darkMode]);

  // Keep llmConfig synced if localLlmClient auto-switches to an installed Ollama model
  useEffect(() => {
    const handleConfigChange = (evt: Event) => {
      const detail = (evt as CustomEvent<LlmRuntimeConfig>).detail;
      if (detail) {
        setLlmConfig(detail);
      } else {
        setLlmConfig(loadLlmRuntimeConfig());
      }
    };
    window.addEventListener('kova:llm-config-changed', handleConfigChange);
    return () => window.removeEventListener('kova:llm-config-changed', handleConfigChange);
  }, []);

  const agentErrorRef = useRef<string | null>(agentError);
  agentErrorRef.current = agentError;

  // Auto-align cached cloud_open provider with configured server key (e.g. NVIDIA_API_KEY in Vercel)
  useEffect(() => {
    if (llmConfig.engine !== 'cloud_open') return;
    if (getCloudOpenSessionKey().trim()) return;
    const currentProv = llmConfig.cloudProvider ?? 'nvidia';
    let cancelled = false;
    void fetchCloudOpenStatus()
      .then((status) => {
        if (cancelled) return;
        if (!status.configuredMap[currentProv] && status.configuredMap[status.defaultProvider]) {
          const nextProv = status.defaultProvider;
          const nextModel =
            nextProv === 'nvidia'
              ? mapHfModelToNvidiaNimId(llmConfig.cloudModel ?? '')
              : getDefaultCloudModel(nextProv);
          const nextConfig: LlmRuntimeConfig = {
            ...llmConfig,
            cloudProvider: nextProv,
            cloudModel: nextModel,
          };
          saveLlmRuntimeConfig(nextConfig);
          setLlmConfig(nextConfig);
        }
      })
      .catch(() => {
        // Ignore network/offline status errors
      });
    return () => {
      cancelled = true;
    };
  }, [llmConfig.engine, llmConfig.cloudProvider]);

  // Live Local LLM reachability check on mount, config change, and when returning to this tab
  useEffect(() => {
    if (llmConfig.engine !== 'local_llm') {
      setLocalLlmStatus('idle');
      return;
    }

    let cancelled = false;
    const probeLocal = async () => {
      setLocalLlmStatus((prev) =>
        prev === 'connected' || prev === 'no_models' ? prev : 'checking',
      );
      const res = await discoverLocalModels({
        provider: llmConfig.provider,
        baseUrl: llmConfig.baseUrl,
        authToken: getLocalAuthToken(),
        timeoutMs: 2200,
      });
      if (cancelled) return;

      if (res.ok) {
        setLocalLlmStatus(res.models.length === 0 ? 'no_models' : 'connected');
        const nextModel =
          res.models.length > 0
            ? selectBestInstalledModel(llmConfig.model, res.models)
            : llmConfig.model;
        const needsUpdate =
          res.baseUrl !== llmConfig.baseUrl ||
          nextModel !== llmConfig.model ||
          res.models.length !== llmConfig.discoveredModels.length;
        if (needsUpdate) {
          const updated: LlmRuntimeConfig = {
            ...llmConfig,
            baseUrl: res.baseUrl,
            model: nextModel,
            discoveredModels: res.models,
            lastConnectedAt: new Date().toISOString(),
          };
          saveLlmRuntimeConfig(updated);
          setLlmConfig(updated);
        }
        // Pre-warm Ollama model in RAM/VRAM with keep_alive="30m" so the first message replies immediately
        if (llmConfig.provider === 'ollama' && res.models.length > 0 && nextModel) {
          void warmUpOllamaModel({
            baseUrl: res.baseUrl,
            model: nextModel,
            authToken: getLocalAuthToken(),
          });
        }
        // Only clear a stale local connection/model error once the local server is online AND has a runnable model installed
        const currentErr = agentErrorRef.current;
        if (
          res.models.length > 0 &&
          currentErr &&
          /could not reach|ollama|cors|localhost|127\.0\.0\.1|404|not downloaded/i.test(currentErr)
        ) {
          setAgentError(null);
        }
      } else {
        setLocalLlmStatus('offline');
      }
    };

    void probeLocal();

    const handleFocus = () => {
      if (document.visibilityState === 'visible') {
        void probeLocal();
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleFocus);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleFocus);
    };
  }, [llmConfig.engine, llmConfig.provider, llmConfig.baseUrl, llmConfig.model, setAgentError]);

  const handleSwitchToCloud = () => {
    const cloudConfig: LlmRuntimeConfig = {
      ...llmConfig,
      engine: 'cloud_gemini',
    };
    saveLlmRuntimeConfig(cloudConfig);
    setLlmConfig(cloudConfig);
    setLocalLlmStatus('idle');
    setAgentError(null);
  };

  const activeSession =
    workspace.sessions.find((s) => s.id === activeSessionId) ?? workspace.sessions[0];
  const activeMessages = activeSession ? workspace.messagesBySession[activeSession.id] ?? [] : [];
  const needsYouItems = collectPendingNeedsYouItems({
    sessions: workspace.sessions,
    messagesBySession: workspace.messagesBySession,
    resolvedApprovals,
  });

  const handleExportWorkspaceJson = () => {
    const json = buildWorkspaceExportBundle({
      soul: workspace.soul,
      memories: workspace.memories,
      skills: workspace.skills,
      automations: workspace.automations,
      sessions: workspace.sessions,
      artifacts: workspace.artifacts,
    });
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'kova-workspace.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLaunchContextMission = (prompt: string, contextBrief: string) => {
    const newSess = createSession(prompt.slice(0, 68));
    setActiveArtifactId(null);
    setActiveView('workspace');
    void runAgentMission({
      prompt,
      sessionId: newSess.id,
      contextBrief,
    });
  };

  const studioNavItems: Array<{
    id: ActiveView;
    label: string;
    icon: typeof MessageSquare;
  }> = [
    { id: 'workspace', label: 'Workspace', icon: MessageSquare },
    { id: 'workflows', label: 'Workflow Studio', icon: GitBranch },
    { id: 'sales', label: 'Sales Agent', icon: Briefcase },
    { id: 'code', label: 'Code Studio', icon: Code2 },
    { id: 'ci_autopilot', label: 'CI Autopilot', icon: ShieldCheck },
    { id: 'terminal', label: 'Terminal', icon: Terminal },
  ];

  const systemNavItems: Array<{
    id: ActiveView;
    label: string;
    icon: typeof MessageSquare;
  }> = [
    { id: 'tasks', label: 'Google Workspace', icon: CheckSquare },
    { id: 'automations', label: 'Scheduled Tasks', icon: Clock },
    { id: 'memory', label: 'Memory Vault', icon: Brain },
    { id: 'skills', label: 'Skills Registry', icon: Wrench },
    { id: 'soul', label: 'Soul & Identity', icon: SlidersHorizontal },
  ];

  const moduleNavItems: Array<{
    id: ActiveView;
    label: string;
    icon: typeof MessageSquare;
  }> = [
    { id: 'minis', label: 'Sparks Studio', icon: Sparkles },
    { id: 'monitor', label: 'Device Monitor', icon: Monitor },
    { id: 'creative', label: 'Creative Studio', icon: Palette },
    { id: 'decisions', label: 'Decision Model', icon: Scale },
  ];

  const breadcrumbLabel: Record<ActiveView, string> = {
    workspace: 'Workspace',
    workflows: 'Workflow Studio',
    code: 'Code Studio',
    ci_autopilot: 'CI Autopilot',
    terminal: 'Terminal',
    sales: 'Sales Agent',
    minis: 'Sparks Studio',
    monitor: 'Device Monitor',
    creative: 'Creative Studio',
    decisions: 'Decision Model',
    tasks: 'Google Workspace',
    automations: 'Scheduled Tasks',
    memory: 'Memory Vault',
    skills: 'Skills Registry',
    soul: 'Soul & Identity',
  };

  const handlePrimaryHeaderAction = () => {
    switch (activeView) {
      case 'workspace':
        createSession('New Autonomous Mission');
        setActiveArtifactId(null);
        setActiveView('workspace');
        break;
      case 'workflows':
        setWorkflowCreateTrigger((n) => n + 1);
        break;
      case 'code':
        setCodeCreateTrigger((n) => n + 1);
        break;
      case 'ci_autopilot':
        setCiTriggerCount((n) => n + 1);
        break;
      case 'sales':
        setSalesCreateTrigger((n) => n + 1);
        break;
      case 'tasks':
        if (googleAccessToken) {
          setTasksCreateTrigger((n) => n + 1);
        }
        break;
      case 'memory':
        setMemoryModalOpen(true);
        break;
      case 'skills':
        setSkillModalOpen(true);
        break;
      case 'automations':
        setAutomationModalOpen(true);
        break;
      case 'soul':
        handleExportWorkspaceJson();
        break;
    }
  };

  const primaryActionLabel: Partial<Record<ActiveView, string>> = {
    workspace: 'New Mission',
    workflows: 'New Workflow',
    code: 'New Project',
    ci_autopilot: 'Trigger CI Run',
    sales: 'Add Lead',
    tasks: googleAccessToken ? 'Add Task' : undefined,
    automations: 'New Task',
    memory: 'Add Memory',
    skills: 'New Skill',
    soul: 'Export JSON',
  };

  const modelChip = formatCompactModelChip(llmConfig, localLlmStatus);

  const renderNavRow = (
    item: { id: ActiveView; label: string; icon: typeof MessageSquare },
    collapsed: boolean,
    nested = false,
  ) => {
    const Icon = item.icon;
    const isActive = activeView === item.id;
    return (
      <button
        key={item.id}
        type="button"
        title={collapsed ? item.label : undefined}
        aria-current={isActive ? 'page' : undefined}
        onClick={() => {
          setActiveView(item.id);
          setMobileNavOpen(false);
        }}
        className={`w-full flex items-center ${
          collapsed ? 'justify-center px-2 py-2' : nested ? 'gap-2.5 px-3 py-1.5 text-xs' : 'gap-2.5 px-3 py-1.5 text-[13px]'
        } rounded-lg transition-colors cursor-pointer ${
          isActive
            ? 'bg-zinc-200/80 dark:bg-white/[0.09] text-zinc-950 dark:text-white font-medium'
            : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/[0.05] hover:text-zinc-900 dark:hover:text-zinc-100 font-normal'
        }`}
      >
        <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
        {!collapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
        {!collapsed && item.id === 'workspace' && needsYouItems.length > 0 && (
          <span className="px-1.5 py-0.5 rounded-full text-xs font-semibold bg-amber-600 text-white shrink-0">
            {needsYouItems.length}
          </span>
        )}
      </button>
    );
  };

  const renderSidebar = (isMobileDrawer: boolean) => {
    const collapsed = !isMobileDrawer && sidebarCollapsed;
    return (
      <div className="flex flex-col h-full bg-[#F7F7F8] dark:bg-[#131316] border-r border-zinc-200/80 dark:border-zinc-800/80 select-none">
        {/* Brand Header with AI Studio-style Collapse Toggle */}
        <div
          className={`h-14 flex items-center ${
            collapsed ? 'justify-center px-2' : 'justify-between px-4'
          } shrink-0`}
        >
          {!collapsed && (
            <button
              type="button"
              onClick={() => {
                setActiveView('workspace');
                setMobileNavOpen(false);
              }}
              className="flex items-center gap-2.5 text-left cursor-pointer min-w-0"
            >
              {!emblemFailed ? (
                <img
                  src={EMBLEM_SRC}
                  alt="Kova emblem"
                  referrerPolicy="no-referrer"
                  onError={() => setEmblemFailed(true)}
                  className="w-6 h-6 rounded-md object-cover border border-zinc-200 dark:border-zinc-700 shrink-0"
                />
              ) : (
                <div className="w-6 h-6 rounded-md bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 flex items-center justify-center font-display font-bold text-xs shrink-0">
                  K
                </div>
              )}
              <span className="font-display text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 whitespace-nowrap truncate">
                {workspace.soul.agentName}
              </span>
            </button>
          )}

          {isMobileDrawer ? (
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation"
              className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 rounded-md cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-white/[0.06] rounded-md transition-colors cursor-pointer shrink-0"
            >
              {collapsed ? (
                <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
              ) : (
                <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          )}
        </div>

        {/* Scrollable Navigation + Recent Sessions */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2.5 py-1.5 space-y-4">
          <nav aria-label="Main navigation" className="space-y-4">
            {/* Core Studios */}
            <div className="space-y-0.5">
              {!collapsed && (
                <div className="px-3 pb-1 text-xs font-semibold text-zinc-400 dark:text-zinc-500 tracking-wide">
                  Studio
                </div>
              )}
              {(sidebarMode === 'focused'
                ? studioNavItems.filter(
                    (item) => CORE_FOCUSED_VIEWS.includes(item.id) || item.id === activeView,
                  )
                : studioNavItems
              ).map((item) => renderNavRow(item, collapsed))}
            </div>

            {/* Operations & Memory */}
            <div className="space-y-0.5">
              {!collapsed && (
                <div className="px-3 pb-1 text-xs font-semibold text-zinc-400 dark:text-zinc-500 tracking-wide">
                  Agent
                </div>
              )}
              {(sidebarMode === 'focused'
                ? systemNavItems.filter(
                    (item) => CORE_FOCUSED_VIEWS.includes(item.id) || item.id === activeView,
                  )
                : systemNavItems
              ).map((item) => renderNavRow(item, collapsed))}

              {(sidebarMode === 'full' || APP_MODULE_VIEWS.includes(activeView)) &&
                (!collapsed ? (
                  <div>
                    <button
                      type="button"
                      aria-expanded={appsDrawerOpen}
                      onClick={() => setAppsDrawerOpen((open) => !open)}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-[13px] rounded-lg transition-colors cursor-pointer ${
                        APP_MODULE_VIEWS.includes(activeView)
                          ? 'text-zinc-950 dark:text-white font-medium'
                          : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/[0.05] hover:text-zinc-900 dark:hover:text-zinc-100 font-normal'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Layers className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span className="truncate">Apps</span>
                      </span>
                      {appsDrawerOpen ? (
                        <ChevronDown className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
                      )}
                    </button>
                    {appsDrawerOpen && (
                      <div className="mt-0.5 pl-3 space-y-0.5">
                        {moduleNavItems.map((item) => renderNavRow(item, false, true))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="pt-1 border-t border-zinc-200/70 dark:border-zinc-800/70 space-y-0.5">
                    {moduleNavItems.map((item) => renderNavRow(item, true))}
                  </div>
                ))}

              {!collapsed && (
                <button
                  type="button"
                  onClick={() => setSidebarMode((m) => (m === 'focused' ? 'full' : 'focused'))}
                  aria-pressed={sidebarMode === 'focused'}
                  className="mt-1 w-full flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/[0.04] rounded-lg transition-colors cursor-pointer"
                >
                  <span>
                    {sidebarMode === 'focused' ? 'Show all 15 tools' : 'Focus mode'}
                  </span>
                </button>
              )}
            </div>
          </nav>

          {/* Recent Sessions (only shown when expanded) */}
          {!collapsed && (
            <div className="pt-2.5 pb-2 border-t border-zinc-200/70 dark:border-zinc-800/70">
              <div className="flex items-center justify-between px-3 mb-1.5">
                <span className="text-xs font-semibold text-zinc-400 dark:text-zinc-500 tracking-wide">
                  Recent
                </span>
                <button
                  type="button"
                  onClick={() => {
                    createSession('New Autonomous Mission');
                    setActiveArtifactId(null);
                    setActiveView('workspace');
                    setMobileNavOpen(false);
                  }}
                  aria-label="Start new session"
                  className="p-1 text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-white/[0.06] rounded transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
              <div className="space-y-0.5">
                {workspace.sessions.slice(0, 6).map((sess) => {
                  const isSelected = activeView === 'workspace' && sess.id === activeSession?.id;
                  return (
                    <div
                      key={sess.id}
                      className={`group flex items-center justify-between gap-1 rounded-lg px-3 py-1.5 transition-colors ${
                        isSelected
                          ? 'bg-zinc-200/70 dark:bg-white/[0.07] text-zinc-950 dark:text-white'
                          : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/[0.04] hover:text-zinc-900 dark:hover:text-zinc-200'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSessionId(sess.id);
                          setActiveArtifactId(null);
                          setActiveView('workspace');
                          setMobileNavOpen(false);
                        }}
                        className="flex-1 min-w-0 text-left text-xs truncate cursor-pointer"
                      >
                        {sess.title}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteSession(sess.id)}
                        aria-label={`Delete session ${sess.title}`}
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 text-zinc-400 hover:text-red-600 dark:hover:text-red-400 rounded transition-opacity cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Quiet AI-Studio-style Compact Footer */}
        <div className="relative p-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] border-t border-zinc-200/80 dark:border-zinc-800/80 bg-[#F7F7F8] dark:bg-[#131316] shadow-[0_-6px_16px_-12px_rgba(0,0,0,0.18)] space-y-1.5 shrink-0">
          {authDomainIssue ? (
            !collapsed && (
              <div className="p-2 rounded-lg border border-amber-300 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold leading-snug">
                    Authorize <code className="font-mono">{authDomainIssue.hostname}</code>
                  </span>
                  <button
                    type="button"
                    onClick={clearSyncNotice}
                    aria-label="Dismiss domain notice"
                    className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  {authDomainIssue.consoleUrl && (
                    <a
                      href={authDomainIssue.consoleUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                    >
                      Firebase Console
                    </a>
                  )}
                  {authDomainIssue.hostname && (
                    <button
                      type="button"
                      onClick={() => void navigator.clipboard.writeText(authDomainIssue.hostname!)}
                      className="underline cursor-pointer"
                    >
                      Copy domain
                    </button>
                  )}
                </div>
              </div>
            )
          ) : (
            syncNotice &&
            !collapsed && (
              <div className="flex items-start justify-between gap-2 px-2 py-1 text-xs text-amber-700 dark:text-amber-300 leading-snug">
                <span>{syncNotice}</span>
                <button
                  type="button"
                  onClick={clearSyncNotice}
                  aria-label="Dismiss notice"
                  className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                </button>
              </div>
            )
          )}

          {/* Quiet Model Status Row */}
          <button
            type="button"
            onClick={() => {
              setModelHubOpen(true);
              setMobileNavOpen(false);
            }}
            title={`Configure Cloud or Local LLM engine (${
              llmConfig.engine === 'cloud_open'
                ? llmConfig.cloudModel || llmConfig.openrouterModel || llmConfig.cloudProvider
                : llmConfig.engine === 'local_llm'
                  ? llmConfig.model
                  : 'Gemini 4 Cloud'
            })`}
            className={`w-full flex items-center ${
              collapsed ? 'justify-center px-2 py-1.5' : 'justify-between gap-2 px-2.5 py-1.5'
            } text-xs rounded-lg text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/60 dark:hover:bg-white/[0.06] transition-colors cursor-pointer`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Cpu className="w-3.5 h-3.5 shrink-0 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
              {!collapsed && <span className="truncate font-medium">{modelChip.label}</span>}
            </span>
            {!collapsed && modelChip.tone === 'warn' && (
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" aria-hidden="true" />
            )}
            {!collapsed && modelChip.tone === 'ready' && (
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
            )}
          </button>

          {/* Compact Utility Icon Bar (Theme, Desktop App, Docs/Legal Menu) */}
          <div
            ref={resourcesRef}
            className={`relative flex items-center ${
              collapsed ? 'flex-col gap-1' : 'justify-between px-1'
            }`}
          >
            <div className={`flex items-center ${collapsed ? 'flex-col gap-1' : 'gap-0.5'}`}>
              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                aria-label={darkMode ? 'Switch to light appearance' : 'Switch to dark appearance'}
                title={darkMode ? 'Light Appearance' : 'Dark Appearance'}
                className="p-2 rounded-lg text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                {darkMode ? (
                  <Sun className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Moon className="w-4 h-4" aria-hidden="true" />
                )}
              </button>

              {!isPwaInstalled && (
                <button
                  type="button"
                  onClick={() => {
                    setWindowsDesktopOpen(true);
                    setMobileNavOpen(false);
                  }}
                  aria-label="Get Windows Desktop App"
                  title="Get Windows Desktop App & Local Bridge"
                  className="p-2 rounded-lg text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <Laptop className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>

            {!collapsed && (
              <button
                type="button"
                onClick={() => setResourcesOpen((o) => !o)}
                aria-label="Docs, pricing, and legal"
                aria-expanded={resourcesOpen}
                title="Docs & Legal"
                className="p-2 rounded-lg text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
              </button>
            )}

            {resourcesOpen && (
              <div
                role="menu"
                aria-label="Resources and legal"
                className="absolute bottom-full left-0 mb-2 z-50 w-44 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#1C1C21] shadow-lg p-1.5 text-xs"
              >
                <a
                  href="/overview"
                  className="block px-2.5 py-1.5 rounded-lg text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
                >
                  Overview
                </a>
                <a
                  href="/docs"
                  className="block px-2.5 py-1.5 rounded-lg text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
                >
                  Documentation
                </a>
                <a
                  href="/pricing"
                  className="block px-2.5 py-1.5 rounded-lg text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
                >
                  Pricing
                </a>
                <div className="my-1 border-t border-zinc-100 dark:border-zinc-800" />
                <a
                  href="/privacy"
                  className="block px-2.5 py-1.5 rounded-lg text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
                >
                  Privacy Policy
                </a>
                <a
                  href="/terms"
                  className="block px-2.5 py-1.5 rounded-lg text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
                >
                  Terms of Service
                </a>
              </div>
            )}
          </div>

          {/* Account Footer Row */}
          {user ? (
            <div
              className={`flex items-center ${
                collapsed ? 'justify-center' : 'justify-between gap-2 px-2 py-1'
              } rounded-lg`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-6 h-6 rounded-full bg-zinc-900 dark:bg-zinc-700 text-white text-xs font-semibold flex items-center justify-center shrink-0">
                  {(user.displayName || user.email || 'K').charAt(0).toUpperCase()}
                </div>
                {!collapsed && (
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                      {user.displayName || user.email}
                    </div>
                    <div className="flex items-center gap-1 text-xs text-zinc-500 dark:text-zinc-400">
                      <Cloud className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                      <span>{cloudSynced ? 'Synced' : 'Syncing…'}</span>
                    </div>
                  </div>
                )}
              </div>
              {!collapsed && (
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  aria-label="Sign out"
                  className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-white/[0.06] rounded-md cursor-pointer shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          ) : collapsed ? (
            <button
              type="button"
              onClick={() => void handleSignIn()}
              title="Sign in with Google"
              aria-label="Sign in with Google"
              className="w-full flex items-center justify-center p-2 rounded-lg text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/60 dark:hover:bg-white/[0.06] cursor-pointer"
            >
              <Cloud className="w-4 h-4" aria-hidden="true" />
            </button>
          ) : activeView === 'tasks' ? (
            <div className="px-2 py-1.5 text-xs text-zinc-500 dark:text-zinc-400">
              Google account not connected
            </div>
          ) : (
            <GoogleSignInButton
              compact
              label="Sign in with Google"
              onClick={() => void handleSignIn()}
            />
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="h-dvh overflow-hidden flex bg-[#FAFAFA] dark:bg-[#111114] text-zinc-900 dark:text-zinc-100">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 h-full transition-[width] duration-150 ${
          sidebarCollapsed ? 'w-[60px]' : 'w-60'
        }`}
      >
        {renderSidebar(false)}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="w-[272px] max-w-[85vw] h-full shadow-2xl">{renderSidebar(true)}</div>
          <button
            type="button"
            aria-label="Close navigation backdrop"
            onClick={() => setMobileNavOpen(false)}
            className="flex-1 bg-black/45 backdrop-blur-[1px] cursor-pointer"
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Clean Minimal Studio Header */}
        <header className="h-14 shrink-0 flex items-center justify-between gap-4 px-4 sm:px-6 bg-[#FAFAFA] dark:bg-[#111114] border-b border-zinc-200/70 dark:border-zinc-800/70">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-1 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/60 dark:hover:bg-white/[0.06] rounded-lg cursor-pointer"
            >
              <Menu className="w-4 h-4" aria-hidden="true" />
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-display font-medium text-zinc-900 dark:text-zinc-100 truncate">
                {breadcrumbLabel[activeView]}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <ConnectionStatusBadge
              serverReachable={serverReachable}
              isLocalLlm={llmConfig.engine === 'local_llm'}
            />

            {primaryActionLabel[activeView] && (
              <button
                type="button"
                onClick={handlePrimaryHeaderAction}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {activeView === 'soul' ? (
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {primaryActionLabel[activeView]}
              </button>
            )}
          </div>
        </header>

        {/* Active View Viewport */}
        <main className="flex-1 min-h-0">
          <ErrorBoundary resetKey={activeView} compact viewLabel={breadcrumbLabel[activeView]}>
            <Suspense fallback={<ViewLoadingFallback label={breadcrumbLabel[activeView]} />}>
          {activeView === 'workspace' && activeSession && (
            <WorkspaceView
              session={activeSession}
              messages={activeMessages}
              artifacts={workspace.artifacts}
              activeArtifactId={activeArtifactId}
              onSelectArtifact={setActiveArtifactId}
              onOpenArtifactInCodeStudio={(artifact) => {
                setCodeImportedArtifact(artifact);
                setActiveView('code');
              }}
              skills={workspace.skills}
              memories={workspace.memories}
              defaultThinkingLevel={workspace.soul.defaultThinkingLevel}
              defaultWebSearch={workspace.soul.enableWebSearch}
              isRunning={isRunningAgent}
              streamingReply={
                streamingReply && streamingReply.sessionId === activeSession.id
                  ? streamingReply
                  : null
              }
              liveActivity={
                liveActivity && liveActivity.sessionId === activeSession.id
                  ? liveActivity
                  : null
              }
              onStopMission={stopAgentMission}
              error={agentError}
              onClearError={() => setAgentError(null)}
              onApplyHarnessEvolution={applyHarnessEvolution}
              llmConfig={llmConfig}
              localLlmStatus={localLlmStatus}
              onOpenModelHub={() => setModelHubOpen(true)}
              onSwitchToCloud={handleSwitchToCloud}
              onCompactSession={(focus) => compactSessionHistory(activeSession.id, focus)}
              needsYouItems={needsYouItems}
              resolvedApprovals={resolvedApprovals}
              onSelectSession={(sid) => setActiveSessionId(sid)}
              onResolveApproval={resolvePendingApproval}
              onSendPrompt={({
                prompt,
                thinkingLevel,
                enableWebSearch,
                webSearchMode,
                referenceUrls,
                attachments,
                executionMode,
                approvedActionIds,
              }) =>
                runAgentMission({
                  prompt,
                  sessionId: activeSession.id,
                  thinkingLevel,
                  enableWebSearch,
                  webSearchMode,
                  referenceUrls,
                  attachments,
                  executionMode,
                  approvedActionIds,
                })
              }
            />
          )}

          {activeView === 'workflows' && (
            <WorkflowStudioView
              llmConfig={llmConfig}
              localLlmAuthToken={getLocalAuthToken() || undefined}
              externalCreateTrigger={workflowCreateTrigger}
              onOpenModelHub={() => setModelHubOpen(true)}
            />
          )}

          {activeView === 'code' && (
            <CodeStudioView
              defaultThinkingLevel={workspace.soul.defaultThinkingLevel}
              llmConfig={llmConfig}
              localLlmStatus={localLlmStatus}
              onOpenModelHub={() => setModelHubOpen(true)}
              onSwitchToCloud={handleSwitchToCloud}
              externalCreateTrigger={codeCreateTrigger}
              importedArtifact={codeImportedArtifact}
              onClearImportedArtifact={() => setCodeImportedArtifact(null)}
              selectedProjectId={selectedCodeProjectId}
              onClearSelectedProject={() => setSelectedCodeProjectId(null)}
            />
          )}

          {activeView === 'ci_autopilot' && (
            <CiAutopilotView
              llmConfig={llmConfig}
              localLlmStatus={localLlmStatus}
              userId={user?.uid}
              userEmail={user?.email ?? undefined}
              externalTriggerCount={ciTriggerCount}
              onOpenModelHub={() => setModelHubOpen(true)}
            />
          )}

          {activeView === 'terminal' && (
            <TerminalView
              llmConfig={llmConfig}
              localLlmStatus={localLlmStatus}
              onUpdateLlmConfig={(next) => setLlmConfig(next)}
              onOpenModelHub={() => setModelHubOpen(true)}
              soul={workspace.soul}
              memories={workspace.memories}
              skills={workspace.skills}
              automations={workspace.automations}
              sessions={workspace.sessions}
              onAddMemory={addMemory}
              clearTrigger={terminalClearTrigger}
            />
          )}

          {activeView === 'sales' && (
            <SalesAgentView
              llmConfig={llmConfig}
              googleAccessToken={googleAccessToken}
              userId={user?.uid}
              userEmail={user?.email ?? undefined}
              authDomainIssue={authDomainIssue}
              onRequestGoogleSignIn={handleSignIn}
              onClearGoogleToken={clearGoogleAccessToken}
              externalNewLeadTrigger={salesCreateTrigger}
              onAddFollowUpAutomation={addAutomation}
              onSendToWorkspace={handleLaunchContextMission}
            />
          )}

          {activeView === 'minis' && (
            <MinisView
              minis={workspace.minis}
              onAddMini={addMini}
              onUpdateMini={updateMini}
              onTogglePin={toggleMiniPin}
              onDeleteMini={deleteMini}
              externalCreateTrigger={sparksCreateTrigger}
            />
          )}

          {activeView === 'monitor' && (
            <MonitorView
              googleAccessToken={googleAccessToken}
              onRequestGoogleSignIn={handleSignIn}
              onClearGoogleToken={clearGoogleAccessToken}
              onSendToWorkspace={handleLaunchContextMission}
            />
          )}

          {activeView === 'creative' && <CreativeStudioView />}

          {activeView === 'decisions' && <DecisionModelView />}

          {activeView === 'tasks' && (
            <GoogleWorkspaceView
              googleAccessToken={googleAccessToken}
              onRequestGoogleSignIn={handleSignIn}
              onClearGoogleToken={clearGoogleAccessToken}
              onPrioritizeInWorkspace={handleLaunchContextMission}
              externalCreateTrigger={tasksCreateTrigger}
            />
          )}

          {activeView === 'memory' && (
            <MemoryVaultView
              memories={workspace.memories}
              onAddMemory={addMemory}
              onUpdateMemory={updateMemory}
              onDeleteMemory={deleteMemory}
              externalModalOpen={memoryModalOpen}
              onCloseExternalModal={() => setMemoryModalOpen(false)}
            />
          )}

          {activeView === 'skills' && (
            <SkillsRegistryView
              skills={workspace.skills}
              onAddSkill={addSkill}
              onUpdateSkill={updateSkill}
              onToggleSkill={toggleSkill}
              onDeleteSkill={deleteSkill}
              externalModalOpen={skillModalOpen}
              onCloseExternalModal={() => setSkillModalOpen(false)}
            />
          )}

          {activeView === 'automations' && (
            <AutomationsView
              automations={workspace.automations}
              runLogs={workspace.scheduledRunLogs}
              runningAutomationId={runningAutomationId}
              onAddAutomation={addAutomation}
              onToggleStatus={toggleAutomationStatus}
              onToggleAutoRun={toggleAutomationAutoRun}
              onDeleteAutomation={deleteAutomation}
              onRunNow={runAutomationNow}
              onRunDueNow={runDueAutomationsNow}
              onOpenSession={(sessionId) => {
                setActiveSessionId(sessionId);
                setActiveView('workspace');
              }}
              onOpenCodeProject={(projectId) => {
                setSelectedCodeProjectId(projectId);
                setActiveView('code');
              }}
              externalModalOpen={automationModalOpen}
              onCloseExternalModal={() => setAutomationModalOpen(false)}
            />
          )}

          {activeView === 'soul' && (
            <SoulConfigView
              soul={workspace.soul}
              llmConfig={llmConfig}
              approvalPolicy={approvalPolicy}
              approvalAuditLog={approvalAuditLog}
              onUpdateApprovalPolicy={updateApprovalPolicy}
              onRevokeApprovalRule={revokeApprovalRule}
              onResetApprovalPolicy={resetApprovalPolicy}
              onOpenModelHub={() => setModelHubOpen(true)}
              onOpenGoogleWorkspace={() => setActiveView('tasks')}
              onOpenWindowsDesktop={() => setWindowsDesktopOpen(true)}
              onSaveSoul={updateSoul}
              onExportWorkspaceJson={handleExportWorkspaceJson}
            />
          )}
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>

      {modelHubOpen && (
        <Suspense fallback={null}>
          <LocalLlmModal
            open={modelHubOpen}
            config={llmConfig}
            onClose={() => setModelHubOpen(false)}
            onSaveConfig={(next) => setLlmConfig(next)}
          />
        </Suspense>
      )}

      {windowsDesktopOpen && (
        <Suspense fallback={null}>
          <WindowsDesktopModal
            open={windowsDesktopOpen}
            onClose={() => setWindowsDesktopOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';
  const callRoomMatch = pathname.match(/^\/call\/([a-zA-Z0-9_-]{6,64})\/?$/);

  if (callRoomMatch) {
    return (
      <ErrorBoundary>
        <Suspense fallback={<ViewLoadingFallback label="Voice Call Room" />}>
          <PublicVoiceCallRoom roomId={callRoomMatch[1]} />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (/^\/ci-autopilot(\/|$)/.test(pathname)) {
    return (
      <ErrorBoundary>
        <Suspense fallback={<ViewLoadingFallback label="CI Autopilot" />}>
          <CiAutopilotStandaloneApp />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <KovaAppShell />
    </ErrorBoundary>
  );
}
