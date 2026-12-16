import { MonitorPlay, Pencil, Play, Plus, Save, Trash2, Zap } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldError, Skeleton, Spinner } from '@/components/ui/feedback';
import { Input, Label } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api, apiErrorMessage } from '@/lib/api';
import { connectSocket } from '@/lib/socket';
import { isDesktopApp } from '@/lib/platform';
import {
  createResolumeMarker,
  deleteResolumeMarker,
  getResolumeStatusSafe,
  listResolumeMarkers,
  loadResolumeSettings,
  saveResolumeSettings,
  setResolumeBackend,
  testTrigger,
  updateResolumeMarker,
  type ResolumeSettings,
  type ResolumeStatus,
} from '@/lib/resolume';
import type { ResolumeMarker, Rundown, RundownDetail } from '@/lib/types';
import { cn, formatTimecode, parseTimecode } from '@/lib/utils';

const EMPTY_FORM = {
  name: '',
  triggerType: 'timecode' as 'timecode' | 'segment_start',
  timecode: '00:01:00',
  segmentId: '',
  layer: '1',
  clip: '1',
  value: '1',
  oscAddress: '',
  enabled: true,
};

export function ResolumePage() {
  const [desktop] = useState(() => isDesktopApp());
  const [rundowns, setRundowns] = useState<Rundown[]>([]);
  const [rundownId, setRundownId] = useState('');
  const [segments, setSegments] = useState<Array<{ id: number; title: string }>>([]);
  const [markers, setMarkers] = useState<ResolumeMarker[]>([]);
  const [loading, setLoading] = useState(true);
  const [markersLoading, setMarkersLoading] = useState(false);
  const [settings, setSettings] = useState<ResolumeSettings>({ host: '127.0.0.1', port: 7000, feedbackPort: 7110 });
  const [status, setStatus] = useState<ResolumeStatus | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ResolumeMarker | null>(null);

  const loadMarkers = useCallback(async (id: number, opts: { silent?: boolean } = {}) => {
    // Silent refreshes (polls/socket events) must not flash the skeleton
    // or toast errors over data the user is already looking at.
    if (!opts.silent) setMarkersLoading(true);
    try {
      setMarkers(await listResolumeMarkers(id));
    } catch (err) {
      if (!opts.silent) toast.error(apiErrorMessage(err, 'Gagal memuat marker Resolume.'));
    } finally {
      if (!opts.silent) setMarkersLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const list = await api.get<Rundown[]>('/rundowns');
        if (!alive) return;
        setRundowns(list.data);
        if (list.data.length) setRundownId(String(list.data[0]!.id));
        if (desktop) {
          setSettings(await loadResolumeSettings());
        }
      } catch (err) {
        if (alive) toast.error(apiErrorMessage(err, 'Gagal memuat data.'));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [desktop]);

  useEffect(() => {
    const id = Number(rundownId);
    if (!id) return;
    void loadMarkers(id);
    if (desktop) setResolumeBackend(id);
    let alive = true;
    api
      .get<RundownDetail>(`/rundowns/${id}`)
      .then((r) => {
        if (alive) setSegments(r.data.segments.map((s) => ({ id: s.id, title: s.title })));
      })
      .catch(() => alive && setSegments([]));
    // Primary updates come from the socket (markers-updated in the editor
    // room); the 30s silent poll is only a safety net. Neither may flash
    // skeletons/toasts over the table the user is reading.
    const socket = connectSocket();
    const onMarkersUpdated = (payload: { rundownId?: number }) => {
      if (payload?.rundownId === id) void loadMarkers(id, { silent: true });
    };
    const joinEditor = () => {
      socket.emit('editor:join', { rundownId: id });
    };
    socket.on('resolume:markers-updated', onMarkersUpdated);
    socket.on('connect', joinEditor);
    if (socket.connected) joinEditor();
    const poll = setInterval(() => {
      if (desktop) setResolumeBackend(id);
      void loadMarkers(id, { silent: true });
    }, 30_000);
    return () => {
      alive = false;
      clearInterval(poll);
      socket.off('resolume:markers-updated', onMarkersUpdated);
      socket.off('connect', joinEditor);
    };
  }, [rundownId, desktop, loadMarkers]);

  useEffect(() => {
    if (!desktop) return;
    const pollStatus = () => {
      void getResolumeStatusSafe().then((st) => {
        // Skip the state write (and re-render) when nothing changed.
        if (st) setStatus((prev) => (JSON.stringify(prev) === JSON.stringify(st) ? prev : st));
      });
    };
    pollStatus();
    const t = setInterval(pollStatus, 2_000);
    return () => clearInterval(t);
  }, [desktop]);

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setError(null);
  };

  const parseForm = (): Parameters<typeof createResolumeMarker>[1] | null => {
    setError(null);
    const layer = Number(form.layer);
    const clip = Number(form.clip);
    const value = Number(form.value);
    if (Number.isNaN(value)) {
      setError('Value OSC harus angka.');
      return null;
    }
    if (!form.oscAddress.trim()) {
      if (!Number.isInteger(layer) || layer < 1) {
        setError('Layer harus bilangan bulat mulai 1.');
        return null;
      }
      if (!Number.isInteger(clip) || clip < 1) {
        setError('Clip harus bilangan bulat mulai 1.');
        return null;
      }
    }
    if (form.triggerType === 'timecode') {
      const timecodeSec = parseTimecode(form.timecode);
      if (timecodeSec === null) {
        setError('Format timecode tidak valid. Contoh: 00:02:30.5 atau 02:30.');
        return null;
      }
      return {
        name: form.name.trim(),
        triggerType: 'timecode',
        timecodeSec,
        segmentId: null,
        layer: Number.isInteger(layer) ? layer : 1,
        clip: Number.isInteger(clip) ? clip : 1,
        value,
        oscAddress: form.oscAddress.trim() || null,
        enabled: form.enabled,
      };
    }
    const segmentId = Number(form.segmentId);
    if (!segmentId) {
      setError('Pilih segmen pemicu terlebih dahulu.');
      return null;
    }
    return {
      name: form.name.trim(),
      triggerType: 'segment_start',
      timecodeSec: null,
      segmentId,
      layer: Number.isInteger(layer) ? layer : 1,
      clip: Number.isInteger(clip) ? clip : 1,
      value,
      oscAddress: form.oscAddress.trim() || null,
      enabled: form.enabled,
    };
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const id = Number(rundownId);
    if (!id) {
      setError('Pilih rundown terlebih dahulu.');
      return;
    }
    const input = parseForm();
    if (!input) return;
    setBusy(true);
    try {
      if (editingId) {
        await updateResolumeMarker(id, editingId, input);
        toast.success('Marker diperbarui');
      } else {
        await createResolumeMarker(id, input);
        toast.success('Marker dibuat — desktop akan menyinkronkannya otomatis');
      }
      resetForm();
      void loadMarkers(id);
      if (desktop) setResolumeBackend(id);
    } catch (err) {
      setError(apiErrorMessage(err, 'Gagal menyimpan marker.'));
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (m: ResolumeMarker) => {
    setEditingId(m.id);
    setError(null);
    setForm({
      name: m.name,
      triggerType: m.triggerType === 'segment_start' ? 'segment_start' : 'timecode',
      timecode: m.timecodeSec === null ? '00:01:00' : formatTimecode(m.timecodeSec),
      segmentId: m.segmentId === null ? '' : String(m.segmentId),
      layer: String(m.layer),
      clip: String(m.clip),
      value: String(m.value),
      oscAddress: m.oscAddress ?? '',
      enabled: m.enabled,
    });
  };

  const toggleEnabled = async (m: ResolumeMarker, enabled: boolean) => {
    try {
      await updateResolumeMarker(m.rundownId, m.id, {
        name: m.name,
        triggerType: m.triggerType === 'segment_start' ? 'segment_start' : 'timecode',
        timecodeSec: m.timecodeSec,
        segmentId: m.segmentId,
        layer: m.layer,
        clip: m.clip,
        value: m.value,
        oscAddress: m.oscAddress,
        enabled,
      });
      setMarkers((prev) => prev.map((x) => (x.id === m.id ? { ...x, enabled } : x)));
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal mengubah marker.'));
    }
  };

  const fireTest = async (m: ResolumeMarker) => {
    setTestingId(String(m.id));
    try {
      await testTrigger({
        id: String(m.id),
        name: m.name,
        timecodeSec: m.timecodeSec ?? 0,
        layer: m.layer,
        clip: m.clip,
        value: m.value,
        oscAddress: m.oscAddress ?? '',
        enabled: m.enabled,
      });
      toast.success('Osc terkirim ke Resolume');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengirim OSC.');
    } finally {
      setTestingId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await deleteResolumeMarker(deleteTarget.rundownId, deleteTarget.id);
      toast.success('Marker dihapus');
      setDeleteTarget(null);
      void loadMarkers(deleteTarget.rundownId);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal menghapus marker.'));
    } finally {
      setBusy(false);
    }
  };

  const persistSettings = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await saveResolumeSettings({
        host: settings.host.trim(),
        port: Number(settings.port),
        feedbackPort: Number(settings.feedbackPort ?? 7110),
      });
      toast.success('Koneksi Resolume disimpan');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan koneksi.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-5">
      <div>
        <h1 className="flex items-center gap-2.5 font-display text-2xl font-bold tracking-tight sm:text-3xl">
          <MonitorPlay className="h-7 w-7 text-primary" /> Resolume OSC
        </h1>
        <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted-foreground">
          Marker dibuat di sini (web atau desktop) dan tersimpan di backend per rundown. Aplikasi desktop
          menyinkronkannya otomatis ke sesi live yang dipilih operator: marker timecode menembak saat posisi
          show melewatinya, marker segmen menembak setiap kali segmennya menjadi aktif.
        </p>
      </div>

      {desktop && status && (
        <Card>
          <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-5 text-sm" role="status">
            <span className="flex items-center gap-2">
              <span className={cn('h-2 w-2 rounded-full', status.running ? 'bg-success' : 'bg-muted-foreground')} aria-hidden />
              {status.running ? (status.paused ? 'Show ditahan — sinkron dijeda' : 'Sinkron ke sesi live') : 'Tidak ada sesi live'}
            </span>
            <span className="font-mono tabular-nums text-muted-foreground">posisi {formatTimecode(status.positionSec)}</span>
            <span className="text-muted-foreground">terpicu sesi ini: <b className="text-foreground">{status.firedCount}</b></span>
            {status.lastFired && (
              <span className="font-mono text-xs text-primary">
                terakhir: {status.lastFired.name || status.lastFired.address}
              </span>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Rundown</CardTitle>
            </CardHeader>
            <CardContent>
              <Label htmlFor="res-rundown">Rundown untuk marker</Label>
              <Select value={rundownId} onValueChange={setRundownId} disabled={rundowns.length === 0}>
                <SelectTrigger id="res-rundown" className="mt-1.5">
                  <SelectValue placeholder={rundowns.length ? 'Pilih rundown' : 'Tidak ada rundown'} />
                </SelectTrigger>
                <SelectContent>
                  {rundowns.map((r) => (
                    <SelectItem key={r.id} value={String(r.id)}>
                      {r.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CardContent>
          </Card>

          {desktop ? (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Koneksi Resolume (mesin ini)</CardTitle>
              </CardHeader>
              <CardContent>
                <form onSubmit={persistSettings} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <Label htmlFor="res-host">Host / IP Resolume</Label>
                    <Input id="res-host" value={settings.host} onChange={(e) => setSettings({ ...settings, host: e.target.value })} placeholder="127.0.0.1" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="res-port">Port OSC</Label>
                    <Input id="res-port" type="number" min={1} max={65535} value={settings.port} onChange={(e) => setSettings({ ...settings, port: Number(e.target.value) })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="res-feedback-port">Port feedback OSC (status blackout/mute)</Label>
                    <Input
                      id="res-feedback-port"
                      type="number"
                      min={1}
                      max={65535}
                      value={settings.feedbackPort ?? 7110}
                      onChange={(e) => setSettings({ ...settings, feedbackPort: Number(e.target.value) })}
                    />
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Di Resolume: Preferences → OSC → OSC Input ON (default 7000). Agar status Blackout &amp; Mute
                    Master Audio terbaca realtime di Showtime, aktifkan juga OSC Output di Preferences → OSC dengan
                    tujuan (destination) ke komputer ini pada port feedback di atas.
                  </p>
                  <Button type="submit" disabled={busy} className="w-full">
                    {busy && <Spinner />} <Save /> Simpan koneksi
                  </Button>
                </form>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="pt-5 text-sm leading-relaxed text-muted-foreground">
                Pengaturan host/port OSC dan eksekusi trigger berjalan di **aplikasi desktop**. Marker yang
                dibuat di web ini akan disinkronkan otomatis ke desktop operator yang membuka sesi rundown
                yang sama. Mapping lokal versi lama di mesin desktop tetap dihormati bila rundown ini belum
                punya marker backend.
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Zap className="h-4 w-4 text-primary" /> {editingId ? 'Ubah marker' : 'Tambah marker'}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={submit} className="space-y-3.5" noValidate>
                <div className="space-y-1.5">
                  <Label htmlFor="marker-name">Nama (opsional)</Label>
                  <Input id="marker-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="mis. Bumper pembuka" />
                </div>
                <div className="space-y-1.5">
                  <Label>Jenis pemicu</Label>
                  <Select
                    value={form.triggerType}
                    onValueChange={(v) => setForm({ ...form, triggerType: v as 'timecode' | 'segment_start' })}
                  >
                    <SelectTrigger aria-label="Jenis pemicu"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="timecode">Pada timecode show</SelectItem>
                      <SelectItem value="segment_start">Saat segmen dimulai</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {form.triggerType === 'timecode' ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="marker-tc">Timecode show (HH:MM:SS)</Label>
                    <Input id="marker-tc" value={form.timecode} onChange={(e) => setForm({ ...form, timecode: e.target.value })} placeholder="00:02:30" className="font-mono tabular-nums" />
                    <p className="text-xs text-muted-foreground">Posisi elapsed show (tidak termasuk HOLD) saat clip terpicu.</p>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor="marker-segment">Segmen pemicu</Label>
                    <Select value={form.segmentId} onValueChange={(v) => setForm({ ...form, segmentId: v })}>
                      <SelectTrigger id="marker-segment"><SelectValue placeholder="Pilih segmen" /></SelectTrigger>
                      <SelectContent>
                        {segments.map((s, i) => (
                          <SelectItem key={s.id} value={String(s.id)}>
                            {i + 1}. {s.title}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">Menembak setiap segmen ini menjadi aktif (termasuk saat BACK ke segmen).</p>
                  </div>
                )}
                <div className="grid grid-cols-3 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="marker-layer">Layer</Label>
                    <Input id="marker-layer" type="number" min={1} value={form.layer} onChange={(e) => setForm({ ...form, layer: e.target.value })} inputMode="numeric" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="marker-clip">Clip</Label>
                    <Input id="marker-clip" type="number" min={1} value={form.clip} onChange={(e) => setForm({ ...form, clip: e.target.value })} inputMode="numeric" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="marker-value">Value</Label>
                    <Input id="marker-value" type="number" step="0.01" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="marker-addr">Alamat OSC kustom (opsional)</Label>
                  <Input id="marker-addr" value={form.oscAddress} onChange={(e) => setForm({ ...form, oscAddress: e.target.value })} placeholder="/composition/layers/1/clips/2/connect" className="font-mono text-xs" />
                  <p className="text-xs text-muted-foreground">Kosong = otomatis dari layer &amp; clip. Value 1 = trigger, 0 = lepas.</p>
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[#FF6A00]"
                    checked={form.enabled}
                    onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                  />
                  Marker aktif
                </label>
                <FieldError message={error} />
                <div className="flex gap-2">
                  <Button type="submit" className="flex-1" disabled={busy || !rundownId}>
                    {busy && <Spinner />} {editingId ? 'Simpan perubahan' : <><Plus /> Tambah marker</>}
                  </Button>
                  {editingId && (
                    <Button type="button" variant="outline" onClick={resetForm}>
                      Batal
                    </Button>
                  )}
                </div>
              </form>
            </CardContent>
          </Card>
        </div>

        <Card className="min-w-0">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Marker rundown ini ({markers.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {!rundownId ? (
              <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                Pilih rundown untuk melihat markernya.
              </p>
            ) : markersLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : markers.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                Belum ada marker. Contoh: timecode <span className="font-mono text-foreground">00:02:30</span> →
                layer <span className="font-mono text-foreground">1</span> clip <span className="font-mono text-foreground">5</span>,
                atau pemicu segmen untuk bumper tiap segmen tertentu mulai.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs uppercase tracking-wider text-muted-foreground">
                      <th className="py-2 pr-3 font-semibold">Pemicu</th>
                      <th className="py-2 pr-3 font-semibold">Target</th>
                      <th className="py-2 pr-3 font-semibold">Value</th>
                      <th className="py-2 pr-3 font-semibold">Aktif</th>
                      <th className="py-2 text-right font-semibold">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {markers.map((m) => (
                      <tr key={m.id} className={cn('border-b border-border/60 last:border-0', !m.enabled && 'opacity-50')}>
                        <td className="py-3 pr-3">
                          <span className="block font-mono font-semibold tabular-nums">
                            {m.triggerType === 'segment_start' ? (m.segmentTitle ?? `Segmen #${m.segmentId}`) : formatTimecode(m.timecodeSec ?? 0)}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {m.name || (m.triggerType === 'segment_start' ? 'saat segmen dimulai' : 'timecode')}
                          </span>
                        </td>
                        <td className="py-3 pr-3">
                          <span className="block font-medium">{m.oscAddress ? 'OSC kustom' : `Layer ${m.layer} · Clip ${m.clip}`}</span>
                          <span className="block max-w-[260px] truncate font-mono text-xs text-muted-foreground">
                            {m.oscAddress || `/composition/layers/${m.layer}/clips/${m.clip}/connect`}
                          </span>
                        </td>
                        <td className="py-3 pr-3 font-mono tabular-nums">{m.value}</td>
                        <td className="py-3 pr-3">
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-[#FF6A00]"
                            checked={m.enabled}
                            onChange={(e) => void toggleEnabled(m, e.target.checked)}
                            aria-label={`Aktifkan marker ${m.name || m.id}`}
                          />
                        </td>
                        <td className="py-3">
                          <span className="flex justify-end gap-1">
                            {desktop && (
                              <Button variant="ghost" size="icon" className="h-8 w-8" disabled={testingId === String(m.id)} onClick={() => void fireTest(m)} aria-label="Tembak tes ke Resolume">
                                {testingId === String(m.id) ? <Spinner /> : <Play />}
                              </Button>
                            )}
                            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => startEdit(m)} aria-label="Ubah marker">
                              <Pencil />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive" onClick={() => setDeleteTarget(m)} aria-label="Hapus marker">
                              <Trash2 />
                            </Button>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              Desktop menyinkronkan marker ini otomatis setiap 5 detik dari backend dan menembakkannya
              saat sesi rundown yang sama sedang live di aplikasi desktop operator.
            </p>
          </CardContent>
        </Card>
      </div>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Hapus marker ini?"
        description="Marker tidak lagi disinkronkan ke desktop dan tidak akan terpicu ke Resolume."
        confirmLabel="Hapus marker"
        destructive
        loading={busy}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
