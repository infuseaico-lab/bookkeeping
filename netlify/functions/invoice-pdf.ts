import { HttpError, handler } from './_lib/env';
import { callerClient, loadInvoiceDocument } from './_lib/supabase';
import { renderInvoicePdf } from './_lib/pdf';

/**
 * GET /.netlify/functions/invoice-pdf?token=<public_token>
 * Anyone with the link can download a sent invoice. The signed-in owner
 * (Authorization: Bearer <supabase jwt>) can also download drafts.
 */
export default handler(async (req) => {
  if (req.method !== 'GET') throw new HttpError(405, 'Method not allowed');
  const token = new URL(req.url).searchParams.get('token') ?? '';
  const doc = await loadInvoiceDocument(callerClient(req), token);
  const bytes = await renderInvoicePdf(doc);
  const filename = `${doc.invoice.invoice_number.replace(/[^\w.-]+/g, '_')}.pdf`;
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
    },
  });
});
