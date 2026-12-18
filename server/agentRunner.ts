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
  rankSessionHistory,
  sanitizeExternalUrl,
  slugifySkillName,
  VALID_CADENCES,
  VALID_MEMORY_CATEGORIES,
  VALID_SKILL_CATEGORIES,
  defaultScheduleLabel,
} from '../src/lib/agentEngine.ts';
import {
  differentiateAt,
  evaluateExpression,
  integrateDefinite,
  solveEquationRoot,
  solveLinearSystem,
  solveQuadratic,
} from '../src/lib/safeMath.ts';
import { assertWithinBudget, recordGeminiUsage } from './budgetGuard.ts';
import {
  DEFAULT_OPENROUTER_MODEL,
  geminiDeclarationsToOpenAiTools,
  invokeOpenRouterChat,
  resolveOpenRouterModelInfo,
  type OpenRouterMessage,
} from './openRouterService.ts';
import { buildMultimodalUserParts } from '../src/lib/chatAttachments.ts';
import { describeToolStartAction, type AgentLiveEvent } from '../src/lib/liveActivity.ts';
import { extractPublicWebpage } from './webReader.ts';
import {
  executeExternalApiProxy,
  getGeminiOrGoogleApiKey,
  getServerSecretsStatus,
} from './secretsProxy.ts';
import {
  computeToolSignature,
  detectRepeatedToolLoop,
  evaluateActionApproval,
  wrapUntrustedToolOutput,
} from '../src/lib/agentGuardrails.ts';
import type {
  AgentRunMutations,
  AgentRunRequest,
  AgentRunResponse,
  ArtifactKind,
  AutomationCadence,
  CitationLink,
  MemoryCategory,
  PendingApprovalAction,
  SkillCategory,
  ThinkingDepth,
  TokenUsageSummary,
  ToolTraceStep,
  WebSearchMode,
} from '../src/lib/types.ts';

export const PRIMARY_FREE_MODEL = 'gemini-4-hydrogen';
export const FALLBACK_FREE_MODEL = 'gemini-3.5-flash-lite';
const MAX_AGENT_TURNS = 6;
const MAX_DEEP_SEARCH_TURNS = 8;
const MAX_SUBAGENT_CALLS = 3;
const MAX_WEB_RESEARCH_CALLS = 4;

export const THINKING_MAP: Record<ThinkingDepth, ThinkingLevel> = {
  LOW: ThinkingLevel.LOW,
  MEDIUM: ThinkingLevel.MEDIUM,
  HIGH: ThinkingLevel.HIGH,
  XHIGH: ThinkingLevel.XHIGH,
};

let cachedClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = getGeminiOrGoogleApiKey();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY (or GOOGLE_API_KEY) is not configured on the server. Add your key in Settings > Secrets.',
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

export function extractUsageMetadata(response: GenerateContentResponse): TokenUsageSummary {
  const meta = response.usageMetadata as
    | {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        thoughtsTokenCount?: number;
        totalTokenCount?: number;
      }
    | undefined;
  const promptTokens = Number(meta?.promptTokenCount ?? 0) || 0;
  const outputTokens = Number(meta?.candidatesTokenCount ?? 0) || 0;
  const thoughtTokens = Number(meta?.thoughtsTokenCount ?? 0) || 0;
  const totalTokens =
    Number(meta?.totalTokenCount ?? 0) || promptTokens + outputTokens + thoughtTokens;
  return { promptTokens, outputTokens, thoughtTokens, totalTokens };
}

export function addTokenUsage(target: TokenUsageSummary, delta?: TokenUsageSummary): void {
  if (!delta) return;
  target.promptTokens += delta.promptTokens;
  target.outputTokens += delta.outputTokens;
  target.thoughtTokens += delta.thoughtTokens;
  target.totalTokens += delta.totalTokens;
  if (typeof delta.costInr === 'number' && Number.isFinite(delta.costInr)) {
    target.costInr = Number(((target.costInr ?? 0) + delta.costInr).toFixed(6));
  }
}

const BASE_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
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
    name: 'session_search',
    description:
      'Search across the user’s past Kova conversation sessions and mission summaries to recover prior context without bloating the prompt.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Keywords or topic to search across previous sessions.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'skill_load',
    description:
      'Load the full SKILL.md operational instructions for a skill listed in the Available Skills Catalog (progressive disclosure).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        slug: {
          type: Type.STRING,
          description: 'Exact slug of the skill from the Available Skills Catalog.',
        },
      },
      required: ['slug'],
    },
  },
  {
    name: 'skill_create',
    description:
      'Author a new reusable modular Skill (SKILL.md playbook) and register it directly into the user’s Skills Registry.',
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
    name: 'skill_update',
    description:
      'Evolve and refine an existing modular Skill’s instructions, description, or triggers based on new lessons learned.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        slug: {
          type: Type.STRING,
          description: 'Slug or name of the existing skill to update.',
        },
        description: {
          type: Type.STRING,
          description: 'Optional updated one-sentence summary.',
        },
        instructions: {
          type: Type.STRING,
          description: 'Full improved SKILL.md instructions replacing the prior version.',
        },
        triggers: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Optional updated list of trigger keywords.',
        },
      },
      required: ['slug', 'instructions'],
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
    name: 'sandbox_compute',
    description:
      'Evaluate a deterministic mathematical, physics, or statistical expression in <1ms. Supports + - * / ^ %, scientific notation (6.626e-34), trig (sin, cos, tan, asin, acos, atan, atan2, sinh, cosh, tanh, deg2rad, rad2deg), combinatorics (fact, ncr, npr, gcd, lcm), stats (min, max, sum, avg, median, stdev, variance), and SI physics constants (c, h, hbar, g_grav, g0, k_b, q_e, ev, m_e, m_p, m_n, n_a, r_gas, eps0, mu0, sigma_sb, atm, au, ly, pc, m_earth, r_earth, m_sun, pi, e, tau, phi).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        expression: {
          type: Type.STRING,
          description: 'Pure math/physics expression, e.g. "sqrt(2 * g_grav * m_earth / r_earth)".',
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
    name: 'stem_solve',
    description:
      'Fast deterministic numerical solver (<1ms) for nonlinear equations f(x)=0 (root), definite integrals (integrate), 5-point derivatives (derivative), linear matrix systems Ax=b (linear_system), and quadratics (quadratic). Supports all scientific functions and SI physics constants.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        operation: {
          type: Type.STRING,
          description: 'One of: root, integrate, derivative, linear_system, quadratic.',
        },
        expression: {
          type: Type.STRING,
          description: 'Expression in variable (default "x"), required for root, integrate, derivative. Example: "x - 0.0934 * sin(x) - 1.2".',
        },
        variable: {
          type: Type.STRING,
          description: 'Variable symbol in expression (defaults to "x").',
        },
        min: {
          type: Type.NUMBER,
          description: 'Lower bound for root or integrate (a).',
        },
        max: {
          type: Type.NUMBER,
          description: 'Upper bound for root or integrate (b).',
        },
        x: {
          type: Type.NUMBER,
          description: 'Evaluation point x for derivative.',
        },
        matrix: {
          type: Type.ARRAY,
          items: { type: Type.ARRAY, items: { type: Type.NUMBER } },
          description: 'Square coefficient matrix A (up to 10x10) for linear_system.',
        },
        rhs: {
          type: Type.ARRAY,
          items: { type: Type.NUMBER },
          description: 'Right-hand side vector b for linear_system.',
        },
        a: {
          type: Type.NUMBER,
          description: 'Coefficient a (or lower integration bound) for quadratic.',
        },
        b: {
          type: Type.NUMBER,
          description: 'Coefficient b (or upper integration bound) for quadratic.',
        },
        c: {
          type: Type.NUMBER,
          description: 'Constant term c for quadratic.',
        },
      },
      required: ['operation'],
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

