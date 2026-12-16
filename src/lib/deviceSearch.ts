export interface IndexedDeviceEntry {
  kind: 'folder' | 'file';
  name: string;
  relativePath: string;
  sizeBytes?: number;
  lastModified?: number;
  childCount?: number;
}

export function formatBytes(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Given a list of file entries (such as from <input webkitdirectory>),
 * synthesizes unique folder entries for every ancestor path so users can search
 * for folder names (e.g. "Project_Alpha") directly.
 */
export function buildFolderAndFileIndex(
  files: Array<{ relativePath: string; name: string; sizeBytes?: number; lastModified?: number }>,
): IndexedDeviceEntry[] {
  const folderCounts = new Map<string, number>();
  const fileEntries: IndexedDeviceEntry[] = [];

  for (const file of files) {
    const normalized = file.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized) continue;
    fileEntries.push({
      kind: 'file',
      name: file.name || normalized.split('/').pop() || normalized,
      relativePath: normalized,
      sizeBytes: file.sizeBytes,
      lastModified: file.lastModified,
    });

    const parts = normalized.split('/');
    // Record every ancestor folder path
    for (let i = 1; i < parts.length; i++) {
      const folderPath = parts.slice(0, i).join('/');
      folderCounts.set(folderPath, (folderCounts.get(folderPath) ?? 0) + 1);
    }
  }

  const folderEntries: IndexedDeviceEntry[] = Array.from(folderCounts.entries()).map(
    ([folderPath, childCount]) => {
      const parts = folderPath.split('/');
      return {
        kind: 'folder',
        name: parts[parts.length - 1] || folderPath,
        relativePath: folderPath,
        childCount,
      };
    },
  );

  return [...folderEntries, ...fileEntries];
}

/**
 * Searches indexed folders and files, prioritizing exact folder/file name matches,
 * prefix matches, and substring matches on the relative path.
 */
export function searchIndexedEntries(
  entries: IndexedDeviceEntry[],
  rawQuery: string,
  limit = 60,
): IndexedDeviceEntry[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) {
    // Show top-level folders first, then files
    return [...entries]
      .sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
        const depthDiff = a.relativePath.split('/').length - b.relativePath.split('/').length;
        if (depthDiff !== 0) return depthDiff;
        return a.relativePath.localeCompare(b.relativePath);
      })
      .slice(0, limit);
  }

  const tokens = query.split(/[\s/\\]+/).filter(Boolean);
  const scored: Array<{ entry: IndexedDeviceEntry; score: number }> = [];

  for (const entry of entries) {
    const nameLower = entry.name.toLowerCase();
    const pathLower = entry.relativePath.toLowerCase();
    let score = 0;

    if (nameLower === query) score += 100;
    else if (nameLower.startsWith(query)) score += 70;
    else if (nameLower.includes(query)) score += 45;
    else if (pathLower.includes(query)) score += 25;
    else if (tokens.length > 1 && tokens.every((t) => pathLower.includes(t))) score += 20;

    if (score > 0) {
      if (entry.kind === 'folder') score += 10;
      scored.push({ entry, score });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || a.entry.relativePath.localeCompare(b.entry.relativePath))
    .slice(0, limit)
    .map((item) => item.entry);
}

export function summarizeDeviceMatchesForAgent(
  rootName: string,
  query: string,
  matches: IndexedDeviceEntry[],
): string {
  const header = `Local folder index "${rootName}" (search: "${query || 'all'}", ${matches.length} matches shown):`;
  if (matches.length === 0) {
    return `${header}\n- No matching folders or files were found inside "${rootName}".`;
  }
  const lines = matches.slice(0, 30).map((entry) => {
    if (entry.kind === 'folder') {
      return `- [Folder] ${entry.relativePath} (${entry.childCount ?? 0} files inside)`;
    }
    return `- [File] ${entry.relativePath} (${formatBytes(entry.sizeBytes)})`;
  });
  return [header, ...lines].join('\n');
}
