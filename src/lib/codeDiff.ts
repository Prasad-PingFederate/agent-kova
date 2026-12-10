import { buildSandboxedMiniHtml } from './miniSandbox.ts';
import type { CodeFileDiff, DiffLine, VirtualProjectFile } from './types.ts';

export const MAX_VIRTUAL_FILES = 32;
export const MAX_VIRTUAL_FILE_BYTES = 120_000;
export const MAX_VIRTUAL_PATH_LENGTH = 160;

/**
 * Validates and normalizes a virtual workspace relative path.
 * Blocks absolute paths, traversal segments (..), null bytes, backslashes, and secret dotfiles (.env*).
 */
export function normalizeVirtualPath(rawPath: string): string {
  const cleaned = String(rawPath ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+/g, '/');

  if (!cleaned) {
    throw new Error('File path cannot be empty.');
  }
  if (cleaned.length > MAX_VIRTUAL_PATH_LENGTH) {
    throw new Error(`File path exceeds ${MAX_VIRTUAL_PATH_LENGTH} characters.`);
  }
  if (cleaned.startsWith('/') || /^[a-zA-Z]:/.test(cleaned)) {
    throw new Error(`Absolute file paths are forbidden: "${cleaned}".`);
  }
  if (cleaned.includes('\0')) {
    throw new Error('File path contains null bytes.');
  }

  const segments = cleaned.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw new Error(`Unsafe path segment "${seg || '/'}" in "${cleaned}".`);
    }
    if (/^\.env(\.|$)/i.test(seg) || seg === '.git' || seg === 'node_modules') {
      throw new Error(`Restricted path segment "${seg}" is not allowed in the code sandbox.`);
    }
    if (!/^[a-zA-Z0-9._-]+$/.test(seg)) {
      throw new Error(
        `Invalid characters in path segment "${seg}". Use letters, numbers, dots, underscores, or hyphens.`,
      );
    }
  }

  return segments.join('/');
}

export function inferLanguageFromPath(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return 'typescript';
  if (lower.endsWith('.js') || lower.endsWith('.jsx') || lower.endsWith('.mjs')) return 'javascript';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.md')) return 'markdown';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.py')) return 'python';
  return 'text';
}

/**
 * Claude Code-style surgical edit patcher.
 * Replaces an exact contiguous block of text; errors if 0 matches or >1 ambiguous matches (unless allowMultiple is true).
 */
export function applySurgicalPatch(
  content: string,
  targetContent: string,
  replacementContent: string,
  allowMultiple = false,
): { updatedContent: string; matchCount: number } {
  if (!targetContent) {
    throw new Error('targetContent must be a non-empty string.');
  }

  // Normalize CRLF -> LF for reliable matching
  const normalizedContent = content.replace(/\r\n/g, '\n');
  const normalizedTarget = targetContent.replace(/\r\n/g, '\n');
  const normalizedReplacement = replacementContent.replace(/\r\n/g, '\n');

  let matchCount = 0;
  let searchIdx = 0;
  while (true) {
    const found = normalizedContent.indexOf(normalizedTarget, searchIdx);
    if (found === -1) break;
    matchCount += 1;
    searchIdx = found + normalizedTarget.length;
  }

  if (matchCount === 0) {
    throw new Error(
      'Target snippet was not found in the file. Read the file first and copy the exact lines to replace.',
    );
  }
  if (matchCount > 1 && !allowMultiple) {
    throw new Error(
      `Target snippet matched ${matchCount} locations. Include more surrounding lines so the match is unique, or set allowMultiple=true.`,
    );
  }

  const updatedContent = allowMultiple
    ? normalizedContent.split(normalizedTarget).join(normalizedReplacement)
    : normalizedContent.replace(normalizedTarget, () => normalizedReplacement);

  return { updatedContent, matchCount };
}

/**
 * Pure LCS line-by-line unified diff calculator with configurable context lines.
 */
