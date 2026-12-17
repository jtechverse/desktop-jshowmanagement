import { AlertTriangle, MonitorSmartphone, MousePointerClick, Timer } from 'lucide-react';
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
 *  - presentation: slide-only full viewport — no logo, clock, or rundown
 *                  strip; the browser is asked to go fullscreen (click or
 *                  the F key enters/exits; explicit overlay strips, when
 *                  enabled for this output, float over the slide bottom)
 *  - pip:          rundown timeline with the slide as a corner overlay
 * Frames load via GET /outputs/:token/presentation-frame addressed by
 * ?seq=&slideIndex=&presentationId= from the presentation:update socket
 * event: the browser preloads+decodes the exact slide offscreen and only
 * then swaps it in, so the previous slide stays put until the new one is
 * ready to paint.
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
  const [ping, setPing] = useState<{ message: string } | null>(null);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stoppedRef = useRef(false);
  const modeRef = useRef<MonitorDisplayMode>('rundown');
  const frameUrlRef = useRef<string | null>(null);
  // Highest frameSeq applied/announced; guards dedupe + out-of-order events.
  const frameSeqRef = useRef(0);
  // Generation counter for preloads: only the newest preload may swap in.
  const frameReqRef = useRef(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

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

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    onChange();
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const enterBrowserFullscreen = useCallback(async () => {
    if (document.fullscreenElement) return;
    try {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    } catch {
      try {
        await document.documentElement.requestFullscreen();
      } catch {
        // Browser refused (no user gesture yet) — the click hint stays visible.
      }
    }
  }, []);

  /**
   * Preload a slide frame offscreen and swap it in only once decoded.
   * Addressed URLs (?seq=&slideIndex=&presentationId=) are immutable-cacheable
   * on the backend, and the desktop pre-uploads neighboring slides, so most
   * advances are served from cache/preload instead of a fresh download.
   * The previous frame stays visible while the new one loads — no flicker,
   * no blank slide, no serial REST round-trip before the fetch even starts.
   */
  const preloadFrame = useCallback(
    (opts?: { seq?: number; slideIndex?: number; presentationId?: number }) => {
      if (!token) return;
      const reqId = ++frameReqRef.current;
      const params = new URLSearchParams();
      if (opts?.seq !== undefined) params.set('seq', String(opts.seq));
      if (opts?.slideIndex !== undefined) params.set('slideIndex', String(opts.slideIndex));
      if (opts?.presentationId !== undefined) params.set('presentationId', String(opts.presentationId));
      const qs = params.toString();
      const url = `${API_BASE_URL}/outputs/${encodeURIComponent(token)}/presentation-frame${qs ? `?${qs}` : ''}`;
      const attemptLoad = (attempt: number) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => {
          if (stoppedRef.current || frameReqRef.current !== reqId) return;
          frameUrlRef.current = url;
          setFrameUrl(url);
        };
        img.onerror = () => {
          // Keep the previous frame. One delayed retry covers transient
          // network/tunnel hiccups; the next update or resync retries too.
          if (attempt === 0 && !stoppedRef.current && frameReqRef.current === reqId) {
            setTimeout(() => {
              if (!stoppedRef.current && frameReqRef.current === reqId) attemptLoad(1);
            }, 700);
          }
        };
        img.src = url;
      };
      attemptLoad(0);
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
      if (mode) {
        modeRef.current = mode as MonitorDisplayMode;
        setPresMode(mode as MonitorDisplayMode);
      }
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
        if ((st.displayMode === 'presentation' || st.displayMode === 'pip') && !frameUrlRef.current) {
          preloadFrame();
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
    const onPresentation = (payload: {
      frameSeq?: number;
      slideIndex?: number;
      presentationId?: number;
      status?: string;
    }) => {
      if (payload?.status === 'ended') {
        // Presentation finished: drop the slide (rundown view resumes)
        // instead of leaving the last frame frozen on stage.
        if (typeof payload.frameSeq === 'number') frameSeqRef.current = payload.frameSeq;
        frameReqRef.current++;
        frameUrlRef.current = null;
        setFrameUrl(null);
        setPresLive(null);
        return;
      }
      const mode = modeRef.current;
      if (mode === 'presentation' || mode === 'pip') {
        // Hot path: preload the exact addressed slide immediately. No REST
        // round-trip first — that serial detour was a large part of the
        // perceived slide-change delay on stage.
        if (typeof payload?.frameSeq === 'number') {
          if (payload.frameSeq <= frameSeqRef.current && frameUrlRef.current) return;
          frameSeqRef.current = payload.frameSeq;
          preloadFrame({ seq: payload.frameSeq, slideIndex: payload.slideIndex, presentationId: payload.presentationId });
        }
        return;
      }
      // Mode unknown/rundown: it may have been switched (rundown ->
      // presentation/PiP) while this monitor was open. The backend now also
      // pushes output:config on switch, so this REST refresh is only a rare
      // fallback for paths that predate that event.
      void (async () => {
        const st = await refreshRestState();
        const m = st?.displayMode ?? st?.presentationMode ?? modeRef.current;
        if ((m === 'presentation' || m === 'pip') && typeof payload?.frameSeq === 'number') {
          if (!(payload.frameSeq <= frameSeqRef.current && frameUrlRef.current)) {
            frameSeqRef.current = payload.frameSeq;
            preloadFrame({ seq: payload.frameSeq, slideIndex: payload.slideIndex, presentationId: payload.presentationId });
          }
        } else if ((m === 'presentation' || m === 'pip') && !frameUrlRef.current) {
          preloadFrame();
        }
      })();
    };
    const onOutputConfig = (cfg: {
      displayMode?: string;
      presentationMode?: string;
      pipPosition?: PipPosition;
      overlayPrompter?: boolean;
      overlayProdNotes?: boolean;
      overlayTechNotes?: boolean;
    }) => {
      const mode = (cfg.displayMode ?? cfg.presentationMode) as MonitorDisplayMode | undefined;
      if (mode) {
        modeRef.current = mode;
        setPresMode(mode);
      }
      if (cfg.pipPosition) setPipPosition(cfg.pipPosition);
      if (cfg.overlayPrompter !== undefined) setOverlayPrompter(cfg.overlayPrompter);
      if (cfg.overlayProdNotes !== undefined) setOverlayProdNotes(cfg.overlayProdNotes);
      if (cfg.overlayTechNotes !== undefined) setOverlayTechNotes(cfg.overlayTechNotes);
      if ((mode === 'presentation' || mode === 'pip') && !frameUrlRef.current) {
        preloadFrame();
      }
    };
    const onConnect = () => {
      void join();
    };

    // REST state first: carries this output's presentation display mode.
    void refreshRestState().then((st) => {
      const mode = st?.displayMode ?? st?.presentationMode;
      if ((mode === 'presentation' || mode === 'pip') && !frameUrlRef.current) {
        preloadFrame();
      }
    });

    const onPing = (payload: { active?: boolean; message?: string }) => {
      if (payload?.active) setPing({ message: payload.message ?? '' });
      else setPing(null);
    };

    socket.on('connect', onConnect);
    socket.on('output:state', onState);
    socket.on('output:revoked', onRevoked);
    socket.on('output:config', onOutputConfig);
    socket.on('presentation:update', onPresentation);
    socket.on('output:ping', onPing);
    socket.connect();
    if (socket.connected) void join();

    const syncTimer = setInterval(() => {
      if (stoppedRef.current || !socket.connected) return;
      void emitAck('output:sync', {}).then((ack) => {
        if (ack.ok && ack.data?.state) {
          applyState(ack.data.state as OutputState);
          const m = modeRef.current;
          if ((m === 'presentation' || m === 'pip') && !frameUrlRef.current) preloadFrame();
        } else if (ack.code === 'OUTPUT_NOT_FOUND') setGate('invalid');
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
      socket.off('output:config', onOutputConfig);
      socket.off('presentation:update', onPresentation);
      socket.off('output:ping', onPing);
      // Frame URLs are direct (cacheable) URLs now, not blob URLs — nothing
      // to revoke; just invalidate any in-flight preloads.
      frameReqRef.current++;
      frameUrlRef.current = null;
    };
  }, [token, preloadFrame]);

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
  // Plan HOLD limit countdown (owner's plan): deadline stamped by server.
  const holdDeadlineMs = session?.holdDeadlineAt ? new Date(session.holdDeadlineAt).getTime() : null;
  const holdRemainingSec =
    holdDeadlineMs !== null && session
      ? Math.max(0, Math.floor((holdDeadlineMs - serverNowMs(session, receivedAt, nowClient)) / 1000))
      : null;
  const holdLimitSec = session?.holdLimitMinutes ? session.holdLimitMinutes * 60 : null;
  const holdUrgent =
    holdRemainingSec !== null &&
    holdLimitSec !== null &&
    (holdRemainingSec <= 60 || holdRemainingSec <= holdLimitSec * 0.25);
  const showFullscreenPresentation = presMode === 'presentation' && Boolean(frameUrl);
  // Slide-only stage view: no logo, no clock, no rundown/next strip — the
  // browser is asked to go fullscreen so the TV shows nothing but the slide.
  const purePresentation = presMode === 'presentation' && Boolean(frameUrl) && gate === 'ok';
  const showPip = presMode === 'pip' && Boolean(frameUrl);

  // Ask for browser fullscreen as soon as a pure presentation is on stage.
  // Browsers without a prior user gesture will refuse; the click handler on
  // the root element and the "Klik untuk layar penuh" hint cover that case.
  useEffect(() => {
    if (purePresentation) void enterBrowserFullscreen();
  }, [purePresentation, enterBrowserFullscreen]);

  // Mark the document while a pure presentation is on stage so global
  // overlays (the mobile fullscreen button) can stay out of the clean
  // guest-screen view — see MobileFullscreenButton.
  useEffect(() => {
    if (!purePresentation) return;
    document.body.classList.add('stage-pure-presentation');
    return () => {
      document.body.classList.remove('stage-pure-presentation');
    };
  }, [purePresentation]);

  // F toggles browser fullscreen while a pure presentation is showing.
  useEffect(() => {
    if (!purePresentation) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'f' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      } else {
        void enterBrowserFullscreen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [purePresentation, enterBrowserFullscreen]);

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
    <div
      className={cn(
        'flex flex-col',
        purePresentation
          ? 'h-[100dvh] w-screen overflow-hidden'
          : 'min-h-screen',
        purePresentation ? (transparent ? 'bg-transparent' : 'bg-black') : transparent ? 'bg-transparent' : 'bg-background',
        purePresentation && !isFullscreen && 'cursor-pointer',
        purePresentation && 'select-none',
      )}
      onPointerDown={purePresentation && !isFullscreen ? () => void enterBrowserFullscreen() : undefined}
    >
      {ping && !purePresentation && (
        <div
          className="pointer-events-none fixed inset-0 z-[90] flex items-center justify-center bg-black/50 px-6 backdrop-blur-[3px]"
          role="alert"
        >
          <div className="flex max-w-3xl flex-col items-center rounded-3xl border border-amber-400/50 bg-black/60 px-8 py-7 shadow-[0_0_70px_rgba(245,158,11,0.45)] backdrop-blur-md sm:px-12">
            <AlertTriangle className="js-ping-pulse h-24 w-24 text-amber-400 drop-shadow-[0_0_28px_rgba(245,158,11,0.7)]" />
            <p className="mt-5 text-center font-display text-2xl font-bold leading-snug text-white sm:text-3xl">
              {ping.message || 'Perhatian — lihat show manager'}
            </p>
            <p className="mt-2 text-[11px] font-semibold uppercase tracking-[0.35em] text-amber-300">
              Pesan dari show manager
            </p>
          </div>
        </div>
      )}
      {!purePresentation && (
        <header className="flex items-center justify-between px-5 py-4 sm:px-8">
          <BrandMark className="h-11 w-11" />
          <span className="font-mono text-sm tabular-nums text-muted-foreground">{formatClock(new Date(nowClient))}</span>
        </header>
      )}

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
        <main className={cn('relative flex flex-1 flex-col', purePresentation ? 'min-h-0' : 'px-5 pb-6 sm:px-8')}>
          {presMode === 'prompter' ? (
            prompterView
          ) : presMode === 'prod_notes' ? (
            notesView('prod')
          ) : presMode === 'tech_notes' ? (
            notesView('tech')
          ) : showFullscreenPresentation ? (
            // Pure presentation: the slide fills the whole viewport. No
            // logo/clock (header hidden above), no rundown/next footer.
            // Explicitly-enabled overlay strips float over the slide bottom.
            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black">
              <img
                src={frameUrl!}
                alt="Slide presentasi yang sedang tayang"
                className="absolute inset-0 h-full w-full object-contain"
                draggable={false}
              />
              {(overlayPrompter || overlayProdNotes || overlayTechNotes) && (
                <div className="pointer-events-none absolute inset-x-0 bottom-0 p-3 sm:p-4">{overlayStrips}</div>
              )}
              {purePresentation && !isFullscreen && (
                <div className="pointer-events-none absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/70 px-4 py-2 text-xs font-medium text-white backdrop-blur">
                  <MousePointerClick className="h-3.5 w-3.5" aria-hidden />
                  Klik untuk layar penuh
                </div>
              )}
            </div>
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

      {/* HOLD edge indicator: slow red/orange breathing frame on every
          screen edge while the show is held. Deliberately NOT shown in
          pure presentation mode — that view is a clean guest-screen slide
          preview with no overlays at all. Gone the moment it resumes. */}
      {gate === 'ok' && phase === 'hold' && !purePresentation && (
        <>
          <div
            className={cn(
              'hold-edge-indicator pointer-events-none fixed inset-0 z-50 border-[6px] border-red-500',
              holdUrgent && 'hold-edge-urgent',
            )}
            style={{
              boxShadow:
                'inset 0 0 36px rgba(249, 115, 22, 0.55), inset 0 0 10px rgba(239, 68, 68, 0.85)',
            }}
            role="status"
            aria-label="Show sedang ditahan"
          />
          {holdRemainingSec !== null && (
            <div
              className={cn(
                'pointer-events-none fixed left-1/2 top-5 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border px-4 py-2 font-mono text-sm font-bold tabular-nums shadow-2xl backdrop-blur',
                holdUrgent
                  ? 'animate-pulse border-red-400 bg-red-950/90 text-red-200'
                  : 'border-warning/70 bg-black/75 text-warning',
              )}
              role="alert"
            >
              <Timer className="h-4 w-4" aria-hidden />
              Ditahan · berakhir otomatis dalam {formatDuration(holdRemainingSec)}
            </div>
          )}
        </>
      )}
    </div>
  );
}
