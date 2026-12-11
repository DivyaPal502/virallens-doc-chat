import { env } from '../config/env';
import { ParsedDocument } from './pdfParser';

const EMBEDDING_DIMENSION = 1536;
let loggedMissingKey = false;

async function embedWithOpenAI(texts: string[]): Promise<number[][]> {
  const results: number[][] = [];
  const batchSize = 64;

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const response = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.OPENAI_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: env.OPENAI_EMBEDDING_MODEL,
        input: batch,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`OpenAI embeddings failed (${response.status}): ${errorText}`);
    }

    const payload = (await response.json()) as {
      data: Array<{ index: number; embedding: number[] }>;
    };

    const sorted = [...payload.data].sort((a, b) => a.index - b.index);
    for (const item of sorted) {
      results.push(item.embedding);
    }
  }

  return results;
}

async function embedWithGemini(texts: string[]): Promise<number[][]> {
  const results: number[][] = [];
  const batchSize = 50;
  const model = env.GEMINI_EMBEDDING_MODEL;

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents?key=${env.GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: batch.map((text) => ({
            model: `models/${model}`,
            content: { parts: [{ text }] },
            outputDimensionality: EMBEDDING_DIMENSION,
          })),
        }),
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Gemini embeddings failed (${response.status}): ${errorText}`);
    }

    const payload = (await response.json()) as {
      embeddings: Array<{ values: number[] }>;
    };

    for (const item of payload.embeddings) {
      results.push(item.values);
    }
  }

  return results;
}

/**
 * Generates 1536-dim embeddings when an OpenAI or Gemini API key is configured.
 * Returns null vectors when running without an LLM key so local FTS ingestion still works.
 */
export async function generateEmbeddings(texts: string[]): Promise<Array<number[] | null>> {
  if (texts.length === 0) return [];

  if (env.OPENAI_API_KEY) {
    return embedWithOpenAI(texts);
  }

  if (env.GEMINI_API_KEY) {
    return embedWithGemini(texts);
  }

  if (!loggedMissingKey) {
    console.warn(
      'No OPENAI_API_KEY or GEMINI_API_KEY set — storing chunks with PostgreSQL full-text vectors only.'
    );
    loggedMissingKey = true;
  }

  return texts.map(() => null);
}

/**
 * Produces a concise preview summary for unfamiliar documents uploaded by users.
 */
export function buildExtractiveSummary(filename: string, parsed: ParsedDocument): string {
  const firstPage = parsed.pages[0]?.text ?? '';
  const cleanPreview = firstPage
    .replace(/\|/g, ' ')
    .replace(/-{3,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);

  const tableNote =
    parsed.tableCount > 0
      ? `${parsed.tableCount} structured table${parsed.tableCount === 1 ? '' : 's'} detected`
      : 'text document';

  const prefix = `${parsed.pageCount} page${parsed.pageCount === 1 ? '' : 's'} (${tableNote})`;
  return cleanPreview
    ? `${prefix} — ${cleanPreview}${firstPage.length > 280 ? '...' : ''}`
    : `${filename}: ${prefix}`;
}
