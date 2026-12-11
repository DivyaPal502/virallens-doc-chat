import crypto from 'crypto';
import fs from 'fs/promises';
import { query, withTransaction } from '../db/pool';
import { chunkPages } from './chunker';
import { buildExtractiveSummary, generateEmbeddings } from './embeddingService';
import { parseDocumentFile } from './pdfParser';

export interface DocumentDto {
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

export interface DocumentChunkPreview {
  id: string;
  pageNumber: number;
  chunkIndex: number;
  content: string;
  hasTable: boolean;
}

export interface DocumentDetailDto extends DocumentDto {
  versions: Array<{
    id: string;
    filename: string;
    version: number;
    isActive: boolean;
    createdAt: string;
  }>;
  chunks: DocumentChunkPreview[];
}

export class DocumentError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number
  ) {
    super(message);
    this.name = 'DocumentError';
  }
}

interface DocumentRow {
  id: string;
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
  chunk_count?: string | number;
  created_at: Date;
  updated_at: Date;
}

function toDocumentDto(row: DocumentRow): DocumentDto {
  return {
    id: row.id,
    documentGroupId: row.document_group_id,
    filename: row.filename,
    mimeType: row.mime_type,
    fileSize: row.file_size,
    version: row.version,
    isActive: row.is_active,
    status: row.status,
    summary: row.summary,
    pageCount: row.page_count,
    chunkCount: Number(row.chunk_count ?? 0),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

async function unlinkFilesSafely(paths: string[]): Promise<number> {
  let deleted = 0;
  for (const filePath of paths) {
    if (!filePath) continue;
    try {
      await fs.unlink(filePath);
      deleted++;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        console.warn(`Failed to unlink file ${filePath}:`, err);
      }
    }
  }
  return deleted;
}

function formatPgVector(vector: number[] | null): string | null {
  if (!vector) return null;
  return `[${vector.join(',')}]`;
}

export interface IngestDocumentInput {
  userId: string;
  filename: string;
  mimeType: string;
  fileSize: number;
  storagePath: string;
  replaceDocumentId?: string;
}

/**
 * Parses, chunks, embeds, and atomically activates a new document version.
 * Any superseded version in the same group or with the same filename is marked
 * inactive and stripped of chunks and disk files so stale answers cannot leak.
 */
export async function ingestDocument(input: IngestDocumentInput): Promise<DocumentDto> {
  let parsed;
  let chunks;
  let embeddings: Array<number[] | null>;
  let summary: string;

  try {
    parsed = await parseDocumentFile(input.storagePath, input.filename);
    chunks = chunkPages(parsed.pages);
    if (chunks.length === 0) {
      throw new DocumentError('Document produced no indexable text chunks', 400);
    }
    embeddings = await generateEmbeddings(chunks.map((c) => c.content));
    summary = buildExtractiveSummary(input.filename, parsed);
  } catch (err) {
    await unlinkFilesSafely([input.storagePath]);
    if (err instanceof DocumentError) throw err;
    throw new DocumentError(
      err instanceof Error ? err.message : 'Failed to parse uploaded document',
      400
    );
  }

  const supersededPaths: string[] = [];

  const createdDoc = await withTransaction(async (client) => {
    let documentGroupId: string = crypto.randomUUID();
    let nextVersion = 1;

    if (input.replaceDocumentId) {
      const targetRes = await client.query<{
        id: string;
        document_group_id: string;
      }>(
        `SELECT id, document_group_id
         FROM documents
         WHERE id = $1 AND user_id = $2`,
        [input.replaceDocumentId, input.userId]
      );

      if (targetRes.rows.length === 0) {
        throw new DocumentError('Target document to replace was not found', 404);
      }

      documentGroupId = targetRes.rows[0].document_group_id;
    } else {
      const sameNameRes = await client.query<{ document_group_id: string }>(
        `SELECT document_group_id
         FROM documents
         WHERE user_id = $1 AND filename = $2
         ORDER BY version DESC
         LIMIT 1`,
        [input.userId, input.filename]
      );

      if (sameNameRes.rows.length > 0) {
        documentGroupId = sameNameRes.rows[0].document_group_id;
      }
    }

    const versionRes = await client.query<{ max_version: number | null }>(
      `SELECT MAX(version) AS max_version
       FROM documents
       WHERE user_id = $1 AND document_group_id = $2`,
      [input.userId, documentGroupId]
    );
    nextVersion = (versionRes.rows[0]?.max_version ?? 0) + 1;

    // Deactivate any prior active version in this group or sharing this filename
    const supersededRes = await client.query<{ id: string; storage_path: string }>(
      `UPDATE documents
       SET is_active = FALSE, updated_at = NOW()
       WHERE user_id = $1
         AND is_active = TRUE
         AND (document_group_id = $2 OR filename = $3)
       RETURNING id, storage_path`,
      [input.userId, documentGroupId, input.filename]
    );

    for (const row of supersededRes.rows) {
      supersededPaths.push(row.storage_path);
      await client.query(
        `DELETE FROM document_chunks
         WHERE document_id = $1 AND user_id = $2`,
        [row.id, input.userId]
      );
    }

    const insertDocRes = await client.query<DocumentRow>(
      `INSERT INTO documents (
         user_id, document_group_id, filename, mime_type, file_size,
         storage_path, version, is_active, status, summary, page_count
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, 'ready', $8, $9)
       RETURNING *`,
      [
        input.userId,
        documentGroupId,
        input.filename,
        input.mimeType,
        input.fileSize,
        input.storagePath,
        nextVersion,
        summary,
        parsed.pageCount,
      ]
    );

    const docRow = insertDocRes.rows[0];

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const vectorLiteral = formatPgVector(embeddings[i] ?? null);
      await client.query(
        `INSERT INTO document_chunks (
           document_id, user_id, page_number, chunk_index, content, embedding, metadata
         )
         VALUES ($1, $2, $3, $4, $5, $6::vector, $7::jsonb)`,
        [
          docRow.id,
          input.userId,
          chunk.pageNumber,
          chunk.chunkIndex,
          chunk.content,
          vectorLiteral,
          JSON.stringify(chunk.metadata),
        ]
      );
    }

    return toDocumentDto({ ...docRow, chunk_count: chunks.length });
  });

  await unlinkFilesSafely(supersededPaths);

  return createdDoc;
}

