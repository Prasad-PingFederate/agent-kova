import {
  ThinkingLevel,
  Type,
  type Content,
  type FunctionDeclaration,
  type GenerateContentResponse,
  type Part,
} from '@google/genai';
import { generateEntityId } from '../src/lib/agentEngine.ts';
import { auditProjectDefects, discoverProjectFeatures } from '../src/lib/codeAnalyzer.ts';
import {
  applySurgicalPatch,
  computeProjectDiffs,
  grepProjectFiles,
  inferLanguageFromPath,
  MAX_VIRTUAL_FILE_BYTES,
  MAX_VIRTUAL_FILES,
  normalizeVirtualPath,
} from '../src/lib/codeDiff.ts';
import { evaluateExpression } from '../src/lib/safeMath.ts';
import { buildMultimodalUserParts } from '../src/lib/chatAttachments.ts';
import { describeToolStartAction, type AgentLiveEvent } from '../src/lib/liveActivity.ts';
import type {
  CitationLink,
  CodeAgentMode,
  CodeAgentRequest,
  CodeAgentResponse,
  CodeVerifyResult,
  ThinkingDepth,
  TokenUsageSummary,
  ToolTraceStep,
  VirtualProjectFile,
  WebSearchMode,
} from '../src/lib/types.ts';
import {
  addTokenUsage,
  extractGroundingDetails,
  extractNonThoughtText,
  extractThinkingFromResponse,
  extractUsageMetadata,
  FALLBACK_FREE_MODEL,
  getGeminiClient,
  isQuotaExceededError,
  PRIMARY_FREE_MODEL,
  runWebResearchSubquery,
  sanitizeReferenceUrls,
  THINKING_MAP,
  WEB_RESEARCH_DECLARATION,
  withRetry,
} from './agentRunner.ts';
import { assertWithinBudget, recordGeminiUsage } from './budgetGuard.ts';
import { verifyProjectInSandbox } from './codeSandbox.ts';
import { getGeminiOrGoogleApiKey } from './secretsProxy.ts';
import {
  DEFAULT_OPENROUTER_MODEL,
  geminiDeclarationsToOpenAiTools,
  invokeOpenRouterChat,
  resolveOpenRouterModelInfo,
  type OpenRouterMessage,
} from './openRouterService.ts';

const MAX_CODING_TURNS = 8;
const MAX_WEB_RESEARCH_CALLS = 3;

