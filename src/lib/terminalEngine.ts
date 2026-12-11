import {
  inferLanguageFromPath,
  MAX_VIRTUAL_FILE_BYTES,
  MAX_VIRTUAL_FILES,
  normalizeVirtualPath,
} from './codeDiff.ts';
import type { VirtualProjectFile } from './types.ts';

export const MAX_TERMINAL_INPUT_LENGTH = 2000;

export interface ParsedTerminalCommand {
  raw: string;
  cmd: string;
  args: string[];
  rawArgs: string;
}

export interface TerminalCommandSpec {
  name: string;
  usage: string;
  summary: string;
  category: 'git' | 'ollama' | 'code' | 'workspace' | 'system';
  subcommands?: string[];
}

export const TERMINAL_COMMANDS: TerminalCommandSpec[] = [
  {
    name: 'help',
    usage: 'help [command]',
    summary: 'Show available commands and shortcuts',
    category: 'system',
  },
  {
    name: 'sysinfo',
    usage: 'sysinfo',
    summary: 'Inspect browser/PC compute resources and optimal model tier',
    category: 'system',
  },
  {
    name: 'clear',
    usage: 'clear',
    summary: 'Clear terminal output (or press Ctrl+L)',
    category: 'system',
  },
  {
    name: 'history',
    usage: 'history',
    summary: 'List recent commands in this session',
    category: 'system',
  },
  {
    name: 'echo',
    usage: 'echo <text>',
    summary: 'Print text to the terminal',
    category: 'system',
  },
  {
    name: 'date',
    usage: 'date',
    summary: 'Display current local date and time',
    category: 'system',
  },
  {
    name: 'calc',
    usage: 'calc <expression>',
    summary: 'Evaluate a math or physics expression safely (e.g. calc sqrt(2) * pi)',
    category: 'system',
  },
  {
    name: 'git',
    usage: 'git <status|diff|add|commit|log|branch|checkout|show|reset|clone|init>',
    summary: 'Built-in Git version control for Code Studio projects & public GitHub clone',
    category: 'git',
    subcommands: [
      'status',
      'diff',
      'add',
      'commit',
      'log',
      'branch',
      'checkout',
      'show',
      'reset',
      'clone',
      'init',
    ],
  },
  {
    name: 'ollama',
    usage: 'ollama <list|ps|pull|run|use|warm|show|stop|rm> [args]',
    summary: 'Control your local Ollama engine directly from Kova',
    category: 'ollama',
    subcommands: ['list', 'ls', 'ps', 'pull', 'run', 'use', 'warm', 'show', 'stop', 'rm'],
  },
  {
    name: 'ask',
    usage: 'ask <prompt>',
    summary: 'Ask Kova active engine (Gemini 4 Cloud or Local Ollama) directly in terminal',
    category: 'workspace',
  },
  {
    name: 'model',
    usage: 'model [cloud | local [model_name] | ergo [bedrock|vllm|sglang]]',
    summary: 'Inspect or switch Kova active engine (Cloud, Local Ollama, or Amazon Ergo)',
    category: 'workspace',
    subcommands: ['cloud', 'local', 'ergo'],
  },
  {
    name: 'projects',
    usage: 'projects',
    summary: 'List Code Studio virtual projects',
    category: 'code',
  },
  {
    name: 'project',
    usage: 'project <number | name>',
    summary: 'Switch active Code Studio project in the terminal',
    category: 'code',
  },
  {
    name: 'pwd',
    usage: 'pwd',
    summary: 'Print current directory in the active Code Studio project',
    category: 'code',
  },
  {
    name: 'cd',
    usage: 'cd [dir]',
    summary: 'Change directory inside the active Code Studio project',
    category: 'code',
  },
  {
    name: 'ls',
    usage: 'ls [dir]',
    summary: 'List files and folders in the active Code Studio project',
    category: 'code',
  },
  {
    name: 'tree',
    usage: 'tree',
    summary: 'Display full file tree of the active Code Studio project',
    category: 'code',
  },
  {
    name: 'cat',
    usage: 'cat <file>',
    summary: 'Print file contents with line numbers',
    category: 'code',
  },
  {
    name: 'head',
    usage: 'head [-n N] <file>',
    summary: 'Show the first N lines of a file (default 15)',
    category: 'code',
  },
  {
    name: 'tail',
    usage: 'tail [-n N] <file>',
    summary: 'Show the last N lines of a file (default 15)',
    category: 'code',
  },
  {
    name: 'wc',
    usage: 'wc [file]',
    summary: 'Count lines, words, and bytes for a file or entire project',
    category: 'code',
  },
  {
    name: 'touch',
    usage: 'touch <file> [initial text]',
    summary: 'Create a new file in the active Code Studio project',
    category: 'code',
  },
  {
    name: 'cp',
    usage: 'cp <source> <dest>',
    summary: 'Copy a file inside the active Code Studio project',
    category: 'code',
  },
  {
    name: 'mv',
    usage: 'mv <source> <dest>',
    summary: 'Rename or move a file inside the active Code Studio project',
    category: 'code',
  },
  {
    name: 'rm',
    usage: 'rm <file>',
    summary: 'Delete a file from the active Code Studio project',
    category: 'code',
  },
  {
    name: 'grep',
    usage: 'grep <pattern>',
    summary: 'Search across all files in the active Code Studio project',
    category: 'code',
  },
  {
    name: 'find',
    usage: 'find <query>',
    summary: 'Find project files matching a name or path fragment',
    category: 'code',
  },
  {
    name: 'audit',
    usage: 'audit',
    summary: 'Run deterministic security, reliability, and test-coverage audit',
    category: 'code',
  },
  {
    name: 'test',
    usage: 'test',
    summary: 'Run isolated TypeScript check and unit tests for the active project',
    category: 'code',
  },
  {
    name: 'verify',
    usage: 'verify',
    summary: 'Alias for "test" — verify active project in isolated sandbox',
    category: 'code',
  },
  {
    name: 'memory',
    usage: 'memory <list | add <text>>',
    summary: 'Inspect or save entries in Kova Memory Vault',
    category: 'workspace',
    subcommands: ['list', 'add'],
  },
  {
    name: 'skills',
    usage: 'skills',
    summary: 'List enabled Kova Skills',
    category: 'workspace',
  },
  {
    name: 'automations',
    usage: 'automations',
    summary: 'List scheduled Kova tasks and their status',
    category: 'workspace',
  },
  {
    name: 'sessions',
    usage: 'sessions',
    summary: 'List recent Workspace missions',
    category: 'workspace',
  },
  {
    name: 'browse',
    usage: 'browse <https://url>',
    summary: 'Fetch & extract structured text, headings, and links from a live public webpage',
    category: 'workspace',
  },
  {
    name: 'curl',
    usage: 'curl <https://url>',
    summary: 'Fetch a public webpage/API response via Kova web extractor',
    category: 'system',
  },
  {
    name: 'local',
    usage: 'local <status|token <tok>|exec <cmd>>',
    summary: 'Connect & execute shell commands on your local OS bridge (127.0.0.1:47821)',
    category: 'system',
    subcommands: ['status', 'token', 'exec'],
  },
  {
    name: 'secrets',
    usage: 'secrets',
    summary: 'List server-side API secret variable status (configured/not set, zero values shown)',
    category: 'system',
  },
  {
    name: 'api',
    usage: 'api <GET|POST> <https://url> [SECRET_ENV_VAR] [jsonBody]',
    summary: 'Call any public HTTPS API via Kova server proxy using a configured server Secret',
    category: 'system',
  },
];

