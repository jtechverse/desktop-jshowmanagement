import {
  CreditCard,
  LayoutDashboard,
  LogOut,
  MonitorPlay,
  MonitorSmartphone,
  Presentation,
  Radio,
  Settings2,
  UserRound,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Brand } from '@/components/Brand';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { BroadcastCenter } from '@/components/BroadcastCenter';
import { DesktopUpdateBanner } from '@/components/DesktopUpdateBanner';
import { BannerToasts } from '@/components/BannerToasts';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { api } from '@/lib/api';
import { cn, initials } from '@/lib/utils';
import { useIsDesktopApp } from '@/lib/platform';
import { connectSocket } from '@/lib/socket';
import { useAuthStore } from '@/stores/auth';
import type { SubscriptionMe } from '@/lib/types';

const NAV: Array<{
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
  desktopOnly?: boolean;
}> = [
  { to: '/app', label: 'Beranda', icon: LayoutDashboard, end: true },
  { to: '/app/resolume', label: 'Resolume OSC', icon: MonitorPlay },
  { to: '/app/presentations', label: 'Presentasi', icon: Presentation, desktopOnly: true },
  { to: '/app/billing', label: 'Langganan', icon: CreditCard },
  { to: '/app/account', label: 'Akun & Keamanan', icon: UserRound },
];

export function AppLayout() {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  const desktopApp = useIsDesktopApp();
  const location = useLocation();
  const navItems = NAV.filter((item) => !item.desktopOnly || desktopApp);
  const [sub, setSub] = useState<SubscriptionMe | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .get<SubscriptionMe>('/billing/subscription/me')
      .then((r) => alive && setSub(r.data))
      .catch(() => {});
    const socket = connectSocket();
    const onConnect = () => setSocketConnected(true);
    const onDisconnect = () => setSocketConnected(false);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    setSocketConnected(socket.connected);
    return () => {
      alive = false;
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
    };
  }, []);

  const handleLogout = async () => {
    await logout();
    toast.success('Berhasil keluar');
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-background lg:grid lg:grid-cols-[260px_1fr]">
      {/* Sidebar (desktop) */}
      <aside className="sticky top-0 hidden h-screen flex-col border-r border-border bg-surface/60 p-5 lg:flex">
        <Brand />
        <nav className="mt-8 flex flex-col gap-1" aria-label="Navigasi utama">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
                  isActive && 'bg-brand-gradient text-white shadow-[0_8px_20px_-8px] shadow-primary/70 hover:text-white',
                )
              }
            >
              <item.icon className="h-4.5 w-4.5" />
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto space-y-3">
          <div className="rounded-2xl border border-border bg-card p-4">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <span className={cn('h-2 w-2 rounded-full', socketConnected ? 'bg-success' : 'bg-warning')} aria-hidden />
              {socketConnected ? 'Realtime terhubung' : 'Realtime terputus'}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {sub?.isPaidActive
                ? `Plan ${sub.plan.name} aktif sampai ${sub.subscription?.currentPeriodEnd ? new Date(sub.subscription.currentPeriodEnd).toLocaleDateString('id-ID') : '—'}.`
                : 'Kamu di plan Free. Upgrade untuk rundown dan kru tanpa batas.'}
            </p>
            {!sub?.isPaidActive && (
              <Button asChild size="sm" className="mt-3 w-full">
                <NavLink to="/app/billing">
                  <CreditCard /> Upgrade
                </NavLink>
              </Button>
            )}
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-gradient text-xs font-bold text-white">
                  {user ? initials(user.name) : 'J'}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{user?.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{user?.email}</span>
                </span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuLabel>
                <span className="block truncate">{user?.name}</span>
                <span className="block truncate text-xs font-normal text-muted-foreground">{user?.email}</span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => navigate('/app/account')}>
                <Settings2 /> Akun &amp; keamanan
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => navigate('/app/billing')}>
                <CreditCard /> Langganan
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem destructive onSelect={() => void handleLogout()}>
                <LogOut /> Keluar
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur lg:hidden">
        <div className="flex items-center justify-between px-4 py-3">
          <Brand />
          <div className="flex items-center gap-2">
            <span
              className={cn('h-2 w-2 rounded-full', socketConnected ? 'bg-success' : 'bg-warning')}
              aria-label={socketConnected ? 'Realtime terhubung' : 'Realtime terputus'}
            />
            <Button variant="ghost" size="icon" aria-label="Keluar" onClick={() => void handleLogout()}>
              <LogOut />
            </Button>
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3" aria-label="Navigasi utama">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'flex shrink-0 items-center gap-2 rounded-full border border-border px-3.5 py-2 text-sm font-medium text-muted-foreground',
                  isActive && 'border-transparent bg-brand-gradient text-white',
                )
              }
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </NavLink>
          ))}
          <a
            href="/m/demo"
            target="_blank"
            rel="noreferrer"
            className="flex shrink-0 items-center gap-2 rounded-full border border-border px-3.5 py-2 text-sm font-medium text-muted-foreground"
          >
            <MonitorSmartphone className="h-4 w-4" /> Stage Monitor
          </a>
        </nav>
      </header>

      <main className="min-w-0 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <div className="mx-auto w-full max-w-6xl">
          <div className="mb-5 hidden items-center gap-2 text-xs text-muted-foreground lg:flex" aria-live="polite">
            <Radio className="h-3.5 w-3.5 text-primary" />
            {sub
              ? sub.isPaidActive
                ? `Plan aktif: ${sub.plan.name}`
                : `Plan: ${sub.plan.name} (rundown ${sub.usage.rundowns}/${sub.limits.maxRundowns ?? '∞'})`
              : 'Memuat status langganan…'}
          </div>
          <BroadcastCenter />
          <DesktopUpdateBanner />
          {/* Keyed by pathname so a crashed page resets on navigation,
              while this layout (sidebar, plan state, socket listeners)
              stays mounted — remounting it per navigation made the
              sidebar plan/upgrade UI blink on every page change. */}
          <ErrorBoundary key={location.pathname}>
            <Outlet
              context={{
                refreshSubscription: async () => {
                  try {
                    const r = await api.get<SubscriptionMe>('/billing/subscription/me');
                    setSub(r.data);
                    return r.data;
                  } catch {
                    return null;
                  }
                },
              }}
            />
          </ErrorBoundary>
        </div>
      </main>
      <BannerToasts />
    </div>
  );
}
