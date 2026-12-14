/**
 * Dify-inspired Visual Workflow Orchestrator, Variable Pool, Hybrid RAG Pipeline,
 * and Portable DSL Engine for Kova.
 *
 * Pure TypeScript, zero `eval` / `new Function`, runnable identically in both
 * browser (with Local Ollama or Cloud Gemini) and Node BaaS (`/api/workflows/run`).
 */

import { evaluateExpression } from './safeMath.ts';

export type WorkflowNodeType =
  | 'start'
  | 'knowledge'
  | 'http'
  | 'llm'
  | 'ifelse'
  | 'transform'
  | 'template'
  | 'output';

export type WorkflowConditionOperator =
  | 'contains'
  | 'not_contains'
  | 'equals'
  | 'not_equals'
  | 'gt'
  | 'lt'
  | 'is_empty'
  | 'is_not_empty'
  | 'regex';

export type WorkflowTransformOperation =
  | 'extract_json_path'
  | 'regex_extract'
  | 'word_count'
  | 'uppercase'
  | 'lowercase'
  | 'trim'
  | 'split_lines'
  | 'bullet_list'
  | 'math_eval';

export interface StartInputField {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'select';
  required?: boolean;
  defaultValue?: string;
  placeholder?: string;
  options?: string[];
}

export interface WorkflowNodeConfig {
  // start
  inputs?: StartInputField[];

  // knowledge (RAG retrieval)
  datasetId?: string;
  queryTemplate?: string;
  topK?: number;
  minScore?: number;

  // http (SSRF-safe public URL extractor)
  urlTemplate?: string;
  httpMethod?: 'GET';
  maxChars?: number;

  // llm
  systemPrompt?: string;
  userPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  engineOverride?: 'auto' | 'local' | 'cloud';

  // ifelse
  leftTemplate?: string;
  operator?: WorkflowConditionOperator;
  rightValue?: string;

  // transform (safe deterministic operations — zero eval)
  operation?: WorkflowTransformOperation;
  inputTemplate?: string;
  expression?: string; // JSON path, regex pattern, or math expression

  // template
  templateBody?: string;

  // output
  outputTemplate?: string;
  outputLabel?: string;
}

export interface WorkflowNode {
  id: string;
  type: WorkflowNodeType;
  title: string;
  subtitle?: string;
  x: number;
  y: number;
  config: WorkflowNodeConfig;
}

export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  /** Used on `ifelse` nodes to route `'true'` vs `'false'` branches */
  sourceHandle?: 'default' | 'true' | 'false';
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  description: string;
  category: 'outreach' | 'rag' | 'automation' | 'research' | 'custom';
  version: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  createdAt: string;
  updatedAt: string;
}

export type WorkflowNodeStatus = 'idle' | 'running' | 'completed' | 'skipped' | 'error';

export interface WorkflowNodeTrace {
  nodeId: string;
  nodeType: WorkflowNodeType;
  title: string;
  status: WorkflowNodeStatus;
  startedAt: string;
  durationMs: number;
  inputs?: Record<string, unknown>;
  outputs?: Record<string, unknown>;
  summary?: string;
  error?: string;
  engineUsed?: string;
}

export interface WorkflowRunTrace {
  runId: string;
  workflowId: string;
  workflowName: string;
  status: 'completed' | 'failed';
  startedAt: string;
  completedAt: string;
  totalDurationMs: number;
  inputs: Record<string, string>;
  finalOutput: string;
  nodeTraces: WorkflowNodeTrace[];
  variablePool: Record<string, Record<string, unknown>>;
  engineSummary: string;
}

export interface KnowledgeChunk {
  id: string;
  documentId: string;
  documentTitle: string;
  index: number;
  content: string;
  charCount: number;
  tokenEstimate: number;
  enabled: boolean;
}

export interface KnowledgeDocument {
  id: string;
  title: string;
  sourceType: 'text' | 'file' | 'url';
  sourceRef?: string;
  rawText: string;
  chunkSize: number;
  chunkOverlap: number;
  delimiter: string;
  chunks: KnowledgeChunk[];
  createdAt: string;
}

export interface KnowledgeDataset {
  id: string;
  name: string;
  description: string;
  documents: KnowledgeDocument[];
  createdAt: string;
  updatedAt: string;
}

export interface RagRetrievalMatch {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  chunkIndex: number;
  content: string;
  score: number;
  matchedTerms: string[];
}

export interface PromptIdeVariant {
  id: 'A' | 'B';
  label: string;
  engine: 'auto' | 'local' | 'cloud';
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
  userPrompt: string;
}

export interface PromptIdeState {
  name: string;
  variables: Record<string, string>;
  variantA: PromptIdeVariant;
  variantB: PromptIdeVariant;
}

export interface WorkflowStudioStore {
  version: 1;
  workflows: WorkflowDefinition[];
  datasets: KnowledgeDataset[];
  runLogs: WorkflowRunTrace[];
  promptIde: PromptIdeState;
}

export interface WorkflowRuntimeHandlers {
  runLlmStep?: (params: {
    node: WorkflowNode;
    systemPrompt: string;
    userPrompt: string;
    temperature: number;
    maxTokens: number;
    engineOverride: 'auto' | 'local' | 'cloud';
  }) => Promise<{
    text: string;
    engineLabel: string;
    promptTokens?: number;
    outputTokens?: number;
  }>;
  fetchUrlStep?: (params: {
    node: WorkflowNode;
    url: string;
    maxChars: number;
  }) => Promise<{
    url: string;
    title: string;
    text: string;
    status?: number;
  }>;
  onNodeProgress?: (trace: WorkflowNodeTrace) => void;
}

export const WORKFLOW_STUDIO_STORAGE_KEY = 'kova_workflow_studio_v1';

export const NODE_TYPE_META: Record<
  WorkflowNodeType,
  {
    label: string;
    shortLabel: string;
    description: string;
    accentText: string;
    accentDot: string;
    outputVars: string[];
  }
> = {
  start: {
    label: 'Start Inputs',
    shortLabel: 'START',
    description: 'Entry variables passed into the workflow graph.',
    accentText: 'text-blue-700 dark:text-blue-400',
    accentDot: 'bg-blue-600 dark:bg-blue-400',
    outputVars: ['(each configured input key)'],
  },
  knowledge: {
    label: 'Knowledge Retrieval',
    shortLabel: 'RAG',
    description: 'Hybrid BM25 + semantic top-K search over a Knowledge Base dataset.',
    accentText: 'text-emerald-700 dark:text-emerald-400',
    accentDot: 'bg-emerald-600 dark:bg-emerald-400',
    outputVars: ['context', 'top_match', 'match_count', 'citations'],
  },
  http: {
    label: 'HTTP Fetch',
    shortLabel: 'HTTP',
    description: 'Fetch and extract clean text from a public https:// URL.',
    accentText: 'text-sky-700 dark:text-sky-400',
    accentDot: 'bg-sky-600 dark:bg-sky-400',
    outputVars: ['body', 'title', 'url'],
  },
  llm: {
    label: 'LLM Reasoning',
    shortLabel: 'LLM',
    description: 'Run a prompt on Local Ollama or Gemini Cloud with variable injection.',
    accentText: 'text-indigo-700 dark:text-indigo-400',
    accentDot: 'bg-indigo-600 dark:bg-indigo-400',
    outputVars: ['text', 'engine'],
  },
  ifelse: {
    label: 'IF / ELSE Branch',
    shortLabel: 'BRANCH',
    description: 'Route execution to True or False downstream nodes deterministically.',
    accentText: 'text-amber-700 dark:text-amber-400',
    accentDot: 'bg-amber-600 dark:bg-amber-400',
    outputVars: ['matched', 'branch', 'evaluated'],
  },
  transform: {
    label: 'Safe Transform',
    shortLabel: 'DATA',
    description: 'Deterministic JSON path, regex, math, or text processing (zero eval).',
    accentText: 'text-violet-700 dark:text-violet-400',
    accentDot: 'bg-violet-600 dark:bg-violet-400',
    outputVars: ['result', 'count'],
  },
  template: {
    label: 'Template Builder',
    shortLabel: 'TMPL',
    description: 'Compose structured Markdown, JSON, or email drafts from upstream outputs.',
    accentText: 'text-teal-700 dark:text-teal-400',
    accentDot: 'bg-teal-600 dark:bg-teal-400',
    outputVars: ['output'],
  },
  output: {
    label: 'Final Output',
    shortLabel: 'END',
    description: 'Collects the final deliverable returned by the workflow or API.',
    accentText: 'text-slate-700 dark:text-slate-300',
    accentDot: 'bg-slate-600 dark:bg-slate-400',
    outputVars: ['answer'],
  },
};

