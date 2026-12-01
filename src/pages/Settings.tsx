import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import { centsToInput, parseDecimal, parseMoney } from '../lib/money';
import type { Account, SavedItem, TaxRate } from '../lib/types';
import { CURRENCIES, DATE_FORMATS, PAYMENT_TERMS, formatDate, formatMoney } from '../../shared/format';
import { useAccount, useAuth, useFormat } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import { IS_DEMO } from '../lib/demo';
import { callFunction } from '../lib/invoiceActions';
import { getEmailStatus, type EmailStatus } from '../lib/invoiceEmail';
import { DEFAULT_TEMPLATES, PLACEHOLDERS } from '../../shared/email';
import { useAppTheme } from '../context/ThemeContext';
import type { ThemePreference } from '../lib/types';
import { Button, ButtonLink, Card, FormError, Icon, Input, PageHeader, Select, Textarea, cx } from '../components/ui';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function Section({ id, title, description, children }: { id?: string; title: string; description: string; children: ReactNode }) {
  return (
    <div id={id} className="scroll-mt-20 grid gap-4 border-b border-slate-200 py-8 first:pt-0 last:border-0 lg:grid-cols-[260px_1fr] lg:gap-8">
      <div>
        <h2 className="text-base font-semibold text-slate-900">{title}</h2>
        <p className="mt-1 text-sm text-slate-500">{description}</p>
      </div>
      <Card className="p-5 sm:p-6">{children}</Card>
    </div>
  );
}

export default function SettingsPage() {
  const [params] = useSearchParams();
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [hash]);
  return (
    <>
      <PageHeader title="Settings" />
      {params.get('welcome') && (
        <div className="mb-6 rounded-xl bg-brand-50 px-5 py-4 text-sm text-brand-900 ring-1 ring-brand-200">
          <strong>Welcome to SuiteBooks!</strong> Add your business details and logo below — they appear on every invoice you send.
        </div>
      )}
      <BusinessSection />
      <AppearanceSection />
      <PasswordSection />
      <InvoiceDefaultsSection />
      <EmailSection />
      <ItemsSection />
      <TaxRatesSection />
      <PreferencesSection />
      <OnlinePaymentsSection />
      <Section title="Import & export" description="Move clients, invoices and payments in from FreshBooks, or download them as CSV.">
        <p className="text-sm text-slate-600">
          Import the Clients, Invoices and Payments CSV files exported from FreshBooks; duplicates are flagged before anything is saved. Export downloads the same three lists from SuiteBooks.
        </p>
        <ButtonLink to="/import" variant="secondary" className="mt-4">
          Open import & export
        </ButtonLink>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------------------

function useAccountForm<K extends keyof Account>(keys: K[]) {
  const account = useAccount();
  const { refreshAccount } = useAuth();
  const { toast } = useUI();
  const pick = () => Object.fromEntries(keys.map((k) => [k, account[k]])) as Pick<Account, K>;
  const [form, setForm] = useState<Pick<Account, K>>(pick);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (patch: Partial<Account> = form) => {
    setSaving(true);
    setError(null);
    const { error: err } = await supabase.from('accounts').update(patch).eq('id', account.id);
    setSaving(false);
    if (err) {
      setError(friendlyError(err));
      return false;
    }
    await refreshAccount();
    toast('Settings saved');
    return true;
  };

  const bind = (k: K) => ({
    value: String(form[k] ?? ''),
    onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value })),
  });

  return { account, form, setForm, save, saving, error, bind };
}