export function computeUnifiedDiff(
  beforeContent: string,
  afterContent: string,
  filePath: string,
  contextRadius = 3,
): CodeFileDiff | null {
  const normBefore = beforeContent.replace(/\r\n/g, '\n');
  const normAfter = afterContent.replace(/\r\n/g, '\n');

  if (normBefore === normAfter) return null;

  const status: CodeFileDiff['status'] =
    normBefore.length === 0 && normAfter.length > 0
      ? 'added'
      : normAfter.length === 0 && normBefore.length > 0
        ? 'deleted'
        : 'modified';

  const oldLines = normBefore.length === 0 ? [] : normBefore.split('\n');
  const newLines = normAfter.length === 0 ? [] : normAfter.split('\n');

  // Trim identical prefix & suffix for speed on larger files
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const midOld = oldLines.slice(prefix, oldLines.length - suffix);
  const midNew = newLines.slice(prefix, newLines.length - suffix);

  const rawOps: DiffLine[] = [];

  for (let i = 0; i < prefix; i++) {
    rawOps.push({ type: 'context', oldLine: i + 1, newLine: i + 1, text: oldLines[i] });
  }

  // Fallback to simple block diff if middle section is huge to keep memory bounded
  if (midOld.length * midNew.length > 400_000) {
    for (let i = 0; i < midOld.length; i++) {
      rawOps.push({ type: 'remove', oldLine: prefix + i + 1, text: midOld[i] });
    }
    for (let j = 0; j < midNew.length; j++) {
      rawOps.push({ type: 'add', newLine: prefix + j + 1, text: midNew[j] });
    }
  } else {
    const m = midOld.length;
    const n = midNew.length;
    const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));

    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midOld[i] === midNew[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        rawOps.push({
          type: 'context',
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
          text: midOld[i],
        });
        i += 1;
        j += 1;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        rawOps.push({ type: 'remove', oldLine: prefix + i + 1, text: midOld[i] });
        i += 1;
      } else {
        rawOps.push({ type: 'add', newLine: prefix + j + 1, text: midNew[j] });
        j += 1;
      }
    }
    while (i < m) {
      rawOps.push({ type: 'remove', oldLine: prefix + i + 1, text: midOld[i] });
      i += 1;
    }
    while (j < n) {
      rawOps.push({ type: 'add', newLine: prefix + j + 1, text: midNew[j] });
      j += 1;
    }
  }

  for (let k = 0; k < suffix; k++) {
    const oldIdx = oldLines.length - suffix + k;
    const newIdx = newLines.length - suffix + k;
    rawOps.push({ type: 'context', oldLine: oldIdx + 1, newLine: newIdx + 1, text: oldLines[oldIdx] });
  }

  let additions = 0;
  let deletions = 0;
  const keep = new Uint8Array(rawOps.length);

  for (let idx = 0; idx < rawOps.length; idx++) {
    const op = rawOps[idx];
    if (op.type !== 'context') {
      if (op.type === 'add') additions += 1;
      if (op.type === 'remove') deletions += 1;
      const start = Math.max(0, idx - contextRadius);
      const end = Math.min(rawOps.length - 1, idx + contextRadius);
      for (let w = start; w <= end; w++) {
        keep[w] = 1;
      }
    }
  }

  const compactLines: DiffLine[] = [];
  for (let idx = 0; idx < rawOps.length; idx++) {
    if (keep[idx]) {
      compactLines.push(rawOps[idx]);
    }
  }

  return {
    path: filePath,
    status,
    additions,
    deletions,
    lines: compactLines,
    beforeContent: normBefore,
    afterContent: normAfter,
  };
}

/**
 * Computes diffs across two virtual project file arrays.
 */