export function createWorkflowId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

// ---------------------------------------------------------------------------
// 1. Variable Pool & Template Interpolation ({{#node.var#}} and {{var}})
// ---------------------------------------------------------------------------

function lookupPathInPool(
  ref: string,
  pool: Record<string, Record<string, unknown>>,
): unknown {
  const cleaned = ref.trim();
  if (!cleaned) return '';

  // Support `nodeId.field.nested`
  const parts = cleaned.split('.').filter(Boolean);
  if (parts.length >= 2) {
    const [nodeId, ...rest] = parts;
    const nodeScope = pool[nodeId];
    if (nodeScope && typeof nodeScope === 'object') {
      let cursor: unknown = nodeScope;
      for (const segment of rest) {
        if (cursor && typeof cursor === 'object' && segment in (cursor as Record<string, unknown>)) {
          cursor = (cursor as Record<string, unknown>)[segment];
        } else {
          return '';
        }
      }
      return cursor;
    }
  }

  // Fallback: check `start` scope directly for flat `{{var}}` references
  if (pool.start && cleaned in pool.start) {
    return pool.start[cleaned];
  }

  // Also check any node scope with a matching key if unique
  for (const scope of Object.values(pool)) {
    if (scope && typeof scope === 'object' && cleaned in scope) {
      return scope[cleaned];
    }
  }
  return '';
}

function stringifyPoolValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}

/**
 * Resolves Dify-style `{{#node_id.field#}}` AND Handlebars-style `{{variable}}` placeholders.
 */
export function resolveWorkflowTemplate(
  template: string,
  pool: Record<string, Record<string, unknown>>,
): string {
  if (!template) return '';
  // First resolve Dify-style `{{#node.var#}}`
  const afterDify = template.replace(/\{\{#\s*([a-zA-Z0-9_.-]+)\s*#\}\}/g, (_match, ref: string) => {
    return stringifyPoolValue(lookupPathInPool(ref, pool));
  });
  // Then resolve flat `{{var}}` or `{{node.var}}`
  return afterDify.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, ref: string) => {
    return stringifyPoolValue(lookupPathInPool(ref, pool));
  });
}

/**
 * Extracts unique `{{var}}` placeholder names for Prompt IDE dynamic input binding.
 */
export function extractTemplateVariables(text: string): string[] {
  if (!text) return [];
  const found = new Set<string>();
  const re = /\{\{(?:#)?\s*([a-zA-Z0-9_.-]+)\s*(?:#)?\}\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const key = match[1].trim();
    if (key) found.add(key);
  }
  return Array.from(found);
}

// ---------------------------------------------------------------------------
// 2. Safe Deterministic Condition & Transform Evaluators (Zero `eval`)
// ---------------------------------------------------------------------------

export function evaluateBranchCondition(params: {
  left: string;
  operator: WorkflowConditionOperator;
  right: string;
}): boolean {
  const left = (params.left ?? '').trim();
  const right = (params.right ?? '').trim();
  const leftLower = left.toLowerCase();
  const rightLower = right.toLowerCase();

  switch (params.operator) {
    case 'contains':
      return rightLower.length > 0 && leftLower.includes(rightLower);
    case 'not_contains':
      return rightLower.length === 0 || !leftLower.includes(rightLower);
    case 'equals':
      return leftLower === rightLower;
    case 'not_equals':
      return leftLower !== rightLower;
    case 'is_empty':
      return left.length === 0;
    case 'is_not_empty':
      return left.length > 0;
    case 'gt': {
      const a = Number(left.replace(/,/g, ''));
      const b = Number(right.replace(/,/g, ''));
      return Number.isFinite(a) && Number.isFinite(b) && a > b;
    }
    case 'lt': {
      const a = Number(left.replace(/,/g, ''));
      const b = Number(right.replace(/,/g, ''));
      return Number.isFinite(a) && Number.isFinite(b) && a < b;
    }
    case 'regex': {
      if (!right || right.length > 160) return false;
      try {
        const re = new RegExp(right, 'i');
        return re.test(left.slice(0, 8000));
      } catch {
        return false;
      }
    }
    default:
      return false;
  }
}

export function runSafeTransform(params: {
  operation: WorkflowTransformOperation;
  input: string;
  expression?: string;
}): { result: string; count: number } {
  const raw = params.input ?? '';
  const expr = (params.expression ?? '').trim();

  switch (params.operation) {
    case 'trim': {
      const cleaned = raw.replace(/\s+/g, ' ').trim();
      return { result: cleaned, count: cleaned.length };
    }
    case 'uppercase': {
      const out = raw.toUpperCase();
      return { result: out, count: out.length };
    }
    case 'lowercase': {
      const out = raw.toLowerCase();
      return { result: out, count: out.length };
    }
    case 'word_count': {
      const words = raw.trim().split(/\s+/).filter(Boolean);
      return { result: String(words.length), count: words.length };
    }
    case 'split_lines': {
      const lines = raw
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      return { result: JSON.stringify(lines, null, 2), count: lines.length };
    }
    case 'bullet_list': {
      const items = raw
        .split(/\r?\n|,|;/)
        .map((s) => s.replace(/^[-*•\d.)\s]+/, '').trim())
        .filter(Boolean);
      const formatted = items.map((item) => `- ${item}`).join('\n');
      return { result: formatted, count: items.length };
    }
    case 'regex_extract': {
      if (!expr || expr.length > 160) {
        return { result: '', count: 0 };
      }
      try {
        const re = new RegExp(expr, 'gi');
        const matches: string[] = [];
        const slice = raw.slice(0, 20_000);
        let m: RegExpExecArray | null;
        let safety = 0;
        while ((m = re.exec(slice)) !== null && safety < 200) {
          safety++;
          matches.push(m[1] ?? m[0]);
          if (m.index === re.lastIndex) re.lastIndex++;
        }
        const unique = Array.from(new Set(matches));
        return { result: unique.join(', '), count: unique.length };
      } catch {
        return { result: 'Invalid regular expression pattern', count: 0 };
      }
    }
    case 'extract_json_path': {
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (!expr) {
          return { result: JSON.stringify(parsed, null, 2), count: 1 };
        }
        const segments = expr
          .replace(/^\$\.?/, '')
          .split('.')
          .filter(Boolean);
        let cursor: unknown = parsed;
        for (const seg of segments) {
          if (Array.isArray(cursor)) {
            const idx = Number(seg);
            cursor = Number.isInteger(idx) ? cursor[idx] : undefined;
          } else if (cursor && typeof cursor === 'object') {
            cursor = (cursor as Record<string, unknown>)[seg];
          } else {
            cursor = undefined;
            break;
          }
        }
        if (cursor === undefined) return { result: '', count: 0 };
        const str = typeof cursor === 'string' ? cursor : JSON.stringify(cursor);
        return { result: str, count: Array.isArray(cursor) ? cursor.length : 1 };
      } catch {
        return { result: '', count: 0 };
      }
    }
    case 'math_eval': {
      const targetExpr = expr || raw;
      const evaluated = evaluateExpression(targetExpr);
      return { result: evaluated.formatted, count: Number.isFinite(evaluated.value) ? 1 : 0 };
    }
    default:
      return { result: raw, count: raw.length };
  }
}

