import type { InvoiceDocumentData } from '../../../shared/types';
import { HttpError } from './env';
import type { Db } from './db';

/** The invoice as the client sees it (business, client, lines, payments), by its public token. */
export async function loadInvoiceDocument(db: Db, token: string): Promise<InvoiceDocumentData> {
  if (!/^[a-f0-9]{32,128}$/i.test(token)) throw new HttpError(404, 'Invoice not found.');
  const r = await db.query('select public.get_public_invoice($1)::text as doc', [token]);
  const text = r.rows[0]?.doc as string | null;
  if (!text) throw new HttpError(404, 'Invoice not found.');
  return JSON.parse(text) as InvoiceDocumentData;
}
