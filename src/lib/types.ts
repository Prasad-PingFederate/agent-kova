export type ThinkingDepth = 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';

export type AutonomyMode = 'supervised' | 'balanced' | 'autonomous';

export type MemoryCategory = 'preference' | 'fact' | 'procedure' | 'project';

export type SkillCategory = 'research' | 'engineering' | 'strategy' | 'operations' | 'custom';

export type AutomationCadence = 'hourly' | 'daily' | 'weekly' | 'manual';

export type ArtifactKind = 'markdown' | 'code' | 'table' | 'plan';

export type WorkspaceView =
  | 'workspace'
  | 'workflows'
  | 'code'
  | 'ci_autopilot'
  | 'terminal'
  | 'sales'
  | 'minis'
  | 'creative'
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
  codeProjectId?: string;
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
  openrouterMaxUsd?: number;
  openrouterSpentUsd?: number;
  openrouterRequests?: number;
  openrouterLocked?: boolean;
  updatedAt: string;
}

export interface OpenRouterModelInfo {
  id: string;
  name: string;
  description?: string;
  contextLength: number;
  promptUsdPer1M: number;
  completionUsdPer1M: number;
  inputPricePerToken: number;
  outputPricePerToken: number;
  isFree: boolean;
  supportsTools: boolean;
  supportsReasoning: boolean;
  featuredRank: number;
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

export type ChatAttachmentKind = 'image' | 'pdf' | 'audio' | 'text' | 'binary';

export interface ChatAttachmentRef {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: ChatAttachmentKind;
  previewDataUrl?: string;
}

export interface ChatAttachment extends ChatAttachmentRef {
  base64Data?: string;
  textContent?: string;
}

export interface AgentMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  attachments?: ChatAttachmentRef[];
  thinkingTrace?: string;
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
  compaction?: CompactionMetadata;
  pendingApprovals?: PendingApprovalAction[];
  telemetrySummary?: TelemetrySummary;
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
  targetType?: 'workspace' | 'code_project';
  codeProjectId?: string;
  codeAction?: 'audit_and_tests' | 'audit_and_fix' | 'build_feature';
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

export type ActionApprovalCategory =
  | 'external_send'
  | 'delete_data'
  | 'share_publish'
  | 'settings_change'
  | 'schedule_automation'
  | 'workspace_mutation'
  | 'read_only';

export type AskBeforeMode = 'risky_changes' | 'every_change';
export type ApprovalGrantScope = 'once' | 'conversation' | 'always';
export type ApprovalResolutionStatus =
  | 'allowed_once'
  | 'allowed_conversation'
  | 'allowed_always'
  | 'rejected'
  | 'blocked';

export interface ApprovalPolicyConfig {
  askBefore: AskBeforeMode;
  blockedCategories: ActionApprovalCategory[];
  alwaysAllowedTools: string[];
  conversationAllowedTools: Record<string, string[]>;
}

export interface ApprovalAuditEntry {
  id: string;
  actionId: string;
  toolName: string;
  category: ActionApprovalCategory;
  actionSummary: string;
  sessionId: string;
  decision: ApprovalResolutionStatus;
  reason: string;
  timestamp: string;
}

export interface PendingApprovalAction {
  id: string;
  toolName: string;
  actionSummary: string;
  reason: string;
  args: Record<string, unknown>;
  category?: ActionApprovalCategory;
  riskLevel?: 'high' | 'medium' | 'low';
  target?: string;
  hardBlocked?: boolean;
  sessionId?: string;
  createdAt?: string;
}

export interface TelemetrySummary {
  runId: string;
  totalDurationMs: number;
  toolCount: number;
  errorCount: number;
  loopPrevented: boolean;
  checkpointSaved: boolean;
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
  attachments?: ChatAttachment[];
  executionMode?: ExecutionMode;
  contextBrief?: string;
  approvedActionIds?: string[];
  approvalPolicy?: Partial<ApprovalPolicyConfig>;
  engine?: LlmEngineMode;
  openrouterModel?: string;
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
  thinkingTrace?: string;
  pendingApprovals?: PendingApprovalAction[];
  telemetrySummary?: TelemetrySummary;
}

export interface MonitorSuggestedTask {
  title: string;
  notes: string;
}

export type ComputerUseActionType =
  | 'click'
  | 'type'
  | 'scroll'
  | 'hotkey'
  | 'navigate'
  | 'shell'
  | 'workspace_task'
  | 'workspace_email'
  | 'workspace_event';

export interface ComputerUseAction {
  stepNumber: number;
  actionType: ComputerUseActionType;
  targetLabel: string;
  xPercent?: number;
  yPercent?: number;
  value?: string;
  rationale: string;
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
  computerActions?: ComputerUseAction[];
  suggestedTasks: MonitorSuggestedTask[];
  proposedEmail?: {
    to: string;
    subject: string;
    body: string;
  };
  proposedEvent?: {
    summary: string;
    date: string;
    startTime: string;
    endTime: string;
    description?: string;
  };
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
  attachments?: ChatAttachmentRef[];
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
  thinkingTrace?: string;
  compaction?: CompactionMetadata;
  createdAt: string;
}

export interface CodeProjectGitHubLink {
  owner: string;
  repo: string;
  branch: string;
  defaultBranch?: string;
  subdir?: string;
  lastCommitSha?: string;
  lastSyncedAt?: string;
  repoUrl?: string;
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
  githubLink?: CodeProjectGitHubLink;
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
  attachments?: ChatAttachment[];
  autoRunTests?: boolean;
  engine?: LlmEngineMode;
  openrouterModel?: string;
}

export type CodeDefectSeverity = 'critical' | 'warning' | 'info';
export type CodeDefectCategory = 'security' | 'reliability' | 'quality' | 'coverage';

export interface CodeDefect {
  id: string;
  path: string;
  line: number;
  column: number;
  severity: CodeDefectSeverity;
  category: CodeDefectCategory;
  ruleId: string;
  title: string;
  message: string;
  suggestion: string;
  snippet: string;
}

export interface CodeSymbolInfo {
  name: string;
  kind: 'function' | 'class' | 'interface' | 'type' | 'const' | 'handler';
  line: number;
  exported: boolean;
}

export interface CodeFeatureModule {
  path: string;
  language: string;
  lineCount: number;
  isTestFile: boolean;
  hasTests: boolean;
  testFilePath?: string;
  symbols: CodeSymbolInfo[];
}

export interface CodeAuditResult {
  defects: CodeDefect[];
  features: CodeFeatureModule[];
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  untestedSourceCount: number;
  summary: string;
}

export interface CodeAgentResponse {
  reply: string;
  mode: CodeAgentMode;
  modelUsed: string;
  durationMs: number;
  updatedFiles: VirtualProjectFile[];
  diffs: CodeFileDiff[];
  verifyResult?: CodeVerifyResult;
  auditResult?: CodeAuditResult;
  toolTraces: ToolTraceStep[];
  citations: CitationLink[];
  searchQueries: string[];
  fetchedUrls: string[];
  tokenUsage: TokenUsageSummary;
  thinkingTrace?: string;
}

export type LlmEngineMode = 'cloud_gemini' | 'cloud_open' | 'local_llm' | 'openrouter';

export type CloudOpenProviderId = 'huggingface' | 'nvidia' | 'openrouter' | 'groq';

export type LocalLlmProviderId =
  | 'ollama'
  | 'lmstudio'
  | 'vllm'
  | 'llamacpp'
  | 'jan'
  | 'localai'
  | 'ergo'
  | 'custom';

export interface DiscoveredLocalModel {
  id: string;
  name: string;
  provider: LocalLlmProviderId;
  parameterSize?: string;
  quantization?: string;
  sizeBytes?: number;
  family?: string;
}

export interface LlmRuntimeConfig {
  engine: LlmEngineMode;
  cloudProvider?: CloudOpenProviderId;
  cloudModel?: string;
  cloudRoutingPreference?: 'default' | 'fastest' | 'cheapest';
  openrouterModel?: string;
  openrouterMaxUsd?: number;
  provider: LocalLlmProviderId;
  baseUrl: string;
  model: string;
  contextWindow: number;
  temperature: number;
  autoCompactEnabled: boolean;
  autoCompactThreshold: number;
  toolCallingMode: 'auto' | 'native' | 'prompt_fallback';
  discoveredModels: DiscoveredLocalModel[];
  lastConnectedAt?: string;
}

export interface CompactionMetadata {
  compactedMessageCount: number;
  tokensBefore: number;
  tokensAfter: number;
  savedTokens: number;
  focus?: string;
  modelUsed: string;
  compactedAt: string;
}

export interface CompactionResponse {
  summary: string;
  tokensBefore: number;
  tokensAfter: number;
  savedTokens: number;
  modelUsed: string;
  durationMs: number;
  tokenUsage?: TokenUsageSummary;
}

export type SalesStage =
  | 'new'
  | 'researched'
  | 'contacted'
  | 'replied'
  | 'followup'
  | 'meeting'
  | 'won'
  | 'lost';

export type SalesOutreachChannel = 'email' | 'followup_1' | 'followup_2' | 'linkedin' | 'call_script';

export type SalesRunAction =
  | 'prospect'
  | 'research'
  | 'outreach'
  | 'objections'
  | 'find_emails'
  | 'analyze_my_site'
  | 'analyze_reply'
  | 'qualify'
  | 'proposal'
  | 'call_prep';

export type SalesReplyIntent =
  | 'hot_deal'
  | 'interested'
  | 'question'
  | 'objection'
  | 'referral'
  | 'out_of_office'
  | 'not_interested';

export interface SalesQualificationScorecard {
  overallScore: number; // 0-100
  verdict: 'pursue_now' | 'nurture' | 'disqualify';
  painAndNeed: string;
  economicBuyer: string;
  budgetAndRoi: string;
  timelineAndUrgency: string;
  championPath: string;
  competitiveLandscape: string;
  riskFlags: string[];
  recommendedClosingMove: string;
  qualifiedAt: string;
}

export interface SalesMutualActionStep {
  step: string;
  owner: 'Seller' | 'Buyer' | 'Joint';
  targetWindow: string;
  completed?: boolean;
}

export interface SalesProposalDoc {
  title: string;
  executiveSummary: string;
  costOfInaction: string;
  proposedSolution: string;
  pricingOptions: Array<{
    tierName: string;
    price: string;
    deliverables: string[];
  }>;
  expectedRoi: string;
  implementationTimeline: string;
  mutualActionPlan: SalesMutualActionStep[];
  negotiationGuardrails: string[];
  closingEmailSubject: string;
  closingEmailBody: string;
  generatedAt: string;
}

export interface SalesCallPlaybook {
  callObjective: string;
  permissionOpener: string;
  discoveryQuestions: string[];
  valueProofPoints: string[];
  demoTalkTrack: string[];
  trialCloseQuestions: string[];
  nextStepLockIn: string;
  generatedAt: string;
}

export interface DiscoveredBusinessEmail {
  email: string;
  sourceUrl: string;
  sourceType: 'mailto' | 'webpage' | 'jsonld' | 'search';
  label?: string;
  confidence: 'high' | 'medium';
}

export interface SalesEmailLogEntry {
  id: string;
  direction: 'outbound' | 'inbound';
  from: string;
  to: string;
  subject: string;
  body: string;
  snippet?: string;
  timestamp: string;
  gmailMessageId?: string;
  gmailThreadId?: string;
  rfcMessageId?: string;
}

export interface SalesReplyAnalysis {
  intent: SalesReplyIntent;
  dealTemperature: 'hot' | 'warm' | 'cold';
  confidence: number;
  summary: string;
  buyerNeeds: string[];
  recommendedStage: SalesStage;
  nextBestAction: string;
  suggestedSubject: string;
  suggestedReplyBody: string;
  analyzedAt: string;
}

export interface SalesOfferProfile {
  productName: string;
  productUrl?: string;
  valueProposition: string;
  targetIcp: string;
  geography: string;
  pricePoint: string;
  senderName: string;
  senderRole: string;
  bookingLink: string;
}

export interface SalesObjectionCounter {
  objection: string;
  rebuttal: string;
}

export interface SalesResearchDossier {
  summary: string;
  howWeHelp?: string;
  goodPoints: string[];
  gapsAndCons: string[];
  buyingSignals: string[];
  techAndPricingNotes: string[];
  recommendedHook: string;
  objections: SalesObjectionCounter[];
  sources: CitationLink[];
  researchedAt: string;
}

export interface SalesOutreachTouch {
  id: string;
  channel: SalesOutreachChannel;
  label: string;
  dayOffset: number;
  subject: string;
  body: string;
  sentAt?: string;
  gmailMessageId?: string;
  gmailThreadId?: string;
}

export type SalesVoiceMode = 'agent_call' | 'transcribe_live' | 'translate_live';

export type SalesVoiceMissionId =
  | 'cold_outreach'
  | 'price_negotiation'
  | 'proposal_closing'
  | 'ivr_gatekeeper'
  | 'demo_booking';

export interface SalesVoiceTranscriptEntry {
  id: string;
  speaker: 'agent' | 'prospect' | 'system' | 'translation';
  text: string;
  timestamp: string;
  dtmfTone?: string;
}

export interface SalesVoiceCallAnalysis {
  outcome: 'meeting_booked' | 'interested_followup' | 'callback_requested' | 'objection_raised' | 'voicemail_or_ivr' | 'not_interested';
  sentiment: 'positive' | 'neutral' | 'skeptical' | 'negative';
  summary: string;
  keyTakeaways: string[];
  objectionsRaised: string[];
  actionItems: string[];
  recommendedStage: SalesStage;
  followUpEmailSubject: string;
  followUpEmailBody: string;
  analyzedAt: string;
}

export interface SalesVoiceCallLog {
  id: string;
  mode: SalesVoiceMode | 'uploaded_recording' | 'pstn_dial';
  missionId: SalesVoiceMissionId;
  phoneNumber?: string;
  voiceName?: string;
  targetLanguage?: string;
  modelUsed: string;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  dtmfSent?: string[];
  handoffRequested?: boolean;
  twilioCallSid?: string;
  transcript: SalesVoiceTranscriptEntry[];
  rawTranscriptText: string;
  analysis?: SalesVoiceCallAnalysis;
}

export interface SalesVoicePresetOption {
  id: string;
  displayName: string;
  description: string;
  gender?: string;
  languageCode?: string;
  accent?: string;
}

export interface SalesLead {
  id: string;
  companyName: string;
  websiteUrl: string;
  industry: string;
  location: string;
  stage: SalesStage;
  fitScore: number;
  estimatedDealValue?: string;
  estimatedValueInr?: number;
  contactName?: string;
  contactRole?: string;
  contactEmail?: string;
  contactPhone?: string;
  discoveredEmails?: DiscoveredBusinessEmail[];
  contactPageUrl?: string;
  buyingSignalSummary: string;
  notes: string;
  nextFollowUpDate?: string;
  dossier?: SalesResearchDossier;
  qualification?: SalesQualificationScorecard;
  proposal?: SalesProposalDoc;
  callPlaybook?: SalesCallPlaybook;
  outreachSequence: SalesOutreachTouch[];
  emailHistory?: SalesEmailLogEntry[];
  callLogs?: SalesVoiceCallLog[];
  lastGmailThreadId?: string;
  latestReplyAnalysis?: SalesReplyAnalysis;
  hasUnreadReply?: boolean;
  sources: CitationLink[];
  createdAt: string;
  updatedAt: string;
}

export interface SalesRunResponse {
  action: SalesRunAction;
  leads?: Array<Omit<SalesLead, 'id' | 'stage' | 'notes' | 'outreachSequence' | 'createdAt' | 'updatedAt'>>;
  dossier?: SalesResearchDossier;
  qualification?: SalesQualificationScorecard;
  proposal?: SalesProposalDoc;
  callPlaybook?: SalesCallPlaybook;
  outreachSequence?: SalesOutreachTouch[];
  objections?: SalesObjectionCounter[];
  discoveredEmails?: DiscoveredBusinessEmail[];
  contactPageUrl?: string;
  crawledPages?: string[];
  suggestedOffer?: Partial<SalesOfferProfile>;
  replyAnalysis?: SalesReplyAnalysis;
  sources: CitationLink[];
  modelUsed: string;
  durationMs: number;
  tokenUsage?: TokenUsageSummary;
}




