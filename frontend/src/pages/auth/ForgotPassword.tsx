import { CheckCircle2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AuthShell } from '@/components/AuthShell';
import { Button } from '@/components/ui/button';
import { FieldError, Spinner } from '@/components/ui/feedback';
import { Input, Label } from '@/components/ui/input';
import { api, apiErrorMessage } from '@/lib/api';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.post('/auth/password/forgot', { email: email.trim() });
      setSent(true);
    } catch (err) {
      setError(apiErrorMessage(err, 'Permintaan gagal. Coba lagi.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Lupa kata sandi" subtitle="Kami kirimkan link reset ke email lo bila akunnya ada.">
      {sent ? (
        <div className="rounded-2xl border border-success/40 bg-success/10 p-5 text-center" role="status">
          <CheckCircle2 className="mx-auto h-8 w-8 text-success" />
          <p className="mt-3 text-sm leading-relaxed">
            Kalau akun dengan email itu ada, link reset sudah dikirim. Cek inbox (dan folder spam), link berlaku 30 menit.
          </p>
          <Button asChild variant="secondary" className="mt-4">
            <Link to="/login">Kembali masuk</Link>
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor="email">Email akun</Label>
            <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nama@email.com" />
          </div>
          <FieldError message={error} />
          <Button type="submit" className="w-full" size="lg" disabled={busy}>
            {busy && <Spinner />} Kirim link reset
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
