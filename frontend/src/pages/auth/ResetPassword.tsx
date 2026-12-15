import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AuthShell } from '@/components/AuthShell';
import { Button } from '@/components/ui/button';
import { FieldError, Spinner } from '@/components/ui/feedback';
import { Input, Label } from '@/components/ui/input';
import { api, apiErrorMessage } from '@/lib/api';

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 12) return setError('Kata sandi minimal 12 karakter.');
    if (password !== confirm) return setError('Konfirmasi kata sandi tidak sama.');
    setBusy(true);
    try {
      await api.post('/auth/password/reset', { token, newPassword: password });
      toast.success('Kata sandi berhasil diubah. Silakan masuk lagi.');
      navigate('/login', { replace: true });
    } catch (err) {
      setError(apiErrorMessage(err, 'Link reset tidak valid atau sudah kedaluwarsa.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Atur ulang kata sandi" subtitle="Masukkan kata sandi baru untuk akun lo.">
      {!token ? (
        <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-5 text-sm" role="alert">
          Link reset tidak lengkap. Minta link baru dari halaman{' '}
          <Link to="/forgot-password" className="text-primary hover:underline">
            lupa kata sandi
          </Link>
          .
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor="newPassword">Kata sandi baru</Label>
            <Input id="newPassword" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Minimal 12 karakter" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="confirm">Konfirmasi kata sandi</Label>
            <Input id="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Ulangi kata sandi" />
          </div>
          <FieldError message={error} />
          <Button type="submit" className="w-full" size="lg" disabled={busy}>
            {busy && <Spinner />} Simpan kata sandi baru
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
