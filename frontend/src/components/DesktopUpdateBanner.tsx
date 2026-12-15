import { Download, RefreshCw, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  checkDesktopUpdate,
  DESKTOP_UPDATE_EVENT,
  installDesktopUpdate,
  onDesktopUpdateProgress,
  type DesktopUpdateInfo,
} from '@/lib/update';
import { isDesktopApp } from '@/lib/platform';

/**
 * Banner pembaruan aplikasi desktop (hanya tampil di aplikasi desktop).
 * Pemeriksaan otomatis berjalan sekali setelah layout termuat; banner juga
 * merespons event window dari tombol "Periksa pembaruan" di halaman Akun.
 * Update wajib (mandatory) tidak bisa ditutup — tapi aplikasi tetap bisa
 * dipakai normal sampai pengguna memasangnya.
 */
const dismissKey = (version: string) => `jshow-update-dismissed:${version}`;

export function DesktopUpdateBanner() {
  const [info, setInfo] = useState<DesktopUpdateInfo | null>(null);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [percent, setPercent] = useState(0);
  const checkedRef = useRef(false);

  useEffect(() => {
    if (!isDesktopApp()) return;

    const onAvailable = (e: Event) => {
      const detail = (e as CustomEvent<DesktopUpdateInfo>).detail;
      if (!detail?.updateAvailable || !detail.version) return;
      // Remembered dismissal (per version, this device) — the user pressed
      // "Nanti saja" once; don't nag on every relaunch. Mandatory updates
      // always show. A newer version has a different key and re-appears.
      if (!detail.mandatory) {
        try {
          if (window.localStorage.getItem(dismissKey(detail.version)) === '1') return;
        } catch {
          // storage unavailable (privacy mode) — fall back to showing it
        }
      }
      setInfo(detail);
    };
    window.addEventListener(DESKTOP_UPDATE_EVENT, onAvailable);

    const offProgress = onDesktopUpdateProgress((p) => {
      setInstalling(true);
      setPercent(p.percent);
    });

    if (!checkedRef.current) {
      checkedRef.current = true;
      // Kegagalan pemeriksaan (offline, backend dev mati, dsb) diam saja —
      // pembaruan tidak boleh mengganggu penggunaan aplikasi.
      void checkDesktopUpdate().catch(() => {});
    }

    return () => {
      window.removeEventListener(DESKTOP_UPDATE_EVENT, onAvailable);
      offProgress();
    };
  }, []);

  if (!isDesktopApp() || !info || dismissedVersion === info.version) return null;

  const handleInstall = async () => {
    setInstalling(true);
    setPercent(0);
    try {
      await installDesktopUpdate(info);
      // Go akan keluar & menjalankan ulang aplikasi setelah helper
      // PowerShell mengganti .exe. Teks ini tampil selama proses itu.
      toast.info('Memasang pembaruan… aplikasi akan ditutup dan dibuka lagi otomatis.');
    } catch (err) {
      setInstalling(false);
      toast.error(
        err instanceof Error ? err.message : 'Gagal memasang pembaruan. Periksa koneksi lalu coba lagi.',
      );
    }
  };

  return (
    <div
      className="mb-5 rounded-2xl border border-primary/50 bg-primary/10 px-5 py-4"
      role={info.mandatory ? 'alert' : 'status'}
    >
      <div className="flex flex-wrap items-start gap-4">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
          {info.mandatory ? <TriangleAlert className="h-5 w-5" /> : <RefreshCw className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-display text-base font-bold">
            {info.mandatory
              ? `Pembaruan wajib tersedia — versi ${info.version}`
              : `Pembaruan aplikasi tersedia — versi ${info.version}`}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Versi yang berjalan: v{info.currentVersion}
            {info.notes ? ` · ${info.notes}` : ''}
          </p>
          {installing && (
            <div className="mt-3">
              <div
                className="h-2 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuenow={percent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Progres pemasangan pembaruan"
              >
                <div className="h-full bg-brand-gradient transition-[width] duration-300" style={{ width: `${percent}%` }} />
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                Mengunduh & memasang… {percent}%. Aplikasi akan ditutup dan dibuka lagi otomatis
                setelah selesai. Jangan matikan aplikasi secara paksa.
              </p>
            </div>
          )}
        </div>
        {!installing && (
          <div className="flex shrink-0 items-center gap-2">
            <Button size="sm" onClick={() => void handleInstall()}>
              <Download />
              Unduh & pasang
            </Button>
            {!info.mandatory && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setDismissedVersion(info.version);
                  try {
                    window.localStorage.setItem(dismissKey(info.version), '1');
                  } catch {
                    // in-memory dismissal above still applies for this run
                  }
                }}
              >
                Nanti saja
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
