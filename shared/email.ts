/** Email templates for invoices and reminders, with {placeholders} filled from the invoice. */

export const PLACEHOLDERS = ['contact_name', 'client_name', 'invoice_number', 'amount_due', 'due_date', 'business_name'] as const;
export type TemplateVars = Record<(typeof PLACEHOLDERS)[number], string>;

export const DEFAULT_TEMPLATES = {
  invoice_subject: 'Invoice {invoice_number} from {business_name}',
  invoice_message:
    'Hi {contact_name},\n\nHere is invoice {invoice_number} for {amount_due}, due {due_date}. You can view, download and pay it using the link below. A PDF copy is attached.\n\nThank you for your business!\n{business_name}',
  reminder_subject: 'Reminder: invoice {invoice_number} from {business_name}',
  reminder_message:
    'Hi {contact_name},\n\nA friendly reminder that {amount_due} on invoice {invoice_number} was due {due_date}. You can view and pay it using the link below.\n\nIf you have already paid, thank you, and please ignore this message.\n\n{business_name}',
};

/** Replace {name} with its value; unknown placeholders are left as typed. */
export function fillTemplate(template: string, vars: Partial<TemplateVars>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars && vars[k as keyof TemplateVars] !== undefined ? String(vars[k as keyof TemplateVars]) : m));
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** "a@b.com, c@d.com; e@f.com" -> list, with any invalid entries reported. */
export function parseEmailList(input: string): { emails: string[]; invalid: string[] } {
  const parts = input.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
  return { emails: [...new Set(parts.filter((p) => EMAIL_RE.test(p)).map((p) => p.toLowerCase()))], invalid: parts.filter((p) => !EMAIL_RE.test(p)) };
}
