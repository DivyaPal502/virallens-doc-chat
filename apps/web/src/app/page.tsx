'use client';

import { useRouter } from 'next/navigation';
import { ChangeEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  FileText,
  Layers,
  Loader2,
  LogOut,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Table2,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { ApiError, DocumentDetail, DocumentItem, documentsApi } from '@/lib/api';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function WorkspacePage() {
  const router = useRouter();
  const { user, loading, logout } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [replaceTargetId, setReplaceTargetId] = useState<string | undefined>(undefined);
  const [selectedDoc, setSelectedDoc] = useState<DocumentDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login');
    }
  }, [loading, user, router]);

  const loadDocuments = useCallback(async () => {
    setDocsLoading(true);
    try {
      const res = await documentsApi.list();
      setDocuments(res.documents);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load documents');
    } finally {
      setDocsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) {
      void loadDocuments();
    }
  }, [user, loadDocuments]);

  async function inspectDocument(id: string) {
    setDetailLoading(true);
    setError(null);
    try {
      const res = await documentsApi.get(id);
      setSelectedDoc(res.document);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load document details');
    } finally {
      setDetailLoading(false);
    }
  }

  function triggerUpload(replaceId?: string) {
    setReplaceTargetId(replaceId);
    fileInputRef.current?.click();
  }

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploading(true);
    setError(null);
    try {
      const res = await documentsApi.upload(file, replaceTargetId);
      await loadDocuments();
      await inspectDocument(res.document.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to upload document');
    } finally {
      setUploading(false);
      setReplaceTargetId(undefined);
    }
  }

  async function handleDelete(doc: DocumentItem) {
    if (
      !window.confirm(
        `Permanently delete "${doc.filename}" (and all its versions/chunks)? This cannot be undone.`
      )
    ) {
      return;
    }

    setError(null);
    try {
      await documentsApi.remove(doc.id);
      if (selectedDoc?.id === doc.id || selectedDoc?.documentGroupId === doc.documentGroupId) {
        setSelectedDoc(null);
      }
      await loadDocuments();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete document');
    }
  }

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Loading workspace...
      </div>
    );
  }

  return (
    <div className="flex h-screen bg-slate-50 text-slate-900">
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.txt,.md,.csv"
        onChange={(e) => void handleFileChange(e)}
        className="hidden"
      />

      <aside className="flex w-88 flex-col border-r border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white">
              <FileText className="h-4 w-4" />
            </div>
            <span className="font-semibold tracking-tight">ViralLens Docs</span>
          </div>
          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
            Private
          </span>
        </div>

        <div className="p-4">
          <button
            type="button"
            disabled={uploading}
            onClick={() => triggerUpload(undefined)}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 py-2.5 text-sm font-medium text-white transition hover:bg-slate-800 disabled:opacity-60"
          >
            {uploading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            {uploading ? 'Ingesting document...' : 'Upload Document'}
          </button>
          <p className="mt-2 text-center text-[11px] text-slate-400">
            PDF (table-aware), TXT, MD, CSV &middot; Same filename auto-versions
          </p>
        </div>

        <div className="flex-1 overflow-y-auto px-4 pb-4">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Your Documents ({documents.length})
            </p>
            {docsLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
          </div>

          {documents.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
              Upload a PDF, contract, manual, or report to inspect extracted pages, tables, and
              version history.
            </div>
          ) : (
            <ul className="space-y-2.5">
              {documents.map((doc) => {
                const isSelected = selectedDoc?.id === doc.id;
                return (
                  <li
                    key={doc.id}
                    className={`rounded-xl border p-3 transition ${
                      isSelected
                        ? 'border-slate-900 bg-slate-50 shadow-xs'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void inspectDocument(doc.id)}
                      className="w-full text-left"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="truncate text-sm font-medium text-slate-900">
                          {doc.filename}
                        </span>
                        <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
                          v{doc.version}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500">
                        {doc.pageCount ?? 1} pages &middot; {doc.chunkCount} chunks &middot;{' '}
                        {formatBytes(doc.fileSize)}
                      </p>
                      {doc.summary && (
                        <p className="mt-1.5 line-clamp-2 text-xs text-slate-600">{doc.summary}</p>
                      )}
                    </button>

                    <div className="mt-2.5 flex items-center justify-end gap-2 border-t border-slate-100 pt-2">
                      <button
                        type="button"
                        disabled={uploading}
                        onClick={() => triggerUpload(doc.id)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
                        title="Upload a newer version replacing this document"
                      >
                        <RefreshCw className="h-3 w-3" />
                        New version
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(doc)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-red-600 transition hover:bg-red-50"
                        title="Permanently delete document and all chunks"
                      >
                        <Trash2 className="h-3 w-3" />
                        Delete
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-slate-900">{user.name}</p>
            <p className="truncate text-xs text-slate-500">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
            title="Sign out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </aside>

      <main className="flex flex-1 flex-col overflow-hidden">
        <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-5 w-5 text-slate-700" />
            <h1 className="text-base font-semibold">
              {selectedDoc ? `Document Inspector — ${selectedDoc.filename}` : 'Document Q&A'}
            </h1>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <span>Tenant-isolated session active</span>
          </div>
        </header>

        {error && (
          <div className="mx-6 mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
            {error}
          </div>
        )}

        <section className="flex-1 overflow-y-auto p-6">
          {detailLoading ? (
            <div className="flex h-full items-center justify-center text-sm text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Loading extracted document chunks...
            </div>
          ) : selectedDoc ? (
            <div className="mx-auto max-w-4xl space-y-6">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-slate-900">
                      {selectedDoc.filename}
                    </h2>
                    <p className="mt-1 text-sm text-slate-600">{selectedDoc.summary}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
                      <Layers className="h-3.5 w-3.5" />
                      Active v{selectedDoc.version}
                    </span>
                  </div>
                </div>

                {selectedDoc.versions.length > 1 && (
                  <div className="mt-4 border-t border-slate-100 pt-3">
                    <p className="mb-1.5 text-xs font-medium text-slate-500">Version History</p>
                    <div className="flex flex-wrap gap-2">
                      {selectedDoc.versions.map((ver) => (
                        <span
                          key={ver.id}
                          className={`rounded-md px-2 py-1 text-xs ${
                            ver.isActive
                              ? 'bg-emerald-50 font-medium text-emerald-700'
                              : 'bg-slate-100 text-slate-500 line-through'
                          }`}
                        >
                          v{ver.version} ({ver.filename})
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Extracted Chunks Preview ({selectedDoc.chunks.length} shown of{' '}
                  {selectedDoc.chunkCount})
                </h3>
                {selectedDoc.chunks.map((chunk) => (
                  <div
                    key={chunk.id}
                    className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
                  >
                    <div className="mb-2 flex items-center justify-between text-xs text-slate-500">
                      <span className="font-medium text-slate-700">
                        Page {chunk.pageNumber} &middot; Chunk #{chunk.chunkIndex + 1}
                      </span>
                      {chunk.hasTable && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                          <Table2 className="h-3 w-3" />
                          Table preserved
                        </span>
                      )}
                    </div>
                    <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-slate-700">
                      {chunk.content}
                    </pre>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex h-full items-center justify-center text-center">
              <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
                <h2 className="text-lg font-semibold text-slate-900">
                  Phase 2 Ingestion Ready
                </h2>
                <p className="mt-2 text-sm text-slate-600">
                  Upload any PDF, Markdown, TXT, or CSV file from the sidebar to extract structured
                  tables, manage document versions, or test permanent deletion. Phase 3 will wire
                  grounded citation chat right here.
                </p>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
