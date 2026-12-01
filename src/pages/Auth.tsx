import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { initialUrlHash, supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import { DEMO_LOGIN, IS_DEMO, fetchSignupsOpen } from '../lib/demo';
import { Button, ButtonLink, FormError, Input, LogoMark, PageLoader, cx } from '../components/ui';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle: string; children: ReactNode; footer: ReactNode }) {
  return (
    <div className="grid min-h-screen bg-paper lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="relative hidden overflow-hidden bg-chrome p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="flex items-center gap-2.5">
          <LogoMark className="h-9 w-9" />
          <span className="text-xl font-semibold tracking-[-0.02em]">SuiteBooks</span>
        </div>
        <div className="max-w-md">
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
            <span className="text-xl font-semibold tracking-[-0.02em]">SuiteBooks</span>
          </div>
          <h1 className="text-[30px] font-semibold leading-tight tracking-[-0.02em] text-ink-900">{title}</h1>
          <p className="mt-2 text-[15px] text-slate-500">{subtitle}</p>
          <div className="mt-8">{children}</div>
          {footer && <p className="mt-8 text-sm text-slate-600">{footer}</p>}
        </div>
      </div>
    </div>
  );
}

/** Sign-in page shared bits: an info box (demo hint, notices). */
function useSignupsOpen(): boolean | null {
  const [open, setOpen] = useState<boolean | null>(null);
  useEffect(() => {
    void fetchSignupsOpen().then(setOpen);
  }, []);
  return open;
}

function Notice({ tone = 'info', children }: { tone?: 'info' | 'success'; children: ReactNode }) {
  return (
    <div className={cx('mb-5 rounded-lg px-4 py-3 text-sm ring-1', tone === 'success' ? 'bg-emerald-50 text-emerald-900 ring-emerald-200' : 'bg-brand-50 text-brand-900 ring-brand-200')}>
      {children}
    </div>
  );
}

const linkCls = 'font-semibold text-brand-600 hover:text-brand-700';

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as { from?: string; notice?: string; email?: string } | null;
  const [email, setEmail] = useState(state?.email ?? (IS_DEMO ? DEMO_LOGIN.email : ''));
  const [password, setPassword] = useState(IS_DEMO ? DEMO_LOGIN.password : '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [resent, setResent] = useState(false);
  const [busy, setBusy] = useState(false);
  const signupsOpen = useSignupsOpen();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!EMAIL_RE.test(email.trim())) errs.email = 'Enter a valid email address.';
    if (!password) errs.password = 'Enter your password.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setFormError(null);
    setUnconfirmed(false);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) {
      if (/not confirmed/i.test(error.message)) {
        setUnconfirmed(true);
        return setFormError('Please confirm your email first: open the link we sent when you signed up.');
      }
      return setFormError(/invalid login credentials/i.test(error.message) ? 'Incorrect email or password.' : error.message);
    }
    const from = state?.from;
    navigate(from && !['/login', '/signup', '/forgot-password', '/reset-password'].includes(from) ? from : '/', { replace: true });
  };

  const resendConfirmation = async () => {
    const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: `${window.location.origin}/settings?welcome=1` } });
    if (error) return setFormError(error.message);
    setResent(true);
  };

  return (
    <AuthShell
      title="Sign in"
      subtitle="Welcome back. Sign in to your invoices."
      footer={
        signupsOpen && (
          <>
            New here?{' '}
            <Link to="/signup" className={linkCls}>
              Create an account
            </Link>
          </>
        )
      }
    >
      {IS_DEMO && (
        <Notice>
          <strong>Demo:</strong> the sample account’s email and password are filled in. Press <em>Sign in</em>.
        </Notice>
      )}
      {state?.notice && <Notice tone="success">{state.notice}</Notice>}
      <form onSubmit={submit} className="space-y-4" noValidate>
        <FormError message={formError} />
        {unconfirmed && (
          <p className="-mt-2 text-sm">
            {resent ? (
              <span className="text-emerald-700">Confirmation email sent again. Check your inbox.</span>
            ) : (
              <button type="button" onClick={resendConfirmation} className={linkCls}>
                Send the confirmation email again
              </button>
            )}
          </p>
        )}
        <Input label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
        <div className="relative">
          <PasswordInput label="Password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} />
          <Link to="/forgot-password" state={{ email: email.trim() }} className="absolute right-0 top-0 text-sm font-medium text-brand-600 hover:text-brand-700">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" className="w-full" loading={busy}>
          Sign in
        </Button>
      </form>
    </AuthShell>
  );
}

/** A password field with a Show / Hide button. */
function PasswordInput(props: Omit<React.ComponentProps<typeof Input>, 'type'>) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input {...props} type={show ? 'text' : 'password'} className="pr-16" />
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        className="absolute right-2 top-[29px] flex h-10 items-center rounded-md px-2 text-xs font-semibold text-slate-500 hover:text-ink-900"
        aria-label={show ? 'Hide password' : 'Show password'}
      >
        {show ? 'Hide' : 'Show'}
      </button>
    </div>
  );
}

