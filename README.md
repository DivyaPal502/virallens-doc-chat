# ViralLens — Chat With Your Documents

Private, citation-grounded RAG workspace built from scratch with Next.js, Tailwind CSS, Express, TypeScript, and PostgreSQL (`pgvector`).

## Prerequisites
- Node.js 22+
- Docker Desktop (for local PostgreSQL + `pgvector`)

## Quick Start (Phase 1)

1. Copy `.env.example` to `.env` and update secrets if needed:
   ```bash
   cp .env.example .env
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Start PostgreSQL (`pgvector`) and apply the schema migration:
   ```bash
   npm run db:up
   npm run db:migrate
   ```
4. Start both the Express API (`http://localhost:4000`) and Next.js web app (`http://localhost:3000`):
   ```bash
   npm run dev
   ```
