import { useEffect, useRef, useState } from 'react';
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
  Palette,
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
import { AutomationsView } from './components/AutomationsView';
import { CiAutopilotStandaloneApp } from './components/CiAutopilotStandaloneApp';
import { CiAutopilotView } from './components/CiAutopilotView';
import { CodeStudioView } from './components/CodeStudioView';
import { CreativeStudioView } from './components/CreativeStudioView';
import { DecisionModelView } from './components/DecisionModelView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { GoogleWorkspaceView } from './components/GoogleWorkspaceView';
import { LocalLlmModal } from './components/LocalLlmModal';
import { MemoryVaultView } from './components/MemoryVaultView';
import { MinisView } from './components/MinisView';
import { MonitorView } from './components/MonitorView';
import { PublicVoiceCallRoom } from './components/PublicVoiceCallRoom';
import { SalesAgentView } from './components/SalesAgentView';
import { SkillsRegistryView } from './components/SkillsRegistryView';
import { SoulConfigView } from './components/SoulConfigView';
import { TerminalView } from './components/TerminalView';
import { ConnectionStatusBadge, WindowsDesktopModal } from './components/WindowsDesktopModal';
import { WorkflowStudioView } from './components/WorkflowStudioView';
import { WorkspaceView } from './components/WorkspaceView';
import { useKovaWorkspace } from './hooks/useKovaWorkspace';
import { usePWAInstall, useServerHealthStatus } from './hooks/usePWAInstall';
import { buildWorkspaceExportBundle } from './lib/agentEngine';
import { getLocalAuthToken, loadLlmRuntimeConfig, saveLlmRuntimeConfig } from './lib/llmConfigStore';
import { formatActiveModelBadge, selectBestInstalledModel } from './lib/localLlm';
import { discoverLocalModels, warmUpOllamaModel } from './lib/localLlmClient';
import type { AgentArtifact, LlmRuntimeConfig, WorkspaceView as ActiveView } from './lib/types';

