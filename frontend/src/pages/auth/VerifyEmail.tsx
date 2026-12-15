import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AuthShell } from '@/components/AuthShell';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';

type State = 'loading' | 'ok' | 'error';

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [state, setState] = useState<State>('loading');
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    if (!token) {
      setState('error');
      return;
    }
    api
      .post('/auth/verify-email', { token })
      .then(() => setState('ok'))
      .catch(() => setState('error'));
  }, [token]);

  return (
    <AuthShell title="Verifikasi email" subtitle="Mengonfirmasi alamat email akun lo.">
      <div className="rounded-2xl border border-border bg-card p-6 text-center" role="status">
        {state === 'loading' && (
          <>
            <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" />
            <p className="mt-3 text-sm text-muted-foreground">Memverifikasi…</p>
          </>
        )}
        {state === 'ok' && (
          <>
            <CheckCircle2 className="mx-auto h-8 w-8 text-success" />
            <p className="mt-3 font-medium">Email terverifikasi</p>
            <p className="mt-1 text-sm text-muted-foreground">Akun lo siap dipakai sepenuhnya.</p>
            <Button asChild className="mt-4">
              <Link to="/login">Lanjut masuk</Link>
            </Button>
          </>
        )}
        {state === 'error' && (
          <>
            <XCircle className="mx-auto h-8 w-8 text-destructive" />
            <p className="mt-3 font-medium">Link tidak valid atau sudah kedaluwarsa</p>
            <p className="mt-1 text-sm text-muted-foreground">Minta link baru dari halaman akun setelah masuk, atau daftar ulang.</p>
            <Button asChild variant="secondary" className="mt-4">
              <Link to="/login">Ke halaman masuk</Link>
            </Button>
          </>
        )}
      </div>
    </AuthShell>
  );
}
