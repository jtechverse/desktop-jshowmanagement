import { AlertTriangle, MonitorSmartphone } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { BrandMark } from '@/components/Brand';
import { Badge } from '@/components/ui/badge';
import { API_BASE_URL } from '@/lib/api';
import { emitAck, getSocket } from '@/lib/socket';
import { computeTiming, serverNowMs } from '@/lib/time';
import type { MonitorDisplayMode, OutputState, PipPosition, PresentationDto } from '@/lib/types';
import { cn, formatClock, formatDuration } from '@/lib/utils';

type Gate = 'connecting' | 'ok' | 'invalid' | 'limit' | 'revoked' | 'error';

const PIP_POSITIONS: Record<PipPosition, string> = {
  'bottom-right': 'bottom-24 right-5',
  'bottom-left': 'bottom-24 left-5',
  'top-right': 'top-20 right-5',
  'top-left': 'top-20 left-5',
};

/**
 * Public stage monitor (/m/:token). No login: the token in the URL is the
 * credential. Joins via output:join, follows output:state pushes, and
 * resyncs periodically — same protocol as the reference platform.
 *
 * Presentation display modes (set per-output in the web editor):
 *  - rundown:      rundown timeline only (default)
 *  - presentation: current PPT/PDF slide fullscreen + rundown strip below
 *  - pip:          rundown timeline with the slide as a corner overlay
 * Frames are fetched from GET /outputs/:token/presentation-frame whenever
 * a presentation:update socket event announces a new frame sequence.
 */
