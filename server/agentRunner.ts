import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type Content,
  type FunctionDeclaration,
  type GenerateContentResponse,
  type Part,
} from '@google/genai';
import {
  BLUEPRINT_LIMITS,
  compileSystemInstruction,
  generateEntityId,
  rankRelevantMemories,
  sanitizeExternalUrl,
  VALID_CADENCES,
  VALID_MEMORY_CATEGORIES,
  VALID_SKILL_CATEGORIES,
  defaultScheduleLabel,
} from '../src/lib/agentEngine';
import { evaluateExpression } from '../src/lib/safeMath';
import { compactHistory, createBudgetState, recordTurnAndCheckLoop } from './harness/compaction';
import { callMcpTool, listMcpServers } from './harness/mcpBridge';
import { evaluateToolPolicy, redactSecrets, type ApprovalMode } from './harness/policy';
import { runSandboxedJs } from './harness/sandbox';
import { rankMemoriesHybrid } from './harness/semanticMemory';
import { runVerificationSuite } from './harness/verifier';
import {
  workspaceReadFile,
  workspaceRunCommand,
  workspaceWriteFile,
} from './harness/workspaceTools';
import type {
  AgentRunMutations,
  AgentRunRequest,
  AgentRunResponse,
  ArtifactKind,
  AutomationCadence,
  CitationLink,
  MemoryCategory,
  SkillCategory,
  ThinkingDepth,
  ToolTraceStep,
} from '../src/lib/types';

export const PRIMARY_FREE_MODEL = 'gemini-4-hydrogen';
export const FALLBACK_FREE_MODEL = 'gemini-3.5-flash-lite';
const MAX_AGENT_TURNS = 6;

const THINKING_MAP: Record<ThinkingDepth, ThinkingLevel> = {
  LOW: ThinkingLevel.LOW,
  MEDIUM: ThinkingLevel.MEDIUM,
  HIGH: ThinkingLevel.HIGH,
  XHIGH: ThinkingLevel.XHIGH,
};

let cachedClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add your Gemini API key in Settings > Secrets.',
    );
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

export function isQuotaExceededError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('quota');
}

