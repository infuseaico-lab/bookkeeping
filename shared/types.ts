import type { DiscountType } from './calc';

export type PaymentTerms = 'due_on_receipt' | 'net_15' | 'net_30' | 'net_60' | 'custom';
export type InvoiceStatus = 'draft' | 'sent' | 'viewed' | 'partial' | 'paid' | 'void';
export type DisplayStatus = InvoiceStatus | 'overdue';
/** Appearance preference; 'system' follows the device setting. */
export type ThemePreference = 'light' | 'dark' | 'system';
export type PaymentMethod = 'cash' | 'check' | 'bank_transfer' | 'credit_card' | 'zelle' | 'other';

export interface Address {
  country: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  zip: string;
}

export interface Account extends Address {
  id: string;
  owner_id: string;
  business_name: string;
  email: string;
  phone: string;
  tax_id: string;
  logo_url: string | null;
  currency: string;
  date_format: string;
  invoice_prefix: string;
  next_invoice_number: number;
  default_payment_terms: Exclude<PaymentTerms, 'custom'>;
  default_notes: string;
  default_terms: string;
  stripe_enabled: boolean;
  theme: ThemePreference;
  /** Sender display name on emails; blank uses the business name */
  email_from_name: string;
  /** Where client replies go; blank uses the business email */
  email_reply_to: string;
  /** BCC the business email on every invoice email */
  email_copy_me: boolean;
  /** Default email wording; blank uses the built-in text */
  email_invoice_subject: string;
  email_invoice_message: string;
  email_reminder_subject: string;
  email_reminder_message: string;
}

export interface InvoiceEmail {
  id: string;
  invoice_id: string;
  kind: 'invoice' | 'reminder';
  to_emails: string[];
  cc_emails: string[];
  subject: string;
  created_at: string;
}

export interface TaxRate {
  id: string;
  name: string;
  rate: number;
  /** Optional registration number shown with the tax, e.g. a GST/VAT number */
  number: string;
}

export interface Client extends Address {
  id: string;
  account_id: string;
  first_name: string;
  last_name: string;
  company_name: string;
  email: string;
  phone: string;
  business_phone: string;
  mobile_phone: string;
  notes: string;
  archived: boolean;
  created_at: string;
}

export interface ClientSummary extends Client {
  display_name: string;
  total_invoiced_cents: number;
  total_paid_cents: number;
  outstanding_cents: number;
  invoice_count: number;
}

export interface Invoice {
  id: string;
  account_id: string;
  client_id: string;
  invoice_number: string;
  issue_date: string;
  due_date: string;
  payment_terms: PaymentTerms;
  po_number: string;
  discount_type: DiscountType;
  discount_percent: number;
  discount_fixed_cents: number;
  notes: string;
  terms: string;
  /** Partial payment requested up front. */
  deposit_type: 'none' | 'percent' | 'fixed';
  deposit_percent: number;
  deposit_fixed_cents: number;
  deposit_cents: number;
  /** Client may choose how much to pay online. */
  allow_partial_payments: boolean;
  subtotal_cents: number;
  discount_cents: number;
  tax_cents: number;
  total_cents: number;
  amount_paid_cents: number;
  balance_cents: number;
  status: InvoiceStatus;
  public_token: string;
  sent_at: string | null;
  viewed_at: string | null;
  voided_at: string | null;
  created_at: string;
}

export interface InvoiceListRow extends Invoice {
  display_status: DisplayStatus;
  client_name: string;
  client_company: string | null;
  client_contact: string;
  client_email: string;
}

export interface InvoiceItem {
  id?: string;
  position: number;
  /** Item name, e.g. "Dedicated Server Hosting" */
  name: string;
  /** Optional detail under the name, e.g. "August 2026 to August 2027" */
  description: string;
  quantity: number;
  rate_cents: number;
  tax_rate_id: string | null;
  tax_name: string;
  tax_rate: number;
  tax_number: string;
  /** Optional second tax, calculated separately */
  tax2_rate_id: string | null;
  tax2_name: string;
  tax2_rate: number;
  tax2_number: string;
  line_total_cents: number;
  tax_cents: number;
  tax2_cents: number;
}

export interface Payment {
  id: string;
  invoice_id: string;
  client_id: string;
  payment_date: string;
  amount_cents: number;
  method: PaymentMethod;
  reference: string;
  notes: string;
  stripe_session_id: string | null;
  created_at: string;
}

export interface PaymentListRow extends Payment {
  invoice_number: string;
  client_name: string;
}

/** Shape returned by the get_public_invoice RPC. */
export interface InvoiceDocumentData {
  invoice: Invoice;
  display_status: DisplayStatus;
  items: InvoiceItem[];
  payments: { payment_date: string; amount_cents: number; method: PaymentMethod }[];
  client: Pick<Client, 'first_name' | 'last_name' | 'company_name' | 'email'> & Address;
  business: Pick<
    Account,
    'business_name' | 'email' | 'phone' | 'tax_id' | 'logo_url' | 'currency' | 'date_format' | 'stripe_enabled'
  > &
    Address;
}

/** A saved item (product or service) offered in the invoice item picker. */
export interface SavedItem {
  id: string;
  name: string;
  description: string;
  rate_cents: number;
  tax_rate_id: string | null;
  tax2_rate_id: string | null;
}

export interface Expense {
  id: string;
  import_id: string | null;
  expense_date: string;
  description: string;
  merchant: string;
  amount_cents: number;
  category: string;
  notes: string;
  fingerprint: string | null;
  created_at: string;
}

/** One uploaded bank statement. */
export interface ExpenseImport {
  id: string;
  file_name: string;
  bank: string;
  account_last4: string;
  period_start: string | null;
  period_end: string | null;
  transaction_count: number;
  total_cents: number;
  created_at: string;
}