function BusinessSection() {
  const { account, form, save, saving, error, bind } = useAccountForm([
    'business_name',
    'email',
    'phone',
    'tax_id',
    'country',
    'address_line1',
    'address_line2',
    'city',
    'state',
    'zip',
  ]);
  const { refreshAccount } = useAuth();
  const { toast } = useUI();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!form.business_name.trim()) errs.business_name = 'Enter your business name.';
    if (form.email.trim() && !EMAIL_RE.test(form.email.trim())) errs.email = 'Enter a valid email address.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    await save();
  };

  const uploadLogo = async (file: File) => {
    if (!['image/png', 'image/jpeg'].includes(file.type)) return toast('Logo must be a PNG or JPEG image.', 'error');
    if (file.size > 2 * 1024 * 1024) return toast('Logo must be smaller than 2 MB.', 'error');
    setUploading(true);
    if (IS_DEMO) {
      // No storage in the demo: keep the image inline.
      const dataUrl = await new Promise<string>((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result));
        r.onerror = rej;
        r.readAsDataURL(file);
      });
      await supabase.from('accounts').update({ logo_url: dataUrl }).eq('id', account.id);
      setUploading(false);
      await refreshAccount();
      return toast('Logo updated');
    }
    const path = `${account.id}/logo-${Date.now()}.${file.type === 'image/png' ? 'png' : 'jpg'}`;
    const { error: upErr } = await supabase.storage.from('logos').upload(path, file, { upsert: true, contentType: file.type });
    if (upErr) {
      setUploading(false);
      return toast(friendlyError(upErr), 'error');
    }
    const { data } = supabase.storage.from('logos').getPublicUrl(path);
    const old = account.logo_url;
    const { error: updErr } = await supabase.from('accounts').update({ logo_url: data.publicUrl }).eq('id', account.id);
    setUploading(false);
    if (updErr) return toast(friendlyError(updErr), 'error');
    await removeStoredLogo(old);
    await refreshAccount();
    toast('Logo updated');
  };

  const removeLogo = async () => {
    const old = account.logo_url;
    const { error: err } = await supabase.from('accounts').update({ logo_url: null }).eq('id', account.id);
    if (err) return toast(friendlyError(err), 'error');
    await removeStoredLogo(old);
    await refreshAccount();
    toast('Logo removed');
  };

  return (
    <Section title="Business profile" description="Shown at the top of your invoices and emails.">
      <div className="mb-6 flex items-center gap-4">
        <div className="flex h-20 w-32 items-center justify-center overflow-hidden rounded-lg bg-slate-50 ring-1 ring-slate-200">
          {account.logo_url ? <img src={account.logo_url} alt="Business logo" className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-slate-400">No logo</span>}
        </div>
        <div className="space-y-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm ring-1 ring-inset ring-slate-300 hover:bg-slate-50">
            {uploading ? 'Uploading…' : account.logo_url ? 'Replace logo' : 'Upload logo'}
            <input
              type="file"
              accept="image/png,image/jpeg"
              className="sr-only"
              disabled={uploading}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void uploadLogo(f);
                e.target.value = '';
              }}
            />
          </label>
          {account.logo_url && (
            <button onClick={removeLogo} className="block text-xs font-medium text-rose-600 hover:text-rose-700">
              Remove
            </button>
          )}
          <p className="text-xs text-slate-500">PNG or JPEG, up to 2 MB.</p>
        </div>
      </div>
      <form onSubmit={submit} noValidate className="space-y-4">
        <FormError message={error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Business name" required {...bind('business_name')} error={errors.business_name} wrapperClassName="sm:col-span-2" />
          <Input label="Email" type="email" {...bind('email')} error={errors.email} hint="Clients reply to this address." />
          <Input label="Phone" type="tel" {...bind('phone')} />
          <Input label="Tax ID" {...bind('tax_id')} hint="For your records; not printed on invoices. To print a GST or VAT number, add it to the tax under Taxes." wrapperClassName="sm:col-span-2" />
        </div>
        <div className="grid gap-4 sm:grid-cols-6">
          <Input label="Country" {...bind('country')} wrapperClassName="sm:col-span-6" />
          <Input label="Address line 1" {...bind('address_line1')} wrapperClassName="sm:col-span-6" />
          <Input label="Address line 2" {...bind('address_line2')} wrapperClassName="sm:col-span-6" />
          <Input label="City" {...bind('city')} wrapperClassName="sm:col-span-3" />
          <Input label="State / Province" {...bind('state')} wrapperClassName="sm:col-span-2" />
          <Input label="ZIP / Postal" {...bind('zip')} wrapperClassName="sm:col-span-1" />
        </div>
        <div className="flex justify-end">
          <Button type="submit" loading={saving}>
            Save profile
          </Button>
        </div>
      </form>
    </Section>
  );
}

async function removeStoredLogo(url: string | null) {
  if (!url) return;
  const marker = '/storage/v1/object/public/logos/';
  const i = url.indexOf(marker);
  if (i >= 0) await supabase.storage.from('logos').remove([decodeURIComponent(url.slice(i + marker.length))]);
}

const LIGHT_PREVIEW = { side: '#12142B', paper: '#F6F7FB', surface: '#FFFFFF', line: '#12142B', action: '#3D4BF0', bar: '#C5CAFF' };
const DARK_PREVIEW = { side: '#0F1221', paper: '#0B0D18', surface: '#141828', line: '#F3F4FA', action: '#5B69F7', bar: '#2E3778' };

const APPEARANCE: { value: ThemePreference; name: string; description: string }[] = [
  { value: 'dark', name: 'Dark', description: 'Light text on dark backgrounds. The default.' },
  { value: 'light', name: 'Light', description: 'Dark text on light backgrounds.' },
  { value: 'system', name: 'Match my device', description: 'Switches between light and dark with your device setting.' },
];

