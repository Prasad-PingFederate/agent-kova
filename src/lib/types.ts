export type ThinkingDepth = 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';

export type AutonomyMode = 'supervised' | 'balanced' | 'autonomous';

export type MemoryCategory = 'preference' | 'fact' | 'procedure' | 'project';

export type SkillCategory = 'research' | 'engineering' | 'strategy' | 'operations' | 'custom';

export type AutomationCadence = 'hourly' | 'daily' | 'weekly' | 'manual';

export type ArtifactKind = 'markdown' | 'code' | 'table' | 'plan';

export type WorkspaceView =
  | 'workspace'
  | 'code'
  | 'minis'
  | 'monitor'
  | 'decisions'
  | 'tasks'
  | 'memory'
  | 'skills'
  | 'automations'
  | 'soul';

export type ExecutionMode = 'standard' | 'auto_decision' | 'harness';

export type WebSearchMode = 'off' | 'live' | 'deep';

export type CodeAgentMode = 'build' | 'plan';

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
  status: 'completed' | 'failed' | 'skipped';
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

export type VisionTokenMode = 'eco' | 'balanced' | 'crisp';

export interface TokenUsageSummary {
  promptTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
  costInr?: number;
}

export interface BudgetConfigState {
  maxInr: number;
  spentInr: number;
  hardStopEnabled: boolean;
  locked: boolean;
  totalPromptTokens: number;
  totalOutputTokens: number;
  totalThoughtTokens: number;
  requestCount: number;
  usdToInr: number;
  updatedAt: string;
}

export interface DecisionRoutingSummary {
  modelUsed: string;
  recommendedThinking: ThinkingDepth;
  complexityTier: string;
  needsWebSearch: boolean;
  webSearchProbability: number;
  useHarness: boolean;
  harnessProbability: number;
  selectedSkillSlugs: string[];
  durationMs: number;
  outputTokens: 0;
  estimatedInputTokens?: number;
  costInr?: number;
}

export interface HarnessCandidateSummary {
  id: string;
  angle: string;
  summary: string;
  compositeScore: number;
  accuracyScore: number;
  completenessScore: number;
  actionabilityScore: number;
  answersPromptProb: number;
  durationMs: number;
  tokenUsage: TokenUsageSummary;
}

export interface HarnessEvolutionProposal {
  target: 'skill' | 'soul' | 'memory';
  title: string;
  rationale: string;
  content: string;
  triggers?: string[];
  category?: SkillCategory | MemoryCategory;
}

export interface HarnessRunReport {
  winningCandidateId: string;
  candidates: HarnessCandidateSummary[];
  evolutionProposal?: HarnessEvolutionProposal;
}

export interface DecisionQuestionSpec {
  id: string;
  type: 'noul' | 'choice' | 'score';
  instructions: string;
  criteria?: Record<string, string> | string[];
}

export interface DecisionEvaluationRequest {
  input: string;
  questions: DecisionQuestionSpec[];
}

export interface DecisionEvaluationAnswer {
  id: string;
  type: 'noul' | 'choice' | 'score';
  noul?: number;
  choice?: string;
  score?: number;
  confidence: number;
  probabilities?: Record<string, number>;
  legend?: Record<string, string>;
}

export interface DecisionEvaluationResponse {
  modelUsed: string;
  durationMs: number;
  outputTokens: 0;
  estimatedInputTokens?: number;
  costInr?: number;
  answers: DecisionEvaluationAnswer[];
}

export interface SessionSearchIndexItem {
  id: string;
  title: string;
  summary: string;
  updatedAt: string;
  snippet: string;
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
  executionMode?: ExecutionMode;
  decisionRouting?: DecisionRoutingSummary;
  harnessReport?: HarnessRunReport;
  toolTraces?: ToolTraceStep[];
  citations?: CitationLink[];
  webSearchMode?: WebSearchMode;
  searchQueries?: string[];
  fetchedUrls?: string[];
  artifactId?: string;
  durationMs?: number;
  tokenUsage?: TokenUsageSummary;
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
  decisionCondition?: string;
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
  updatedSkills: Array<{
    slug: string;
    description?: string;
    instructions: string;
    triggers?: string[];
  }>;
  newAutomations: Array<{
    name: string;
    prompt: string;
    cadence: AutomationCadence;
    scheduleLabel: string;
  }>;
  recalledMemoryIds: string[];
  loadedSkillSlugs?: string[];
}

