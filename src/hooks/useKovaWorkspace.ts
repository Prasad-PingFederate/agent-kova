import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  auth,
  clearGoogleAccessToken,
  deleteAutomationFromCloud,
  deleteMemoryFromCloud,
  deleteSkillFromCloud,
  formatFirebaseAuthError,
  getGoogleAccessToken,
  loadUserCloudWorkspace,
  recordAutomationRunToCloud,
  saveArtifactToCloud,
  saveAutomationToCloud,
  saveMemoryToCloud,
  saveMessageToCloud,
  saveSessionToCloud,
  saveSkillToCloud,
  saveSoulToCloud,
  signInWithGoogle,
  signOutUser,
  subscribeGoogleAccessToken,
  type FormattedAuthError,
} from '../lib/firebase';
import {
  DEFAULT_APPROVAL_POLICY,
} from '../lib/agentGuardrails';
import {
  appendApprovalAuditEntry,
  loadApprovalAuditLog,
  loadApprovalPolicy,
  loadResolvedApprovals,
  sanitizeApprovalPolicy,
  saveApprovalPolicy,
  saveResolvedApprovals,
} from '../lib/approvalPolicyStore';
import {
  defaultScheduleLabel,
  generateEntityId,
  slugifySkillName,
  validateAutomationInput,
  validateMemoryInput,
  validateSkillInput,
} from '../lib/agentEngine';
import { computeNextRunIso, validateMiniInput } from '../lib/miniSandbox';
import { auditProjectDefects, buildDefectFixPrompt } from '../lib/codeAnalyzer';
import { loadStoredCodeProjects, saveStoredCodeProjects } from '../lib/codeProjectStore';
import {
  buildDeterministicCompactionSummary,
  compactMessageHistory,
} from '../lib/contextCompactor';
import {
  getCloudOpenSessionKey,
  getLocalAuthToken,
  loadLlmRuntimeConfig,
} from '../lib/llmConfigStore';
import {
  applyLiveEvent,
  createInitialLiveActivity,
  readNdjsonAgentStream,
  type LiveActivityState,
} from '../lib/liveActivity';
import {
  DEFAULT_ATTACHMENT_ONLY_PROMPT,
  sanitizeChatAttachments,
  toAttachmentRefs,
} from '../lib/chatAttachments';
import { runCloudOpenCompaction, runCloudOpenWorkspaceChat } from '../lib/cloudOpenClient';
import { runLocalCompaction, runLocalWorkspaceChat } from '../lib/localLlmClient';
import { createInitialWorkspace, type WorkspaceSnapshot } from '../lib/seedData';
import type {
  AgentArtifact,
  AgentMessage,
  AgentRunResponse,
  AgentSession,
  AgentSkill,
  AgentSoul,
  ApprovalAuditEntry,
  ApprovalGrantScope,
  ApprovalPolicyConfig,
  ApprovalResolutionStatus,
  AutomationCadence,
  AutomationJob,
  ChatAttachment,
  CodeAgentResponse,
  CodeVerifyResult,
  CompactionResponse,
  ExecutionMode,
  HarnessEvolutionProposal,
  KovaMini,
  MemoryCategory,
  MemoryItem,
  MiniCategory,
  PendingApprovalAction,
  ScheduledRunLog,
  SessionSearchIndexItem,
  SkillCategory,
  ThinkingDepth,
  WebSearchMode,
} from '../lib/types';

const LOCAL_STORAGE_KEY = 'kova_workspace_v1';

function loadLocalWorkspace(): WorkspaceSnapshot {
  if (typeof window === 'undefined') return createInitialWorkspace();
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return createInitialWorkspace();
    const parsed = JSON.parse(raw) as Partial<WorkspaceSnapshot>;
    const fallback = createInitialWorkspace();
    return {
      soul: parsed.soul ?? fallback.soul,
      sessions: Array.isArray(parsed.sessions) && parsed.sessions.length > 0 ? parsed.sessions : fallback.sessions,
      messagesBySession: parsed.messagesBySession ?? fallback.messagesBySession,
      memories: Array.isArray(parsed.memories) ? parsed.memories : fallback.memories,
      skills: Array.isArray(parsed.skills) ? parsed.skills : fallback.skills,
      automations: Array.isArray(parsed.automations) ? parsed.automations : fallback.automations,
      artifacts: Array.isArray(parsed.artifacts) ? parsed.artifacts : fallback.artifacts,
      minis:
        Array.isArray(parsed.minis) && parsed.minis.length > 0 ? parsed.minis : fallback.minis,
      scheduledRunLogs: Array.isArray(parsed.scheduledRunLogs) ? parsed.scheduledRunLogs : [],
    };
  } catch {
    return createInitialWorkspace();
  }
}