const CODE_AGENT_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'code_list_files',
    description:
      'List all files currently in the virtual coding project with line counts and byte sizes.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'code_read_file',
    description:
      'Read a file from the virtual project with 1-indexed line numbers. Supports optional startLine and endLine.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: {
          type: Type.STRING,
          description: 'Relative file path inside the project (e.g., "src/rateLimiter.ts").',
        },
        startLine: {
          type: Type.NUMBER,
          description: 'Optional 1-indexed start line.',
        },
        endLine: {
          type: Type.NUMBER,
          description: 'Optional 1-indexed end line.',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'code_grep',
    description:
      'Search across all project files using a regex or substring pattern. Returns matching path:line:text results.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        pattern: {
          type: Type.STRING,
          description: 'Regex or literal search pattern.',
        },
        caseSensitive: {
          type: Type.BOOLEAN,
          description: 'Whether matching should be case-sensitive (default false).',
        },
      },
      required: ['pattern'],
    },
  },
  {
    name: 'code_edit_patch',
    description:
      'Surgical Claude Code-style edit: replace an exact contiguous targetContent block in an existing file with replacementContent. Always read the file first so targetContent matches verbatim.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: {
          type: Type.STRING,
          description: 'Relative file path to modify.',
        },
        targetContent: {
          type: Type.STRING,
          description: 'Exact existing lines to replace (must match uniquely unless allowMultiple=true).',
        },
        replacementContent: {
          type: Type.STRING,
          description: 'Replacement code block.',
        },
        allowMultiple: {
          type: Type.BOOLEAN,
          description: 'Set true only if intentionally replacing multiple identical occurrences.',
        },
      },
      required: ['path', 'targetContent', 'replacementContent'],
    },
  },
  {
    name: 'code_write_file',
    description:
      'Create a new file or completely rewrite an existing file in the project. Prefer code_edit_patch for surgical edits to existing files.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: {
          type: Type.STRING,
          description: 'Relative file path (e.g., "src/utils.ts" or "src/utils.test.ts").',
        },
        content: {
          type: Type.STRING,
          description: 'Complete file content.',
        },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'code_delete_file',
    description: 'Delete a file from the project.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: {
          type: Type.STRING,
          description: 'Relative file path to remove.',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'code_run_verify',
    description:
      'Run real isolated syntax/parse checks (esbuild) and execute any *.test.ts / *.test.js test suites with Node test runner. Returns exitCode, diagnostics, stdout, and stderr so you can self-fix errors before finishing.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        runTests: {
          type: Type.BOOLEAN,
          description: 'Whether to execute *.test.ts/*.test.js suites (defaults to true).',
        },
      },
    },
  },
  {
    name: 'code_audit_defects',
    description:
      'Run a static security, reliability, and test-coverage defect scan across all project files (0 extra tokens). Returns line-numbered findings with severity, ruleId, and remediation suggestions.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        pathFilter: {
          type: Type.STRING,
          description: 'Optional substring to restrict findings to matching file paths.',
        },
      },
    },
  },
  {
    name: 'code_find_features',
    description:
      'Index all exported functions, classes, interfaces, types, DOM handlers, and matching test suites across the project to locate features and identify untested modules.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'sandbox_compute',
    description:
      'Evaluate a deterministic math or physics formula in <1ms to verify numeric constants or expected test values.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        expression: {
          type: Type.STRING,
          description: 'Pure math expression.',
        },
      },
      required: ['expression'],
    },
  },
];

function buildProjectOverview(files: VirtualProjectFile[]): string {
  return files
    .map((f) => {
      const lines = f.content ? f.content.split('\n').length : 0;
      return `- ${f.path} (${lines} lines, ${f.language || inferLanguageFromPath(f.path)})`;
    })
    .join('\n');
}

export interface CodeAgentRunOptions {
  onEvent?: (evt: AgentLiveEvent) => void;
  openrouterApiKeyOverride?: string;
}