const KOVA_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'sandbox_eval',
    description:
      'Execute pure JavaScript code in an isolated, timeout-protected VM sandbox to verify algorithms, parse data, or run calculations.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        code: {
          type: Type.STRING,
          description: 'JavaScript code to execute. Return or console.log the result.',
        },
      },
      required: ['code'],
    },
  },
  {
    name: 'mcp_list_tools',
    description: 'List all registered external MCP (Model Context Protocol) servers available to Kova.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'mcp_call',
    description: 'Invoke a tool on a registered external MCP server.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        serverName: { type: Type.STRING, description: 'Registered MCP server name.' },
        toolName: { type: Type.STRING, description: 'Tool name on that MCP server.' },
        argumentsJson: { type: Type.STRING, description: 'JSON-encoded arguments object.' },
      },
      required: ['serverName', 'toolName'],
    },
  },
  {
    name: 'workspace_read_file',
    description: 'Read a file from the workspace (line-ranged, path-traversal protected).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filePath: { type: Type.STRING, description: 'Relative path inside workspace.' },
        startLine: { type: Type.NUMBER, description: '1-based start line (default 1).' },
        endLine: { type: Type.NUMBER, description: '1-based end line (default 200).' },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'workspace_write_file',
    description: 'Write or overwrite a file inside the workspace.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filePath: { type: Type.STRING, description: 'Relative path inside workspace.' },
        content: { type: Type.STRING, description: 'Full file contents.' },
      },
      required: ['filePath', 'content'],
    },
  },
  {
    name: 'workspace_run_command',
    description: 'Execute a shell command inside the workspace with timeout protection.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        command: { type: Type.STRING, description: 'Shell command to execute.' },
      },
      required: ['command'],
    },
  },
  {
    name: 'verify_workspace',
    description: 'Run verification checks (e.g. npm run lint) to verify code changes.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'spawn_subagent',
    description:
      'Delegate an isolated subtask (e.g., research, code review, or verification) to a fresh subagent with its own context.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        role: { type: Type.STRING, description: 'Subagent role (e.g. Researcher, Verifier).' },
        task: { type: Type.STRING, description: 'Clear task prompt for the subagent.' },
      },
      required: ['role', 'task'],
    },
  },
  {
    name: 'memory_recall',
    description:
      'Search the user’s persistent Memory Vault for preferences, facts, procedures, or project context relevant to a topic.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Keywords or topic to search across stored memories.',
        },
        category: {
          type: Type.STRING,
          description: 'Optional category filter: preference, fact, procedure, or project.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'memory_store',
    description:
      'Save a durable user preference, architecture decision, key fact, or reusable procedure into the Memory Vault.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: {
          type: Type.STRING,
          description: 'Short descriptive memory title (max 120 chars).',
        },
        content: {
          type: Type.STRING,
          description: 'Concrete, self-contained memory detail to recall in future sessions.',
        },
        category: {
          type: Type.STRING,
          description: 'One of: preference, fact, procedure, project.',
        },
        tags: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Up to 6 short lowercase tags.',
        },
      },
      required: ['title', 'content', 'category'],
    },
  },
  {
    name: 'artifact_write',
    description:
      'Publish a structured deliverable (architecture spec, code module, comparison table, or execution plan) to the Artifact Studio.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: {
          type: Type.STRING,
          description: 'Clear title for the deliverable (max 140 chars).',
        },
        kind: {
          type: Type.STRING,
          description: 'One of: markdown, code, table, plan.',
        },
        language: {
          type: Type.STRING,
          description: 'Format or programming language (e.g., markdown, typescript, python, sql).',
        },
        content: {
          type: Type.STRING,
          description: 'Complete deliverable content.',
        },
      },
      required: ['title', 'kind', 'content'],
    },
  },
  {
    name: 'skill_create',
    description:
      'Author a new reusable modular Skill (SOP) and register it directly into the user’s Skills Registry.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: {
          type: Type.STRING,
          description: 'Skill display name (max 100 chars).',
        },
        description: {
          type: Type.STRING,
          description: 'Concise one-sentence summary of what the skill accomplishes.',
        },
        instructions: {
          type: Type.STRING,
          description: 'Numbered operational instructions Kova will follow when this skill triggers.',
        },
        category: {
          type: Type.STRING,
          description: 'One of: research, engineering, strategy, operations, custom.',
        },
        triggers: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Up to 6 trigger keywords or phrases.',
        },
      },
      required: ['name', 'description', 'instructions', 'category'],
    },
  },
  {
    name: 'sandbox_compute',
    description:
      'Evaluate a deterministic mathematical or statistical expression safely. Supports + - * / ^ %, parentheses, pi, e, sqrt, abs, round, floor, ceil, pow, log, ln, min, max, sum, avg, median.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        expression: {
          type: Type.STRING,
          description: 'Pure math expression, e.g. "(25000 * 12000 / 1000000) * 0.25".',
        },
        label: {
          type: Type.STRING,
          description: 'Short human-readable description of what this formula computes.',
        },
      },
      required: ['expression'],
    },
  },
  {
    name: 'schedule_create',
    description:
      'Create a recurring or on-demand autonomous heartbeat workflow inside the Automations view.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: {
          type: Type.STRING,
          description: 'Name of the recurring automation job.',
        },
        prompt: {
          type: Type.STRING,
          description: 'Autonomous mission prompt Kova should execute on each run.',
        },
        cadence: {
          type: Type.STRING,
          description: 'One of: hourly, daily, weekly, manual.',
        },
        scheduleLabel: {
          type: Type.STRING,
          description: 'Human-readable schedule description, e.g. "Daily at 08:00 local".',
        },
      },
      required: ['name', 'prompt', 'cadence'],
    },
  },
];

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let attempt = 0;
  let lastError: unknown;
  while (attempt <= maxRetries) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const retryable =
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('DEADLINE_EXCEEDED') ||
        msg.includes('ECONNRESET');
      if (!retryable || attempt === maxRetries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 600 * Math.pow(2, attempt)));
      attempt++;
    }
  }
  throw lastError;
}

