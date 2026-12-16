import { API_BASE_URL } from './api';
import { isDesktopApp } from './platform';
import type { AuthResponse } from './types';

function appBindings(): WailsDesktopApp {
  const app = window.go?.main?.App;
  if (!app) throw new Error('Binding desktop tidak tersedia.');
  return app;
}

/**
 * Desktop Google login: asks the Go shell to open the system browser at the
 * backend authorize URL (with a loopback desktop_redirect). After Google
 * sign-in the browser lands on the app's loopback listener, which exchanges
 * the one-time code and emits `desktop-auth-complete` back into the webview.
 * Returns an unsubscribe function.
 */
export function onDesktopAuthComplete(
  onSuccess: (payload: AuthResponse) => void,
  onError: (message: string) => void,
): () => void {
  const runtime = window.runtime;
  if (!runtime?.EventsOn) return () => {};
  const offOk = runtime.EventsOn('desktop-auth-complete', (data: unknown) => {
    onSuccess(data as AuthResponse);
  });
  const offErr = runtime.EventsOn('desktop-auth-error', (data: unknown) => {
    const message = (data as { message?: string } | null)?.message ?? 'Login dengan Google gagal.';
    onError(message);
  });
  return () => {
    if (typeof offOk === 'function') offOk();
    if (typeof offErr === 'function') offErr();
  };
}

export async function startDesktopGoogleLogin(): Promise<void> {
  await appBindings().StartDesktopGoogleLogin!(API_BASE_URL);
}

/** Email login proxied by Go so the refresh cookie lands in the persisted desktop session. */
export async function desktopLogin(email: string, password: string): Promise<AuthResponse> {
  return (await appBindings().DesktopLogin!(email, password, API_BASE_URL)) as AuthResponse;
}

export async function desktopRegister(name: string, email: string, password: string): Promise<AuthResponse> {
  return (await appBindings().DesktopRegister!(name, email, password, API_BASE_URL)) as AuthResponse;
}

export async function desktopLogoutSafe(): Promise<void> {
  if (!isDesktopApp()) return;
  try {
    await window.go?.main?.App?.DesktopLogout?.();
  } catch {
    // Local session is cleared regardless.
  }
}

export function clearDesktopSessionSafe(): void {
  if (!isDesktopApp()) return;
  try {
    window.go?.main?.App?.ClearDesktopSession?.();
  } catch {
    // Nothing to clear.
  }
}

export async function restoreDesktopSessionSafe(): Promise<AuthResponse | null> {
  if (!isDesktopApp()) return null;
  try {
    const restored = (await window.go?.main?.App?.RestoreDesktopSession?.(API_BASE_URL)) as AuthResponse | null;
    if (restored?.accessToken && restored.user) return restored;
    return null;
  } catch {
    return null;
  }
}
