import { BadgeCheck, MailWarning, MonitorSmartphone, RefreshCw, ShieldCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DesktopServerSettings } from '@/components/DesktopServerSettings';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldError, Spinner } from '@/components/ui/feedback';
import { Input, Label } from '@/components/ui/input';
import { api, apiErrorMessage } from '@/lib/api';
import { desktopAppInfo, useIsDesktopApp } from '@/lib/platform';
import { checkDesktopUpdate } from '@/lib/update';
import { useAuthStore } from '@/stores/auth';
import type { SubscriptionMe } from '@/lib/types';

export function AccountPage() {
  const desktopApp = useIsDesktopApp();
  const user = useAuthStore((s) => s.user);
  const setSession = useAuthStore((s) => s.setSession);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [logoutAllOpen, setLogoutAllOpen] = useState(false);
  const [resending, setResending] = useState(false);
  const [googleAccount, setGoogleAccount] = useState(false);
  const [sub, setSub] = useState<SubscriptionMe | null>(null);
  const [appInfo, setAppInfo] = useState<{ version: string; platform: string; goVersion: string } | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  useEffect(() => {
    api.get<SubscriptionMe>('/billing/subscription/me').then((r) => setSub(r.data)).catch(() => {});
    void desktopAppInfo().then(setAppInfo);
    // Heuristic: password change is the only way to know — the API returns
    // PASSWORD_NOT_SET for Google-only accounts; we probe via me endpoint
    // fields only, so default to password account UI and let the API decide.
    setGoogleAccount(false);
  }, []);

  const submitChange = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 12) return setError('Kata sandi baru minimal 12 karakter.');
    if (newPassword !== confirm) return setError('Konfirmasi kata sandi tidak sama.');
    setBusy(true);
    try {
      const res = await api.post<{ user: NonNullable<typeof user>; accessToken: string }>('/auth/password/change', {
        currentPassword,
        newPassword,
      });
      setSession({ user: res.data.user, accessToken: res.data.accessToken });
      setCurrentPassword('');
      setNewPassword('');
      setConfirm('');
      toast.success('Kata sandi diubah — sesi lain dikeluarkan');
    } catch (err) {
      setError(apiErrorMessage(err, 'Gagal mengubah kata sandi.'));
    } finally {
      setBusy(false);
    }
  };

  const resendVerification = async () => {
    setResending(true);
    try {
      const res = await api.post<{ status: string }>('/auth/verify-email/resend');
      toast.success(res.data.status === 'already_verified' ? 'Email sudah terverifikasi' : 'Link verifikasi dikirim ulang ke email kamu');
      if (res.data.status === 'already_verified') {
        const me = await api.get<NonNullable<typeof user>>('/auth/me');
        useAuthStore.setState({ user: me.data });
      }
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal mengirim ulang verifikasi.'));
    } finally {
      setResending(false);
    }
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const info = await checkDesktopUpdate();
      if (info?.updateAvailable) {
        toast.success(`Versi ${info.version} tersedia — pasang dari banner pembaruan di atas.`);
      } else if (info) {
        toast.success(`Aplikasi sudah menggunakan versi terbaru (v${info.currentVersion}).`);
      } else {
        toast.info('Pemeriksaan pembaruan tidak tersedia.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memeriksa pembaruan. Periksa koneksi lalu coba lagi.');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const confirmLogoutAll = async () => {
    try {
      await api.post('/auth/logout-all');
      toast.success('Semua sesi telah dikeluarkan');
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal mengeluarkan semua sesi.'));
    } finally {
      setLogoutAllOpen(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">Akun &amp; Keamanan</h1>
        <p className="mt-1 text-sm text-muted-foreground">Profil, verifikasi email, kata sandi, dan sesi aktif.</p>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-center gap-4 pt-6">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-gradient font-display text-lg font-bold text-white">
            {user?.name?.slice(0, 2).toUpperCase() ?? 'J'}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-lg font-bold">{user?.name}</p>
            <p className="truncate text-sm text-muted-foreground">
              {user?.email}
              {user?.username ? <span className="text-primary"> · @{user.username}</span> : null}
            </p>
          </div>
          {user?.emailVerified ? (
            <Badge variant="success">
              <BadgeCheck className="h-3.5 w-3.5" /> Email terverifikasi
            </Badge>
          ) : (
            <Badge variant="warning">Email belum diverifikasi</Badge>
          )}
        </CardContent>
        {!user?.emailVerified && (
          <CardContent className="pt-0">
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
              <MailWarning className="h-4 w-4 shrink-0 text-warning" />
              <span className="flex-1">Verifikasi email agar akun aman dan bisa memulihkan akses kapan saja.</span>
              <Button size="sm" variant="secondary" onClick={() => void resendVerification()} disabled={resending}>
                {resending && <Spinner />} Kirim ulang link
              </Button>
            </div>
          </CardContent>
        )}
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="h-4 w-4 text-primary" /> Ubah kata sandi
            </CardTitle>
          </CardHeader>
          <CardContent>
            {googleAccount ? (
              <p className="text-sm text-muted-foreground">Akun ini masuk dengan Google — kata sandi diatur di akun Google kamu.</p>
            ) : (
              <form onSubmit={submitChange} className="space-y-3.5" noValidate>
                <div className="space-y-1.5">
                  <Label htmlFor="current-password">Kata sandi sekarang</Label>
                  <Input id="current-password" type="password" autoComplete="current-password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="new-password">Kata sandi baru</Label>
                  <Input id="new-password" type="password" autoComplete="new-password" required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Minimal 12 karakter" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="confirm-password">Konfirmasi</Label>
                  <Input id="confirm-password" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                </div>
                <FieldError message={error} />
                <Button type="submit" disabled={busy}>
                  {busy && <Spinner />} Ubah kata sandi
                </Button>
                <p className="text-xs text-muted-foreground">Sesi lain di semua perangkat akan dikeluarkan. Sesi di halaman ini tetap masuk.</p>
              </form>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Langganan</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Plan saat ini: <b className="text-foreground">{sub?.plan.name ?? '…'}</b>
                {sub?.isPaidActive ? ' (aktif)' : ' (free tier)'}.
              </p>
              <Button asChild variant="secondary" className="mt-3">
                <Link to="/app/billing">Kelola langganan</Link>
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <MonitorSmartphone className="h-4 w-4 text-primary" /> Aplikasi
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm text-muted-foreground">
              <p>
                {desktopApp
                  ? `Kamu membuka aplikasi desktop JSHOWMANAGEMENT${appInfo ? ` v${appInfo.version} (${appInfo.platform}, Go ${appInfo.goVersion})` : ''}.`
                  : 'Kamu membuka versi web. Aplikasi desktop (Go + Wails) memakai tampilan yang sama persis.'}
              </p>
              {desktopApp && (
                <Button variant="secondary" size="sm" onClick={() => void handleCheckUpdate()} disabled={checkingUpdate}>
                  <RefreshCw className={checkingUpdate ? 'animate-spin' : undefined} />
                  {checkingUpdate ? 'Memeriksa…' : 'Periksa pembaruan'}
                </Button>
              )}
              <DesktopServerSettings reloadAfterSwitch />
              <Button variant="destructive" onClick={() => setLogoutAllOpen(true)}>
                Keluar dari semua perangkat
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={logoutAllOpen}
        onOpenChange={setLogoutAllOpen}
        title="Keluar dari semua perangkat?"
        description="Semua sesi di semua browser dan aplikasi desktop akan langsung tidak berlaku, termasuk sesi ini."
        confirmLabel="Ya, keluarkan semua"
        destructive
        onConfirm={() => void confirmLogoutAll()}
      />
    </div>
  );
}