export const ALLOWED_TERMINAL_COMMANDS = new Set(TERMINAL_COMMANDS.map((c) => c.name));

/**
 * Safely tokenizes a terminal command line, supporting single/double quotes and escaped spaces.
 */
export function parseTerminalCommand(rawInput: string): ParsedTerminalCommand {
  const trimmed = String(rawInput ?? '').slice(0, MAX_TERMINAL_INPUT_LENGTH).trim();
  if (!trimmed) {
    return { raw: '', cmd: '', args: [], rawArgs: '' };
  }

  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let tokenStarted = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < trimmed.length) {
        current += trimmed[++i];
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      tokenStarted = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (tokenStarted) {
        tokens.push(current);
        current = '';
        tokenStarted = false;
      }
      continue;
    }

    if (ch === '\\' && i + 1 < trimmed.length) {
      current += trimmed[++i];
      tokenStarted = true;
      continue;
    }

    current += ch;
    tokenStarted = true;
  }

  if (tokenStarted) {
    tokens.push(current);
  }

  const cmd = (tokens[0] ?? '').toLowerCase();
  const args = tokens.slice(1);
  const firstSpace = trimmed.search(/\s/);
  const rawArgs = firstSpace === -1 ? '' : trimmed.slice(firstSpace + 1).trim();

  return { raw: trimmed, cmd, args, rawArgs };
}

