import React, { useMemo, useState } from 'react';
import {
  Database,
  FileText,
  Globe,
  Plus,
  Search,
  Sliders,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  chunkDocumentText,
  createWorkflowId,
  searchKnowledgeDataset,
  type KnowledgeDataset,
  type KnowledgeDocument,
  type RagRetrievalMatch,
} from '../../lib/workflowEngine.ts';

interface KnowledgeBaseTabProps {
  datasets: KnowledgeDataset[];
  onUpdateDatasets: (updater: (prev: KnowledgeDataset[]) => KnowledgeDataset[]) => void;
}

export const KnowledgeBaseTab: React.FC<KnowledgeBaseTabProps> = ({
  datasets,
  onUpdateDatasets,
}) => {
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>(datasets[0]?.id ?? '');
  const [creatingDataset, setCreatingDataset] = useState<boolean>(false);
  const [newDatasetName, setNewDatasetName] = useState<string>('');
  const [newDatasetDesc, setNewDatasetDesc] = useState<string>('');

  // Add Document state
  const [ingestMode, setIngestMode] = useState<'none' | 'text' | 'url'>('none');
  const [docTitle, setDocTitle] = useState<string>('');
  const [docRawText, setDocRawText] = useState<string>('');
  const [importUrl, setImportUrl] = useState<string>('');
  const [isImportingUrl, setIsImportingUrl] = useState<boolean>(false);
  const [ingestError, setIngestError] = useState<string | null>(null);
  const [chunkSize, setChunkSize] = useState<number>(480);
  const [chunkOverlap, setChunkOverlap] = useState<number>(60);
  const [delimiter, setDelimiter] = useState<string>('\\n\\n');

  // Retrieval Test Sandbox
  const [searchQuery, setSearchQuery] = useState<string>('How to grow traffic for affiliate approval?');
  const [topK, setTopK] = useState<number>(3);
  const [searchResults, setSearchResults] = useState<RagRetrievalMatch[] | null>(null);
  const [expandedDocId, setExpandedDocId] = useState<string>(datasets[0]?.documents[0]?.id ?? '');

  const activeDataset = useMemo(
    () => datasets.find((d) => d.id === selectedDatasetId) ?? datasets[0] ?? null,
    [datasets, selectedDatasetId],
  );

  const previewChunkCount = useMemo(() => {
    if (!docRawText.trim()) return 0;
    return chunkDocumentText({
      documentId: 'preview',
      documentTitle: docTitle || 'Preview',
      rawText: docRawText,
      chunkSize,
      chunkOverlap,
      delimiter,
    }).length;
  }, [docRawText, docTitle, chunkSize, chunkOverlap, delimiter]);

  const handleCreateDataset = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newDatasetName.trim();
    if (!name) return;
    const now = new Date().toISOString();
    const next: KnowledgeDataset = {
      id: createWorkflowId('ds'),
      name,
      description: newDatasetDesc.trim() || 'Custom RAG knowledge collection.',
      documents: [],
      createdAt: now,
      updatedAt: now,
    };
    onUpdateDatasets((prev) => [next, ...prev]);
    setSelectedDatasetId(next.id);
    setNewDatasetName('');
    setNewDatasetDesc('');
    setCreatingDataset(false);
  };

  const handleDeleteDataset = (id: string) => {
    if (datasets.length <= 1) return;
    onUpdateDatasets((prev) => prev.filter((d) => d.id !== id));
    const remaining = datasets.find((d) => d.id !== id);
    if (remaining) setSelectedDatasetId(remaining.id);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIngestError(null);
    if (file.size > 400_000) {
      setIngestError('File exceeds 400 KB limit for browser RAG indexing.');
      return;
    }
    try {
      const text = await file.text();
      setDocTitle(file.name);
      setDocRawText(text);
      setIngestMode('text');
    } catch {
      setIngestError('Unable to read the selected file.');
    }
    e.target.value = '';
  };

  const handleImportFromUrl = async () => {
    const cleaned = importUrl.trim();
    if (!cleaned) {
      setIngestError('Enter a public https:// URL to import.');
      return;
    }
    setIsImportingUrl(true);
    setIngestError(null);
    try {
      const res = await fetch('/api/workflows/fetch-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: cleaned, maxChars: 12_000 }),
      });
      const data = (await res.json()) as { title?: string; text?: string; error?: string };
      if (!res.ok || !data.text) {
        throw new Error(data.error || 'Could not extract readable text from URL.');
      }
      setDocTitle(data.title || cleaned);
      setDocRawText(data.text);
      setIngestMode('text');
    } catch (err) {
      setIngestError(err instanceof Error ? err.message : 'URL import failed.');
    } finally {
      setIsImportingUrl(false);
    }
  };

  const handleSaveDocument = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDataset) return;
    const title = docTitle.trim() || `Document ${activeDataset.documents.length + 1}.md`;
    const rawText = docRawText.trim();
    if (!rawText) {
      setIngestError('Paste or upload document content before indexing.');
      return;
    }
    const docId = createWorkflowId('doc');
    const chunks = chunkDocumentText({
      documentId: docId,
      documentTitle: title,
      rawText,
      chunkSize,
      chunkOverlap,
      delimiter,
    });
    const newDoc: KnowledgeDocument = {
      id: docId,
      title,
      sourceType: importUrl.trim() ? 'url' : 'text',
      sourceRef: importUrl.trim() || undefined,
      rawText,
      chunkSize,
      chunkOverlap,
      delimiter,
      chunks,
      createdAt: new Date().toISOString(),
    };
    onUpdateDatasets((prev) =>
      prev.map((ds) =>
        ds.id === activeDataset.id
          ? { ...ds, updatedAt: new Date().toISOString(), documents: [newDoc, ...ds.documents] }
          : ds,
      ),
    );
    setExpandedDocId(docId);
    setDocTitle('');
    setDocRawText('');
    setImportUrl('');
    setIngestError(null);
    setIngestMode('none');
  };

  const handleToggleChunk = (docId: string, chunkId: string) => {
    if (!activeDataset) return;
    onUpdateDatasets((prev) =>
      prev.map((ds) =>
        ds.id !== activeDataset.id
          ? ds
          : {
              ...ds,
              documents: ds.documents.map((doc) =>
                doc.id !== docId
                  ? doc
                  : {
                      ...doc,
                      chunks: doc.chunks.map((c) =>
                        c.id === chunkId ? { ...c, enabled: !c.enabled } : c,
                      ),
                    },
              ),
            },
      ),
    );
  };

  const handleDeleteDocument = (docId: string) => {
    if (!activeDataset) return;
    onUpdateDatasets((prev) =>
      prev.map((ds) =>
        ds.id !== activeDataset.id
          ? ds
          : {
              ...ds,
              updatedAt: new Date().toISOString(),
              documents: ds.documents.filter((doc) => doc.id !== docId),
            },
      ),
    );
  };

  const handleRunRetrievalTest = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeDataset || !searchQuery.trim()) return;
    const res = searchKnowledgeDataset(activeDataset, searchQuery, { topK, minScore: 0.05 });
    setSearchResults(res.matches);
  };

  const totalChunks = activeDataset
    ? activeDataset.documents.reduce((acc, d) => acc + d.chunks.length, 0)
    : 0;
  const enabledChunks = activeDataset
    ? activeDataset.documents.reduce(
        (acc, d) => acc + d.chunks.filter((c) => c.enabled).length,
        0,
      )
    : 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[270px_minmax(0,1fr)] gap-4">
      {/* Left Sidebar: Datasets */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3.5 space-y-3 h-fit">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Knowledge Bases
          </h3>
          <button
            type="button"
            onClick={() => setCreatingDataset((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New
          </button>
        </div>

        {creatingDataset && (
          <form onSubmit={handleCreateDataset} className="space-y-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <input
              type="text"
              required
              aria-label="New dataset name"
              value={newDatasetName}
              onChange={(e) => setNewDatasetName(e.target.value)}
              placeholder="Dataset name…"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
            />
            <input
              type="text"
              aria-label="New dataset description"
              value={newDatasetDesc}
              onChange={(e) => setNewDatasetDesc(e.target.value)}
              placeholder="Short description (optional)"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
            />
            <div className="flex items-center gap-1.5">
              <button
                type="submit"
                className="flex-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white py-1.5 text-xs font-medium"
              >
                Create
              </button>
              <button
                type="button"
                onClick={() => setCreatingDataset(false)}
                className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <div className="space-y-1.5">
          {datasets.map((ds) => {
            const isActive = ds.id === activeDataset?.id;
            const docCount = ds.documents.length;
            const chunkCount = ds.documents.reduce((acc, d) => acc + d.chunks.length, 0);
            return (
              <div
                key={ds.id}
                className={`group flex items-start justify-between gap-2 rounded-lg border px-3 py-2.5 transition-colors ${
                  isActive
                    ? 'border-blue-600/60 dark:border-blue-500/70 bg-blue-50/50 dark:bg-blue-950/30'
                    : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDatasetId(ds.id);
                    setSearchResults(null);
                  }}
                  className="flex-1 min-w-0 text-left"
                >
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    <Database className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="truncate">{ds.name}</span>
                  </div>
                  <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {docCount} doc{docCount === 1 ? '' : 's'} · {chunkCount} chunks
                  </div>
                </button>
                {datasets.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleDeleteDataset(ds.id)}
                    aria-label={`Delete dataset ${ds.name}`}
                    className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-red-500"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Right Workspace: Hybrid Retrieval + Documents & Chunk Pipeline */}
      {activeDataset && (
        <div className="space-y-4 min-w-0">
          {/* Dataset Header & Ingestion Actions */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {activeDataset.name}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {activeDataset.description} ·{' '}
                  <span className="font-mono tabular-nums">
                    {activeDataset.documents.length} documents · {enabledChunks}/{totalChunks} active chunks
                  </span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setIngestError(null);
                    setIngestMode(ingestMode === 'text' ? 'none' : 'text');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Paste Text
                </button>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap">
                  <Upload className="w-3.5 h-3.5" />
                  Upload File
                  <input
                    type="file"
                    accept=".txt,.md,.csv,.json,.html"
                    onChange={handleFileUpload}
                    className="sr-only"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setIngestError(null);
                    setIngestMode(ingestMode === 'url' ? 'none' : 'url');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Globe className="w-3.5 h-3.5" />
                  Import URL
                </button>
              </div>
            </div>

            {/* URL Import Bar */}
            {ingestMode === 'url' && (
              <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <label
                  htmlFor="kb-url-import"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Fetch & Extract Public Webpage into Knowledge Base
                </label>
                <div className="flex gap-2">
                  <input
                    id="kb-url-import"
                    type="url"
                    value={importUrl}
                    onChange={(e) => setImportUrl(e.target.value)}
                    placeholder="https://bharatbazaro.com"
                    className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    disabled={isImportingUrl}
                    onClick={handleImportFromUrl}
                    className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
                  >
                    {isImportingUrl ? 'Fetching…' : 'Fetch & Preview'}
                  </button>
                </div>
                {ingestError && <p className="text-xs text-red-600 dark:text-red-400">{ingestError}</p>}
              </div>
            )}

            {/* Text Ingestion + Dify Chunking Tuner */}
            {ingestMode === 'text' && (
              <form
                onSubmit={handleSaveDocument}
                className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3"
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="kb-doc-title"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Document Title
                    </label>
                    <input
                      id="kb-doc-title"
                      type="text"
                      value={docTitle}
                      onChange={(e) => setDocTitle(e.target.value)}
                      placeholder="e.g. Amazon India Commission Rates 2026.md"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label
                        htmlFor="kb-chunk-size"
                        className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                      >
                        Chunk Size
                      </label>
                      <input
                        id="kb-chunk-size"
                        type="number"
                        min={120}
                        max={2400}
                        step={40}
                        value={chunkSize}
                        onChange={(e) => setChunkSize(Number(e.target.value) || 480)}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="kb-chunk-overlap"
                        className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                      >
                        Overlap
                      </label>
                      <input
                        id="kb-chunk-overlap"
                        type="number"
                        min={0}
                        max={400}
                        step={10}
                        value={chunkOverlap}
                        onChange={(e) => setChunkOverlap(Number(e.target.value) || 0)}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="kb-delimiter"
                        className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                      >
                        Delimiter
                      </label>
                      <input
                        id="kb-delimiter"
                        type="text"
                        value={delimiter}
                        onChange={(e) => setDelimiter(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="kb-doc-content"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Content to Chunk & Index
                  </label>
                  <textarea
                    id="kb-doc-content"
                    rows={5}
                    value={docRawText}
                    onChange={(e) => setDocRawText(e.target.value)}
                    placeholder="Paste product specs, brand pitch notes, affiliate FAQs, or SEO guidelines…"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>

                {ingestError && <p className="text-xs text-red-600 dark:text-red-400">{ingestError}</p>}

                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    <Sliders className="w-3.5 h-3.5" />
                    Live preview: {previewChunkCount} chunk{previewChunkCount === 1 ? '' : 's'}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIngestMode('none')}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                    >
                      Index Document
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>

          {/* Hybrid Retrieval Test Sandbox */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Hybrid BM25 + Semantic Retrieval Testing
              </h3>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Instant local reranker · $0 token cost
              </span>
            </div>

            <form onSubmit={handleRunRetrievalTest} className="flex flex-wrap sm:flex-nowrap gap-2">
              <input
                type="text"
                aria-label="Knowledge retrieval test query"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Ask a question to inspect retrieved chunks and relevance scores…"
                className="flex-1 min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <select
                aria-label="Top K retrieval count"
                value={topK}
                onChange={(e) => setTopK(Number(e.target.value))}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              >
                <option value={2}>Top 2</option>
                <option value={3}>Top 3</option>
                <option value={5}>Top 5</option>
              </select>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap"
              >
                <Search className="w-3.5 h-3.5" />
                Test Retrieval
              </button>
            </form>

            {searchResults !== null && (
              <div data-testid="rag-retrieval-results" className="space-y-2 pt-1">
                {searchResults.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No matching chunks above score threshold. Try broader keywords or add documents.
                  </p>
                ) : (
                  searchResults.map((match, idx) => (
                    <div
                      key={match.chunkId}
                      className="rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/60 p-3 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          #{idx + 1} {match.documentTitle} · Chunk {match.chunkIndex}
                        </span>
                        <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                          Score {(match.score * 100).toFixed(0)}%
                        </span>
                      </div>
                      <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                        {match.content}
                      </p>
                      {match.matchedTerms.length > 0 && (
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          Matched terms: {match.matchedTerms.join(' · ')}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Indexed Documents & Chunk Inspector */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Indexed Documents & Chunks
              </h3>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {activeDataset.documents.length} document{activeDataset.documents.length === 1 ? '' : 's'}
              </span>
            </div>

            {activeDataset.documents.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                This dataset has no documents yet. Paste text, upload a file, or import a public URL above.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {activeDataset.documents.map((doc) => {
                  const isOpen = expandedDocId === doc.id;
                  return (
                    <div key={doc.id} className="p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setExpandedDocId(isOpen ? '' : doc.id)}
                          className="flex items-center gap-2 text-left min-w-0"
                        >
                          <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {doc.title}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {doc.chunks.length} chunks · size {doc.chunkSize} · overlap {doc.chunkOverlap}
                            </div>
                          </div>
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setExpandedDocId(isOpen ? '' : doc.id)}
                            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            {isOpen ? 'Hide Chunks' : 'Inspect Chunks'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteDocument(doc.id)}
                            aria-label={`Delete document ${doc.title}`}
                            className="p-1 text-slate-400 hover:text-red-500"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {isOpen && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                          {doc.chunks.map((chunk) => (
                            <div
                              key={chunk.id}
                              className={`rounded-lg border p-3 text-xs space-y-1.5 ${
                                chunk.enabled
                                  ? 'border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/50'
                                  : 'border-slate-200/60 dark:border-slate-800 opacity-50'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                                  Chunk #{chunk.index + 1} · {chunk.charCount} chars · ~{chunk.tokenEstimate} tok
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleToggleChunk(doc.id, chunk.id)}
                                  className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                                >
                                  {chunk.enabled ? 'Disable' : 'Enable'}
                                </button>
                              </div>
                              <p className="text-slate-700 dark:text-slate-300 leading-relaxed line-clamp-4">
                                {chunk.content}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
