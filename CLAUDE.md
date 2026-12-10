# CLAUDE.md — Engineering Rules & Project Context

## Project Overview
ViralLens Take-Home: **Chat With Your Documents** — a multi-tenant, citation-grounded RAG application built from scratch in TypeScript.

## Architecture & Stack
- **Monorepo**: npm workspaces (`apps/web`, `apps/api`)
- **Frontend**: Next.js (App Router) + Tailwind CSS + TypeScript (`apps/web`)
- **Backend**: Express + TypeScript (`apps/api`)
- **Database & Vector Store**: PostgreSQL 16 with `pgvector` extension (`docker-compose.yml`)

## Non-Negotiable Product & Security Invariants
1. **Strict Tenant Isolation**: Every database query, file read/write, and vector search MUST filter by authenticated `user_id`. Never trust client-supplied `userId`.
2. **Grounded Answers Only**: Never fabricate answers. Every LLM response must cite exact `[Document Name, p. X]` from retrieved chunks or explicitly abstain when context is insufficient.
3. **Version Accuracy**: Only `is_active = true` document versions are searchable. Uploading a new version of a document must deactivate/replace prior versions atomically.
4. **Hard Delete**: Deleting a document must permanently remove its database metadata, chunks/embeddings (`ON DELETE CASCADE`), and raw uploaded file on disk.
5. **Prompt Injection Defense**: Untrusted document content must be wrapped in explicit delimiters (`<document_context>`) and separated from system instructions.
6. **Table-Aware PDF Parsing**: Long PDFs with tables must preserve table/column structure and page numbers during ingestion.
7. **Secrets Hygiene**: Never commit `.env` files, API keys, or credentials. Keep `.env.example` up to date.

## Coding Conventions
- TypeScript `strict: true` across both apps.
- Validate all request payloads and environment variables with `zod`.
- Keep Express route handlers thin; put business logic in `services/` and DB queries in `db/`.
- Use parameterized SQL queries only — never interpolate user input into SQL.
