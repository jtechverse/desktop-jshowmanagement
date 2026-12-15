import { ArrowRight } from 'lucide-react';
import { useEffect, useState, type CSSProperties } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { Brand } from '@/components/Brand';
import { SocialProofToast } from '@/components/SocialProofToast';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import type { LandingSettings } from '@/lib/types';
import { cn } from '@/lib/utils';

export const APP_LOGIN_URL = 'https://app.jshow.my.id/login';
export const APP_HOME_URL = 'https://app.jshow.my.id/app';

const ACCENTS: Record<string, { primary: string; light: string; dark: string }> = {
  orange: { primary: '#FF6A00', light: '#FFA000', dark: '#F04400' },
  blue: { primary: '#2563EB', light: '#60A5FA', dark: '#1D4ED8' },
  emerald: { primary: '#059669', light: '#34D399', dark: '#047857' },
  violet: { primary: '#7C3AED', light: '#A78BFA', dark: '#6D28D9' },
};

const NAV_ITEMS = [
  { to: '/', label: 'Beranda', end: true },
  { to: '/tentang', label: 'Tentang Kami' },
  { to: '/kontak', label: 'Kontak' },
];

/**
 * Public site shell (landing at the apex domain): navigation, footer, the
 * marketing social-proof toast, and the admin-managed accent theme.
 * The application itself lives on app.jshow.my.id — the primary CTA always
 * crosses to that origin.
 */
export function PublicLayout() {
  const [accent, setAccent] = useState<string>('orange');

  useEffect(() => {
    let alive = true;
    api
      .get<LandingSettings>('/landing')
      .then((r) => {
        if (alive && r.data?.themeAccent) setAccent(r.data.themeAccent);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const theme = ACCENTS[accent] ?? ACCENTS.orange;
  const themeStyle = {
    '--js-primary': theme.primary,
    '--js-primary-light': theme.light,
    '--js-primary-dark': theme.dark,
    '--primary': theme.primary,
  } as CSSProperties;

  return (
    <div className="min-h-screen bg-background" style={themeStyle}>
      <header className="sticky top-0 z-40 border-b border-border bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link to="/" aria-label="JSHOWMANAGEMENT — Beranda">
            <Brand />
          </Link>
          <nav className="flex items-center gap-1 sm:gap-2" aria-label="Navigasi publik">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    'rounded-full px-3 py-1.5 text-sm font-medium transition-colors',
                    isActive ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  )
                }
              >
                {item.label}
              </NavLink>
            ))}
            <Button asChild variant="ghost" size="sm" className="hidden sm:inline-flex">
              <a href={APP_LOGIN_URL}>Masuk</a>
            </Button>
            <Button asChild size="sm">
              <a href={APP_LOGIN_URL}>
                Buka Aplikasi <ArrowRight />
              </a>
            </Button>
          </nav>
        </div>
      </header>

      <main>
        <Outlet />
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 text-sm text-muted-foreground sm:px-6 md:grid-cols-[1.4fr_1fr_1fr]">
          <div>
            <Brand compact />
            <p className="mt-3 max-w-sm leading-relaxed">
              Platform manajemen show real-time untuk rundown, prompter, stage monitor, dan kolaborasi kru — dari satu layar.
            </p>
          </div>
          <nav aria-label="Jelajahi">
            <p className="mb-2 font-semibold text-foreground">Jelajahi</p>
            <ul className="space-y-1.5">
              <li><Link className="hover:text-primary" to="/">Beranda</Link></li>
              <li><Link className="hover:text-primary" to="/tentang">Tentang Kami</Link></li>
              <li><Link className="hover:text-primary" to="/kontak">Kontak</Link></li>
              <li><Link className="hover:text-primary" to="/#harga">Harga</Link></li>
            </ul>
          </nav>
          <nav aria-label="Legal">
            <p className="mb-2 font-semibold text-foreground">Legal</p>
            <ul className="space-y-1.5">
              <li><Link className="hover:text-primary" to="/privacy-policy">Kebijakan Privasi</Link></li>
              <li><Link className="hover:text-primary" to="/terms-of-service">Ketentuan Layanan</Link></li>
              <li><a className="hover:text-primary" href={APP_LOGIN_URL}>Masuk ke Aplikasi</a></li>
            </ul>
          </nav>
        </div>
        <div className="border-t border-border">
          <p className="mx-auto max-w-6xl px-4 py-4 text-center text-xs sm:px-6">
            © {new Date().getFullYear()} JSHOWMANAGEMENT. Seluruh hak cipta dilindungi.
          </p>
        </div>
      </footer>

      <SocialProofToast />
    </div>
  );
}
