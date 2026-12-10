'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { FileText, LogOut, MessageSquare, ShieldCheck, Upload } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';

export default function WorkspacePage() {
  const router = useRouter();
  const { user, loading, logout } = useAuth();

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login');
    }
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Loading workspace...
      </div>
    );
  }

  return (
    <div className="flex h-screen bg-slate-50 text-slate-900">
      <aside className="flex w-80 flex-col border-r border-slate-200 bg-white">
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
            disabled
            title="Document upload will be wired in Phase 2"
            className="flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-sm font-medium text-slate-500"
          >
            <Upload className="h-4 w-4" />
            Upload Document (Phase 2)
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Your Documents
          </p>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
            No documents uploaded yet. Phase 2 will add table-aware PDF ingestion, version
            replacement, and permanent deletion here.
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

      <main className="flex flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-5 w-5 text-slate-700" />
            <h1 className="text-base font-semibold">Document Q&amp;A</h1>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <span>Tenant-isolated session active</span>
          </div>
        </header>

        <section className="flex flex-1 flex-col items-center justify-center p-8 text-center">
          <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-semibold text-slate-900">Phase 1 Foundation Ready</h2>
            <p className="mt-2 text-sm text-slate-600">
              Authentication, session isolation, and the PostgreSQL + pgvector schema are wired up.
              Next up: table-aware PDF ingestion (Phase 2) and grounded citation chat (Phase 3).
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