const DELEGATE_TASK_DECLARATION: FunctionDeclaration = {
  name: 'delegate_task',
  description:
    'Spawn an isolated child Hermes-style subagent with a clean fresh context window to execute a focused subtask (research slice, risk audit, calculation, or draft section) and return a concise synthesis without bloating the main thread.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      goal: {
        type: Type.STRING,
        description: 'Specific self-contained objective for the isolated subagent.',
      },
      context: {
        type: Type.STRING,
        description: 'Essential context or constraints the subagent needs.',
      },
      depth: {
        type: Type.STRING,
        description: 'Reasoning budget for the subagent: LOW or MEDIUM (defaults to LOW to save tokens).',
      },
    },
    required: ['goal'],
  },
};

export const WEB_RESEARCH_DECLARATION: FunctionDeclaration = {
  name: 'web_research',
  description:
    'Run a dedicated, high-precision live Google Search + URL Context sub-query to verify facts, check current library docs/APIs, compare primary sources, or inspect specific web URLs. Returns structured findings, citations, and exact search queries executed.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description: 'Focused search objective or technical documentation question.',
      },
      urls: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: 'Optional list of up to 3 specific https:// URLs to inspect via URL Context.',
      },
      focus: {
        type: Type.STRING,
        description: 'Optional focus angle, e.g. "official docs", "benchmarks", "latest release notes", "primary sources".',
      },
    },
    required: ['query'],
  },
};

export const WEB_EXTRACT_DECLARATION: FunctionDeclaration = {
  name: 'web_extract',
  description:
    'Fetch and extract structured text, page title, headings, and clickable links from any live public https:// URL.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      url: {
        type: Type.STRING,
        description: 'Public https:// URL to fetch and extract.',
      },
    },
    required: ['url'],
  },
};

export const SECRETS_LIST_DECLARATION: FunctionDeclaration = {
  name: 'secrets_list',
  description:
    'Check which server-side API secret variable names (e.g., GOOGLE_API_KEY, OPENAI_API_KEY, GITHUB_TOKEN, CUSTOM_API_KEY) are configured in Settings > Secrets (returns availability metadata only, never secret values).',
  parameters: {
    type: Type.OBJECT,
    properties: {},
  },
};

export const EXTERNAL_API_CALL_DECLARATION: FunctionDeclaration = {
  name: 'external_api_call',
  description:
    'Call any public HTTPS external REST API through Kova’s server-side proxy while securely injecting a server secret from process.env (e.g., GOOGLE_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY, GITHUB_TOKEN, SLACK_BOT_TOKEN, NOTION_API_KEY, STRIPE_SECRET_KEY, CUSTOM_API_KEY). Never leaks secret values.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      url: {
        type: Type.STRING,
        description: 'Public https:// endpoint URL to call.',
      },
      method: {
        type: Type.STRING,
        description: 'HTTP method: GET, POST, PUT, PATCH, or DELETE (defaults to GET).',
      },
      secretEnvVar: {
        type: Type.STRING,
        description: 'Optional server secret env variable name (e.g., GOOGLE_API_KEY, OPENAI_API_KEY, GITHUB_TOKEN).',
      },
      authMode: {
        type: Type.STRING,
        description: 'Optional auth placement: bearer, x-api-key, x-goog-api-key, anthropic, query-key, custom-header, or none.',
      },
      bodyJson: {
        type: Type.STRING,
        description: 'Optional JSON string request payload for POST/PUT/PATCH calls.',
      },
    },
    required: ['url'],
  },
};

export async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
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

export interface ExtractedGrounding {
  citations: CitationLink[];
  searchQueries: string[];
  fetchedUrls: string[];
}

