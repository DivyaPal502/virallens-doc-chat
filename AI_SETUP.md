# AI Setup, Prompts & Caught Mistakes

This document summarizes the AI setup used to build **ViralLens — Chat With Your Documents**, as required by the take-home brief.

---

## 1. Repository Rules (`CLAUDE.md`)

All AI coding sessions were anchored by [CLAUDE.md](./CLAUDE.md), which enforced:
- Strict tenant isolation (`user_id` derived only from verified JWTs on every query and file path).
- Grounded-only answers with verified source citations and explicit abstention when evidence is missing.
- Atomic document versioning (`is_active = TRUE` uniqueness per active document, purging superseded chunks).
- Hard deletion across PostgreSQL (`ON DELETE CASCADE`) and disk storage.
- Prompt injection delimiters (`<document_context>`) around untrusted document text.
- Strict TypeScript (`strict: true`), Zod input validation, and parameterized SQL queries.

---

## 2. Main Prompts / Build Phases Used

1. **Brief Analysis & Planning:** Mapped each early-user quote from the PDF brief to concrete engineering invariants (abstention + citations, per-user vector filtering, atomic versioning, table-preserving PDF parsing, indirect prompt-injection defense, hard delete).
2. **Phase 1 (Foundation):** Scaffolded npm workspaces (`apps/web`, `apps/api`), `docker-compose.yml` (`pgvector/pgvector:pg16`), SQL schema (`users`, `documents`, `document_chunks`, `conversations`, `messages`), and JWT `httpOnly` cookie auth.
3. **Phase 2 (Ingestion & Versioning):** Built coordinate-based PDF table reconstruction (`pdfjs-dist`), header-repeating table chunking, version replacement, hard delete, and the Document Inspector UI.
4. **Phase 3 (Hybrid RAG & Grounded Chat):** Built `pgvector` + `tsvector` + lexical RRF retrieval, `<document_context>` prompt-injection fencing, JSON citation-ID verification, and the Chat + Source Citation Drawer UI.
5. **Phase 4 (Submission Polish):** Added single-command startup (`npm start` via `scripts/start-all.mjs`) and documented trade-offs, out-of-scope decisions, and product risks in `README.md`.

---

## 3. Where the AI Was Wrong & How It Was Caught

### Mistake 1: Outdated `pdfjs-dist` v6 API assumptions (`pdfDoc.destroy()` & `isEvalSupported`)
- **What the AI generated:** When writing `apps/api/src/services/pdfParser.ts`, the AI assumed `pdfjs-dist` v4/v5 signatures — passing `isEvalSupported: false` to `pdfjs.getDocument(...)` and calling `await pdfDoc.destroy()` inside the `finally` block.
- **How it was caught:** Running `npm run typecheck` (`tsc --noEmit`) immediately failed with `TS2353` (`isEvalSupported` does not exist in `DocumentInitParameters`) and `TS2339` (`destroy` does not exist on `PDFDocumentProxy`). Inspecting the installed type definitions in `node_modules/pdfjs-dist/types/src/display/api.d.ts` showed that in `pdfjs-dist` v6, cleanup lives on `PDFDocumentLoadingTask.destroy()` (`await loadingTask.destroy()`), not `pdfDoc.destroy()`.
- **Fix applied:** Removed `isEvalSupported` and switched the `finally` cleanup to `await loadingTask.destroy()`, verified via `tsc --noEmit` and `next build`.

### Mistake 2: Monorepo TypeScript parent-directory `@types` leakage (`TS6053`)
- **What the AI generated:** Initial `tsconfig.json` files in `apps/api` and `apps/web` omitted explicit `typeRoots` and Next.js `outputFileTracingRoot`.
- **How it was caught:** On the host machine (which had an unrelated stray `node_modules` / `package-lock.json` in the parent user directory `C:\Users\pc`), `tsc --noEmit` walked upward and failed with `TS6053` looking for missing types outside the workspace, and `next build` warned about inferring the wrong workspace root.
- **Fix applied:** Pinned `"typeRoots": ["../../node_modules/@types", "./node_modules/@types"]` in both `apps/api/tsconfig.json` and `apps/web/tsconfig.json`, and configured `outputFileTracingRoot: path.join(__dirname, '../../')` in `apps/web/next.config.ts`.
