import { useEffect, useState } from 'react';

export function desktopBindingsPresent(): boolean {
  if (typeof window === 'undefined') return false;
  // Primary: generated Go bindings. Fallback: the Wails runtime globals
  // (injected before bindings register) — covers slow first loads where
  // the bindings land after the first render. Any ONE of these existing
  // only inside the desktop webview means we are desktop.
  const w = window as unknown as Record<string, unknown>;
  return Boolean(
    window.go?.main?.App ||
      w.wails ||
      w.wailsbindings ||
      w.runtime ||
      typeof w.WailsInvoke === 'function',
  );
}

export function isDesktopApp(): boolean {
  return desktopBindingsPresent();
}

const DESKTOP_READY_EVENT = 'jshow:desktop-bindings-ready';

/**
 * Waits (bounded) for the Wails Go bindings to appear. On some first loads
 * / reloads the bundle's first render executes before `window.go` is
 * injected; treating that moment as "web" locked the whole session into
 * web mode (no desktop-only menus) until a full restart. Boot paths await
 * this before choosing the desktop or web auth flow.
 */
export async function waitForDesktopBindings(timeoutMs = 2000): Promise<boolean> {
  if (desktopBindingsPresent()) return true;
  return new Promise((resolve) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (desktopBindingsPresent()) {
        clearInterval(timer);
        window.dispatchEvent(new Event(DESKTOP_READY_EVENT));
        resolve(true);
      } else if (Date.now() - start >= timeoutMs) {
        clearInterval(timer);
        resolve(false);
      }
    }, 50);
  });
}

/**
 * Reactive desktop detection for render paths: flips to true as soon as
 * the Wails bindings show up, so desktop-only UI (Presentasi menu, server
 * settings, Resolume controls) appears without needing an app restart.
 */
export function useIsDesktopApp(): boolean {
  const [ready, setReady] = useState<boolean>(() => desktopBindingsPresent());
  useEffect(() => {
    if (ready) return;
    let alive = true;
    const onReady = () => {
      if (alive) setReady(true);
    };
    window.addEventListener(DESKTOP_READY_EVENT, onReady);
    const poll = setInterval(() => {
      if (desktopBindingsPresent()) {
        setReady(true);
        window.dispatchEvent(new Event(DESKTOP_READY_EVENT));
      }
    }, 100);
    void waitForDesktopBindings(3000).then((v) => {
      if (alive && v) setReady(true);
    });
    return () => {
      alive = false;
      window.removeEventListener(DESKTOP_READY_EVENT, onReady);
      clearInterval(poll);
    };
  }, [ready]);
  return ready;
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