function MiniScreen({ c }: { c: typeof LIGHT_PREVIEW }) {
  return (
    <div className="flex h-full w-full" style={{ background: c.paper }}>
      <div className="w-1/4" style={{ background: c.side }}>
        <div className="m-2 h-2.5 w-2.5 rounded-sm" style={{ background: c.action }} />
        <div className="mx-2 mt-3 h-1 w-7 rounded-full bg-white/30" />
        <div className="mx-2 mt-1.5 h-1 w-5 rounded-full bg-white/15" />
        <div className="mx-2 mt-1.5 h-1 w-6 rounded-full bg-white/15" />
      </div>
      <div className="flex-1 p-2.5">
        <div className="h-1.5 w-12 rounded-full" style={{ background: c.line, opacity: 0.85 }} />
        <div className="mt-2 rounded-md p-2" style={{ background: c.surface }}>
          <div className="flex h-8 items-end gap-1">
            {[55, 35, 80, 50].map((h, i) => (
              <div key={i} className="w-2.5 rounded-t-sm" style={{ height: `${h}%`, background: i === 3 ? c.action : c.bar }} />
            ))}
          </div>
        </div>
        <div className="mt-2 h-3 w-12 rounded" style={{ background: c.action }} />
      </div>
    </div>
  );
}

function AppearancePreview({ value }: { value: ThemePreference }) {
  return (
    <div className="relative h-24 overflow-hidden rounded-xl ring-1 ring-black/10" aria-hidden>
      {value === 'system' ? (
        <>
          <MiniScreen c={LIGHT_PREVIEW} />
          {/* Right half shows the dark version, split on a diagonal. */}
          <div className="absolute inset-0" style={{ clipPath: 'polygon(58% 0, 100% 0, 100% 100%, 42% 100%)' }}>
            <MiniScreen c={DARK_PREVIEW} />
          </div>
        </>
      ) : (
        <MiniScreen c={value === 'dark' ? DARK_PREVIEW : LIGHT_PREVIEW} />
      )}
    </div>
  );
}

function AppearanceSection() {
  const account = useAccount();
  const { refreshAccount } = useAuth();
  const { setPreference } = useAppTheme();
  const { toast } = useUI();
  const [saving, setSaving] = useState<ThemePreference | null>(null);

  const choose = async (value: ThemePreference) => {
    if (value === account.theme || saving) return;
    const previous = account.theme;
    setPreference(value); // show it right away
    setSaving(value);
    const { error } = await supabase.from('accounts').update({ theme: value }).eq('id', account.id);
    setSaving(null);
    if (error) {
      setPreference(previous);
      return toast(friendlyError(error), 'error');
    }
    await refreshAccount();
    toast(`Appearance set to ${APPEARANCE.find((a) => a.value === value)!.name.toLowerCase()}`);
  };

  return (
    <Section title="Appearance" description="How SuiteBooks looks on your screens. Invoices always print and send in light colours.">
      <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Appearance">
        {APPEARANCE.map((t) => {
          const selected = account.theme === t.value;
          return (
            <button
              key={t.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => void choose(t.value)}
              disabled={!!saving}
              className={cx('rounded-2xl p-2.5 text-left transition-shadow disabled:cursor-wait', selected ? 'ring-2 ring-brand-600' : 'ring-1 ring-slate-200 hover:ring-slate-300')}
            >
              <AppearancePreview value={t.value} />
              <div className="mt-2.5 flex items-center justify-between gap-2 px-1">
                <span className="text-[15px] font-semibold text-ink-900">{t.name}</span>
                <span className={cx('flex h-5 w-5 shrink-0 items-center justify-center rounded-full', selected ? 'bg-brand-600 text-white' : 'ring-1 ring-slate-300')}>
                  {selected && <Icon name="check" className="h-3.5 w-3.5" />}
                </span>
              </div>
              <p className="mt-1 px-1 pb-1 text-sm text-slate-500">{t.description}</p>
            </button>
          );
        })}
      </div>
    </Section>
  );
}

function PasswordSection() {
  const { session } = useAuth();
  const { toast } = useUI();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (password.length < 8) errs.password = 'Use at least 8 characters.';
    else if (confirm !== password) errs.confirm = 'The two passwords don’t match.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    setError(null);
    const { error: err } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (err) return setError(/different from the old/i.test(err.message) ? 'Choose a password different from your current one.' : err.message);
    setPassword('');
    setConfirm('');
    toast('Password changed');
  };

  return (
    <Section id="password" title="Sign-in" description="The email and password you sign in with. Forgot it? Use “Forgot password?” on the sign-in page.">
      <form onSubmit={submit} noValidate className="space-y-4">
        <FormError message={error} />
        <p className="text-sm text-slate-600">
          Signed in as <span className="font-medium text-ink-900">{session?.user.email}</span>
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="New password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} hint="At least 8 characters." />
          <Input label="Confirm new password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} error={errors.confirm} />
        </div>
        <div className="flex justify-end">
          <Button type="submit" loading={saving} disabled={!password}>
            Change password
          </Button>
        </div>
      </form>
    </Section>
  );
}

