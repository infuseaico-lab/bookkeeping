import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { IS_DEMO } from '../lib/demo';
import { Icon, LogoMark, cx } from './ui';
import { useAppTheme } from '../context/ThemeContext';
import { PAW_SCATTER_URL } from './DogArt';

const NAV = [
  { to: '/', label: 'Dashboard', icon: 'dashboard', end: true },
  { to: '/clients', label: 'Clients', icon: 'clients' },
  { to: '/invoices', label: 'Invoices', icon: 'invoices' },
  { to: '/payments', label: 'Payments', icon: 'payments' },
];

function Brand() {
  return (
    <Link to="/" className="flex items-center gap-2.5 rounded-lg">
      <LogoMark className="h-8 w-8" />
      <span className="brand-word text-[19px] font-semibold tracking-[-0.02em] text-white">Ledgerly</span>
    </Link>
  );
}

function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || 'L'
  );
}

function NavItem({ to, label, icon, end, onNavigate }: { to: string; label: string; icon: string; end?: boolean; onNavigate?: () => void }) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive }) =>
        cx(
          'group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-medium transition-colors',
          isActive ? 'bg-white/[0.08] text-white' : 'text-slate-400 hover:bg-white/[0.04] hover:text-white',
        )
      }
    >
      {({ isActive }) => (
        <>
          <span className={cx('absolute -left-3 top-2 bottom-2 w-1 rounded-r-full bg-brand-400 transition-opacity', isActive ? 'opacity-100' : 'opacity-0')} aria-hidden />
          <Icon name={icon} className={cx('h-5 w-5 shrink-0', isActive ? 'text-brand-300' : 'text-slate-500 group-hover:text-slate-300')} />
          {label}
        </>
      )}
    </NavLink>
  );
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { account, signOut } = useAuth();
  const name = account?.business_name || 'My business';
  return (
    <div className="flex h-full flex-col">
      <div className="px-6 pb-6 pt-6">
        <Brand />
      </div>
      <div className="px-4">
        <Link
          to="/invoices/new"
          onClick={onNavigate}
          className="flex items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] transition-colors hover:bg-brand-500"
        >
          <Icon name="plus" className="h-4 w-4" /> New invoice
        </Link>
      </div>
      <nav className="mt-6 flex-1 space-y-1 px-3" aria-label="Main">
        {NAV.map((item) => (
          <NavItem key={item.to} {...item} onNavigate={onNavigate} />
        ))}
      </nav>
      <div className="space-y-1 px-3 pb-3">
        <NavItem to="/settings" label="Settings" icon="settings" onNavigate={onNavigate} />
      </div>
      <div className="m-3 mt-0 flex items-center gap-3 rounded-2xl bg-white/[0.04] p-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-brand-500/20 text-sm font-semibold text-brand-200">
          {account?.logo_url ? <img src={account.logo_url} alt="" className="h-full w-full bg-white object-contain p-0.5" /> : initials(name)}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-white">{name}</p>
          <p className="truncate text-xs text-slate-400">{account?.email}</p>
        </div>
        <button onClick={signOut} className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" aria-label="Sign out" title="Sign out">
          <Icon name="logout" className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

export default function Layout() {
  const { theme } = useAppTheme();
  const sidebarStyle = theme === 'dog' ? { backgroundImage: PAW_SCATTER_URL } : undefined;
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname]);

  return (
    <div className="min-h-screen bg-paper">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 hidden w-64 bg-ink-900 lg:block" style={sidebarStyle}>
        <SidebarContent />
      </aside>

      {/* Mobile top bar + drawer */}
      <header className="sticky top-0 z-30 flex items-center justify-between bg-ink-900 px-4 py-3 lg:hidden">
        <Brand />
        <div className="flex items-center gap-1">
          <Link to="/invoices/new" className="rounded-lg p-2 text-white hover:bg-white/10" aria-label="New invoice">
            <Icon name="plus" className="h-5 w-5" />
          </Link>
          <button onClick={() => setOpen(true)} className="rounded-lg p-2 text-slate-200 hover:bg-white/10" aria-label="Open menu">
            <Icon name="menu" className="h-5 w-5" />
          </button>
        </div>
      </header>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-ink-900/60 backdrop-blur-[2px]" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 bg-ink-900 shadow-2xl" style={sidebarStyle}>
            <button onClick={() => setOpen(false)} className="absolute right-3 top-6 rounded-lg p-1.5 text-slate-300 hover:bg-white/10" aria-label="Close menu">
              <Icon name="x" className="h-5 w-5" />
            </button>
            <SidebarContent onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      <main className="lg:pl-64">
        {IS_DEMO && (
          <div className="border-b border-amber-200/70 bg-amber-50 px-4 py-2 text-center text-xs font-medium text-amber-900 sm:text-[13px]">
            Demo with sample data. Changes last until you reload. Emails, PDF downloads and card payments are simulated.
          </div>
        )}
        <div className="mx-auto max-w-6xl px-4 py-7 sm:px-6 lg:px-10 lg:py-10">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
