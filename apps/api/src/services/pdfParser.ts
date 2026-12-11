import fs from 'fs/promises';
import path from 'path';
import { pathToFileURL } from 'url';

export interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ExtractedPage {
  pageNumber: number;
  text: string;
  tableCount: number;
}

export interface ParsedDocument {
  pages: ExtractedPage[];
  pageCount: number;
  tableCount: number;
}

interface TextCell {
  x: number;
  endX: number;
  text: string;
}

interface VisualRow {
  y: number;
  cells: TextCell[];
}

const Y_ROW_TOLERANCE = 3.5;
const COLUMN_ALIGN_TOLERANCE = 18;

export function sanitizeText(input: string): string {
  return input.replace(/\u0000/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/**
 * Groups positioned PDF text spans into horizontal visual rows and splits cells
 * wherever horizontal whitespace exceeds typical inter-word kerning.
 */
export function clusterRows(items: PositionedTextItem[]): VisualRow[] {
  const cleaned = items
    .map((it) => ({ ...it, str: sanitizeText(it.str) }))
    .filter((it) => it.str.trim().length > 0);

  if (cleaned.length === 0) return [];

  // PDF coordinates start from bottom-left: higher Y means higher on the page.
  cleaned.sort((a, b) => b.y - a.y || a.x - b.x);

  const rawRows: PositionedTextItem[][] = [];
  for (const item of cleaned) {
    const lastRow = rawRows[rawRows.length - 1];
    if (!lastRow || Math.abs(lastRow[0].y - item.y) > Y_ROW_TOLERANCE) {
      rawRows.push([item]);
    } else {
      lastRow.push(item);
    }
  }

  return rawRows.map((rowItems) => {
    rowItems.sort((a, b) => a.x - b.x);
    const cells: TextCell[] = [];

    for (const item of rowItems) {
      const itemText = item.str.trim();
      const itemWidth = Math.max(item.width, itemText.length * 4);
      const prev = cells[cells.length - 1];

      if (!prev) {
        cells.push({ x: item.x, endX: item.x + itemWidth, text: itemText });
        continue;
      }

      const gap = item.x - prev.endX;
      const columnGapThreshold = Math.max(12, (item.height || 10) * 1.25);

      if (gap <= columnGapThreshold) {
        const spacer = gap > 1.5 ? ' ' : '';
        prev.text = `${prev.text}${spacer}${itemText}`.replace(/\s+/g, ' ').trim();
        prev.endX = Math.max(prev.endX, item.x + itemWidth);
      } else {
        cells.push({ x: item.x, endX: item.x + itemWidth, text: itemText });
      }
    }

    return {
      y: rowItems[0].y,
      cells,
    };
  });
}

function escapeMarkdownCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function formatTableBlock(rows: VisualRow[]): string {
  // Collect column x-anchors across the table block so sparse cells map cleanly.
  const anchors: number[] = [];
  for (const row of rows) {
    for (const cell of row.cells) {
      const existing = anchors.find((anchor) => Math.abs(anchor - cell.x) <= COLUMN_ALIGN_TOLERANCE);
      if (existing === undefined) {
        anchors.push(cell.x);
      }
    }
  }
  anchors.sort((a, b) => a - b);

  const colCount = Math.max(anchors.length, 2);
  const grid: string[][] = rows.map((row) => {
    const line = Array.from({ length: colCount }, () => '');
    for (const cell of row.cells) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < anchors.length; i++) {
        const dist = Math.abs(anchors[i] - cell.x);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      line[bestIdx] = line[bestIdx]
        ? `${line[bestIdx]} ${escapeMarkdownCell(cell.text)}`
        : escapeMarkdownCell(cell.text);
    }
    return line;
  });

  const header = `| ${grid[0].join(' | ')} |`;
  const separator = `| ${grid[0].map(() => '---').join(' | ')} |`;
  const body = grid.slice(1).map((r) => `| ${r.join(' | ')} |`);

  return [header, separator, ...body].join('\n');
}

/**
 * Reconstructs page text while detecting multi-column table blocks and formatting
 * them as Markdown tables so row/column relationships survive chunking.
 */
export function reconstructPageFromItems(items: PositionedTextItem[]): {
  text: string;
  tableCount: number;
} {
  const rows = clusterRows(items);
  if (rows.length === 0) {
    return { text: '', tableCount: 0 };
  }

  const blocks: string[] = [];
  let tableCount = 0;
  let i = 0;

  while (i < rows.length) {
    if (rows[i].cells.length >= 2) {
      const tableRows: VisualRow[] = [rows[i]];
      let j = i + 1;

      while (j < rows.length) {
        const prevY = rows[j - 1].y;
        const currY = rows[j].y;
        const verticalGap = prevY - currY;

        // Allow occasional single-cell continuation/note row only if tightly spaced and followed by another multi-cell row.
        const isMultiCell = rows[j].cells.length >= 2;
        const nextIsMultiCell = j + 1 < rows.length && rows[j + 1].cells.length >= 2;
        if (verticalGap <= 36 && (isMultiCell || nextIsMultiCell)) {
          tableRows.push(rows[j]);
          j++;
        } else {
          break;
        }
      }

      if (tableRows.length >= 2) {
        blocks.push(formatTableBlock(tableRows));
        tableCount += 1;
        i = j;
        continue;
      }
    }

    const lineText = rows[i].cells.map((c) => c.text).join(' ');
    blocks.push(lineText);
    i++;
  }

  return {
    text: blocks.join('\n\n').trim(),
    tableCount,
  };
}

function parseCsvToMarkdown(rawCsv: string): { text: string; tableCount: number } {
  const lines = sanitizeText(rawCsv)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return { text: '', tableCount: 0 };
  }

  const rows = lines.map((line) => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        cells.push(escapeMarkdownCell(current));
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(escapeMarkdownCell(current));
    return cells;
  });

  const colCount = Math.max(...rows.map((r) => r.length), 1);
  const normalized = rows.map((r) => [
    ...r,
    ...Array.from({ length: Math.max(0, colCount - r.length) }, () => ''),
  ]);

  if (normalized.length === 1) {
    return { text: normalized[0].join(' | '), tableCount: 0 };
  }

  const header = `| ${normalized[0].join(' | ')} |`;
  const separator = `| ${normalized[0].map(() => '---').join(' | ')} |`;
  const body = normalized.slice(1).map((r) => `| ${r.join(' | ')} |`);

  return { text: [header, separator, ...body].join('\n'), tableCount: 1 };
}

