import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import jwt from 'jsonwebtoken';

process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/test';
process.env.JWT_SECRET ??= 'test-secret-minimum-32-characters-long';
process.env.NODE_ENV = 'test';

import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { pool } from '../src/db/pool';
import { chunkPages } from '../src/services/chunker';
import { reconstructPageFromItems } from '../src/services/pdfParser';

interface StoredDoc {
  id: string;
  user_id: string;
  document_group_id: string;
  filename: string;
  mime_type: string;
  file_size: number;
  storage_path: string;
  version: number;
  is_active: boolean;
  status: 'processing' | 'ready' | 'failed';
  summary: string | null;
  page_count: number | null;
  created_at: Date;
  updated_at: Date;
}

interface StoredChunk {
  id: string;
  document_id: string;
  user_id: string;
  page_number: number;
  chunk_index: number;
  content: string;
  metadata: { hasTable?: boolean };
}

describe('Phase 2 — Table-aware parsing, chunking, versioning, isolation & hard delete', () => {
  it('reconstructs multi-column PDF coordinates into a Markdown table', () => {
    const result = reconstructPageFromItems([
      { str: 'Quarterly Financial Summary', x: 40, y: 760, width: 160, height: 12 },
      { str: 'Metric', x: 40, y: 710, width: 40, height: 10 },
      { str: 'Q1', x: 200, y: 710, width: 20, height: 10 },
      { str: 'Q2', x: 300, y: 710, width: 20, height: 10 },
      { str: 'Revenue', x: 40, y: 690, width: 50, height: 10 },
      { str: '$4.2M', x: 200, y: 690, width: 35, height: 10 },
      { str: '$5.1M', x: 300, y: 690, width: 35, height: 10 },
      { str: 'Margin', x: 40, y: 670, width: 40, height: 10 },
      { str: '62%', x: 200, y: 670, width: 25, height: 10 },
      { str: '65%', x: 300, y: 670, width: 25, height: 10 },
    ]);

    assert.equal(result.tableCount, 1);
    assert.match(result.text, /Quarterly Financial Summary/);
    assert.match(result.text, /\| Metric \| Q1 \| Q2 \|/);
    assert.match(result.text, /\| Revenue \| \$4\.2M \| \$5\.1M \|/);
    assert.match(result.text, /\| Margin \| 62% \| 65% \|/);
  });

  it('repeats Markdown table headers when splitting oversized tables across chunks', () => {
    const rows = Array.from({ length: 15 }, (_, i) => `| Row ${i + 1} | Value ${i + 1} |`);
    const bigTable = ['| Item | Amount |', '| --- | --- |', ...rows].join('\n');

    const chunks = chunkPages([{ pageNumber: 3, text: bigTable, tableCount: 1 }], 220, 40);
    assert.ok(chunks.length >= 2, 'Expected oversized table to split into multiple chunks');

    for (const chunk of chunks) {
      assert.equal(chunk.pageNumber, 3);
      assert.equal(chunk.metadata.hasTable, true);
      assert.ok(
        chunk.content.startsWith('| Item | Amount |\n| --- | --- |'),
        `Expected repeated table header in chunk ${chunk.chunkIndex}`
      );
    }
  });
});

