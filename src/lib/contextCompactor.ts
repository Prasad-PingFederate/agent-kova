import { discoverProjectFeatures } from './codeAnalyzer.ts';
import type {
  CodeAuditResult,
  CodeFileDiff,
  CompactionMetadata,
  VirtualProjectFile,
} from './types.ts';

export type SlashCommandName =
  | 'compact'
  | 'clear'
  | 'fix'
  | 'audit'
  | 'test'
  | 'plan'
  | 'review'
  | 'refactor'
  | 'explain'
  | 'diff'
  | 'repo-map'
  | 'model';

export interface SlashCommandSpec {
  name: SlashCommandName;
  usage: string;
  description: string;
  source: 'Claude Code' | 'Cursor' | 'Grok Build' | 'Aider' | 'Kova';
  immediate?: boolean;
}

export const SLASH_COMMANDS: SlashCommandSpec[] = [
  {
    name: 'compact',
    usage: '/compact [optional focus]',
    description: 'Compress conversation history into a dense lossless Working Memory checkpoint to free context tokens.',
    source: 'Claude Code',
    immediate: true,
  },
  {
    name: 'fix',
    usage: '/fix [file or defect]',
    description: 'Scan codebase for defects/failing tests and apply surgical fixes automatically.',
    source: 'Cursor',
  },
  {
    name: 'test',
    usage: '/test [file or module]',
    description: 'Generate comprehensive node:test unit tests for untested symbols and verify in sandbox.',
    source: 'Cursor',
  },
  {
    name: 'plan',
    usage: '/plan <goal>',
    description: 'Switch to Plan mode and author a reviewable multi-file architecture blueprint before editing.',
    source: 'Cursor',
  },
  {
    name: 'audit',
    usage: '/audit',
    description: 'Run full static security, reliability, and test-coverage audit immediately.',
    source: 'Kova',
    immediate: true,
  },
  {
    name: 'review',
    usage: '/review [focus]',
    description: 'Perform a senior engineer review of pending diffs and active files for edge cases and regressions.',
    source: 'Claude Code',
  },
  {
    name: 'refactor',
    usage: '/refactor <goal>',
    description: 'Safely refactor the active module into clean, modular TypeScript while keeping tests green.',
    source: 'Grok Build',
  },
  {
    name: 'explain',
    usage: '/explain [file]',
    description: 'Explain architecture, control flow, and subtle invariants of the active file or module.',
    source: 'Cursor',
  },
  {
    name: 'repo-map',
    usage: '/repo-map',
    description: 'Generate an Aider-style token-efficient structural symbol map of every file & export.',
    source: 'Aider',
    immediate: true,
  },
  {
    name: 'diff',
    usage: '/diff',
    description: 'Switch to Diff Review and inspect all modified/added lines against baseline.',
    source: 'Claude Code',
    immediate: true,
  },
  {
    name: 'model',
    usage: '/model',
    description: 'Open Model & Local LLM Hub to switch between Gemini 4 Cloud and Ollama / LM Studio / vLLM / llama.cpp.',
    source: 'Grok Build',
    immediate: true,
  },
  {
    name: 'clear',
    usage: '/clear',
    description: 'Clear the current agent chat thread while keeping all project files and checkpoints intact.',
    source: 'Claude Code',
    immediate: true,
  },
];

export interface ParsedSlashCommand {
  command: SlashCommandName;
  args: string;
}

export function parseSlashCommand(input: string): ParsedSlashCommand | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith('/')) return null;
  const match = trimmed.match(/^\/([a-z-]+)(?:\s+([\s\S]*))?$/i);
  if (!match) return null;
  const rawName = match[1].toLowerCase() as SlashCommandName;
  const matched = SLASH_COMMANDS.find((c) => c.name === rawName);
  if (!matched) return null;
  return {
    command: matched.name,
    args: (match[2] ?? '').trim(),
  };
}

/**
 * Rough token estimator (~3.8 chars per token, conservative for code + JSON).
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 3.8));
}

export interface ContextWindowMetrics {
  messageTokens: number;
  repoMapTokens: number;
  totalTokens: number;
  contextLimit: number;
  percentUsed: number;
  shouldCompact: boolean;
}

/**
 * Aider-style structural repository map: summarizes files, line counts, and exported symbols
 * in a tiny token footprint so Cloud and Local LLMs maintain full codebase awareness.
 */