/**
 * Resolves a virtual directory or file path relative to cwd, safely clamped inside project root ("").
 */
export function normalizeTerminalPath(cwd: string, target?: string): string {
  const rawTarget = (target ?? '').trim().replace(/\\/g, '/');
  if (!rawTarget || rawTarget === '.') {
    return cleanSegments(cwd.split('/')).join('/');
  }
  if (rawTarget === '/' || rawTarget === '~') {
    return '';
  }

  const baseSegments = rawTarget.startsWith('/') || rawTarget.startsWith('~/')
    ? []
    : cleanSegments(cwd.split('/'));
  const targetParts = rawTarget.replace(/^~?\//, '').split('/');

  for (const part of targetParts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      baseSegments.pop();
    } else {
      baseSegments.push(part);
    }
  }

  return baseSegments.join('/');
}

function cleanSegments(parts: string[]): string[] {
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out;
}

export interface VirtualDirEntry {
  name: string;
  path: string;
  kind: 'dir' | 'file';
  lines?: number;
  bytes?: number;
}

/**
 * Lists immediate subdirectories and files under the resolved directory path.
 */
export function listVirtualDir(
  files: VirtualProjectFile[],
  cwd: string,
  target?: string,
): { ok: true; dir: string; entries: VirtualDirEntry[] } | { ok: false; error: string } {
  const dir = normalizeTerminalPath(cwd, target);
  const prefix = dir ? `${dir}/` : '';

  // Direct file match?
  const exactFile = files.find((f) => f.path === dir);
  if (exactFile) {
    return {
      ok: true,
      dir,
      entries: [
        {
          name: exactFile.path.split('/').pop() ?? exactFile.path,
          path: exactFile.path,
          kind: 'file',
          lines: exactFile.content.split('\n').length,
          bytes: exactFile.content.length,
        },
      ],
    };
  }

  const dirs = new Set<string>();
  const directFiles: VirtualDirEntry[] = [];

  for (const file of files) {
    if (prefix && !file.path.startsWith(prefix)) continue;
    const rel = prefix ? file.path.slice(prefix.length) : file.path;
    if (!rel) continue;
    const slashIdx = rel.indexOf('/');
    if (slashIdx === -1) {
      directFiles.push({
        name: rel,
        path: file.path,
        kind: 'file',
        lines: file.content.split('\n').length,
        bytes: file.content.length,
      });
    } else {
      dirs.add(rel.slice(0, slashIdx));
    }
  }

  if (dir && dirs.size === 0 && directFiles.length === 0) {
    return { ok: false, error: `ls: cannot access '${target || dir}': No such file or directory` };
  }

  const dirEntries: VirtualDirEntry[] = Array.from(dirs)
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({
      name: `${name}/`,
      path: prefix ? `${prefix}${name}` : name,
      kind: 'dir',
    }));

  directFiles.sort((a, b) => a.name.localeCompare(b.name));

  return {
    ok: true,
    dir,
    entries: [...dirEntries, ...directFiles],
  };
}

/**
 * Checks whether a virtual directory exists in the project.
 */
export function virtualDirExists(files: VirtualProjectFile[], dirPath: string): boolean {
  if (dirPath === '') return true;
  const prefix = `${dirPath}/`;
  return files.some((f) => f.path.startsWith(prefix));
}

