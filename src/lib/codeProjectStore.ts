import { createStarterCodeProjects } from './starterProjects.ts';
import type { CodeProject } from './types.ts';

export const CODE_PROJECTS_STORAGE_KEY = 'kova_code_projects_v1';

/**
 * Merges persisted user Code Studio projects with newly introduced starter labs
 * so existing workspaces keep their work while receiving new templates like Bug Hunt & Feature Lab.
 */
export function mergeStarterCodeProjects(stored: CodeProject[]): CodeProject[] {
  const starters = createStarterCodeProjects();
  if (!Array.isArray(stored) || stored.length === 0) return starters;

  const existingIds = new Set(stored.map((p) => p.id));
  const missingStarters = starters.filter((s) => !existingIds.has(s.id));
  return missingStarters.length > 0 ? [...stored, ...missingStarters] : stored;
}

export function loadStoredCodeProjects(): CodeProject[] {
  if (typeof window === 'undefined') return createStarterCodeProjects();
  try {
    const raw = window.localStorage.getItem(CODE_PROJECTS_STORAGE_KEY);
    if (!raw) return createStarterCodeProjects();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return createStarterCodeProjects();
    return mergeStarterCodeProjects(parsed as CodeProject[]);
  } catch {
    return createStarterCodeProjects();
  }
}

export function saveStoredCodeProjects(projects: CodeProject[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CODE_PROJECTS_STORAGE_KEY, JSON.stringify(projects));
  } catch {
    // Ignore storage quota errors in restricted frames
  }
}

/**
 * Computes UTF-16 character offsets [start, end] for a 1-based line number in a text buffer.
 */
export function computeSelectionRangeForLine(
  content: string,
  lineNumber: number,
): { start: number; end: number } {
  const lines = content.split('\n');
  const clampedLine = Math.max(1, Math.min(lineNumber, lines.length));
  let start = 0;
  for (let i = 0; i < clampedLine - 1; i++) {
    start += lines[i].length + 1;
  }
  const end = start + (lines[clampedLine - 1]?.length ?? 0);
  return { start, end };
}
