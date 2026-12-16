import { Chrome } from 'lucide-react';
import type { MouseEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { API_BASE_URL } from '@/lib/api';
import { onDesktopAuthComplete, startDesktopGoogleLogin } from '@/lib/desktopAuth';
import { useIsDesktopApp } from '@/lib/platform';
import { useAuthStore } from '@/stores/auth';
import type { AuthResponse } from '@/lib/types';

export function GoogleButton({ label = 'Lanjutkan dengan Google' }: { label?: string }) {
  const desktopApp = useIsDesktopApp();
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);

  const handleDesktopLogin = async (e: MouseEvent) => {
    e.preventDefault();
    let cleanup = () => {};
    const timeout = window.setTimeout(() => cleanup(), 5 * 60_000);
    const finish = (fn: () => void) => () => {
      window.clearTimeout(timeout);
      cleanup();
      fn();
    };
    cleanup = onDesktopAuthComplete(
      (payload: AuthResponse) =>
        finish(() => {
          setSession(payload);
          toast.success('Berhasil masuk dengan Google');
          navigate('/app', { replace: true });
        })(),
      (message) =>
        finish(() => {
          toast.error(message || 'Login dengan Google gagal.');
        })(),
    );
    try {
      await startDesktopGoogleLogin();
      toast.info('Browser dibuka — selesaikan masuk dengan Google di sana, lalu kembali ke aplikasi.');
    } catch (err) {
      window.clearTimeout(timeout);
      cleanup();
      toast.error(err instanceof Error ? err.message : 'Gagal membuka browser untuk login Google.');
    }
  };

  return (
    <Button asChild variant="secondary" className="w-full bg-white text-black hover:bg-white/90">
      <a
        href={`${API_BASE_URL}/auth/google`}
        onClick={desktopApp ? (e) => void handleDesktopLogin(e) : undefined}
      >
        <Chrome className="text-[#4285F4]" />
        {label}
      </a>
    </Button>
  );
}

export function OrDivider() {
  return (
    <div className="flex items-center gap-3" aria-hidden>
      <span className="h-px flex-1 bg-border" />
      <span className="text-xs text-muted-foreground">atau</span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}
