import { inferLanguageFromPath, normalizeVirtualPath } from './codeDiff.ts';
import type { VirtualProjectFile } from './types.ts';

export interface FileTreeNode {
  id: string;
  name: string;
  path: string;
  type: 'folder' | 'file';
  children?: FileTreeNode[];
  file?: VirtualProjectFile;
}

const IGNORED_SEGMENT_SET = new Set([
  'node_modules',
  '.git',
  'dist',
  'dev-dist',
  'build',
  '.next',
  '.vercel',
  '.cache',
  '.vite',
  '.turbo',
  '.output',
  '.nuxt',
  '.svelte-kit',
  '.parcel-cache',
  '.playwright-cli',
  'bundled',
  'out',
  'coverage',
  '.DS_Store',
]);

export interface GitignoreRule {
  raw: string;
  negated: boolean;
  dirOnly: boolean;
  anchored: boolean;
  regex: RegExp;
}

function gitignoreGlobToRegex(pattern: string, anchored: boolean, dirOnly: boolean): RegExp {
  let out = anchored ? '^' : '(?:^|/)';
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 3;
        } else {
          out += '.*';
          i += 2;
        }
      } else {
        out += '[^/]*';
        i += 1;
      }
    } else if (ch === '?') {
      out += '[^/]';
      i += 1;
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
      i += 1;
    }
  }
  out += dirOnly ? '(?:/|$)' : '(?:/.*|$)';
  return new RegExp(out);
}

/**
 * Parses `.gitignore` lines into matchable rules (last matching rule wins, supporting `!` negations).
 */
export function parseGitignoreRules(gitignoreText: string): GitignoreRule[] {
  const rules: GitignoreRule[] = [];
  for (const rawLine of String(gitignoreText ?? '').split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    let body = trimmed;
    let negated = false;
    if (body.startsWith('!')) {
      negated = true;
      body = body.slice(1).trim();
    }
    if (!body) continue;
    const dirOnly = body.endsWith('/');
    if (dirOnly) body = body.replace(/\/+$/, '');
    const anchored = body.startsWith('/') || body.includes('/');
    if (body.startsWith('/')) body = body.slice(1);
    if (!body) continue;
    rules.push({
      raw: trimmed,
      negated,
      dirOnly,
      anchored,
      regex: gitignoreGlobToRegex(body, anchored, dirOnly),
    });
  }
  return rules;
}

/**
 * Evaluates a repository-relative path against parsed `.gitignore` rules.
 */
export function matchesGitignoreRules(relPath: string, rules: GitignoreRule[]): boolean {
  if (!rules || rules.length === 0) return false;
  const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned) return false;
  let ignored = false;
  for (const rule of rules) {
    if (rule.regex.test(cleaned)) {
      ignored = !rule.negated;
    }
  }
  return ignored;
}

const ALLOWED_TEXT_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|json|html|htm|css|scss|md|txt|yml|yaml|toml|py|go|rs|sql|sh|svg|xml|csv|env\.example)$/i;

/**
 * Builds a deterministic VS Code / Cursor-style nested folder tree from flat virtual project files.
 * Folders sort before files alphabetically at every depth.
 */
export function buildFileTree(files: VirtualProjectFile[]): FileTreeNode[] {
  const rootChildren: FileTreeNode[] = [];

  const findOrCreateFolder = (
    siblings: FileTreeNode[],
    name: string,
    fullPath: string,
  ): FileTreeNode => {
    let existing = siblings.find((n) => n.type === 'folder' && n.name === name);
    if (!existing) {
      existing = {
        id: `dir:${fullPath}`,
        name,
        path: fullPath,
        type: 'folder',
        children: [],
      };
      siblings.push(existing);
    }
    return existing;
  };

  for (const file of files) {
    const parts = file.path.split('/').filter(Boolean);
    if (parts.length === 0) continue;

    let currentList = rootChildren;
    let accumPath = '';

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      accumPath = accumPath ? `${accumPath}/${part}` : part;
      const isLast = i === parts.length - 1;

      if (isLast) {
        currentList.push({
          id: `file:${file.path}`,
          name: part,
          path: file.path,
          type: 'file',
          file,
        });
      } else {
        const folder = findOrCreateFolder(currentList, part, accumPath);
        currentList = folder.children!;
      }
    }
  }

  const sortNodes = (nodes: FileTreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const node of nodes) {
      if (node.children) sortNodes(node.children);
    }
  };

  sortNodes(rootChildren);
  return rootChildren;
}

/**
 * Collects all folder paths from a flat file list (useful for default-expanded folders).
 */
export function collectFolderPaths(files: VirtualProjectFile[]): string[] {
  const folders = new Set<string>();
  for (const f of files) {
    const parts = f.path.split('/').filter(Boolean);
    let accum = '';
    for (let i = 0; i < parts.length - 1; i++) {
      accum = accum ? `${accum}/${parts[i]}` : parts[i];
      folders.add(accum);
    }
  }
  return Array.from(folders).sort();
}

