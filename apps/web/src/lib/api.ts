export interface User {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

export interface DocumentItem {
  id: string;
  documentGroupId: string;
  filename: string;
  mimeType: string;
  fileSize: number;
  version: number;
  isActive: boolean;
  status: 'processing' | 'ready' | 'failed';
  summary: string | null;
  pageCount: number | null;
  chunkCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentDetail extends DocumentItem {
  versions: Array<{
    id: string;
    filename: string;
    version: number;
    isActive: boolean;
    createdAt: string;
  }>;
  chunks: Array<{
    id: string;
    pageNumber: number;
    chunkIndex: number;
    content: string;
    hasTable: boolean;
  }>;
}

export interface Citation {
  chunkId: string;
  documentId: string;
  filename: string;
  version: number;
  pageNumber: number;
  snippet: string;
  hasTable: boolean;
}

export interface ConversationItem {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  citations: Citation[];
  abstained: boolean;
  createdAt: string;
}

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && init?.body instanceof FormData;
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers ?? {}),
    },
  });

  const data = (await response.json().catch(() => ({}))) as { error?: string };

  if (!response.ok) {
    throw new ApiError(data.error ?? 'Request failed', response.status);
  }

  return data as T;
}

export const authApi = {
  signup(payload: { name: string; email: string; password: string }) {
    return request<{ user: User }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  login(payload: { email: string; password: string }) {
    return request<{ user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  logout() {
    return request<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
    });
  },
  me() {
    return request<{ user: User }>('/api/auth/me', {
      method: 'GET',
    });
  },
};

export const documentsApi = {
  list() {
    return request<{ documents: DocumentItem[] }>('/api/documents', {
      method: 'GET',
    });
  },
  get(id: string) {
    return request<{ document: DocumentDetail }>(`/api/documents/${id}`, {
      method: 'GET',
    });
  },
  upload(file: File, replaceDocumentId?: string) {
    const formData = new FormData();
    formData.append('file', file);
    if (replaceDocumentId) {
      formData.append('replaceDocumentId', replaceDocumentId);
    }
    return request<{ document: DocumentItem }>('/api/documents/upload', {
      method: 'POST',
      body: formData,
    });
  },
  remove(id: string) {
    return request<{ deletedId: string; deletedVersionsCount: number; deletedFilesCount: number }>(
      `/api/documents/${id}`,
      { method: 'DELETE' }
    );
  },
};

export const chatApi = {
  listConversations() {
    return request<{ conversations: ConversationItem[] }>('/api/chat/conversations', {
      method: 'GET',
    });
  },
  getMessages(conversationId: string) {
    return request<{ messages: ChatMessage[] }>(
      `/api/chat/conversations/${conversationId}/messages`,
      { method: 'GET' }
    );
  },
  deleteConversation(conversationId: string) {
    return request<{ deletedId: string }>(`/api/chat/conversations/${conversationId}`, {
      method: 'DELETE',
    });
  },
  ask(payload: { question: string; conversationId?: string; documentIds?: string[] }) {
    return request<{
      conversation: ConversationItem;
      userMessage: ChatMessage;
      assistantMessage: ChatMessage;
    }>('/api/chat/ask', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};