export async function runCodeAgent(
  req: CodeAgentRequest,
  options: CodeAgentRunOptions = {},
): Promise<CodeAgentResponse> {
  const startedAt = Date.now();
  const isOpenRouter = req.engine === 'openrouter';
  if (!isOpenRouter) {
    assertWithinBudget();
  }
  const emit = options.onEvent;

  const mode: CodeAgentMode = req.mode === 'plan' ? 'plan' : 'build';
  const thinkingDepth: ThinkingDepth = req.thinkingLevel in THINKING_MAP ? req.thinkingLevel : 'HIGH';
  const webSearchMode: WebSearchMode =
    req.webSearchMode === 'off' || req.webSearchMode === 'live' || req.webSearchMode === 'deep'
      ? req.webSearchMode
      : 'off';
  const referenceUrls = sanitizeReferenceUrls(req.referenceUrls, 5);

  // Clone and validate incoming project snapshot
  const originalFiles: VirtualProjectFile[] = [];
  const fileMap = new Map<string, VirtualProjectFile>();

  for (const raw of req.files.slice(0, MAX_VIRTUAL_FILES)) {
    const safePath = normalizeVirtualPath(raw.path);
    const content = typeof raw.content === 'string' ? raw.content.slice(0, MAX_VIRTUAL_FILE_BYTES) : '';
    const normalized: VirtualProjectFile = {
      path: safePath,
      content,
      language: raw.language || inferLanguageFromPath(safePath),
    };
    originalFiles.push({ ...normalized });
    fileMap.set(safePath, { ...normalized });
  }

  const declarations: FunctionDeclaration[] =
    webSearchMode !== 'off' && (!isOpenRouter || Boolean(getGeminiOrGoogleApiKey()))
      ? [...CODE_AGENT_DECLARATIONS, WEB_RESEARCH_DECLARATION]
      : [...CODE_AGENT_DECLARATIONS];

  const modeDirective =
    mode === 'plan'
      ? `# PLAN MODE (READ-ONLY ARCHITECTURE & DIFF PLAN)
You are operating in READ-ONLY Plan Mode (like Claude Code Plan Mode).
- Inspect the codebase with \`code_list_files\`, \`code_read_file\`, and \`code_grep\` (and \`code_run_verify\` if helpful).
- Do NOT call \`code_write_file\`, \`code_edit_patch\`, or \`code_delete_file\` — write mutations are disabled in Plan Mode.
- Deliver a concrete, file-by-file implementation plan covering exact files to modify/create, edge cases, security considerations, and test cases.`
      : `# BUILD & AUTO-VERIFY MODE (CLAUDE CODE + CODEX + GROKBUILD)
You are operating as an autonomous senior coding agent with real file tools, a static security/defect analyzer, feature symbol indexing, and an isolated Node/esbuild test runner.
Follow this disciplined engineering loop:
1. Explore & Audit first: inspect relevant files with \`code_read_file\`, \`code_grep\`, \`code_find_features\`, and \`code_audit_defects\` before editing.
2. Make clean, surgical edits using \`code_edit_patch\` (or \`code_write_file\` for new files / full web app builds).
3. Write or update unit tests (\`*.test.ts\` using \`node:test\` and \`node:assert/strict\`) whenever fixing bugs or implementing features.
4. ALWAYS call \`code_run_verify\` (and \`code_audit_defects\` when fixing defects) after making edits! If syntax diagnostics, unit tests, or critical defects fail, inspect the exact error trace, fix the root cause, and re-verify until checks pass.
5. For HTML/CSS/JS web apps (GrokBuild style), keep local assets referenced via relative paths (\`styles.css\`, \`app.js\`) with zero external CDN dependencies and zero inline \`onclick\` attributes so the CSP-hardened Live Preview renders cleanly.
6. In your final response, summarize the exact defects fixed or features implemented, verification/test results, and any trade-offs concisely.`;

  const searchDirective =
    webSearchMode === 'deep'
      ? '\n\n# DEEP WEB DOCS RESEARCH\nDeep Web Search is active. Use `web_research` to cross-verify official API docs, algorithms, or specs before implementing.'
      : webSearchMode === 'live'
        ? '\n\n# LIVE WEB DOCS SEARCH\nLive Google Search & URL Context are active for verifying current docs or attached reference URLs.'
        : '';

  const systemInstruction = `You are Kova Code Agent — a precision autonomous software engineer combining Claude Code's surgical file editing, OpenAI Codex's test-driven verification loop, and GrokBuild's live interactive web app building.

Active Project: "${req.projectName.slice(0, 120)}"
Current Project File Tree:
${buildProjectOverview(Array.from(fileMap.values())) || '(empty project)'}

${modeDirective}${searchDirective}`;

  const recentHistory: Content[] = (req.history ?? []).slice(-6).map((msg) => ({
    role: msg.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: msg.content.slice(0, 3000) }],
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
  const tokenUsage: TokenUsageSummary = {
    promptTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    totalTokens: 0,
    costInr: 0,
  };

  let finalText = '';
  let activeModel = isOpenRouter
    ? (req.openrouterModel?.trim() || DEFAULT_OPENROUTER_MODEL)
    : PRIMARY_FREE_MODEL;
  let webSearchActive = webSearchMode !== 'off' || referenceUrls.length > 0;
  let webResearchCalls = 0;
  let lastVerifyResult: CodeVerifyResult | undefined;
  let mutatedSinceLastVerify = false;
  const thinkingChunks: string[] = [];

  const runSharedTool = async (callName: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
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
      switch (callName) {
        case 'code_list_files': {
          const list = Array.from(fileMap.values())
            .sort((a, b) => a.path.localeCompare(b.path))
            .map((f) => ({
              path: f.path,
              language: f.language || inferLanguageFromPath(f.path),
              lines: f.content ? f.content.split('\n').length : 0,
              bytes: Buffer.byteLength(f.content, 'utf8'),
            }));
          label = `Listed ${list.length} project file${list.length === 1 ? '' : 's'}`;
          inputSummary = 'project root';
          outputSummary = list.map((f) => f.path).join(', ').slice(0, 180);
          resultPayload = { files: list };
          break;
        }

        case 'code_read_file': {
          const safePath = normalizeVirtualPath(String(args.path ?? ''));
          const found = fileMap.get(safePath);
          if (!found) {
            throw new Error(`File "${safePath}" does not exist in this project.`);
          }
          const lines = found.content.replace(/\r\n/g, '\n').split('\n');
          const startLine = Math.max(1, Number(args.startLine ?? 1) || 1);
          const endLine = Math.min(
            lines.length,
            Number(args.endLine ?? lines.length) || lines.length,
          );
          const slice = lines
            .slice(startLine - 1, endLine)
            .map((line, idx) => `${startLine + idx}: ${line}`)
            .join('\n');
          label = `Read ${safePath} (L${startLine}–L${endLine})`;
          inputSummary = safePath;
          outputSummary = `${endLine - startLine + 1} lines (${slice.length} chars)`;
          resultPayload = {
            path: safePath,
            totalLines: lines.length,
            startLine,
            endLine,
            numberedContent: slice.slice(0, 32_000),
          };
          break;
        }

        case 'code_grep': {
          const pattern = String(args.pattern ?? '').trim();
          if (!pattern) throw new Error('code_grep requires a non-empty pattern.');
          const matches = grepProjectFiles(Array.from(fileMap.values()), pattern, {
            caseSensitive: Boolean(args.caseSensitive),
            maxMatches: 50,
          });
          label = `Grep "${pattern.slice(0, 42)}" -> ${matches.length} match${matches.length === 1 ? '' : 'es'}`;
          inputSummary = pattern.slice(0, 100);
          outputSummary =
            matches.length > 0
              ? matches
                  .slice(0, 3)
                  .map((m) => `${m.path}:${m.line}`)
                  .join(', ')
              : 'No matches found.';
          resultPayload = { matches };
          break;
        }

        case 'code_edit_patch': {
          if (mode === 'plan') {
            throw new Error('Plan Mode is read-only. Describe the edit in your plan instead.');
          }
          const safePath = normalizeVirtualPath(String(args.path ?? ''));
          const existing = fileMap.get(safePath);
          if (!existing) {
            throw new Error(`Cannot patch missing file "${safePath}". Use code_write_file to create it.`);
          }
          const targetContent = String(args.targetContent ?? '');
          const replacementContent = String(args.replacementContent ?? '');
          const allowMultiple = Boolean(args.allowMultiple);
          const patched = applySurgicalPatch(
            existing.content,
            targetContent,
            replacementContent,
            allowMultiple,
          );
          if (Buffer.byteLength(patched.updatedContent, 'utf8') > MAX_VIRTUAL_FILE_BYTES) {
            throw new Error(`Patched file exceeds ${MAX_VIRTUAL_FILE_BYTES} bytes.`);
          }
          fileMap.set(safePath, { ...existing, content: patched.updatedContent });
          mutatedSinceLastVerify = true;
          emit?.({ type: 'file_change', path: safePath, action: 'edited' });
          label = `Patched ${safePath} (${patched.matchCount} edit${patched.matchCount === 1 ? '' : 's'})`;
          inputSummary = safePath;
          outputSummary = `Updated (${patched.updatedContent.split('\n').length} lines)`;
          resultPayload = {
            ok: true,
            path: safePath,
            matchCount: patched.matchCount,
            totalLines: patched.updatedContent.split('\n').length,
          };
          break;
        }

        case 'code_write_file': {
          if (mode === 'plan') {
            throw new Error('Plan Mode is read-only. Describe the file change in your plan instead.');
          }
          const safePath = normalizeVirtualPath(String(args.path ?? ''));
          const content = String(args.content ?? '');
          if (Buffer.byteLength(content, 'utf8') > MAX_VIRTUAL_FILE_BYTES) {
            throw new Error(`File exceeds ${MAX_VIRTUAL_FILE_BYTES} bytes.`);
          }
          if (!fileMap.has(safePath) && fileMap.size >= MAX_VIRTUAL_FILES) {
            throw new Error(`Project limit of ${MAX_VIRTUAL_FILES} files reached.`);
          }
          const isNew = !fileMap.has(safePath);
          fileMap.set(safePath, {
            path: safePath,
            content,
            language: inferLanguageFromPath(safePath),
          });
          mutatedSinceLastVerify = true;
          emit?.({ type: 'file_change', path: safePath, action: isNew ? 'created' : 'edited' });
          label = `${isNew ? 'Created' : 'Wrote'} ${safePath}`;
          inputSummary = safePath;
          outputSummary = `${content.split('\n').length} lines (${content.length} chars)`;
          resultPayload = {
            ok: true,
            path: safePath,
            created: isNew,
            totalLines: content.split('\n').length,
          };
          break;
        }

        case 'code_delete_file': {
          if (mode === 'plan') {
            throw new Error('Plan Mode is read-only. File deletion is blocked.');
          }
          const safePath = normalizeVirtualPath(String(args.path ?? ''));
          if (!fileMap.has(safePath)) {
            throw new Error(`File "${safePath}" does not exist.`);
          }
          fileMap.delete(safePath);
          mutatedSinceLastVerify = true;
          emit?.({ type: 'file_change', path: safePath, action: 'deleted' });
          label = `Deleted ${safePath}`;
          inputSummary = safePath;
          outputSummary = 'Removed from project';
          resultPayload = { ok: true, deleted: safePath };
          break;
        }

        case 'code_run_verify': {
          const runTests = args.runTests !== false;
          const verify = await verifyProjectInSandbox(Array.from(fileMap.values()), { runTests });
          lastVerifyResult = verify;
          mutatedSinceLastVerify = false;
          status = verify.ok ? 'completed' : 'error';
          label = verify.ok
            ? `Verified sandbox: ${verify.summary}`
            : `Verification failed: ${verify.summary}`;
          inputSummary = runTests ? 'esbuild syntax + node:test' : 'esbuild syntax check';
          outputSummary = (verify.stderr || verify.stdout || verify.summary)
            .replace(/\s+/g, ' ')
            .slice(0, 220);
          resultPayload = {
            ok: verify.ok,
            syntaxOk: verify.syntaxOk,
            testsExecuted: verify.testsExecuted,
            testsPassed: verify.testsPassed,
            exitCode: verify.exitCode,
            diagnostics: verify.diagnostics,
            stdout: verify.stdout.slice(0, 6000),
            stderr: verify.stderr.slice(0, 4000),
            summary: verify.summary,
          };
          break;
        }

        case 'code_audit_defects': {
          const pathFilter = typeof args.pathFilter === 'string' ? args.pathFilter.trim() : '';
          const audit = auditProjectDefects(Array.from(fileMap.values()));
          const filtered = pathFilter
            ? audit.defects.filter((d) => d.path.includes(pathFilter))
            : audit.defects;
          label = `Audited defects: ${filtered.length} finding(s) (${audit.criticalCount} critical)`;
          inputSummary = pathFilter || 'all project files';
          outputSummary =
            filtered.length > 0
              ? filtered
                  .slice(0, 3)
                  .map((d) => `${d.path}:${d.line} [${d.ruleId}]`)
                  .join(', ')
              : '0 defects detected.';
          resultPayload = {
            summary: audit.summary,
            criticalCount: audit.criticalCount,
            warningCount: audit.warningCount,
            infoCount: audit.infoCount,
            untestedSourceCount: audit.untestedSourceCount,
            defects: filtered.slice(0, 25),
          };
          break;
        }

        case 'code_find_features': {
          const modules = discoverProjectFeatures(Array.from(fileMap.values()));
          const totalSymbols = modules.reduce((sum, m) => sum + m.symbols.length, 0);
          const untested = modules.filter((m) => !m.isTestFile && !m.hasTests).map((m) => m.path);
          label = `Indexed ${totalSymbols} symbol(s) across ${modules.length} file(s)`;
          inputSummary = 'project symbol & coverage map';
          outputSummary =
            untested.length > 0
              ? `Untested: ${untested.join(', ')}`
              : 'All runtime modules covered by tests';
          resultPayload = { modules };
          break;
        }

        case 'sandbox_compute': {
          const expr = String(args.expression ?? '').trim();
          const computed = evaluateExpression(expr);
          label = `Computed: ${computed.formatted}`;
          inputSummary = computed.expression.slice(0, 120);
          outputSummary = `= ${computed.formatted}`;
          resultPayload = { ...computed };
          break;
        }

        case 'web_research': {
          if (webResearchCalls >= MAX_WEB_RESEARCH_CALLS) {
            throw new Error(`Maximum of ${MAX_WEB_RESEARCH_CALLS} web_research calls reached.`);
          }
          webResearchCalls += 1;
          const query = String(args.query ?? '').trim();
          if (!query) throw new Error('web_research requires a non-empty query.');
          const focus = typeof args.focus === 'string' ? args.focus.trim() : undefined;
          const urls = Array.isArray(args.urls)
            ? args.urls.filter((u): u is string => typeof u === 'string')
            : [];

          const research = await runWebResearchSubquery({ query, urls, focus });
          addTokenUsage(tokenUsage, research.tokenUsage);
          for (const c of research.citations) {
            if (!citationsMap.has(c.uri)) citationsMap.set(c.uri, c);
          }
          for (const q of research.searchQueries) searchQueriesSet.add(q);
          for (const u of research.fetchedUrls) fetchedUrlsSet.add(u);

          label = `Web Docs #${webResearchCalls}: ${query.slice(0, 52)}`;
          inputSummary = query.slice(0, 100);
          outputSummary = `${research.citations.length} source(s) found`;
          resultPayload = {
            summary: research.summary,
            citations: research.citations.slice(0, 6),
            searchQueries: research.searchQueries,
          };
          break;
        }

        default: {
          status = 'error';
          label = `Unsupported coding tool: ${callName}`;
          inputSummary = callName;
          outputSummary = 'Tool not registered.';
          resultPayload = { error: `Unknown tool: ${callName}` };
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
      ? '\n\nWhen calling tools, emit a ```kova_tool JSON block with {"name":"code_read_file","arguments":{"path":"..."}}.'
      : '';
    const orMessages: OpenRouterMessage[] = [
      { role: 'system', content: `${systemInstruction}${toolFallbackNote}` },
      ...(req.history ?? []).slice(-6).map((msg) => ({
        role: msg.role,
        content: msg.content.slice(0, 3000),
      })),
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

    for (let turn = 0; turn < MAX_CODING_TURNS; turn++) {
      emit?.({
        type: 'phase',
        phase:
          turn === 0
            ? mode === 'plan'
              ? `OpenRouter (${modelInfo.id}): drafting architecture plan…`
              : `OpenRouter (${modelInfo.id}): inspecting files & building…`
            : `Iteration ${turn + 1} (${modelInfo.id}): applying edits & checking budget…`,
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
        emit?.({ type: 'phase', phase: 'Wrapping up build summary…', model: activeModel });
        break;
      }

      orMessages.push(reply.rawAssistantMessage);
      for (const tc of reply.toolCalls) {
        const resultPayload = await runSharedTool(tc.name, tc.args);
        if (reply.rawAssistantMessage.tool_calls && reply.rawAssistantMessage.tool_calls.length > 0) {
          orMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify(resultPayload).slice(0, 32_000),
          });
        } else {
          orMessages.push({
            role: 'user',
            content: `Tool "${tc.name}" output:\n${JSON.stringify(resultPayload).slice(0, 32_000)}`,
          });
        }
      }
    }
  } else {
    const ai = getGeminiClient();
    for (let turn = 0; turn < MAX_CODING_TURNS; turn++) {
      assertWithinBudget();
      emit?.({
        type: 'phase',
        phase:
          turn === 0
            ? mode === 'plan'
              ? 'Analyzing codebase & drafting architecture plan…'
              : 'Thinking & inspecting project files…'
            : `Iteration ${turn + 1}: Planning next code changes & verification…`,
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
      for (const c of grounding.citations) {
        if (!citationsMap.has(c.uri)) citationsMap.set(c.uri, c);
      }
      for (const q of grounding.searchQueries) searchQueriesSet.add(q);
      for (const u of grounding.fetchedUrls) fetchedUrlsSet.add(u);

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
        emit?.({ type: 'phase', phase: 'Wrapping up build summary…', model: activeModel });
        break;
      }

      if (modelContent) {
        contents.push(modelContent);
      }

      const functionResponseParts: Part[] = [];
      for (const call of functionCalls) {
        const args = (call.args ?? {}) as Record<string, unknown>;
        const callName = call.name ?? 'unknown_tool';
        const resultPayload = await runSharedTool(callName, args);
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

  const updatedFiles = Array.from(fileMap.values()).sort((a, b) => a.path.localeCompare(b.path));
  const diffs = computeProjectDiffs(originalFiles, updatedFiles);
  const auditResult = auditProjectDefects(updatedFiles);

  // Automatic final safety/test check if files were mutated and agent hasn't run a final verify
  if (mode === 'build' && diffs.length > 0 && (mutatedSinceLastVerify || !lastVerifyResult) && req.autoRunTests !== false) {
    const autoVerifyId = generateEntityId('step');
    emit?.({
      type: 'tool_start',
      id: autoVerifyId,
      toolName: 'code_run_verify',
      label: 'Running final sandbox build & unit tests…',
      detail: 'esbuild syntax + node:test',
    });
    lastVerifyResult = await verifyProjectInSandbox(updatedFiles, { runTests: true });
    toolTraces.push({
      id: generateEntityId('trace'),
      toolName: 'code_run_verify',
      label: `Auto-verify after patch: ${lastVerifyResult.summary}`,
      inputSummary: 'esbuild syntax + node:test',
      outputSummary: (lastVerifyResult.stderr || lastVerifyResult.stdout || lastVerifyResult.summary)
        .replace(/\s+/g, ' ')
        .slice(0, 200),
      status: lastVerifyResult.ok ? 'completed' : 'error',
      durationMs: lastVerifyResult.durationMs,
    });
    emit?.({
      type: 'tool_done',
      id: autoVerifyId,
      toolName: 'code_run_verify',
      label: lastVerifyResult.ok
        ? `Verified: ${lastVerifyResult.summary}`
        : `Verification failed: ${lastVerifyResult.summary}`,
      status: lastVerifyResult.ok ? 'completed' : 'error',
      durationMs: lastVerifyResult.durationMs,
    });
  }

  if (!finalText) {
    finalText =
      diffs.length > 0
        ? `Updated ${diffs.length} file${diffs.length === 1 ? '' : 's'}. Review the unified diffs and verification output in Code Studio.`
        : 'Inspection complete. Review the tool trace for details.';
  }

  return {
    reply: finalText,
    mode,
    modelUsed: activeModel,
    durationMs: Math.max(1, Date.now() - startedAt),
    updatedFiles,
    diffs,
    verifyResult: lastVerifyResult,
    auditResult,
    toolTraces,
    citations: Array.from(citationsMap.values()).slice(0, 12),
    searchQueries: Array.from(searchQueriesSet).slice(0, 10),
    fetchedUrls: Array.from(fetchedUrlsSet).slice(0, 8),
    tokenUsage,
    thinkingTrace: thinkingChunks.length > 0 ? thinkingChunks.join('\n\n') : undefined,
  };
}
