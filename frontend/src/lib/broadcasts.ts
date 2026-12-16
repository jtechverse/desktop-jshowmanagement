import { createElement } from 'react';
import { toast } from 'sonner';
import { api } from './api';
import { isDesktopApp } from './platform';
import type { BroadcastInfo } from './types';

const SEEN_KEY = 'jsm_seen_broadcasts';

function seenIds(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

function markSeen(id: string) {
  try {
    const seen = seenIds();
    seen.add(id);
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-100)));
  } catch {
    // Private storage unavailable — the broadcast will simply reappear next load.
  }
}

export function isBroadcastSeen(id: string): boolean {
  return seenIds().has(id);
}

/** Active broadcasts for this client platform (desktop shell vs web). */
export async function fetchActiveBroadcasts(): Promise<BroadcastInfo[]> {
  const platform = isDesktopApp() ? 'desktop' : 'web';
  const res = await api.get<BroadcastInfo[]>(`/broadcasts/active?platform=${platform}`);
  return res.data;
}

/**
 * Show a broadcast once: an in-app toast everywhere, plus a native Windows
 * toast via the Go shell when running in the desktop app — including when
 * its window is hidden in the system tray (the socket stays connected).
 */
export function showBroadcast(broadcast: Pick<BroadcastInfo, 'id' | 'title' | 'message' | 'level'>): void {
  if (!broadcast.id || isBroadcastSeen(broadcast.id)) return;
  markSeen(broadcast.id);
  const notify =
    broadcast.level === 'warning' ? toast.warning : broadcast.level === 'success' ? toast.success : toast.info;
  // Every broadcast toast carries this edition's logo (/logo.png is the
  // platform logo here; the local editions ship their own edition artwork
  // at the same path).
  const editionLogo = createElement('img', {
    src: '/logo.png',
    alt: '',
    draggable: false,
    style: { width: 22, height: 22, borderRadius: 6, objectFit: 'contain' },
  });
  notify(broadcast.title, { description: broadcast.message, duration: 12_000, icon: editionLogo });
  if (isDesktopApp()) {
    void window.go?.main?.App?.ShowBroadcastNotification?.(broadcast.title, broadcast.message)?.catch(() => {});
  }
}
