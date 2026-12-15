import { Loader2 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { BrandMark } from '@/components/Brand';
import { useAuthStore } from '@/stores/auth';

/**
 * Landing page after the Google OAuth callback redirect.
 * The backend set the HttpOnly refresh cookie; we exchange it for a
 * session here. No tokens ever appear in the URL.
 */
export function AuthCallbackPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const boot = useAuthStore((s) => s.boot);
  const setSession = useAuthStore((s) => s.setSession);
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const error = params.get('error');
    if (error) {
      toast.error('Masuk dengan Google gagal. Coba lagi.');
      navigate('/login', { replace: true });
      return;
    }
    void (async () => {
      // Force a fresh exchange: clear booted, then boot() runs silentRefresh.
      useAuthStore.setState({ booted: false, user: null });
      await boot();
      const user = useAuthStore.getState().user;
      if (user) {
        toast.success('Berhasil masuk dengan Google');
        navigate('/app', { replace: true });
      } else {
        navigate('/login', { replace: true });
      }
      void setSession;
    })();
  }, [boot, navigate, params, setSession]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-4 text-center">
      <BrandMark className="h-12 w-12" />
      <Loader2 className="h-6 w-6 animate-spin text-primary" aria-label="Menyelesaikan masuk dengan Google" />
      <p className="text-sm text-muted-foreground">Menyelesaikan proses masuk…</p>
    </div>
  );
}
