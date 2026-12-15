import { Sparkles, TriangleAlert, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { BannerInfo } from '@/lib/types';
import { cn } from '@/lib/utils';

const DISMISSED_KEY = 'jsm_dismissed_banners';

function dismissedIds(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

/**
 * Sidebar announcement banner (managed from the admin dashboard): shows the
 * first active, non-dismissed banner. Dismissal is remembered per banner id.
 */
export function SidebarBanner() {
  const [banner, setBanner] = useState<BannerInfo | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .get<BannerInfo[]>('/banners/active')
      .then((r) => {
        if (!alive) return;
        const dismissed = dismissedIds();
        const first = r.data.find((b) => !dismissed.has(b.id));
        if (first) setBanner(first);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!banner) return null;

  const dismiss = () => {
    try {
      const dismissed = dismissedIds();
      dismissed.add(banner.id);
      localStorage.setItem(DISMISSED_KEY, JSON.stringify([...dismissed].slice(-100)));
    } catch {
      // Ignore storage failures; the banner just reappears next load.
    }
    setBanner(null);
  };

  return (
    <div
      className={cn(
        'relative rounded-2xl border p-4',
        banner.severity === 'warning'
          ? 'border-warning/50 bg-warning/10'
          : 'border-primary/40 bg-primary/10',
      )}
      role="status"
    >
      <button
        type="button"
        onClick={dismiss}
        aria-label="Tutup banner"
        className="absolute right-2.5 top-2.5 rounded-full p-1 text-muted-foreground transition-colors hover:bg-black/20 hover:text-foreground"
      >
        <X className="h-3.5 w-3.5" />
      </button>
      <p className="flex items-center gap-1.5 text-sm font-bold">
        {banner.severity === 'warning' ? (
          <TriangleAlert className="h-4 w-4 shrink-0 text-warning" />
        ) : (
          <Sparkles className="h-4 w-4 shrink-0 text-primary" />
        )}
        <span className="pr-5">{banner.title}</span>
      </p>
      <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-muted-foreground">{banner.message}</p>
      {banner.url && (
        <a
          href={banner.url}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-block text-xs font-semibold text-primary underline-offset-2 hover:underline"
        >
          Pelajari selengkapnya
        </a>
      )}
    </div>
  );
}
