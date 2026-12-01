import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type PDFImage } from 'pdf-lib';
import { readOwnLogo } from './storage';
import type { InvoiceDocumentData } from '../../../shared/types';
import { formatDate, formatMoney, methodLabel } from '../../../shared/format';
import { amountDueNow, taxSummary } from '../../../shared/calc';

const PAGE_W = 612; // US Letter
const PAGE_H = 792;
const M = 50;
const INK = rgb(0.06, 0.09, 0.16);
const MUTED = rgb(0.39, 0.45, 0.55);
const LINE = rgb(0.89, 0.91, 0.94);
const BRAND = rgb(0.12, 0.35, 0.84);

// Characters the standard (WinAnsi) PDF fonts can draw beyond Latin-1.
const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');

function safe(s: string): string {
  let out = '';
  for (const ch of s ?? '') {
    const c = ch.codePointAt(0)!;
    if (ch === '\t') out += '  ';
    else if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || WIN_ANSI_EXTRA.has(ch)) out += ch;
    else if (c === 0x202f || c === 0x2009) out += ' ';
    else out += '?';
  }
  return out;
}

function money(cents: number, currency: string): string {
  const s = formatMoney(Number(cents), currency);
  if (!safe(s).includes('?')) return s;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay: 'code' }).format(Number(cents) / 100);
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const para of safe(text).split(/\r?\n/)) {
    if (!para) {
      lines.push('');
      continue;
    }
    let line = '';
    for (const word of para.split(/ +/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      // Hard-break words longer than the column.
      let w = word;
      while (font.widthOfTextAtSize(w, size) > width && w.length > 1) {
        let i = w.length - 1;
        while (i > 1 && font.widthOfTextAtSize(w.slice(0, i), size) > width) i--;
        lines.push(w.slice(0, i));
        w = w.slice(i);
      }
      line = w;
    }
    lines.push(line);
  }
  return lines;
}

async function fetchLogo(pdf: PDFDocument, url: string | null): Promise<PDFImage | null> {
  if (!url) return null;
  try {
    let bytes = await readOwnLogo(url);
    if (!bytes) {
      const res = await fetch(url, { signal: AbortSignal.timeout(2500) });
      if (!res.ok) return null;
      bytes = new Uint8Array(await res.arrayBuffer());
    }
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
    const isJpg = bytes[0] === 0xff && bytes[1] === 0xd8;
    if (isPng) return await pdf.embedPng(bytes);
    if (isJpg) return await pdf.embedJpg(bytes);
  } catch (e) {
    console.warn('Logo could not be embedded', e);
  }
  return null;
}