/**
 * Renders an ASCII tree of all files in the virtual project.
 */
export function buildVirtualTree(files: VirtualProjectFile[], rootLabel = '.'): string {
  interface TreeNode {
    dirs: Map<string, TreeNode>;
    files: string[];
  }
  const root: TreeNode = { dirs: new Map(), files: [] };

  for (const file of files.slice().sort((a, b) => a.path.localeCompare(b.path))) {
    const parts = file.path.split('/');
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      let next = cur.dirs.get(seg);
      if (!next) {
        next = { dirs: new Map(), files: [] };
        cur.dirs.set(seg, next);
      }
      cur = next;
    }
    cur.files.push(parts[parts.length - 1]);
  }

  const lines: string[] = [rootLabel];
  const walk = (node: TreeNode, prefix: string) => {
    const dirNames = Array.from(node.dirs.keys()).sort((a, b) => a.localeCompare(b));
    const fileNames = node.files.slice().sort((a, b) => a.localeCompare(b));
    const items: Array<{ label: string; child?: TreeNode }> = [
      ...dirNames.map((d) => ({ label: `${d}/`, child: node.dirs.get(d)! })),
      ...fileNames.map((f) => ({ label: f })),
    ];

    items.forEach((item, idx) => {
      const isLast = idx === items.length - 1;
      const connector = isLast ? '└── ' : '├── ';
      lines.push(`${prefix}${connector}${item.label}`);
      if (item.child) {
        walk(item.child, `${prefix}${isLast ? '    ' : '│   '}`);
      }
    });
  };

  walk(root, '');
  return lines.join('\n');
}

/**
 * Reads a virtual file relative to cwd and formats numbered lines.
 */
export function readVirtualFile(
  files: VirtualProjectFile[],
  cwd: string,
  target: string,
  maxLines = 160,
): { ok: true; path: string; totalLines: number; truncated: boolean; text: string } | { ok: false; error: string } {
  const resolved = normalizeTerminalPath(cwd, target);
  const file =
    files.find((f) => f.path === resolved) ??
    files.find((f) => f.path.toLowerCase() === resolved.toLowerCase());

  if (!file) {
    return { ok: false, error: `cat: ${target}: No such file in active project` };
  }

  const allLines = file.content.replace(/\r\n/g, '\n').split('\n');
  const sliced = allLines.slice(0, maxLines);
  const pad = String(sliced.length).length;
  const formatted = sliced
    .map((line, i) => `${String(i + 1).padStart(pad, ' ')} │ ${line}`)
    .join('\n');

  return {
    ok: true,
    path: file.path,
    totalLines: allLines.length,
    truncated: allLines.length > maxLines,
    text: formatted,
  };
}

/**
 * Finds virtual project files whose path contains the case-insensitive query.
 */
export function findVirtualFiles(files: VirtualProjectFile[], query: string): VirtualProjectFile[] {
  const q = query.trim().toLowerCase();
  const sorted = files.slice().sort((a, b) => a.path.localeCompare(b.path));
  if (!q) return sorted;
  return sorted.filter((f) => f.path.toLowerCase().includes(q));
}

/**
 * Tab autocomplete for commands, subcommands, and virtual file paths.
 */