function InvoiceDefaultsSection() {
  const { form, setForm, save, saving, error, bind } = useAccountForm(['invoice_prefix', 'next_invoice_number', 'default_payment_terms', 'default_notes', 'default_terms']);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [nextStr, setNextStr] = useState(String(form.next_invoice_number));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const n = Number(nextStr);
    if (!/^\d+$/.test(nextStr) || n < 1 || n > 999999999) errs.next = 'Enter a whole number of 1 or more.';
    if (form.invoice_prefix.length > 12) errs.prefix = 'Keep the prefix to 12 characters or fewer.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setForm((f) => ({ ...f, next_invoice_number: n }));
    await save({ ...form, next_invoice_number: n });
  };

  const preview = `${form.invoice_prefix}${String(Number(nextStr) || 1).padStart(4, '0')}`;

  return (
    <Section title="Invoice defaults" description="Pre-filled on every new invoice. You can change them per invoice.">
      <form onSubmit={submit} noValidate className="space-y-4">
        <FormError message={error} />
        <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]">
          <Input label="Number prefix" {...bind('invoice_prefix')} error={errors.prefix} placeholder="INV-" />
          <Input label="Next number" inputMode="numeric" value={nextStr} onChange={(e) => setNextStr(e.target.value)} error={errors.next} hint={`Next invoice: ${preview}`} />
          <Select label="Default payment terms" {...bind('default_payment_terms')}>
            {PAYMENT_TERMS.filter((t) => t.value !== 'custom').map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </Select>
        </div>
        <Textarea label="Default notes" {...bind('default_notes')} placeholder="Thank you for your business!" />
        <Textarea label="Default terms" {...bind('default_terms')} placeholder="Payment is due within the terms stated above." />
        <div className="flex justify-end">
          <Button type="submit" loading={saving}>
            Save defaults
          </Button>
        </div>
      </form>
    </Section>
  );
}

// ---------------------------------------------------------------------------

const MAIL_HOSTS: [string, string, string][] = [
  ['ImprovMX (your own domain)', 'smtp.improvmx.com', '587'],
  ['Gmail / Google Workspace', 'smtp.gmail.com', '465'],
  ['Outlook / Microsoft 365', 'smtp.office365.com', '587'],
  ['Zoho Mail', 'smtp.zoho.com', '465'],
  ['Namecheap Private Email', 'mail.privateemail.com', '465'],
  ['Yahoo Mail', 'smtp.mail.yahoo.com', '465'],
  ['iCloud Mail', 'smtp.mail.me.com', '587'],
];

type TemplateKey = 'email_invoice_subject' | 'email_invoice_message' | 'email_reminder_subject' | 'email_reminder_message';
const TEMPLATE_DEFAULTS: Record<TemplateKey, string> = {
  email_invoice_subject: DEFAULT_TEMPLATES.invoice_subject,
  email_invoice_message: DEFAULT_TEMPLATES.invoice_message,
  email_reminder_subject: DEFAULT_TEMPLATES.reminder_subject,
  email_reminder_message: DEFAULT_TEMPLATES.reminder_message,
};

