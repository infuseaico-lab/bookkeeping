import { useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import type { Client } from '../lib/types';
import { Button, FormError, Input, Modal, Textarea } from './ui';

type ClientFields = Omit<Client, 'id' | 'account_id' | 'created_at' | 'archived'>;

const EMPTY: ClientFields = {
  first_name: '',
  last_name: '',
  company_name: '',
  email: '',
  phone: '',
  business_phone: '',
  mobile_phone: '',
  country: '',
  address_line1: '',
  address_line2: '',
  city: '',
  state: '',
  zip: '',
  notes: '',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[0-9+().\-\s xext]{5,}$/i;

export default function ClientFormModal({
  open,
  client,
  onClose,
  onSaved,
}: {
  open: boolean;
  client?: Client | null;
  onClose: () => void;
  onSaved: (client: Client) => void;
}) {
  const [form, setForm] = useState<ClientFields>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<keyof ClientFields, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (client) {
      const { id: _id, account_id: _a, created_at: _c, archived: _ar, ...rest } = client;
      setForm({ ...EMPTY, ...pick(rest) });
    } else {
      setForm(EMPTY);
    }
    setErrors({});
    setFormError(null);
  }, [open, client]);

  const set = (k: keyof ClientFields) => (e: { target: { value: string } }) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    if (errors[k]) setErrors((x) => ({ ...x, [k]: undefined }));
  };

  const validate = () => {
    const errs: typeof errors = {};
    if (!form.first_name.trim() && !form.last_name.trim() && !form.company_name.trim()) {
      errs.company_name = 'Enter a company name or a contact name.';
    }
    if (form.email.trim() && !EMAIL_RE.test(form.email.trim())) errs.email = 'Enter a valid email address.';
    for (const k of ['phone', 'business_phone', 'mobile_phone'] as const) {
      if (form[k].trim() && !PHONE_RE.test(form[k].trim())) errs[k] = 'Enter a valid phone number.';
    }
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    setSaving(true);
    setFormError(null);
    const payload = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]));
    const query = client
      ? supabase.from('clients').update(payload).eq('id', client.id).select().single()
      : supabase.from('clients').insert(payload).select().single();
    const { data, error } = await query;
    setSaving(false);
    if (error) return setFormError(friendlyError(error));
    onSaved(data as Client);
  };

  return (
    <Modal open={open} onClose={onClose} title={client ? 'Edit client' : 'New client'} size="lg">
      <form onSubmit={submit} noValidate className="space-y-5">
        <FormError message={formError} />
        <section className="grid gap-4 sm:grid-cols-2">
          <Input label="First name" value={form.first_name} onChange={set('first_name')} error={errors.first_name} autoFocus />
          <Input label="Last name" value={form.last_name} onChange={set('last_name')} error={errors.last_name} />
          <Input label="Company name" value={form.company_name} onChange={set('company_name')} error={errors.company_name} wrapperClassName="sm:col-span-2" />
          <Input label="Email" type="email" value={form.email} onChange={set('email')} error={errors.email} hint="Invoices are emailed to this address." wrapperClassName="sm:col-span-2" />
          <Input label="Phone" type="tel" value={form.phone} onChange={set('phone')} error={errors.phone} />
          <Input label="Business phone" type="tel" value={form.business_phone} onChange={set('business_phone')} error={errors.business_phone} />
          <Input label="Mobile phone" type="tel" value={form.mobile_phone} onChange={set('mobile_phone')} error={errors.mobile_phone} />
        </section>
        <section>
          <h3 className="mb-3 text-sm font-semibold text-slate-900">Address</h3>
          <div className="grid gap-4 sm:grid-cols-6">
            <Input label="Country" value={form.country} onChange={set('country')} wrapperClassName="sm:col-span-6" />
            <Input label="Address line 1" value={form.address_line1} onChange={set('address_line1')} wrapperClassName="sm:col-span-6" />
            <Input label="Address line 2" value={form.address_line2} onChange={set('address_line2')} wrapperClassName="sm:col-span-6" />
            <Input label="City" value={form.city} onChange={set('city')} wrapperClassName="sm:col-span-3" />
            <Input label="State / Province" value={form.state} onChange={set('state')} wrapperClassName="sm:col-span-2" />
            <Input label="ZIP / Postal" value={form.zip} onChange={set('zip')} wrapperClassName="sm:col-span-1" />
          </div>
        </section>
        <Textarea label="Notes" value={form.notes} onChange={set('notes')} hint="Private. Never shown to the client." />
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            {client ? 'Save changes' : 'Create client'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function pick(c: Partial<Client>): Partial<ClientFields> {
  const out: Partial<ClientFields> = {};
  for (const k of Object.keys(EMPTY) as (keyof ClientFields)[]) {
    const v = c[k];
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}