export function extractGroundingDetails(response: GenerateContentResponse): ExtractedGrounding {
  const candidate = response.candidates?.[0] as
    | {
        groundingMetadata?: {
          groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
          webSearchQueries?: unknown[];
        };
        urlContextMetadata?: {
          urlMetadata?: Array<{ retrievedUrl?: string; urlRetrievalStatus?: string }>;
        };
      }
    | undefined;

  const citations: CitationLink[] = [];
  const chunks = candidate?.groundingMetadata?.groundingChunks;
  if (Array.isArray(chunks)) {
    for (const chunk of chunks) {
      const rawUri = chunk?.web?.uri;
      if (typeof rawUri !== 'string') continue;
      const safeUri = sanitizeExternalUrl(rawUri);
      if (!safeUri) continue;
      const title =
        typeof chunk?.web?.title === 'string' && chunk.web.title.trim()
          ? chunk.web.title.trim().slice(0, 140)
          : new URL(safeUri).hostname;
      citations.push({ title, uri: safeUri });
    }
  }

  const searchQueries: string[] = [];
  const rawQueries = candidate?.groundingMetadata?.webSearchQueries;
  if (Array.isArray(rawQueries)) {
    for (const q of rawQueries) {
      if (typeof q === 'string' && q.trim()) {
        searchQueries.push(q.trim().slice(0, 160));
      }
    }
  }

  const fetchedUrls: string[] = [];
  const rawUrlMeta = candidate?.urlContextMetadata?.urlMetadata;
  if (Array.isArray(rawUrlMeta)) {
    for (const entry of rawUrlMeta) {
      if (typeof entry?.retrievedUrl !== 'string') continue;
      const safeUrl = sanitizeExternalUrl(entry.retrievedUrl);
      if (safeUrl) fetchedUrls.push(safeUrl);
    }
  }

  return { citations, searchQueries, fetchedUrls };
}

export function sanitizeReferenceUrls(urls?: string[], max = 5): string[] {
  if (!Array.isArray(urls)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of urls) {
    if (typeof raw !== 'string') continue;
    const safe = sanitizeExternalUrl(raw);
    if (safe && !seen.has(safe)) {
      seen.add(safe);
      out.push(safe);
      if (out.length >= max) break;
    }
  }
  return out;
}

export async function runWebResearchSubquery(params: {
  query: string;
  urls?: string[];
  focus?: string;
}): Promise<{
  summary: string;
  citations: CitationLink[];
  searchQueries: string[];
  fetchedUrls: string[];
  tokenUsage: TokenUsageSummary;
}> {
  assertWithinBudget();
  const ai = getGeminiClient();
  const safeUrls = sanitizeReferenceUrls(params.urls, 3);
  const urlBlock =
    safeUrls.length > 0
      ? `\n\nInspect these specific reference URLs with urlContext:\n${safeUrls.map((u) => `- ${u}`).join('\n')}`
      : '';
  const focusBlock = params.focus?.trim() ? `\nFocus angle: ${params.focus.trim().slice(0, 120)}` : '';

  const prompt = `Research Query: ${params.query.trim().slice(0, 600)}${focusBlock}${urlBlock}

Provide a concise, factual, source-grounded brief with exact version numbers, dates, figures, or API signatures where relevant. Avoid filler.`;

  const response = await withRetry(() =>
    ai.models.generateContent({
      model: PRIMARY_FREE_MODEL,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: {
        systemInstruction:
          'You are Kova Deep Web Research sub-engine. Use Google Search and URL Context to verify primary sources and return concise, high-precision factual findings with exact dates, numbers, and API details.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        tools: [{ googleSearch: {} }, { urlContext: {} }] as never,
      },
    }),
  );

  const grounding = extractGroundingDetails(response);
  const usage = extractUsageMetadata(response);
  const recorded = recordGeminiUsage({
    model: PRIMARY_FREE_MODEL,
    promptTokens: usage.promptTokens,
    outputTokens: usage.outputTokens,
    thoughtTokens: usage.thoughtTokens,
  });
  usage.costInr = recorded.lastCostInr;

  return {
    summary: (response.text ?? '').trim().slice(0, 3500) || 'No web findings returned.',
    citations: grounding.citations,
    searchQueries: grounding.searchQueries,
    fetchedUrls: Array.from(new Set([...safeUrls, ...grounding.fetchedUrls])),
    tokenUsage: usage,
  };
}

function normalizeStringArray(val: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

export function extractThinkingFromResponse(response: GenerateContentResponse): string {
  const parts = response.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  const chunks: string[] = [];
  for (const part of parts) {
    const typed = part as { thought?: boolean; text?: string };
    if (typed.thought === true && typeof typed.text === 'string' && typed.text.trim()) {
      chunks.push(typed.text.trim());
    }
  }
  return chunks.join('\n\n');
}

export function extractNonThoughtText(response: GenerateContentResponse): string {
  const parts = response.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    const visible = parts
      .filter((p) => {
        const typed = p as { thought?: boolean; text?: string };
        return typed.thought !== true && typeof typed.text === 'string' && typed.text.length > 0;
      })
      .map((p) => (p as { text?: string }).text ?? '')
      .join('')
      .trim();
    if (visible) return visible;
  }
  return response.text?.trim() || '';
}

export interface AgentRunInternalOptions {
  preloadedSkillSlugs?: string[];
  isSubagent?: boolean;
  maxTurns?: number;
  skipHistory?: boolean;
  onEvent?: (evt: AgentLiveEvent) => void;
  openrouterApiKeyOverride?: string;
}

