import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { AuthShell } from '@/components/AuthShell';
import { DesktopServerSettings } from '@/components/DesktopServerSettings';
import { GoogleButton, OrDivider } from '@/components/GoogleButton';
import { Button } from '@/components/ui/button';
import { FieldError, Spinner } from '@/components/ui/feedback';
import { Input, Label } from '@/components/ui/input';
import { apiErrorCode, apiErrorMessage, getConfiguredServerOrigin } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';

export function LoginPage() {
  const login = useAuthStore((s) => s.login);
  const currentUser = useAuthStore((s) => s.user);
  const booted = useAuthStore((s) => s.booted);
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [customServerOrigin, setCustomServerOrigin] = useState<string | null>(() => getConfiguredServerOrigin());

  const from = (location.state as { from?: string } | null)?.from ?? '/app';

  // Already authenticated (e.g. session restored by the desktop shell):
  // there is nothing to log in to.
  if (booted && currentUser) return <Navigate to={from} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(email.trim(), password);
      toast.success('Selamat datang kembali');
      navigate(from, { replace: true });
    } catch (err) {
      setError(apiErrorMessage(err, 'Email atau kata sandi salah.'));
      if (apiErrorCode(err) === 'EMAIL_NOT_VERIFIED') {
        toast.error('Email belum terverifikasi', {
          action: { label: 'Kirim ulang', onClick: () => navigate('/forgot-password') },
        });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Masuk ke JSHOWMANAGEMENT" subtitle="Kendali rundown dan show live lo dari satu tempat.">
      <div className="mb-5">
        <DesktopServerSettings onApplied={setCustomServerOrigin} />
      </div>
      {customServerOrigin ? (
        <p className="mb-5 rounded-xl border border-border bg-surface/60 px-3.5 py-2.5 text-sm text-muted-foreground" role="status">
          Mode server lokal: masuk dengan email/username &amp; kata sandi akun yang dibuat pemegang SERVER JSHOWMANAGEMENT LOKAL.
        </p>
      ) : (
        <>
          <GoogleButton label="Masuk dengan Google" />
          <div className="my-5">
            <OrDivider />
          </div>
        </>
      )}
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="space-y-2">
          <Label htmlFor="email">Email atau username</Label>
          <Input id="email" type="text" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nama@email.com atau username" />
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Kata sandi</Label>
            {!customServerOrigin && (
              <Link to="/forgot-password" className="text-sm text-primary hover:underline">
                Lupa kata sandi?
              </Link>
            )}
          </div>
          <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••••••" />
        </div>
        <FieldError message={error} />
        <Button type="submit" className="w-full" size="lg" disabled={busy}>
          {busy && <Spinner />} Masuk
        </Button>
      </form>
      {customServerOrigin ? (
        <p className="mt-5 text-center text-sm text-muted-foreground">
          Belum punya akun lokal? Minta dibuatkan oleh pemegang SERVER JSHOWMANAGEMENT LOKAL.
        </p>
      ) : (
        <p className="mt-5 text-center text-sm text-muted-foreground">
          Belum punya akun?{' '}
          <Link to="/register" className="font-medium text-primary hover:underline">
            Daftar gratis
          </Link>
        </p>
      )}
    </AuthShell>
  );
}
