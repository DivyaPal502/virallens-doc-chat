'use client';

import { useRouter } from 'next/navigation';
import { ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  FileText,
  Layers,
  Loader2,
  LogOut,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import {
  ApiError,
  ChatMessage,
  Citation,
  ConversationItem,
  DocumentDetail,
  DocumentItem,
  chatApi,
  documentsApi,
} from '@/lib/api';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderInlineMarkdown(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={idx} className="rounded bg-slate-100 px-1 py-0.5 font-mono text-xs text-slate-800">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function renderFormattedMessage(content: string) {
  const lines = content.split('\n');
  const elements: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const nextLine = lines[i + 1] ?? '';

    if (
      line.trim().startsWith('|') &&
      /^\|[\s\-|:]+\|$/.test(nextLine.trim())
    ) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i].trim());
        i++;
      }

      const parseRow = (row: string) =>
        row
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((cell) => cell.trim());

      const headers = parseRow(tableLines[0]);
      const bodyRows = tableLines.slice(2).map(parseRow);

      elements.push(
        <div
          key={`table-${i}`}
          className="my-2 overflow-x-auto rounded-lg border border-slate-200 bg-slate-50"
        >
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-slate-100 text-slate-700">
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx} className="border-b border-slate-200 px-2.5 py-1.5 font-semibold">
                    {renderInlineMarkdown(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row, rIdx) => (
                <tr key={rIdx} className="border-b border-slate-100 last:border-b-0">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="px-2.5 py-1.5 text-slate-700">
                      {renderInlineMarkdown(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    if (line.trim() === '') {
      elements.push(<div key={`space-${i}`} className="h-2" />);
    } else {
      elements.push(
        <p key={`line-${i}`} className="leading-relaxed">
          {renderInlineMarkdown(line)}
        </p>
      );
    }
    i++;
  }

  return <div className="space-y-0.5">{elements}</div>;
}

const STARTER_PROMPTS = [
  'Summarize the key points and obligations across my documents.',
  'Extract key figures or metrics from the tables.',
  'What deadlines, fees, or risks are mentioned?',
];

export default function WorkspacePage() {
  const router = useRouter();
  const { user, loading, logout } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const [viewMode, setViewMode] = useState<'chat' | 'inspector'>('chat');
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [replaceTargetId, setReplaceTargetId] = useState<string | undefined>(undefined);
  const [selectedDoc, setSelectedDoc] = useState<DocumentDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [scopedDocId, setScopedDocId] = useState<string>('');
  const [activeCitation, setActiveCitation] = useState<Citation | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login');
    }
  }, [loading, user, router]);

  const loadWorkspaceData = useCallback(async () => {
    setDocsLoading(true);
    try {
      const [docsRes, convsRes] = await Promise.all([
        documentsApi.list(),
        chatApi.listConversations(),
      ]);
      setDocuments(docsRes.documents);
      setConversations(convsRes.conversations);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load workspace data');
    } finally {
      setDocsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) {
      void loadWorkspaceData();
    }
  }, [user, loadWorkspaceData]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, asking]);

  async function inspectDocument(id: string) {
    setDetailLoading(true);
    setViewMode('inspector');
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

  async function selectConversation(conversationId: string) {
    setActiveConversationId(conversationId);
    setViewMode('chat');
    setActiveCitation(null);
    setError(null);
    try {
      const res = await chatApi.getMessages(conversationId);
      setMessages(res.messages);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load conversation');
    }
  }

  function startNewChat() {
    setActiveConversationId(undefined);
    setMessages([]);
    setActiveCitation(null);
    setViewMode('chat');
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
      await loadWorkspaceData();
      if (viewMode === 'inspector') {
        await inspectDocument(res.document.id);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to upload document');
    } finally {
      setUploading(false);
      setReplaceTargetId(undefined);
    }
  }

  async function handleDeleteDoc(doc: DocumentItem) {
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
        setViewMode('chat');
      }
      if (scopedDocId === doc.id) {
        setScopedDocId('');
      }
      if (activeCitation?.documentId === doc.id) {
        setActiveCitation(null);
      }
      await loadWorkspaceData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete document');
    }
  }

  async function handleDeleteConversation(convId: string) {
    setError(null);
    try {
      await chatApi.deleteConversation(convId);
      if (activeConversationId === convId) {
        startNewChat();
      }
      setConversations((prev) => prev.filter((c) => c.id !== convId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete conversation');
    }
  }

  async function submitQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed || asking) return;

    setAsking(true);
    setError(null);
    setQuestion('');
    setViewMode('chat');

    const optimisticUserMsg: ChatMessage = {
      id: `temp-${Date.now()}`,
      conversationId: activeConversationId ?? 'pending',
      role: 'user',
      content: trimmed,
      citations: [],
      abstained: false,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUserMsg]);

    try {
      const res = await chatApi.ask({
        question: trimmed,
        conversationId: activeConversationId,
        documentIds: scopedDocId ? [scopedDocId] : undefined,
      });

      setActiveConversationId(res.conversation.id);
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticUserMsg.id),
        res.userMessage,
        res.assistantMessage,
      ]);

      setConversations((prev) => {
        const filtered = prev.filter((c) => c.id !== res.conversation.id);
        return [res.conversation, ...filtered];
      });

      if (res.assistantMessage.citations.length > 0) {
        setActiveCitation(res.assistantMessage.citations[0]);
      }
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUserMsg.id));
      setQuestion(trimmed);
      setError(err instanceof ApiError ? err.message : 'Failed to get grounded answer');
    } finally {
      setAsking(false);
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submitQuestion(question);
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

        <div className="space-y-2 p-4">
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
          <p className="text-center text-[11px] text-slate-400">
            PDF (table-aware), TXT, MD, CSV &middot; Same name auto-versions
          </p>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-4 pb-4">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Your Documents ({documents.length})
              </p>
              {docsLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
            </div>

            {documents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-500">
                Upload a PDF, contract, manual, or CSV to start chatting with verified citations.
              </div>
            ) : (
              <ul className="space-y-2">
                {documents.map((doc) => {
                  const isInspected = viewMode === 'inspector' && selectedDoc?.id === doc.id;
                  return (
                    <li
                      key={doc.id}
                      className={`rounded-xl border p-3 transition ${
                        isInspected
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
                          {doc.pageCount ?? 1}p &middot; {doc.chunkCount} chunks &middot;{' '}
                          {formatBytes(doc.fileSize)}
                        </p>
                        {doc.summary && (
                          <p className="mt-1 line-clamp-2 text-xs text-slate-600">{doc.summary}</p>
                        )}
                      </button>

                      <div className="mt-2 flex items-center justify-end gap-2 border-t border-slate-100 pt-2">
                        <button
                          type="button"
                          disabled={uploading}
                          onClick={() => triggerUpload(doc.id)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
                        >
                          <RefreshCw className="h-3 w-3" />
                          New version
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteDoc(doc)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-red-600 transition hover:bg-red-50"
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

          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Chats ({conversations.length})
              </p>
              <button
                type="button"
                onClick={startNewChat}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <Plus className="h-3.5 w-3.5" />
                New
              </button>
            </div>

            {conversations.length === 0 ? (
              <p className="text-xs text-slate-400">No chat history yet.</p>
            ) : (
              <ul className="space-y-1">
                {conversations.map((conv) => (
                  <li
                    key={conv.id}
                    className={`group flex items-center justify-between rounded-lg px-2.5 py-2 text-xs transition ${
                      viewMode === 'chat' && activeConversationId === conv.id
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void selectConversation(conv.id)}
                      className="min-w-0 flex-1 truncate text-left"
                    >
                      {conv.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteConversation(conv.id)}
                      className={`ml-2 opacity-0 transition group-hover:opacity-100 ${
                        viewMode === 'chat' && activeConversationId === conv.id
                          ? 'text-slate-300 hover:text-white'
                          : 'text-slate-400 hover:text-red-600'
                      }`}
                      title="Delete chat"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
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
        <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3.5">
          <div className="flex items-center gap-3">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setViewMode('chat')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
                  viewMode === 'chat' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Chat
              </button>
              <button
                type="button"
                disabled={!selectedDoc}
                onClick={() => setViewMode('inspector')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition disabled:opacity-40 ${
                  viewMode === 'inspector' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                }`}
              >
                <BookOpen className="h-3.5 w-3.5" />
                Inspector
              </button>
            </div>

            {viewMode === 'chat' && documents.length > 0 && (
              <select
                value={scopedDocId}
                onChange={(e) => setScopedDocId(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 outline-none focus:border-slate-900"
              >
                <option value="">Search all active documents ({documents.length})</option>
                {documents.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    Only: {doc.filename} (v{doc.version})
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <span>Tenant-isolated &middot; Grounded citations</span>
          </div>
        </header>

        {error && (
          <div className="mx-6 mt-4 flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)}>
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="flex flex-1 overflow-hidden">
          {viewMode === 'inspector' ? (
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
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
                        <Layers className="h-3.5 w-3.5" />
                        Active v{selectedDoc.version}
                      </span>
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
              ) : null}
            </section>
          ) : (
            <>
              <section className="flex flex-1 flex-col overflow-hidden">
                <div className="flex-1 overflow-y-auto p-6">
                  {messages.length === 0 ? (
                    <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center text-center">
                      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-xs">
                        <h2 className="text-lg font-semibold text-slate-900">
                          Ask anything about your documents
                        </h2>
                        <p className="mt-2 text-sm text-slate-600">
                          Answers are strictly grounded in active versions of your uploaded files,
                          with exact page citations. If your documents don&apos;t contain the
                          answer, ViralLens will say so rather than guess.
                        </p>

                        {documents.length > 0 ? (
                          <div className="mt-5 flex flex-wrap justify-center gap-2">
                            {STARTER_PROMPTS.map((prompt) => (
                              <button
                                key={prompt}
                                type="button"
                                onClick={() => void submitQuestion(prompt)}
                                className="rounded-full border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-slate-400 hover:bg-white"
                              >
                                {prompt}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => triggerUpload(undefined)}
                            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
                          >
                            <Upload className="h-3.5 w-3.5" />
                            Upload your first document
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="mx-auto max-w-3xl space-y-5">
                      {messages.map((msg) => (
                        <div
                          key={msg.id}
                          className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                        >
                          <div
                            className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
                              msg.role === 'user'
                                ? 'bg-slate-900 text-white'
                                : 'border border-slate-200 bg-white text-slate-800 shadow-xs'
                            }`}
                          >
                            {msg.role === 'assistant' && msg.abstained && (
                              <div className="mb-2 inline-flex items-center gap-1.5 rounded-md bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
                                <AlertTriangle className="h-3.5 w-3.5" />
                                Insufficient evidence — abstained
                              </div>
                            )}

                            <div className="text-sm leading-relaxed">
                              {msg.role === 'assistant'
                                ? renderFormattedMessage(msg.content)
                                : msg.content}
                            </div>

                            {msg.role === 'assistant' && msg.citations.length > 0 && (
                              <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2.5">
                                {msg.citations.map((cit) => {
                                  const isSelected = activeCitation?.chunkId === cit.chunkId;
                                  return (
                                    <button
                                      key={cit.chunkId}
                                      type="button"
                                      onClick={() => setActiveCitation(cit)}
                                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                                        isSelected
                                          ? 'border-slate-900 bg-slate-900 text-white'
                                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-400'
                                      }`}
                                    >
                                      {cit.hasTable && <Table2 className="h-3 w-3" />}
                                      {cit.filename} &middot; p.{cit.pageNumber} &middot; v
                                      {cit.version}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}

                      {asking && (
                        <div className="flex justify-start">
                          <div className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-500 shadow-xs">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Searching active documents &amp; verifying citations...
                          </div>
                        </div>
                      )}
                      <div ref={messagesEndRef} />
                    </div>
                  )}
                </div>

                <form
                  onSubmit={handleFormSubmit}
                  className="border-t border-slate-200 bg-white px-6 py-4"
                >
                  <div className="mx-auto flex max-w-3xl items-center gap-3">
                    <input
                      type="text"
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      disabled={asking}
                      placeholder={
                        documents.length > 0
                          ? 'Ask a question about your uploaded documents...'
                          : 'Upload a document first, then ask a question...'
                      }
                      className="flex-1 rounded-xl border border-slate-300 px-4 py-2.5 text-sm outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 disabled:bg-slate-50"
                    />
                    <button
                      type="submit"
                      disabled={asking || !question.trim()}
                      className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-slate-800 disabled:opacity-50"
                    >
                      <Send className="h-4 w-4" />
                      Ask
                    </button>
                  </div>
                </form>
              </section>

              {activeCitation && (
                <aside className="flex w-88 flex-col border-l border-slate-200 bg-white p-5">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Source Citation
                    </h3>
                    <button
                      type="button"
                      onClick={() => setActiveCitation(null)}
                      className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="mt-4 space-y-3 overflow-y-auto">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {activeCitation.filename}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Page {activeCitation.pageNumber} &middot; Active version v
                        {activeCitation.version}
                      </p>
                    </div>

                    {activeCitation.hasTable && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                        <Table2 className="h-3 w-3" />
                        Contains structured table
                      </span>
                    )}

                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-700">
                      {activeCitation.snippet}
                    </div>

                    <button
                      type="button"
                      onClick={() => void inspectDocument(activeCitation.documentId)}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                    >
                      Inspect full document chunks
                    </button>
                  </div>
                </aside>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