export function autocompleteTerminalInput(
  input: string,
  files: VirtualProjectFile[],
  cwd: string,
): { completed: string; matches: string[] } {
  const trimmedStart = input.trimStart();
  if (!trimmedStart) {
    return { completed: input, matches: TERMINAL_COMMANDS.map((c) => c.name) };
  }

  const hasTrailingSpace = /\s$/.test(input);
  const parts = trimmedStart.split(/\s+/);

  // 1) Autocomplete top-level command
  if (parts.length === 1 && !hasTrailingSpace) {
    const prefix = parts[0].toLowerCase();
    const matches = TERMINAL_COMMANDS.map((c) => c.name).filter((name) =>
      name.startsWith(prefix),
    );
    if (matches.length === 1) {
      return { completed: `${matches[0]} `, matches };
    }
    return { completed: longestCommonPrefix(matches) || input, matches };
  }

  const cmd = parts[0].toLowerCase();
  const argFragment = hasTrailingSpace ? '' : parts[parts.length - 1];
  const basePrefix = hasTrailingSpace
    ? input
    : input.slice(0, input.length - argFragment.length);

  // 2) Subcommand autocomplete for ollama / model / memory
  const spec = TERMINAL_COMMANDS.find((c) => c.name === cmd);
  if (spec?.subcommands && (parts.length === 1 || (parts.length === 2 && !hasTrailingSpace))) {
    const subPrefix = argFragment.toLowerCase();
    const matches = spec.subcommands.filter((s) => s.startsWith(subPrefix));
    if (matches.length === 1) {
      return { completed: `${basePrefix}${matches[0]} `, matches };
    }
    if (matches.length > 1) {
      return { completed: `${basePrefix}${longestCommonPrefix(matches)}`, matches };
    }
  }

  // 3) Path autocomplete for file commands (and git add / git diff)
  const pathCommands = new Set(['ls', 'cd', 'cat', 'head', 'tail', 'wc', 'rm', 'cp', 'mv']);
  const isGitPathCmd =
    cmd === 'git' && (parts[1] === 'add' || parts[1] === 'diff' || parts[1] === 'checkout');
  if (pathCommands.has(cmd) || isGitPathCmd) {
    const dirSlash = argFragment.lastIndexOf('/');
    const parentFrag = dirSlash === -1 ? '' : argFragment.slice(0, dirSlash + 1);
    const lookupDir = parentFrag ? normalizeTerminalPath(cwd, parentFrag) : cwd;
    const listing = listVirtualDir(files, lookupDir);
    if (listing.ok) {
      const candidates = listing.entries
        .filter((e) => (cmd === 'cd' ? e.kind === 'dir' : true))
        .map((e) => `${parentFrag}${e.name}`)
        .filter((c) => c.toLowerCase().startsWith(argFragment.toLowerCase()));

      if (candidates.length === 1) {
        const suffix = candidates[0].endsWith('/') ? '' : ' ';
        return { completed: `${basePrefix}${candidates[0]}${suffix}`, matches: candidates };
      }
      if (candidates.length > 1) {
        return {
          completed: `${basePrefix}${longestCommonPrefix(candidates)}`,
          matches: candidates,
        };
      }
    }
  }

  return { completed: input, matches: [] };
}

/**
 * Shows first or last N lines of a virtual file (for `head` / `tail`).
 */
export function sliceVirtualFileLines(
  files: VirtualProjectFile[],
  cwd: string,
  target: string,
  mode: 'head' | 'tail',
  count = 15,
): { ok: true; path: string; totalLines: number; text: string } | { ok: false; error: string } {
  const resolved = normalizeTerminalPath(cwd, target);
  const file =
    files.find((f) => f.path === resolved) ??
    files.find((f) => f.path.toLowerCase() === resolved.toLowerCase());
  if (!file) {
    return { ok: false, error: `${mode}: ${target}: No such file in active project` };
  }
  const n = Math.max(1, Math.min(200, Math.trunc(count) || 15));
  const lines = file.content.replace(/\r\n/g, '\n').split('\n');
  const startIdx = mode === 'head' ? 0 : Math.max(0, lines.length - n);
  const slice = mode === 'head' ? lines.slice(0, n) : lines.slice(startIdx);
  const pad = String(startIdx + slice.length).length;
  const text = slice
    .map((line, i) => `${String(startIdx + i + 1).padStart(pad, ' ')} │ ${line}`)
    .join('\n');
  return { ok: true, path: file.path, totalLines: lines.length, text };
}

export interface FileWordCountStat {
  path: string;
  lines: number;
  words: number;
  bytes: number;
}

/**
 * Counts lines, words, and bytes for a single file or all files in the active project (`wc`).
 */
