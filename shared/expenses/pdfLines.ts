/**
 * Turn a PDF's text into lines in reading order. pdf.js gives positioned text fragments;
 * fragments on the same baseline are joined left to right. Works in the browser and in Node
 * (the caller passes in the pdf.js module so each side can load its own build).
 */

interface TextItemLike {
  str: string;
  transform: number[];
  width?: number;
}

export interface PdfJsLike {
  getDocument(src: { data: Uint8Array; isEvalSupported?: boolean; useSystemFonts?: boolean }): {
    promise: Promise<{ numPages: number; getPage(n: number): Promise<{ getTextContent(): Promise<{ items: unknown[] }> }> }>;
  };
}

export async function pdfToLines(pdfjs: PdfJsLike, data: Uint8Array): Promise<string[]> {
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: true }).promise;
  const out: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const { items } = await page.getTextContent();
    const frags = (items as TextItemLike[]).filter((i) => typeof i.str === 'string' && i.str.trim() !== '');
    // Group by baseline (y), allowing a little jitter between fragments of one line.
    const rows: { y: number; parts: { x: number; s: string; w: number }[] }[] = [];
    for (const f of frags) {
      const x = f.transform[4];
      const y = f.transform[5];
      let row = rows.find((r) => Math.abs(r.y - y) < 2.5);
      if (!row) {
        row = { y, parts: [] };
        rows.push(row);
      }
      row.parts.push({ x, s: f.str, w: f.width ?? 0 });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      r.parts.sort((a, b) => a.x - b.x);
      let line = '';
      let end = -Infinity;
      for (const p of r.parts) {
        // A visible gap between fragments becomes a space.
        if (line && p.x - end > 1) line += ' ';
        line += p.s;
        end = p.x + p.w;
      }
      out.push(line.replace(/\s+/g, ' ').trim());
    }
  }
  return out;
}
