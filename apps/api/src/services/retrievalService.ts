import { query } from '../db/pool';
import { generateEmbeddings } from './embeddingService';

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  filename: string;
  version: number;
  pageNumber: number;
  chunkIndex: number;
  content: string;
  hasTable: boolean;
  score: number;
  vectorScore: number;
  lexicalScore: number;
}

interface RawChunkRow {
  chunk_id: string;
  document_id: string;
  filename: string;
  version: number;
  page_number: number;
  chunk_index: number;
  content: string;
  metadata: { hasTable?: boolean } | null;
  vector_score: number | null;
  fts_score: number | null;
}

const MAX_RETRIEVED_CHUNKS = 8;
const RRF_K = 60;
const MIN_VECTOR_SIMILARITY = 0.28;

function extractSearchTerms(question: string): string[] {
  const stopWords = new Set([
    'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'did', 'do', 'does',
    'for', 'from', 'how', 'in', 'is', 'it', 'me', 'my', 'of', 'on', 'or', 'our',
    'please', 'tell', 'that', 'the', 'their', 'this', 'to', 'was', 'what', 'when',
    'where', 'which', 'who', 'why', 'will', 'with', 'you', 'your',
  ]);

  const tokens = question
    .toLowerCase()
    .replace(/[^a-z0-9$.%-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^[.,]+|[.,]+$/g, ''))
    .filter((t) => t.length >= 2 && !stopWords.has(t));

  return [...new Set(tokens)];
}

/**
 * Computes deterministic lexical term coverage so exact numbers, codes,
 * and table cells match reliably even when stemming or embeddings miss.
 */
export function computeLexicalOverlap(question: string, content: string): number {
  const terms = extractSearchTerms(question);
  if (terms.length === 0) return 0;

  const lower = content.toLowerCase();
  let matched = 0;
  for (const term of terms) {
    if (lower.includes(term)) {
      matched += 1;
    }
  }
  return matched / terms.length;
}

/**
 * Ranks candidate chunks using Reciprocal Rank Fusion over vector similarity
 * and lexical/FTS relevance, rejecting weak matches below threshold.
 */
export function rankHybridCandidates(
  question: string,
  candidates: Array<{
    chunkId: string;
    documentId: string;
    filename: string;
    version: number;
    pageNumber: number;
    chunkIndex: number;
    content: string;
    hasTable: boolean;
    vectorScore: number | null;
    ftsScore: number | null;
  }>,
  limit = MAX_RETRIEVED_CHUNKS
): RetrievedChunk[] {
  if (candidates.length === 0) return [];

  const enriched = candidates.map((c) => {
    const overlap = computeLexicalOverlap(question, c.content);
    const fts = Math.max(0, c.ftsScore ?? 0);
    const lexicalScore = Math.max(overlap, Math.min(1, fts));
    const vectorScore = c.vectorScore ?? 0;
    return {
      ...c,
      vectorScore,
      lexicalScore,
    };
  });

  // Filter out candidates that have neither meaningful semantic similarity nor lexical overlap
  const relevant = enriched.filter(
    (c) => c.vectorScore >= MIN_VECTOR_SIMILARITY || c.lexicalScore >= 0.2
  );

  if (relevant.length === 0) return [];

  const byVector = [...relevant]
    .filter((c) => c.vectorScore > 0)
    .sort((a, b) => b.vectorScore - a.vectorScore);

  const byLexical = [...relevant]
    .filter((c) => c.lexicalScore > 0)
    .sort((a, b) => b.lexicalScore - a.lexicalScore);

  const vectorRank = new Map<string, number>();
  byVector.forEach((c, idx) => vectorRank.set(c.chunkId, idx + 1));

  const lexicalRank = new Map<string, number>();
  byLexical.forEach((c, idx) => lexicalRank.set(c.chunkId, idx + 1));

  const scored: RetrievedChunk[] = relevant.map((c) => {
    const vRank = vectorRank.get(c.chunkId);
    const lRank = lexicalRank.get(c.chunkId);
    const rrf =
      (vRank ? 1 / (RRF_K + vRank) : 0) +
      (lRank ? 1 / (RRF_K + lRank) : 0) +
      c.vectorScore * 0.02 +
      c.lexicalScore * 0.02;

    return {
      ...c,
      score: Number(rrf.toFixed(6)),
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

/**
 * Retrieves top relevant chunks strictly scoped to the authenticated user's
 * active documents (`d.user_id = $1 AND d.is_active = TRUE`).
 */
export async function retrieveRelevantChunks(
  userId: string,
  question: string,
  documentIds?: string[]
): Promise<RetrievedChunk[]> {
  const trimmedQuestion = question.trim();
  if (!trimmedQuestion) return [];

  const [queryEmbedding] = await generateEmbeddings([trimmedQuestion]);
  const vectorLiteral = queryEmbedding ? `[${queryEmbedding.join(',')}]` : null;
  const hasDocFilter = Boolean(documentIds && documentIds.length > 0);
  const terms = extractSearchTerms(trimmedQuestion);
  const ilikePatterns = terms.slice(0, 6).map((t) => `%${t}%`);

  const params: unknown[] = [
    userId,
    trimmedQuestion,
    vectorLiteral,
    hasDocFilter ? documentIds : null,
    ilikePatterns.length > 0 ? ilikePatterns : ['%__no_match__%'],
  ];

  const sql = `
    SELECT
      c.id AS chunk_id,
      c.document_id,
      d.filename,
      d.version,
      c.page_number,
      c.chunk_index,
      c.content,
      c.metadata,
      CASE
        WHEN $3::vector IS NOT NULL AND c.embedding IS NOT NULL
        THEN 1 - (c.embedding <=> $3::vector)
        ELSE NULL
      END AS vector_score,
      ts_rank_cd(c.content_tsv, websearch_to_tsquery('english', $2)) AS fts_score
    FROM document_chunks c
    INNER JOIN documents d ON d.id = c.document_id
    WHERE c.user_id = $1
      AND d.user_id = $1
      AND d.is_active = TRUE
      AND d.status = 'ready'
      AND ($4::uuid[] IS NULL OR d.id = ANY($4::uuid[]))
      AND (
        ($3::vector IS NOT NULL AND c.embedding IS NOT NULL)
        OR c.content_tsv @@ websearch_to_tsquery('english', $2)
        OR c.content ILIKE ANY($5::text[])
      )
    ORDER BY
      COALESCE(
        CASE WHEN $3::vector IS NOT NULL AND c.embedding IS NOT NULL
             THEN 1 - (c.embedding <=> $3::vector)
             ELSE NULL
        END,
        0
      ) DESC,
      ts_rank_cd(c.content_tsv, websearch_to_tsquery('english', $2)) DESC
    LIMIT 32
  `;

  const res = await query<RawChunkRow>(sql, params);

  return rankHybridCandidates(
    trimmedQuestion,
    res.rows.map((r) => ({
      chunkId: r.chunk_id,
      documentId: r.document_id,
      filename: r.filename,
      version: r.version,
      pageNumber: r.page_number,
      chunkIndex: r.chunk_index,
      content: r.content,
      hasTable: Boolean(r.metadata?.hasTable),
      vectorScore: r.vector_score,
      ftsScore: r.fts_score,
    }))
  );
}
