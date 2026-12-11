# ViralLens — Chat With Your Documents

A private, multi-tenant, citation-grounded Retrieval-Augmented Generation (RAG) workspace built from scratch in TypeScript using **Next.js + Tailwind CSS** (`apps/web`), **Express** (`apps/api`), and **PostgreSQL + `pgvector`**.

---

## 1. How to Run It

### Prerequisites
- **Node.js 22+** and npm
- **Docker Desktop** running locally (for PostgreSQL 16 + `pgvector`)
- *(Optional)* `OPENAI_API_KEY` or `GEMINI_API_KEY` in `.env` for semantic vector embeddings and synthesized LLM answers. Without an API key, the app still runs end-to-end using PostgreSQL full-text + lexical retrieval and grounded extractive excerpts.

### One-Command Startup
```bash
git clone https://github.com/DivyaPal502/virallens-doc-chat.git
cd virallens-doc-chat
npm install
npm start
```

`npm start` (`scripts/start-all.mjs`) automatically:
1. Creates `.env` from `.env.example` if missing,
2. Starts the `pgvector/pgvector:pg16` container via `docker compose up -d postgres`,
3. Waits for PostgreSQL readiness and runs `npm run db:migrate`,
4. Launches both the Express API (`http://localhost:4000`) and Next.js frontend (`http://localhost:3000`).

### Run Tests & Verification
```bash
npm run typecheck
npm run build
npm test
```

> **Note on test scope:** `npm test` runs 12 unit and HTTP integration tests (`auth.test.ts`, `documents.test.ts`, `chat.test.ts`) using Node's test runner with a mocked `pg` pool (`pool.query` / `pool.connect`) and a mocked OpenAI `fetch` call for the fabricated-citation test.

---

## 2. How It Works

```
Browser (Next.js + Tailwind)
   │  httpOnly JWT cookie
   ▼
Express API (apps/api)
   ├── /api/auth/*       ──► bcrypt + JWT session isolation
   ├── /api/documents/*  ──► Table-aware PDF/CSV/MD/TXT parser ──► Header-preserving chunker
   │                           ├── Atomic versioning (deactivates & purges old version chunks/files)
   │                           └── Hard delete (cascades chunks/embeddings + unlinks disk files)
   └── /api/chat/*       ──► Hybrid retrieval (pgvector cosine + Postgres tsvector + lexical RRF)
                               └── Prompt-injection fence + strict citation verification / abstention
   │
   ▼
PostgreSQL 16 + pgvector (users, documents, document_chunks, conversations, messages)
```

### Key Engineering Mechanisms
- **Strict Tenant Isolation (`apps/api/src/middleware/auth.ts`, `documentService.ts`, `retrievalService.ts`, `chatService.ts`):**
  Every document, chunk, vector search, conversation, and message query filters strictly by `req.user.id` derived from the verified JWT. Uploaded raw files are stored per-user under `uploads/<userId>/`.
- **Table-Aware PDF Parsing & Chunking (`apps/api/src/services/pdfParser.ts`, `chunker.ts`):**
  Instead of flattening PDF text (which scrambles columns), `pdfjs-dist` extracts `(x, y, width, height)` text coordinates per page, clusters visual rows, aligns column anchors into Markdown tables (`| Col | ... |`), and preserves exact `pageNumber` metadata. When an oversized table must be split across chunks, the chunker splits only on row boundaries and repeats the Markdown table header row on every continuation chunk.
- **Document Versioning (`apps/api/src/services/documentService.ts`):**
  Uploading a file with the same filename (or clicking **New version** to pass `replaceDocumentId`) parses and embeds the new version *before* mutating database state. Once ready, a single transaction marks prior active versions `is_active = FALSE`, deletes superseded chunks from `document_chunks`, activates the new version (`v2`, `v3`, ...), and unlinks superseded files from disk. If parsing fails, the previous active version stays intact.
- **Hard Delete (`deleteDocumentHard`):**
  Deleting a document deletes all versions in that `document_group_id` owned by the user (cascading to `document_chunks` via `ON DELETE CASCADE`) and removes every corresponding raw file from disk.