export function useKovaWorkspace() {
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot>(() => loadLocalWorkspace());
  const [activeSessionId, setActiveSessionId] = useState<string>(
    () => loadLocalWorkspace().sessions[0]?.id ?? 'sess_kova_blueprint',
  );
  const [activeArtifactId, setActiveArtifactId] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [googleAccessToken, setGoogleAccessToken] = useState<string | null>(() =>
    getGoogleAccessToken(),
  );
  const [authReady, setAuthReady] = useState(false);
  const [cloudSynced, setCloudSynced] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [authDomainIssue, setAuthDomainIssue] = useState<FormattedAuthError | null>(null);
  const [isRunningAgent, setIsRunningAgent] = useState(false);
  const [runningAutomationId, setRunningAutomationId] = useState<string | null>(null);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [streamingReply, setStreamingReply] = useState<{
    sessionId: string;
    text: string;
    thinkingTrace?: string;
    model: string;
    tokensPerSec?: number;
    outputTokens: number;
    startedAt: number;
  } | null>(null);
  const [liveActivity, setLiveActivity] = useState<
    ({ sessionId: string } & LiveActivityState) | null
  >(null);
  const [approvalPolicy, setApprovalPolicy] = useState<ApprovalPolicyConfig>(() =>
    loadApprovalPolicy(),
  );
  const [approvalAuditLog, setApprovalAuditLog] = useState<ApprovalAuditEntry[]>(() =>
    loadApprovalAuditLog(),
  );
  const [resolvedApprovals, setResolvedApprovals] = useState<
    Record<string, ApprovalResolutionStatus>
  >(() => loadResolvedApprovals());
  const activeAbortRef = useRef<AbortController | null>(null);

  const updateApprovalPolicy = useCallback((updates: Partial<ApprovalPolicyConfig>) => {
    setApprovalPolicy((prev) => saveApprovalPolicy({ ...prev, ...updates }));
  }, []);

  const resetApprovalPolicy = useCallback(() => {
    setApprovalPolicy(saveApprovalPolicy(DEFAULT_APPROVAL_POLICY()));
  }, []);

  const revokeApprovalRule = useCallback(
    (scope: 'conversation' | 'always', ruleKey: string, sessionId?: string) => {
      setApprovalPolicy((prev) => {
        if (scope === 'always') {
          return saveApprovalPolicy({
            ...prev,
            alwaysAllowedTools: prev.alwaysAllowedTools.filter((item) => item !== ruleKey),
          });
        }
        if (!sessionId) return prev;
        const current = prev.conversationAllowedTools[sessionId] ?? [];
        const remaining = current.filter((item) => item !== ruleKey);
        const nextMap = { ...prev.conversationAllowedTools };
        if (remaining.length > 0) {
          nextMap[sessionId] = remaining;
        } else {
          delete nextMap[sessionId];
        }
        return saveApprovalPolicy({ ...prev, conversationAllowedTools: nextMap });
      });
    },
    [],
  );

  const stopAgentMission = useCallback(() => {
    activeAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    return subscribeGoogleAccessToken((nextToken) => {
      setGoogleAccessToken(nextToken);
    });
  }, []);

  // Persist local snapshot cleanly on state changes
  useEffect(() => {
    try {
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(workspace));
    } catch {
      // Ignore storage quota errors in restricted frames
    }
  }, [workspace]);

  // Listen for Firebase Auth state and hydrate cloud workspace when authenticated
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);

      if (!nextUser) {
        setCloudSynced(false);
        return;
      }

      if (!nextUser.emailVerified) {
        setSyncNotice('Verify your Google account email to enable Cloud Sync.');
        return;
      }

      try {
        const cloud = await loadUserCloudWorkspace(nextUser.uid);
        const hasCloudData =
          Boolean(cloud.soul) ||
          cloud.sessions.length > 0 ||
          cloud.memories.length > 0 ||
          cloud.skills.length > 0;

        if (hasCloudData) {
          const fallback = createInitialWorkspace();
          const hydrated: WorkspaceSnapshot = {
            soul: cloud.soul ?? fallback.soul,
            sessions: cloud.sessions.length > 0 ? cloud.sessions : fallback.sessions,
            messagesBySession:
              Object.keys(cloud.messagesBySession).length > 0
                ? cloud.messagesBySession
                : fallback.messagesBySession,
            memories: cloud.memories,
            skills: cloud.skills.length > 0 ? cloud.skills : fallback.skills,
            automations: cloud.automations,
            artifacts: cloud.artifacts,
            minis: workspace.minis.length > 0 ? workspace.minis : fallback.minis,
            scheduledRunLogs: workspace.scheduledRunLogs,
          };
          setWorkspace(hydrated);
          setActiveSessionId(hydrated.sessions[0]?.id ?? fallback.sessions[0].id);
          setActiveArtifactId(null);
        } else {
          // First-time cloud sync: seed the user's current workspace to Firestore once
          const initial = workspace;
          await saveSoulToCloud(nextUser.uid, initial.soul, false);
          for (const mem of initial.memories.slice(0, 6)) {
            await saveMemoryToCloud(nextUser.uid, mem, false);
          }
          for (const sk of initial.skills.slice(0, 6)) {
            await saveSkillToCloud(nextUser.uid, sk, false);
          }
          for (const auto of initial.automations.slice(0, 4)) {
            await saveAutomationToCloud(nextUser.uid, auto, false);
          }
          for (const sess of initial.sessions.slice(0, 2)) {
            await saveSessionToCloud(nextUser.uid, sess, false);
            for (const msg of initial.messagesBySession[sess.id] ?? []) {
              await saveMessageToCloud(nextUser.uid, msg);
            }
          }
          for (const art of initial.artifacts.slice(0, 3)) {
            await saveArtifactToCloud(nextUser.uid, art, false);
          }
        }
        setCloudSynced(true);
        setSyncNotice(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to sync with Cloud Firestore.';
        setSyncNotice(msg);
      }
    });

    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSignIn = useCallback(async (): Promise<string | null> => {
    setSyncNotice(null);
    setAuthDomainIssue(null);
    try {
      const { accessToken } = await signInWithGoogle();
      return accessToken;
    } catch (err) {
      const formatted = formatFirebaseAuthError(err);
      if (formatted.isUnauthorizedDomain) {
        setAuthDomainIssue(formatted);
      }
      setSyncNotice(formatted.message);
      return null;
    }
  }, []);

  const clearSyncNotice = useCallback(() => {
    setSyncNotice(null);
    setAuthDomainIssue(null);
  }, []);

  const handleSignOut = useCallback(async () => {
    try {
      await signOutUser();
      setCloudSynced(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign out.';
      setSyncNotice(msg);
    }
  }, []);

  const createSession = useCallback(
    (title = 'New Autonomous Mission', channel: 'web' | 'automation' = 'web'): AgentSession => {
      const now = new Date().toISOString();
      const session: AgentSession = {
        id: generateEntityId('sess'),
        title,
        summary: 'Ready for mission instructions.',
        channel,
        status: 'active',
        messageCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      setWorkspace((prev) => ({
        ...prev,
        sessions: [session, ...prev.sessions],
        messagesBySession: { ...prev.messagesBySession, [session.id]: [] },
      }));
      setActiveSessionId(session.id);
      if (user?.emailVerified && cloudSynced) {
        void saveSessionToCloud(user.uid, session, false);
      }
      return session;
    },
    [user, cloudSynced],
  );

  const deleteSession = useCallback(
    (sessionId: string) => {
      setWorkspace((prev) => {
        const remaining = prev.sessions.filter((s) => s.id !== sessionId);
        const nextMessages = { ...prev.messagesBySession };
        delete nextMessages[sessionId];
        if (remaining.length === 0) {
          const now = new Date().toISOString();
          const fresh: AgentSession = {
            id: generateEntityId('sess'),
            title: 'New Autonomous Mission',
            summary: 'Ready for mission instructions.',
            channel: 'web',
            status: 'active',
            messageCount: 0,
            createdAt: now,
            updatedAt: now,
          };
          setActiveSessionId(fresh.id);
          return {
            ...prev,
            sessions: [fresh],
            messagesBySession: { [fresh.id]: [] },
          };
        }
        if (activeSessionId === sessionId) {
          setActiveSessionId(remaining[0].id);
        }
        return {
          ...prev,
          sessions: remaining,
          messagesBySession: nextMessages,
        };
      });
    },
    [activeSessionId],
  );

  // Memory CRUD
  const addMemory = useCallback(
    (input: { title: string; content: string; category: MemoryCategory; tags: string[]; source?: 'user' | 'agent' }) => {
      const validated = validateMemoryInput(input);
      if (!validated.ok || !validated.data) {
        return { ok: false as const, error: validated.error ?? 'Invalid memory input.' };
      }
      const now = new Date().toISOString();
      const memory: MemoryItem = {
        id: generateEntityId('mem'),
        title: validated.data.title,
        content: validated.data.content,
        category: validated.data.category,
        tags: validated.data.tags,
        source: input.source ?? 'user',
        useCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      setWorkspace((prev) => ({ ...prev, memories: [memory, ...prev.memories] }));
      if (user?.emailVerified && cloudSynced) {
        void saveMemoryToCloud(user.uid, memory, false);
      }
      return { ok: true as const, memory };
    },
    [user, cloudSynced],
  );

  const updateMemory = useCallback(
    (
      id: string,
      input: { title: string; content: string; category: MemoryCategory; tags: string[] },
    ) => {
      const validated = validateMemoryInput(input);
      if (!validated.ok || !validated.data) {
        return { ok: false as const, error: validated.error ?? 'Invalid memory input.' };
      }
      const now = new Date().toISOString();
      let updatedItem: MemoryItem | null = null;
      setWorkspace((prev) => ({
        ...prev,
        memories: prev.memories.map((m) => {
          if (m.id !== id) return m;
          updatedItem = {
            ...m,
            title: validated.data!.title,
            content: validated.data!.content,
            category: validated.data!.category,
            tags: validated.data!.tags,
            updatedAt: now,
          };
          return updatedItem;
        }),
      }));
      if (updatedItem && user?.emailVerified && cloudSynced) {
        void saveMemoryToCloud(user.uid, updatedItem, true);
      }
      return { ok: true as const };
    },
    [user, cloudSynced],
  );

  const deleteMemory = useCallback(
    (id: string) => {
      setWorkspace((prev) => ({
        ...prev,
        memories: prev.memories.filter((m) => m.id !== id),
      }));
      if (user?.emailVerified && cloudSynced) {
        void deleteMemoryFromCloud(user.uid, id);
      }
    },
    [user, cloudSynced],
  );

  // Skills CRUD
  const addSkill = useCallback(
    (input: {
      name: string;
      description: string;
      instructions: string;
      category: SkillCategory;
      triggers: string[];
    }) => {
      const validated = validateSkillInput(input);
      if (!validated.ok || !validated.data) {
        return { ok: false as const, error: validated.error ?? 'Invalid skill input.' };
      }
      const now = new Date().toISOString();
      const skill: AgentSkill = {
        id: generateEntityId('skill'),
        name: validated.data.name,
        slug: validated.data.slug,
        description: validated.data.description,
        instructions: validated.data.instructions,
        category: validated.data.category,
        enabled: true,
        triggers: validated.data.triggers,
        createdAt: now,
        updatedAt: now,
      };
      setWorkspace((prev) => ({ ...prev, skills: [skill, ...prev.skills] }));
      if (user?.emailVerified && cloudSynced) {
        void saveSkillToCloud(user.uid, skill, false);
      }
      return { ok: true as const, skill };
    },
    [user, cloudSynced],
  );

  const updateSkill = useCallback(
    (
      id: string,
      input: {
        name: string;
        description: string;
        instructions: string;
        category: SkillCategory;
        triggers: string[];
        enabled: boolean;
      },
    ) => {
      const validated = validateSkillInput(input);
      if (!validated.ok || !validated.data) {
        return { ok: false as const, error: validated.error ?? 'Invalid skill input.' };
      }
      const now = new Date().toISOString();
      let updatedSkill: AgentSkill | null = null;
      setWorkspace((prev) => ({
        ...prev,
        skills: prev.skills.map((s) => {
          if (s.id !== id) return s;
          updatedSkill = {
            ...s,
            name: validated.data!.name,
            slug: validated.data!.slug,
            description: validated.data!.description,
            instructions: validated.data!.instructions,
            category: validated.data!.category,
            triggers: validated.data!.triggers,
            enabled: input.enabled,
            updatedAt: now,
          };
          return updatedSkill;
        }),
      }));
      if (updatedSkill && user?.emailVerified && cloudSynced) {
        void saveSkillToCloud(user.uid, updatedSkill, true);
      }
      return { ok: true as const };
    },
    [user, cloudSynced],
  );

  const toggleSkill = useCallback(
    (id: string) => {
      const now = new Date().toISOString();
      let updatedSkill: AgentSkill | null = null;
      setWorkspace((prev) => ({
        ...prev,
        skills: prev.skills.map((s) => {
          if (s.id !== id) return s;
          updatedSkill = { ...s, enabled: !s.enabled, updatedAt: now };
          return updatedSkill;
        }),
      }));
      if (updatedSkill && user?.emailVerified && cloudSynced) {
        void saveSkillToCloud(user.uid, updatedSkill, true);
      }
    },
    [user, cloudSynced],
  );

  const deleteSkill = useCallback(
    (id: string) => {
      setWorkspace((prev) => ({
        ...prev,
        skills: prev.skills.filter((s) => s.id !== id),
      }));
      if (user?.emailVerified && cloudSynced) {
        void deleteSkillFromCloud(user.uid, id);
      }
    },
    [user, cloudSynced],
  );

  // Automations CRUD
  const addAutomation = useCallback(
    (input: {
      name: string;
      prompt: string;
      cadence: AutomationCadence;
      scheduleLabel: string;
      decisionCondition?: string;
      targetType?: 'workspace' | 'code_project';
      codeProjectId?: string;
      codeAction?: 'audit_and_tests' | 'audit_and_fix' | 'build_feature';
    }) => {
      const validated = validateAutomationInput(input);
      if (!validated.ok || !validated.data) {
        return { ok: false as const, error: validated.error ?? 'Invalid automation input.' };
      }
      const now = new Date().toISOString();
      const job: AutomationJob = {
        id: generateEntityId('auto'),
        name: validated.data.name,
        prompt: validated.data.prompt,
        cadence: validated.data.cadence,
        scheduleLabel: validated.data.scheduleLabel,
        status: 'active',
        lastRunSummary: 'Ready for first live scheduled run.',
        runCount: 0,
        nextRunAt: computeNextRunIso(validated.data.cadence),
        autoRun: validated.data.cadence !== 'manual',
        decisionCondition: input.decisionCondition?.trim().slice(0, 400) || undefined,
        targetType: input.targetType ?? 'workspace',
        codeProjectId: input.targetType === 'code_project' ? input.codeProjectId : undefined,
        codeAction: input.targetType === 'code_project' ? (input.codeAction ?? 'audit_and_tests') : undefined,
        createdAt: now,
        updatedAt: now,
      };
      setWorkspace((prev) => ({ ...prev, automations: [job, ...prev.automations] }));
      if (user?.emailVerified && cloudSynced) {
        void saveAutomationToCloud(user.uid, job, false);
      }
      return { ok: true as const, job };
    },
    [user, cloudSynced],
  );

  const toggleAutomationStatus = useCallback(
    (id: string) => {
      const now = new Date().toISOString();
      let updatedJob: AutomationJob | null = null;
      setWorkspace((prev) => ({
        ...prev,
        automations: prev.automations.map((j) => {
          if (j.id !== id) return j;
          const nextStatus = j.status === 'active' ? 'paused' : 'active';
          updatedJob = {
            ...j,
            status: nextStatus,
            nextRunAt: nextStatus === 'active' ? computeNextRunIso(j.cadence) : null,
            updatedAt: now,
          };
          return updatedJob;
        }),
      }));
      if (updatedJob && user?.emailVerified && cloudSynced) {
        void saveAutomationToCloud(user.uid, updatedJob, true);
      }
    },
    [user, cloudSynced],
  );

  const toggleAutomationAutoRun = useCallback((id: string) => {
    const now = new Date().toISOString();
    setWorkspace((prev) => ({
      ...prev,
      automations: prev.automations.map((j) => {
        if (j.id !== id) return j;
        const nextAuto = !j.autoRun;
        return {
          ...j,
          autoRun: nextAuto,
          nextRunAt: nextAuto && j.status === 'active' ? j.nextRunAt || computeNextRunIso(j.cadence) : j.nextRunAt,
          updatedAt: now,
        };
      }),
    }));
  }, []);

  const deleteAutomation = useCallback(
    (id: string) => {
      setWorkspace((prev) => ({
        ...prev,
        automations: prev.automations.filter((j) => j.id !== id),
      }));
      if (user?.emailVerified && cloudSynced) {
        void deleteAutomationFromCloud(user.uid, id);
      }
    },
    [user, cloudSynced],
  );

  // Kova Minis CRUD (instant sandboxed interactive mini-apps)
  const addMini = useCallback(
    (input: {
      name: string;
      description: string;
      category: MiniCategory;
      prompt: string;
      html: string;
    }) => {
      const validated = validateMiniInput(input);
      if (!validated.ok || !validated.data) {
        return { ok: false as const, error: validated.error ?? 'Invalid Mini app payload.' };
      }
      const now = new Date().toISOString();
      const mini: KovaMini = {
        id: generateEntityId('mini'),
        name: validated.data.name,
        description: validated.data.description,
        category: validated.data.category,
        prompt: input.prompt.trim().slice(0, 1000),
        html: validated.data.html,
        pinned: false,
        createdAt: now,
        updatedAt: now,
      };
      setWorkspace((prev) => ({ ...prev, minis: [mini, ...prev.minis] }));
      return { ok: true as const, mini };
    },
    [],
  );

  const updateMini = useCallback(
    (
      id: string,
      input: {
        name: string;
        description: string;
        category: MiniCategory;
        prompt?: string;
        html: string;
      },
    ) => {
      const validated = validateMiniInput(input);
      if (!validated.ok || !validated.data) {
        return { ok: false as const, error: validated.error ?? 'Invalid Mini app payload.' };
      }
      const now = new Date().toISOString();
      setWorkspace((prev) => ({
        ...prev,
        minis: prev.minis.map((m) =>
          m.id === id
            ? {
                ...m,
                name: validated.data!.name,
                description: validated.data!.description,
                category: validated.data!.category,
                prompt: input.prompt !== undefined ? input.prompt.trim().slice(0, 1000) : m.prompt,
                html: validated.data!.html,
                updatedAt: now,
              }
            : m,
        ),
      }));
      return { ok: true as const };
    },
    [],
  );

  const toggleMiniPin = useCallback((id: string) => {
    setWorkspace((prev) => ({
      ...prev,
      minis: prev.minis.map((m) => (m.id === id ? { ...m, pinned: !m.pinned } : m)),
    }));
  }, []);

  const deleteMini = useCallback((id: string) => {
    setWorkspace((prev) => ({
      ...prev,
      minis: prev.minis.filter((m) => m.id !== id),
    }));
  }, []);

  // Soul Config Update
  const updateSoul = useCallback(
    (updates: Partial<Omit<AgentSoul, 'id' | 'createdAt' | 'updatedAt'>>) => {
      const now = new Date().toISOString();
      let updatedSoul: AgentSoul | null = null;
      setWorkspace((prev) => {
        updatedSoul = {
          ...prev.soul,
          ...updates,
          updatedAt: now,
        };
        return { ...prev, soul: updatedSoul };
      });
      if (updatedSoul && user?.emailVerified && cloudSynced) {
        void saveSoulToCloud(user.uid, updatedSoul, true);
      }
    },
    [user, cloudSynced],
  );

  // Apply a Harness² Evolution Proposal into Skill Registry, Memory Vault, or SOUL.md
  const applyHarnessEvolution = useCallback(
    (proposal: HarnessEvolutionProposal) => {
      if (proposal.target === 'skill') {
        return addSkill({
          name: proposal.title,
          description: proposal.rationale,
          instructions: proposal.content,
          category: (proposal.category as SkillCategory) || 'strategy',
          triggers: proposal.triggers ?? ['harness', 'strategy'],
        });
      }
      if (proposal.target === 'memory') {
        return addMemory({
          title: proposal.title,
          content: `${proposal.content}\n\nRationale: ${proposal.rationale}`,
          category: (proposal.category as MemoryCategory) || 'procedure',
          tags: proposal.triggers ?? ['harness2', 'lesson'],
          source: 'agent',
        });
      }
      // target === 'soul'
      const addendum = `\n\n## Evolved Harness Rule: ${proposal.title}\n${proposal.content}`;
      const nextMd = `${workspace.soul.soulMarkdown.trim()}${addendum}`.slice(0, 12000);
      updateSoul({ soulMarkdown: nextMd });
      return { ok: true as const };
    },
    [addSkill, addMemory, updateSoul, workspace.soul.soulMarkdown],
  );

  // Core Agent Execution Loop via Server API
  const runAgentMission = useCallback(
    async (params: {
      prompt: string;
      sessionId?: string;
      thinkingLevel?: ThinkingDepth;
      enableWebSearch?: boolean;
      webSearchMode?: WebSearchMode;
      referenceUrls?: string[];
      attachments?: ChatAttachment[];
      executionMode?: ExecutionMode;
      contextBrief?: string;
      approvedActionIds?: string[];
    }): Promise<{ ok: boolean; sessionId: string; response?: AgentRunResponse; error?: string }> => {
      const trimmedPrompt = params.prompt.trim();
      const safeAttachments = sanitizeChatAttachments(params.attachments);
      const targetSessionId = params.sessionId ?? activeSessionId;
      if (!trimmedPrompt && safeAttachments.length === 0) {
        return {
          ok: false,
          sessionId: targetSessionId,
          error: 'Enter a mission prompt or attach a file first.',
        };
      }

      const effectivePrompt = trimmedPrompt || DEFAULT_ATTACHMENT_ONLY_PROMPT;

      setAgentError(null);
      setIsRunningAgent(true);

      const now = new Date().toISOString();
      const userMessage: AgentMessage = {
        id: generateEntityId('msg'),
        sessionId: targetSessionId,
        role: 'user',
        content: trimmedPrompt,
        attachments: toAttachmentRefs(safeAttachments),
        createdAt: now,
      };

      const existingSession = workspace.sessions.find((s) => s.id === targetSessionId);
      const existingMessages = workspace.messagesBySession[targetSessionId] ?? [];
      const fallbackTitle = safeAttachments.map((a) => a.name).join(', ').slice(0, 72);
      const derivedTitle =
        existingMessages.length === 0
          ? trimmedPrompt
            ? trimmedPrompt.slice(0, 72) + (trimmedPrompt.length > 72 ? '…' : '')
            : fallbackTitle || 'Attached Files'
          : existingSession?.title ?? 'Autonomous Mission';

      setWorkspace((prev) => ({
        ...prev,
        sessions: prev.sessions.map((s) =>
          s.id === targetSessionId
            ? {
                ...s,
                title: derivedTitle,
                messageCount: (prev.messagesBySession[targetSessionId]?.length ?? 0) + 1,
                updatedAt: now,
              }
            : s,
        ),
        messagesBySession: {
          ...prev.messagesBySession,
          [targetSessionId]: [...(prev.messagesBySession[targetSessionId] ?? []), userMessage],
        },
      }));

      if (user?.emailVerified && cloudSynced) {
        if (existingSession) {
          void saveSessionToCloud(
            user.uid,
            {
              ...existingSession,
              title: derivedTitle,
              messageCount: existingMessages.length + 1,
              updatedAt: now,
            },
            true,
          );
        }
        void saveMessageToCloud(user.uid, userMessage);
      }

      // Build compact cross-session search index for Hermes session_search
      const sessionIndex: SessionSearchIndexItem[] = workspace.sessions
        .filter((s) => s.id !== targetSessionId)
        .slice(0, 25)
        .map((s) => {
          const msgs = workspace.messagesBySession[s.id] ?? [];
          const lastMsg = msgs[msgs.length - 1];
          return {
            id: s.id,
            title: s.title,
            summary: s.summary,
            updatedAt: s.updatedAt,
            snippet: lastMsg ? lastMsg.content.replace(/\s+/g, ' ').slice(0, 260) : '',
          };
        });

      activeAbortRef.current?.abort();
      const abortController = new AbortController();
      activeAbortRef.current = abortController;
      setStreamingReply(null);
      setLiveActivity(null);

      const serializedHistory = existingMessages.map((m) => ({
        role: m.role,
        content:
          m.content.trim() ||
          (m.attachments && m.attachments.length > 0
            ? `[Attached: ${m.attachments.map((a) => a.name).join(', ')}]`
            : '…'),
      }));

      try {
        const runtimeConfig = loadLlmRuntimeConfig();
        if (runtimeConfig.engine === 'local_llm') {
          const streamStartedAt = Date.now();
          setStreamingReply({
            sessionId: targetSessionId,
            text: '',
            model: runtimeConfig.model,
            outputTokens: 0,
            startedAt: streamStartedAt,
          });
          setLiveActivity({
            sessionId: targetSessionId,
            ...createInitialLiveActivity(
              `Sending prompt to local ${runtimeConfig.model}…`,
              runtimeConfig.model,
              streamStartedAt,
            ),
          });
          const localRes = await runLocalWorkspaceChat({
            config: runtimeConfig,
            authToken: getLocalAuthToken(),
            soulMarkdown: workspace.soul.soulMarkdown,
            prompt: effectivePrompt,
            history: serializedHistory,
            attachments: safeAttachments.length > 0 ? safeAttachments : undefined,
            contextBrief: params.contextBrief,
            thinkingLevel: params.thinkingLevel ?? workspace.soul.defaultThinkingLevel,
            signal: abortController.signal,
            onDelta: (update) => {
              setStreamingReply({
                sessionId: targetSessionId,
                text: update.text,
                thinkingTrace: update.thinkingTrace,
                model: update.model,
                tokensPerSec: update.tokensPerSec,
                outputTokens: update.outputTokens,
                startedAt: streamStartedAt,
              });
              setLiveActivity((prev) => {
                const base =
                  prev && prev.sessionId === targetSessionId
                    ? prev
                    : {
                        sessionId: targetSessionId,
                        ...createInitialLiveActivity(
                          `Streaming from ${update.model}…`,
                          update.model,
                          streamStartedAt,
                        ),
                      };
                const phaseLabel = update.text
                  ? `Streaming answer from ${update.model}…`
                  : update.thinkingTrace
                    ? `Thinking locally on ${update.model}…`
                    : `Loading ${update.model} into RAM/VRAM…`;
                return {
                  ...base,
                  phase: phaseLabel,
                  model: update.model,
                  thinkingText: update.thinkingTrace ?? base.thinkingText,
                  streamedText: update.text,
                  tokensPerSec: update.tokensPerSec,
                  outputTokens: update.outputTokens,
                };
              });
            },
          });
          if (localRes.stoppedByUser && !localRes.reply.trim()) {
            return { ok: true, sessionId: targetSessionId };
          }
          const replyTime = new Date().toISOString();
          const assistantMessage: AgentMessage = {
            id: generateEntityId('msg'),
            sessionId: targetSessionId,
            role: 'assistant',
            content: localRes.reply,
            thinkingTrace: localRes.thinkingTrace,
            modelUsed: localRes.modelUsed,
            durationMs: localRes.durationMs,
            tokenUsage: localRes.tokenUsage,
            createdAt: replyTime,
          };
          setWorkspace((prev) => ({
            ...prev,
            sessions: prev.sessions.map((s) =>
              s.id === targetSessionId
                ? {
                    ...s,
                    title: derivedTitle,
                    summary: localRes.reply.replace(/[#*_`]/g, '').slice(0, 160),
                    messageCount: (prev.messagesBySession[targetSessionId]?.length ?? 0) + 1,
                    updatedAt: replyTime,
                  }
                : s,
            ),
            messagesBySession: {
              ...prev.messagesBySession,
              [targetSessionId]: [
                ...(prev.messagesBySession[targetSessionId] ?? []),
                assistantMessage,
              ],
            },
          }));
          if (user?.emailVerified && cloudSynced) {
            void saveMessageToCloud(user.uid, assistantMessage);
          }
          return { ok: true, sessionId: targetSessionId };
        }

        if (runtimeConfig.engine === 'cloud_open') {
          const streamStartedAt = Date.now();
          const activeCloudModel =
            runtimeConfig.cloudModel || 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16';
          setStreamingReply({
            sessionId: targetSessionId,
            text: '',
            model: activeCloudModel,
            outputTokens: 0,
            startedAt: streamStartedAt,
          });
          setLiveActivity({
            sessionId: targetSessionId,
            ...createInitialLiveActivity(
              `Sending prompt to ${activeCloudModel}…`,
              activeCloudModel,
              streamStartedAt,
            ),
          });
          const openRes = await runCloudOpenWorkspaceChat({
            config: runtimeConfig,
            sessionApiKey: getCloudOpenSessionKey(),
            soulMarkdown: workspace.soul.soulMarkdown,
            prompt: effectivePrompt,
            history: serializedHistory,
            attachments: safeAttachments.length > 0 ? safeAttachments : undefined,
            contextBrief: params.contextBrief,
            thinkingLevel: params.thinkingLevel ?? workspace.soul.defaultThinkingLevel,
            signal: abortController.signal,
            onDelta: (update) => {
              setStreamingReply({
                sessionId: targetSessionId,
                text: update.text,
                thinkingTrace: update.thinkingTrace,
                model: update.model,
                tokensPerSec: update.tokensPerSec,
                outputTokens: update.outputTokens,
                startedAt: streamStartedAt,
              });
              setLiveActivity((prev) => {
                const base =
                  prev && prev.sessionId === targetSessionId
                    ? prev
                    : {
                        sessionId: targetSessionId,
                        ...createInitialLiveActivity(
                          `Streaming from ${update.model}…`,
                          update.model,
                          streamStartedAt,
                        ),
                      };
                const phaseLabel = update.text
                  ? `Streaming answer from ${update.model}…`
                  : update.thinkingTrace
                    ? `Reasoning on ${update.model}…`
                    : `Connecting to ${update.model}…`;
                return {
                  ...base,
                  phase: phaseLabel,
                  model: update.model,
                  thinkingText: update.thinkingTrace ?? base.thinkingText,
                  streamedText: update.text,
                  tokensPerSec: update.tokensPerSec,
                  outputTokens: update.outputTokens,
                };
              });
            },
          });
          if (openRes.stoppedByUser && !openRes.reply.trim()) {
            return { ok: true, sessionId: targetSessionId };
          }
          const replyTime = new Date().toISOString();
          const assistantMessage: AgentMessage = {
            id: generateEntityId('msg'),
            sessionId: targetSessionId,
            role: 'assistant',
            content: openRes.reply,
            thinkingTrace: openRes.thinkingTrace,
            modelUsed: openRes.modelUsed,
            durationMs: openRes.durationMs,
            tokenUsage: openRes.tokenUsage,
            createdAt: replyTime,
          };
          setWorkspace((prev) => ({
            ...prev,
            sessions: prev.sessions.map((s) =>
              s.id === targetSessionId
                ? {
                    ...s,
                    title: derivedTitle,
                    summary: openRes.reply.replace(/[#*_`]/g, '').slice(0, 160),
                    messageCount: (prev.messagesBySession[targetSessionId]?.length ?? 0) + 1,
                    updatedAt: replyTime,
                  }
                : s,
            ),
            messagesBySession: {
              ...prev.messagesBySession,
              [targetSessionId]: [
                ...(prev.messagesBySession[targetSessionId] ?? []),
                assistantMessage,
              ],
            },
          }));
          if (user?.emailVerified && cloudSynced) {
            void saveMessageToCloud(user.uid, assistantMessage);
          }
          return { ok: true, sessionId: targetSessionId };
        }

        const cloudStartedAt = Date.now();
        const modeStartPhase =
          params.executionMode === 'harness'
            ? 'Starting Harness² Propose → Probe → Compose…'
            : params.executionMode === 'auto_decision'
              ? 'Routing mission via Decision Model…'
              : 'Thinking through your mission…';
        setLiveActivity({
          sessionId: targetSessionId,
          ...createInitialLiveActivity(modeStartPhase, undefined, cloudStartedAt),
        });

        const res = await fetch('/api/agent/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: abortController.signal,
          body: JSON.stringify({
            sessionId: targetSessionId,
            prompt: effectivePrompt,
            history: serializedHistory,
            soul: workspace.soul,
            memories: workspace.memories,
            skills: workspace.skills,
            sessionIndex,
            thinkingLevel: params.thinkingLevel ?? workspace.soul.defaultThinkingLevel,
            enableWebSearch:
              params.webSearchMode !== undefined
                ? params.webSearchMode !== 'off'
                : (params.enableWebSearch ?? workspace.soul.enableWebSearch),
            webSearchMode:
              params.webSearchMode ??
              ((params.enableWebSearch ?? workspace.soul.enableWebSearch) ? 'live' : 'off'),
            referenceUrls: params.referenceUrls,
            attachments: safeAttachments.length > 0 ? safeAttachments : undefined,
            executionMode: params.executionMode ?? 'standard',
            contextBrief: params.contextBrief,
            approvedActionIds: params.approvedActionIds,
            approvalPolicy: sanitizeApprovalPolicy(loadApprovalPolicy()),
          }),
        });

        const payload = await readNdjsonAgentStream<AgentRunResponse>(res, (evt) => {
          setLiveActivity((prev) => {
            const base =
              prev && prev.sessionId === targetSessionId
                ? prev
                : {
                    sessionId: targetSessionId,
                    ...createInitialLiveActivity(modeStartPhase, undefined, cloudStartedAt),
                  };
            return {
              ...applyLiveEvent(base, evt),
              sessionId: targetSessionId,
            };
          });
        });

        const replyTime = new Date().toISOString();

        // Materialize mutations produced by Kova's autonomous tool calls
        const createdArtifacts: AgentArtifact[] = payload.mutations.newArtifacts.map((a) => ({
          id: generateEntityId('art'),
          sessionId: targetSessionId,
          title: a.title,
          kind: a.kind,
          language: a.language,
          content: a.content,
          createdAt: replyTime,
          updatedAt: replyTime,
        }));

        const createdMemories: MemoryItem[] = payload.mutations.newMemories.map((m) => ({
          id: generateEntityId('mem'),
          title: m.title,
          content: m.content,
          category: m.category,
          source: 'agent',
          tags: m.tags,
          useCount: 1,
          createdAt: replyTime,
          updatedAt: replyTime,
        }));

        const createdSkills: AgentSkill[] = payload.mutations.newSkills.map((sk) => ({
          id: generateEntityId('skill'),
          name: sk.name,
          slug: slugifySkillName(sk.name),
          description: sk.description,
          instructions: sk.instructions,
          category: sk.category,
          enabled: true,
          triggers: sk.triggers,
          createdAt: replyTime,
          updatedAt: replyTime,
        }));

        const skillUpdatesMap = new Map(
          (payload.mutations.updatedSkills ?? []).map((u) => [u.slug.toLowerCase(), u]),
        );

        const createdAutomations: AutomationJob[] = payload.mutations.newAutomations.map((auto) => ({
          id: generateEntityId('auto'),
          name: auto.name,
          prompt: auto.prompt,
          cadence: auto.cadence,
          scheduleLabel: auto.scheduleLabel || defaultScheduleLabel(auto.cadence),
          status: 'active',
          lastRunSummary: 'Scheduled autonomously by Kova.',
          runCount: 0,
          nextRunAt: computeNextRunIso(auto.cadence),
          autoRun: auto.cadence !== 'manual',
          targetType: 'workspace',
          createdAt: replyTime,
          updatedAt: replyTime,
        }));

        const primaryArtifactId = createdArtifacts[0]?.id;

        const assistantMessage: AgentMessage = {
          id: generateEntityId('msg'),
          sessionId: targetSessionId,
          role: 'assistant',
          content: payload.reply,
          thinkingTrace: payload.thinkingTrace,
          thinkingLevel: payload.thinkingLevel,
          modelUsed: payload.modelUsed,
          executionMode: payload.executionMode,
          webSearchMode: payload.webSearchMode,
          decisionRouting: payload.decisionRouting,
          harnessReport: payload.harnessReport,
          toolTraces: payload.toolTraces,
          citations: payload.citations,
          searchQueries: payload.searchQueries,
          fetchedUrls: payload.fetchedUrls,
          artifactId: primaryArtifactId,
          durationMs: payload.durationMs,
          tokenUsage: payload.tokenUsage,
          pendingApprovals: payload.pendingApprovals,
          telemetrySummary: payload.telemetrySummary,
          createdAt: replyTime,
        };

        const recalledIds = new Set(payload.mutations.recalledMemoryIds);
        const modifiedExistingSkills: AgentSkill[] = [];

        setWorkspace((prev) => {
          const nextSkills = prev.skills.map((s) => {
            const patch = skillUpdatesMap.get(s.slug.toLowerCase());
            if (!patch) return s;
            const updated: AgentSkill = {
              ...s,
              description: patch.description ?? s.description,
              instructions: patch.instructions,
              triggers: patch.triggers ?? s.triggers,
              updatedAt: replyTime,
            };
            modifiedExistingSkills.push(updated);
            return updated;
          });

          return {
            ...prev,
            sessions: prev.sessions.map((s) =>
              s.id === targetSessionId
                ? {
                    ...s,
                    title: derivedTitle,
                    summary: payload.reply.replace(/[#*_`]/g, '').slice(0, 160),
                    messageCount: (prev.messagesBySession[targetSessionId]?.length ?? 0) + 1,
                    updatedAt: replyTime,
                  }
                : s,
            ),
            messagesBySession: {
              ...prev.messagesBySession,
              [targetSessionId]: [
                ...(prev.messagesBySession[targetSessionId] ?? []),
                assistantMessage,
              ],
            },
            memories: [
              ...createdMemories,
              ...prev.memories.map((m) =>
                recalledIds.has(m.id) ? { ...m, useCount: m.useCount + 1 } : m,
              ),
            ],
            skills: [...createdSkills, ...nextSkills],
            automations: [...createdAutomations, ...prev.automations],
            artifacts: [...createdArtifacts, ...prev.artifacts],
          };
        });

        if (primaryArtifactId) {
          setActiveArtifactId(primaryArtifactId);
        }

        if (user?.emailVerified && cloudSynced) {
          void saveMessageToCloud(user.uid, assistantMessage);
          for (const art of createdArtifacts) void saveArtifactToCloud(user.uid, art, false);
          for (const mem of createdMemories) void saveMemoryToCloud(user.uid, mem, false);
          for (const sk of createdSkills) void saveSkillToCloud(user.uid, sk, false);
          for (const sk of modifiedExistingSkills) void saveSkillToCloud(user.uid, sk, true);
          for (const auto of createdAutomations) void saveAutomationToCloud(user.uid, auto, false);
        }

        return { ok: true, sessionId: targetSessionId, response: payload };
      } catch (err) {
        if (abortController.signal.aborted) {
          return { ok: true, sessionId: targetSessionId };
        }
        const message = err instanceof Error ? err.message : 'Agent execution failed.';
        setAgentError(message);
        return { ok: false, sessionId: targetSessionId, error: message };
      } finally {
        if (activeAbortRef.current === abortController) {
          activeAbortRef.current = null;
        }
        setStreamingReply(null);
        setLiveActivity(null);
        setIsRunningAgent(false);
      }
    },
    [activeSessionId, workspace, user, cloudSynced],
  );

  const resolvePendingApproval = useCallback(
    async (params: {
      pending: PendingApprovalAction;
      sessionId: string;
      scope: ApprovalGrantScope | 'reject';
      resumePrompt?: string;
    }) => {
      const { pending, sessionId, scope } = params;
      if (pending.hardBlocked) return;

      const decisionStatus: ApprovalResolutionStatus =
        scope === 'once'
          ? 'allowed_once'
          : scope === 'conversation'
            ? 'allowed_conversation'
            : scope === 'always'
              ? 'allowed_always'
              : 'rejected';

      const compositeKey = `${sessionId}::${pending.id}`;
      setResolvedApprovals((prev) =>
        saveResolvedApprovals({
          ...prev,
          [compositeKey]: decisionStatus,
          [pending.id]: decisionStatus,
        }),
      );

      if (scope === 'conversation' || scope === 'always') {
        setApprovalPolicy((prev) => {
          if (scope === 'always') {
            return saveApprovalPolicy({
              ...prev,
              alwaysAllowedTools: Array.from(
                new Set([...prev.alwaysAllowedTools, pending.toolName]),
              ).slice(0, 50),
            });
          }
          const existing = prev.conversationAllowedTools[sessionId] ?? [];
          return saveApprovalPolicy({
            ...prev,
            conversationAllowedTools: {
              ...prev.conversationAllowedTools,
              [sessionId]: Array.from(new Set([...existing, pending.toolName])).slice(0, 30),
            },
          });
        });
      }

      setApprovalAuditLog(
        appendApprovalAuditEntry({
          id: generateEntityId('appr'),
          actionId: pending.id,
          toolName: pending.toolName,
          category: pending.category ?? 'workspace_mutation',
          actionSummary: pending.actionSummary,
          sessionId,
          decision: decisionStatus,
          reason: pending.reason,
          timestamp: new Date().toISOString(),
        }),
      );

      if (scope === 'reject') return;

      const sessionMsgs = workspace.messagesBySession[sessionId] ?? [];
      const fallbackPrompt =
        params.resumePrompt?.trim() ||
        [...sessionMsgs].reverse().find((m) => m.role === 'user' && m.content.trim())?.content ||
        '';
      if (!fallbackPrompt) return;

      setActiveSessionId(sessionId);
      await runAgentMission({
        prompt: fallbackPrompt,
        sessionId,
        thinkingLevel: workspace.soul.defaultThinkingLevel,
        enableWebSearch: workspace.soul.enableWebSearch,
        webSearchMode: workspace.soul.enableWebSearch ? 'live' : 'off',
        approvedActionIds: [pending.id, pending.toolName],
      });
    },
    [runAgentMission, workspace.messagesBySession, workspace.soul],
  );

  // Claude Code-style /compact for Workspace sessions (works on Local LLM or Gemini Cloud)
  const compactSessionHistory = useCallback(
    async (
      sessionId: string,
      focus?: string,
    ): Promise<{ ok: boolean; savedTokens: number; error?: string }> => {
      const existingMessages = workspace.messagesBySession[sessionId] ?? [];
      if (existingMessages.length === 0) {
        return { ok: false, savedTokens: 0, error: 'Nothing to compact yet.' };
      }

      setAgentError(null);
      setIsRunningAgent(true);
      try {
        const runtimeConfig = loadLlmRuntimeConfig();
        const plainHistory = existingMessages.map((m) => ({ role: m.role, content: m.content }));
        let summaryText = '';
        let modelUsed = 'deterministic-compactor';

        if (runtimeConfig.engine === 'local_llm') {
          const localRes = await runLocalCompaction({
            config: runtimeConfig,
            authToken: getLocalAuthToken(),
            messages: plainHistory,
            focus,
          });
          summaryText = localRes.summary;
          modelUsed = localRes.modelUsed;
        } else if (runtimeConfig.engine === 'cloud_open') {
          const openRes = await runCloudOpenCompaction({
            config: runtimeConfig,
            sessionApiKey: getCloudOpenSessionKey(),
            messages: plainHistory,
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
                messages: plainHistory,
                focus,
                projectName: workspace.sessions.find((s) => s.id === sessionId)?.title,
              }),
            });
            if (res.ok) {
              const data = (await res.json()) as CompactionResponse;
              summaryText = data.summary;
              modelUsed = data.modelUsed;
            }
          } catch {
            // Fall back to deterministic compaction below
          }
          if (!summaryText) {
            summaryText = buildDeterministicCompactionSummary({ messages: plainHistory, focus });
          }
        }

        const { compactedMessages, meta } = compactMessageHistory({
          messages: existingMessages,
          summaryText,
          checkpointId: generateEntityId('ckpt'),
          modelUsed,
          focus,
          keepTailCount: existingMessages.length > 2 ? 1 : 0,
        });

        const finalizedMessages: AgentMessage[] = compactedMessages.map((m) => ({
          ...m,
          sessionId,
          modelUsed: m.compaction ? modelUsed : m.modelUsed,
        }));

        const now = new Date().toISOString();
        setWorkspace((prev) => ({
          ...prev,
          sessions: prev.sessions.map((s) =>
            s.id === sessionId
              ? { ...s, messageCount: finalizedMessages.length, updatedAt: now }
              : s,
          ),
          messagesBySession: {
            ...prev.messagesBySession,
            [sessionId]: finalizedMessages,
          },
        }));

        return { ok: true, savedTokens: meta.savedTokens };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to compact session.';
        setAgentError(msg);
        return { ok: false, savedTokens: 0, error: msg };
      } finally {
        setIsRunningAgent(false);
      }
    },
    [workspace],
  );

  // Execute a Scheduled Automation Live (optionally gated by zero-token Decision Model)
  const runAutomationNow = useCallback(
    async (
      job: AutomationJob,
    ): Promise<{ ok: boolean; sessionId: string; codeProjectId?: string }> => {
      setRunningAutomationId(job.id);

      if (job.decisionCondition?.trim()) {
        try {
          const gateRes = await fetch('/api/decision/automation-gate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: job.name,
              prompt: job.prompt,
              conditionPrompt: job.decisionCondition,
              lastRunSummary: job.lastRunSummary,
            }),
          });
          if (gateRes.ok) {
            const gate = (await gateRes.json()) as {
              shouldRun: boolean;
              probability: number;
            };
            if (!gate.shouldRun) {
              const now = new Date().toISOString();
              const skipSummary = `Skipped by Decision Model gate (p=${gate.probability.toFixed(2)}, 0 LLM output tokens spent).`;
              const skipLog: ScheduledRunLog = {
                id: generateEntityId('run'),
                jobId: job.id,
                jobName: job.name,
                sessionId: activeSessionId,
                codeProjectId: job.targetType === 'code_project' ? job.codeProjectId : undefined,
                summary: skipSummary,
                status: 'skipped',
                ranAt: now,
              };
              setWorkspace((prev) => ({
                ...prev,
                automations: prev.automations.map((a) =>
                  a.id === job.id
                    ? {
                        ...a,
                        lastRunSummary: skipSummary,
                        nextRunAt: a.status === 'active' ? computeNextRunIso(a.cadence) : null,
                        updatedAt: now,
                      }
                    : a,
                ),
                scheduledRunLogs: [skipLog, ...prev.scheduledRunLogs].slice(0, 20),
              }));
              setRunningAutomationId(null);
              return { ok: true, sessionId: activeSessionId };
            }
          }
        } catch {
          // If gate endpoint errors, fall back to executing the job
        }
      }

      if (job.targetType === 'code_project') {
        const session = createSession(`Code Automation: ${job.name}`, 'automation');
        const allProjects = loadStoredCodeProjects();
        const targetProject =
          allProjects.find((p) => p.id === job.codeProjectId) ?? allProjects[0];

        if (!targetProject) {
          const now = new Date().toISOString();
          const failSummary = 'Code automation failed: no Code Studio project available.';
          const failLog: ScheduledRunLog = {
            id: generateEntityId('run'),
            jobId: job.id,
            jobName: job.name,
            sessionId: session.id,
            summary: failSummary,
            status: 'failed',
            ranAt: now,
          };
          setWorkspace((prev) => ({
            ...prev,
            automations: prev.automations.map((a) =>
              a.id === job.id
                ? { ...a, lastRunSummary: failSummary, updatedAt: now }
                : a,
            ),
            scheduledRunLogs: [failLog, ...prev.scheduledRunLogs].slice(0, 20),
          }));
          setRunningAutomationId(null);
          return { ok: false, sessionId: session.id };
        }

        const codeAction = job.codeAction ?? 'audit_and_tests';
        let reportMarkdown = '';
        let summary = '';
        let ok = false;

        try {
          if (codeAction === 'audit_and_tests') {
            const audit = auditProjectDefects(targetProject.files);
            const verifyRes = await fetch('/api/code/verify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ files: targetProject.files, runTests: true }),
            });
            const verify = (await verifyRes.json()) as CodeVerifyResult & { error?: string };
            if (!verifyRes.ok) {
              throw new Error(verify.error || `Sandbox verify failed (${verifyRes.status}).`);
            }

            ok = true;
            summary = `${targetProject.name}: ${audit.criticalCount} critical, ${audit.warningCount} warning defects · ${
              verify.ok ? 'Sandbox tests passed' : `Checks failed (exit ${verify.exitCode})`
            } (0 LLM tok)`;

            const defectBullets =
              audit.defects.length > 0
                ? audit.defects
                    .slice(0, 8)
                    .map((d) => `- **${d.severity.toUpperCase()}** \`${d.path}:${d.line}\` (${d.ruleId}): ${d.message}`)
                    .join('\n')
                : '- No static defects or missing test files detected.';

            reportMarkdown = [
              `### Engineering Audit: ${targetProject.name}`,
              `- **Static Defects:** ${audit.criticalCount} critical, ${audit.warningCount} warnings, ${audit.infoCount} info (${audit.untestedSourceCount} untested modules)`,
              `- **Sandbox Verification:** ${verify.summary} (exit ${verify.exitCode}, ${verify.durationMs}ms)`,
              '',
              '#### Top Findings',
              defectBullets,
            ].join('\n');
          } else {
            const auditBefore = auditProjectDefects(targetProject.files);
            const effectivePrompt =
              codeAction === 'audit_and_fix'
                ? `${job.prompt}\n\n${buildDefectFixPrompt(auditBefore.defects, null)}`
                : job.prompt;

            const agentRes = await fetch('/api/code/agent', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                projectName: targetProject.name,
                prompt: effectivePrompt,
                files: targetProject.files,
                mode: 'build',
                thinkingLevel: workspace.soul.defaultThinkingLevel,
                webSearchMode: 'off',
                autoRunTests: true,
              }),
            });
            const payload = (await agentRes.json()) as CodeAgentResponse & { error?: string };
            if (!agentRes.ok) {
              throw new Error(payload.error || `Code Agent automation failed (${agentRes.status}).`);
            }

            const nowIso = new Date().toISOString();
            if (payload.diffs.length > 0) {
              const updatedProjects = allProjects.map((p) => {
                if (p.id !== targetProject.id) return p;
                const checkpoint = {
                  id: generateEntityId('cp'),
                  label: `Automation: ${job.name.slice(0, 34)}`,
                  createdAt: nowIso,
                  files: targetProject.files.map((f) => ({ ...f })),
                };
                return {
                  ...p,
                  files: payload.updatedFiles,
                  checkpoints: [checkpoint, ...p.checkpoints].slice(0, 8),
                  updatedAt: nowIso,
                };
              });
              saveStoredCodeProjects(updatedProjects);
            }

            ok = payload.verifyResult ? payload.verifyResult.ok : true;
            summary = `${targetProject.name}: ${payload.diffs.length} file(s) updated · ${
              payload.verifyResult ? payload.verifyResult.summary : 'Completed'
            }`;
            reportMarkdown = [
              `### Code Agent Automation: ${targetProject.name}`,
              `- **Files Changed:** ${payload.diffs.length}`,
              payload.verifyResult
                ? `- **Verification:** ${payload.verifyResult.summary} (exit ${payload.verifyResult.exitCode})`
                : '',
              '',
              payload.reply,
            ]
              .filter(Boolean)
              .join('\n');
          }
        } catch (err) {
          ok = false;
          summary = `Engineering run failed: ${err instanceof Error ? err.message : 'Unknown error'}`;
          reportMarkdown = summary;
        }

        const now = new Date().toISOString();
        const reportMsg: AgentMessage = {
          id: generateEntityId('msg'),
          sessionId: session.id,
          role: 'assistant',
          content: reportMarkdown,
          createdAt: now,
        };
        const nextCount = ok ? job.runCount + 1 : job.runCount;
        const runLog: ScheduledRunLog = {
          id: generateEntityId('run'),
          jobId: job.id,
          jobName: job.name,
          sessionId: session.id,
          codeProjectId: targetProject.id,
          summary,
          status: ok ? 'completed' : 'failed',
          ranAt: now,
        };

        setWorkspace((prev) => ({
          ...prev,
          sessions: prev.sessions.map((s) =>
            s.id === session.id
              ? { ...s, summary: summary.slice(0, 160), messageCount: 1, updatedAt: now }
              : s,
          ),
          messagesBySession: {
            ...prev.messagesBySession,
            [session.id]: [...(prev.messagesBySession[session.id] ?? []), reportMsg],
          },
          automations: prev.automations.map((a) =>
            a.id === job.id
              ? {
                  ...a,
                  lastRunSummary: summary,
                  runCount: nextCount,
                  nextRunAt: a.status === 'active' ? computeNextRunIso(a.cadence) : null,
                  updatedAt: now,
                }
              : a,
          ),
          scheduledRunLogs: [runLog, ...prev.scheduledRunLogs].slice(0, 20),
        }));

        if (user?.emailVerified && cloudSynced) {
          void recordAutomationRunToCloud(user.uid, job.id, summary, nextCount);
        }

        setRunningAutomationId(null);
        return { ok, sessionId: session.id, codeProjectId: targetProject.id };
      }

      const session = createSession(`Automation: ${job.name}`, 'automation');
      const result = await runAgentMission({
        prompt: job.prompt,
        sessionId: session.id,
        thinkingLevel: workspace.soul.defaultThinkingLevel,
        enableWebSearch: workspace.soul.enableWebSearch,
      });

      const now = new Date().toISOString();
      const summary =
        result.ok && result.response
          ? result.response.reply.replace(/[#*_`]/g, '').slice(0, 220)
          : `Run failed: ${result.error ?? 'Unknown error'}`;

      const nextCount = result.ok ? job.runCount + 1 : job.runCount;
      const runLog: ScheduledRunLog = {
        id: generateEntityId('run'),
        jobId: job.id,
        jobName: job.name,
        sessionId: session.id,
        summary,
        status: result.ok ? 'completed' : 'failed',
        ranAt: now,
      };

      setWorkspace((prev) => ({
        ...prev,
        automations: prev.automations.map((a) =>
          a.id === job.id
            ? {
                ...a,
                lastRunSummary: summary,
                runCount: nextCount,
                nextRunAt: a.status === 'active' ? computeNextRunIso(a.cadence) : null,
                updatedAt: now,
              }
            : a,
        ),
        scheduledRunLogs: [runLog, ...prev.scheduledRunLogs].slice(0, 20),
      }));

      if (user?.emailVerified && cloudSynced) {
        void recordAutomationRunToCloud(user.uid, job.id, summary, nextCount);
      }

      setRunningAutomationId(null);
      return result;
    },
    [activeSessionId, createSession, runAgentMission, workspace.soul, user, cloudSynced],
  );

  const runDueAutomationsNow = useCallback(async () => {
    const nowMs = Date.now();
    const dueJobs = workspace.automations.filter(
      (j) =>
        j.status === 'active' &&
        j.cadence !== 'manual' &&
        (!j.nextRunAt || new Date(j.nextRunAt).getTime() <= nowMs),
    );
    for (const job of dueJobs) {
      await runAutomationNow(job);
    }
    return dueJobs.length;
  }, [workspace.automations, runAutomationNow]);

  // Live Scheduled Task Auto-Runner (fires active autoRun tasks when due while app is open)
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (runningAutomationId || isRunningAgent) return;
      const nowMs = Date.now();
      const dueJob = workspace.automations.find(
        (j) =>
          j.status === 'active' &&
          j.autoRun &&
          j.cadence !== 'manual' &&
          j.nextRunAt &&
          new Date(j.nextRunAt).getTime() <= nowMs,
      );
      if (dueJob) {
        void runAutomationNow(dueJob);
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [workspace.automations, runningAutomationId, isRunningAgent, runAutomationNow]);

  return {
    workspace,
    activeSessionId,
    setActiveSessionId,
    activeArtifactId,
    setActiveArtifactId,
    user,
    googleAccessToken,
    clearGoogleAccessToken,
    authReady,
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
  };
}