export function computeProjectDiffs(
  beforeFiles: VirtualProjectFile[],
  afterFiles: VirtualProjectFile[],
): CodeFileDiff[] {
  const beforeMap = new Map(beforeFiles.map((f) => [f.path, f.content]));
  const afterMap = new Map(afterFiles.map((f) => [f.path, f.content]));
  const allPaths = Array.from(new Set([...beforeMap.keys(), ...afterMap.keys()])).sort();

  const diffs: CodeFileDiff[] = [];
  for (const filePath of allPaths) {
    const before = beforeMap.get(filePath) ?? '';
    const after = afterMap.get(filePath) ?? '';
    const diff = computeUnifiedDiff(before, after, filePath);
    if (diff) diffs.push(diff);
  }
  return diffs;
}

export interface ProjectGrepMatch {
  path: string;
  line: number;
  text: string;
}

/**
 * Searches virtual project files using regex (with safe fallback to literal substring).
 */
export function grepProjectFiles(
  files: VirtualProjectFile[],
  pattern: string,
  options: { caseSensitive?: boolean; maxMatches?: number } = {},
): ProjectGrepMatch[] {
  const query = pattern.trim();
  if (!query) return [];
  const maxMatches = Math.min(options.maxMatches ?? 60, 120);
  const flags = options.caseSensitive ? '' : 'i';

  let matcher: (line: string) => boolean;
  try {
    const regex = new RegExp(query, flags);
    matcher = (line: string) => regex.test(line);
  } catch {
    const needle = options.caseSensitive ? query : query.toLowerCase();
    matcher = (line: string) => (options.caseSensitive ? line : line.toLowerCase()).includes(needle);
  }

  const results: ProjectGrepMatch[] = [];
  for (const file of files) {
    const lines = file.content.replace(/\r\n/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (matcher(lines[i])) {
        results.push({
          path: file.path,
          line: i + 1,
          text: lines[i].trim().slice(0, 180),
        });
        if (results.length >= maxMatches) return results;
      }
    }
  }
  return results;
}

/**
 * GrokBuild-style live web app preview bundler.
 * Resolves local <link rel="stylesheet" href="..."> and <script src="..."> tags inside index.html
 * against files in the virtual project and wraps the result in a strict CSP sandbox.
 */
export function bundleHtmlProjectPreview(
  files: VirtualProjectFile[],
  title = 'Kova Code Preview',
): string | null {
  const htmlFile =
    files.find((f) => f.path.toLowerCase() === 'index.html') ??
    files.find((f) => f.path.toLowerCase().endsWith('.html'));

  if (!htmlFile) return null;

  const fileLookup = new Map<string, string>();
  for (const f of files) {
    const norm = f.path.replace(/^\.\//, '');
    fileLookup.set(norm, f.content);
    fileLookup.set(`./${norm}`, f.content);
  }

  let html = htmlFile.content;

  // Inline local stylesheets
  html = html.replace(
    /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi,
    (fullTag, href: string) => {
      if (/^https?:\/\//i.test(href)) return fullTag;
      const css = fileLookup.get(href.trim()) ?? fileLookup.get(href.trim().replace(/^\.\//, ''));
      if (css === undefined) return fullTag;
      return `<style>\n${css}\n</style>`;
    },
  );

  // Also handle href before rel attribute order
  html = html.replace(
    /<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']stylesheet["'][^>]*\/?>/gi,
    (fullTag, href: string) => {
      if (/^https?:\/\//i.test(href)) return fullTag;
      const css = fileLookup.get(href.trim()) ?? fileLookup.get(href.trim().replace(/^\.\//, ''));
      if (css === undefined) return fullTag;
      return `<style>\n${css}\n</style>`;
    },
  );

  // Inline local scripts
  html = html.replace(
    /<script\b([^>]*)src=["']([^"']+)["']([^>]*)><\/script>/gi,
    (fullTag, _pre: string, src: string) => {
      if (/^https?:\/\//i.test(src)) return fullTag;
      const js = fileLookup.get(src.trim()) ?? fileLookup.get(src.trim().replace(/^\.\//, ''));
      if (js === undefined) return fullTag;
      const safeJs = js.replace(/<\/script>/gi, '<\\/script>');
      return `<script>\n${safeJs}\n</script>`;
    },
  );

  return buildSandboxedMiniHtml(html, title);
}