// ---------------------------------------------------------------------------
// 3. Knowledge Base Chunking & Hybrid BM25 + Semantic Retrieval Engine
// ---------------------------------------------------------------------------

const STOP_WORDS = new Set([
  'to',
  'of',
  'in',
  'on',
  'at',
  'by',
  'as',
  'is',
  'it',
  'or',
  'be',
  'an',
  'we',
  'do',
  'if',
  'my',
  'so',
  'up',
  'no',
  'us',
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'your',
  'have',
  'will',
  'are',
  'was',
  'were',
  'can',
  'how',
  'what',
  'when',
  'where',
  'why',
  'into',
  'about',
  'our',
  'their',
  'they',
  'you',
  'not',
  'but',
  'all',
  'any',
  'has',
  'had',
  'its',
  'per',
  'via',
  'use',
]);

export function tokenizeSearchText(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^-+|-+$/g, ''))
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

export function estimateChunkTokens(text: string): number {
  return Math.max(1, Math.ceil(text.trim().length / 4));
}

/**
 * Splits raw text into clean, bounded chunks with configurable size, overlap, and delimiter.
 */
export function chunkDocumentText(params: {
  documentId: string;
  documentTitle: string;
  rawText: string;
  chunkSize?: number;
  chunkOverlap?: number;
  delimiter?: string;
}): KnowledgeChunk[] {
  const chunkSize = Math.min(Math.max(Math.round(params.chunkSize ?? 500), 120), 2400);
  const chunkOverlap = Math.min(Math.max(Math.round(params.chunkOverlap ?? 60), 0), Math.floor(chunkSize / 2));
  const rawDelimiter = params.delimiter ?? '\\n\\n';
  const delimiter = rawDelimiter.replace(/\\n/g, '\n').replace(/\\t/g, '\t');

  const normalized = params.rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const segments = delimiter
    ? normalized
        .split(delimiter)
        .map((s) => s.trim())
        .filter(Boolean)
    : [normalized];

  const rawChunks: string[] = [];
  let buffer = '';

  const flushBuffer = () => {
    const trimmed = buffer.trim();
    if (trimmed) rawChunks.push(trimmed);
    buffer = '';
  };

  for (const seg of segments) {
    if (seg.length <= chunkSize) {
      if (!buffer) {
        buffer = seg;
      } else if (buffer.length + 2 + seg.length <= chunkSize) {
        buffer = `${buffer}\n\n${seg}`;
      } else {
        const prev = buffer;
        flushBuffer();
        let overlapPrefix = '';
        if (chunkOverlap > 0 && prev.length > 0) {
          const sliceStart = Math.max(0, prev.length - chunkOverlap);
          let rawTail = prev.slice(sliceStart);
          if (sliceStart > 0 && !/\s/.test(prev[sliceStart - 1])) {
            const firstWs = rawTail.search(/\s/);
            rawTail = firstWs >= 0 ? rawTail.slice(firstWs + 1) : '';
          }
          overlapPrefix = rawTail.trim();
        }
        buffer = overlapPrefix && overlapPrefix.length + 2 + seg.length <= chunkSize
          ? `${overlapPrefix}\n${seg}`
          : seg;
      }
      continue;
    }

    // Long segment: slice with overlap along sentence/word boundaries
    flushBuffer();
    let offset = 0;
    const step = Math.max(80, chunkSize - chunkOverlap);
    while (offset < seg.length) {
      let end = Math.min(seg.length, offset + chunkSize);
      if (end < seg.length) {
        const lastSpace = seg.lastIndexOf(' ', end);
        if (lastSpace > offset + Math.floor(chunkSize * 0.6)) {
          end = lastSpace;
        }
      }
      const slice = seg.slice(offset, end).trim();
      if (slice) rawChunks.push(slice);
      if (end >= seg.length) break;
      offset += step;
    }
  }
  flushBuffer();

  return rawChunks.slice(0, 300).map((content, index) => ({
    id: `${params.documentId}_c${index + 1}`,
    documentId: params.documentId,
    documentTitle: params.documentTitle,
    index,
    content,
    charCount: content.length,
    tokenEstimate: estimateChunkTokens(content),
    enabled: true,
  }));
}

/**
 * Hybrid BM25 + bigram phrase + prefix semantic scorer over a KnowledgeDataset.
 */
export function searchKnowledgeDataset(
  dataset: KnowledgeDataset | undefined,
  query: string,
  options?: { topK?: number; minScore?: number },
): {
  matches: RagRetrievalMatch[];
  contextBlock: string;
  citations: string;
} {
  if (!dataset || !query.trim()) {
    return { matches: [], contextBlock: '', citations: '' };
  }

  const topK = Math.min(Math.max(Math.round(options?.topK ?? 3), 1), 12);
  const minScore = Math.min(Math.max(options?.minScore ?? 0.08, 0), 0.95);

  const chunks: KnowledgeChunk[] = [];
  for (const doc of dataset.documents) {
    for (const chunk of doc.chunks) {
      if (chunk.enabled && chunk.content.trim()) {
        chunks.push(chunk);
      }
    }
  }
  if (chunks.length === 0) {
    return { matches: [], contextBlock: '', citations: '' };
  }

  const queryTokens = tokenizeSearchText(query);
  const queryLower = query.toLowerCase().trim();
  if (queryTokens.length === 0) {
    return { matches: [], contextBlock: '', citations: '' };
  }

  // Precompute document frequencies & average chunk length for BM25
  const chunkTokensList = chunks.map((c) => tokenizeSearchText(`${c.documentTitle} ${c.content}`));
  const avgLen =
    chunkTokensList.reduce((acc, toks) => acc + toks.length, 0) / Math.max(1, chunks.length);
  const docFreq = new Map<string, number>();

  for (const toks of chunkTokensList) {
    const unique = new Set(toks);
    for (const tok of unique) {
      docFreq.set(tok, (docFreq.get(tok) ?? 0) + 1);
    }
  }

  // Build query bigrams for phrase proximity boost
  const queryBigrams: string[] = [];
  for (let i = 0; i < queryTokens.length - 1; i++) {
    queryBigrams.push(`${queryTokens[i]} ${queryTokens[i + 1]}`);
  }

  const k1 = 1.4;
  const b = 0.65;
  const N = chunks.length;

  const rawScored: Array<{ chunk: KnowledgeChunk; rawScore: number; matchedTerms: string[] }> = [];

  for (let idx = 0; idx < chunks.length; idx++) {
    const chunk = chunks[idx];
    const toks = chunkTokensList[idx];
    const docLen = Math.max(1, toks.length);
    const termFreq = new Map<string, number>();
    for (const t of toks) {
      termFreq.set(t, (termFreq.get(t) ?? 0) + 1);
    }

    let bm25 = 0;
    const matched = new Set<string>();

    for (const qTok of queryTokens) {
      let tf = termFreq.get(qTok) ?? 0;
      let prefixBonus = 0;

      // Semantic stem/prefix overlap fallback (e.g., "affiliate" matches "affiliates", "traffic" matches "traffics")
      if (tf === 0 && qTok.length >= 4) {
        for (const [docTok, count] of termFreq.entries()) {
          if (docTok.startsWith(qTok.slice(0, 4)) || qTok.startsWith(docTok.slice(0, 4))) {
            prefixBonus += 0.55 * Math.min(count, 2);
            matched.add(docTok);
          }
        }
      } else if (tf > 0) {
        matched.add(qTok);
      }

      if (tf > 0 || prefixBonus > 0) {
        const df = docFreq.get(qTok) ?? 1;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        const effectiveTf = tf + prefixBonus;
        bm25 += idf * ((effectiveTf * (k1 + 1)) / (effectiveTf + k1 * (1 - b + (b * docLen) / avgLen)));
      }
    }

    // Coverage ratio + exact/bigram phrase boost
    const coverage = matched.size / Math.max(1, new Set(queryTokens).size);
    const contentLower = `${chunk.documentTitle} ${chunk.content}`.toLowerCase();
    let phraseBoost = 0;
    if (queryLower.length >= 4 && contentLower.includes(queryLower)) {
      phraseBoost += 0.35;
    }
    for (const bg of queryBigrams) {
      if (contentLower.includes(bg)) {
        phraseBoost += 0.15;
      }
    }

    const combined = bm25 > 0 ? bm25 * 0.65 + coverage * 1.15 + phraseBoost : 0;
    if (combined > 0) {
      rawScored.push({
        chunk,
        rawScore: combined,
        matchedTerms: Array.from(matched),
      });
    }
  }

  if (rawScored.length === 0) {
    return { matches: [], contextBlock: '', citations: '' };
  }

  rawScored.sort((a, bItem) => bItem.rawScore - a.rawScore);
  const maxRaw = Math.max(rawScored[0].rawScore, 1.4);

  const matches: RagRetrievalMatch[] = rawScored
    .map((item) => {
      const normalizedScore = Math.min(0.99, Math.round((item.rawScore / maxRaw) * 100) / 100);
      return {
        chunkId: item.chunk.id,
        documentId: item.chunk.documentId,
        documentTitle: item.chunk.documentTitle,
        chunkIndex: item.chunk.index + 1,
        content: item.chunk.content,
        score: normalizedScore,
        matchedTerms: item.matchedTerms,
      };
    })
    .filter((m) => m.score >= minScore)
    .slice(0, topK);

  const contextBlock = matches
    .map(
      (m, i) =>
        `[${i + 1}] ${m.documentTitle} (Chunk #${m.chunkIndex}, Relevance ${Math.round(m.score * 100)}%)\n${m.content}`,
    )
    .join('\n\n---\n\n');

  const citations = matches
    .map((m, i) => `[${i + 1}] ${m.documentTitle} #${m.chunkIndex} (${Math.round(m.score * 100)}%)`)
    .join(' · ');

  return { matches, contextBlock, citations };
}