async function parsePdfFile(filePath: string): Promise<ParsedDocument> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const workerPath = require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;

  const buffer = await fs.readFile(filePath);
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    verbosity: 0,
  });

  const pdfDoc = await loadingTask.promise;
  const pages: ExtractedPage[] = [];
  let totalTables = 0;

  try {
    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const textContent = await page.getTextContent();

      const items: PositionedTextItem[] = [];
      for (const rawItem of textContent.items) {
        if (!('str' in rawItem) || !('transform' in rawItem)) continue;
        const transform = rawItem.transform as number[];
        items.push({
          str: rawItem.str,
          x: transform[4] ?? 0,
          y: transform[5] ?? 0,
          width: rawItem.width ?? 0,
          height: rawItem.height ?? Math.abs(transform[3] ?? 10),
        });
      }

      const { text, tableCount } = reconstructPageFromItems(items);
      totalTables += tableCount;

      if (text.length > 0) {
        pages.push({
          pageNumber: pageNum,
          text,
          tableCount,
        });
      }
    }
  } finally {
    await loadingTask.destroy();
  }

  return {
    pages,
    pageCount: pdfDoc.numPages,
    tableCount: totalTables,
  };
}

export async function parseDocumentFile(
  filePath: string,
  originalFilename: string
): Promise<ParsedDocument> {
  const ext = path.extname(originalFilename).toLowerCase();

  if (ext === '.pdf') {
    const parsed = await parsePdfFile(filePath);
    if (parsed.pages.length === 0) {
      throw new Error(
        'No extractable text found in PDF. Scanned image-only PDFs require OCR before upload.'
      );
    }
    return parsed;
  }

  const raw = await fs.readFile(filePath, 'utf-8');
  if (ext === '.csv') {
    const { text, tableCount } = parseCsvToMarkdown(raw);
    if (!text) throw new Error('Uploaded CSV file is empty');
    return {
      pages: [{ pageNumber: 1, text, tableCount }],
      pageCount: 1,
      tableCount,
    };
  }

  if (ext === '.txt' || ext === '.md') {
    const cleaned = sanitizeText(raw).trim();
    if (!cleaned) throw new Error('Uploaded text file is empty');
    return {
      pages: [{ pageNumber: 1, text: cleaned, tableCount: 0 }],
      pageCount: 1,
      tableCount: 0,
    };
  }

  throw new Error(`Unsupported file extension: ${ext}`);
}