function EmailSection() {
  const { account, form, setForm, save, saving, error, bind } = useAccountForm([
    'email_from_name',
    'email_reply_to',
    'email_copy_me',
    'email_invoice_subject',
    'email_invoice_message',
    'email_reminder_subject',
    'email_reminder_message',
  ]);
  const { toast } = useUI();
  const [status, setStatus] = useState<EmailStatus | 'error' | null>(null);
  const [testing, setTesting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<'invoice' | 'reminder'>('invoice');

  useEffect(() => {
    getEmailStatus()
      .then(setStatus)
      .catch(() => setStatus('error'));
  }, []);

  // Blank wording means "use the built-in text"; show that text so it can be edited.
  const tpl = (k: TemplateKey) => ({
    value: form[k] || TEMPLATE_DEFAULTS[k],
    onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value })),
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (form.email_reply_to.trim() && !EMAIL_RE.test(form.email_reply_to.trim())) errs.reply = 'Enter a valid email address, or leave it blank.';
    if (form.email_from_name.length > 80) errs.name = 'Keep the name to 80 characters or fewer.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const patch = { ...form, email_from_name: form.email_from_name.trim(), email_reply_to: form.email_reply_to.trim() };
    // Store blank when the wording matches the built-in text, so improvements to it reach this account.
    (Object.keys(TEMPLATE_DEFAULTS) as TemplateKey[]).forEach((k) => {
      if (!patch[k].trim() || patch[k].trim() === TEMPLATE_DEFAULTS[k]) patch[k] = '';
    });
    await save(patch);
  };

  const sendTest = async () => {
    setTesting(true);
    try {
      const r = await callFunction<{ to: string }>('email-settings', { action: 'test' });
      toast(IS_DEMO ? 'Demo: no email was sent. In the real app a test arrives in your inbox.' : `Test email sent to ${r.to}. Check your inbox.`, IS_DEMO ? 'info' : 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setTesting(false);
    }
  };

  const configured = status && status !== 'error' && status.configured;
  const resetTemplates = () =>
    setForm((f) =>
      tab === 'invoice' ? { ...f, email_invoice_subject: '', email_invoice_message: '' } : { ...f, email_reminder_subject: '', email_reminder_message: '' },
    );

  return (
    <Section id="email" title="Email" description="Invoices and payment reminders are emailed from your own mailbox, with a link to view and pay and the PDF attached.">
      <form onSubmit={submit} noValidate className="space-y-5">
        <FormError message={error} />
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 px-4 py-3 text-sm">
          <span className="flex items-center gap-2">
            <span className={cx('h-2.5 w-2.5 flex-none rounded-full', configured ? 'bg-emerald-500' : status === null ? 'bg-slate-300' : 'bg-amber-500')} />
            {status === null
              ? 'Checking email…'
              : status === 'error'
                ? 'Could not reach the server functions (run with `netlify dev` or deploy).'
                : status.provider === 'demo'
                  ? 'Simulated in the demo: emails are logged on the invoice, nothing is sent.'
                  : status.configured
                    ? `Sending from ${status.from_address} (${status.provider === 'smtp' ? 'your mailbox' : 'Resend'})`
                    : 'Not set up yet: connect your mailbox below.'}
          </span>
          <Button size="sm" variant="secondary" onClick={sendTest} loading={testing} disabled={!configured}>
            <Icon name="mail" className="h-4 w-4" /> Send test email
          </Button>
        </div>

        <details className="rounded-lg border border-slate-200 text-sm" open={status !== null && status !== 'error' && !status.configured}>
          <summary className="cursor-pointer select-none px-4 py-3 font-medium text-slate-900">How to connect your mailbox</summary>
          <div className="space-y-3 border-t border-slate-200 px-4 py-4 text-slate-600">
            <ol className="list-decimal space-y-2 pl-5">
              <li>
                Create an <strong>app password</strong> for your email account (your normal password won’t work). In Gmail: turn on 2-Step Verification, then go to Google Account → Security → App
                passwords.
              </li>
              <li>
                In Netlify, open your site → Site configuration → Environment variables and add <code className="font-mono text-xs">SMTP_HOST</code>,{' '}
                <code className="font-mono text-xs">SMTP_PORT</code>, <code className="font-mono text-xs">SMTP_USER</code> (your email address) and{' '}
                <code className="font-mono text-xs">SMTP_PASS</code> (the app password).
              </li>
              <li>Redeploy the site, then come back here and press “Send test email”.</li>
            </ol>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-slate-500">
                  <tr>
                    <th className="py-1 pr-4 font-medium">Provider</th>
                    <th className="py-1 pr-4 font-medium">SMTP_HOST</th>
                    <th className="py-1 font-medium">SMTP_PORT</th>
                  </tr>
                </thead>
                <tbody className="font-mono text-slate-700">
                  {MAIL_HOSTS.map(([name, host, port]) => (
                    <tr key={host} className="border-t border-slate-100">
                      <td className="py-1.5 pr-4 font-sans">{name}</td>
                      <td className="py-1.5 pr-4">{host}</td>
                      <td className="py-1.5">{port}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-slate-500">
              Sending a lot? A sending service such as Resend works too: set <code className="font-mono">RESEND_API_KEY</code> and <code className="font-mono">EMAIL_FROM</code> instead.
            </p>
          </div>
        </details>

        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Sender name" {...bind('email_from_name')} error={errors.name} placeholder={account.business_name || 'Your business name'} hint="What clients see in their inbox." />
          <Input
            label="Replies go to"
            type="email"
            {...bind('email_reply_to')}
            error={errors.reply}
            placeholder={account.email || 'you@yourbusiness.com'}
            hint="Leave blank to use your business email. Use an address on your own domain (like billing@yourdomain.com): a Gmail or Yahoo reply-to address makes emails look like spam."
          />
        </div>
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
            checked={form.email_copy_me}
            onChange={(e) => setForm((f) => ({ ...f, email_copy_me: e.target.checked }))}
          />
          <span>
            <span className="font-medium text-slate-900">Send me a copy of every email</span>
            <span className="block text-slate-500">{account.email ? `A hidden copy (BCC) goes to ${account.email}.` : 'Add your business email above to use this.'}</span>
          </span>
        </label>

        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-lg bg-slate-100 p-1 text-sm">
              {(['invoice', 'reminder'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTab(t)}
                  className={cx('rounded-md px-3 py-1.5 font-medium', tab === t ? 'bg-brand-600 text-white shadow-sm' : 'text-slate-500 hover:text-ink-900')}
                >
                  {t === 'invoice' ? 'Invoice email' : 'Reminder email'}
                </button>
              ))}
            </div>
            <button type="button" onClick={resetTemplates} className="text-xs font-medium text-slate-500 hover:text-slate-800">
              Reset to default
            </button>
          </div>
          {tab === 'invoice' ? (
            <div key="invoice" className="space-y-4">
              <Input label="Subject" {...tpl('email_invoice_subject')} />
              <Textarea label="Message" rows={7} {...tpl('email_invoice_message')} />
            </div>
          ) : (
            <div key="reminder" className="space-y-4">
              <Input label="Subject" {...tpl('email_reminder_subject')} />
              <Textarea label="Message" rows={7} {...tpl('email_reminder_message')} />
            </div>
          )}
          <p className="mt-2 text-xs leading-6 text-slate-500">
            Fill-ins:{' '}
            {PLACEHOLDERS.map((p) => (
              <code key={p} className="mr-1 rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-slate-700">{`{${p}}`}</code>
            ))}
            — you can still edit each email before it’s sent.
          </p>
        </div>

        <div className="flex justify-end">
          <Button type="submit" loading={saving}>
            Save email settings
          </Button>
        </div>
      </form>
    </Section>
  );
}

function ItemsSection() {
  const fmt = useFormat();
  const { toast, confirm } = useUI();
  const [items, setItems] = useState<SavedItem[] | null>(null);
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [rate, setRate] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<{ id: string; name: string; rate: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    const { data } = await supabase.from('items').select('id, name, description, rate_cents, tax_rate_id, tax2_rate_id').order('name');
    setItems(((data as SavedItem[]) ?? []).map((i) => ({ ...i, rate_cents: Number(i.rate_cents) })));
  };
  useEffect(() => {
    void load();
  }, []);

  const check = (n: string, r: string) => {
    const errs: Record<string, string> = {};
    if (!n.trim()) errs.name = 'Enter a name.';
    const cents = parseMoney(r);
    if (cents === null || cents < 0) errs.rate = 'Enter a price.';
    return { errs, cents };
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const { errs, cents } = check(name, rate);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    const { error } = await supabase.from('items').insert({ name: name.trim(), rate_cents: cents });
    setSaving(false);
    if (error) return toast(error.code === '23505' ? 'There is already an item with that name.' : friendlyError(error), 'error');
    setName('');
    setRate('');
    void load();
  };

  const saveEdit = async () => {
    if (!editing) return;
    const { errs, cents } = check(editing.name, editing.rate);
    if (Object.keys(errs).length) return toast(Object.values(errs)[0], 'error');
    const { error } = await supabase.from('items').update({ name: editing.name.trim(), rate_cents: cents }).eq('id', editing.id);
    if (error) return toast(error.code === '23505' ? 'There is already an item with that name.' : friendlyError(error), 'error');
    setEditing(null);
    void load();
  };

  const remove = async (it: SavedItem) => {
    const ok = await confirm({
      title: `Delete ${it.name}?`,
      message: 'It will no longer appear in the item list. Invoices that already use it are not changed.',
      confirmLabel: 'Delete item',
      danger: true,
    });
    if (!ok) return;
    const { error } = await supabase.from('items').delete().eq('id', it.id);
    if (error) return toast(friendlyError(error), 'error');
    void load();
  };

  const shown = (items ?? []).filter((i) => i.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <Section title="Items" description="Products and services you bill for. Pick them on invoices to fill in the name and price. Items you use on invoices are added here automatically.">
      {items && items.length > 6 && (
        <input
          type="search"
          aria-label="Search items"
          placeholder="Search items"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="mb-3 block w-full rounded-[10px] border-0 bg-surface px-3 py-2.5 text-sm ring-1 ring-inset ring-slate-200 focus:outline-none focus:ring-2 focus:ring-brand-500"
        />
      )}
      {items && items.length > 0 && (
        <ul className="mb-5 max-h-96 divide-y divide-slate-100 overflow-y-auto rounded-lg ring-1 ring-slate-200">
          {shown.map((it) =>
            editing?.id === it.id ? (
              <li key={it.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <input aria-label="Item name" className="min-w-0 flex-1 rounded-md bg-surface px-2 py-1 text-sm ring-1 ring-slate-300" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                <input aria-label="Price" inputMode="decimal" className="w-28 rounded-md bg-surface px-2 py-1 text-sm ring-1 ring-slate-300" value={editing.rate} onChange={(e) => setEditing({ ...editing, rate: e.target.value })} />
                <Button size="sm" onClick={saveEdit}>
                  Save
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                  Cancel
                </Button>
              </li>
            ) : (
              <li key={it.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span className="min-w-0 truncate text-sm font-medium text-ink-900">{it.name}</span>
                <span className="flex shrink-0 items-center gap-3">
                  <span className="text-sm tabular-nums text-slate-600">{fmt.money(it.rate_cents)}</span>
                  <span className="flex gap-1">
                    <button aria-label={`Edit ${it.name}`} onClick={() => setEditing({ id: it.id, name: it.name, rate: centsToInput(it.rate_cents) })} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                      <Icon name="edit" className="h-4 w-4" />
                    </button>
                    <button aria-label={`Delete ${it.name}`} onClick={() => remove(it)} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-rose-600">
                      <Icon name="trash" className="h-4 w-4" />
                    </button>
                  </span>
                </span>
              </li>
            ),
          )}
          {shown.length === 0 && <li className="px-4 py-3 text-sm text-slate-500">No items match.</li>}
        </ul>
      )}
      <form onSubmit={add} noValidate className="grid gap-3 sm:grid-cols-[1fr_140px_auto] sm:items-start">
        <Input label="Name" placeholder="e.g. Website Design and Programming" value={name} onChange={(e) => setName(e.target.value)} error={errors.name} />
        <Input label={`Price (${fmt.currency})`} inputMode="decimal" placeholder="0.00" value={rate} onChange={(e) => setRate(e.target.value)} error={errors.rate} />
        <Button type="submit" variant="secondary" loading={saving} className="sm:mt-[30px]">
          <Icon name="plus" className="h-4 w-4" /> Add item
        </Button>
      </form>
    </Section>
  );
}

function TaxRatesSection() {
  const { toast, confirm } = useUI();
  const [rates, setRates] = useState<TaxRate[]>([]);
  const [name, setName] = useState('');
  const [rate, setRate] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [taxNumber, setTaxNumber] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string; rate: string; number: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    const { data } = await supabase.from('tax_rates').select('id, name, rate, number').order('name');
    setRates(((data as TaxRate[]) ?? []).map((r) => ({ ...r, rate: Number(r.rate) })));
  };
  useEffect(() => {
    void load();
  }, []);

  const validate = (n: string, r: string) => {
    const errs: Record<string, string> = {};
    if (!n.trim()) errs.name = 'Enter a name.';
    const p = parseDecimal(r);
    if (p === null || p > 100) errs.rate = '0–100, up to 3 decimals.';
    return { errs, p };
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const { errs, p } = validate(name, rate);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    const { error } = await supabase.from('tax_rates').insert({ name: name.trim(), rate: p, number: taxNumber.trim() });
    setSaving(false);
    if (error) return toast(friendlyError(error), 'error');
    setName('');
    setRate('');
    setTaxNumber('');
    void load();
  };

  const saveEdit = async () => {
    if (!editing) return;
    const { errs, p } = validate(editing.name, editing.rate);
    if (Object.keys(errs).length) return toast(Object.values(errs)[0], 'error');
    const { error } = await supabase.from('tax_rates').update({ name: editing.name.trim(), rate: p, number: editing.number.trim() }).eq('id', editing.id);
    if (error) return toast(friendlyError(error), 'error');
    setEditing(null);
    void load();
  };

  const remove = async (r: TaxRate) => {
    const ok = await confirm({
      title: `Delete ${r.name}?`,
      message: 'Existing invoices keep the tax they were saved with. The rate will no longer be available for new lines.',
      confirmLabel: 'Delete tax rate',
      danger: true,
    });
    if (!ok) return;
    const { error } = await supabase.from('tax_rates').delete().eq('id', r.id);
    if (error) return toast(friendlyError(error), 'error');
    void load();
  };

  return (
    <Section title="Taxes" description="Saved taxes you can apply to invoice lines (up to two per line). A tax number, such as a GST or VAT registration, is printed with the tax on invoices.">
      {rates.length > 0 && (
        <ul className="mb-5 divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
          {rates.map((r) =>
            editing?.id === r.id ? (
              <li key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <input aria-label="Tax name" className="min-w-0 flex-1 rounded-md px-2 py-1 text-sm ring-1 ring-slate-300" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                <input aria-label="Tax rate" className="w-20 rounded-md px-2 py-1 text-sm ring-1 ring-slate-300" value={editing.rate} onChange={(e) => setEditing({ ...editing, rate: e.target.value })} />
                <input aria-label="Tax number" placeholder="Tax number" className="w-36 rounded-md px-2 py-1 text-sm ring-1 ring-slate-300" value={editing.number} onChange={(e) => setEditing({ ...editing, number: e.target.value })} />
                <span className="text-sm text-slate-500">%</span>
                <Button size="sm" onClick={saveEdit}>
                  Save
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                  Cancel
                </Button>
              </li>
            ) : (
              <li key={r.id} className="flex items-center justify-between px-4 py-2.5">
                <span className="text-sm">
                  <span className="font-medium text-slate-900">{r.name}</span> <span className="text-slate-500">{r.rate}%</span>
                  {r.number && <span className="text-slate-400"> · No. {r.number}</span>}
                </span>
                <span className="flex gap-1">
                  <button aria-label={`Edit ${r.name}`} onClick={() => setEditing({ id: r.id, name: r.name, rate: String(r.rate), number: r.number ?? '' })} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                    <Icon name="edit" className="h-4 w-4" />
                  </button>
                  <button aria-label={`Delete ${r.name}`} onClick={() => remove(r)} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-rose-600">
                    <Icon name="trash" className="h-4 w-4" />
                  </button>
                </span>
              </li>
            ),
          )}
        </ul>
      )}
      <form onSubmit={add} noValidate className="grid gap-3 sm:grid-cols-[1fr_110px_1fr_auto] sm:items-start">
        <Input label="Name" placeholder="e.g. Sales tax" value={name} onChange={(e) => setName(e.target.value)} error={errors.name} />
        <Input label="Rate (%)" inputMode="decimal" placeholder="8.25" value={rate} onChange={(e) => setRate(e.target.value)} error={errors.rate} />
        <Input label="Tax number (optional)" value={taxNumber} onChange={(e) => setTaxNumber(e.target.value)} />
        <Button type="submit" variant="secondary" loading={saving} className="sm:mt-6">
          <Icon name="plus" className="h-4 w-4" /> Add rate
        </Button>
      </form>
    </Section>
  );
}

function PreferencesSection() {
  const { form, save, saving, error, bind } = useAccountForm(['currency', 'date_format']);
  const { confirm } = useUI();
  const account = useAccount();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (form.currency !== account.currency) {
      const ok = await confirm({
        title: 'Change currency?',
        message: `Amounts are not converted. Every existing invoice and payment will be displayed in ${form.currency} instead of ${account.currency}.`,
        confirmLabel: 'Change currency',
      });
      if (!ok) return;
    }
    await save();
  };

  return (
    <Section title="Currency & dates" description="One currency is used for the whole account.">
      <form onSubmit={submit} noValidate className="space-y-4">
        <FormError message={error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Currency" {...bind('currency')} hint={`Example: ${formatMoney(123456, form.currency)}`}>
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
          <Select label="Date format" {...bind('date_format')} hint={`Example: ${formatDate('2026-03-09', form.date_format)}`}>
            {DATE_FORMATS.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex justify-end">
          <Button type="submit" loading={saving}>
            Save preferences
          </Button>
        </div>
      </form>
    </Section>
  );
}

function OnlinePaymentsSection() {
  const account = useAccount();
  const { save, saving } = useAccountForm(['stripe_enabled']);
  const [status, setStatus] = useState<{ configured: boolean; mode: string | null } | null | 'error'>(null);

  useEffect(() => {
    if (IS_DEMO) return setStatus({ configured: true, mode: 'simulated' });
    fetch('/.netlify/functions/stripe-status')
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setStatus)
      .catch(() => setStatus('error'));
  }, []);

  const configured = status && status !== 'error' && status.configured;

  return (
    <Section title="Online payments" description="Let clients pay by card from the public invoice page with Stripe Checkout.">
      <div className="space-y-4 text-sm">
        <div className="flex items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full ${configured ? 'bg-emerald-500' : 'bg-slate-300'}`} />
          {status === null
            ? 'Checking Stripe…'
            : status === 'error'
              ? 'Could not reach the server functions (run with `netlify dev` or deploy).'
              : status.configured
                ? `Stripe connected (${status.mode} mode)`
                : IS_DEMO
                  ? 'Stripe is not connected in the demo.'
                  : 'Stripe is not connected. Set STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET in your Netlify environment.'}
        </div>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
            checked={account.stripe_enabled}
            disabled={saving || (!configured && !account.stripe_enabled)}
            onChange={(e) => void save({ stripe_enabled: e.target.checked })}
          />
          <span>
            <span className="font-medium text-slate-900">Show a “Pay now” button on invoices</span>
            <span className="block text-slate-500">Card payments are recorded automatically as “Credit card” payments when Stripe confirms them.</span>
          </span>
        </label>
      </div>
    </Section>
  );
}