export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState((location.state as { email?: string } | null)?.email ?? '');
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    const addr = email.trim();
    if (!EMAIL_RE.test(addr)) return setFieldError('Enter a valid email address.');
    setFieldError(undefined);
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.resetPasswordForEmail(addr, { redirectTo: `${window.location.origin}/reset-password` });
    setBusy(false);
    if (err) return setError(/security purposes|rate limit/i.test(err.message) ? 'Too many requests. Please wait a minute, then try again.' : err.message);
    setSentTo(addr);
  };

  if (sentTo) {
    return (
      <AuthShell
        title="Check your email"
        subtitle={`If there’s an account for ${sentTo}, we’ve sent it a link to set a new password.`}
        footer={
          <Link to="/login" state={{ email: sentTo }} className={linkCls}>
            Back to sign in
          </Link>
        }
      >
        <FormError message={error} />
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-600">
          <li>The link works once and expires after an hour.</li>
          <li>Open it on this device and browser.</li>
          <li>Nothing there? Check your spam folder, or send it again.</li>
        </ul>
        <div className="mt-6 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => void send()} loading={busy}>
            Send again
          </Button>
          {IS_DEMO && <Button onClick={() => navigate('/reset-password', { state: { demoRecovery: true } })}>Open the reset link (demo)</Button>}
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Reset your password"
      subtitle="Enter the email you sign in with and we’ll send you a link to set a new password."
      footer={
        <>
          Remembered it?{' '}
          <Link to="/login" className={linkCls}>
            Back to sign in
          </Link>
        </>
      }
    >
      <form onSubmit={send} className="space-y-4" noValidate>
        <FormError message={error} />
        <Input label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={fieldError} autoFocus />
        <Button type="submit" className="w-full" loading={busy}>
          Send reset link
        </Button>
      </form>
    </AuthShell>
  );
}

/** Where the emailed reset link lands: the server (/api/auth) signs the person in for recovery, and they choose a new password. */
export function ResetPasswordPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { session, loading } = useAuth();
  const { toast } = useUI();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const linkError = new URLSearchParams(initialUrlHash.replace(/^#/, '')).get('error_description');

  // Demo: there is no email, so the "reset link" button signs in the sample account for recovery.
  useEffect(() => {
    if (IS_DEMO && !session && (location.state as { demoRecovery?: boolean } | null)?.demoRecovery)
      void import('../demo/backend').then(({ demoSession }) => supabase.auth.setSession({ access_token: demoSession.access_token, refresh_token: demoSession.refresh_token }));
  }, [session, location.state]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (password.length < 8) errs.password = 'Use at least 8 characters.';
    else if (confirm !== password) errs.confirm = 'The two passwords don’t match.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setFormError(null);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) return setFormError(/different from the old/i.test(error.message) ? 'Choose a password different from your old one.' : error.message);
    toast('Password updated. You’re signed in.');
    navigate('/', { replace: true });
  };

  if (loading) return <PageLoader />;

  if (!session) {
    return (
      <AuthShell
        title="This link has expired"
        subtitle={linkError ? `${linkError.replace(/\+/g, ' ')}.` : 'Reset links work once and expire after an hour.'}
        footer={
          <Link to="/login" className={linkCls}>
            Back to sign in
          </Link>
        }
      >
        {IS_DEMO && (location.state as { demoRecovery?: boolean } | null)?.demoRecovery ? (
          <PageLoader />
        ) : (
          <ButtonLink to="/forgot-password">Send a new link</ButtonLink>
        )}
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Choose a new password" subtitle={`For ${session.user.email ?? 'your account'}. You’ll stay signed in afterwards.`} footer={null}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <FormError message={formError} />
        <PasswordInput label="New password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} hint="At least 8 characters." autoFocus />
        <PasswordInput label="Confirm new password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} error={errors.confirm} />
        <Button type="submit" className="w-full" loading={busy}>
          Save new password
        </Button>
      </form>
    </AuthShell>
  );
}

export function SignupPage() {
  const navigate = useNavigate();
  const signupsOpen = useSignupsOpen();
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
      options: { data: { business_name: businessName.trim() }, emailRedirectTo: `${window.location.origin}/settings?welcome=1` },
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    if (!data.session) return setCheckEmail(true);
    navigate('/settings?welcome=1', { replace: true });
  };

  if (signupsOpen === false) return <Navigate to="/login" replace />;

  if (checkEmail) {
    return (
      <AuthShell title="Check your email" subtitle={`We sent a confirmation link to ${email}.`} footer={<Link to="/login" state={{ email }} className={linkCls}>Back to sign in</Link>}>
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
          <Link to="/login" className={linkCls}>
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <FormError message={formError} />
        <Input label="Business name" value={businessName} onChange={(e) => setBusinessName(e.target.value)} error={errors.businessName} autoComplete="organization" />
        <Input label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
        <PasswordInput label="Password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} hint="At least 8 characters." />
        <Button type="submit" className="w-full" loading={busy}>
          Create account
        </Button>
      </form>
    </AuthShell>
  );
}
