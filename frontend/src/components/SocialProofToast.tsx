import { useEffect, useRef, useState } from 'react';
import { getSocket } from '@/lib/socket';
import { cn } from '@/lib/utils';

interface ProofItem {
  name: string;
  city?: string;
  planName: string;
  when: string;
  real: boolean;
}

const DUMMY_NAMES = [
  'Andini', 'Bima', 'Citra', 'Dimas', 'Eka', 'Fajar', 'Gita', 'Hadi', 'Intan', 'Joko',
  'Kirana', 'Lukman', 'Maya', 'Naufal', 'Putri', 'Rama', 'Sari', 'Teguh', 'Ulya', 'Yoga',
];
const DUMMY_CITIES = [
  'Jakarta', 'Surabaya', 'Bandung', 'Medan', 'Semarang', 'Makassar', 'Palembang', 'Yogyakarta', 'Denpasar', 'Batam',
];
const DUMMY_PLANS = ['Starter Bulanan', 'Pro Bulanan', 'Team Bulanan'];
const DUMMY_TIMES = ['baru saja', '1 menit lalu', '2 menit lalu', '3 menit lalu', '5 menit lalu'];

function randomDummy(): ProofItem {
  const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
  return {
    name: pick(DUMMY_NAMES),
    city: pick(DUMMY_CITIES),
    planName: pick(DUMMY_PLANS),
    when: pick(DUMMY_TIMES),
    real: false,
  };
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || '?';
}

/**
 * Marketing social-proof toast (bottom-left, public pages only): rotates a
 * simulated subscriber card every 3 seconds, and immediately shows REAL
 * subscription starts pushed by the backend (`billing:subscription-started`)
 * whenever a payment is confirmed. Pauses while the tab is hidden.
 */
export function SocialProofToast() {
  const [item, setItem] = useState<ProofItem | null>(null);
  const [visible, setVisible] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cycleTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    const clearTimers = () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (cycleTimer.current) clearInterval(cycleTimer.current);
    };

    const show = (next: ProofItem) => {
      setItem(next);
      setVisible(true);
      if (hideTimer.current) clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(() => setVisible(false), 4200);
    };

    // First card shortly after arrival, then a new one every 3 seconds.
    const first = setTimeout(() => {
      if (!document.hidden) show(randomDummy());
    }, 1200);
    cycleTimer.current = setInterval(() => {
      if (!document.hidden) show(randomDummy());
    }, 3000);

    // Real confirmed subscriptions always break through immediately.
    const socket = getSocket();
    const onStarted = (payload: { name?: string; planName?: string }) => {
      if (!payload?.name) return;
      show({ name: payload.name, planName: payload.planName ?? 'JSHOWMANAGEMENT', when: 'baru saja', real: true });
    };
    socket.on('billing:subscription-started', onStarted);
    socket.connect();

    return () => {
      clearTimeout(first);
      clearTimers();
      socket.off('billing:subscription-started', onStarted);
    };
  }, []);

  if (!item) return null;

  return (
    <div
      aria-live="polite"
      className={cn(
        'fixed bottom-4 left-4 z-50 max-w-[320px] transition-all duration-500',
        visible ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-3 opacity-0',
      )}
    >
      <div className="flex items-center gap-3 rounded-2xl border border-border bg-card/95 p-3.5 shadow-2xl backdrop-blur">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-gradient font-display text-sm font-extrabold text-white">
          {initials(item.name)}
        </span>
        <div className="min-w-0 text-xs leading-relaxed">
          <p className="text-foreground">
            <span className="font-bold">{item.name}</span>
            {item.city ? <> dari <span className="font-semibold">{item.city}</span></> : null} baru saja berlangganan{' '}
            <span className="font-bold text-primary">{item.planName}</span>
          </p>
          <p className="text-muted-foreground">{item.when} · terverifikasi via Midtrans</p>
        </div>
      </div>
    </div>
  );
}