/**
 * Computes the destination path when dragging a file into a target folder (or '' for project root).
 */
export function computeMovedFilePath(sourcePath: string, targetFolderPath: string): string {
  const fileName = sourcePath.split('/').filter(Boolean).pop();
  if (!fileName) return sourcePath;
  const cleanFolder = targetFolderPath.replace(/^\/+|\/+$/g, '');
  const nextRaw = cleanFolder ? `${cleanFolder}/${fileName}` : fileName;
  return normalizeVirtualPath(nextRaw);
}

/**
 * Moves a file in a VirtualProjectFile array to a new folder, rejecting collisions cleanly.
 */
export function moveProjectFile(
  files: VirtualProjectFile[],
  sourcePath: string,
  targetFolderPath: string,
): { ok: true; files: VirtualProjectFile[]; newPath: string } | { ok: false; error: string } {
  const sourceFile = files.find((f) => f.path === sourcePath);
  if (!sourceFile) {
    return { ok: false, error: `File "${sourcePath}" not found.` };
  }
  let newPath: string;
  try {
    newPath = computeMovedFilePath(sourcePath, targetFolderPath);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid destination path.' };
  }

  if (newPath === sourcePath) {
    return { ok: true, files, newPath };
  }

  if (files.some((f) => f.path === newPath)) {
    return { ok: false, error: `A file already exists at "${newPath}".` };
  }

  const nextFiles = files
    .map((f) =>
      f.path === sourcePath
        ? { ...f, path: newPath, language: inferLanguageFromPath(newPath) }
        : f,
    )
    .sort((a, b) => a.path.localeCompare(b.path));

  return { ok: true, files: nextFiles, newPath };
}

/**
 * Returns true if a dropped/uploaded file path should be skipped (e.g. node_modules, .git, secrets, binaries, or .gitignore matches).
 */
export function shouldIgnoreImportedPath(rawPath: string, gitignoreRules?: GitignoreRule[]): boolean {
  const cleaned = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0) return true;
  if (segments.some((seg) => IGNORED_SEGMENT_SET.has(seg))) return true;
  const fileName = segments[segments.length - 1];
  if (/^\.env(\.|$)/i.test(fileName) && !/\.example$/i.test(fileName)) return true;
  if (/\.(min|bundle)\.(js|mjs|css)$/i.test(fileName)) return true;
  if (gitignoreRules && gitignoreRules.length > 0 && matchesGitignoreRules(cleaned, gitignoreRules)) {
    return true;
  }
  if (!ALLOWED_TEXT_EXT.test(fileName) && fileName.includes('.')) return true;
  return false;
}

/**
 * Strips a common single top-level root folder when importing an entire local folder
 * (e.g. "my-app/src/index.ts" -> "src/index.ts") so projects stay clean.
 */
export function stripCommonImportRoot(paths: string[]): Map<string, string> {
  const map = new Map<string, string>();
  if (paths.length === 0) return map;

  const splitAll = paths.map((p) => p.replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter(Boolean));
  const firstSegment = splitAll[0]?.[0];
  const allShareRootFolder =
    Boolean(firstSegment) &&
    splitAll.every((parts) => parts.length >= 2 && parts[0] === firstSegment);

  for (let i = 0; i < paths.length; i++) {
    const parts = splitAll[i];
    const trimmed = allShareRootFolder ? parts.slice(1).join('/') : parts.join('/');
    map.set(paths[i], trimmed);
  }
  return map;
}

/**
 * Clamps split-pane widths cleanly so Explorer, Center Stage, and Agent Panel never collapse or clip.
 */
export function clampPaneWidths(params: {
  containerWidth: number;
  explorerWidth: number;
  agentWidth: number;
  minExplorer?: number;
  maxExplorer?: number;
  minAgent?: number;
  maxAgent?: number;
  minCenter?: number;
}): { explorerWidth: number; agentWidth: number } {
  const minExplorer = params.minExplorer ?? 180;
  const maxExplorer = params.maxExplorer ?? 420;
  const minAgent = params.minAgent ?? 280;
  const maxAgent = params.maxAgent ?? 560;
  const minCenter = params.minCenter ?? 340;

  let explorer = Math.max(minExplorer, Math.min(maxExplorer, Math.round(params.explorerWidth)));
  let agent = Math.max(minAgent, Math.min(maxAgent, Math.round(params.agentWidth)));

  if (params.containerWidth > 0) {
    const availableForSides = Math.max(minExplorer + minAgent, params.containerWidth - minCenter);
    if (explorer + agent > availableForSides) {
      const overflow = explorer + agent - availableForSides;
      const agentShrink = Math.min(overflow, Math.max(0, agent - minAgent));
      agent -= agentShrink;
      const remOverflow = overflow - agentShrink;
      explorer = Math.max(minExplorer, explorer - remOverflow);
    }
  }

  return { explorerWidth: explorer, agentWidth: agent };
}