describe('Phase 2 API — Upload, versioning, tenant isolation, and hard delete (mocked pg pool)', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempUploadDir: string;
  let origUploadDir: string;

  const docs = new Map<string, StoredDoc>();
  const chunks = new Map<string, StoredChunk>();
  let idCounter = 1;

  const nextUuid = () => {
    const suffix = String(idCounter++).padStart(12, '0');
    return `00000000-0000-4000-8000-${suffix}`;
  };

  const userAToken = jwt.sign(
    { sub: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', email: 'a@test.com', name: 'User A' },
    env.JWT_SECRET
  );
  const userBToken = jwt.sign(
    { sub: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', email: 'b@test.com', name: 'User B' },
    env.JWT_SECRET
  );

  function createMockClient() {
    return {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
          return { rows: [], rowCount: 0 };
        }

        if (sql.includes('SELECT id, document_group_id') && sql.includes('WHERE id = $1 AND user_id = $2')) {
          const [id, userId] = params as [string, string];
          const doc = docs.get(id);
          const match = doc && doc.user_id === userId ? [doc] : [];
          return { rows: match, rowCount: match.length };
        }

        if (sql.includes('SELECT document_group_id') && sql.includes('WHERE user_id = $1 AND filename = $2')) {
          const [userId, filename] = params as [string, string];
          const match = [...docs.values()]
            .filter((d) => d.user_id === userId && d.filename === filename)
            .sort((a, b) => b.version - a.version);
          return { rows: match.slice(0, 1), rowCount: match.length > 0 ? 1 : 0 };
        }

        if (sql.includes('SELECT MAX(version) AS max_version')) {
          const [userId, groupId] = params as [string, string];
          const versions = [...docs.values()]
            .filter((d) => d.user_id === userId && d.document_group_id === groupId)
            .map((d) => d.version);
          const maxVersion = versions.length > 0 ? Math.max(...versions) : null;
          return { rows: [{ max_version: maxVersion }], rowCount: 1 };
        }

        if (sql.startsWith('UPDATE documents')) {
          const [userId, groupId, filename] = params as [string, string, string];
          const updated: Array<{ id: string; storage_path: string }> = [];
          for (const doc of docs.values()) {
            if (
              doc.user_id === userId &&
              doc.is_active &&
              (doc.document_group_id === groupId || doc.filename === filename)
            ) {
              doc.is_active = false;
              doc.updated_at = new Date();
              updated.push({ id: doc.id, storage_path: doc.storage_path });
            }
          }
          return { rows: updated, rowCount: updated.length };
        }

        if (sql.startsWith('DELETE FROM document_chunks')) {
          const [docId, userId] = params as [string, string];
          for (const [cid, chunk] of chunks.entries()) {
            if (chunk.document_id === docId && chunk.user_id === userId) {
              chunks.delete(cid);
            }
          }
          return { rows: [], rowCount: 0 };
        }

        if (sql.startsWith('INSERT INTO documents')) {
          const [
            userId,
            groupId,
            filename,
            mimeType,
            fileSize,
            storagePath,
            version,
            summary,
            pageCount,
          ] = params as [string, string, string, string, number, string, number, string, number];
          const now = new Date();
          const row: StoredDoc = {
            id: nextUuid(),
            user_id: userId,
            document_group_id: groupId,
            filename,
            mime_type: mimeType,
            file_size: fileSize,
            storage_path: storagePath,
            version,
            is_active: true,
            status: 'ready',
            summary,
            page_count: pageCount,
            created_at: now,
            updated_at: now,
          };
          docs.set(row.id, row);
          return { rows: [row], rowCount: 1 };
        }

        if (sql.startsWith('INSERT INTO document_chunks')) {
          const [docId, userId, pageNum, chunkIndex, content, _vec, metaJson] = params as [
            string,
            string,
            number,
            number,
            string,
            string | null,
            string,
          ];
          const row: StoredChunk = {
            id: nextUuid(),
            document_id: docId,
            user_id: userId,
            page_number: pageNum,
            chunk_index: chunkIndex,
            content,
            metadata: JSON.parse(metaJson) as { hasTable?: boolean },
          };
          chunks.set(row.id, row);
          return { rows: [row], rowCount: 1 };
        }

        if (sql.startsWith('DELETE FROM documents')) {
          const [groupId, userId] = params as [string, string];
          const deleted: Array<{ id: string; storage_path: string }> = [];
          for (const [docId, doc] of docs.entries()) {
            if (doc.document_group_id === groupId && doc.user_id === userId) {
              deleted.push({ id: doc.id, storage_path: doc.storage_path });
              docs.delete(docId);
              for (const [cid, chunk] of chunks.entries()) {
                if (chunk.document_id === docId) chunks.delete(cid);
              }
            }
          }
          return { rows: deleted, rowCount: deleted.length };
        }

        throw new Error(`Unexpected client SQL in mock: ${sql}`);
      },
      release() {},
    };
  }

  before(async () => {
    tempUploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'virallens-uploads-'));
    origUploadDir = env.UPLOAD_DIR;
    env.UPLOAD_DIR = tempUploadDir;

    mock.method(pool, 'connect', async () => createMockClient());

    mock.method(pool, 'query', async (sql: string, params: unknown[] = []) => {
      if (sql.includes('WHERE d.user_id = $1 AND d.is_active = TRUE')) {
        const userId = String(params[0]);
        const rows = [...docs.values()]
          .filter((d) => d.user_id === userId && d.is_active)
          .map((d) => ({
            ...d,
            chunk_count: [...chunks.values()].filter((c) => c.document_id === d.id).length,
          }));
        return { rows, rowCount: rows.length };
      }

      if (sql.includes('WHERE id = $1 AND user_id = $2') || sql.includes('WHERE d.id = $1 AND d.user_id = $2')) {
        const [docId, userId] = params as [string, string];
        const doc = docs.get(docId);
        if (!doc || doc.user_id !== userId) return { rows: [], rowCount: 0 };
        return {
          rows: [
            {
              ...doc,
              chunk_count: [...chunks.values()].filter((c) => c.document_id === doc.id).length,
            },
          ],
          rowCount: 1,
        };
      }

      if (sql.includes('FROM documents') && sql.includes('WHERE document_group_id = $1 AND user_id = $2')) {
        const [groupId, userId] = params as [string, string];
        const rows = [...docs.values()]
          .filter((d) => d.document_group_id === groupId && d.user_id === userId)
          .sort((a, b) => b.version - a.version);
        return { rows, rowCount: rows.length };
      }

      if (sql.includes('FROM document_chunks') && sql.includes('WHERE document_id = $1 AND user_id = $2')) {
        const [docId, userId] = params as [string, string];
        const rows = [...chunks.values()].filter(
          (c) => c.document_id === docId && c.user_id === userId
        );
        return { rows, rowCount: rows.length };
      }

      throw new Error(`Unexpected pool SQL in mock: ${sql}`);
    });

    const app = createApp();
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind test server');
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  beforeEach(() => {
    docs.clear();
    chunks.clear();
  });

  after(async () => {
    env.UPLOAD_DIR = origUploadDir;
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    await fs.rm(tempUploadDir, { recursive: true, force: true });
    mock.restoreAll();
  });

  it('enforces upload, same-name versioning (purging v1 chunks), tenant isolation, and hard delete', async () => {
    // 1. User A uploads v1 CSV
    const formV1 = new FormData();
    formV1.append(
      'file',
      new Blob(['Policy,Limit\nRefunds,30 days\n'], { type: 'text/csv' }),
      'handbook.csv'
    );

    const v1Res = await fetch(`${baseUrl}/api/documents/upload`, {
      method: 'POST',
      headers: { Cookie: `virallens_token=${userAToken}` },
      body: formV1,
    });
    assert.equal(v1Res.status, 201);
    const v1Body = (await v1Res.json()) as { document: { id: string; version: number } };
    assert.equal(v1Body.document.version, 1);

    const v1Stored = docs.get(v1Body.document.id)!;
    const v1DiskPath = v1Stored.storage_path;

    // 2. User B cannot list or inspect User A's document
    const userBList = await fetch(`${baseUrl}/api/documents`, {
      headers: { Cookie: `virallens_token=${userBToken}` },
    });
    assert.equal(userBList.status, 200);
    const userBDocs = (await userBList.json()) as { documents: unknown[] };
    assert.equal(userBDocs.documents.length, 0);

    const userBGet = await fetch(`${baseUrl}/api/documents/${v1Body.document.id}`, {
      headers: { Cookie: `virallens_token=${userBToken}` },
    });
    assert.equal(userBGet.status, 404);

    // 3. User A uploads v2 of handbook.csv -> v1 becomes inactive and its chunks + disk file are removed
    const formV2 = new FormData();
    formV2.append(
      'file',
      new Blob(['Policy,Limit\nRefunds,60 days\n'], { type: 'text/csv' }),
      'handbook.csv'
    );

    const v2Res = await fetch(`${baseUrl}/api/documents/upload`, {
      method: 'POST',
      headers: { Cookie: `virallens_token=${userAToken}` },
      body: formV2,
    });
    assert.equal(v2Res.status, 201);
    const v2Body = (await v2Res.json()) as { document: { id: string; version: number } };
    assert.equal(v2Body.document.version, 2);

    assert.equal(v1Stored.is_active, false);
    const v1RemainingChunks = [...chunks.values()].filter(
      (c) => c.document_id === v1Body.document.id
    );
    assert.equal(v1RemainingChunks.length, 0, 'Superseded v1 chunks must be purged');
    await assert.rejects(() => fs.stat(v1DiskPath), /ENOENT/);

    const v2Stored = docs.get(v2Body.document.id)!;
    const v2DiskPath = v2Stored.storage_path;
    await fs.stat(v2DiskPath); // exists before delete

    // 4. Hard delete removes all versions, chunks, and disk file
    const delRes = await fetch(`${baseUrl}/api/documents/${v2Body.document.id}`, {
      method: 'DELETE',
      headers: { Cookie: `virallens_token=${userAToken}` },
    });
    assert.equal(delRes.status, 200);
    assert.equal(docs.size, 0);
    assert.equal(chunks.size, 0);
    await assert.rejects(() => fs.stat(v2DiskPath), /ENOENT/);
  });
});