export interface AgentRunRequest {
  sessionId: string;
  prompt: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  soul: AgentSoul;
  memories: MemoryItem[];
  skills: AgentSkill[];
  sessionIndex?: SessionSearchIndexItem[];
  thinkingLevel: ThinkingDepth;
  enableWebSearch: boolean;
  webSearchMode?: WebSearchMode;
  referenceUrls?: string[];
  executionMode?: ExecutionMode;
  contextBrief?: string;
}

export interface AgentRunResponse {
  reply: string;
  modelUsed: string;
  thinkingLevel: ThinkingDepth;
  executionMode?: ExecutionMode;
  webSearchMode?: WebSearchMode;
  decisionRouting?: DecisionRoutingSummary;
  harnessReport?: HarnessRunReport;
  durationMs: number;
  toolTraces: ToolTraceStep[];
  citations: CitationLink[];
  searchQueries?: string[];
  fetchedUrls?: string[];
  mutations: AgentRunMutations;
  tokenUsage?: TokenUsageSummary;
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
  tokenMode?: VisionTokenMode;
  tokenUsage?: TokenUsageSummary;
}

export interface MonitorAnalyzeRequest {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  goal?: string;
  deviceContext?: string;
  source?: 'screen' | 'snapshot';
  tokenMode?: VisionTokenMode;
  previousSummary?: string;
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

export interface VirtualProjectFile {
  path: string;
  content: string;
  language?: string;
}

export interface DiffLine {
  type: 'context' | 'add' | 'remove';
  oldLine?: number;
  newLine?: number;
  text: string;
}

export interface CodeFileDiff {
  path: string;
  status: 'added' | 'modified' | 'deleted';
  additions: number;
  deletions: number;
  lines: DiffLine[];
  beforeContent: string;
  afterContent: string;
}

export interface CodeDiagnostic {
  path: string;
  line: number;
  column: number;
  message: string;
}

export interface CodeVerifyResult {
  ok: boolean;
  syntaxOk: boolean;
  testsExecuted: boolean;
  testsPassed: boolean;
  exitCode: number;
  durationMs: number;
  diagnostics: CodeDiagnostic[];
  stdout: string;
  stderr: string;
  summary: string;
}

export interface CodeProjectCheckpoint {
  id: string;
  label: string;
  createdAt: string;
  files: VirtualProjectFile[];
}

export interface CodeProjectMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  mode?: CodeAgentMode;
  webSearchMode?: WebSearchMode;
  modelUsed?: string;
  durationMs?: number;
  toolTraces?: ToolTraceStep[];
  citations?: CitationLink[];
  searchQueries?: string[];
  fetchedUrls?: string[];
  diffs?: CodeFileDiff[];
  verifyResult?: CodeVerifyResult;
  tokenUsage?: TokenUsageSummary;
  createdAt: string;
}

export interface CodeProject {
  id: string;
  name: string;
  description: string;
  template: 'typescript' | 'webapp' | 'api' | 'custom';
  files: VirtualProjectFile[];
  baselineFiles: VirtualProjectFile[];
  checkpoints: CodeProjectCheckpoint[];
  messages: CodeProjectMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface CodeAgentRequest {
  projectName: string;
  prompt: string;
  files: VirtualProjectFile[];
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  mode: CodeAgentMode;
  thinkingLevel: ThinkingDepth;
  webSearchMode: WebSearchMode;
  referenceUrls?: string[];
  autoRunTests?: boolean;
}

export interface CodeAgentResponse {
  reply: string;
  mode: CodeAgentMode;
  modelUsed: string;
  durationMs: number;
  updatedFiles: VirtualProjectFile[];
  diffs: CodeFileDiff[];
  verifyResult?: CodeVerifyResult;
  toolTraces: ToolTraceStep[];
  citations: CitationLink[];
  searchQueries: string[];
  fetchedUrls: string[];
  tokenUsage: TokenUsageSummary;
}