export async function runKovaAgent(
  req: AgentRunRequest,
  options: AgentRunInternalOptions = {},
): Promise<AgentRunResponse> {
  const startedAt = Date.now();
  const isOpenRouter = req.engine === 'openrouter';
  if (!isOpenRouter) {
    assertWithinBudget();
  }
  const thinkingDepth: ThinkingDepth = req.thinkingLevel in THINKING_MAP ? req.thinkingLevel : 'HIGH';
  const isSubagent = Boolean(options.isSubagent);
  const webSearchMode: WebSearchMode =
    req.webSearchMode === 'off' || req.webSearchMode === 'live' || req.webSearchMode === 'deep'
      ? req.webSearchMode
      : req.enableWebSearch
        ? 'live'
        : 'off';
  const referenceUrls = sanitizeReferenceUrls(req.referenceUrls, 5);
  const maxTurns =
    options.maxTurns ??
    (isSubagent ? 3 : webSearchMode === 'deep' ? MAX_DEEP_SEARCH_TURNS : MAX_AGENT_TURNS);

  const declarations: FunctionDeclaration[] = [
    ...BASE_FUNCTION_DECLARATIONS,
    WEB_EXTRACT_DECLARATION,
    SECRETS_LIST_DECLARATION,
    EXTERNAL_API_CALL_DECLARATION,
  ];
  if (!isSubagent) {
    declarations.push(DELEGATE_TASK_DECLARATION);
    if (webSearchMode !== 'off' && (!isOpenRouter || Boolean(getGeminiOrGoogleApiKey()))) {
      declarations.push(WEB_RESEARCH_DECLARATION);
    }
  }

  const baseSystemInstruction = compileSystemInstruction({
    soul: req.soul,
    memories: req.memories,
    skills: req.skills,
    prompt: req.prompt,
    preloadedSkillSlugs: options.preloadedSkillSlugs,
  });

  const subagentSection = isSubagent
    ? '\n\n# SUBAGENT ISOLATION MODE\nYou are an isolated child subagent spawned by Kova. Solve the specific delegated goal concisely and return high-signal findings. Do NOT spawn further subagents or duplicate artifacts unless explicitly asked.'
    : '';

  const deepSearchSection =
    webSearchMode === 'deep' && !isSubagent
      ? '\n\n# DEEP WEB RESEARCH PROTOCOL\nDeep Web Search mode is ACTIVE. Decompose complex or multi-part questions into 2–3 targeted `web_research` tool calls covering distinct angles (e.g., primary docs/specs, recent 2025/2026 updates, quantitative benchmarks or counter-evidence), cross-check numbers across sources, and present a clear, well-structured synthesis with inline [1], [2] source references.'
      : webSearchMode === 'live' && !isSubagent
        ? '\n\n# LIVE WEB SEARCH\nLive Google Search & URL Context are active. Verify current facts, API docs, prices, and recent releases via search grounding or `web_research` when helpful.'
        : '';

  const contextSection = req.contextBrief?.trim()
    ? `\n\n# LIVE DEVICE, FOLDER, OR GOOGLE TASKS CONTEXT\n${req.contextBrief.trim().slice(0, 4000)}`
    : '';

  const systemInstruction = `${baseSystemInstruction}${subagentSection}${deepSearchSection}${contextSection}`;

  const recentHistory: Content[] =
    isSubagent || options.skipHistory
      ? []
      : req.history.slice(-8).map((msg) => ({
          role: msg.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: msg.content.slice(0, 4000) }],
        }));

  const userParts = buildMultimodalUserParts({
    prompt: req.prompt,
    referenceUrls,
    attachments: req.attachments,
  }) as Part[];

  const contents: Content[] = [
    ...recentHistory,
    { role: 'user', parts: userParts },
  ];

  const toolTraces: ToolTraceStep[] = [];
  const citationsMap = new Map<string, CitationLink>();
  const searchQueriesSet = new Set<string>();
  const fetchedUrlsSet = new Set<string>(referenceUrls);
  const mutations: AgentRunMutations = {
    newMemories: [],
    newArtifacts: [],
    newSkills: [],
    updatedSkills: [],
    newAutomations: [],
    recalledMemoryIds: [],
    loadedSkillSlugs: [...(options.preloadedSkillSlugs ?? [])],
  };
  const tokenUsage: TokenUsageSummary = {
    promptTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    totalTokens: 0,
    costInr: 0,
  };

  let finalText = '';
  let activeModel = isOpenRouter
    ? req.openrouterModel?.trim() || DEFAULT_OPENROUTER_MODEL
    : PRIMARY_FREE_MODEL;
  let webSearchActive = !isOpenRouter && (webSearchMode !== 'off' || referenceUrls.length > 0);
  let subagentCalls = 0;
  let webResearchCalls = 0;
  let loopPrevented = false;
  const runId = generateEntityId('run');
  const executedSignatures: string[] = [];
  const pendingApprovals: PendingApprovalAction[] = [];
  const approvedSet = new Set(Array.isArray(req.approvedActionIds) ? req.approvedActionIds : []);
  const thinkingChunks: string[] = [];
  const emit = options.onEvent;

  const runWorkspaceTool = async (
    callName: string,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    const toolStart = Date.now();
    const stepId = generateEntityId('step');
    const liveDesc = describeToolStartAction(callName, args);
    emit?.({
      type: 'tool_start',
      id: stepId,
      toolName: callName,
      label: liveDesc.label,
      detail: liveDesc.detail,
      targetPath: liveDesc.targetPath,
    });
    let resultPayload: Record<string, unknown>;
    let label = callName;
    let inputSummary = '';
    let outputSummary = '';
    let status: 'completed' | 'error' = 'completed';

    try {
      const callSig = computeToolSignature(callName, args);
      const loopCheck = detectRepeatedToolLoop(executedSignatures, callSig, 2);
      if (loopCheck.isLoop) {
        loopPrevented = true;
        throw new Error(
          `Loop detected: "${callName}" was called identically ${loopCheck.repeatCount} times. Synthesize from existing results or choose a different approach.`,
        );
      }
      executedSignatures.push(callSig);

      const approvalCheck = evaluateActionApproval({
        autonomyMode: req.soul.autonomyMode,
        toolName: callName,
        args,
        sessionId: req.sessionId,
        callSignature: callSig,
        approvedIds: approvedSet,
        policy: req.approvalPolicy,
      });
      if (!approvalCheck.allowed) {
        const pending: PendingApprovalAction = {
          id: callSig,
          toolName: callName,
          actionSummary: approvalCheck.actionSummary,
          reason: approvalCheck.reason,
          args,
          category: approvalCheck.category,
          riskLevel: approvalCheck.riskLevel,
          target: approvalCheck.target,
          hardBlocked: approvalCheck.hardBlocked,
          sessionId: req.sessionId,
          createdAt: new Date().toISOString(),
        };
        pendingApprovals.push(pending);
        label = approvalCheck.hardBlocked
          ? `Blocked by policy: ${approvalCheck.actionSummary}`
          : `Awaiting approval: ${approvalCheck.actionSummary}`;
        inputSummary = approvalCheck.actionSummary;
        outputSummary = approvalCheck.reason;
        status = approvalCheck.hardBlocked ? 'error' : 'completed';
        resultPayload = {
          awaitingApproval: !approvalCheck.hardBlocked,
          blockedByPolicy: approvalCheck.hardBlocked,
          category: approvalCheck.category,
          actionSummary: approvalCheck.actionSummary,
          reason: approvalCheck.reason,
        };
      } else {
        switch (callName) {
          case 'memory_recall': {
            const query = String(args.query ?? '').trim();
            const rawCat = typeof args.category === 'string' ? args.category.toLowerCase() : undefined;
            const cat = VALID_MEMORY_CATEGORIES.includes(rawCat as MemoryCategory)
              ? (rawCat as MemoryCategory)
              : undefined;
            const ranked = rankRelevantMemories(req.memories, query, cat, 6);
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

          case 'session_search': {
            const query = String(args.query ?? '').trim();
            const index = Array.isArray(req.sessionIndex) ? req.sessionIndex : [];
            const matches = rankSessionHistory(index, query, 5);
            label = `Searched past sessions: ${matches.length} ${matches.length === 1 ? 'match' : 'matches'}`;
            inputSummary = `query: "${query.slice(0, 80)}"`;
            outputSummary =
              matches.length > 0
                ? matches.map((m) => m.title).join(' · ').slice(0, 220)
                : 'No matching past sessions.';
            resultPayload = { matches };
            break;
          }

          case 'skill_load': {
            const rawSlug = String(args.slug ?? '').trim().toLowerCase();
            const normalizedSlug = slugifySkillName(rawSlug);
            const found = req.skills.find(
              (s) => s.slug.toLowerCase() === rawSlug || s.slug.toLowerCase() === normalizedSlug,
            );
            if (!found) {
              throw new Error(`Skill "${rawSlug}" not found in Skills Registry.`);
            }
            if (!mutations.loadedSkillSlugs?.includes(found.slug)) {
              mutations.loadedSkillSlugs?.push(found.slug);
            }
            label = `Loaded skill SOP: ${found.name}`;
            inputSummary = `slug: ${found.slug}`;
            outputSummary = `Disclosed ${found.instructions.length} chars of SKILL.md`;
            resultPayload = {
              slug: found.slug,
              name: found.name,
              category: found.category,
              triggers: found.triggers,
              instructions: found.instructions,
            };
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

          case 'skill_update': {
            const rawSlug = String(args.slug ?? '').trim();
            const targetSlug = slugifySkillName(rawSlug);
            const existing = req.skills.find(
              (s) =>
                s.slug.toLowerCase() === rawSlug.toLowerCase() ||
                s.slug.toLowerCase() === targetSlug,
            );
            const instructions = String(args.instructions ?? '')
              .trim()
              .slice(0, BLUEPRINT_LIMITS.SKILL_INSTRUCTIONS_MAX);
            if (!existing || !instructions) {
              throw new Error(
                existing
                  ? 'skill_update requires non-empty updated instructions'
                  : `Skill "${rawSlug}" not found to update`,
              );
            }
            const description =
              typeof args.description === 'string' && args.description.trim()
                ? args.description.trim().slice(0, BLUEPRINT_LIMITS.SKILL_DESC_MAX)
                : undefined;
            const triggers = Array.isArray(args.triggers)
              ? normalizeStringArray(
                  args.triggers,
                  BLUEPRINT_LIMITS.SKILL_TRIGGERS_MAX,
                  BLUEPRINT_LIMITS.SKILL_TRIGGER_LEN_MAX,
                )
              : undefined;
            mutations.updatedSkills.push({
              slug: existing.slug,
              description,
              instructions,
              triggers,
            });
            label = `Evolved skill: ${existing.name}`;
            inputSummary = `slug: ${existing.slug}`;
            outputSummary = `Updated SKILL.md (${instructions.length} chars)`;
            resultPayload = { updated: true, slug: existing.slug };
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

          case 'sandbox_compute': {
            const expression = String(args.expression ?? '').trim();
            const calcLabel =
              typeof args.label === 'string' && args.label.trim()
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

          case 'stem_solve': {
            const op = String(args.operation ?? '').trim().toLowerCase();
            const variable = typeof args.variable === 'string' ? args.variable : 'x';
            if (op === 'root') {
              const expression = String(args.expression ?? '').trim();
              const min = Number(args.min ?? args.a);
              const max = Number(args.max ?? args.b);
              const solved = solveEquationRoot({ expression, variable, min, max });
              label = `Root solved: ${variable} = ${solved.formatted}`;
              inputSummary = `f(${variable}) = ${expression.slice(0, 90)} on [${min}, ${max}]`;
              outputSummary = `${variable} = ${solved.formatted} (residual ${solved.residual.toExponential(2)}, ${solved.iterations} iters)`;
              resultPayload = { operation: op, ...solved };
            } else if (op === 'integrate') {
              const expression = String(args.expression ?? '').trim();
              const a = Number(args.min ?? args.a);
              const b = Number(args.max ?? args.b);
              const solved = integrateDefinite({ expression, variable, a, b });
              label = `Integral solved: ${solved.formatted}`;
              inputSummary = `∫(${expression.slice(0, 80)}) d${variable} on [${a}, ${b}]`;
              outputSummary = `= ${solved.formatted} (${solved.steps} Simpson intervals)`;
              resultPayload = { operation: op, ...solved };
            } else if (op === 'derivative') {
              const expression = String(args.expression ?? '').trim();
              const x = Number(args.x);
              const solved = differentiateAt({ expression, variable, x });
              label = `Derivative solved: ${solved.formatted}`;
              inputSummary = `d/d${variable}(${expression.slice(0, 80)}) at ${variable}=${x}`;
              outputSummary = `= ${solved.formatted}`;
              resultPayload = { operation: op, ...solved };
            } else if (op === 'linear_system') {
              const matrix = Array.isArray(args.matrix)
                ? args.matrix.map((row) => (Array.isArray(row) ? row.map(Number) : []))
                : [];
              const rhs = Array.isArray(args.rhs) ? args.rhs.map(Number) : [];
              const solved = solveLinearSystem({ matrix, rhs });
              label = `Linear system solved (${rhs.length}×${rhs.length})`;
              inputSummary = `${rhs.length}×${rhs.length} Ax = b`;
              outputSummary = `[${solved.formatted.join(', ')}]`;
              resultPayload = { operation: op, ...solved };
            } else if (op === 'quadratic') {
              const a = Number(args.a);
              const b = Number(args.b);
              const c = Number(args.c);
              const solved = solveQuadratic({ a, b, c });
              label = `Quadratic solved: ${solved.roots.join(', ')}`;
              inputSummary = `${a}x² + ${b}x + ${c} = 0`;
              outputSummary = `${solved.type}: [${solved.roots.join(', ')}]`;
              resultPayload = { operation: op, ...solved };
            } else {
              throw new Error(
                `Unsupported stem_solve operation "${op}". Use root, integrate, derivative, linear_system, or quadratic.`,
              );
            }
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

          case 'delegate_task': {
            if (isSubagent) {
              throw new Error('Nested subagent delegation is blocked to prevent unbounded recursion.');
            }
            if (subagentCalls >= MAX_SUBAGENT_CALLS) {
              throw new Error(`Maximum of ${MAX_SUBAGENT_CALLS} isolated subagents per mission reached.`);
            }
            subagentCalls += 1;
            const goal = String(args.goal ?? '').trim().slice(0, 2000);
            const context = typeof args.context === 'string' ? args.context.trim().slice(0, 2500) : '';
            const rawDepth = String(args.depth ?? 'LOW').toUpperCase();
            const subDepth: ThinkingDepth = rawDepth === 'MEDIUM' ? 'MEDIUM' : 'LOW';
            if (!goal) {
              throw new Error('delegate_task requires a non-empty goal');
            }

            const subRes = await runKovaAgent(
              {
                ...req,
                prompt: context ? `${goal}\n\nSubtask Context:\n${context}` : goal,
                history: [],
                thinkingLevel: subDepth,
              },
              {
                isSubagent: true,
                maxTurns: 3,
                skipHistory: true,
                openrouterApiKeyOverride: options.openrouterApiKeyOverride,
              },
            );

            addTokenUsage(tokenUsage, subRes.tokenUsage);
            for (const c of subRes.citations) {
              if (!citationsMap.has(c.uri)) citationsMap.set(c.uri, c);
            }
            for (const memId of subRes.mutations.recalledMemoryIds) {
              if (!mutations.recalledMemoryIds.includes(memId)) {
                mutations.recalledMemoryIds.push(memId);
              }
            }
            mutations.newMemories.push(...subRes.mutations.newMemories);

            const subTok = subRes.tokenUsage?.totalTokens ?? 0;
            label = `Subagent #${subagentCalls} (${subDepth.toLowerCase()}): ${goal.slice(0, 44)}`;
            inputSummary = `Isolated context · ${subDepth} depth`;
            outputSummary = `${subRes.reply.replace(/\s+/g, ' ').slice(0, 160)} (${subTok.toLocaleString('en-US')} tok)`;
            resultPayload = {
              subagentId: `sub_${subagentCalls}`,
              depth: subDepth,
              modelUsed: subRes.modelUsed,
              tokensUsed: subTok,
              findings: subRes.reply,
              toolStepsCount: subRes.toolTraces.length,
            };
            break;
          }

          case 'web_research': {
            if (webResearchCalls >= MAX_WEB_RESEARCH_CALLS) {
              throw new Error(`Maximum of ${MAX_WEB_RESEARCH_CALLS} web_research calls per mission reached.`);
            }
            webResearchCalls += 1;
            const query = String(args.query ?? '').trim();
            if (!query) {
              throw new Error('web_research requires a non-empty query');
            }
            const focus = typeof args.focus === 'string' ? args.focus.trim() : undefined;
            const urls = Array.isArray(args.urls)
              ? args.urls.filter((u): u is string => typeof u === 'string')
              : [];

            const research = await runWebResearchSubquery({ query, urls, focus });
            addTokenUsage(tokenUsage, research.tokenUsage);
            for (const c of research.citations) {
              if (!citationsMap.has(c.uri)) citationsMap.set(c.uri, c);
            }
            for (const q of research.searchQueries) {
              searchQueriesSet.add(q);
            }
            for (const u of research.fetchedUrls) {
              fetchedUrlsSet.add(u);
            }

            label = `Web Research #${webResearchCalls}: ${query.slice(0, 56)}`;
            inputSummary = `${focus ? `[${focus}] ` : ''}${query.slice(0, 100)}`;
            outputSummary = `${research.citations.length} source(s) · ${research.summary.replace(/\s+/g, ' ').slice(0, 140)}`;
            resultPayload = {
              summary: research.summary,
              citations: research.citations.slice(0, 8),
              searchQueries: research.searchQueries,
              fetchedUrls: research.fetchedUrls,
            };
            break;
          }

          case 'web_extract': {
            const url = String(args.url ?? '').trim();
            if (!url) {
              throw new Error('web_extract requires a public https:// url');
            }
            const extracted = await extractPublicWebpage(url);
            fetchedUrlsSet.add(extracted.finalUrl);
            citationsMap.set(extracted.finalUrl, {
              title: extracted.title || extracted.finalUrl,
              uri: extracted.finalUrl,
            });
            label = `Extracted webpage: ${extracted.title.slice(0, 48)}`;
            inputSummary = extracted.finalUrl;
            outputSummary = `${extracted.wordCount} words · ${extracted.links.length} links`;
            resultPayload = {
              title: extracted.title,
              url: extracted.finalUrl,
              description: extracted.description,
              headings: extracted.headings.slice(0, 15),
              links: extracted.links.slice(0, 20),
              textContent: wrapUntrustedToolOutput(
                extracted.finalUrl,
                extracted.textContent.slice(0, 6500),
              ),
            };
            break;
          }

          case 'secrets_list': {
            const statusSummary = getServerSecretsStatus();
            label = `Checked server secrets (${statusSummary.configuredCount} configured)`;
            inputSummary = 'server secrets status';
            outputSummary = `${statusSummary.configuredCount} of ${statusSummary.secrets.length} API secrets configured`;
            resultPayload = {
              configuredCount: statusSummary.configuredCount,
              secrets: statusSummary.secrets.map((s) => ({
                envVar: s.envVar,
                label: s.label,
                category: s.category,
                authMode: s.authMode,
                configured: s.configured,
                defaultBaseUrl: s.defaultBaseUrl,
              })),
            };
            break;
          }

          case 'external_api_call': {
            const url = String(args.url ?? '').trim();
            const method = String(args.method ?? 'GET').toUpperCase() as
              | 'GET'
              | 'POST'
              | 'PUT'
              | 'PATCH'
              | 'DELETE';
            const secretEnvVar = args.secretEnvVar ? String(args.secretEnvVar).trim() : undefined;
            const authMode = args.authMode ? String(args.authMode).trim() : undefined;
            let parsedBody: unknown;
            if (typeof args.bodyJson === 'string' && args.bodyJson.trim()) {
              try {
                parsedBody = JSON.parse(args.bodyJson);
              } catch {
                parsedBody = args.bodyJson;
              }
            }
            const proxyRes = await executeExternalApiProxy({
              url,
              method,
              secretEnvVar,
              authMode: authMode as never,
              body: parsedBody,
            });
            label = `API ${method} ${new URL(proxyRes.url).hostname} (${proxyRes.statusCode})`;
            inputSummary = `${method} ${url}${secretEnvVar ? ` [${secretEnvVar}]` : ''}`;
            outputSummary = `HTTP ${proxyRes.statusCode} in ${proxyRes.durationMs}ms`;
            const rawBody =
              typeof proxyRes.bodyJson !== 'undefined'
                ? JSON.stringify(proxyRes.bodyJson).slice(0, 8000)
                : proxyRes.bodyText.slice(0, 8000);
            resultPayload = {
              ok: proxyRes.ok,
              statusCode: proxyRes.statusCode,
              url: proxyRes.url,
              secretEnvVarUsed: proxyRes.secretEnvVarUsed,
              body: wrapUntrustedToolOutput(proxyRes.url, rawBody),
            };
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
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('BUDGET_LIMIT_REACHED')) {
        throw err;
      }
      status = 'error';
      label = `Tool error (${callName})`;
      inputSummary = JSON.stringify(args).slice(0, 120);
      outputSummary = message.slice(0, 200);
      resultPayload = { error: message };
    }

    const toolDurationMs = Math.max(1, Date.now() - toolStart);
    toolTraces.push({
      id: generateEntityId('trace'),
      toolName: callName,
      label,
      inputSummary,
      outputSummary,
      status,
      durationMs: toolDurationMs,
    });

    emit?.({
      type: 'tool_done',
      id: stepId,
      toolName: callName,
      label,
      detail: outputSummary,
      status,
      durationMs: toolDurationMs,
    });

    return resultPayload;
  };

  if (isOpenRouter) {
    const modelInfo = await resolveOpenRouterModelInfo(activeModel);
    activeModel = modelInfo.id;
    const orTools = geminiDeclarationsToOpenAiTools(declarations);
    const toolFallbackNote = !modelInfo.supportsTools
      ? '\n\nWhen calling tools, emit a ```kova_tool JSON block with {"name":"web_extract","arguments":{"url":"..."}}.'
      : '';
    const orMessages: OpenRouterMessage[] = [
      { role: 'system', content: `${systemInstruction}${toolFallbackNote}` },
      ...(isSubagent || options.skipHistory
        ? []
        : req.history.slice(-8).map((msg) => ({
            role: msg.role,
            content: msg.content.slice(0, 4000),
          }))),
      {
        role: 'user',
        content: [
          req.prompt.trim(),
          referenceUrls.length > 0 ? `Reference URLs:\n${referenceUrls.join('\n')}` : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
    ];

    for (let turn = 0; turn < maxTurns; turn++) {
      emit?.({
        type: 'phase',
        phase:
          turn === 0
            ? `OpenRouter (${modelInfo.id}): thinking through your mission…`
            : `Step ${turn + 1} (${modelInfo.id}): synthesizing findings & planning next action…`,
        model: modelInfo.id,
      });

      const reply = await invokeOpenRouterChat({
        model: modelInfo.id,
        messages: orMessages,
        tools: modelInfo.supportsTools ? orTools : undefined,
        apiKeyOverride: options.openrouterApiKeyOverride,
      });
      activeModel = reply.modelUsed;
      addTokenUsage(tokenUsage, {
        promptTokens: reply.promptTokens,
        outputTokens: reply.completionTokens,
        thoughtTokens: reply.reasoningTokens,
        totalTokens: reply.promptTokens + reply.completionTokens,
        costInr: reply.costInr,
      });
      if (reply.thinking) {
        thinkingChunks.push(reply.thinking);
        emit?.({ type: 'thought', text: reply.thinking });
      }
      if (reply.toolCalls.length === 0) {
        finalText = reply.content;
        emit?.({ type: 'phase', phase: 'Finalizing response…', model: activeModel });
        break;
      }

      orMessages.push(reply.rawAssistantMessage);
      for (const tc of reply.toolCalls) {
        const resultPayload = await runWorkspaceTool(tc.name, tc.args);
        if (reply.rawAssistantMessage.tool_calls && reply.rawAssistantMessage.tool_calls.length > 0) {
          orMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify(resultPayload).slice(0, 24_000),
          });
        } else {
          orMessages.push({
            role: 'user',
            content: `Tool "${tc.name}" output:\n${JSON.stringify(resultPayload).slice(0, 24_000)}`,
          });
        }
      }
    }
  } else {
    const ai = getGeminiClient();
    for (let turn = 0; turn < maxTurns; turn++) {
      assertWithinBudget();
      emit?.({
        type: 'phase',
        phase:
          turn === 0
            ? webSearchActive
              ? 'Thinking & grounding with live web search…'
              : 'Thinking through your mission…'
            : `Step ${turn + 1}: Synthesizing findings & planning next action…`,
        model: activeModel,
      });

      const callModel = async (modelName: string, allowSearch: boolean) => {
        const turnTools: Array<Record<string, unknown>> = [{ functionDeclarations: declarations }];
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
                ? { thinkingLevel: ThinkingLevel.LOW, includeThoughts: true }
                : { thinkingLevel: THINKING_MAP[thinkingDepth], includeThoughts: true },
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
          emit?.({
            type: 'phase',
            phase: 'Switching to fast fallback model…',
            model: activeModel,
          });
          response = await callModel(FALLBACK_FREE_MODEL, false);
        } else {
          throw err;
        }
      }

      const turnThought = extractThinkingFromResponse(response);
      if (turnThought) {
        thinkingChunks.push(turnThought);
        emit?.({ type: 'thought', text: turnThought });
      }

      const grounding = extractGroundingDetails(response);
      for (const link of grounding.citations) {
        if (!citationsMap.has(link.uri)) {
          citationsMap.set(link.uri, link);
        }
      }
      for (const q of grounding.searchQueries) {
        searchQueriesSet.add(q);
      }
      for (const u of grounding.fetchedUrls) {
        fetchedUrlsSet.add(u);
      }
      if (grounding.searchQueries.length > 0 && !isSubagent) {
        const searchStepId = generateEntityId('step');
        emit?.({
          type: 'tool_start',
          id: searchStepId,
          toolName: 'web_research',
          label: `Searched web: ${grounding.searchQueries.slice(0, 2).join(' · ').slice(0, 80)}`,
          detail: `${grounding.citations.length} live source(s)`,
        });
        emit?.({
          type: 'tool_done',
          id: searchStepId,
          toolName: 'web_research',
          label: `Grounded with ${grounding.citations.length} live source${grounding.citations.length === 1 ? '' : 's'}`,
          status: 'completed',
          durationMs: 1,
        });
      }

      const turnUsage = extractUsageMetadata(response);
      const recorded = recordGeminiUsage({
        model: activeModel,
        promptTokens: turnUsage.promptTokens,
        outputTokens: turnUsage.outputTokens,
        thoughtTokens: turnUsage.thoughtTokens,
      });
      turnUsage.costInr = recorded.lastCostInr;
      addTokenUsage(tokenUsage, turnUsage);

      const modelContent = response.candidates?.[0]?.content;
      const functionCalls = response.functionCalls;

      if (!functionCalls || functionCalls.length === 0) {
        finalText = extractNonThoughtText(response);
        emit?.({ type: 'phase', phase: 'Finalizing response…', model: activeModel });
        break;
      }

      if (modelContent) {
        contents.push(modelContent);
      }

      const functionResponseParts: Part[] = [];
      for (const call of functionCalls) {
        const callName = call.name ?? 'unknown_tool';
        const args = (call.args ?? {}) as Record<string, unknown>;
        const resultPayload = await runWorkspaceTool(callName, args);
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
  }

  if (!finalText) {
    finalText =
      'Execution completed across the requested tools. Review the Execution Trace and Artifact Studio for the generated outputs.';
  }

  const citations = Array.from(citationsMap.values()).slice(0, 16);
  const searchQueries = Array.from(searchQueriesSet).slice(0, 12);
  const fetchedUrls = Array.from(fetchedUrlsSet).slice(0, 10);

  if ((citations.length > 0 || searchQueries.length > 0) && !isSubagent) {
    toolTraces.unshift({
      id: generateEntityId('trace'),
      toolName: webSearchMode === 'deep' ? 'deep_web_search' : 'web_search',
      label: `${webSearchMode === 'deep' ? 'Deep Research' : 'Grounded'} with ${citations.length} live web ${citations.length === 1 ? 'source' : 'sources'}${searchQueries.length > 0 ? ` (${searchQueries.length} queries)` : ''}`,
      inputSummary:
        searchQueries.length > 0
          ? searchQueries.slice(0, 3).join(' · ').slice(0, 180)
          : 'Google Search & URL Context grounding',
      outputSummary: citations
        .slice(0, 3)
        .map((c) => c.title)
        .join(' · ')
        .slice(0, 220),
      status: 'completed',
      durationMs: Math.max(1, Math.round((Date.now() - startedAt) * 0.35)),
    });
  }

  const totalDurationMs = Math.max(1, Date.now() - startedAt);
  const errorCount = toolTraces.filter((t) => t.status === 'error').length;

  return {
    reply: finalText,
    modelUsed: activeModel,
    thinkingLevel: thinkingDepth,
    executionMode: req.executionMode ?? 'standard',
    webSearchMode,
    durationMs: totalDurationMs,
    toolTraces,
    citations,
    searchQueries,
    fetchedUrls,
    mutations,
    tokenUsage,
    thinkingTrace: thinkingChunks.length > 0 ? thinkingChunks.join('\n\n') : undefined,
    pendingApprovals: pendingApprovals.length > 0 ? pendingApprovals : undefined,
    telemetrySummary: {
      runId,
      totalDurationMs,
      toolCount: toolTraces.length,
      errorCount,
      loopPrevented,
      checkpointSaved: pendingApprovals.length > 0 || mutations.newArtifacts.length > 0,
    },
  };
}
