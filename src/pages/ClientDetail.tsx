import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import { formatAddress } from '../lib/status';
import type { ClientSummary, InvoiceListRow, PaymentListRow } from '../lib/types';
import { useFormat } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import ClientFormModal from '../components/ClientFormModal';
import { InvoiceTable, PaymentTable } from '../components/InvoiceTable';
import { Button, ButtonLink, Card, CardHeader, EmptyState, Icon, PageHeader, PageLoader } from '../components/ui';

export default function ClientDetailPage() {
  const { id } = useParams<{ id: string }>();
  const fmt = useFormat();
  const { toast, confirm } = useUI();
  const navigate = useNavigate();
  const [client, setClient] = useState<ClientSummary | null>(null);
  const [invoices, setInvoices] = useState<InvoiceListRow[]>([]);
  const [payments, setPayments] = useState<PaymentListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    const [c, inv, pay] = await Promise.all([
      supabase.from('client_summary').select('*').eq('id', id!).maybeSingle(),
      supabase.from('invoice_list').select('*').eq('client_id', id!).order('issue_date', { ascending: false }).order('created_at', { ascending: false }),
      supabase.from('payment_list').select('*').eq('client_id', id!).order('payment_date', { ascending: false }),
    ]);
    if (c.error) toast(friendlyError(c.error), 'error');
    setClient((c.data as ClientSummary) ?? null);
    setInvoices((inv.data as InvoiceListRow[]) ?? []);
    setPayments((pay.data as PaymentListRow[]) ?? []);
    setLoading(false);
  }, [id, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <PageLoader />;
  if (!client) return <EmptyState title="Client not found" action={<ButtonLink to="/clients">Back to clients</ButtonLink>} />;

  const toggleArchive = async () => {
    const archiving = !client.archived;
    if (archiving) {
      const ok = await confirm({
        title: 'Archive client?',
        message: 'Archived clients are hidden from your client list and pickers. Their invoices and payments are kept. You can unarchive at any time.',
        confirmLabel: 'Archive',
      });
      if (!ok) return;
    }
    const { error } = await supabase.from('clients').update({ archived: archiving }).eq('id', client.id);
    if (error) return toast(friendlyError(error), 'error');
    toast(archiving ? 'Client archived' : 'Client restored');
    void load();
  };

  const remove = async () => {
    if (client.invoice_count > 0) {
      const ok = await confirm({
        title: 'This client has invoices',
        message: `${client.display_name} has ${client.invoice_count} invoice${client.invoice_count === 1 ? '' : 's'}, so it can't be deleted. Archive it instead to hide it while keeping its history.`,
        confirmLabel: client.archived ? 'OK' : 'Archive instead',
      });
      if (ok && !client.archived) {
        const { error } = await supabase.from('clients').update({ archived: true }).eq('id', client.id);
        if (error) return toast(friendlyError(error), 'error');
        toast('Client archived');
        void load();
      }
      return;
    }
    const ok = await confirm({
      title: 'Delete client?',
      message: `This permanently deletes ${client.display_name}. This cannot be undone.`,
      confirmLabel: 'Delete client',
      danger: true,
    });
    if (!ok) return;
    const { error } = await supabase.from('clients').delete().eq('id', client.id);
    if (error) return toast(friendlyError(error), 'error');
    toast('Client deleted');
    navigate('/clients');
  };

  const address = formatAddress(client);
  const contact = `${client.first_name} ${client.last_name}`.trim();

  return (
    <>
      <PageHeader
        back={{ to: '/clients', label: 'Clients' }}
        title={
          <span className="flex items-center gap-2">
            {client.display_name}
            {client.archived && <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">Archived</span>}
          </span>
        }
        subtitle={client.company_name && contact ? contact : undefined}
        actions={
          <>
            <Button variant="secondary" onClick={() => setEditing(true)}>
              <Icon name="edit" className="h-4 w-4" /> Edit
            </Button>
            <Button variant="secondary" onClick={toggleArchive}>
              <Icon name="archive" className="h-4 w-4" /> {client.archived ? 'Unarchive' : 'Archive'}
            </Button>
            <Button variant="secondary" onClick={remove} className="text-rose-600">
              <Icon name="trash" className="h-4 w-4" /> Delete
            </Button>
            {!client.archived && (
              <ButtonLink to={`/invoices/new?client=${client.id}`}>
                <Icon name="plus" className="h-4 w-4" /> New invoice
              </ButtonLink>
            )}
          </>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Total invoiced" value={fmt.money(client.total_invoiced_cents)} />
        <Stat label="Total paid" value={fmt.money(client.total_paid_cents)} tone="green" />
        <Stat label="Balance due" value={fmt.money(client.outstanding_cents)} tone={client.outstanding_cents > 0 ? 'amber' : undefined} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Contact" />
          <dl className="space-y-3 px-5 py-4 text-sm">
            <Info label="Contact" value={contact} />
            <Info label="Email" value={client.email ? <a href={`mailto:${client.email}`} className="text-brand-600 hover:underline">{client.email}</a> : ''} />
            <Info label="Phone" value={client.phone} />
            <Info label="Business phone" value={client.business_phone} />
            <Info label="Mobile phone" value={client.mobile_phone} />
            <Info label="Address" value={address.length ? address.map((l) => <div key={l}>{l}</div>) : ''} />
            <Info label="Notes" value={client.notes ? <span className="whitespace-pre-wrap">{client.notes}</span> : ''} />
          </dl>
        </Card>
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader title="Invoices" />
            {invoices.length ? <InvoiceTable rows={invoices} showClient={false} /> : <EmptyState title="No invoices yet" />}
          </Card>
          <Card>
            <CardHeader title="Payments" />
            {payments.length ? <PaymentTable rows={payments} showClient={false} /> : <EmptyState title="No payments yet" />}
          </Card>
        </div>
      </div>

      <ClientFormModal
        open={editing}
        client={client}
        onClose={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          toast('Client updated');
          void load();
        }}
      />
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'green' | 'amber' }) {
  return (
    <Card className="px-5 py-4">
      <p className="text-[13px] font-medium text-slate-500">{label}</p>
      <p className={`figure-condensed mt-1.5 text-[30px] font-semibold leading-none ${tone === 'green' ? 'text-emerald-700' : tone === 'amber' ? 'text-amber-700' : 'text-ink-900'}`}>{value}</p>
    </Card>
  );
}

function Info({ label, value }: { label: string; value: ReactNode }) {
  if (!value) return null;
  return (
    <div>
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-slate-800">{value}</dd>
    </div>
  );
}
