import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { Button, FormError, Input, LogoMark } from '../components/ui';
import { useAppTheme } from '../context/ThemeContext';
import { SittingDog } from '../components/DogArt';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle: string; children: ReactNode; footer: ReactNode }) {
  const { theme } = useAppTheme();
  return (
    <div className="grid min-h-screen bg-paper lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="relative hidden overflow-hidden bg-ink-900 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="flex items-center gap-2.5">
          <LogoMark className="h-9 w-9" />
          <span className="brand-word text-xl font-semibold tracking-[-0.02em]">Ledgerly</span>
        </div>
        <div className="max-w-md">
          {theme === 'dog' && <SittingDog letter className="-ml-2 mb-6 h-28 w-28" />}
          <p className="text-[34px] font-semibold leading-[1.1] tracking-[-0.02em]">Send the invoice. See who owes what. Get paid.</p>
          <p className="mt-4 text-[17px] leading-relaxed text-slate-400">Clients, invoices and payments for small businesses, without the accounting software.</p>
          {/* A small, static picture of the dashboard's receivables view. */}
          <div className="mt-10 rounded-2xl bg-white/[0.05] p-6 ring-1 ring-white/10" aria-hidden>
            <p className="text-sm text-slate-400">Owed to you</p>
            <p className="figure-condensed mt-1 text-5xl font-semibold">$18,240.00</p>
            <div className="mt-5 flex h-2.5 gap-[3px]">
              <div className="rounded-full bg-current" style={{ flexGrow: 11 }} />
              <div className="rounded-full bg-amber-400" style={{ flexGrow: 4 }} />
              <div className="rounded-full bg-orange-500" style={{ flexGrow: 2 }} />
              <div className="rounded-full bg-rose-500" style={{ flexGrow: 1 }} />
            </div>
            <div className="mt-3 flex justify-between text-xs text-slate-500">
              <span>Not yet due</span>
              <span>Over 60 days late</span>
            </div>
          </div>
        </div>
        <div aria-hidden />
      </aside>

      <div className="flex flex-col justify-center px-4 py-12 sm:px-8">
        <div className="mx-auto w-full max-w-sm">
          <div className="mb-10 flex items-center gap-2.5 lg:hidden">
            <LogoMark className="h-9 w-9" />
            <span className="text-xl font-semibold tracking-[-0.02em]">Ledgerly</span>
          </div>
          <h1 className="text-[30px] font-semibold leading-tight tracking-[-0.02em] text-ink-900">{title}</h1>
          <p className="mt-2 text-[15px] text-slate-500">{subtitle}</p>
          <div className="mt-8">{children}</div>
          <p className="mt-8 text-sm text-slate-600">{footer}</p>
        </div>
      </div>
    </div>
  );
}

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!EMAIL_RE.test(email.trim())) errs.email = 'Enter a valid email address.';
    if (!password) errs.password = 'Enter your password.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setFormError(null);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) return setFormError(error.message === 'Invalid login credentials' ? 'Incorrect email or password.' : error.message);
    const from = (location.state as { from?: string } | null)?.from;
    navigate(from && from !== '/login' ? from : '/', { replace: true });
  };

  return (
    <AuthShell
      title="Sign in"
      subtitle="Welcome back. Sign in to your invoices."
      footer={
        <>
          New here?{' '}
          <Link to="/signup" className="font-semibold text-brand-600 hover:text-brand-700">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <FormError message={formError} />
        <Input label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
        <Input label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} />
        <Button type="submit" className="w-full" loading={busy}>
          Sign in
        </Button>
      </form>
    </AuthShell>
  );
}

export function SignupPage() {
  const navigate = useNavigate();
  const [businessName, setBusinessName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [checkEmail, setCheckEmail] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!businessName.trim()) errs.businessName = 'Enter your business name.';
    if (!EMAIL_RE.test(email.trim())) errs.email = 'Enter a valid email address.';
    if (password.length < 8) errs.password = 'Use at least 8 characters.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setFormError(null);
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { business_name: businessName.trim() }, emailRedirectTo: window.location.origin },
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    if (!data.session) return setCheckEmail(true);
    navigate('/settings?welcome=1', { replace: true });
  };

  if (checkEmail) {
    return (
      <AuthShell title="Check your email" subtitle={`We sent a confirmation link to ${email}.`} footer={<Link to="/login" className="font-medium text-brand-600">Back to sign in</Link>}>
        <p className="text-sm text-slate-600">Click the link in the email to activate your account, then sign in.</p>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Create your account"
      subtitle="Set up your business and send your first invoice."
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-brand-600 hover:text-brand-700">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <FormError message={formError} />
        <Input label="Business name" value={businessName} onChange={(e) => setBusinessName(e.target.value)} error={errors.businessName} autoComplete="organization" />
        <Input label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
        <Input label="Password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} hint="At least 8 characters." />
        <Button type="submit" className="w-full" loading={busy}>
          Create account
        </Button>
      </form>
    </AuthShell>
  );
}