export function buildCompactRepoMap(files: VirtualProjectFile[], maxChars = 4200): string {
  if (files.length === 0) return '(empty project)';
  const modules = discoverProjectFeatures(files);
  const lines: string[] = [];

  for (const mod of modules) {
    const symbolSummary =
      mod.symbols.length > 0
        ? mod.symbols
            .slice(0, 12)
            .map((s) => `${s.exported ? 'export ' : ''}${s.kind} ${s.name} (L${s.line})`)
            .join(', ')
        : '(no top-level symbols)';
    const testTag = mod.isTestFile
      ? ' [test]'
      : mod.hasTests
        ? ` [tested by ${mod.testFilePath}]`
        : ' [untested]';
    lines.push(`- ${mod.path} (${mod.lineCount}L, ${mod.language})${testTag}: ${symbolSummary}`);
  }

  const joined = lines.join('\n');
  return joined.length > maxChars ? `${joined.slice(0, maxChars)}\n…(truncated)` : joined;
}

export function estimateContextMetrics(params: {
  messages: Array<{ role: string; content: string }>;
  files: VirtualProjectFile[];
  contextLimit: number;
  autoCompactThreshold?: number;
}): ContextWindowMetrics {
  const limit = Math.max(2048, params.contextLimit || 32768);
  const threshold = params.autoCompactThreshold ?? 0.78;
  const messageTokens = params.messages.reduce(
    (sum, m) => sum + estimateTextTokens(m.content) + 12,
    0,
  );
  const repoMapTokens = estimateTextTokens(buildCompactRepoMap(params.files));
  // Baseline system prompt + tool schema overhead
  const overheadTokens = 650;
  const totalTokens = messageTokens + repoMapTokens + overheadTokens;
  const percentUsed = Math.min(100, Math.round((totalTokens / limit) * 100));
  return {
    messageTokens,
    repoMapTokens,
    totalTokens,
    contextLimit: limit,
    percentUsed,
    shouldCompact: totalTokens / limit >= threshold && params.messages.length >= 3,
  };
}

export interface MentionExtractionResult {
  cleanedPrompt: string;
  mentionedFiles: string[];
  includeDefects: boolean;
  includeDiff: boolean;
  includeRepoMap: boolean;
  injectedContext: string;
}

/**
 * Parses Cursor / Continue-style @mentions (@src/rateLimiter.ts, @defects, @diff, @repomap)
 * and prepares structured grounded context blocks for the coding agent.
 */
export function extractContextMentions(params: {
  prompt: string;
  files: VirtualProjectFile[];
  diffs?: CodeFileDiff[];
  auditResult?: CodeAuditResult;
}): MentionExtractionResult {
  const tokens = params.prompt.match(/@[A-Za-z0-9_./-]+/g) ?? [];
  const mentionedFiles: string[] = [];
  let includeDefects = false;
  let includeDiff = false;
  let includeRepoMap = false;

  for (const raw of tokens) {
    const key = raw.slice(1);
    const lower = key.toLowerCase();
    if (lower === 'defects' || lower === 'bugs') {
      includeDefects = true;
      continue;
    }
    if (lower === 'diff' || lower === 'changes') {
      includeDiff = true;
      continue;
    }
    if (lower === 'repomap' || lower === 'repo' || lower === 'codebase') {
      includeRepoMap = true;
      continue;
    }
    const exact = params.files.find((f) => f.path === key);
    const suffix =
      exact ??
      params.files.find(
        (f) => f.path.toLowerCase().endsWith(`/${lower}`) || f.path.toLowerCase() === lower,
      );
    if (suffix && !mentionedFiles.includes(suffix.path)) {
      mentionedFiles.push(suffix.path);
    }
  }

  const sections: string[] = [];
  for (const filePath of mentionedFiles.slice(0, 4)) {
    const file = params.files.find((f) => f.path === filePath);
    if (!file) continue;
    const excerpt =
      file.content.length > 6000 ? `${file.content.slice(0, 6000)}\n…(truncated)` : file.content;
    sections.push(`### Referenced File: ${file.path}\n\`\`\`${file.language || ''}\n${excerpt}\n\`\`\``);
  }

  if (includeRepoMap) {
    sections.push(`### Repository Symbol Map\n${buildCompactRepoMap(params.files)}`);
  }

  if (includeDefects && params.auditResult) {
    const defectLines =
      params.auditResult.defects.length > 0
        ? params.auditResult.defects
            .slice(0, 15)
            .map(
              (d) =>
                `- [${d.severity.toUpperCase()}] ${d.path}:${d.line} (${d.ruleId}): ${d.title} — ${d.suggestion}`,
            )
            .join('\n')
        : 'No static defects detected.';
    sections.push(`### Active Defect Audit\n${defectLines}`);
  }

  if (includeDiff && params.diffs) {
    const diffLines =
      params.diffs.length > 0
        ? params.diffs
            .slice(0, 6)
            .map((d) => `- ${d.status.toUpperCase()} ${d.path} (+${d.additions} / -${d.deletions})`)
            .join('\n')
        : 'No pending diffs against baseline.';
    sections.push(`### Pending Project Diffs\n${diffLines}`);
  }

  return {
    cleanedPrompt: params.prompt.trim(),
    mentionedFiles,
    includeDefects,
    includeDiff,
    includeRepoMap,
    injectedContext: sections.join('\n\n'),
  };
}

