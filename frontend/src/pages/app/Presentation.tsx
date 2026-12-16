import {
  ChevronLeft,
  ChevronRight,
  FileUp,
  Maximize,
  Pause,
  Play,
  Presentation as PresentationIcon,
  RefreshCw,
  Square,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldError, Skeleton, Spinner } from '@/components/ui/feedback';
import { Input, Label } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api, apiErrorMessage } from '@/lib/api';
import { useIsDesktopApp } from '@/lib/platform';
import {
  endPresentation,
  getPresentationState,
  getSlidePreview,
  nextSlide,
  pickPresentationFile,
  preparePresentation,
  resumePresentation,
  prevSlide,
  pushPresentationToken,
  showSlide,
  startPresentation as startPresentationBinding,
  togglePresentationFullscreen,
  type PresentationState,
} from '@/lib/presentation';
import type { Rundown } from '@/lib/types';
import { cn } from '@/lib/utils';

export function PresentationPage() {
  const desktop = useIsDesktopApp();
  const [rundowns, setRundowns] = useState<Rundown[]>([]);
  const [rundownId, setRundownId] = useState('');
  const [filePath, setFilePath] = useState('');
  const [state, setState] = useState<PresentationState | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [endOpen, setEndOpen] = useState(false);
  const [autoPlay, setAutoPlay] = useState(false);
  const [autoSec, setAutoSec] = useState('8');
  const stateRef = useRef<PresentationState | null>(null);
  stateRef.current = state;
  const endedNotifiedRef = useRef<number | null>(null);

  const applyState = useCallback(async (s: PresentationState) => {
    setState(s);
    if (s.loaded) {
      try {
        const url = await getSlidePreview(s.current);
        setPreviewUrl(url);
      } catch {
        setPreviewUrl(null);
      }
    } else {
      setPreviewUrl(null);
    }
  }, []);

  /**
   * Re-sync with the backend session: if the owner disabled this
   * presentation (or it ended elsewhere), stop local playback and reset
   * the page instead of showing a stale LIVE state. When nothing is
   * started locally, a manual refresh re-attaches to a live session.
   */
  const checkPresentationSession = useCallback(
    async (manual: boolean) => {
      if (manual) setBusy('refresh');
      try {
        const local = await getPresentationState();
        if (local.started && local.rundownId) {
          const cur = await api
            .get<{ presentation: { id: number } | null }>(`/rundowns/${local.rundownId}/presentations/current`)
            .catch(() => null);
          const liveId = cur?.data?.presentation?.id ?? null;
          if (liveId === null || liveId !== local.backendId) {
            if (endedNotifiedRef.current !== local.backendId) {
              endedNotifiedRef.current = local.backendId;
              await endPresentation().catch(() => {});
              const fresh = await getPresentationState();
              await applyState(fresh);
              setAutoPlay(false);
              toast.warning('Sesi presentasi sudah dinonaktifkan owner — halaman diperbarui.');
            }
            return;
          }
          if (manual) toast.success('Sesi presentasi masih live');
          return;
        }
        if (!manual) return;
        const resumed = await resumePresentation();
        await applyState(resumed);
        if (resumed.started) {
          toast.success(resumed.resumed ? 'Sesi presentasi dilanjutkan' : 'Terhubung ke sesi presentasi live');
        } else {
          toast.info('Belum ada sesi presentasi live.');
        }
      } catch {
        if (manual) toast.error('Gagal memuat ulang sesi presentasi.');
      } finally {
        if (manual) setBusy(null);
      }
    },
    [applyState],
  );

  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    (async () => {
      try {
        const [list, current] = await Promise.all([
          api.get<Rundown[]>('/rundowns'),
          getPresentationState(),
        ]);
        if (!alive) return;
        setRundowns(list.data);
        let effective = current;
        // Crash/close recovery: if a previous run left a live presentation
        // on the server, re-attach to it automatically instead of forcing
        // the operator to start over (the backend would refuse a second
        // live session anyway).
        if (!current.started) {
          try {
            const resumed = await resumePresentation();
            if (resumed.started) {
              effective = resumed;
              if (resumed.resumed) {
                toast.success(`Sesi presentasi "${resumed.title}" dilanjutkan otomatis`);
              }
            }
          } catch {
            // Nothing to resume (no record / not logged in yet) — normal flow.
          }
        }
        if (!alive) return;
        if (effective.rundownId) setRundownId(String(effective.rundownId));
        await applyState(effective);
      } catch (err) {
        if (alive) setError(apiErrorMessage(err, 'Gagal memuat data presentasi.'));
      }
    })();
    return () => {
      alive = false;
    };
  }, [desktop, applyState]);

  // Keep the Go-side backend token fresh (access tokens rotate every 15 min).
  useEffect(() => {
    if (!desktop) return;
    pushPresentationToken();
    const t = setInterval(pushPresentationToken, 30_000);
    return () => clearInterval(t);
  }, [desktop]);

  // Auto-refresh: notice owner-disabled sessions within seconds while live.
  useEffect(() => {
    if (!desktop || !state?.started) return;
    const t = setInterval(() => void checkPresentationSession(false), 5000);
    return () => clearInterval(t);
  }, [desktop, state?.started, checkPresentationSession]);

  // Auto-play: advance automatically while enabled and not on the last slide.
  useEffect(() => {
    if (!autoPlay || !state?.loaded) return;
    const seconds = Math.max(1, Number(autoSec) || 8);
    const t = setInterval(() => {
      const s = stateRef.current;
      if (!s?.loaded) return;
      if (s.current >= s.slideCount - 1) {
        setAutoPlay(false);
        return;
      }
      void nextSlide().then(applyState).catch(() => setAutoPlay(false));
    }, seconds * 1000);
    return () => clearInterval(t);
  }, [autoPlay, autoSec, state?.loaded, applyState]);

  if (!desktop) {
    return (
      <div className="space-y-5">
        <Header />
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center py-14 text-center">
            <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 text-primary">
              <PresentationIcon className="h-7 w-7" />
            </span>
            <h2 className="mt-4 font-display text-xl font-bold">Hanya di aplikasi desktop</h2>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
              Playback PPT/PDF berjalan lokal di aplikasi desktop JSHOWMANAGEMENT (Go + Wails): file dirender
              menjadi gambar slide di komputer operator, lalu frame slide dikirim realtime ke web dan stage
              monitor. Buka halaman ini dari aplikasi desktop untuk memutar presentasi.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const run = async (label: string, fn: () => Promise<PresentationState>) => {
    setBusy(label);
    setError(null);
    try {
      const s = await fn();
      await applyState(s);
      return s;
    } catch (err) {
      const msg = err instanceof Error ? err.message : apiErrorMessage(err, 'Aksi presentasi gagal.');
      setError(msg);
      toast.error(msg);
      return null;
    } finally {
      setBusy(null);
    }
  };

  const pick = async () => {
    setBusy('pick');
    setError(null);
    try {
      const path = await pickPresentationFile();
      if (path) setFilePath(path);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memilih file.');
    } finally {
      setBusy(null);
    }
  };

  const prepare = () => {
    if (!filePath) {
      setError('Pilih file .ppt, .pptx, atau .pdf terlebih dahulu.');
      return;
    }
    void run('prepare', async () => {
      const prepared = await preparePresentation(filePath);
      toast.success(`${prepared.slideCount} slide/halaman siap`);
      return getPresentationState();
    });
  };

  const start = () => {
    const id = Number(rundownId);
    if (!id) {
      setError('Pilih rundown tujuan terlebih dahulu.');
      return;
    }
    void run('start', async () => {
      const s = await startPresentationBinding(id);
      toast.success('Presentasi live — frame terkirim ke web & stage monitor');
      return s;
    });
  };

  const end = async () => {
    setBusy('end');
    try {
      await endPresentation();
      const s = await getPresentationState();
      await applyState(s);
      toast.success('Presentasi selesai');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengakhiri presentasi.');
    } finally {
      setBusy(null);
      setEndOpen(false);
      setAutoPlay(false);
    }
  };

  const started = Boolean(state?.started);
  const slides = state?.slides ?? [];
  const current = state?.current ?? 0;

  return (
    <div className="space-y-5">
      <Header />

      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">1 · Rundown tujuan</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <Label htmlFor="pres-rundown">Rundown</Label>
              <Select value={rundownId} onValueChange={setRundownId} disabled={started || rundowns.length === 0}>
                <SelectTrigger id="pres-rundown">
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
              <p className="text-xs text-muted-foreground">
                Presentasi terikat ke rundown ini. Atur mode tampilannya per layar dari tab Stage Monitor di editor rundown.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">2 · File presentasi</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex gap-2">
                <Input readOnly value={filePath || state?.fileName || ''} placeholder="Belum ada file" aria-label="File presentasi" className="min-w-0 flex-1" />
                <Button variant="secondary" onClick={() => void pick()} disabled={busy !== null || started}>
                  {busy === 'pick' ? <Spinner /> : <FileUp />} Pilih…
                </Button>
              </div>
              <Button className="w-full" variant="outline" onClick={prepare} disabled={busy !== null || started || !filePath}>
                {busy === 'prepare' && <Spinner />} Render semua slide
              </Button>
              <p className="text-xs leading-relaxed text-muted-foreground">
                PPT/PPTX dirender lewat Microsoft PowerPoint di komputer ini; PDF lewat browser Chromium.
                Render hanya terjadi sekali — membuka file yang sama berikutnya langsung terpakai dari cache lokal.
              </p>
              {state?.loaded && (
                <p className="text-sm">
                  <b>{state.title}</b> · {state.slideCount} slide/halaman
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">3 · Tayang</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {!started ? (
                <>
                  <Button className="w-full" size="lg" onClick={start} disabled={busy !== null || !state?.loaded}>
                    {busy === 'start' && <Spinner />} <Play /> Mulai tayang ke web &amp; stage monitor
                  </Button>
                  <Button
                    className="w-full"
                    variant="outline"
                    onClick={() => void checkPresentationSession(true)}
                    disabled={busy !== null}
                  >
                    {busy === 'refresh' ? <Spinner /> : <RefreshCw />} Muat ulang / periksa sesi live
                  </Button>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2" role="status">
                    <Badge variant="live" className="animate-pulse">LIVE</Badge>
                    <span className="text-sm text-muted-foreground">Slide {current + 1} dari {state?.slideCount}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Label htmlFor="auto-sec" className="shrink-0">Autoplay</Label>
                    <Input
                      id="auto-sec"
                      type="number"
                      min={1}
                      max={300}
                      value={autoSec}
                      onChange={(e) => setAutoSec(e.target.value)}
                      className="w-20"
                      aria-label="Interval autoplay dalam detik"
                    />
                    <span className="text-sm text-muted-foreground">detik/slide</span>
                    <Button variant={autoPlay ? 'secondary' : 'outline'} onClick={() => setAutoPlay((v) => !v)} aria-pressed={autoPlay}>
                      {autoPlay ? <Pause /> : <Play />} {autoPlay ? 'Jeda' : 'Putar'}
                    </Button>
                  </div>
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={() => void checkPresentationSession(true)}
                    disabled={busy !== null}
                  >
                    {busy === 'refresh' ? <Spinner /> : <RefreshCw />} Muat ulang sesi
                  </Button>
                  <Button variant="destructive" className="w-full" onClick={() => setEndOpen(true)}>
                    <Square /> Akhiri presentasi
                  </Button>
                </>
              )}
              <FieldError message={error} />
            </CardContent>
          </Card>
        </div>

        <Card className="overflow-hidden">
          <CardHeader className="flex-row items-center justify-between pb-3">
            <CardTitle className="text-base">Pratinjau operator</CardTitle>
            <Button variant="outline" size="sm" onClick={togglePresentationFullscreen}>
              <Maximize /> Layar penuh
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {previewUrl ? (
              <div className="overflow-hidden rounded-2xl border border-border bg-black">
                <img src={previewUrl} alt={`Slide ${current + 1}`} className="aspect-video w-full object-contain" />
              </div>
            ) : (
              <div className="flex aspect-video items-center justify-center rounded-2xl border border-dashed border-border bg-black/40 text-center text-sm text-muted-foreground">
                {state?.loaded ? 'Memuat pratinjau…' : 'Pilih file lalu Render untuk melihat pratinjau slide.'}
              </div>
            )}

            <div className="flex items-center justify-center gap-2">
              <Button
                variant="outline"
                size="lg"
                disabled={busy !== null || !state?.loaded || current === 0}
                onClick={() => void run('prev', prevSlide)}
                aria-label="Slide sebelumnya"
              >
                {busy === 'prev' ? <Spinner /> : <ChevronLeft />} Sebelumnya
              </Button>
              <span className="min-w-28 text-center font-mono text-sm tabular-nums" aria-live="polite">
                {state?.loaded ? `${current + 1} / ${state.slideCount}` : '— / —'}
              </span>
              <Button
                size="lg"
                disabled={busy !== null || !state?.loaded || current >= (state?.slideCount ?? 1) - 1}
                onClick={() => void run('next', nextSlide)}
                aria-label="Slide berikutnya"
              >
                Berikutnya {busy === 'next' ? <Spinner /> : <ChevronRight />}
              </Button>
            </div>

            {slides.length > 0 && (
              <div className="flex flex-wrap justify-center gap-1.5" aria-label="Pilih slide">
                {slides.map((s) => (
                  <button
                    key={s.index}
                    type="button"
                    onClick={() => void run('goto', () => showSlide(s.index))}
                    aria-pressed={s.index === current}
                    aria-label={`Ke slide ${s.index + 1}`}
                    className={cn(
                      'h-9 min-w-9 rounded-lg border px-2 font-mono text-xs font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      s.index === current
                        ? 'border-transparent bg-brand-gradient text-white'
                        : 'border-border bg-surface text-muted-foreground hover:border-primary/50 hover:text-foreground',
                    )}
                  >
                    {s.index + 1}
                  </button>
                ))}
              </div>
            )}
            <p className="text-center text-xs text-muted-foreground">
              {started
                ? 'Slide yang tampil di sini sama persis dengan yang dikirim ke web & stage monitor.'
                : 'Slide hanya terkirim setelah tombol Mulai tayang ditekan.'}
            </p>
          </CardContent>
        </Card>
      </div>

      <ConfirmDialog
        open={endOpen}
        onOpenChange={setEndOpen}
        title="Akhiri presentasi live?"
        description="Stage monitor kembali menampilkan rundown (atau menunggu slide berikutnya). Sesi presentasi ditutup di backend."
        confirmLabel="Akhiri presentasi"
        destructive
        loading={busy === 'end'}
        onConfirm={() => void end()}
      />
    </div>
  );
}

function Header() {
  return (
    <div>
      <h1 className="flex items-center gap-2.5 font-display text-2xl font-bold tracking-tight sm:text-3xl">
        <PresentationIcon className="h-7 w-7 text-primary" /> Presentasi
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Putar PPT/PDF dari desktop ini — pratinjau slide otomatis terkirim realtime ke web dan stage monitor.
      </p>
    </div>
  );
}