// ---------------------------------------------------------------------------
// 4. Topological DAG Workflow Executor (with IF/ELSE branch routing)
// ---------------------------------------------------------------------------

export function getTopologicalOrder(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
): { order: WorkflowNode[]; hasCycle: boolean } {
  const nodeMap = new Map<string, WorkflowNode>();
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();

  for (const node of nodes) {
    nodeMap.set(node.id, node);
    inDegree.set(node.id, 0);
    adj.set(node.id, []);
  }

  for (const edge of edges) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) continue;
    adj.get(edge.source)!.push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  // Deterministic tie-breaking by x coordinate, then y coordinate
  const queue: WorkflowNode[] = nodes
    .filter((n) => (inDegree.get(n.id) ?? 0) === 0)
    .sort((a, b) => a.x - b.x || a.y - b.y);

  const order: WorkflowNode[] = [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    order.push(current);
    const neighbors = adj.get(current.id) ?? [];
    for (const nextId of neighbors) {
      const nextDeg = (inDegree.get(nextId) ?? 1) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) {
        const nextNode = nodeMap.get(nextId);
        if (nextNode) {
          queue.push(nextNode);
          queue.sort((a, b) => a.x - b.x || a.y - b.y);
        }
      }
    }
  }

  return {
    order,
    hasCycle: order.length !== nodes.length,
  };
}

