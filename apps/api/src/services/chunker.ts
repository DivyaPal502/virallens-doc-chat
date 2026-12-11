import { ExtractedPage } from './pdfParser';

export interface DocumentChunkInput {
  pageNumber: number;
  chunkIndex: number;
  content: string;
  metadata: {
    hasTable: boolean;
    charCount: number;
  };
}

const DEFAULT_MAX_CHARS = 1200;
const DEFAULT_OVERLAP_CHARS = 150;

function isMarkdownTableBlock(block: string): boolean {
  const lines = block.trim().split('\n');
  return (
    lines.length >= 2 &&
    lines[0].trim().startsWith('|') &&
    /^\|[\s\-|:]+\|$/.test(lines[1].trim())
  );
}

function splitLargeTable(tableBlock: string, maxChars: number): string[] {
  const lines = tableBlock.trim().split('\n');
  if (lines.length <= 3 || tableBlock.length <= maxChars) {
    return [tableBlock.trim()];
  }

  const headerPrefix = `${lines[0]}\n${lines[1]}`;
  const bodyRows = lines.slice(2);
  const chunks: string[] = [];
  let currentRows: string[] = [];
  let currentLength = headerPrefix.length;

  for (const row of bodyRows) {
    const nextLength = currentLength + 1 + row.length;
    if (currentRows.length > 0 && nextLength > maxChars) {
      chunks.push([headerPrefix, ...currentRows].join('\n'));
      currentRows = [row];
      currentLength = headerPrefix.length + 1 + row.length;
    } else {
      currentRows.push(row);
      currentLength = nextLength;
    }
  }

  if (currentRows.length > 0) {
    chunks.push([headerPrefix, ...currentRows].join('\n'));
  }

  return chunks;
}

function splitLargeProseBlock(block: string, maxChars: number, overlapChars: number): string[] {
  const trimmed = block.trim();
  if (trimmed.length <= maxChars) {
    return [trimmed];
  }

  const chunks: string[] = [];
  let start = 0;

  while (start < trimmed.length) {
    let end = Math.min(start + maxChars, trimmed.length);
    if (end < trimmed.length) {
      const lastBreak = Math.max(
        trimmed.lastIndexOf('. ', end),
        trimmed.lastIndexOf('\n', end),
        trimmed.lastIndexOf(' ', end)
      );
      if (lastBreak > start + Math.floor(maxChars * 0.5)) {
        end = lastBreak + 1;
      }
    }

    const slice = trimmed.slice(start, end).trim();
    if (slice.length > 0) {
      chunks.push(slice);
    }

    if (end >= trimmed.length) break;
    start = Math.max(end - overlapChars, start + 1);
  }

  return chunks;
}

/**
 * Chunks extracted pages while preserving Markdown table integrity and repeating
 * column headers whenever a large table must span multiple chunks.
 */
export function chunkPages(
  pages: ExtractedPage[],
  maxChars = DEFAULT_MAX_CHARS,
  overlapChars = DEFAULT_OVERLAP_CHARS
): DocumentChunkInput[] {
  const chunks: DocumentChunkInput[] = [];
  let chunkIndex = 0;

  for (const page of pages) {
    const blocks = page.text
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter((b) => b.length > 0);

    let buffer = '';
    let bufferHasTable = false;

    const flushBuffer = () => {
      const content = buffer.trim();
      if (!content) return;
      chunks.push({
        pageNumber: page.pageNumber,
        chunkIndex: chunkIndex++,
        content,
        metadata: {
          hasTable: bufferHasTable,
          charCount: content.length,
        },
      });
      buffer = '';
      bufferHasTable = false;
    };

    for (const block of blocks) {
      const blockIsTable = isMarkdownTableBlock(block);

      if (block.length > maxChars) {
        flushBuffer();
        const subChunks = blockIsTable
          ? splitLargeTable(block, maxChars)
          : splitLargeProseBlock(block, maxChars, overlapChars);

        for (const sub of subChunks) {
          chunks.push({
            pageNumber: page.pageNumber,
            chunkIndex: chunkIndex++,
            content: sub,
            metadata: {
              hasTable: blockIsTable,
              charCount: sub.length,
            },
          });
        }
        continue;
      }

      const candidate = buffer ? `${buffer}\n\n${block}` : block;
      if (candidate.length > maxChars) {
        const previousTail =
          !bufferHasTable && !blockIsTable && buffer.length > overlapChars
            ? buffer.slice(-overlapChars).trim()
            : '';

        flushBuffer();
        buffer = previousTail ? `${previousTail}\n\n${block}` : block;
        bufferHasTable = blockIsTable;

        // If overlap + new block exceeded maxChars, fall back to just the new block.
        if (buffer.length > maxChars) {
          buffer = block;
        }
      } else {
        buffer = candidate;
        bufferHasTable = bufferHasTable || blockIsTable;
      }
    }

    flushBuffer();
  }

  return chunks;
}