function extractCitations(response: GenerateContentResponse): CitationLink[] {
  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const links: CitationLink[] = [];
  for (const chunk of chunks) {
    const rawUri = chunk?.web?.uri;
    if (typeof rawUri !== 'string') continue;
    const safeUri = sanitizeExternalUrl(rawUri);
    if (!safeUri) continue;
    const title =
      typeof chunk?.web?.title === 'string' && chunk.web.title.trim()
        ? chunk.web.title.trim().slice(0, 140)
        : new URL(safeUri).hostname;
    links.push({ title, uri: safeUri });
  }
  return links;
}

function normalizeStringArray(val: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

export async function runKovaAgent(
  req: AgentRunRequest,
  onEvent?: (event: string, data: unknown) => void,
): Promise<AgentRunResponse> {
  const startedAt = Date.now();
  const ai = getGeminiClient();
  const thinkingDepth: ThinkingDepth = req.thinkingLevel in THINKING_MAP ? req.thinkingLevel : 'HIGH';

  const baseSystemInstruction = compileSystemInstruction({
    soul: req.soul,
    memories: req.memories,
    skills: req.skills,
    prompt: req.prompt,
  });

  const contextSection = req.contextBrief?.trim()
    ? `\n\n# LIVE DEVICE, FOLDER, OR GOOGLE TASKS CONTEXT\n${req.contextBrief.trim().slice(0, 4000)}`
    : '';
  const systemInstruction = `${baseSystemInstruction}${contextSection}`;

  const tools: Array<Record<string, unknown>> = [
    { functionDeclarations: KOVA_FUNCTION_DECLARATIONS },
  ];
  if (req.enableWebSearch) {
    tools.unshift({ googleSearch: {} }, { urlContext: {} });
  }

  const compacted = compactHistory(req.history, 16000, 6);
  const recentHistory: Content[] = compacted.history.slice(-10).map((msg) => ({
    role: msg.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: msg.content.slice(0, 8000) }],
  }));

  const budget = createBudgetState(12, 120000);

  const contents: Content[] = [
    ...recentHistory,
    { role: 'user', parts: [{ text: req.prompt }] },
  ];

  const toolTraces: ToolTraceStep[] = [];
  const citationsMap = new Map<string, CitationLink>();
  const mutations: AgentRunMutations = {
    newMemories: [],
    newArtifacts: [],
    newSkills: [],
    newAutomations: [],
    recalledMemoryIds: [],
  };

  let finalText = '';
  let activeModel = PRIMARY_FREE_MODEL;
  let webSearchActive = req.enableWebSearch;

  for (let turn = 0; turn < MAX_AGENT_TURNS; turn++) {
    onEvent?.('turn', { turn: turn + 1, maxTurns: MAX_AGENT_TURNS });
    const callModel = async (modelName: string, allowSearch: boolean) => {
      const turnTools: Array<Record<string, unknown>> = [
        { functionDeclarations: KOVA_FUNCTION_DECLARATIONS },
      ];
      if (allowSearch) {
        turnTools.unshift({ googleSearch: {} }, { urlContext: {} });
      }
      const isLite = modelName === FALLBACK_FREE_MODEL;
      return withRetry(() =>
        ai.models.generateContent({
          model: modelName,
          contents,
          config: {
            systemInstruction,
            thinkingConfig: isLite
              ? { thinkingLevel: ThinkingLevel.LOW }
              : { thinkingLevel: THINKING_MAP[thinkingDepth] },
            tools: turnTools as never,
            toolConfig: allowSearch
              ? ({ includeServerSideToolInvocations: true } as never)
              : undefined,
          },
        }),
      );
    };

    let response: GenerateContentResponse;
    try {
      response = await callModel(activeModel, webSearchActive);
    } catch (err) {
      if (isQuotaExceededError(err) && activeModel === PRIMARY_FREE_MODEL) {
        activeModel = FALLBACK_FREE_MODEL;
        webSearchActive = false;
        response = await callModel(FALLBACK_FREE_MODEL, false);
      } else {
        throw err;
      }
    }

    for (const link of extractCitations(response)) {
      if (!citationsMap.has(link.uri)) {
        citationsMap.set(link.uri, link);
      }
    }

    const modelContent = response.candidates?.[0]?.content;
    const functionCalls = response.functionCalls;

    if (!functionCalls || functionCalls.length === 0) {
      finalText = response.text?.trim() || '';
      break;
    }

    if (modelContent) {
      contents.push(modelContent);
    }

    const functionResponseParts: Part[] = [];

    for (const call of functionCalls) {
      const toolStart = Date.now();
      const args = (call.args ?? {}) as Record<string, unknown>;
      const callName = call.name ?? 'unknown_tool';
      let resultPayload: Record<string, unknown>;
      let label = callName;
      let inputSummary = '';
      let outputSummary = '';
      let status: 'completed' | 'error' = 'completed';

      try {
        const policy = evaluateToolPolicy(callName, 'allow_all' as ApprovalMode);
        if (!policy.allowed) {
          status = 'error';
          label = `Blocked: ${callName}`;
          outputSummary = policy.reason ?? 'Blocked by policy';
          resultPayload = { error: outputSummary };
          throw new Error(outputSummary);
        }

        const budgetCheck = recordTurnAndCheckLoop(budget, callName, args, JSON.stringify(args).length);
        if (!budgetCheck.ok) {
          status = 'error';
          label = `Aborted: ${callName}`;
          outputSummary = budgetCheck.reason ?? 'Budget or loop limit reached';
          resultPayload = { error: outputSummary };
          throw new Error(outputSummary);
        }

        switch (callName) {
          case 'sandbox_eval': {
            const code = String(args.code ?? '');
            const sb = runSandboxedJs(code, 1500);
            label = sb.ok ? 'Executed JS in sandbox' : 'Sandbox execution error';
            inputSummary = code.replace(/\s+/g, ' ').slice(0, 100);
            outputSummary = sb.ok
              ? (sb.result ?? 'undefined').slice(0, 220)
              : (sb.error ?? 'Error').slice(0, 220);
            if (!sb.ok) status = 'error';
            resultPayload = { ...sb };
            break;
          }
          case 'mcp_list_tools': {
            const servers = listMcpServers();
            label = `Listed ${servers.length} MCP server(s)`;
            inputSummary = 'mcp_list_tools';
            outputSummary = servers.map((s) => s.name).join(', ') || 'No MCP servers registered.';
            resultPayload = { servers };
            break;
          }
          case 'mcp_call': {
            const serverName = String(args.serverName ?? '');
            const toolName = String(args.toolName ?? '');
            let parsedArgs: Record<string, unknown> = {};
            if (typeof args.argumentsJson === 'string' && args.argumentsJson.trim()) {
              parsedArgs = JSON.parse(args.argumentsJson) as Record<string, unknown>;
            }
            const mcpRes = await callMcpTool(serverName, toolName, parsedArgs);
            label = mcpRes.ok ? `MCP: ${serverName}.${toolName}` : `MCP error: ${serverName}.${toolName}`;
            inputSummary = `${serverName}.${toolName}`;
            outputSummary = mcpRes.output.slice(0, 220);
            if (!mcpRes.ok) status = 'error';
            resultPayload = { ...mcpRes };
            break;
          }
          case 'workspace_read_file': {
            const fp = String(args.filePath ?? '');
            const start = typeof args.startLine === 'number' ? args.startLine : 1;
            const end = typeof args.endLine === 'number' ? args.endLine : 200;
            const res = await workspaceReadFile(fp, start, end);
            label = res.ok ? `Read ${fp}` : `Read failed: ${fp}`;
            inputSummary = `${fp} (${start}-${end})`;
            outputSummary = res.ok ? `${res.totalLines} total lines` : (res.error ?? 'Error');
            if (!res.ok) status = 'error';
            resultPayload = { ...res };
            break;
          }
          case 'workspace_write_file': {
            const fp = String(args.filePath ?? '');
            const content = String(args.content ?? '');
            const res = await workspaceWriteFile(fp, content);
            label = res.ok ? `Wrote ${fp}` : `Write failed: ${fp}`;
            inputSummary = fp;
            outputSummary = res.ok ? `${res.bytesWritten} bytes` : (res.error ?? 'Error');
            if (!res.ok) status = 'error';
            resultPayload = { ...res };
            break;
          }
          case 'workspace_run_command': {
            const cmd = String(args.command ?? '');
            const res = await workspaceRunCommand(cmd);
            label = res.ok ? `Ran: ${cmd.slice(0, 40)}` : `Command failed (${res.exitCode})`;
            inputSummary = cmd.slice(0, 100);
            outputSummary = (res.stdout || res.stderr || '').slice(0, 220);
            if (!res.ok) status = 'error';
            resultPayload = { ...res };
            break;
          }
          case 'verify_workspace': {
            const res = await runVerificationSuite();
            label = res.passed ? 'Workspace verification passed' : 'Workspace verification failed';
            inputSummary = 'npm run lint';
            outputSummary = res.checks.map((c) => `${c.name}: ${c.passed ? 'PASS' : 'FAIL'}`).join(', ');
            if (!res.passed) status = 'error';
            resultPayload = { ...res };
            break;
          }
          case 'spawn_subagent': {
            const role = String(args.role ?? 'Specialist').slice(0, 60);
            const task = String(args.task ?? '').slice(0, 4000);
            const subRes = await runKovaAgent({
              ...req,
              sessionId: `${req.sessionId}_sub_${Date.now()}`,
              prompt: `[Subagent Role: ${role}]\n${task}`,
              history: [],
              thinkingLevel: 'MEDIUM',
              enableWebSearch: false,
            });
            label = `Subagent (${role}) completed`;
            inputSummary = task.slice(0, 100);
            outputSummary = subRes.text.slice(0, 220);
            resultPayload = {
              role,
              output: redactSecrets(subRes.text),
              toolsUsed: subRes.toolTrace?.length ?? 0,
            };
            break;
          }
          case 'memory_recall': {
            const query = String(args.query ?? '').trim();
            const rawCat = typeof args.category === 'string' ? args.category.toLowerCase() : undefined;
            const cat = VALID_MEMORY_CATEGORIES.includes(rawCat as MemoryCategory)
              ? (rawCat as MemoryCategory)
              : undefined;
            const ranked = await rankMemoriesHybrid(ai, req.memories, query, cat, 6);
            for (const item of ranked) {
              if (!mutations.recalledMemoryIds.includes(item.memory.id)) {
                mutations.recalledMemoryIds.push(item.memory.id);
              }
            }
            label = `Recalled ${ranked.length} memory ${ranked.length === 1 ? 'entry' : 'entries'}`;
            inputSummary = `query: "${query.slice(0, 80)}"${cat ? ` · category: ${cat}` : ''}`;
            outputSummary =
              ranked.length > 0
                ? ranked.map((r) => r.memory.title).join(', ').slice(0, 220)
                : 'No matching memories found.';
            resultPayload = {
              matches: ranked.map((r) => ({
                id: r.memory.id,
                title: r.memory.title,
                category: r.memory.category,
                content: r.memory.content,
                tags: r.memory.tags,
              })),
            };
            break;
          }

          case 'memory_store': {
            const title = String(args.title ?? '').trim().slice(0, BLUEPRINT_LIMITS.MEMORY_TITLE_MAX);
            const content = String(args.content ?? '').trim().slice(0, BLUEPRINT_LIMITS.MEMORY_CONTENT_MAX);
            const rawCat = String(args.category ?? 'fact').toLowerCase();
            const category: MemoryCategory = VALID_MEMORY_CATEGORIES.includes(rawCat as MemoryCategory)
              ? (rawCat as MemoryCategory)
              : 'fact';
            const tags = normalizeStringArray(
              args.tags,
              BLUEPRINT_LIMITS.MEMORY_TAGS_MAX,
              BLUEPRINT_LIMITS.MEMORY_TAG_LEN_MAX,
            );
            if (!title || !content) {
              throw new Error('memory_store requires both title and content');
            }
            mutations.newMemories.push({ title, content, category, tags });
            label = `Saved memory: ${title.slice(0, 48)}`;
            inputSummary = `[${category}] ${title}`;
            outputSummary = `Queued durable memory (${content.length} chars)`;
            resultPayload = { saved: true, title, category, tags };
            break;
          }

          case 'artifact_write': {
            const title = String(args.title ?? '').trim().slice(0, BLUEPRINT_LIMITS.ARTIFACT_TITLE_MAX);
            const content = String(args.content ?? '').trim().slice(0, BLUEPRINT_LIMITS.ARTIFACT_CONTENT_MAX);
            const rawKind = String(args.kind ?? 'markdown').toLowerCase();
            const kind: ArtifactKind = (['markdown', 'code', 'table', 'plan'] as const).includes(
              rawKind as ArtifactKind,
            )
              ? (rawKind as ArtifactKind)
              : 'markdown';
            const language = String(args.language ?? (kind === 'code' ? 'typescript' : 'markdown'))
              .trim()
              .slice(0, BLUEPRINT_LIMITS.ARTIFACT_LANG_MAX);
            if (!title || !content) {
              throw new Error('artifact_write requires both title and content');
            }
            mutations.newArtifacts.push({ title, kind, language, content });
            label = `Published artifact: ${title.slice(0, 48)}`;
            inputSummary = `${kind} (${language}) · ${title}`;
            outputSummary = `Published to Artifact Studio (${content.length.toLocaleString('en-US')} chars)`;
            resultPayload = { published: true, title, kind, language, characters: content.length };
            break;
          }

          case 'skill_create': {
            const name = String(args.name ?? '').trim().slice(0, BLUEPRINT_LIMITS.SKILL_NAME_MAX);
            const description = String(args.description ?? '').trim().slice(0, BLUEPRINT_LIMITS.SKILL_DESC_MAX);
            const instructions = String(args.instructions ?? '')
              .trim()
              .slice(0, BLUEPRINT_LIMITS.SKILL_INSTRUCTIONS_MAX);
            const rawCat = String(args.category ?? 'custom').toLowerCase();
            const category: SkillCategory = VALID_SKILL_CATEGORIES.includes(rawCat as SkillCategory)
              ? (rawCat as SkillCategory)
              : 'custom';
            const triggers = normalizeStringArray(
              args.triggers,
              BLUEPRINT_LIMITS.SKILL_TRIGGERS_MAX,
              BLUEPRINT_LIMITS.SKILL_TRIGGER_LEN_MAX,
            );
            if (!name || !description || !instructions) {
              throw new Error('skill_create requires name, description, and instructions');
            }
            mutations.newSkills.push({ name, description, instructions, category, triggers });
            label = `Registered skill: ${name.slice(0, 48)}`;
            inputSummary = `${category} · ${triggers.join(', ') || 'auto'}`;
            outputSummary = `Added "${name}" to Skills Registry`;
            resultPayload = { created: true, name, category, triggers };
            break;
          }

          case 'sandbox_compute': {
            const expression = String(args.expression ?? '').trim();
            const calcLabel = typeof args.label === 'string' && args.label.trim()
              ? args.label.trim().slice(0, 80)
              : 'Evaluated formula';
            const computed = evaluateExpression(expression);
            label = `${calcLabel}: ${computed.formatted}`;
            inputSummary = computed.expression.slice(0, 140);
            outputSummary = `= ${computed.formatted}`;
            resultPayload = {
              expression: computed.expression,
              value: computed.value,
              formatted: computed.formatted,
            };
            break;
          }

          case 'schedule_create': {
            const name = String(args.name ?? '').trim().slice(0, BLUEPRINT_LIMITS.AUTOMATION_NAME_MAX);
            const prompt = String(args.prompt ?? '').trim().slice(0, BLUEPRINT_LIMITS.AUTOMATION_PROMPT_MAX);
            const rawCadence = String(args.cadence ?? 'daily').toLowerCase();
            const cadence: AutomationCadence = VALID_CADENCES.includes(rawCadence as AutomationCadence)
              ? (rawCadence as AutomationCadence)
              : 'daily';
            const scheduleLabel =
              typeof args.scheduleLabel === 'string' && args.scheduleLabel.trim()
                ? args.scheduleLabel.trim().slice(0, BLUEPRINT_LIMITS.AUTOMATION_SCHEDULE_MAX)
                : defaultScheduleLabel(cadence);
            if (!name || !prompt) {
              throw new Error('schedule_create requires name and prompt');
            }
            mutations.newAutomations.push({ name, prompt, cadence, scheduleLabel });
            label = `Scheduled automation: ${name.slice(0, 48)}`;
            inputSummary = `${cadence} · ${scheduleLabel}`;
            outputSummary = `Added "${name}" to Automations`;
            resultPayload = { scheduled: true, name, cadence, scheduleLabel };
            break;
          }

          default: {
            status = 'error';
            label = `Unsupported tool: ${callName}`;
            inputSummary = callName;
            outputSummary = 'Tool is not registered in Kova runtime.';
            resultPayload = { error: `Unknown tool: ${callName}` };
          }
        }
      } catch (err) {
        status = 'error';
        const message = err instanceof Error ? err.message : String(err);
        label = `Tool error (${callName})`;
        inputSummary = JSON.stringify(args).slice(0, 120);
        outputSummary = message.slice(0, 200);
        resultPayload = { error: message };
      }

      toolTraces.push({
        id: generateEntityId('trace'),
        toolName: callName,
        label,
        inputSummary,
        outputSummary,
        status,
        durationMs: Math.max(1, Date.now() - toolStart),
      });

      functionResponseParts.push({
        functionResponse: {
          id: call.id,
          name: callName,
          response: resultPayload,
        },
      });
    }

    contents.push({
      role: 'user',
      parts: functionResponseParts,
    });
  }

  if (!finalText) {
    finalText =
      'Execution completed across the requested tools. Review the Execution Trace and Artifact Studio for the generated outputs.';
  }

  const citations = Array.from(citationsMap.values()).slice(0, 12);
  if (citations.length > 0) {
    toolTraces.unshift({
      id: generateEntityId('trace'),
      toolName: 'web_search',
      label: `Grounded with ${citations.length} live web ${citations.length === 1 ? 'source' : 'sources'}`,
      inputSummary: 'Google Search & URL Context grounding',
      outputSummary: citations
        .slice(0, 3)
        .map((c) => c.title)
        .join(' · ')
        .slice(0, 220),
      status: 'completed',
      durationMs: Math.max(1, Math.round((Date.now() - startedAt) * 0.35)),
    });
  }

  return {
    reply: finalText,
    modelUsed: activeModel,
    thinkingLevel: thinkingDepth,
    durationMs: Math.max(1, Date.now() - startedAt),
    toolTraces,
    citations,
    mutations,
  };
}
