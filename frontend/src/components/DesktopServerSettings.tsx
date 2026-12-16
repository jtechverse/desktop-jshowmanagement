import { Radar, Server } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { FieldError, Spinner } from '@/components/ui/feedback';
import { Input, Label } from '@/components/ui/input';
import {
  applyServerEndpoint,
  DEFAULT_API_BASE_URL,
  getConfiguredServerOrigin,
  isLoopbackHost,
  normalizeServerEndpoint,
} from '@/lib/api';
import { clearDesktopSessionSafe } from '@/lib/desktopAuth';
import { useIsDesktopApp } from '@/lib/platform';
import { resetSocket } from '@/lib/socket';
import { useAuthStore } from '@/stores/auth';

async function probeApiBase(apiBase: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  try {
    const res = await fetch(`${apiBase.replace(/\/$/, '')}/health`, { signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Desktop-only server picker: keep using the production platform, or point
 * this desktop app at a SERVER JSHOWMANAGEMENT LOKAL instance on the LAN
 * (host/IP + port of the device running it). Switching signs out of the
 * previous server first — accounts and sessions are per-server.
 */
export function DesktopServerSettings({
  onApplied,
  reloadAfterSwitch = false,
}: {
  onApplied?: (origin: string | null) => void;
  reloadAfterSwitch?: boolean;
}) {
  const logout = useAuthStore((s) => s.logout);
  const [currentOrigin, setCurrentOrigin] = useState<string | null>(() => getConfiguredServerOrigin());
  const [value, setValue] = useState(() => getConfiguredServerOrigin() ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const desktopApp = useIsDesktopApp();

  if (!desktopApp) return null;

  const discover = async () => {
    setBusy(true);
    setError(null);
    try {
      const fn = window.go?.main?.App?.DiscoverLocalServers;
      if (!fn) throw new Error('unsupported');
      const list = await fn();
      const first = list?.[0];
      if (!first) {
        setError('Tidak ada server lokal yang terdeteksi di jaringan ini. Pastikan SERVER JSHOWMANAGEMENT LOKAL sedang berjalan, lalu coba lagi.');
        return;
      }
      const origin = `http://${first.ip}:${first.webPort}`;
      setValue(origin);
      toast.success(`Server lokal terdeteksi di ${origin} — tekan “Pakai server lokal ini” untuk menggunakannya.`);
    } catch {
      setError('Deteksi otomatis tidak tersedia di versi desktop ini. Isi IP/port secara manual ya.');
    } finally {
      setBusy(false);
    }
  };

  const switchTo = async (nextOrigin: string | null) => {
    if (nextOrigin) {
      try {
        if (isLoopbackHost(new URL(nextOrigin).hostname)) {
          setError('Tidak boleh menggunakan localhost. Gunakan IP LAN perangkat yang menjalankan server lokal (mis. 192.168.1.20).');
          return;
        }
      } catch {
        // Normalized origins always parse; ignore defensive check failures.
      }
    }
    if (nextOrigin === currentOrigin) {
      toast.info(nextOrigin ? 'Kamu sudah memakai server lokal ini.' : 'Kamu sudah memakai server utama.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const apiBase = nextOrigin ? `${nextOrigin}/api` : DEFAULT_API_BASE_URL;
      if (!(await probeApiBase(apiBase))) {
        setError(
          nextOrigin
            ? 'Server lokal tidak terjangkau. Periksa IP/port dan pastikan SERVER JSHOWMANAGEMENT LOKAL sedang berjalan di jaringan yang sama.'
            : 'Server utama tidak terjangkau. Periksa koneksi internet lalu coba lagi.',
        );
        return;
      }
      // Accounts/sessions belong to one server: sign out of the old one
      // (Go-side stored session included), drop the socket, then repoint.
      await logout().catch(() => {});
      resetSocket();
      applyServerEndpoint(nextOrigin);
      clearDesktopSessionSafe();
      setCurrentOrigin(nextOrigin);
      setValue(nextOrigin ?? '');
      onApplied?.(nextOrigin);
      toast.success(
        nextOrigin
          ? 'Aplikasi sekarang terhubung ke server lokal. Masuk dengan email/username dan kata sandi akun yang dibuat pemegang server lokal.'
          : 'Aplikasi sekarang terhubung ke server utama JSHOWMANAGEMENT.',
      );
      if (reloadAfterSwitch) window.location.reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-2xl border border-border bg-surface/60 p-4">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <Server className="h-4 w-4 text-primary" />
        Server untuk aplikasi desktop ini
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Saat ini: <b className="text-foreground">{currentOrigin ?? 'Server utama JSHOWMANAGEMENT'}</b>
        {currentOrigin ? ` (${currentOrigin})` : ''}. Isi alamat SERVER JSHOWMANAGEMENT LOKAL di jaringan yang
        sama — contoh <span className="font-mono text-foreground">http://192.168.1.20:4310</span> — lalu masuk
        dengan email/username &amp; kata sandi akun yang dibuat pemegang server lokal.
      </p>
      <div className="space-y-2">
        <Label htmlFor="desktop-server-url">IP / host + port server lokal</Label>
        <Input
          id="desktop-server-url"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="192.168.1.20:4310"
          autoComplete="off"
          inputMode="url"
        />
      </div>
      <FieldError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={busy || !value.trim()}
          onClick={() => {
            const normalized = normalizeServerEndpoint(value);
            if (!normalized) {
              setError('Alamat server tidak valid. Contoh: 192.168.1.20:4310 atau http://192.168.1.20:4310');
              return;
            }
            void switchTo(normalized.origin);
          }}
        >
          {busy && <Spinner />} Pakai server lokal ini
        </Button>
        <Button type="button" variant="secondary" size="sm" disabled={busy || !currentOrigin} onClick={() => void switchTo(null)}>
          Kembali ke server utama
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void discover()}>
          <Radar /> Deteksi otomatis
        </Button>
      </div>
    </div>
  );
}
