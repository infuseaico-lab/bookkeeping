import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { InvoiceListRow } from '../lib/types';
import { publicInvoiceUrl } from '../lib/invoiceActions';
import { defaultEmail, getEmailStatus, sendInvoiceEmail, type EmailKind, type EmailStatus } from '../lib/invoiceEmail';
import { parseEmailList } from '../../shared/email';
import { useAccount, useFormat } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import { IS_DEMO } from '../lib/demo';
import { Button, FormError, Icon, Input, Modal, Textarea } from './ui';

export default function SendInvoiceModal({
  open,
  invoice,
  kind = 'invoice',
  onClose,
  onSent,
}: {
  open: boolean;
  invoice: InvoiceListRow;
  kind?: EmailKind;
  onClose: () => void;
  onSent: () => void;
}) {
  const account = useAccount();
  const fmt = useFormat();
  const { toast } = useUI();
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [showCc, setShowCc] = useState(false);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [attachPdf, setAttachPdf] = useState(true);
  const [plainText, setPlainText] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<EmailStatus | 'error' | null>(null);

  useEffect(() => {
    if (!open) return;
    const d = defaultEmail(kind, invoice, account, fmt);
    setTo(invoice.client_email ?? '');
    setCc('');
    setShowCc(false);
    setSubject(d.subject);
    setMessage(d.message);
    setAttachPdf(true);
    setPlainText(false);
    setErrors({});
    setFormError(null);
    getEmailStatus()
      .then(setStatus)
      .catch(() => setStatus('error'));
  }, [open, kind, invoice, account, fmt]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const toList = parseEmailList(to);
    const ccList = parseEmailList(cc);
    const errs: Record<string, string> = {};
    if (toList.invalid.length) errs.to = `Not a valid email address: ${toList.invalid.join(', ')}`;
    else if (!toList.emails.length) errs.to = 'Enter the client’s email address.';
    if (ccList.invalid.length) errs.cc = `Not a valid email address: ${ccList.invalid.join(', ')}`;
    if (toList.emails.length + ccList.emails.length > 10) errs.to = 'Send to 10 addresses or fewer.';
    if (!subject.trim()) errs.subject = 'Enter a subject.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSending(true);
    setFormError(null);
    try {
      await sendInvoiceEmail({ invoice_id: invoice.id, kind, to: toList.emails, cc: ccList.emails, subject: subject.trim(), message, attach_pdf: attachPdf, plain_text: plainText });
      const what = kind === 'reminder' ? 'Reminder' : 'Invoice';
      toast(IS_DEMO ? `Demo: ${what.toLowerCase()} email logged, nothing was actually sent.` : `${what} sent to ${toList.emails.join(', ')}`, IS_DEMO ? 'info' : 'success');
      onSent();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const notConfigured = status && status !== 'error' && !status.configured;
  const copyTo = account.email_copy_me && account.email ? account.email : null;

  return (
    <Modal open={open} onClose={onClose} title={kind === 'reminder' ? `Send a reminder for ${invoice.invoice_number}` : `Email ${invoice.invoice_number}`} size="lg">
      <form onSubmit={submit} noValidate className="space-y-4">
        {notConfigured && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <p className="font-medium">Email isn’t set up yet</p>
            <p className="mt-0.5">
              Connect your mailbox (Gmail, Outlook, Zoho…) first.{' '}
              <Link to="/settings#email" className="font-medium underline underline-offset-2" onClick={onClose}>
                See Settings → Email
              </Link>
            </p>
          </div>
        )}
        <FormError message={formError} />
        <div>
          <Input label="To" required value={to} onChange={(e) => setTo(e.target.value)} error={errors.to} hint={showCc ? undefined : 'Separate several addresses with commas.'} />
          {!showCc && (
            <button type="button" onClick={() => setShowCc(true)} className="mt-1 text-xs font-medium text-brand-600 hover:underline">
              + Add CC
            </button>
          )}
        </div>
        {showCc && <Input label="CC" value={cc} onChange={(e) => setCc(e.target.value)} error={errors.cc} placeholder="accounts@client.com" autoFocus />}
        <Input label="Subject" required value={subject} onChange={(e) => setSubject(e.target.value)} error={errors.subject} />
        <Textarea label="Message" rows={8} value={message} onChange={(e) => setMessage(e.target.value)} />
        <div className="space-y-2 rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-600">
          <label className="flex items-center gap-2.5">
            <input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500" checked={attachPdf} onChange={(e) => setAttachPdf(e.target.checked)} />
            Attach the invoice as a PDF
          </label>
          <label className="flex items-start gap-2.5">
            <input type="checkbox" className="mt-0.5" checked={plainText} onChange={(e) => setPlainText(e.target.checked)} />
            <span>
              Send as plain text (no formatting)
              <span className="block text-xs text-slate-500">Can help emails from a new domain get past spam filters.</span>
            </span>
          </label>
          <p className="flex items-start gap-2.5">
            <Icon name="link" className="mt-0.5 h-4 w-4 flex-none text-slate-400" />
            <span>
              Includes a “View invoice{account.stripe_enabled ? ' & pay' : ''}” button linking to <span className="break-all font-mono text-xs">{publicInvoiceUrl(invoice.public_token)}</span>
            </span>
          </p>
          {copyTo && (
            <p className="flex items-center gap-2.5">
              <Icon name="mail" className="h-4 w-4 flex-none text-slate-400" /> A copy goes to {copyTo}
            </p>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={sending}>
            <Icon name={kind === 'reminder' ? 'bell' : 'send'} className="h-4 w-4" /> {kind === 'reminder' ? 'Send reminder' : 'Send invoice'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
