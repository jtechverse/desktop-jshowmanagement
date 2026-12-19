import {
  CalendarClock,
  Check,
  Clapperboard,
  Copy,
  FileBarChart2,
  ListOrdered,
  Mail,
  MoreVertical,
  Play,
  Plus,
  Radio,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { FieldError, Skeleton, Spinner } from '@/components/ui/feedback';
import { Input, Label } from '@/components/ui/input';
import { api, apiErrorMessage } from '@/lib/api';
import { connectSocket, emitAck } from '@/lib/socket';
import type { PendingInvite, Rundown, SubscriptionMe } from '@/lib/types';
import { formatDateTime, formatDurationShort, initials } from '@/lib/utils';

export function DashboardPage() {
  const navigate = useNavigate();
  const [rundowns, setRundowns] = useState<Rundown[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Rundown | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [invites, setInvites] = useState<PendingInvite[]>([]);
  const [inviteBusy, setInviteBusy] = useState<string | null>(null);
  // Plan rundown cap (null = unlimited). Counts every rundown shown
  // here — owned + joined via invites — mirroring the server rule.
  const [maxRundowns, setMaxRundowns] = useState<number | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await api.get<Rundown[]>('/rundowns');
      setRundowns(res.data);
      return res.data;
    } catch (err) {
      setError(apiErrorMessage(err, 'Gagal memuat rundown.'));
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  const loadInvites = useCallback(async () => {
    try {
      const res = await api.get<PendingInvite[]>('/crew/invites/me');
      setInvites(res.data);
    } catch {
      setInvites([]);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadInvites();
    api
      .get<SubscriptionMe>('/billing/subscription/me')
      .then((r) => setMaxRundowns(r.data.limits.maxRundowns))
      .catch(() => setMaxRundowns(null));
  }, [load, loadInvites]);

  const atRundownLimit = maxRundowns !== null && rundowns.length >= maxRundowns;

  // Realtime: a new invitation for this user arrives via their personal room.
  useEffect(() => {
    const socket = connectSocket();
    const onInvited = () => {
      toast.info('Undangan rundown baru masuk');
      void loadInvites();
    };
    socket.on('crew:invited', onInvited);
    return () => {
      socket.off('crew:invited', onInvited);
    };
  }, [loadInvites]);

  const acceptInvite = async (invite: PendingInvite) => {
    setInviteBusy(`${invite.crewId}:accept`);
    try {
      await api.post(`/rundowns/${invite.rundownId}/crew/accept`);
      toast.success(`Kamu bergabung ke “${invite.rundownTitle}”`);
      void loadInvites();
      void load();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal menerima undangan.'));
    } finally {
      setInviteBusy(null);
    }
  };

  const declineInvite = async (invite: PendingInvite) => {
    setInviteBusy(`${invite.crewId}:decline`);
    try {
      await api.post(`/rundowns/${invite.rundownId}/crew/decline`);
      toast.success('Undangan ditolak');
      void loadInvites();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal menolak undangan.'));
    } finally {
      setInviteBusy(null);
    }
  };

  // Watch live sessions for the LIVE badges; refetch (debounced) on changes.
  useEffect(() => {
    const liveIds = rundowns.filter((r) => r.liveSessionId).map((r) => Number(r.liveSessionId));
    if (!liveIds.length) return;
    const socket = connectSocket();
    let cancelled = false;
    const schedule = () => {
      if (cancelled) return;
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => void load(), 600);
    };
    const join = () => {
      void emitAck('sessions:watch', { sessionIds: liveIds }).catch(() => {});
    };
    socket.on('connect', join);
    socket.on('session:update', schedule);
    socket.on('segment:start', schedule);
    socket.on('live-status:changed', schedule);
    if (socket.connected) join();
    return () => {
      cancelled = true;
      socket.off('connect', join);
      socket.off('session:update', schedule);
      socket.off('segment:start', schedule);
      socket.off('live-status:changed', schedule);
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
    // Re-subscribe when the set of live shows changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rundowns.map((r) => r.liveSessionId).join(','), load]);

  const submitCreate = async (e: FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      const res = await api.post<Rundown>('/rundowns', { title: title.trim() });
      toast.success('Rundown dibuat');
      setCreateOpen(false);
      setTitle('');
      navigate(`/app/rundowns/${res.data.id}/editor`);
    } catch (err) {
      setCreateError(apiErrorMessage(err, 'Gagal membuat rundown.'));
    } finally {
      setCreating(false);
    }
  };

  const duplicate = async (r: Rundown) => {
    try {
      const res = await api.post<Rundown>(`/rundowns/${r.id}/duplicate`);
      toast.success('Rundown diduplikasi');
      navigate(`/app/rundowns/${res.data.id}/editor`);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal menduplikasi rundown.'));
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/rundowns/${deleteTarget.id}`);
      toast.success('Rundown dihapus');
      setDeleteTarget(null);
      void load();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal menghapus rundown.'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">Rundown Saya</h1>
          <p className="mt-1 text-sm text-muted-foreground">Susun acara, jalankan show-nya, dan lihat laporannya.</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Button
            onClick={() => setCreateOpen(true)}
            disabled={atRundownLimit}
            title={atRundownLimit ? `Batas ${maxRundowns} rundown untuk plan kamu sudah tercapai` : undefined}
          >
            <Plus /> Rundown baru
          </Button>
          {atRundownLimit && (
            <p className="text-xs text-muted-foreground">
              Batas {maxRundowns} rundown (termasuk yang kamu gabung dari undangan) tercapai. Upgrade plan untuk menambah.
            </p>
          )}
        </div>
      </div>

      {invites.length > 0 && (
        <section aria-label="Undangan masuk" className="mt-6 rounded-2xl border border-primary/40 bg-primary/5 p-4 sm:p-5">
          <h2 className="flex items-center gap-2 font-display text-base font-bold">
            <Mail className="h-4 w-4 text-primary" /> Undangan bergabung ({invites.length})
          </h2>
          <ul className="mt-3 space-y-2">
            {invites.map((invite) => (
              <li
                key={invite.crewId}
                className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-4 py-3"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-bold">
                  {initials(invite.invitedBy.name)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {invite.invitedBy.name}
                    {invite.invitedBy.username && (
                      <span className="text-muted-foreground"> @{invite.invitedBy.username}</span>
                    )}{' '}
                    mengundangmu ke <b>{invite.rundownTitle}</b>
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    sebagai {invite.role} · {formatDateTime(invite.createdAt)}
                  </span>
                </span>
                <span className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={() => void acceptInvite(invite)}
                    disabled={inviteBusy !== null}
                  >
                    {inviteBusy === `${invite.crewId}:accept` ? <Spinner /> : <Check />} Terima
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void declineInvite(invite)}
                    disabled={inviteBusy !== null}
                  >
                    {inviteBusy === `${invite.crewId}:decline` ? <Spinner /> : <X />} Tolak
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {error && (
        <div className="mt-6 flex items-center justify-between gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm" role="alert">
          <span>{error}</span>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            Coba lagi
          </Button>
        </div>
      )}

      {loading ? (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-44" />
          ))}
        </div>
      ) : rundowns.length === 0 && !error ? (
        <Card className="mt-6 border-dashed">
          <CardContent className="flex flex-col items-center py-14 text-center">
            <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 text-primary">
              <Clapperboard className="h-7 w-7" />
            </span>
            <h2 className="mt-4 font-display text-lg font-semibold">Belum ada rundown</h2>
            <p className="mt-1.5 max-w-sm text-sm text-muted-foreground">
              Buat rundown pertama lo: tambah segmen, atur durasi dan cue MC, lalu jalankan show-nya live.
            </p>
            <Button className="mt-5" onClick={() => setCreateOpen(true)} disabled={atRundownLimit}>
              <Plus /> Buat rundown pertama
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {rundowns.map((r) => (
            <Card key={r.id} className="group transition-colors hover:border-primary/50">
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-2">
                  <CardTitle className="line-clamp-2 text-base leading-snug">{r.title}</CardTitle>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={`Aksi untuk ${r.title}`}>
                        <MoreVertical />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => navigate(`/app/rundowns/${r.id}/editor`)}>
                        <ListOrdered /> Buka editor
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => navigate(`/app/rundowns/${r.id}/showtime`)}>
                        <Play /> Showtime
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => navigate(`/app/rundowns/${r.id}/report`)}>
                        <FileBarChart2 /> Laporan show
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => void duplicate(r)}>
                        <Copy /> Duplikat
                      </DropdownMenuItem>
                      {r.myRole === 'owner' && (
                        <DropdownMenuItem destructive onSelect={() => setDeleteTarget(r)}>
                          <Trash2 /> Hapus
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {r.isLive ? (
                    <Badge variant="live" className="animate-pulse">
                      <Radio className="h-3 w-3" /> LIVE
                    </Badge>
                  ) : (
                    <Badge variant="secondary">Tidak live</Badge>
                  )}
                  {r.myRole && r.myRole !== 'owner' && <Badge variant="outline">{r.myRole}</Badge>}
                </div>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-xs text-muted-foreground">Segmen</dt>
                    <dd className="mt-0.5 font-semibold">{r.segmentCount ?? 0}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Total durasi</dt>
                    <dd className="mt-0.5 font-semibold">{formatDurationShort(r.totalDurationSec ?? 0)}</dd>
                  </div>
                  <div className="col-span-2 flex items-center gap-1.5 text-muted-foreground">
                    <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate text-xs">{r.scheduledStartAt ? formatDateTime(r.scheduledStartAt) : 'Jadwal belum diatur'}</span>
                  </div>
                </dl>
                <div className="mt-4 flex gap-2">
                  <Button asChild size="sm" className="flex-1">
                    <Link to={`/app/rundowns/${r.id}/editor`}>
                      <ListOrdered /> Editor
                    </Link>
                  </Button>
                  <Button asChild size="sm" variant={r.isLive ? 'default' : 'secondary'} className="flex-1">
                    <Link to={`/app/rundowns/${r.id}/showtime`}>
                      <Play /> {r.isLive ? 'Ikuti live' : 'Showtime'}
                    </Link>
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rundown baru</DialogTitle>
            <DialogDescription>Judul acara atau internal name rundown ini. Bisa diubah kapan saja di editor.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitCreate} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-title">Judul rundown</Label>
              <Input id="new-title" autoFocus required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="mis. JShow Sync Launch Night" />
            </div>
            <FieldError message={createError} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={creating || !title.trim()}>
                {creating && <Spinner />} Buat &amp; buka editor
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title={`Hapus “${deleteTarget?.title ?? ''}”?`}
        description="Rundown, segmen, kru, sesi, dan output monitor-nya ikut terhapus permanen. Tindakan ini tidak bisa dibatalkan."
        confirmLabel="Hapus rundown"
        destructive
        loading={deleting}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