/**
 * Guaranteed deterministic lossless compaction fallback (also used as structured scaffold for LLM /compact).
 */
export function buildDeterministicCompactionSummary(params: {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  files?: VirtualProjectFile[];
  focus?: string;
}): string {
  const userGoals = params.messages
    .filter((m) => m.role === 'user')
    .map((m) => m.content.replace(/\s+/g, ' ').trim().slice(0, 180))
    .slice(-5);

  const assistantHighlights = params.messages
    .filter((m) => m.role === 'assistant')
    .map((m) => {
      const firstMeaningful = m.content
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.length > 12 && !l.startsWith('```'));
      return (firstMeaningful ?? m.content.trim()).slice(0, 200);
    })
    .slice(-4);

  const lines: string[] = ['## Compacted Working Memory Checkpoint'];
  if (params.focus?.trim()) {
    lines.push(`**Compaction Focus:** ${params.focus.trim()}`);
  }
  lines.push(`**Compressed Turns:** ${params.messages.length} prior message(s)`);
  if (userGoals.length > 0) {
    lines.push('\n### Key User Goals & Requests');
    for (const g of userGoals) lines.push(`- ${g}`);
  }
  if (assistantHighlights.length > 0) {
    lines.push('\n### Completed Work & Decisions');
    for (const h of assistantHighlights) lines.push(`- ${h}`);
  }
  if (params.files && params.files.length > 0) {
    lines.push('\n### Active Codebase Map');
    lines.push(buildCompactRepoMap(params.files, 1600));
  }
  return lines.join('\n');
}

/**
 * Replaces older conversation messages with a single compacted Working Memory Checkpoint
 * while preserving the most recent `keepTailCount` turns for immediate continuity.
 */
export function compactMessageHistory<
  T extends { id: string; role: 'user' | 'assistant'; content: string; createdAt: string },
>(params: {
  messages: T[];
  summaryText: string;
  checkpointId: string;
  modelUsed: string;
  focus?: string;
  keepTailCount?: number;
}): {
  compactedMessages: Array<T & { compaction?: CompactionMetadata }>;
  meta: CompactionMetadata;
} {
  const keepTail = Math.max(0, Math.min(params.keepTailCount ?? 2, Math.max(0, params.messages.length - 1)));
  const splitIndex = Math.max(1, params.messages.length - keepTail);
  const older = params.messages.slice(0, splitIndex);
  const tail = params.messages.slice(splitIndex);

  const tokensBefore = params.messages.reduce((sum, m) => sum + estimateTextTokens(m.content) + 12, 0);
  const summaryTokens = estimateTextTokens(params.summaryText) + 12;
  const tailTokens = tail.reduce((sum, m) => sum + estimateTextTokens(m.content) + 12, 0);
  const tokensAfter = summaryTokens + tailTokens;
  const savedTokens = Math.max(0, tokensBefore - tokensAfter);

  const meta: CompactionMetadata = {
    compactedMessageCount: older.length,
    tokensBefore,
    tokensAfter,
    savedTokens,
    focus: params.focus?.trim() || undefined,
    modelUsed: params.modelUsed,
    compactedAt: new Date().toISOString(),
  };

  const checkpointMessage = {
    id: params.checkpointId,
    role: 'assistant' as const,
    content: params.summaryText,
    createdAt: meta.compactedAt,
    compaction: meta,
  } as unknown as T & { compaction?: CompactionMetadata };

  return {
    compactedMessages: [checkpointMessage, ...tail],
    meta,
  };
}