- **Hybrid Retrieval & Grounded Verification (`retrievalService.ts`, `chatService.ts`):**
  Retrieval combines `pgvector` cosine similarity, PostgreSQL `websearch_to_tsquery` / `ts_rank_cd`, and exact lexical overlap using Reciprocal Rank Fusion (`rankHybridCandidates`), rejecting low-relevance matches below threshold.
  Untrusted chunks are wrapped inside `<document_context ...>` delimiters (with nested tags escaped and imperative overrides flagged by `detectPromptInjection`). The LLM must return structured JSON `{ answer, citedChunkIds, abstained }`. Every `citedChunkId` is verified against the actual retrieved chunk set; if retrieval returns nothing or the model cites zero valid chunk IDs, the backend forces `abstained: true`.

---

## 3. Decisions & Trade-Offs

| Decision | Why We Chose It | Trade-Off |
| :--- | :--- | :--- |
| **PostgreSQL + `pgvector` in one DB** instead of a separate vector DB (Pinecone/Qdrant) | Single `docker compose` service, transactional consistency between `documents` and `document_chunks`, atomic `ON DELETE CASCADE` for hard deletes, and native `tsvector` + `vector(1536)` hybrid queries with zero sync drift. | Tightly couples embedding dimension (`vector(1536)`) to the schema; switching to a 768-dim model requires a migration or dimensional projection. |
| **Pure TypeScript `pdfjs-dist` coordinate reconstruction** instead of a Python OCR/Docling sidecar | Keeps the entire stack 100% TypeScript/Node with zero Python/CUDA setup, making one-command evaluation effortless. | Extracts digital/selectable PDF text & tables cleanly, but cannot read scanned image-only PDFs without an OCR step. |
| **Strict JSON citation verification (`citedChunkIds`) + abstention gate** | Prevents the LLM from fabricating `[p. 12]` citations; if no verified chunk supports the answer, the server forces abstention. | Slightly higher prompt rigidity and no token-by-token streaming of the JSON body yet. |
| **Local per-user disk storage (`uploads/<userId>/`)** instead of S3/MinIO | Zero external cloud credentials needed for evaluators running locally. | Assumes single-node persistence; horizontal scaling would require swapping `storage_path` handling for S3/R2. |
| **Pluggable OpenAI / Gemini + key-free extractive fallback** | Evaluators can test the full ingestion, versioning, deletion, and retrieval pipeline immediately even before putting an API key in `.env`. | Without an API key, answers are extractive excerpts ranked by full-text/lexical match rather than synthesized prose. |

---

## 4. What We Chose NOT to Build (48-Hour Scope Control)

- **OCR for scanned/image-only PDFs:** Adding Tesseract/cloud vision OCR adds heavy native dependencies or external latency. Right now, image-only PDFs fail loudly with a clear error message instead of indexing garbage.
- **Token streaming (SSE):** Prioritized deterministic JSON citation verification (`citedChunkIds` validation) over streaming partial unverified text to the user.
- **Shared folders / team RBAC:** Kept strict single-user tenant isolation (`user_id = req.user.id`) so privacy guarantees remain simple and auditable.
- **Cross-encoder reranker service:** Used hybrid RRF (`pgvector` + `tsvector` + lexical overlap) inside Postgres rather than adding a separate reranking microservice.

---

## 5. Biggest Product Risks

1. **Scanned & Complex Visual PDFs:** PDFs with scanned images, multi-line wrapped table cells, or rotated layouts can yield empty or partially misaligned tables; OCR + vision-model fallback is the highest-impact Phase 4 upgrade.
2. **Prompt Injection Arms Race:** Delimiter isolation (`<document_context>`), tag escaping, and regex detection (`detectPromptInjection`) mitigate basic indirect prompt injections, but novel adversarial phrasings in third-party documents remain an ongoing risk requiring model-level robustness and output checks.
3. **False Abstention vs. Hallucination Calibration:** Setting relevance thresholds (`MIN_VECTOR_SIMILARITY = 0.28`, lexical `>= 0.2`) protects against wrong answers on unrelated queries, but overly strict thresholds can occasionally abstain on heavily paraphrased questions when no embedding key is configured.
4. **Embedding Model Lock-In:** Stored vectors are `vector(1536)`; changing embedding providers/models later requires re-indexing active documents.

---

## 6. AI Setup & Reflection

See [CLAUDE.md](./CLAUDE.md) for the engineering invariants used throughout development and [AI_SETUP.md](./AI_SETUP.md) for the prompts/workflow used and specific AI mistakes caught during the build.
