import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useEffect, type ReactNode } from 'react';
import { useAppTheme } from './context/ThemeContext';
import { useAuth } from './context/AuthContext';
import { isConfigured } from './lib/supabase';
import Layout from './components/Layout';
import { PageLoader } from './components/ui';
import { ForgotPasswordPage, LoginPage, ResetPasswordPage, SignupPage } from './pages/Auth';
import DashboardPage from './pages/Dashboard';
import ClientsPage from './pages/Clients';
import ClientDetailPage from './pages/ClientDetail';
import InvoicesPage from './pages/Invoices';
import InvoiceEditorPage from './pages/InvoiceEditor';
import InvoiceDetailPage from './pages/InvoiceDetail';
import PaymentsPage from './pages/Payments';
import SettingsPage from './pages/Settings';
import PublicInvoicePage from './pages/PublicInvoice';
import ImportPage from './pages/Import';
import ExpensesPage from './pages/Expenses';
import FreshbooksCallbackPage from './pages/FreshbooksCallback';

function RequireAuth({ children }: { children: ReactNode }) {
  const { session, account, loading } = useAuth();
  const location = useLocation();
  if (loading || (session && !account)) return <PageLoader />;
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}

function GuestOnly({ children }: { children: ReactNode }) {
  const { session, loading } = useAuth();
  if (loading) return <PageLoader />;
  if (session) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function SetupNotice() {
  return (
    <div className="mx-auto max-w-xl px-6 py-20">
      <h1 className="text-2xl font-semibold">Supabase is not configured</h1>
      <p className="mt-3 text-slate-600">
        Copy <code className="rounded bg-slate-100 px-1">.env.example</code> to <code className="rounded bg-slate-100 px-1">.env</code>, set{' '}
        <code className="rounded bg-slate-100 px-1">VITE_SUPABASE_URL</code> and <code className="rounded bg-slate-100 px-1">VITE_SUPABASE_ANON_KEY</code>, then restart the dev
        server. See README.md for the full setup.
      </p>
    </div>
  );
}

export default function App() {
  const { account } = useAuth();
  const { setPreference } = useAppTheme();
  // The signed-in account's saved appearance applies everywhere in the app.
  useEffect(() => {
    if (account) setPreference(account.theme ?? 'dark');
  }, [account, setPreference]);

  if (!isConfigured) return <SetupNotice />;
  return (
    <Routes>
      <Route path="/i/:token" element={<PublicInvoicePage />} />
      <Route path="/oauth/freshbooks" element={<FreshbooksCallbackPage />} />
      <Route path="/login" element={<GuestOnly><LoginPage /></GuestOnly>} />
      <Route path="/signup" element={<GuestOnly><SignupPage /></GuestOnly>} />
      <Route path="/forgot-password" element={<GuestOnly><ForgotPasswordPage /></GuestOnly>} />
      {/* Not guest-only: the emailed link signs the person in so they can set a new password. */}
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route element={<RequireAuth><Layout /></RequireAuth>}>
        <Route index element={<DashboardPage />} />
        <Route path="clients" element={<ClientsPage />} />
        <Route path="clients/:id" element={<ClientDetailPage />} />
        <Route path="invoices" element={<InvoicesPage />} />
        <Route path="invoices/new" element={<InvoiceEditorPage />} />
        <Route path="invoices/:id" element={<InvoiceDetailPage />} />
        <Route path="invoices/:id/edit" element={<InvoiceEditorPage />} />
        <Route path="payments" element={<PaymentsPage />} />
        <Route path="expenses" element={<ExpensesPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="import" element={<ImportPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
