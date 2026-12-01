import { parseCsv } from '../../shared/import/parse';
import { parseStatementCsv, parseStatementLines, type ParsedStatement } from '../../shared/expenses/statement';
import { pdfToLines, type PdfJsLike } from '../../shared/expenses/pdfLines';

/**
 * Read a bank statement in the browser. The file never leaves the device: PDFs are read with
 * pdf.js (loaded only when needed), CSVs as text.
 */
export async function readStatement(file: File): Promise<ParsedStatement> {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!isPdf) return parseStatementCsv(parseCsv(await file.text()));

  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.mjs')]);
  // Run pdf.js's worker code on the main thread (no separate worker file to host).
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
  const lines = await pdfToLines(pdfjs as unknown as PdfJsLike, new Uint8Array(await file.arrayBuffer()));
  return parseStatementLines(lines);
}
