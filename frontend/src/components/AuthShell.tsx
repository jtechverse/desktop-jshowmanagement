import { motion } from 'framer-motion';
import { ArrowLeft, MonitorSmartphone, Radio, Timer } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Brand } from '@/components/Brand';

export function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-screen bg-background lg:grid-cols-[1.1fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-dark-gradient lg:flex lg:flex-col lg:justify-between lg:p-10">
        <div
          className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-primary/20 blur-3xl"
          aria-hidden
        />
        <div
          className="pointer-events-none absolute -bottom-40 -left-24 h-96 w-96 rounded-full bg-warning/10 blur-3xl"
          aria-hidden
        />
        <Brand className="relative" />
        <div className="relative max-w-md">
          <motion.h1
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="font-display text-4xl font-bold leading-tight"
          >
            Satu layar untuk <span className="text-brand-gradient">seluruh show</span> lo.
          </motion.h1>
          <p className="mt-4 text-base leading-relaxed text-muted-foreground">
            Rundown, timer live, cue MC di prompter, dan layar panggung — semua sinkron real-time tanpa refresh.
          </p>
          <ul className="mt-8 space-y-3 text-sm text-muted-foreground">
            <li className="flex items-center gap-3">
              <Timer className="h-4 w-4 text-primary" /> HOLD / NEXT dengan pengunci indeks anti dobel-klik
            </li>
            <li className="flex items-center gap-3">
              <Radio className="h-4 w-4 text-primary" /> Kru, MC, dan stage monitor mengikuti session yang sama
            </li>
            <li className="flex items-center gap-3">
              <MonitorSmartphone className="h-4 w-4 text-primary" /> Stage monitor publik dari satu link, tanpa login
            </li>
          </ul>
        </div>
        <p className="relative text-xs text-muted-foreground">JSHOWMANAGEMENT · Dibuat untuk tim produksi acara</p>
      </aside>

      <main className="flex items-center justify-center px-4 py-10 sm:px-8">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="w-full max-w-md"
        >
          <Link
            to="/"
            className="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" /> Kembali ke beranda
          </Link>
          <div className="mb-6 lg:hidden">
            <Brand />
          </div>
          <h2 className="font-display text-2xl font-bold tracking-tight">{title}</h2>
          <p className="mt-1.5 text-sm text-muted-foreground">{subtitle}</p>
          <div className="mt-6">{children}</div>
        </motion.div>
      </main>
    </div>
  );
}
