import { useState } from 'react';
import { Check, Code2, Copy, Download, Eye, FileText, Terminal, X } from 'lucide-react';
import type { AgentArtifact } from '../lib/types';
import { formatRelativeDate } from '../lib/agentEngine';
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
      className="flex flex-col h-full w-full min-w-0 overflow-hidden bg-white dark:bg-[#111827] border-l border-slate-200 dark:border-slate-800"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 min-w-0">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mb-1">
            <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Artifact Studio</span>
            <span aria-hidden="true">·</span>
            <span className="capitalize">{activeArtifact.kind}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{formatRelativeDate(activeArtifact.updatedAt)}</span>
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            {activeArtifact.title}
          </h2>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {onToggleWide && (
            <button
              type="button"
              onClick={onToggleWide}
              aria-label={isWide ? 'Use compact width' : 'Expand Artifact Studio width'}
              className="hidden xl:inline-flex px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isWide ? 'Compact' : 'Wide'}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Artifact Studio"
            className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Controls Bar (wraps cleanly at narrow split widths so Export never clips) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D1321] min-w-0">
        <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => setViewMode('preview')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'preview'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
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
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
            Source
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {onOpenInCodeStudio && (
            <button
              type="button"
              onClick={() => onOpenInCodeStudio(activeArtifact)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#1D4ED8] dark:text-[#60A5FA] border border-[#1D4ED8]/30 dark:border-[#3B82F6]/40 bg-[#1D4ED8]/5 dark:bg-[#3B82F6]/10 rounded-md hover:bg-[#1D4ED8]/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
              Code Studio
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-700 rounded-md hover:bg-white dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-700 rounded-md hover:bg-white dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export
          </button>
        </div>
      </div>

      {/* Artifact Switcher (only shown if multiple artifacts exist) */}
      {artifacts.length > 1 && (
        <div className="flex items-center gap-2 px-4 py-2 border-b border-slate-200 dark:border-slate-800 overflow-x-auto min-w-0">
          {artifacts.map((art) => (
            <button
              key={art.id}
              type="button"
              onClick={() => onSelectArtifact(art.id)}
              className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 max-w-[180px] truncate cursor-pointer ${
                art.id === activeArtifact.id
                  ? 'bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#3B82F6]/20 dark:text-[#93C5FD] font-medium'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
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
          <pre className="p-4 rounded-lg bg-[#0F172A] dark:bg-[#060911] text-slate-100 font-mono text-xs leading-relaxed overflow-x-auto whitespace-pre-wrap break-words border border-slate-800">
            <code>{activeArtifact.content}</code>
          </pre>
        )}
      </div>
    </aside>
  );
}
