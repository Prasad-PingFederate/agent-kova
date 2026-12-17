import { useState } from 'react';
import { Check, Code2, Copy, Download, Eye, Terminal, X } from 'lucide-react';
import type { AgentArtifact } from '../lib/types';
import { MarkdownContent } from './MarkdownContent';

interface ArtifactStudioProps {
  artifacts: AgentArtifact[];
  activeArtifactId: string | null;
  onSelectArtifact: (id: string) => void;
  onClose: () => void;
  onOpenInCodeStudio?: (artifact: AgentArtifact) => void;
  isWide?: boolean;
  onToggleWide?: () => void;
}

export function ArtifactStudio({
  artifacts,
  activeArtifactId,
  onSelectArtifact,
  onClose,
  onOpenInCodeStudio,
  isWide = false,
  onToggleWide,
}: ArtifactStudioProps) {
  const [viewMode, setViewMode] = useState<'preview' | 'source'>('preview');
  const [copied, setCopied] = useState(false);

  const activeArtifact =
    artifacts.find((a) => a.id === activeArtifactId) ?? artifacts[0] ?? null;

  if (!activeArtifact) {
    return null;
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeArtifact.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  const handleDownload = () => {
    const ext =
      activeArtifact.kind === 'code'
        ? activeArtifact.language === 'typescript'
          ? 'ts'
          : activeArtifact.language === 'python'
            ? 'py'
            : activeArtifact.language === 'json'
              ? 'json'
              : 'txt'
        : 'md';
    const safeName = activeArtifact.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);
    const blob = new Blob([activeArtifact.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName || 'kova-artifact'}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <aside
      aria-label="Artifact Studio"
      className="flex flex-col h-full w-full min-w-0 overflow-hidden bg-white dark:bg-[#16161A] border-l border-zinc-200/80 dark:border-zinc-800/80"
    >
      {/* Clean Single Header */}
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-zinc-200/80 dark:border-zinc-800/80 min-w-0">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
            {activeArtifact.title}
          </h2>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 capitalize">
            {activeArtifact.kind}
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {onToggleWide && (
            <button
              type="button"
              onClick={onToggleWide}
              aria-label={isWide ? 'Use compact width' : 'Expand Artifact Studio width'}
              className="hidden xl:inline-flex px-2 py-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-white/[0.06] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isWide ? 'Compact' : 'Wide'}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Artifact Studio"
            className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 rounded-md hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Streamlined Controls Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-zinc-200/80 dark:border-zinc-800/80 bg-zinc-50/70 dark:bg-[#121216] min-w-0">
        <div className="flex items-center gap-0.5 p-0.5 bg-zinc-200/70 dark:bg-white/[0.06] rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => setViewMode('preview')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'preview'
                ? 'bg-white dark:bg-[#23232A] text-zinc-950 dark:text-white shadow-xs'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            Preview
          </button>
          <button
            type="button"
            onClick={() => setViewMode('source')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'source'
                ? 'bg-white dark:bg-[#23232A] text-zinc-950 dark:text-white shadow-xs'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
            Source
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1 min-w-0">
          {onOpenInCodeStudio && (
            <button
              type="button"
              onClick={() => onOpenInCodeStudio(activeArtifact)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-white/[0.08] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
              Code Studio
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-white/[0.08] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                Copied
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                Copy
              </>
            )}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-white/[0.08] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export
          </button>
        </div>
      </div>

      {/* Artifact Switcher (only shown if multiple artifacts exist) */}
      {artifacts.length > 1 && (
        <div className="flex items-center gap-1.5 px-4 py-2 border-b border-zinc-200/80 dark:border-zinc-800/80 overflow-x-auto min-w-0">
          {artifacts.map((art) => (
            <button
              key={art.id}
              type="button"
              onClick={() => onSelectArtifact(art.id)}
              className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 max-w-[180px] truncate cursor-pointer ${
                art.id === activeArtifact.id
                  ? 'bg-zinc-200/80 dark:bg-white/[0.1] text-zinc-950 dark:text-white font-medium'
                  : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/[0.05]'
              }`}
            >
              {art.title}
            </button>
          ))}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden px-5 py-5">
        {viewMode === 'preview' && activeArtifact.kind !== 'code' ? (
          <MarkdownContent content={activeArtifact.content} className="min-w-0" />
        ) : (
          <pre className="p-4 rounded-xl bg-zinc-950 text-zinc-100 font-mono text-xs leading-relaxed overflow-x-auto whitespace-pre-wrap break-words border border-zinc-800">
            <code>{activeArtifact.content}</code>
          </pre>
        )}
      </div>
    </aside>
  );
}