export async function executeWorkflowGraph(params: {
  workflow: WorkflowDefinition;
  inputs: Record<string, string>;
  datasets?: KnowledgeDataset[];
  handlers?: WorkflowRuntimeHandlers;
}): Promise<WorkflowRunTrace> {
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  const runId = createWorkflowId('wfrun');

  const { workflow, inputs } = params;
  const datasets = params.datasets ?? [];
  const handlers = params.handlers ?? {};

  const { order, hasCycle } = getTopologicalOrder(workflow.nodes, workflow.edges);
  if (hasCycle) {
    const completedAt = new Date().toISOString();
    return {
      runId,
      workflowId: workflow.id,
      workflowName: workflow.name,
      status: 'failed',
      startedAt,
      completedAt,
      totalDurationMs: Date.now() - startedAtMs,
      inputs,
      finalOutput: 'Workflow graph contains a cycle. Remove circular edges before running.',
      nodeTraces: [],
      variablePool: {},
      engineSummary: 'Validation Error',
    };
  }

  const incomingByNode = new Map<string, WorkflowEdge[]>();
  const outgoingByNode = new Map<string, WorkflowEdge[]>();
  for (const n of workflow.nodes) {
    incomingByNode.set(n.id, []);
    outgoingByNode.set(n.id, []);
  }
  for (const e of workflow.edges) {
    incomingByNode.get(e.target)?.push(e);
    outgoingByNode.get(e.source)?.push(e);
  }

  const activeEdgeIds = new Set<string>();
  const variablePool: Record<string, Record<string, unknown>> = {};
  const nodeTraces: WorkflowNodeTrace[] = [];
  const enginesUsed = new Set<string>();
  let finalOutput = '';
  let failed = false;

  for (const node of order) {
    const incoming = incomingByNode.get(node.id) ?? [];

    // A non-root node runs only if at least one incoming edge was activated by an executed predecessor
    if (incoming.length > 0 && !incoming.some((e) => activeEdgeIds.has(e.id))) {
      const skippedTrace: WorkflowNodeTrace = {
        nodeId: node.id,
        nodeType: node.type,
        title: node.title,
        status: 'skipped',
        startedAt: new Date().toISOString(),
        durationMs: 0,
        summary: 'Skipped (inactive conditional branch)',
      };
      nodeTraces.push(skippedTrace);
      handlers.onNodeProgress?.(skippedTrace);
      continue;
    }

    const nodeStartMs = Date.now();
    const nodeStartedAt = new Date(nodeStartMs).toISOString();
    handlers.onNodeProgress?.({
      nodeId: node.id,
      nodeType: node.type,
      title: node.title,
      status: 'running',
      startedAt: nodeStartedAt,
      durationMs: 0,
      summary: 'Executing…',
    });

    try {
      let outputs: Record<string, unknown> = {};
      let resolvedInputs: Record<string, unknown> = {};
      let summary = '';
      let engineUsed: string | undefined;
      let activeHandle: 'default' | 'true' | 'false' | 'all' = 'all';

      if (node.type === 'start') {
        const fields = node.config.inputs ?? [];
        const startValues: Record<string, string> = { ...inputs };
        for (const f of fields) {
          if (startValues[f.key] === undefined || startValues[f.key] === '') {
            startValues[f.key] = f.defaultValue ?? '';
          }
        }
        resolvedInputs = startValues;
        outputs = startValues;
        // Also alias under `start` so `{{#start.key#}}` always works regardless of node id
        variablePool.start = startValues;
        summary = `${Object.keys(startValues).length} input variable${Object.keys(startValues).length === 1 ? '' : 's'} loaded`;
      } else if (node.type === 'knowledge') {
        const query = resolveWorkflowTemplate(node.config.queryTemplate ?? '', variablePool);
        const dataset =
          datasets.find((d) => d.id === node.config.datasetId) ?? datasets[0];
        const rag = searchKnowledgeDataset(dataset, query, {
          topK: node.config.topK ?? 3,
          minScore: node.config.minScore ?? 0.08,
        });
        resolvedInputs = {
          dataset: dataset?.name ?? 'None',
          query,
          topK: node.config.topK ?? 3,
        };
        outputs = {
          context: rag.contextBlock || 'No matching knowledge chunks found.',
          top_match: rag.matches[0]?.content ?? '',
          match_count: rag.matches.length,
          citations: rag.citations || 'No citations',
          matches: rag.matches,
        };
        engineUsed = 'Hybrid BM25 RAG';
        enginesUsed.add(engineUsed);
        summary = `Retrieved ${rag.matches.length} chunk${rag.matches.length === 1 ? '' : 's'} from ${dataset?.name ?? 'Knowledge Base'}`;
      } else if (node.type === 'http') {
        const url = resolveWorkflowTemplate(node.config.urlTemplate ?? '', variablePool).trim();
        const maxChars = Math.min(Math.max(node.config.maxChars ?? 3000, 300), 12_000);
        resolvedInputs = { url, method: 'GET', maxChars };
        if (!url) {
          throw new Error('HTTP Fetch node requires a resolved https:// URL.');
        }
        if (!handlers.fetchUrlStep) {
          throw new Error('HTTP Fetch runtime handler is not connected.');
        }
        const fetched = await handlers.fetchUrlStep({ node, url, maxChars });
        outputs = {
          url: fetched.url,
          title: fetched.title,
          body: fetched.text.slice(0, maxChars),
          status: fetched.status ?? 200,
        };
        engineUsed = 'SSRF-Safe Web Fetch';
        enginesUsed.add(engineUsed);
        summary = `Fetched ${fetched.title || fetched.url} (${String(outputs.body).length} chars)`;
      } else if (node.type === 'llm') {
        const systemPrompt = resolveWorkflowTemplate(node.config.systemPrompt ?? '', variablePool);
        const userPrompt = resolveWorkflowTemplate(node.config.userPrompt ?? '', variablePool);
        const temperature = node.config.temperature ?? 0.35;
        const maxTokens = node.config.maxTokens ?? 900;
        const engineOverride = node.config.engineOverride ?? 'auto';
        resolvedInputs = { systemPrompt, userPrompt, temperature, maxTokens, engineOverride };
        if (!userPrompt.trim()) {
          throw new Error('LLM node user prompt resolved to empty text.');
        }
        if (!handlers.runLlmStep) {
          throw new Error('LLM runtime handler is not connected.');
        }
        const llmRes = await handlers.runLlmStep({
          node,
          systemPrompt,
          userPrompt,
          temperature,
          maxTokens,
          engineOverride,
        });
        outputs = {
          text: llmRes.text,
          engine: llmRes.engineLabel,
          prompt_tokens: llmRes.promptTokens ?? 0,
          output_tokens: llmRes.outputTokens ?? 0,
        };
        engineUsed = llmRes.engineLabel;
        enginesUsed.add(engineUsed);
        summary = `${llmRes.engineLabel} · ${llmRes.text.length} chars`;
      } else if (node.type === 'ifelse') {
        const left = resolveWorkflowTemplate(node.config.leftTemplate ?? '', variablePool);
        const operator = node.config.operator ?? 'contains';
        const right = resolveWorkflowTemplate(node.config.rightValue ?? '', variablePool);
        const matched = evaluateBranchCondition({ left, operator, right });
        activeHandle = matched ? 'true' : 'false';
        resolvedInputs = { left, operator, right };
        outputs = {
          matched,
          branch: activeHandle,
          evaluated: `${left.slice(0, 60)} ${operator} ${right.slice(0, 40)}`,
        };
        engineUsed = 'Deterministic Branch';
        summary = `Routed to ${matched ? 'TRUE' : 'FALSE'} branch`;
      } else if (node.type === 'transform') {
        const operation = node.config.operation ?? 'trim';
        const input = resolveWorkflowTemplate(node.config.inputTemplate ?? '', variablePool);
        const expression = resolveWorkflowTemplate(node.config.expression ?? '', variablePool);
        resolvedInputs = { operation, input: input.slice(0, 400), expression };
        const transformed = runSafeTransform({ operation, input, expression });
        outputs = {
          result: transformed.result,
          count: transformed.count,
        };
        engineUsed = 'Deterministic Transform';
        summary = `${operation} → ${transformed.result.slice(0, 72)}${transformed.result.length > 72 ? '…' : ''}`;
      } else if (node.type === 'template') {
        const rendered = resolveWorkflowTemplate(node.config.templateBody ?? '', variablePool);
        resolvedInputs = { templateLength: (node.config.templateBody ?? '').length };
        outputs = { output: rendered };
        engineUsed = 'Template Engine';
        summary = `Rendered ${rendered.length} chars`;
      } else if (node.type === 'output') {
        const rendered = resolveWorkflowTemplate(node.config.outputTemplate ?? '', variablePool);
        resolvedInputs = { label: node.config.outputLabel ?? 'Final Answer' };
        outputs = { answer: rendered };
        finalOutput = rendered;
        summary = `Delivered ${rendered.length} chars`;
      }

      variablePool[node.id] = outputs;

      // Activate downstream edges
      const outgoing = outgoingByNode.get(node.id) ?? [];
      for (const edge of outgoing) {
        if (activeHandle === 'all') {
          activeEdgeIds.add(edge.id);
        } else {
          const handle = edge.sourceHandle ?? 'true';
          if (handle === activeHandle) {
            activeEdgeIds.add(edge.id);
          }
        }
      }

      const trace: WorkflowNodeTrace = {
        nodeId: node.id,
        nodeType: node.type,
        title: node.title,
        status: 'completed',
        startedAt: nodeStartedAt,
        durationMs: Date.now() - nodeStartMs,
        inputs: resolvedInputs,
        outputs,
        summary,
        engineUsed,
      };
      nodeTraces.push(trace);
      handlers.onNodeProgress?.(trace);
    } catch (err) {
      failed = true;
      const errMsg = err instanceof Error ? err.message : 'Node execution failed.';
      const errTrace: WorkflowNodeTrace = {
        nodeId: node.id,
        nodeType: node.type,
        title: node.title,
        status: 'error',
        startedAt: nodeStartedAt,
        durationMs: Date.now() - nodeStartMs,
        error: errMsg,
        summary: errMsg,
      };
      nodeTraces.push(errTrace);
      handlers.onNodeProgress?.(errTrace);
      finalOutput = `Workflow stopped at "${node.title}": ${errMsg}`;
      break;
    }
  }

  // Fallback output if workflow had no explicit `output` node
  if (!failed && !finalOutput && nodeTraces.length > 0) {
    const lastCompleted = [...nodeTraces].reverse().find((t) => t.status === 'completed');
    if (lastCompleted?.outputs) {
      finalOutput = stringifyPoolValue(
        lastCompleted.outputs.answer ??
          lastCompleted.outputs.output ??
          lastCompleted.outputs.text ??
          lastCompleted.outputs.result ??
          lastCompleted.outputs.context ??
          lastCompleted.outputs,
      );
    }
  }

  const completedAt = new Date().toISOString();
  return {
    runId,
    workflowId: workflow.id,
    workflowName: workflow.name,
    status: failed ? 'failed' : 'completed',
    startedAt,
    completedAt,
    totalDurationMs: Date.now() - startedAtMs,
    inputs,
    finalOutput,
    nodeTraces,
    variablePool,
    engineSummary:
      enginesUsed.size > 0 ? Array.from(enginesUsed).join(' + ') : 'Deterministic Engine',
  };
}

// ---------------------------------------------------------------------------
// 5. Portable Dify-Style DSL Export & Import Validation
// ---------------------------------------------------------------------------

export interface WorkflowDslEnvelope {
  schema: 'kova.dify-dsl.v1';
  exportedAt: string;
  workflow: WorkflowDefinition;
}

const VALID_NODE_TYPES = new Set<WorkflowNodeType>([
  'start',
  'knowledge',
  'http',
  'llm',
  'ifelse',
  'transform',
  'template',
  'output',
]);

export function exportWorkflowDsl(workflow: WorkflowDefinition): string {
  const envelope: WorkflowDslEnvelope = {
    schema: 'kova.dify-dsl.v1',
    exportedAt: new Date().toISOString(),
    workflow,
  };
  return JSON.stringify(envelope, null, 2);
}

