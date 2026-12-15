export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && Boolean(window.go?.main?.App);
}

export async function desktopAppInfo(): Promise<{ version: string; platform: string; goVersion: string } | null> {
  try {
    const info = await window.go?.main?.App?.GetAppInfo?.();
    return info ?? null;
  } catch {
    return null;
  }
}