export function computeVirtualFileStats(
  files: VirtualProjectFile[],
  cwd: string,
  target?: string,
): { ok: true; rows: FileWordCountStat[]; total: FileWordCountStat } | { ok: false; error: string } {
  let selected: VirtualProjectFile[];
  if (target) {
    const resolved = normalizeTerminalPath(cwd, target);
    const match =
      files.find((f) => f.path === resolved) ??
      files.find((f) => f.path.toLowerCase() === resolved.toLowerCase());
    if (!match) {
      return { ok: false, error: `wc: ${target}: No such file in active project` };
    }
    selected = [match];
  } else {
    selected = files.slice().sort((a, b) => a.path.localeCompare(b.path));
  }

  const rows: FileWordCountStat[] = selected.map((f) => {
    const norm = f.content.replace(/\r\n/g, '\n');
    const lines = norm.length === 0 ? 0 : norm.split('\n').length;
    const words = norm.trim() ? norm.trim().split(/\s+/).length : 0;
    const bytes = norm.length;
    return { path: f.path, lines, words, bytes };
  });

  const total = rows.reduce(
    (acc, r) => ({
      path: 'total',
      lines: acc.lines + r.lines,
      words: acc.words + r.words,
      bytes: acc.bytes + r.bytes,
    }),
    { path: 'total', lines: 0, words: 0, bytes: 0 },
  );

  return { ok: true, rows, total };
}

function resolveValidatedVirtualPath(cwd: string, rawTarget: string): string {
  const joined = normalizeTerminalPath(cwd, rawTarget);
  return normalizeVirtualPath(joined);
}

/**
 * Creates a new virtual file or updates its content (`touch <path> [initial content]`).
 */
