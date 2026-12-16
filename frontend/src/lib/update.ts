import { getDesktopUpdateApiBase } from './api';
import { isDesktopApp } from './platform';

/** Bentuk manifest update dari `GET /api/desktop/latest` (backend). */
export interface DesktopUpdateInfo {
  version: string;
  channel?: string;
  mandatory: boolean;
  notes?: string;
  publishedAt?: string;
  downloadUrl: string;
  artifact: { name: string; sha256: string; size: number };
  currentVersion: string;
  updateAvailable: boolean;
}

export const DESKTOP_UPDATE_EVENT = 'jshow:desktop-update-available';

/**
 * Memeriksa channel update di backend lewat binding Go. Mengembalikan info
 * versi terbaru (atau null bila bukan aplikasi desktop / binding tak ada).
 * Bila update tersedia, event window DESKTOP_UPDATE_EVENT juga di-dispatch
 * agar banner global (DesktopUpdateBanner) bisa menampilkannya dari mana pun
 * pemeriksaan dipicu (otomatis saat start, atau tombol di halaman Akun).
 */
export async function checkDesktopUpdate(): Promise<DesktopUpdateInfo | null> {
  if (!isDesktopApp()) return null;
  const fn = window.go?.main?.App?.CheckDesktopUpdate;
  if (!fn) return null;
  const info = (await fn(getDesktopUpdateApiBase())) as DesktopUpdateInfo;
  if (info?.updateAvailable) {
    window.dispatchEvent(new CustomEvent<DesktopUpdateInfo>(DESKTOP_UPDATE_EVENT, { detail: info }));
  }
  return info;
}

/**
 * Memasang versi baru: Go mengunduh + memverifikasi SHA256, lalu keluar dan
 * helper PowerShell mengganti .exe dan menjalankan ulang aplikasi. Promise
 * resolve segera setelah helper ter-spawn (aplikasi akan restart sendiri).
 */
export async function installDesktopUpdate(info: DesktopUpdateInfo): Promise<void> {
  const fn = window.go?.main?.App?.InstallDesktopUpdate;
  if (!fn) throw new Error('Pemasangan pembaruan tidak tersedia di versi ini.');
  await fn(info);
}

/** Berlangganan progres unduhan update dari Go (`desktop:update-progress`). */
export function onDesktopUpdateProgress(
  cb: (payload: { version: string; percent: number }) => void,
): () => void {
  const runtime = window.runtime;
  if (!runtime?.EventsOn) return () => {};
  const off = runtime.EventsOn('desktop:update-progress', (data: unknown) => {
    const p = (data ?? {}) as { version?: string; percent?: number };
    cb({ version: p.version ?? '', percent: p.percent ?? 0 });
  });
  return () => {
    if (typeof off === 'function') off();
  };
}
