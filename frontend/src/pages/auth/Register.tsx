import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { AuthShell } from '@/components/AuthShell';
import { GoogleButton, OrDivider } from '@/components/GoogleButton';
import { Button } from '@/components/ui/button';
import { FieldError, Spinner } from '@/components/ui/feedback';
import { Input, Label } from '@/components/ui/input';
import { apiErrorMessage } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';

export function RegisterPage() {
  const register = useAuthStore((s) => s.register);
  const currentUser = useAuthStore((s) => s.user);
  const booted = useAuthStore((s) => s.booted);
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (booted && currentUser) return <Navigate to="/app" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 12) {
      setError('Kata sandi minimal 12 karakter.');
      return;
    }
    setBusy(true);
    try {
      await register(name.trim(), email.trim(), password);
      toast.success('Akun dibuat. Cek email untuk verifikasi.');
      navigate('/app', { replace: true });
    } catch (err) {
      setError(apiErrorMessage(err, 'Pendaftaran gagal. Coba lagi.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Buat akun" subtitle="Gratis untuk memulai. Naik plan kapan saja saat show lo membesar.">
      <GoogleButton label="Daftar dengan Google" />
      <div className="my-5">
        <OrDivider />
      </div>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="space-y-2">
          <Label htmlFor="name">Nama</Label>
          <Input id="name" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Show Manager" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nama@email.com" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Kata sandi</Label>
          <Input id="password" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Minimal 12 karakter" />
          <p className="text-xs text-muted-foreground">Minimal 12 karakter. Kata sandi yang panjang jauh lebih kuat daripada yang rumit.</p>
        </div>
        <FieldError message={error} />
        <Button type="submit" className="w-full" size="lg" disabled={busy}>
          {busy && <Spinner />} Buat akun
        </Button>
      </form>
      <p className="mt-5 text-center text-sm text-muted-foreground">
        Sudah punya akun?{' '}
        <Link to="/login" className="font-medium text-primary hover:underline">
          Masuk
        </Link>
      </p>
    </AuthShell>
  );
}