const EMBLEM_SRC = '/src/assets/images/agent_kova_logo_1796987745146.jpg';
const THEME_STORAGE_KEY = 'kova_theme_v1';
const APP_MODULE_VIEWS: ActiveView[] = ['minis', 'monitor', 'creative', 'decisions'];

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

  const coreNavItems: Array<{
    id: ActiveView;
    label: string;
    icon: typeof MessageSquare;
    count?: number;
  }> = [
    { id: 'workspace', label: 'Workspace', icon: MessageSquare, count: workspace.sessions.length },
    { id: 'workflows', label: 'Workflow Studio', icon: GitBranch },
    { id: 'sales', label: 'Sales Agent', icon: Briefcase },
    { id: 'code', label: 'Code Studio', icon: Code2 },
    { id: 'ci_autopilot', label: 'CI Autopilot', icon: ShieldCheck },
    { id: 'terminal', label: 'Terminal', icon: Terminal },
    { id: 'tasks', label: 'Google Workspace', icon: CheckSquare },
    { id: 'automations', label: 'Scheduled Tasks', icon: Clock, count: workspace.automations.length },
    { id: 'memory', label: 'Memory Vault', icon: Brain, count: workspace.memories.length },
    { id: 'skills', label: 'Skills', icon: Wrench, count: workspace.skills.length },
    { id: 'soul', label: 'Soul & Config', icon: SlidersHorizontal },
  ];

  const moduleNavItems: Array<{
    id: ActiveView;
    label: string;
    icon: typeof MessageSquare;
    count?: number;
  }> = [
    { id: 'minis', label: 'Sparks', icon: Sparkles, count: workspace.minis.length },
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
      case 'monitor':
      case 'creative':
      case 'decisions':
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
      case 'terminal':
        setTerminalClearTrigger((n) => n + 1);
        break;
      case 'sales':
        setSalesCreateTrigger((n) => n + 1);
        break;
      case 'minis':
        setSparksCreateTrigger((n) => n + 1);
        break;
      case 'tasks':
        if (!googleAccessToken) {
          void handleSignIn();
        } else {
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

  const primaryActionLabel: Record<ActiveView, string> = {
    workspace: 'New Mission',
    workflows: 'New Workflow',
    code: 'New Project',
    ci_autopilot: 'Trigger CI Run',
    terminal: 'Clear Terminal',
    sales: 'Add Website Lead',
    minis: 'New Spark',
    monitor: 'New Mission',
    creative: 'New Mission',
    decisions: 'New Mission',
    tasks: googleAccessToken ? 'Add Task' : 'Connect Google',
    automations: 'New Scheduled Task',
    memory: 'Add Memory',
    skills: 'New Skill',
    soul: 'Export JSON',
  };

  const SidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-[#111827] border-r border-slate-200 dark:border-slate-800">
      {/* Brand Header (Single-line clean lockup) */}
      <div className="h-14 flex items-center justify-between px-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <button
          type="button"
          onClick={() => {
            setActiveView('workspace');
            setMobileNavOpen(false);
          }}
          className="flex items-center gap-2.5 text-left cursor-pointer"
        >
          {!emblemFailed ? (
            <img
              src={EMBLEM_SRC}
              alt="Kova emblem"
              referrerPolicy="no-referrer"
              onError={() => setEmblemFailed(true)}
              className="w-7 h-7 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
            />
          ) : (
            <div className="w-7 h-7 rounded-lg bg-slate-900 dark:bg-[#1D4ED8] text-white flex items-center justify-center font-display font-bold text-sm shrink-0">
              K
            </div>
          )}
          <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            {workspace.soul.agentName}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close navigation"
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded-md cursor-pointer"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Primary Navigation */}
      <nav aria-label="Main navigation" className="px-3 py-3 space-y-0.5 shrink-0 max-h-[56%] overflow-y-auto">
        {coreNavItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              onClick={() => {
                setActiveView(item.id);
                setMobileNavOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm rounded-lg transition-colors cursor-pointer ${
                isActive
                  ? 'bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#3B82F6]/15 dark:text-[#93C5FD] font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100 font-medium'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </span>
              {typeof item.count === 'number' && (
                <span className="text-xs font-mono tabular-nums text-slate-400 dark:text-slate-500">
                  {item.count}
                </span>
              )}
            </button>
          );
        })}

        <div className="pt-1.5 mt-1.5 border-t border-slate-100 dark:border-slate-800/80">
          <button
            type="button"
            aria-expanded={appsDrawerOpen}
            onClick={() => setAppsDrawerOpen((open) => !open)}
            className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm rounded-lg transition-colors cursor-pointer ${
              APP_MODULE_VIEWS.includes(activeView)
                ? 'text-[#1D4ED8] dark:text-[#93C5FD] font-semibold'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100 font-medium'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Layers className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Apps &amp; Modules</span>
            </span>
            <span className="flex items-center gap-1.5 shrink-0">
              <span className="text-xs font-mono tabular-nums text-slate-400 dark:text-slate-500">
                {moduleNavItems.length}
              </span>
              {appsDrawerOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              )}
            </span>
          </button>

          {appsDrawerOpen && (
            <div className="mt-0.5 pl-3 space-y-0.5">
              {moduleNavItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => {
                      setActiveView(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-xs rounded-lg transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#3B82F6]/15 dark:text-[#93C5FD] font-semibold'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100 font-medium'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {typeof item.count === 'number' && (
                      <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </nav>

      {/* Recent Sessions */}
      <div className="flex-1 min-h-0 flex flex-col border-t border-slate-200 dark:border-slate-800 px-3 py-3">
        <div className="flex items-center justify-between px-2 mb-2">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Recent Sessions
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
            className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-0.5">
          {workspace.sessions.map((sess) => {
            const isSelected = activeView === 'workspace' && sess.id === activeSession?.id;
            return (
              <div
                key={sess.id}
                className={`group flex items-center justify-between gap-1 rounded-lg px-2.5 py-1.5 transition-colors ${
                  isSelected
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveSessionId(sess.id);
                    setActiveView('workspace');
                    setMobileNavOpen(false);
                  }}
                  className="flex-1 min-w-0 text-left text-xs font-medium truncate cursor-pointer py-0.5"
                >
                  {sess.title}
                </button>
                <button
                  type="button"
                  onClick={() => deleteSession(sess.id)}
                  aria-label={`Delete session ${sess.title}`}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded transition-opacity cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Footer: Cloud Sync & Theme Switch */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
        {authDomainIssue ? (
          <div className="p-2.5 rounded-lg border border-amber-300 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/40 text-[11px] text-amber-900 dark:text-amber-200 space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <span className="font-semibold leading-snug">
                Authorize <code className="font-mono">{authDomainIssue.hostname}</code> for Google Sign-In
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
            <p className="leading-snug text-amber-800 dark:text-amber-300">
              In Firebase Console → Authentication → Settings → Authorized domains, add{' '}
              <code className="font-mono">{authDomainIssue.hostname}</code>.
            </p>
            <div className="flex items-center gap-2 pt-0.5">
              {authDomainIssue.consoleUrl && (
                <a
                  href={authDomainIssue.consoleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-[#1D4ED8] dark:text-[#93C5FD] hover:underline"
                >
                  Open Firebase Settings
                </a>
              )}
              {authDomainIssue.hostname && (
                <button
                  type="button"
                  onClick={() => void navigator.clipboard.writeText(authDomainIssue.hostname!)}
                  className="font-medium text-amber-900 dark:text-amber-200 underline cursor-pointer"
                >
                  Copy domain
                </button>
              )}
            </div>
          </div>
        ) : (
          syncNotice && (
            <div className="flex items-start justify-between gap-2 px-2 py-1 text-[11px] text-amber-700 dark:text-amber-300 leading-snug">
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

        {user ? (
          <div className="flex items-center justify-between gap-2 px-2 py-1.5">
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                {user.displayName || user.email}
              </div>
              <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                <Cloud className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>{cloudSynced ? 'Cloud Sync active' : 'Syncing…'}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              aria-label="Sign out"
              className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md cursor-pointer shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <GoogleSignInButton
            compact
            label="Sign in with Google"
            onClick={() => void handleSignIn()}
          />
        )}

        <button
          type="button"
          onClick={() => {
            setModelHubOpen(true);
            setMobileNavOpen(false);
          }}
          className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
            llmConfig.engine === 'local_llm'
              ? localLlmStatus === 'offline' || localLlmStatus === 'no_models'
                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800'
                : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/80'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <span className="truncate">
            {llmConfig.engine === 'local_llm' && localLlmStatus === 'no_models'
              ? `${llmConfig.provider === 'ollama' ? 'Ollama' : 'Local'} · Pull a model`
              : formatActiveModelBadge(llmConfig)}
            {llmConfig.engine === 'local_llm' && localLlmStatus === 'offline' ? ' · Offline' : ''}
          </span>
          <Cpu className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </button>

        {!isPwaInstalled && (
          <button
            type="button"
            onClick={() => {
              setWindowsDesktopOpen(true);
              setMobileNavOpen(false);
            }}
            className="w-full flex items-center justify-between px-3 py-1.5 text-xs font-medium text-[#1D4ED8] dark:text-[#93C5FD] bg-[#1D4ED8]/5 hover:bg-[#1D4ED8]/10 dark:bg-[#3B82F6]/10 dark:hover:bg-[#3B82F6]/20 rounded-lg transition-colors cursor-pointer"
          >
            <span>Get Windows Desktop App</span>
            <Laptop className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          onClick={() => setDarkMode((d) => !d)}
          className="w-full flex items-center justify-between px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
        >
          <span>{darkMode ? 'Light Appearance' : 'Dark Appearance'}</span>
          {darkMode ? (
            <Sun className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <Moon className="w-3.5 h-3.5" aria-hidden="true" />
          )}
        </button>

        <nav
          aria-label="Resources and legal"
          className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-2 pt-1.5 border-t border-slate-100 dark:border-slate-800/70 text-[11px]"
        >
          <a
            href="/overview"
            className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:underline underline-offset-2"
          >
            Overview
          </a>
          <a
            href="/docs"
            className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:underline underline-offset-2"
          >
            Docs
          </a>
          <a
            href="/pricing"
            className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:underline underline-offset-2"
          >
            Pricing
          </a>
          <a
            href="/privacy"
            className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:underline underline-offset-2"
          >
            Privacy
          </a>
          <a
            href="/terms"
            className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:underline underline-offset-2"
          >
            Terms
          </a>
        </nav>
      </div>
    </div>
  );

  return (
    <div className="h-screen overflow-hidden flex bg-[#F8F9FA] dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 h-full">{SidebarContent}</aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="w-72 max-w-[85vw] h-full">{SidebarContent}</div>
          <button
            type="button"
            aria-label="Close navigation backdrop"
            onClick={() => setMobileNavOpen(false)}
            className="flex-1 bg-black/40 cursor-pointer"
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Clean Contextual Top Bar */}
        <header className="h-14 shrink-0 flex items-center justify-between gap-4 px-4 sm:px-6 bg-white dark:bg-[#111827] border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              <Menu className="w-4 h-4" aria-hidden="true" />
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-display font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">
                {workspace.soul.agentName}
              </span>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                /
              </span>
              <span className="font-display font-semibold text-slate-900 dark:text-slate-100 truncate">
                {breadcrumbLabel[activeView]}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <ConnectionStatusBadge
              serverReachable={serverReachable}
              isLocalLlm={llmConfig.engine === 'local_llm'}
            />

            {!user && (
              <button
                type="button"
                onClick={() => void handleSignIn()}
                title="Local demo workspace active — sign in with Google to enable cloud sync"
                className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:border-slate-300 dark:hover:border-slate-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" aria-hidden="true" />
                <span>Demo Mode</span>
              </button>
            )}

            <button
              type="button"
              onClick={handlePrimaryHeaderAction}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {activeView === 'soul' ? (
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
              ) : activeView === 'terminal' ? (
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {primaryActionLabel[activeView]}
            </button>
          </div>
        </header>

        {/* Active View Viewport */}
        <main className="flex-1 min-h-0">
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
              onOpenModelHub={() => setModelHubOpen(true)}
              onOpenWindowsDesktop={() => setWindowsDesktopOpen(true)}
              onSaveSoul={updateSoul}
              onExportWorkspaceJson={handleExportWorkspaceJson}
            />
          )}
        </main>
      </div>

      <LocalLlmModal
        open={modelHubOpen}
        config={llmConfig}
        onClose={() => setModelHubOpen(false)}
        onSaveConfig={(next) => setLlmConfig(next)}
      />

      <WindowsDesktopModal
        open={windowsDesktopOpen}
        onClose={() => setWindowsDesktopOpen(false)}
      />
    </div>
  );
}

export default function App() {
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';
  const callRoomMatch = pathname.match(/^\/call\/([a-zA-Z0-9_-]{6,64})\/?$/);

  if (callRoomMatch) {
    return (
      <ErrorBoundary>
        <PublicVoiceCallRoom roomId={callRoomMatch[1]} />
      </ErrorBoundary>
    );
  }

  if (/^\/ci-autopilot(\/|$)/.test(pathname)) {
    return (
      <ErrorBoundary>
        <CiAutopilotStandaloneApp />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <KovaAppShell />
    </ErrorBoundary>
  );
}