export function parseWorkflowDsl(rawJson: string): {
  ok: true;
  workflow: WorkflowDefinition;
} | {
  ok: false;
  error: string;
} {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const candidate =
      parsed && typeof parsed === 'object' && parsed.workflow && typeof parsed.workflow === 'object'
        ? (parsed.workflow as Record<string, unknown>)
        : parsed;

    if (!candidate || typeof candidate !== 'object') {
      return { ok: false, error: 'DSL must be a valid JSON object.' };
    }
    const name = typeof candidate.name === 'string' && candidate.name.trim()
      ? candidate.name.trim().slice(0, 120)
      : 'Imported Workflow';
    const description =
      typeof candidate.description === 'string' ? candidate.description.trim().slice(0, 320) : '';

    if (!Array.isArray(candidate.nodes) || candidate.nodes.length === 0) {
      return { ok: false, error: 'DSL workflow must contain at least one node.' };
    }
    if (candidate.nodes.length > 40) {
      return { ok: false, error: 'DSL workflow exceeds maximum limit of 40 nodes.' };
    }

    const sanitizedNodes: WorkflowNode[] = [];
    const seenIds = new Set<string>();
    for (const rawNode of candidate.nodes) {
      if (!rawNode || typeof rawNode !== 'object') continue;
      const n = rawNode as Record<string, unknown>;
      const id = typeof n.id === 'string' ? n.id.trim().slice(0, 48) : '';
      const type = n.type as WorkflowNodeType;
      if (!id || seenIds.has(id) || !VALID_NODE_TYPES.has(type)) {
        return { ok: false, error: `Invalid or duplicate node definition ("${id || 'unknown'}").` };
      }
      seenIds.add(id);
      sanitizedNodes.push({
        id,
        type,
        title: typeof n.title === 'string' && n.title.trim() ? n.title.trim().slice(0, 80) : NODE_TYPE_META[type].label,
        subtitle: typeof n.subtitle === 'string' ? n.subtitle.trim().slice(0, 100) : undefined,
        x: typeof n.x === 'number' && Number.isFinite(n.x) ? Math.round(n.x) : 80,
        y: typeof n.y === 'number' && Number.isFinite(n.y) ? Math.round(n.y) : 120,
        config: n.config && typeof n.config === 'object' ? (n.config as WorkflowNodeConfig) : {},
      });
    }

    const rawEdges = Array.isArray(candidate.edges) ? candidate.edges : [];
    const sanitizedEdges: WorkflowEdge[] = [];
    for (const rawEdge of rawEdges) {
      if (!rawEdge || typeof rawEdge !== 'object') continue;
      const e = rawEdge as Record<string, unknown>;
      const source = typeof e.source === 'string' ? e.source.trim() : '';
      const target = typeof e.target === 'string' ? e.target.trim() : '';
      if (!seenIds.has(source) || !seenIds.has(target) || source === target) continue;
      const handle =
        e.sourceHandle === 'true' || e.sourceHandle === 'false' ? e.sourceHandle : 'default';
      sanitizedEdges.push({
        id:
          typeof e.id === 'string' && e.id.trim()
            ? e.id.trim().slice(0, 64)
            : `edge_${source}_${target}_${handle}`,
        source,
        target,
        sourceHandle: handle,
      });
    }

    const { hasCycle } = getTopologicalOrder(sanitizedNodes, sanitizedEdges);
    if (hasCycle) {
      return { ok: false, error: 'Imported workflow graph contains a cycle.' };
    }

    const now = new Date().toISOString();
    return {
      ok: true,
      workflow: {
        id: createWorkflowId('wf'),
        name,
        description,
        category: 'custom',
        version: '1.0.0',
        nodes: sanitizedNodes,
        edges: sanitizedEdges,
        createdAt: now,
        updatedAt: now,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid DSL JSON.',
    };
  }
}

// ---------------------------------------------------------------------------
// 6. Preloaded Starter Knowledge Base & Dify-Style Workflow Templates
// ---------------------------------------------------------------------------