export async function listDocuments(userId: string): Promise<DocumentDto[]> {
  const result = await query<DocumentRow>(
    `SELECT d.*, COUNT(c.id)::int AS chunk_count
     FROM documents d
     LEFT JOIN document_chunks c ON c.document_id = d.id AND c.user_id = d.user_id
     WHERE d.user_id = $1 AND d.is_active = TRUE
     GROUP BY d.id
     ORDER BY d.updated_at DESC, d.created_at DESC`,
    [userId]
  );

  return result.rows.map(toDocumentDto);
}

export async function getDocumentDetail(
  userId: string,
  documentId: string
): Promise<DocumentDetailDto | null> {
  const docRes = await query<DocumentRow>(
    `SELECT d.*, COUNT(c.id)::int AS chunk_count
     FROM documents d
     LEFT JOIN document_chunks c ON c.document_id = d.id AND c.user_id = d.user_id
     WHERE d.id = $1 AND d.user_id = $2
     GROUP BY d.id`,
    [documentId, userId]
  );

  if (docRes.rows.length === 0) {
    return null;
  }

  const doc = docRes.rows[0];

  const [versionsRes, chunksRes] = await Promise.all([
    query<{
      id: string;
      filename: string;
      version: number;
      is_active: boolean;
      created_at: Date;
    }>(
      `SELECT id, filename, version, is_active, created_at
       FROM documents
       WHERE document_group_id = $1 AND user_id = $2
       ORDER BY version DESC`,
      [doc.document_group_id, userId]
    ),
    query<{
      id: string;
      page_number: number;
      chunk_index: number;
      content: string;
      metadata: { hasTable?: boolean };
    }>(
      `SELECT id, page_number, chunk_index, content, metadata
       FROM document_chunks
       WHERE document_id = $1 AND user_id = $2
       ORDER BY page_number ASC, chunk_index ASC
       LIMIT 25`,
      [doc.id, userId]
    ),
  ]);

  return {
    ...toDocumentDto(doc),
    versions: versionsRes.rows.map((v) => ({
      id: v.id,
      filename: v.filename,
      version: v.version,
      isActive: v.is_active,
      createdAt: v.created_at.toISOString(),
    })),
    chunks: chunksRes.rows.map((c) => ({
      id: c.id,
      pageNumber: c.page_number,
      chunkIndex: c.chunk_index,
      content: c.content,
      hasTable: Boolean(c.metadata?.hasTable),
    })),
  };
}

/**
 * Permanently deletes a document group (all versions, chunks/embeddings via CASCADE,
 * and raw uploaded files on disk) for the authenticated owner.
 */
export async function deleteDocumentHard(
  userId: string,
  documentId: string
): Promise<{ deletedId: string; deletedVersionsCount: number; deletedFilesCount: number } | null> {
  const result = await withTransaction(async (client) => {
    const targetRes = await client.query<{ id: string; document_group_id: string }>(
      `SELECT id, document_group_id
       FROM documents
       WHERE id = $1 AND user_id = $2`,
      [documentId, userId]
    );

    if (targetRes.rows.length === 0) {
      return null;
    }

    const groupId = targetRes.rows[0].document_group_id;
    const deletedRes = await client.query<{ id: string; storage_path: string }>(
      `DELETE FROM documents
       WHERE document_group_id = $1 AND user_id = $2
       RETURNING id, storage_path`,
      [groupId, userId]
    );

    return {
      deletedVersionsCount: deletedRes.rows.length,
      filePaths: deletedRes.rows.map((r) => r.storage_path),
    };
  });

  if (!result) {
    return null;
  }

  const deletedFilesCount = await unlinkFilesSafely(result.filePaths);

  return {
    deletedId: documentId,
    deletedVersionsCount: result.deletedVersionsCount,
    deletedFilesCount,
  };
}
