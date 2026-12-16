import { ArrowUpRight, Info, Sparkles, TriangleAlert, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import type { BannerInfo } from '@/lib/types';
import { cn } from '@/lib/utils';

const DISMISSED_KEY = 'jsm_dismissed_banners';

export type BannerPosition = 'bottom-right' | 'top-right' | 'bottom-center' | 'top-center';

const POSITIONS: BannerPosition[] = ['bottom-right', 'top-right', 'bottom-center', 'top-center'];

const CONTAINER_CLASSES: Record<BannerPosition, string> = {
  'bottom-right': 'bottom-4 right-4',
  'top-right': 'right-4 top-4',
  'bottom-center': 'bottom-4 left-1/2 -translate-x-1/2 items-center',
  'top-center': 'left-1/2 top-4 -translate-x-1/2 items-center',
};

function normalizePosition(v?: string | null): BannerPosition {
  return (POSITIONS as string[]).includes(v ?? '') ? (v as BannerPosition) : 'bottom-right';
}

function dismissKey(b: BannerInfo): string {
  return `${b.id}@${b.updatedAt ?? ''}`;
}

function dismissedIds(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

/**
 * Admin announcements as dismissible toasts. Each banner carries its own
 * display position (set in the admin dashboard); dismissal is remembered
 * per banner id + updatedAt, so an edited announcement re-appears.
 */
export function BannerToasts() {
  const [banners, setBanners] = useState<BannerInfo[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(dismissedIds);

  useEffect(() => {
    let alive = true;
    api
      .get<BannerInfo[]>('/banners/active')
      .then((r) => alive && setBanners(r.data))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const groups = useMemo(() => {
    const map = new Map<BannerPosition, BannerInfo[]>();
    for (const b of banners) {
      if (dismissed.has(dismissKey(b))) continue;
      const pos = normalizePosition(b.position);
      const list = map.get(pos) ?? [];
      list.push(b);
      map.set(pos, list);
    }
    return map;
  }, [banners, dismissed]);

  if (groups.size === 0) return null;

  const dismiss = (b: BannerInfo) => {
    const next = new Set(dismissed);
    next.add(dismissKey(b));
    setDismissed(next);
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify([...next].slice(-100)));
    } catch {
      // Ignore storage failures; dismissal still applies for this session.
    }
  };

  return (
    <>
      {POSITIONS.filter((pos) => groups.has(pos)).map((pos) => (
        <div
          key={pos}
          data-position={pos}
          className={cn(
            'pointer-events-none fixed z-[80] flex w-[min(92vw,360px)] flex-col gap-2',
            CONTAINER_CLASSES[pos],
          )}
        >
          {groups.get(pos)!.map((b) => (
            <div
              key={b.id}
              className={cn(
                'pointer-events-auto relative w-full rounded-2xl border p-4 shadow-2xl backdrop-blur',
                b.severity === 'warning'
                  ? 'border-warning/60 bg-warning/15'
                  : b.severity === 'feature'
                    ? 'border-primary/60 bg-primary/15'
                    : 'border-border bg-surface/95',
              )}
              role="status"
            >
              <button
                type="button"
                onClick={() => dismiss(b)}
                aria-label={`Tutup pengumuman ${b.title}`}
                className="absolute right-2.5 top-2.5 rounded-full p-1 text-muted-foreground transition-colors hover:bg-black/25 hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
              <p className="flex items-center gap-1.5 pr-6 text-sm font-bold">
                <img src="/logo.png" alt="" draggable={false} className="h-5 w-5 shrink-0 rounded-md object-contain" />
                {b.severity === 'warning' ? (
                  <TriangleAlert className="h-4 w-4 shrink-0 text-warning" />
                ) : b.severity === 'feature' ? (
                  <Sparkles className="h-4 w-4 shrink-0 text-primary" />
                ) : (
                  <Info className="h-4 w-4 shrink-0 text-primary" />
                )}
                {b.title}
              </p>
              <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-muted-foreground">{b.message}</p>
              {b.url && (
                <a
                  href={b.url}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary underline-offset-2 hover:underline"
                >
                  Pelajari selengkapnya <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          ))}
        </div>
      ))}
    </>
  );
}