export function createStarterKnowledgeDatasets(): KnowledgeDataset[] {
  const now = new Date().toISOString();
  const doc1Id = 'doc_bharatbazaro_playbook';
  const doc1Text = [
    'BharatBazaro Brand Partnership Playbook (India D2C & Amazon.in)',
    'BharatBazaro.com curates verified price drops, festival offers, and category buying guides for Indian shoppers on Amazon.in, Flipkart, and direct-to-consumer stores.',
    'Why Mid-Size Indian D2C Brands Convert Best: Unlike global conglomerates that route inquiries to strict US affiliate portals requiring 50k+ monthly views, Indian D2C brands (Portronics, Ambrane, Mivi, Hammer, Crossbeats, Agaro, Lifelong, Noise) actively welcome free product spotlights, YouTube/blog reviews, and direct Amazon storefront traffic.',
    'Zero-Risk Partnership Pitch Framework: Offer free featured placement in a curated comparison guide with direct links to their Amazon.in storefront or official D2C site. Never ask for upfront fees. Request three easy items: (1) their top 3-5 bestseller links, (2) any active coupon code or upcoming sale price, and (3) their direct affiliate or partnerships contact.',
    'Traffic & Approval Growth Checklist for Affiliate Networks (Rakuten, Impact, Cuelinks, Admitad): Publish at least 25-40 high-intent evergreen buyer guides (e.g., "Best ANC Earbuds Under ₹2,000 in India 2026"), add visible About, Contact, and Affiliate Disclosure pages, submit XML sitemap to Google Search Console, and build a Telegram/WhatsApp daily deal channel to demonstrate engaged click-through traffic.',
    'Non-US Individual Tax Filing Tip: Indian publishers operating as an unregistered individual select W-8BEN (Beneficial Owner of Income — Individual, Non-U.S. Person) and enter their Indian PAN as the Foreign Tax Identifying Number (FTIN) to claim India-US tax treaty benefits.',
  ].join('\n\n');

  const doc2Id = 'doc_kova_seo_blueprint';
  const doc2Text = [
    'High-Converting Deal & SEO Content Blueprint',
    'Title Formula: Include exact INR price bracket + year + primary benefit (e.g., "7 Best Fast-Charging Power Banks Under ₹1,500 in India — Tested").',
    'Above-the-Fold Comparison Table: Place a 3-column quick-pick table (Best Overall, Best Budget, Best Battery) within the first 250 words so mobile shoppers click within 15 seconds.',
    'Internal Linking & Topical Authority: Interlink every brand review back to its category hub (Audio, Power Banks, Smartwatches, Home Appliances) and embed live price-drop callouts to boost session duration and organic Google rankings.',
  ].join('\n\n');

  return [
    {
      id: 'ds_bharatbazaro_kb',
      name: 'BharatBazaro Growth & Partnership KB',
      description:
        'Curated India D2C outreach strategy, affiliate approval checklist, and SEO traffic growth playbook.',
      documents: [
        {
          id: doc1Id,
          title: 'Brand Partnership & Affiliate Playbook.md',
          sourceType: 'text',
          rawText: doc1Text,
          chunkSize: 480,
          chunkOverlap: 60,
          delimiter: '\\n\\n',
          chunks: chunkDocumentText({
            documentId: doc1Id,
            documentTitle: 'Brand Partnership & Affiliate Playbook.md',
            rawText: doc1Text,
            chunkSize: 480,
            chunkOverlap: 60,
            delimiter: '\\n\\n',
          }),
          createdAt: now,
        },
        {
          id: doc2Id,
          title: 'SEO Deal Content Blueprint.md',
          sourceType: 'text',
          rawText: doc2Text,
          chunkSize: 460,
          chunkOverlap: 50,
          delimiter: '\\n\\n',
          chunks: chunkDocumentText({
            documentId: doc2Id,
            documentTitle: 'SEO Deal Content Blueprint.md',
            rawText: doc2Text,
            chunkSize: 460,
            chunkOverlap: 50,
            delimiter: '\\n\\n',
          }),
          createdAt: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export function createStarterWorkflows(): WorkflowDefinition[] {
  const now = new Date().toISOString();

  const leadQualifierWorkflow: WorkflowDefinition = {
    id: 'wf_lead_branch_router',
    name: 'Lead Qualification & Branch Router',
    description:
      'Deterministic Dify-style RAG + IF/ELSE pipeline: retrieves playbook context, scores brand fit, and routes to Instant Pitch vs Traffic-First Playbook with zero API cost.',
    category: 'outreach',
    version: '1.0.0',
    createdAt: now,
    updatedAt: now,
    nodes: [
      {
        id: 'start',
        type: 'start',
        title: 'Brand Lead Input',
        subtitle: 'Entry variables',
        x: 24,
        y: 145,
        config: {
          inputs: [
            {
              key: 'brand_name',
              label: 'Brand Name',
              type: 'text',
              required: true,
              defaultValue: 'Portronics',
              placeholder: 'e.g. Portronics, Ambrane, Anker',
            },
            {
              key: 'brand_tier',
              label: 'Brand Tier',
              type: 'select',
              defaultValue: 'India D2C',
              options: ['India D2C', 'Global Enterprise'],
            },
            {
              key: 'category',
              label: 'Product Category',
              type: 'text',
              defaultValue: 'Bluetooth speakers & fast chargers under ₹2,000',
            },
          ],
        },
      },
      {
        id: 'rag_kb',
        type: 'knowledge',
        title: 'Playbook Retrieval',
        subtitle: 'Hybrid BM25 RAG',
        x: 266,
        y: 145,
        config: {
          datasetId: 'ds_bharatbazaro_kb',
          queryTemplate: '{{#start.brand_tier#}} {{#start.brand_name#}} partnership affiliate {{#start.category#}}',
          topK: 2,
          minScore: 0.08,
        },
      },
      {
        id: 'branch_fit',
        type: 'ifelse',
        title: 'India D2C Fit Check',
        subtitle: 'IF brand_tier contains D2C',
        x: 508,
        y: 145,
        config: {
          leftTemplate: '{{#start.brand_tier#}}',
          operator: 'contains',
          rightValue: 'D2C',
        },
      },
      {
        id: 'tmpl_direct_pitch',
        type: 'template',
        title: 'Direct D2C Pitch Brief',
        subtitle: 'TRUE branch',
        x: 774,
        y: 45,
        config: {
          templateBody:
            '## Route: Direct Zero-Risk Pitch ({{#start.brand_name#}})\n\n**Category Focus:** {{#start.category#}}\n**Recommended Action:** Send direct partnership email offering free featured placement on BharatBazaro.com with zero upfront fees.\n\n### Grounded Playbook Citations\n{{#rag_kb.citations#}}\n\n### Top Knowledge Excerpt\n{{#rag_kb.top_match#}}',
        },
      },
      {
        id: 'tmpl_traffic_first',
        type: 'template',
        title: 'SEO & Traffic First Plan',
        subtitle: 'FALSE branch',
        x: 774,
        y: 245,
        config: {
          templateBody:
            '## Route: Grow Traffic Before Re-Applying ({{#start.brand_name#}})\n\n**Category Focus:** {{#start.category#}}\n**Recommended Action:** Global enterprise affiliate networks reject low-traffic sites. Publish 5+ comparison guides for {{#start.category#}} first, then re-apply via Cuelinks/Impact.\n\n### Grounded Playbook Citations\n{{#rag_kb.citations#}}\n\n### Top Knowledge Excerpt\n{{#rag_kb.top_match#}}',
        },
      },
      {
        id: 'output_final',
        type: 'output',
        title: 'Actionable Brief',
        subtitle: 'Final output',
        x: 1024,
        y: 145,
        config: {
          outputLabel: 'Routing Decision',
          outputTemplate: '{{#tmpl_direct_pitch.output#}}{{#tmpl_traffic_first.output#}}',
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'rag_kb', sourceHandle: 'default' },
      { id: 'e2', source: 'rag_kb', target: 'branch_fit', sourceHandle: 'default' },
      { id: 'e3', source: 'branch_fit', target: 'tmpl_direct_pitch', sourceHandle: 'true' },
      { id: 'e4', source: 'branch_fit', target: 'tmpl_traffic_first', sourceHandle: 'false' },
      { id: 'e5', source: 'tmpl_direct_pitch', target: 'output_final', sourceHandle: 'default' },
      { id: 'e6', source: 'tmpl_traffic_first', target: 'output_final', sourceHandle: 'default' },
    ],
  };

  const ragQaWorkflow: WorkflowDefinition = {
    id: 'wf_rag_assistant',
    name: 'RAG Knowledge Q&A with Citations',
    description:
      'Retrieves the most relevant chunks from your Knowledge Base and synthesizes a grounded answer using your active Local Ollama or Gemini Cloud model.',
    category: 'rag',
    version: '1.0.0',
    createdAt: now,
    updatedAt: now,
    nodes: [
      {
        id: 'start',
        type: 'start',
        title: 'User Question',
        subtitle: 'Entry variable',
        x: 40,
        y: 150,
        config: {
          inputs: [
            {
              key: 'question',
              label: 'Question',
              type: 'textarea',
              required: true,
              defaultValue: 'How can BharatBazaro grow traffic to get approved by top affiliate programs?',
              placeholder: 'Ask anything stored in your Knowledge Base…',
            },
          ],
        },
      },
      {
        id: 'rag_search',
        type: 'knowledge',
        title: 'Hybrid KB Retrieval',
        subtitle: 'Top-3 chunks',
        x: 330,
        y: 150,
        config: {
          datasetId: 'ds_bharatbazaro_kb',
          queryTemplate: '{{#start.question#}}',
          topK: 3,
          minScore: 0.08,
        },
      },
      {
        id: 'llm_answer',
        type: 'llm',
        title: 'Grounded Synthesizer',
        subtitle: 'Local Ollama / Gemini',
        x: 630,
        y: 150,
        config: {
          engineOverride: 'auto',
          temperature: 0.25,
          maxTokens: 700,
          systemPrompt:
            'You are a precise knowledge assistant. Answer using ONLY the retrieved context below. Cite chunk numbers like [1], [2] and keep recommendations concrete and structured.',
          userPrompt:
            'QUESTION:\n{{#start.question#}}\n\nRETRIEVED CONTEXT:\n{{#rag_search.context#}}\n\nWrite a concise, actionable answer with citations.',
        },
      },
      {
        id: 'output_rag',
        type: 'output',
        title: 'Cited Answer',
        subtitle: 'Final output',
        x: 930,
        y: 150,
        config: {
          outputLabel: 'Grounded Answer',
          outputTemplate: '{{#llm_answer.text#}}\n\n---\n**Sources:** {{#rag_search.citations#}}',
        },
      },
    ],
    edges: [
      { id: 'r1', source: 'start', target: 'rag_search', sourceHandle: 'default' },
      { id: 'r2', source: 'rag_search', target: 'llm_answer', sourceHandle: 'default' },
      { id: 'r3', source: 'llm_answer', target: 'output_rag', sourceHandle: 'default' },
    ],
  };

  const webSeoWorkflow: WorkflowDefinition = {
    id: 'wf_web_seo_pipeline',
    name: 'Live Website Audit & SEO Growth Brief',
    description:
      'Fetches any live public webpage via SSRF-safe HTTP extraction, retrieves SEO guidelines from your Knowledge Base, and generates a tailored traffic-growth audit.',
    category: 'research',
    version: '1.0.0',
    createdAt: now,
    updatedAt: now,
    nodes: [
      {
        id: 'start',
        type: 'start',
        title: 'Target Website',
        subtitle: 'URL + niche goal',
        x: 40,
        y: 150,
        config: {
          inputs: [
            {
              key: 'website_url',
              label: 'Public Website URL',
              type: 'text',
              required: true,
              defaultValue: 'https://bharatbazaro.com',
              placeholder: 'https://example.com',
            },
            {
              key: 'goal',
              label: 'Growth Goal',
              type: 'text',
              defaultValue: 'Increase organic Indian buyer traffic and affiliate approval rate',
            },
          ],
        },
      },
      {
        id: 'http_fetch',
        type: 'http',
        title: 'Fetch Live Page',
        subtitle: 'SSRF-safe extractor',
        x: 310,
        y: 80,
        config: {
          urlTemplate: '{{#start.website_url#}}',
          httpMethod: 'GET',
          maxChars: 3200,
        },
      },
      {
        id: 'rag_seo',
        type: 'knowledge',
        title: 'SEO Blueprint RAG',
        subtitle: 'Internal playbook',
        x: 310,
        y: 250,
        config: {
          datasetId: 'ds_bharatbazaro_kb',
          queryTemplate: 'SEO deal content blueprint comparison table {{#start.goal#}}',
          topK: 2,
          minScore: 0.08,
        },
      },
      {
        id: 'llm_audit',
        type: 'llm',
        title: 'SEO & Conversion Strategist',
        subtitle: 'Local Ollama / Gemini',
        x: 620,
        y: 155,
        config: {
          engineOverride: 'auto',
          temperature: 0.35,
          maxTokens: 900,
          systemPrompt:
            'You are an India e-commerce SEO and affiliate conversion specialist. Produce a tight 5-point audit with exact page titles, quick-win fixes, and internal linking steps.',
          userPrompt:
            'WEBSITE: {{#http_fetch.url#}} ({{#http_fetch.title#}})\nGOAL: {{#start.goal#}}\n\nEXTRACTED PAGE CONTENT:\n{{#http_fetch.body#}}\n\nPLAYBOOK GUIDELINES:\n{{#rag_seo.context#}}\n\nDeliver a concrete 7-day traffic & conversion action plan.',
        },
      },
      {
        id: 'output_seo',
        type: 'output',
        title: 'SEO Action Plan',
        subtitle: 'Final output',
        x: 920,
        y: 155,
        config: {
          outputLabel: 'SEO Growth Audit',
          outputTemplate: '{{#llm_audit.text#}}',
        },
      },
    ],
    edges: [
      { id: 'w1', source: 'start', target: 'http_fetch', sourceHandle: 'default' },
      { id: 'w2', source: 'start', target: 'rag_seo', sourceHandle: 'default' },
      { id: 'w3', source: 'http_fetch', target: 'llm_audit', sourceHandle: 'default' },
      { id: 'w4', source: 'rag_seo', target: 'llm_audit', sourceHandle: 'default' },
      { id: 'w5', source: 'llm_audit', target: 'output_seo', sourceHandle: 'default' },
    ],
  };

  const dealPitchWorkflow: WorkflowDefinition = {
    id: 'wf_brand_deal_pitch',
    name: 'Brand Partnership Pitch Generator',
    description:
      'Extracts key value propositions, grounds them in your BharatBazaro playbook, and drafts a ready-to-send B2B outreach pitch.',
    category: 'outreach',
    version: '1.0.0',
    createdAt: now,
    updatedAt: now,
    nodes: [
      {
        id: 'start',
        type: 'start',
        title: 'Outreach Inputs',
        subtitle: 'Brand + products',
        x: 40,
        y: 150,
        config: {
          inputs: [
            {
              key: 'brand',
              label: 'Brand Name',
              type: 'text',
              required: true,
              defaultValue: 'Ambrane India',
            },
            {
              key: 'products',
              label: 'Hero Products',
              type: 'text',
              defaultValue: '20000mAh Fast Charging Power Banks, GaN Chargers',
            },
          ],
        },
      },
      {
        id: 'fmt_bullets',
        type: 'transform',
        title: 'Normalize Products',
        subtitle: 'Bullet list transform',
        x: 320,
        y: 150,
        config: {
          operation: 'bullet_list',
          inputTemplate: '{{#start.products#}}',
        },
      },
      {
        id: 'llm_pitch',
        type: 'llm',
        title: 'Pitch Writer',
        subtitle: 'Local Ollama / Gemini',
        x: 610,
        y: 150,
        config: {
          engineOverride: 'auto',
          temperature: 0.4,
          maxTokens: 550,
          systemPrompt:
            'Write crisp, warm B2B partnership outreach emails (under 130 words) with clear subject line, zero fluff, and a 1-line opt-out.',
          userPrompt:
            'Draft a partnership email from Prasad (Founder, BharatBazaro.com) to {{#start.brand#}} offering free featured placement for:\n{{#fmt_bullets.result#}}\nInclude Subject line and email body.',
        },
      },
      {
        id: 'output_pitch',
        type: 'output',
        title: 'Ready Email Draft',
        subtitle: 'Final output',
        x: 900,
        y: 150,
        config: {
          outputLabel: 'Outreach Email',
          outputTemplate: '{{#llm_pitch.text#}}',
        },
      },
    ],
    edges: [
      { id: 'p1', source: 'start', target: 'fmt_bullets', sourceHandle: 'default' },
      { id: 'p2', source: 'fmt_bullets', target: 'llm_pitch', sourceHandle: 'default' },
      { id: 'p3', source: 'llm_pitch', target: 'output_pitch', sourceHandle: 'default' },
    ],
  };

  return [leadQualifierWorkflow, ragQaWorkflow, webSeoWorkflow, dealPitchWorkflow];
}

export function createStarterPromptIdeState(): PromptIdeState {
  return {
    name: 'Brand Outreach A/B Prompt Lab',
    variables: {
      brand_name: 'Ambrane India',
      product_category: 'fast-charging power banks under ₹1,500',
      platform: 'BharatBazaro.com',
    },
    variantA: {
      id: 'A',
      label: 'Variant A · Direct Value-First',
      engine: 'auto',
      temperature: 0.3,
      maxTokens: 450,
      systemPrompt:
        'You are a concise B2B partnerships founder. Keep outreach under 110 words, direct, friendly, and zero buzzwords.',
      userPrompt:
        'Write a cold partnership email to {{brand_name}} inviting them to feature their {{product_category}} on {{platform}} at zero upfront cost.',
    },
    variantB: {
      id: 'B',
      label: 'Variant B · Data & Buyer-Guide Hook',
      engine: 'auto',
      temperature: 0.55,
      maxTokens: 450,
      systemPrompt:
        'You are a growth strategist who leads with editorial credibility and concrete shopper intent. Include 2 subject line options.',
      userPrompt:
        'Draft a partnership pitch to {{brand_name}} explaining that {{platform}} is publishing a 2026 Indian buyer guide for {{product_category}} and wants to include their bestsellers + any active promo code.',
    },
  };
}

export function createDefaultWorkflowStudioStore(): WorkflowStudioStore {
  return {
    version: 1,
    workflows: createStarterWorkflows(),
    datasets: createStarterKnowledgeDatasets(),
    runLogs: [],
    promptIde: createStarterPromptIdeState(),
  };
}

export function loadWorkflowStudioStore(): WorkflowStudioStore {
  const defaults = createDefaultWorkflowStudioStore();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(WORKFLOW_STUDIO_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<WorkflowStudioStore>;
    return {
      version: 1,
      workflows:
        Array.isArray(parsed.workflows) && parsed.workflows.length > 0
          ? parsed.workflows
          : defaults.workflows,
      datasets:
        Array.isArray(parsed.datasets) && parsed.datasets.length > 0
          ? parsed.datasets
          : defaults.datasets,
      runLogs: Array.isArray(parsed.runLogs) ? parsed.runLogs.slice(0, 40) : [],
      promptIde:
        parsed.promptIde && parsed.promptIde.variantA && parsed.promptIde.variantB
          ? parsed.promptIde
          : defaults.promptIde,
    };
  } catch {
    return defaults;
  }
}

export function saveWorkflowStudioStore(store: WorkflowStudioStore): void {
  if (typeof window === 'undefined') return;
  try {
    const compact: WorkflowStudioStore = {
      ...store,
      runLogs: store.runLogs.slice(0, 40),
    };
    window.localStorage.setItem(WORKFLOW_STUDIO_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // Ignore storage quota errors gracefully
  }
}
