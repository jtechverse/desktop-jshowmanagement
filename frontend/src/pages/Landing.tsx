import { motion } from 'framer-motion';
import {
  ArrowRight,
  Check,
  CreditCard,
  Download,
  ListOrdered,
  MonitorSmartphone,
  Radio,
  ScrollText,
  Sparkles,
  Timer,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api';
import type { LandingSettings, Plan } from '@/lib/types';
import { formatIDR } from '@/lib/utils';

/** Tautan unduhan permanen ke rilis desktop terbaru (alias nama stabil di GitHub Releases). */
const DESKTOP_DOWNLOAD_URL =
  'https://github.com/jtechverse/desktop-jshowmanagement/releases/latest/download/JSHOWMANAGEMENT-Desktop-windows-amd64.exe';

const FEATURE_ICONS = [ListOrdered, Timer, ScrollText, MonitorSmartphone];

const FALLBACK_LANDING: LandingSettings = {
  id: null,
  heroTitle: 'Jalankan show dari satu layar.',
  heroSubtitle:
    'Susun rundown, jalankan show live dengan timer dan tombol HOLD/NEXT, lalu sinkronkan cue MC, kru, dan layar panggung — semua berubah bersamaan, tanpa refresh.',
  ctaPrimaryText: 'Buka Aplikasi',
  ctaPrimaryUrl: 'https://app.jshow.my.id/login',
  ctaSecondaryText: 'Lihat harga',
  ctaSecondaryUrl: '#harga',
  features: [
    { title: 'Rundown Editor', text: 'Susun segmen lengkap dengan durasi, cue MC, PIC, dan catatan produksi. Urutan bisa digeser kapan saja.' },
    { title: 'Showtime Live', text: 'Timer per segmen, tombol HOLD / NEXT / BACK, dan status telat-cepat yang selalu terlihat.' },
    { title: 'Prompter Mode', text: 'Teks cue MC tampil besar di HP atau laptop dan bergeser sinkron mengikuti segmen aktif.' },
    { title: 'Stage Monitor', text: 'Satu link publik untuk TV atau laptop panggung. Layar berganti otomatis mengikuti show.' },
  ],
  pricingHeading: 'Mulai gratis, upgrade per bulan',
  pricingSubtext:
    'Langganan bulanan bisa dibayar lewat virtual account (BRI, BNI, Mandiri, BSI) atau QRIS GoPay. Batalkan kapan saja — tidak ada kontrak tahunan.',
  footerText: 'Pembayaran diproses aman oleh Midtrans — virtual account bank dan QRIS GoPay.',
  themeAccent: 'orange',
  updatedAt: null,
};

const FALLBACK_PLANS: Plan[] = [
  {
    id: null, code: 'free', name: 'Free', description: 'Untuk mencoba alur show.', priceIdr: 0, periodDays: 0,
    currency: 'IDR', isActive: true, maxRundowns: 3, maxCrewPerRundown: 3, maxOutputsPerRundown: 1, maxHoldMinutes: 5, sortOrder: 0,
  },
  {
    id: null, code: 'starter', name: 'Starter Bulanan', description: 'Untuk acara rutin.', priceIdr: 49000, periodDays: 30,
    currency: 'IDR', isActive: true, maxRundowns: 10, maxCrewPerRundown: 10, maxOutputsPerRundown: 3, maxHoldMinutes: 30, sortOrder: 1,
  },
  {
    id: null, code: 'pro', name: 'Pro Monthly', description: 'Untuk tim produksi.', priceIdr: 99000, periodDays: 30,
    currency: 'IDR', isActive: true, maxRundowns: null, maxCrewPerRundown: 25, maxOutputsPerRundown: 5, maxHoldMinutes: 120, sortOrder: 2,
  },
];

function limitText(v: number | null, label: string): string {
  return v === null ? `${label} tanpa batas` : `${label} maks ${v}`;
}

/** Render CTA href: absolute URL -> <a>, in-page anchor -> <a href="#id">, internal path -> router Link fallback <a>. */
function CtaAnchor({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <a href={href} className={className}>
      {children}
    </a>
  );
}

export function LandingPage() {
  const [plans, setPlans] = useState<Plan[]>(FALLBACK_PLANS);
  const [landing, setLanding] = useState<LandingSettings>(FALLBACK_LANDING);

  useEffect(() => {
    let alive = true;
    api
      .get<Plan[]>('/billing/plans')
      .then((r) => alive && Array.isArray(r.data) && r.data.length && setPlans(r.data))
      .catch(() => {});
    api
      .get<LandingSettings>('/landing')
      .then((r) => alive && r.data && setLanding({ ...FALLBACK_LANDING, ...r.data }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const heroWords = landing.heroTitle.trim().split(/\s+/);
  const heroLead = heroWords.slice(0, -2).join(' ');
  const heroTail = heroWords.slice(-2).join(' ');

  return (
    <>
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[42rem] -translate-x-1/2 rounded-full bg-primary/15 blur-3xl" aria-hidden />
        <div className="relative mx-auto max-w-6xl px-4 pb-16 pt-16 text-center sm:px-6 sm:pt-24">
          <motion.p
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="mx-auto inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3.5 py-1.5 text-xs font-medium text-muted-foreground"
          >
            <Radio className="h-3.5 w-3.5 text-primary" /> Real-time untuk show manager, stage manager, MC &amp; kru
          </motion.p>
          <motion.h1
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.08 }}
            className="mx-auto mt-6 max-w-3xl font-display text-4xl font-bold leading-[1.08] tracking-tight sm:text-6xl"
          >
            {heroLead ? <>{heroLead} <span className="text-brand-gradient">{heroTail}</span></> : landing.heroTitle}
          </motion.h1>
          <motion.p
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.16 }}
            className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg"
          >
            {landing.heroSubtitle}
          </motion.p>
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.24 }}
            className="mt-8 flex flex-wrap items-center justify-center gap-3"
          >
            <Button asChild size="lg">
              <CtaAnchor href={landing.ctaPrimaryUrl}>
                {landing.ctaPrimaryText} <ArrowRight />
              </CtaAnchor>
            </Button>
            <Button asChild size="lg" variant="outline">
              <CtaAnchor href={landing.ctaSecondaryUrl}>{landing.ctaSecondaryText}</CtaAnchor>
            </Button>
            <Button asChild size="lg" variant="outline">
              <a href={DESKTOP_DOWNLOAD_URL} target="_blank" rel="noreferrer">
                <Download /> Unduh aplikasi desktop
              </a>
            </Button>
            <p className="w-full text-center text-xs text-muted-foreground">
              Aplikasi Windows: sinkronisasi Resolume OSC, presentasi PPT/PDF dari desktop, dan pembaruan otomatis.
            </p>
          </motion.div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-20 sm:px-6" aria-label="Fitur utama">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {landing.features.map((f, i) => {
            const Icon = FEATURE_ICONS[i % FEATURE_ICONS.length];
            return (
              <motion.div
                key={`${f.title}-${i}`}
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: '-60px' }}
                transition={{ delay: i * 0.07 }}
              >
                <Card className="h-full transition-colors hover:border-primary/50">
                  <CardHeader>
                    <span className="mb-2 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-primary">
                      <Icon className="h-5 w-5" />
                    </span>
                    <CardTitle className="text-base">{f.title}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm leading-relaxed text-muted-foreground">{f.text}</p>
                  </CardContent>
                </Card>
              </motion.div>
            );
          })}
        </div>
      </section>

      <section id="harga" className="border-t border-border bg-surface/40">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="text-center">
            <p className="inline-flex items-center gap-2 text-sm font-semibold text-primary">
              <CreditCard className="h-4 w-4" /> Harga sederhana
            </p>
            <h2 className="mt-2 font-display text-3xl font-bold tracking-tight">{landing.pricingHeading}</h2>
            <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground">{landing.pricingSubtext}</p>
          </div>
          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {plans
              .filter((p) => p.code !== 'team')
              .map((plan) => (
                <Card key={plan.code} className={plan.code === 'pro' ? 'border-primary/60 shadow-[0_0_0_1px] shadow-primary/40' : undefined}>
                  <CardHeader>
                    <CardTitle>{plan.name}</CardTitle>
                    <p className="text-sm text-muted-foreground">{plan.description}</p>
                    <p className="pt-3">
                      <span className="font-display text-3xl font-bold">{plan.priceIdr === 0 ? 'Gratis' : formatIDR(plan.priceIdr)}</span>
                      {plan.priceIdr > 0 && <span className="text-sm text-muted-foreground"> /bulan</span>}
                    </p>
                  </CardHeader>
                  <CardContent>
                    <ul className="space-y-2.5 text-sm text-muted-foreground">
                      {[limitText(plan.maxRundowns, 'rundown'), limitText(plan.maxCrewPerRundown, 'kru per rundown'), limitText(plan.maxOutputsPerRundown, 'layar monitor'), plan.maxHoldMinutes === null ? 'HOLD tanpa batas' : plan.maxHoldMinutes === 0 ? 'HOLD tidak tersedia' : `HOLD maks ${plan.maxHoldMinutes} menit`].map((line) => (
                        <li key={line} className="flex items-center gap-2">
                          <Check className="h-4 w-4 shrink-0 text-success" /> {line}
                        </li>
                      ))}
                      <li className="flex items-center gap-2">
                        <Check className="h-4 w-4 shrink-0 text-success" /> Showtime + prompter + stage monitor
                      </li>
                    </ul>
                    <Button asChild className="mt-6 w-full" variant={plan.code === 'pro' ? 'default' : 'secondary'}>
                      <Link to={plan.priceIdr === 0 ? '/register' : '/register?next=billing'}>
                        {plan.priceIdr === 0 ? 'Mulai gratis' : 'Pilih plan'} <ArrowRight />
                      </Link>
                    </Button>
                  </CardContent>
                </Card>
              ))}
          </div>
          <p className="mt-6 flex items-center justify-center gap-2 text-center text-xs text-muted-foreground">
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            {landing.footerText}
          </p>
        </div>
      </section>
    </>
  );
}
