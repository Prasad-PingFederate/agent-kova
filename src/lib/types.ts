export type ThinkingDepth = 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';

export type AutonomyMode = 'supervised' | 'balanced' | 'autonomous';

export type MemoryCategory = 'preference' | 'fact' | 'procedure' | 'project';

export type SkillCategory = 'research' | 'engineering' | 'strategy' | 'operations' | 'custom';

export type AutomationCadence = 'hourly' | 'daily' | 'weekly' | 'manual';

export type ArtifactKind = 'markdown' | 'code' | 'table' | 'plan';

export type WorkspaceView =
  | 'workspace'
  | 'minis'
  | 'monitor'
  | 'tasks'
  | 'memory'
  | 'skills'
  | 'automations'
  | 'soul';

export type MiniCategory = 'productivity' | 'calculator' | 'learning' | 'developer' | 'custom';

export interface KovaMini {
  id: string;
  name: string;
  description: string;
  category: MiniCategory;
  prompt: string;
  html: string;
  pinned?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduledRunLog {
  id: string;
  jobId: string;
  jobName: string;
  sessionId: string;
  summary: string;
  status: 'completed' | 'failed';
  ranAt: string;
}

export interface AgentSoul {
  id: string;
  agentName: string;
  roleTitle: string;
  soulMarkdown: string;
  autonomyMode: AutonomyMode;
  defaultThinkingLevel: ThinkingDepth;
  enableWebSearch: boolean;
  autoSaveMemories: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ToolTraceStep {
  id: string;
  toolName: string;
  label: string;
  inputSummary: string;
  outputSummary: string;
  status: 'completed' | 'error';
  durationMs: number;
}

export interface CitationLink {
  title: string;
  uri: string;
}

export interface AgentMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  thinkingLevel?: ThinkingDepth;
  modelUsed?: string;
  toolTraces?: ToolTraceStep[];
  citations?: CitationLink[];
  artifactId?: string;
  durationMs?: number;
  createdAt: string;
}

export interface AgentSession {
  id: string;
  title: string;
  summary: string;
  channel: 'web' | 'automation' | 'api';
  status: 'active' | 'archived';
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryItem {
  id: string;
  title: string;
  content: string;
  category: MemoryCategory;
  source: 'user' | 'agent';
  tags: string[];
  useCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AgentSkill {
  id: string;
  name: string;
  slug: string;
  description: string;
  instructions: string;
  category: SkillCategory;
  enabled: boolean;
  triggers: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AutomationJob {
  id: string;
  name: string;
  prompt: string;
  cadence: AutomationCadence;
  scheduleLabel: string;
  status: 'active' | 'paused';
  lastRunSummary: string;
  runCount: number;
  nextRunAt?: string | null;
  autoRun?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AgentArtifact {
  id: string;
  sessionId: string;
  title: string;
  kind: ArtifactKind;
  language: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentRunMutations {
  newMemories: Array<{
    title: string;
    content: string;
    category: MemoryCategory;
    tags: string[];
  }>;
  newArtifacts: Array<{
    title: string;
    kind: ArtifactKind;
    language: string;
    content: string;
  }>;
  newSkills: Array<{
    name: string;
    description: string;
    instructions: string;
    category: SkillCategory;
    triggers: string[];
  }>;
  newAutomations: Array<{
    name: string;
    prompt: string;
    cadence: AutomationCadence;
    scheduleLabel: string;
  }>;
  recalledMemoryIds: string[];
}

export interface AgentRunRequest {
  sessionId: string;
  prompt: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  soul: AgentSoul;
  memories: MemoryItem[];
  skills: AgentSkill[];
  thinkingLevel: ThinkingDepth;
  enableWebSearch: boolean;
  contextBrief?: string;
}

export interface AgentRunResponse {
  reply: string;
  modelUsed: string;
  thinkingLevel: ThinkingDepth;
  durationMs: number;
  toolTraces: ToolTraceStep[];
  citations: CitationLink[];
  mutations: AgentRunMutations;
}

export interface MonitorSuggestedTask {
  title: string;
  notes: string;
}

export interface MonitorObservation {
  id: string;
  capturedAt: string;
  source: 'screen' | 'snapshot';
  goal: string;
  detectedActivity: string;
  screenSummary: string;
  alerts: string[];
  suggestedActions: string[];
  suggestedTasks: MonitorSuggestedTask[];
  modelUsed: string;
  durationMs: number;
}

export interface MonitorAnalyzeRequest {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  goal?: string;
  deviceContext?: string;
  source?: 'screen' | 'snapshot';
}

export interface GoogleTaskList {
  id: string;
  title: string;
  updated?: string;
}

export interface GoogleTaskItem {
  id: string;
  title: string;
  notes?: string;
  status: 'needsAction' | 'completed';
  due?: string;
  completed?: string;
  updated?: string;
}
