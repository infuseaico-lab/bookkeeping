import { useEffect, useState, type FormEvent } from 'react';
import type { InvoiceListRow } from '../lib/types';
import { callFunction, publicInvoiceUrl } from '../lib/invoiceActions';
import { useAccount, useFormat } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import { IS_DEMO } from '../lib/demo';
import { Button, FormError, Input, Modal, Textarea } from './ui';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function SendInvoiceModal({ open, invoice, onClose, onSent }: { open: boolean; invoice: InvoiceListRow; onClose: () => void; onSent: () => void }) {
  const account = useAccount();
  const fmt = useFormat();
  const { toast } = useUI();
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!open) return;
    const biz = account.business_name || 'us';
    const depositLeft = Math.max(0, Number(invoice.deposit_cents ?? 0) - Number(invoice.amount_paid_cents));
    setTo(invoice.client_email ?? '');
    setSubject(`Invoice ${invoice.invoice_number} from ${biz}`);
    setMessage(
      `Hi ${invoice.client_contact || invoice.client_name},\n\nHere is invoice ${invoice.invoice_number} for ${fmt.money(invoice.balance_cents)}, due ${fmt.date(invoice.due_date)}.${
        depositLeft > 0 ? ` A deposit of ${fmt.money(depositLeft)} is due now.` : ''
      } You can view and download it using the link below; a PDF copy is attached.\n\nThank you for your business!\n${account.business_name}`,
    );
    setErrors({});
    setFormError(null);
  }, [open, invoice, account.business_name, fmt]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const recipients = to.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
    const errs: Record<string, string> = {};
    if (!recipients.length) errs.to = 'Enter the client’s email address.';
    else if (recipients.some((r) => !EMAIL_RE.test(r))) errs.to = 'One or more email addresses are invalid.';
    if (!subject.trim()) errs.subject = 'Enter a subject.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSending(true);
    setFormError(null);
    try {
      await callFunction('send-invoice', { invoice_id: invoice.id, to: recipients, subject: subject.trim(), message });
      toast(IS_DEMO ? 'Demo: no email was sent. The invoice is now marked as sent.' : `Invoice sent to ${recipients.join(', ')}`, IS_DEMO ? 'info' : 'success');
      onSent();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={`Send ${invoice.invoice_number}`}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <FormError message={formError} />
        <Input label="To" required value={to} onChange={(e) => setTo(e.target.value)} error={errors.to} hint="Separate multiple addresses with commas." />
        <Input label="Subject" required value={subject} onChange={(e) => setSubject(e.target.value)} error={errors.subject} />
        <Textarea label="Message" rows={7} value={message} onChange={(e) => setMessage(e.target.value)} />
        <p className="text-xs text-slate-500">
          The email includes a link to <span className="break-all font-mono">{publicInvoiceUrl(invoice.public_token)}</span> and the invoice PDF.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={sending}>
            Send invoice
          </Button>
        </div>
      </form>
    </Modal>
  );
}
