import type { Account, InvoiceListRow } from './types';
import { DEFAULT_TEMPLATES, fillTemplate, type TemplateVars } from '../../shared/email';
import { amountDueNow } from '../../shared/calc';
import { callFunction } from './invoiceActions';

export type EmailKind = 'invoice' | 'reminder';
type Fmt = { money: (c: number) => string; date: (d: string | null | undefined) => string };

export function emailVars(inv: InvoiceListRow, account: Account, fmt: Fmt): TemplateVars {
  return {
    contact_name: inv.client_contact || inv.client_name,
    client_name: inv.client_name,
    invoice_number: inv.invoice_number,
    amount_due: fmt.money(Number(inv.balance_cents)),
    due_date: fmt.date(inv.due_date),
    business_name: account.business_name || 'us',
  };
}

/** The subject and message pre-filled for an invoice or reminder email, from the account's wording. */
export function defaultEmail(kind: EmailKind, inv: InvoiceListRow, account: Account, fmt: Fmt): { subject: string; message: string } {
  const vars = emailVars(inv, account, fmt);
  const subject = fillTemplate((kind === 'invoice' ? account.email_invoice_subject : account.email_reminder_subject) || DEFAULT_TEMPLATES[`${kind}_subject`], vars);
  let message = fillTemplate((kind === 'invoice' ? account.email_invoice_message : account.email_reminder_message) || DEFAULT_TEMPLATES[`${kind}_message`], vars);
  const depositLeft = Math.max(0, Number(inv.deposit_cents ?? 0) - Number(inv.amount_paid_cents));
  if (depositLeft > 0) {
    const due = fmt.money(amountDueNow(Number(inv.balance_cents), Number(inv.deposit_cents ?? 0), Number(inv.amount_paid_cents)));
    const paras = message.split('\n\n');
    const i = paras.length > 1 ? 1 : 0;
    paras[i] = `${paras[i]} A deposit of ${due} is due now.`;
    message = paras.join('\n\n');
  }
  return { subject, message };
}

/** A reminder only makes sense for an invoice the client has, with money still owed. */
export const canRemind = (inv: InvoiceListRow) => inv.status !== 'void' && inv.status !== 'draft' && Number(inv.balance_cents) > 0;

export interface SendEmailInput {
  invoice_id: string;
  kind: EmailKind;
  to: string[];
  cc?: string[];
  subject: string;
  message: string;
  attach_pdf?: boolean;
  plain_text?: boolean;
}
export const sendInvoiceEmail = (input: SendEmailInput) => callFunction<{ ok: true }>('send-invoice', input);

export interface EmailStatus {
  configured: boolean;
  provider: 'smtp' | 'resend' | 'demo' | null;
  from_address: string;
}
let statusCache: Promise<EmailStatus> | null = null;
/** Whether the server has a mailbox set up (cached for the session; failures are not cached). */
export function getEmailStatus(refresh = false): Promise<EmailStatus> {
  if (!statusCache || refresh) {
    statusCache = callFunction<EmailStatus>('email-settings', { action: 'status' });
    statusCache.catch(() => (statusCache = null));
  }
  return statusCache;
}
