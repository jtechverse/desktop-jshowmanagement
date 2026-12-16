export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && Boolean(window.go?.main?.App);
}

/** True on phones/tablets browsers (coarse pointer or mobile UA). */
export function isMobileDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent ?? '';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  if (nav.userAgentData?.mobile) return true;
  return window.matchMedia?.('(pointer: coarse)').matches && Math.min(window.screen.width, window.screen.height) < 900;
}

/** A local-server beacon discovered on the LAN by the desktop shell. */
export interface LocalServerBeacon {
  ip: string;
  webPort: number;
  adminPort: number;
  backendPort: number;
  machineId: string;
  version: string;
  lastSeen: string;
}

export async function desktopAppInfo(): Promise<{ version: string; platform: string; goVersion: string } | null> {
  try {
    const info = await window.go?.main?.App?.GetAppInfo?.();
    return info ?? null;
  } catch {
    return null;
  }
}