export function MonitorPage() {
  const { token } = useParams();
  const [params] = useSearchParams();
  const transparent = params.get('bg') === 'transparent';
  const [gate, setGate] = useState<Gate>('connecting');
  const [state, setState] = useState<OutputState | null>(null);
  const [receivedAt, setReceivedAt] = useState(() => Date.now());
  const [nowClient, setNowClient] = useState(() => Date.now());
  const [presMode, setPresMode] = useState<MonitorDisplayMode>('rundown');
  const [overlayPrompter, setOverlayPrompter] = useState(false);
  const [overlayProdNotes, setOverlayProdNotes] = useState(false);
  const [overlayTechNotes, setOverlayTechNotes] = useState(false);
  const [pipPosition, setPipPosition] = useState<PipPosition>('bottom-right');
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [presLive, setPresLive] = useState<PresentationDto | null>(null);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stoppedRef = useRef(false);
  const modeRef = useRef<MonitorDisplayMode>('rundown');
  const frameUrlRef = useRef<string | null>(null);

  useEffect(() => {
    document.body.classList.add('monitor-page');
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => {
      document.body.classList.remove('monitor-page');
      meta.remove();
    };
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNowClient(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    modeRef.current = presMode;
  }, [presMode]);

  const fetchFrame = useCallback(
    async (seq: number) => {
      if (!token) return;
      try {
        const res = await fetch(`${API_BASE_URL}/outputs/${encodeURIComponent(token)}/presentation-frame?seq=${seq}`);
        if (!res.ok) return;
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        if (frameUrlRef.current) URL.revokeObjectURL(frameUrlRef.current);
        frameUrlRef.current = url;
        setFrameUrl(url);
      } catch {
        // Next presentation:update or resync retries.
      }
    },
    [token],
  );

  useEffect(() => {
    if (!token) return;
    stoppedRef.current = false;
    const socket = getSocket();

    const applyState = (s: OutputState) => {
      setState(s);
      setReceivedAt(Date.now());
      setGate('ok');
      const mode = s.displayMode ?? s.presentationMode;
      if (mode) setPresMode(mode);
      if (s.pipPosition) setPipPosition(s.pipPosition);
      if (s.overlayPrompter !== undefined) setOverlayPrompter(s.overlayPrompter);
      if (s.overlayProdNotes !== undefined) setOverlayProdNotes(s.overlayProdNotes);
      if (s.overlayTechNotes !== undefined) setOverlayTechNotes(s.overlayTechNotes);
      if (s.presentationLive !== undefined) setPresLive(s.presentationLive);
    };

    const refreshRestState = async (): Promise<OutputState | null> => {
      try {
        const res = await fetch(`${API_BASE_URL}/outputs/${encodeURIComponent(token)}/state`);
        if (!res.ok) return null;
        const st = (await res.json()) as OutputState;
        applyState(st);
        return st;
      } catch {
        return null;
      }
    };

    const join = async () => {
      const ack = await emitAck('output:join', { token });
      if (stoppedRef.current) return;
      if (ack.ok && ack.data?.state) {
        const st = ack.data.state as OutputState;
        applyState(st);
        if (st.displayMode === 'presentation' || st.displayMode === 'pip') {
          void fetchFrame(0);
        }
        return;
      }
      if (ack.code === 'OUTPUT_NOT_FOUND') {
        setGate('invalid');
        stoppedRef.current = true;
        return;
      }
      if (ack.code === 'OUTPUT_LIMIT_REACHED') {
        setGate('limit');
        stoppedRef.current = true;
        return;
      }
      if (!stoppedRef.current) {
        retryRef.current = setTimeout(join, 3_000);
      }
    };

    const onState = (s: OutputState) => applyState(s);
    const onRevoked = () => {
      setGate('revoked');
      stoppedRef.current = true;
    };
    const onPresentation = (payload: { frameSeq?: number }) => {
      // Always re-read the output's display mode first: it may have been
      // switched (rundown -> presentation/PiP) while this monitor was open.
      void (async () => {
        const st = await refreshRestState();
        const mode = st?.displayMode ?? st?.presentationMode ?? modeRef.current;
        if ((mode === 'presentation' || mode === 'pip') && typeof payload?.frameSeq === 'number') {
          void fetchFrame(payload.frameSeq);
        }
      })();
    };
    const onConnect = () => {
      void join();
    };

    // REST state first: carries this output's presentation display mode.
    void refreshRestState().then((st) => {
      const mode = st?.displayMode ?? st?.presentationMode;
      if (mode === 'presentation' || mode === 'pip') {
        void fetchFrame(0);
      }
    });

    socket.on('connect', onConnect);
    socket.on('output:state', onState);
    socket.on('output:revoked', onRevoked);
    socket.on('presentation:update', onPresentation);
    socket.connect();
    if (socket.connected) void join();

    const syncTimer = setInterval(() => {
      if (stoppedRef.current || !socket.connected) return;
      void emitAck('output:sync', {}).then((ack) => {
        if (ack.ok && ack.data?.state) applyState(ack.data.state as OutputState);
        else if (ack.code === 'OUTPUT_NOT_FOUND') setGate('invalid');
        else if (ack.code === 'OUTPUT_NOT_JOINED') void join();
      });
    }, 20_000);

    return () => {
      stoppedRef.current = true;
      if (retryRef.current) clearTimeout(retryRef.current);
      clearInterval(syncTimer);
      socket.off('connect', onConnect);
      socket.off('output:state', onState);
      socket.off('output:revoked', onRevoked);
      socket.off('presentation:update', onPresentation);
      if (frameUrlRef.current) {
        URL.revokeObjectURL(frameUrlRef.current);
        frameUrlRef.current = null;
      }
    };
  }, [token, fetchFrame]);

  const session = state?.session ?? null;
  const timing = session ? computeTiming(session, serverNowMs(session, receivedAt, nowClient)) : null;
  const remaining = timing
    ? timing.remainingSec
    : state?.remainingSec !== null && state?.remainingSec !== undefined
      ? Math.max(0, state.remainingSec - (nowClient - receivedAt) / 1000)
      : null;
  const holdElapsed = timing
    ? timing.holdElapsedSec
    : state
      ? state.holdElapsedSec + (state.phase === 'hold' ? (nowClient - receivedAt) / 1000 : 0)
      : 0;
  const phase = state?.phase ?? 'idle';
  const seg = state?.segment ?? null;
  const next = state?.next ?? null;
  const showFullscreenPresentation = presMode === 'presentation' && Boolean(frameUrl);
  const showPip = presMode === 'pip' && Boolean(frameUrl);

  const sessionSegments = session?.segments ?? [];
  const segFull = seg ? sessionSegments.find((s) => s.id === seg.id) : undefined;
  const nextFull = next ? sessionSegments.find((s) => s.id === next.id) : undefined;

  const overlayStrips =
    overlayPrompter || overlayProdNotes || overlayTechNotes ? (
      <div className="mb-3 space-y-2">
        {overlayPrompter && (
          <div className="rounded-xl border border-primary/40 bg-primary/10 px-4 py-3">
            <p className="text-[11px] font-bold uppercase tracking-widest text-primary">Prompter</p>
            <p className="mt-1 line-clamp-2 whitespace-pre-line text-sm leading-relaxed">{segFull?.prompterText?.trim() || '—'}</p>
          </div>
        )}
        {overlayProdNotes && (
          <div className="rounded-xl border border-border bg-surface/80 px-4 py-3">
            <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">Catatan produksi</p>
            <p className="mt-1 line-clamp-2 whitespace-pre-line text-sm leading-relaxed">{segFull?.notes?.trim() || '—'}</p>
          </div>
        )}
        {overlayTechNotes && (
          <div className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3">
            <p className="text-[11px] font-bold uppercase tracking-widest text-warning">Catatan teknis — LED &amp; crew live</p>
            <p className="mt-1 line-clamp-2 whitespace-pre-line text-sm leading-relaxed">{segFull?.avNotes?.trim() || '—'}</p>
          </div>
        )}
      </div>
    ) : null;

  const waitingView = (hint: string) => {
    const finished = state?.status === 'finished' || state?.status === 'cancelled';
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center" role="status">
        <BrandMark className="h-16 w-16 animate-pulse" />
        <p className="font-display text-3xl font-bold sm:text-4xl">
          {state?.status === 'finished' ? 'Show telah selesai' : state?.status === 'cancelled' ? 'Show dibatalkan' : 'Menunggu show dimulai'}
        </p>
        <p className="max-w-md text-sm text-muted-foreground">
          {finished ? 'Terima kasih telah mengikuti. Layar ini akan kembali menampilkan konten begitu show berikutnya dimulai.' : hint}
        </p>
      </div>
    );
  };

  const prompterView =
    phase === 'idle' || !seg ? (
      waitingView('Teks prompter MC akan tampil di sini mengikuti segmen aktif.')
    ) : (
      <div className="flex flex-1 flex-col justify-center py-8">
        <p className="text-xs font-bold uppercase tracking-widest text-primary">
          Prompter — {seg.title}
          {segFull?.category ? ` · ${segFull.category}` : ''}
        </p>
        <p className="mt-4 whitespace-pre-line font-display text-4xl font-semibold leading-[1.2] sm:text-5xl lg:text-6xl">
          {segFull?.prompterText?.trim() ? (
            segFull.prompterText
          ) : (
            <span className="text-muted-foreground">Belum ada teks prompter untuk segmen ini.</span>
          )}
        </p>
        {segFull?.notes && (
          <p className="mt-6 whitespace-pre-line text-lg leading-relaxed text-muted-foreground">{segFull.notes}</p>
        )}
        <p className="mt-10 border-t border-border pt-4 text-sm text-muted-foreground">
          Berikutnya: <b className="text-foreground">{next ? `${next.title} · ${formatDuration(next.durationSec)}` : '— segmen terakhir —'}</b>
        </p>
      </div>
    );

  const notesView = (kind: 'prod' | 'tech') => {
    const isProd = kind === 'prod';
    const label = isProd ? 'Catatan Produksi' : 'Catatan Teknis — Operator LED & Crew Live';
    const getText = (s: (typeof sessionSegments)[number] | undefined) =>
      isProd ? s?.notes?.trim() : s?.avNotes?.trim();
    if (phase === 'idle' || !seg) {
      return waitingView(`${label} akan tampil di sini mengikuti segmen aktif.`);
    }
    const upcoming = sessionSegments.slice((session?.currentSegmentIndex ?? 0) + 1);
    return (
      <div className="grid flex-1 items-start gap-4 py-6 lg:grid-cols-[1fr_360px]">
        <section className="rounded-2xl border border-primary/40 bg-primary/5 px-6 py-6">
          <p className="text-xs font-bold uppercase tracking-widest text-primary">{label}</p>
          <h1 className="mt-2 font-display text-3xl font-bold leading-tight sm:text-4xl">{seg.title}</h1>
          <p className="mt-1 font-mono text-sm tabular-nums text-muted-foreground">{formatDuration(seg.durationSec)}</p>
          <p className="mt-5 whitespace-pre-line text-xl leading-relaxed sm:text-2xl">
            {getText(segFull) || <span className="text-muted-foreground">Belum ada catatan untuk segmen ini.</span>}
          </p>
        </section>
        <aside className="space-y-3">
          <div className="rounded-2xl border border-border bg-surface/80 px-5 py-4">
            <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Berikutnya</p>
            <p className="mt-1 font-display text-lg font-semibold">{nextFull?.title ?? next?.title ?? '— segmen terakhir —'}</p>
            <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm text-muted-foreground">
              {nextFull ? getText(nextFull) || '—' : '—'}
            </p>
          </div>
          {upcoming.length > 0 && (
            <div className="rounded-2xl border border-border bg-surface/60 px-5 py-4">
              <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Segmen selanjutnya</p>
              <ul className="mt-2 space-y-1.5 text-sm">
                {upcoming.map((s) => (
                  <li key={s.id} className="flex items-center gap-2">
                    <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', getText(s) ? 'bg-warning' : 'bg-muted')} aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{s.title}</span>
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">{formatDuration(s.durationSec)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    );
  };

  return (
    <div className={cn('flex min-h-screen flex-col', transparent ? 'bg-transparent' : 'bg-background')}>
      <header className="flex items-center justify-between px-5 py-4 sm:px-8">
        <BrandMark className="h-11 w-11" />
        <span className="font-mono text-sm tabular-nums text-muted-foreground">{formatClock(new Date(nowClient))}</span>
      </header>

      {gate === 'connecting' && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center" role="status">
          <MonitorSmartphone className="h-10 w-10 animate-pulse text-primary" />
          <p className="font-display text-xl font-semibold">Menghubungkan ke show…</p>
          <p className="text-sm text-muted-foreground">Layar ini akan berganti otomatis mengikuti show.</p>
        </div>
      )}

      {(gate === 'invalid' || gate === 'revoked' || gate === 'limit' || gate === 'error') && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center" role="alert">
          <AlertTriangle className="h-10 w-10 text-warning" />
          <p className="font-display text-2xl font-bold">
            {gate === 'invalid' && 'Link monitor tidak ditemukan'}
            {gate === 'revoked' && 'Link monitor telah dicabut'}
            {gate === 'limit' && 'Slot monitor penuh'}
            {gate === 'error' && 'Koneksi bermasalah'}
          </p>
          <p className="max-w-md text-sm text-muted-foreground">
            {gate === 'limit'
              ? 'Jumlah layar yang terhubung ke rundown ini sudah mencapai batas plan. Tutup layar lain atau hubungi show manager.'
              : 'Minta link baru kepada show manager bila ini bukan kesalahan.'}
          </p>
        </div>
      )}

      {gate === 'ok' && state && (
        <main className="relative flex flex-1 flex-col px-5 pb-6 sm:px-8">
          {presMode === 'prompter' ? (
            prompterView
          ) : presMode === 'prod_notes' ? (
            notesView('prod')
          ) : presMode === 'tech_notes' ? (
            notesView('tech')
          ) : showFullscreenPresentation ? (
            <>
              <div className="flex flex-1 items-center justify-center overflow-hidden py-2">
                <img
                  src={frameUrl!}
                  alt="Slide presentasi yang sedang tayang"
                  className="max-h-[calc(100vh-240px)] w-full rounded-xl object-contain"
                />
              </div>
              {overlayStrips}
              <footer className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-surface/80 px-5 py-3">
                <span className="truncate text-sm">
                  <span className="text-muted-foreground">Rundown: </span>
                  <b>{seg?.title ?? '—'}</b>
                  {next && <span className="text-muted-foreground"> → {next.title}</span>}
                </span>
                <Badge variant={phase === 'hold' ? 'warning' : 'live'} className="uppercase tracking-widest">
                  {phase === 'hold' ? `Hold +${formatDuration(holdElapsed)}` : `Sisa ${formatDuration(Math.max(0, remaining ?? 0))}`}
                </Badge>
              </footer>
            </>
          ) : phase === 'idle' ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center" role="status">
              <BrandMark className="h-16 w-16 animate-pulse" />
              <p className="font-display text-3xl font-bold sm:text-4xl">Menunggu show dimulai</p>
              <p className="max-w-md text-sm text-muted-foreground">
                {state.status === 'finished'
                  ? 'Show telah selesai. Terima kasih telah mengikuti.'
                  : presMode !== 'rundown'
                    ? 'Slide presentasi dan rundown akan tampil di sini begitu show dimulai.'
                    : 'Layar ini akan menampilkan segmen aktif begitu controller menekan Mulai.'}
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
                {presLive && presMode === 'rundown' && (
                  <p className="mb-4 rounded-full border border-primary/50 bg-primary/10 px-4 py-1.5 text-xs font-medium text-primary" role="status">
                    Presentasi live: {presLive.title} — ubah mode monitor ini ke Presentasi/PiP di editor agar tampil di sini
                  </p>
                )}
                <Badge
                  variant={phase === 'hold' ? 'warning' : phase === 'warn' ? 'warning' : 'live'}
                  className="mb-5 px-4 py-1.5 text-sm uppercase tracking-widest"
                >
                  {phase === 'hold' ? 'Ditahan' : phase === 'warn' ? 'Segera pindah' : 'Live'}
                </Badge>
                <h1 className="max-w-5xl font-display text-4xl font-bold leading-[1.1] sm:text-6xl lg:text-7xl">{seg?.title ?? '—'}</h1>
                <p
                  className={cn(
                    'mt-6 font-mono text-7xl font-bold tabular-nums sm:text-8xl lg:text-9xl',
                    phase === 'hold' ? 'text-warning' : phase === 'warn' ? 'text-warning' : 'text-foreground',
                  )}
                  aria-label={phase === 'hold' ? `Ditahan ${formatDuration(holdElapsed)}` : `Sisa waktu ${formatDuration(Math.max(0, remaining ?? 0))}`}
                >
                  {phase === 'hold' ? `+${formatDuration(holdElapsed)}` : formatDuration(Math.max(0, remaining ?? 0))}
                </p>
                <p className="mt-3 font-mono text-base text-muted-foreground sm:text-lg">
                  {phase === 'hold' ? 'show ditahan' : `dari ${formatDuration(seg?.durationSec ?? 0)}`}
                </p>
                {seg && timing && (
                  <div className="mt-8 h-2.5 w-full max-w-3xl overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={Math.min(100, Math.round((timing.elapsedSec / Math.max(1, seg.durationSec)) * 100))} aria-valuemin={0} aria-valuemax={100}>
                    <div
                      className={cn('h-full transition-[width] duration-300', phase === 'hold' ? 'bg-warning' : phase === 'warn' ? 'bg-warning' : 'bg-brand-gradient')}
                      style={{ width: `${Math.min(100, Math.max(0, (timing.elapsedSec / Math.max(1, seg.durationSec)) * 100))}%` }}
                    />
                  </div>
                )}
              </div>
              {overlayStrips}
              <footer className="grid gap-3 rounded-2xl border border-border bg-surface/80 px-5 py-4 sm:grid-cols-2">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Berikutnya</p>
                  <p className="mt-1 truncate font-display text-lg font-semibold">{next?.title ?? '— segmen terakhir —'}</p>
                </div>
                <div className="sm:text-right">
                  <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Durasi berikutnya</p>
                  <p className="mt-1 font-mono text-lg tabular-nums">{next ? formatDuration(next.durationSec) : '—'}</p>
                </div>
              </footer>
            </>
          )}

          {showPip && (
            <img
              src={frameUrl!}
              alt="Slide presentasi (PiP)"
              className={cn(
                'pointer-events-none absolute z-10 aspect-video w-[34%] min-w-[220px] rounded-xl border border-primary/50 bg-black object-contain shadow-2xl',
                PIP_POSITIONS[pipPosition],
              )}
            />
          )}
        </main>
      )}
    </div>
  );
}