export function touchVirtualFile(
  files: VirtualProjectFile[],
  cwd: string,
  target: string,
  initialContent?: string,
): { ok: true; files: VirtualProjectFile[]; path: string; created: boolean } | { ok: false; error: string } {
  let safePath: string;
  try {
    safePath = resolveValidatedVirtualPath(cwd, target);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  const content = initialContent ?? '';
  if (content.length > MAX_VIRTUAL_FILE_BYTES) {
    return { ok: false, error: `File exceeds ${MAX_VIRTUAL_FILE_BYTES} bytes limit.` };
  }

  const existingIdx = files.findIndex((f) => f.path === safePath);
  if (existingIdx !== -1) {
    if (initialContent === undefined) {
      return { ok: true, files, path: safePath, created: false };
    }
    const next = files.map((f, i) => (i === existingIdx ? { ...f, content } : f));
    return { ok: true, files: next, path: safePath, created: false };
  }

  if (files.length >= MAX_VIRTUAL_FILES) {
    return { ok: false, error: `Project file limit (${MAX_VIRTUAL_FILES}) reached.` };
  }

  const next = [
    ...files,
    { path: safePath, content, language: inferLanguageFromPath(safePath) },
  ].sort((a, b) => a.path.localeCompare(b.path));
  return { ok: true, files: next, path: safePath, created: true };
}

/**
 * Deletes a virtual file (`rm <path>`).
 */
export function removeVirtualFile(
  files: VirtualProjectFile[],
  cwd: string,
  target: string,
): { ok: true; files: VirtualProjectFile[]; path: string } | { ok: false; error: string } {
  const resolved = normalizeTerminalPath(cwd, target);
  const exists = files.some((f) => f.path === resolved);
  if (!exists) {
    return { ok: false, error: `rm: cannot remove '${target}': No such file in active project` };
  }
  return {
    ok: true,
    files: files.filter((f) => f.path !== resolved),
    path: resolved,
  };
}

/**
 * Copies a virtual file (`cp <src> <dest>`).
 */
export function copyVirtualFile(
  files: VirtualProjectFile[],
  cwd: string,
  srcTarget: string,
  destTarget: string,
): { ok: true; files: VirtualProjectFile[]; src: string; dest: string } | { ok: false; error: string } {
  const srcPath = normalizeTerminalPath(cwd, srcTarget);
  const srcFile = files.find((f) => f.path === srcPath);
  if (!srcFile) {
    return { ok: false, error: `cp: cannot stat '${srcTarget}': No such file` };
  }
  let destPath: string;
  try {
    destPath = resolveValidatedVirtualPath(cwd, destTarget);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  if (destPath === srcPath) {
    return { ok: false, error: `cp: '${srcPath}' and '${destPath}' are the same file` };
  }
  const hasDest = files.some((f) => f.path === destPath);
  if (!hasDest && files.length >= MAX_VIRTUAL_FILES) {
    return { ok: false, error: `Project file limit (${MAX_VIRTUAL_FILES}) reached.` };
  }
  const filtered = files.filter((f) => f.path !== destPath);
  const next = [
    ...filtered,
    { path: destPath, content: srcFile.content, language: inferLanguageFromPath(destPath) },
  ].sort((a, b) => a.path.localeCompare(b.path));
  return { ok: true, files: next, src: srcPath, dest: destPath };
}

/**
 * Moves or renames a virtual file (`mv <src> <dest>`).
 */
export function moveVirtualFile(
  files: VirtualProjectFile[],
  cwd: string,
  srcTarget: string,
  destTarget: string,
): { ok: true; files: VirtualProjectFile[]; src: string; dest: string } | { ok: false; error: string } {
  const copied = copyVirtualFile(files, cwd, srcTarget, destTarget);
  if (!copied.ok) {
    return { ok: false, error: copied.error.replace(/^cp:/, 'mv:') };
  }
  return {
    ok: true,
    files: copied.files.filter((f) => f.path !== copied.src),
    src: copied.src,
    dest: copied.dest,
  };
}

function longestCommonPrefix(values: string[]): string {
  if (values.length === 0) return '';
  let prefix = values[0];
  for (let i = 1; i < values.length; i++) {
    while (!values[i].startsWith(prefix) && prefix.length > 0) {
      prefix = prefix.slice(0, -1);
    }
  }
  return prefix;
}

export function formatByteSize(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  if (bytes >= 1e3) return `${Math.round(bytes / 1e3)} KB`;
  return `${bytes} B`;
}

export interface ComputeRecommendation {
  tier: 'cloud_recommended' | 'light_local' | 'strong_local';
  headline: string;
  recommendedLocalModel: string;
  detail: string;
}

/**
 * Estimates whether the current PC is best suited for Gemini 4 Cloud, a 1.5B-3B local model, or 7B+ local models.
 */
export function recommendComputeTier(info: {
  cores?: number;
  memoryGb?: number;
  hasWebGpu?: boolean;
}): ComputeRecommendation {
  const cores = info.cores ?? 4;
  const mem = info.memoryGb ?? 8;
  const hasGpu = Boolean(info.hasWebGpu);

  if (!hasGpu && (mem <= 8 || cores <= 6)) {
    return {
      tier: 'cloud_recommended',
      headline: 'Gemini 4 Cloud (fastest) or 1.5B local model',
      recommendedLocalModel: 'qwen2.5-coder:1.5b',
      detail:
        'Local models run on your PC CPU/RAM (a desktop wrapper will not speed up a 7B model on CPU). Use "model cloud" for instant responses, or pull qwen2.5-coder:1.5b (986 MB) for fast offline chats.',
    };
  }

  if (mem >= 16 && hasGpu && cores >= 8) {
    return {
      tier: 'strong_local',
      headline: '3B–7B local models (GPU-ready) or Gemini 4 Cloud',
      recommendedLocalModel: 'qwen2.5-coder:3b',
      detail:
        'Your device reports strong cores/RAM and GPU support. qwen2.5-coder:3b is snappy for coding, and 7B works well if Ollama offloads layers to a dedicated GPU (check "ollama ps" for VRAM %).',
    };
  }

  return {
    tier: 'light_local',
    headline: '1.5B–3B local models or Gemini 4 Cloud',
    recommendedLocalModel: 'qwen2.5-coder:1.5b',
    detail:
      '7B models (4.7 GB) run slowly on laptop CPUs. For 3–4x faster local replies run "ollama pull qwen2.5-coder:1.5b", or run "model cloud" for instant Gemini 4 Cloud speed.',
  };
}
