import { PDFParse } from 'pdf-parse';

/**
 * A CarFax report is around 4k tokens of text. This cap is a guard against a
 * pathological PDF, not a normal-case limit.
 */
const MAX_CHARS = 120_000;

/** Plain text out of a PDF buffer. Throws if the PDF cannot be parsed. */
export async function extractPdfText(buf: Buffer): Promise<string> {
  const parser = new PDFParse({ data: new Uint8Array(buf) });
  try {
    const { text } = await parser.getText();
    return text ?? '';
  } finally {
    // pdf.js holds a worker open per document.
    await parser.destroy();
  }
}

/** Collapse the whitespace a PDF extractor leaves behind, and cap the length. */
export function normalise(raw: string): string {
  const text = raw
    .replace(/\r\n?/g, '\n')
    // PDF extractors emit NUL and other C0 controls; a Postgres text column
    // rejects 0x00 outright, which would throw away a good extraction.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.length > MAX_CHARS
    ? `${text.slice(0, MAX_CHARS)}\n\n[truncated at ${MAX_CHARS.toLocaleString()} characters]`
    : text;
}