function addressLines(a: { address_line1?: string; address_line2?: string; city?: string; state?: string; zip?: string; country?: string }): string[] {
  const cityLine = [a.city, [a.state, a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return [a.address_line1, a.address_line2, cityLine, a.country].filter((x): x is string => Boolean(x && x.trim()));
}

export async function renderInvoicePdf(data: InvoiceDocumentData): Promise<Uint8Array> {
  const { invoice: inv, items, business: biz, client, payments } = data;
  const cur = biz.currency;
  const fmtDate = (d: string) => formatDate(d, biz.date_format);

  const pdf = await PDFDocument.create();
  pdf.setTitle(`Invoice ${inv.invoice_number}`);
  pdf.setAuthor(biz.business_name || 'SuiteBooks');
  pdf.setCreator('SuiteBooks');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo = await fetchLogo(pdf, biz.logo_url);

  let page: PDFPage = pdf.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - M;

  const text = (s: string, x: number, yy: number, o: { size?: number; f?: PDFFont; color?: ReturnType<typeof rgb>; align?: 'left' | 'right' } = {}) => {
    const size = o.size ?? 9.5;
    const f = o.f ?? font;
    const str = safe(s);
    const dx = o.align === 'right' ? f.widthOfTextAtSize(str, size) : 0;
    page.drawText(str, { x: x - dx, y: yy, size, font: f, color: o.color ?? INK });
  };
  const hr = (yy: number, thickness = 0.75, color = LINE) =>
    page.drawLine({ start: { x: M, y: yy }, end: { x: PAGE_W - M, y: yy }, thickness, color });

  // ---- Header: business (left), title (right) ----
  let leftY = y;
  if (logo) {
    const scale = Math.min(160 / logo.width, 56 / logo.height, 1);
    const w = logo.width * scale;
    const h = logo.height * scale;
    page.drawImage(logo, { x: M, y: leftY - h, width: w, height: h });
    leftY -= h + 12;
  }
  text(biz.business_name || '', M, leftY - 10, { size: 12, f: bold });
  leftY -= 26;
  for (const l of [...addressLines(biz), biz.phone, biz.email].filter(Boolean)) {
    text(l, M, leftY, { color: MUTED });
    leftY -= 13;
  }

  const R = PAGE_W - M;
  text('INVOICE', R, y - 20, { size: 24, f: bold, color: BRAND, align: 'right' });
  text(inv.invoice_number, R, y - 40, { size: 11, f: bold, align: 'right' });
  if (data.display_status === 'void') text('VOID', R, y - 58, { size: 11, f: bold, color: rgb(0.8, 0.1, 0.2), align: 'right' });
  else if (data.display_status === 'paid') text('PAID', R, y - 58, { size: 11, f: bold, color: rgb(0.02, 0.5, 0.3), align: 'right' });

  y = Math.min(leftY, y - 70) - 12;
  hr(y);
  y -= 22;

  // ---- Bill to / dates / amount due ----
  const top = y;
  text('BILLED TO', M, y, { size: 7.5, f: bold, color: MUTED });
  y -= 14;
  const clientName = client.company_name?.trim() || `${client.first_name} ${client.last_name}`.trim();
  const contact = `${client.first_name} ${client.last_name}`.trim();
  text(clientName, M, y, { f: bold });
  y -= 13;
  for (const l of [client.company_name && contact ? contact : '', ...addressLines(client), client.email].filter(Boolean)) {
    text(l, M, y);
    y -= 13;
  }

  let my = top;
  const mx = 260;
  const meta: [string, string][] = [
    ['ISSUE DATE', fmtDate(inv.issue_date)],
    ['DUE DATE', fmtDate(inv.due_date)],
  ];
  if (inv.po_number) meta.push(['PO / REFERENCE', inv.po_number]);
  for (const [k, v] of meta) {
    text(k, mx, my, { size: 7.5, f: bold, color: MUTED });
    text(v, mx, my - 13);
    my -= 32;
  }

  const isVoid = inv.status === 'void';
  const deposit = Number(inv.deposit_cents ?? 0);
  const depositLeft = isVoid ? 0 : Math.max(0, deposit - Number(inv.amount_paid_cents));
  const dueNow = isVoid ? 0 : amountDueNow(Number(inv.balance_cents), deposit, Number(inv.amount_paid_cents));
  text(depositLeft > 0 ? 'DEPOSIT DUE NOW' : 'AMOUNT DUE', R, top, { size: 7.5, f: bold, color: MUTED, align: 'right' });
  text(money(dueNow, cur), R, top - 22, { size: 18, f: bold, align: 'right' });
  if (depositLeft > 0) text(`of ${money(inv.balance_cents, cur)} balance`, R, top - 36, { size: 8.5, color: MUTED, align: 'right' });

  y = Math.min(y, my) - 16;

  // ---- Line items ----
  const hasTax = items.some((i) => Number(i.tax_rate) > 0 || Number(i.tax2_rate ?? 0) > 0);
  const cols = { desc: M, qty: hasTax ? 330 : 380, rate: hasTax ? 400 : 460, tax: 470, amt: R };
  const descWidth = cols.qty - 50 - M;

  const tableHeader = () => {
    page.drawRectangle({ x: M, y: y - 6, width: PAGE_W - 2 * M, height: 20, color: rgb(0.96, 0.97, 0.98) });
    text('DESCRIPTION', cols.desc + 6, y, { size: 7.5, f: bold, color: MUTED });
    text('QTY', cols.qty, y, { size: 7.5, f: bold, color: MUTED, align: 'right' });
    text('RATE', cols.rate, y, { size: 7.5, f: bold, color: MUTED, align: 'right' });
    if (hasTax) text('TAX', cols.tax + 30, y, { size: 7.5, f: bold, color: MUTED, align: 'right' });
    text('AMOUNT', cols.amt - 6, y, { size: 7.5, f: bold, color: MUTED, align: 'right' });
    y -= 22;
  };
  const newPage = () => {
    page = pdf.addPage([PAGE_W, PAGE_H]);
    y = PAGE_H - M;
    text(`${inv.invoice_number} (continued)`, M, y, { size: 8.5, color: MUTED });
    y -= 24;
  };

  tableHeader();
  for (const it of items) {
    // Item name in bold, description underneath in grey.
    const nameLines = wrap(it.name || it.description || '', bold, 9.5, descWidth);
    const descLines = it.name && it.description ? wrap(it.description, font, 8.5, descWidth) : [];
    const h = Math.max(1, nameLines.length) * 12.5 + descLines.length * 11 + 8;
    if (y - h < M + 40) {
      newPage();
      tableHeader();
    }
    nameLines.forEach((l, i) => text(l, cols.desc + 6, y - i * 12.5, { f: bold }));
    descLines.forEach((l, i) => text(l, cols.desc + 6, y - nameLines.length * 12.5 - i * 11 + 1, { size: 8.5, color: MUTED }));
    text(String(Number(it.quantity)), cols.qty, y, { align: 'right' });
    text(money(it.rate_cents, cur), cols.rate, y, { align: 'right' });
    if (hasTax) {
      const rates = [it.tax_rate, it.tax2_rate ?? 0].filter((r) => Number(r) > 0).map((r) => `${Number(r)}%`);
      text(rates.length ? rates.join(' + ') : '-', cols.tax + 30, y, { align: 'right', color: MUTED });
    }
    text(money(it.line_total_cents, cur), cols.amt - 6, y, { align: 'right' });
    y -= h;
    hr(y + 8);
  }

  // ---- Totals ----
  const totals: [string, string, boolean][] = [['Subtotal', money(inv.subtotal_cents, cur), false]];
  if (Number(inv.discount_cents) > 0)
    totals.push([inv.discount_type === 'percent' ? `Discount (${Number(inv.discount_percent)}%)` : 'Discount', `-${money(inv.discount_cents, cur)}`, false]);
  for (const t of taxSummary(items, items.map((i) => Number(i.tax_cents)), items.map((i) => Number(i.tax2_cents ?? 0)))) {
    totals.push([`${t.name} (${t.rate}%)${t.number ? ` No. ${t.number}` : ''}`, money(t.cents, cur), false]);
  }
  totals.push(['Total', money(inv.total_cents, cur), true]);
  if (deposit > 0)
    totals.push([`Deposit requested${inv.deposit_type === 'percent' ? ` (${Number(inv.deposit_percent)}%)` : ''}${depositLeft === 0 ? ', paid' : ''}`, money(deposit, cur), false]);
  if (Number(inv.amount_paid_cents) > 0) totals.push(['Amount paid', `-${money(inv.amount_paid_cents, cur)}`, false]);
  totals.push(['Balance due', money(inv.status === 'void' ? 0 : inv.balance_cents, cur), true]);

  if (y - totals.length * 18 < M + 20) newPage();
  y -= 8;
  for (const [label, value, strong] of totals) {
    text(label, 330, y, { f: strong ? bold : font, color: strong ? INK : MUTED });
    text(value, R - 6, y, { f: strong ? bold : font, align: 'right' });
    y -= 18;
  }

  // ---- Payments, notes, terms ----
  const block = (title: string, body: string[]) => {
    if (!body.length) return;
    if (y - 30 < M) newPage();
    y -= 12;
    text(title, M, y, { size: 7.5, f: bold, color: MUTED });
    y -= 14;
    for (const l of body) {
      if (y < M) newPage();
      text(l, M, y);
      y -= 12.5;
    }
  };
  if (payments.length) {
    block(
      'PAYMENTS RECEIVED',
      payments.map((p) => `${fmtDate(p.payment_date)}  ·  ${methodLabel(p.method)}  ·  ${money(p.amount_cents, cur)}`),
    );
  }
  if (inv.notes) block('NOTES', wrap(inv.notes, font, 9.5, PAGE_W - 2 * M));
  if (inv.terms) block('TERMS', wrap(inv.terms, font, 9.5, PAGE_W - 2 * M));

  return pdf.save();
}
