import {
  ArrowLeft,
  Ban,
  Check,
  Copy,
  FileBarChart2,
  LightbulbOff,
  Loader2,
  MonitorSmartphone,
  Pause,
  Play,
  RotateCcw,
  ScrollText,
  SkipForward,
  Square,
  Siren,
  Timer,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { RundownGoneState } from '@/components/RundownGoneState';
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
import { Skeleton, Spinner } from '@/components/ui/feedback';
import { Input, Label, Textarea } from '@/components/ui/input';
import { api, API_BASE_URL, apiErrorCode, apiErrorMessage } from '@/lib/api';
import { copyText, outputWebUrl, stageMonitorUrl } from '@/lib/monitor';
import { useAuthStore } from '@/stores/auth';
import { getAccessToken } from '@/lib/token';
import { useIsDesktopApp } from '@/lib/platform';
import { getResolumeStatusSafe, pushShowSync } from '@/lib/resolume';
import { connectSocket, emitAck } from '@/lib/socket';
import { computeTiming, serverNowMs, showElapsedSec } from '@/lib/time';
import type { PresentationCurrent, ResolumeStateInfo, RundownDetail, SessionSnapshot } from '@/lib/types';
import { cn, formatDuration } from '@/lib/utils';

export function ShowtimePage() {
  const { id } = useParams();
  const rundownId = Number(id);
  const navigate = useNavigate();
  // Hook order matters: this MUST stay above every conditional return
  // (the `if (loading)` skeleton below) or React throws a hooks invariant.
  const authIsAdmin = useAuthStore((s) => s.user?.isAdmin);
  const currentUserId = useAuthStore((s) => s.user?.id);
  const [detail, setDetail] = useState<RundownDetail | null>(null);
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null);
  const [receivedAt, setReceivedAt] = useState(() => Date.now());
  const [noSession, setNoSession] = useState(false);
  const [rundownGone, setRundownGone] = useState(false);
  const [loading, setLoading] = useState(true);
  const [nowClient, setNowClient] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const [stopOpen, setStopOpen] = useState(false);
  const [presDisableOpen, setPresDisableOpen] = useState(false);
  const [prompterDraft, setPrompterDraft] = useState('');
  const [outputOpen, setOutputOpen] = useState(false);
  const [outputUrl, setOutputUrl] = useState<string | null>(null);
  const [outputsList, setOutputsList] = useState<PingOutputOption[]>([]);
  const [outputsLoading, setOutputsLoading] = useState(false);
  const [resolumeStatusText, setResolumeStatusText] = useState<string | null>(null);
  const [resolumeState, setResolumeState] = useState<ResolumeStateInfo | null>(null);
  const [prodDraft, setProdDraft] = useState('');
  const [techDraft, setTechDraft] = useState('');
  const [readyUserIds, setReadyUserIds] = useState<number[]>([]);
  const [readySegmentIndex, setReadySegmentIndex] = useState<number | null>(null);
  const prodFocusedRef = useRef(false);
  const techFocusedRef = useRef(false);
  const prompterFocusedRef = useRef(false);
  const [presCurrent, setPresCurrent] = useState<PresentationCurrent | null>(null);
  const [presFrameUrl, setPresFrameUrl] = useState<string | null>(null);
  const presSeqRef = useRef(0);
  const presFrameUrlRef = useRef<string | null>(null);
  const syncRef = useRef<{ snapshot: SessionSnapshot | null; receivedAt: number }>({ snapshot: null, receivedAt: Date.now() });
  syncRef.current = { snapshot, receivedAt };
  const desktop = useIsDesktopApp();
  // Ping state/refs/hooks MUST live up here with the other hooks: the
  // `if (loading)` / `if (rundownGone)` early returns below would
  // otherwise change the hook count between renders (React error #310
  // crash caught by the ErrorBoundary on every Showtime load).
  const [pingOpen, setPingOpen] = useState(false);
  const [pingOutputs, setPingOutputs] = useState<PingOutputOption[]>([]);
  const [pingSelected, setPingSelected] = useState<number[]>([]);
  const [pingMessage, setPingMessage] = useState('');
  const [pingHolding, setPingHolding] = useState(false);
  const pingHoldingRef = useRef(false);
  const pingSelectedRef = useRef<number[]>([]);
  const pingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (pingTimerRef.current) clearInterval(pingTimerRef.current);
      if (pingHoldingRef.current) {
        pingHoldingRef.current = false;
        void api
          .post(`/rundowns/${rundownId}/outputs/ping`, { outputIds: pingSelectedRef.current, active: false })
          .catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadOutputsList = useCallback(async () => {
    setOutputsLoading(true);
    try {
      const res = await api.get<PingOutputOption[]>(`/rundowns/${rundownId}/outputs`);
      setOutputsList(res.data);
    } catch {
      setOutputsList([]);
    } finally {
      setOutputsLoading(false);
    }
  }, [rundownId]);

  useEffect(() => {
    if (outputOpen) void loadOutputsList();
  }, [outputOpen, loadOutputsList]);

  const detailRef = useRef<RundownDetail | null>(null);
  detailRef.current = detail;
  const currentUserIdRef = useRef<number | undefined>(undefined);
  currentUserIdRef.current = currentUserId;
  const prevSegIdxRef = useRef<number | null>(null);
  const [creatingOutput, setCreatingOutput] = useState(false);
  const joinedSessionRef = useRef<string | null>(null);

  const applySnapshot = useCallback((s: SessionSnapshot) => {
    setSnapshot(s);
    setReceivedAt(Date.now());
    setNoSession(false);
  }, []);

  const loadSession = useCallback(async () => {
    try {
      const res = await api.get<SessionSnapshot>(`/rundowns/${rundownId}/session`);
      applySnapshot(res.data);
      return res.data;
    } catch (err) {
      if (apiErrorCode(err) === 'RUNDOWN_NOT_FOUND') {
        setRundownGone(true);
        setSnapshot(null);
      } else if (apiErrorCode(err) === 'NO_SESSION') {
        setNoSession(true);
        setSnapshot(null);
      }
      return null;
    }
  }, [rundownId, applySnapshot]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const d = await api.get<RundownDetail>(`/rundowns/${rundownId}`);
        if (alive) setDetail(d.data);
      } catch (err) {
        if (alive && apiErrorCode(err) === 'RUNDOWN_NOT_FOUND') setRundownGone(true);
        else if (alive) toast.error(apiErrorMessage(err, 'Gagal memuat rundown.'));
      }
      await loadSession();
      if (alive) setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [rundownId, loadSession]);

  // Tick for countdown rendering.
  useEffect(() => {
    const t = setInterval(() => setNowClient(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  // Socket: join the running session and follow broadcasts.
  useEffect(() => {
    if (!snapshot || snapshot.status !== 'running') return;
    const socket = connectSocket();
    const sessionId = snapshot.id;
    const join = () => {
      // Re-join after every (re)connect: server-side rooms are per-connection.
      const joinKey = `${sessionId}:${socket.id ?? ''}`;
      if (joinedSessionRef.current === joinKey) return;
      void emitAck('session:join', { sessionId }).then((ack) => {
        if (ack.ok && ack.data) {
          joinedSessionRef.current = `${sessionId}:${socket.id ?? ''}`;
          applySnapshot(ack.data as SessionSnapshot);
        }
      });
    };
    const onSnapshot = (s: SessionSnapshot) => {
      if (s.id === sessionId) applySnapshot(s);
    };
    const onFinished = (s: SessionSnapshot) => {
      if (s.id !== sessionId) return;
      applySnapshot(s);
      toast.success('Show selesai');
    };
    const onHoldLimit = (p: { limitMinutes?: number; snapshot?: SessionSnapshot }) => {
      if (p?.snapshot) applySnapshot(p.snapshot);
      toast.warning(
        `Batas HOLD ${p?.limitMinutes ?? '?'} menit tercapai — show diakhiri otomatis beserta presentasi.`,
        { duration: 8000 },
      );
      navigate(`/app/rundowns/${rundownId}/report`);
    };
    const onCrewReady = (p: { userId?: number }) => {
      if (!p?.userId) return;
      setReadyUserIds((prev) => (prev.includes(p.userId!) ? prev : [...prev, p.userId!]));
      const d = detailRef.current;
      const isManager = d?.myRole === 'owner' || d?.myRole === 'manager';
      if (isManager && p.userId !== currentUserIdRef.current) {
        const label = d?.crew?.find((c) => c.userId === p.userId)?.email ?? 'Seorang kru';
        toast.success(`${label} siap untuk segmen ini`);
      }
    };
    socket.on('connect', join);
    socket.on('session:update', onSnapshot);
    socket.on('segment:start', onSnapshot);
    socket.on('session:finished', onFinished);
    socket.on('session:cancelled', onFinished);
    socket.on('session:hold-limit', onHoldLimit);
    socket.on('crew:ready', onCrewReady);
    if (socket.connected) join();
    return () => {
      socket.off('connect', join);
      socket.off('session:update', onSnapshot);
      socket.off('segment:start', onSnapshot);
      socket.off('session:finished', onFinished);
      socket.off('session:cancelled', onFinished);
      socket.off('session:hold-limit', onHoldLimit);
      socket.off('crew:ready', onCrewReady);
    };
    // Re-join only when the target session changes, not on every snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot?.id, snapshot?.status, applySnapshot]);

  // Ready signals belong to one segment: reset when the show advances.
  useEffect(() => {
    const idx = snapshot?.currentSegmentIndex;
    if (idx === undefined) return;
    if (prevSegIdxRef.current !== null && prevSegIdxRef.current !== idx) {
      setReadyUserIds([]);
      setReadySegmentIndex(null);
    }
    prevSegIdxRef.current = idx;
  }, [snapshot?.currentSegmentIndex]);

  // Live notes drafts: follow the current segment, but never clobber text
  // the manager is typing right now.
  useEffect(() => {
    const s = snapshot?.segment;
    if (!s) return;
    if (!prodFocusedRef.current) setProdDraft(s.notes ?? '');
    if (!techFocusedRef.current) setTechDraft(s.avNotes ?? '');
    if (!prompterFocusedRef.current) setPrompterDraft(s.prompterText ?? '');
  }, [snapshot?.segment?.id, snapshot?.segment?.notes, snapshot?.segment?.avNotes, snapshot?.segment?.prompterText]);

  // Resolume composition state (blackout / master mute): initial fetch,
  // realtime pushes, and a slow poll as fallback while the show runs.
  useEffect(() => {
    if (snapshot?.status !== 'running') return;
    let alive = true;
    const fetchState = async () => {
      try {
        const res = await api.get<ResolumeStateInfo>(`/rundowns/${rundownId}/resolume-state`);
        if (alive) setResolumeState(res.data);
      } catch {
        // Keep last known state; next poll/socket push retries.
      }
    };
    void fetchState();
    const poll = setInterval(() => void fetchState(), 3000);
    const socket = connectSocket();
    const onState = (p: { rundownId?: number; state?: ResolumeStateInfo }) => {
      if (p?.rundownId === rundownId && p.state) setResolumeState(p.state);
    };
    socket.on('resolume:state', onState);
    return () => {
      alive = false;
      clearInterval(poll);
      socket.off('resolume:state', onState);
    };
  }, [rundownId, snapshot?.status]);

  // Desktop-only: stream the show-elapsed timeline position to the Go
  // Resolume scheduler (1s heartbeat + immediate stop signal on unmount),
  // and surface the last fired clip in the header.
  useEffect(() => {
    if (!desktop) return;
    const push = () => {
      const { snapshot: s, receivedAt: ra } = syncRef.current;
      if (!s) return;
      pushShowSync({
        sessionId: s.id,
        positionSec: showElapsedSec(s, serverNowMs(s, ra, Date.now())),
        running: s.status === 'running',
        paused: s.isPaused,
        rundownId: s.rundownId,
        segmentId: s.segment?.id ?? 0,
        apiBase: API_BASE_URL,
        accessToken: getAccessToken() ?? '',
      });
    };
    push();
    const heartbeat = setInterval(push, 1_000);
    const poll = setInterval(() => {
      void getResolumeStatusSafe().then((st) => {
        if (st?.lastFired) {
          setResolumeStatusText(
            `Resolume: ${st.lastFired.name || st.lastFired.address} @${st.lastFired.timecodeSec.toFixed(1)}s`,
          );
        }
      });
    }, 2_000);
    return () => {
      clearInterval(heartbeat);
      clearInterval(poll);
      pushShowSync({
        sessionId: syncRef.current.snapshot?.id ?? 0,
        positionSec: 0,
        running: false,
        paused: false,
      });
    };
  }, [desktop]);

  // Push immediately on segment change so segment-start Resolume markers
  // fire without waiting for the next 1s heartbeat.
  useEffect(() => {
    if (!desktop || !snapshot) return;
    pushShowSync({
      sessionId: snapshot.id,
      positionSec: showElapsedSec(snapshot, serverNowMs(snapshot, receivedAt, Date.now())),
      running: snapshot.status === 'running',
      paused: snapshot.isPaused,
      rundownId: snapshot.rundownId,
      segmentId: snapshot.segment?.id ?? 0,
      apiBase: API_BASE_URL,
      accessToken: getAccessToken() ?? '',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktop, snapshot?.segment?.id, snapshot?.status, snapshot?.isPaused]);

  // Live presentation preview (browser-viewable slide frame for this rundown).
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const res = await api.get<PresentationCurrent>(`/rundowns/${rundownId}/presentations/current`);
        if (!alive) return;
        setPresCurrent(res.data);
        if (!res.data.presentation || !res.data.hasFrame) {
          if (presFrameUrlRef.current) {
            URL.revokeObjectURL(presFrameUrlRef.current);
            presFrameUrlRef.current = null;
          }
          setPresFrameUrl(null);
          return;
        }
        if (res.data.frameSeq !== presSeqRef.current) {
          presSeqRef.current = res.data.frameSeq;
          const blobRes = await api.get<Blob>(`/rundowns/${rundownId}/presentations/current/frame`, {
            responseType: 'blob',
          });
          if (!alive) return;
          const url = URL.createObjectURL(blobRes.data);
          if (presFrameUrlRef.current) URL.revokeObjectURL(presFrameUrlRef.current);
          presFrameUrlRef.current = url;
          setPresFrameUrl(url);
        }
      } catch {
        // Best-effort preview; stage monitors use the socket path.
      }
    };
    void poll();
    const t = setInterval(() => void poll(), 5_000);
    return () => {
      alive = false;
      clearInterval(t);
      if (presFrameUrlRef.current) URL.revokeObjectURL(presFrameUrlRef.current);
    };
  }, [rundownId]);

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  const role = detail?.myRole;
  const canControl = role === 'owner' || role === 'manager';
  const isCrew = role === 'crew';
  const isPlatformAdmin = Boolean(authIsAdmin);

  // Plan HOLD-limit countdown (owner's plan, stamped by the server): the
  // show auto-ends when the deadline passes, presentation included.
  const holdDeadlineMs =
    snapshot?.isPaused && snapshot.holdDeadlineAt ? new Date(snapshot.holdDeadlineAt).getTime() : null;
  const holdRemainingSec =
    holdDeadlineMs !== null && snapshot
      ? Math.max(0, Math.floor((holdDeadlineMs - serverNowMs(snapshot, receivedAt, nowClient)) / 1000))
      : null;
  const holdLimitSec = snapshot?.holdLimitMinutes ? snapshot.holdLimitMinutes * 60 : null;
  const holdUrgent =
    holdRemainingSec !== null &&
    holdLimitSec !== null &&
    (holdRemainingSec <= 60 || holdRemainingSec <= holdLimitSec * 0.25);

  const startShow = async () => {
    setBusy('start');
    try {
      const res = await api.post<SessionSnapshot>(`/rundowns/${rundownId}/run/start`);
      applySnapshot(res.data);
      toast.success('Show dimulai');
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal memulai show.'));
    } finally {
      setBusy(null);
    }
  };

  // Session controls go REST-first (30s budget, real error bodies) with the
  // socket ack path only as fallback: socket acks repeatedly timed out in
  // production ("Tidak ada balasan dari server") on hold/next/back even
  // though the same operations via REST complete in tens of milliseconds.
  // Server broadcasts still push every state change to all screens.
  const act = async (label: string, restSegment: string, socketEvent: string, payload: Record<string, unknown> = {}) => {
    setBusy(label);
    try {
      const res = await api.post<SessionSnapshot>(`/rundowns/${rundownId}/session/${restSegment}`, payload);
      applySnapshot(res.data);
      return true;
    } catch (err) {
      try {
        const ack = await emitAck(socketEvent, payload, 20_000);
        if (ack.ok && ack.data && typeof ack.data === 'object' && 'currentSegmentIndex' in (ack.data as object)) {
          applySnapshot(ack.data as SessionSnapshot);
          return true;
        }
      } catch {
        // fall through to the REST error below
      }
      if (apiErrorCode(err) === 'SEGMENT_INDEX_MISMATCH') void loadSession();
      toast.error(apiErrorMessage(err, 'Aksi gagal. Coba lagi ya.'));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const doNext = () => snapshot && void act('next', 'next', 'segment:next', { expectedSegmentIndex: snapshot.currentSegmentIndex });
  const doBack = () => snapshot && void act('back', 'back', 'segment:back', { expectedSegmentIndex: snapshot.currentSegmentIndex });
  const doHoldResume = () =>
    snapshot &&
    (snapshot.isPaused
      ? void act('resume', 'resume', 'segment:resume', {})
      : void act('hold', 'hold', 'segment:hold', {}));
  const doStop = async () => {
    // REST first: a plain request/response with a 30s budget and real error
    // bodies. The socket ack path timed out at 8s often enough ("Tidak ada
    // balasan dari server") even though the stop later landed server-side.
    // Stop is idempotent on the backend, so a retry after a timeout is safe.
    setBusy('stop');
    try {
      const res = await api.post<SessionSnapshot>(`/rundowns/${rundownId}/session/stop`);
      applySnapshot(res.data);
      setStopOpen(false);
      navigate(`/app/rundowns/${rundownId}/report`);
      return;
    } catch (err) {
      try {
        const ack = await emitAck('run:stop', {}, 20_000);
        if (ack.ok) {
          setStopOpen(false);
          navigate(`/app/rundowns/${rundownId}/report`);
          return;
        }
      } catch {
        // fall through to the REST error below
      }
      toast.error(apiErrorMessage(err, 'Gagal mengakhiri show. Coba lagi ya.'));
    } finally {
      setBusy(null);
    }
  };
  const doReady = () =>
    void (async () => {
      setBusy('ready');
      const markSelf = () => {
        const idx = syncRef.current.snapshot?.currentSegmentIndex;
        setReadySegmentIndex(idx ?? null);
        if (currentUserIdRef.current) {
          setReadyUserIds((prev) =>
            prev.includes(currentUserIdRef.current!) ? prev : [...prev, currentUserIdRef.current!],
          );
        }
        toast.success('Tanda siap terkirim ke controller');
      };
      try {
        // REST-first (same reliability pattern as hold/next): the socket
        // ack is only a fallback when the REST call cannot be made.
        await api.post(`/rundowns/${rundownId}/session/ready`, {});
        markSelf();
      } catch {
        const ack = await emitAck('segment:ready', {}, 5_000);
        if (ack.ok) markSelf();
        else toast.error(ack.error ?? 'Gagal mengirim tanda siap.');
      } finally {
        setBusy(null);
      }
    })();

  // Owner-only: kill a live presentation started from a desktop (the
  // backend rejects anyone who is not the rundown owner on this route).
  const doDisablePresentation = async () => {
    const pres = presCurrent?.presentation;
    if (!pres) return;
    setBusy('pres-disable');
    try {
      await api.post(`/rundowns/${rundownId}/presentations/${pres.id}/owner-disable`);
      if (presFrameUrlRef.current) {
        URL.revokeObjectURL(presFrameUrlRef.current);
        presFrameUrlRef.current = null;
      }
      setPresFrameUrl(null);
      setPresCurrent((prev) => (prev ? { ...prev, presentation: null, hasFrame: false } : prev));
      toast.success('Sesi presentasi dinonaktifkan');
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal menonaktifkan sesi presentasi.'));
    } finally {
      setBusy(null);
      setPresDisableOpen(false);
    }
  };

  const createOutput = async () => {
    setCreatingOutput(true);
    try {
      const res = await api.post<{ urlPath: string }>(`/rundowns/${rundownId}/outputs`, {});
      setOutputUrl(stageMonitorUrl(res.data.urlPath));
      void loadOutputsList();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal membuat link monitor.'));
    } finally {
      setCreatingOutput(false);
    }
  };

  const saveLiveNotes = async () => {
    setBusy('notes');
    try {
      await api.patch(`/rundowns/${rundownId}/segments/current/notes`, {
        notes: prodDraft.trim() ? prodDraft : null,
        avNotes: techDraft.trim() ? techDraft : null,
        prompterText: prompterDraft,
      });
      toast.success('Catatan live diperbarui di semua layar');
      void loadSession();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal menyimpan catatan live.'));
    } finally {
      setBusy(null);
    }
  };

  interface PingOutputOption {
    id: number;
    name: string | null;
    displayMode: string;
    revokedAt: string | null;
    urlPath?: string | null;
    token?: string | null;
  }
  const OUTPUT_MODE_LABELS: Record<string, string> = {
    rundown: 'Rundown',
    prompter: 'Prompter',
    prod_notes: 'Catatan Produksi',
    tech_notes: 'Catatan Teknis',
    presentation: 'Presentasi',
    pip: 'Presentasi + PiP',
  };
  const applyPingSelected = (ids: number[]) => {
    pingSelectedRef.current = ids;
    setPingSelected(ids);
  };

  const openPingModal = async () => {
    setPingOpen(true);
    try {
      const res = await api.get<PingOutputOption[]>(`/rundowns/${rundownId}/outputs`);
      setPingOutputs(res.data.filter((o) => !o.revokedAt));
      applyPingSelected([]);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal memuat daftar stage monitor.'));
    }
  };

  const sendPing = async (active: boolean) => {
    const ids = pingSelectedRef.current;
    if (ids.length === 0) return;
    try {
      await api.post(`/rundowns/${rundownId}/outputs/ping`, {
        outputIds: ids,
        active,
        message: active ? pingMessage.trim() : '',
      });
    } catch (err) {
      if (active) toast.error(apiErrorMessage(err, 'Gagal mengirim ping ke stage monitor.'));
    }
  };

  const stopPing = () => {
    if (!pingHoldingRef.current) return;
    pingHoldingRef.current = false;
    setPingHolding(false);
    if (pingTimerRef.current) {
      clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    void sendPing(false);
  };

  const startPing = () => {
    if (pingSelectedRef.current.length === 0 || pingHoldingRef.current) return;
    pingHoldingRef.current = true;
    setPingHolding(true);
    void sendPing(true);
    pingTimerRef.current = setInterval(() => {
      void sendPing(true);
    }, 5000);
  };

  // Toggle semantics: one tap turns the overlay on (kept alive by the
  // 5s refresh above), the next tap turns it off immediately.
  const togglePing = () => {
    if (pingHoldingRef.current) stopPing();
    else startPing();
  };

  const togglePingOutput = (id: number) => {
    applyPingSelected(
      pingSelectedRef.current.includes(id)
        ? pingSelectedRef.current.filter((x) => x !== id)
        : [...pingSelectedRef.current, id],
    );
    // While the ping is toggled on, retarget it to the new selection
    // (deselected monitors expire on their own within the 15s TTL).
    if (pingHoldingRef.current) void sendPing(true);
  };

  const toggleAutoNext = async () => {
    if (!detail) return;
    const nextEnabled = !detail.autoNextEnabled;
    setBusy('autonext');
    try {
      const res = await api.patch<{ autoNextEnabled: boolean }>(`/rundowns/${rundownId}`, { autoNextEnabled: nextEnabled });
      setDetail((d) => (d ? { ...d, autoNextEnabled: res.data.autoNextEnabled } : d));
      toast.success(
        nextEnabled
          ? 'Auto-next segmen diaktifkan — segmen maju otomatis saat timer habis'
          : 'Auto-next segmen dinonaktifkan',
      );
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal mengubah auto-next segmen.'));
    } finally {
      setBusy(null);
    }
  };

  const toggleResolume = async (kind: 'blackout' | 'masterMute') => {
    const effective =
      kind === 'blackout'
        ? (resolumeState?.desiredBlackout ?? resolumeState?.blackout ?? false)
        : (resolumeState?.desiredMasterMute ?? resolumeState?.masterMute ?? false);
    setBusy('resolume');
    try {
      const res = await api.post<ResolumeStateInfo>(`/rundowns/${rundownId}/resolume/command`, {
        [kind]: !effective,
      });
      setResolumeState(res.data);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal mengirim perintah ke Resolume.'));
    } finally {
      setBusy(null);
    }
  };

  if (rundownGone) {
    return (
      <div className="space-y-5">
        <BackLink id={rundownId} />
        <RundownGoneState />
      </div>
    );
  }

  if (noSession || !snapshot) {
    return (
      <div className="space-y-5">
        <BackLink id={rundownId} />
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center py-14 text-center">
            <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 text-primary">
              <Play className="h-7 w-7" />
            </span>
            <h1 className="mt-4 font-display text-xl font-bold">Show belum dimulai</h1>
            <p className="mt-1.5 max-w-sm text-sm text-muted-foreground">
              {detail?.title ? `Rundown “${detail.title}” belum punya sesi.` : 'Rundown ini belum punya sesi.'} Mulai dari editor setelah segmennya lengkap.
            </p>
            <div className="mt-5 flex gap-2">
              <Button asChild variant="outline">
                <Link to={`/app/rundowns/${rundownId}/editor`}>Ke editor</Link>
              </Button>
              {canControl && (
                <Button onClick={() => void startShow()} disabled={busy === 'start'}>
                  {busy === 'start' && <Spinner />} Mulai show
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const timing = computeTiming(snapshot, serverNowMs(snapshot, receivedAt, nowClient));
  const seg = snapshot.segment;
  const effBlackout = resolumeState?.desiredBlackout ?? resolumeState?.blackout ?? null;
  const effMasterMute = resolumeState?.desiredMasterMute ?? resolumeState?.masterMute ?? null;
  const progress = seg ? Math.min(100, Math.max(0, (timing.elapsedSec / seg.durationSec) * 100)) : 0;
  const overtime = timing.remainingSec < 0;
  const warn = !snapshot.isPaused && timing.remainingSec <= snapshot.warningThresholdSec && snapshot.status === 'running';
  const finished = snapshot.status !== 'running';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <BackLink id={rundownId} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-display text-xl font-bold sm:text-2xl">{detail?.title ?? 'Showtime'}</h1>
          <p className="text-sm text-muted-foreground">
            Segmen {Math.min(snapshot.currentSegmentIndex + 1, snapshot.segments.length)} dari {snapshot.segments.length} · peran kamu {role}
          </p>
        </div>
        {snapshot.status === 'running' ? (
          <Badge variant="live" className="animate-pulse">
            LIVE
          </Badge>
        ) : (
          <Badge variant={snapshot.status === 'finished' ? 'success' : 'destructive'}>
            {snapshot.status === 'finished' ? 'Selesai' : 'Dibatalkan'}
          </Badge>
        )}
        {resolumeStatusText && (
          <Badge variant="outline" className="font-mono text-[11px]">
            {resolumeStatusText}
          </Badge>
        )}
        {canControl && (
          <Button
            type="button"
            size="sm"
            variant={detail?.autoNextEnabled ? 'default' : 'outline'}
            disabled={busy !== null}
            onClick={() => void toggleAutoNext()}
            aria-pressed={!!detail?.autoNextEnabled}
            title="Majukan segmen otomatis saat timer segmen habis (tidak saat HOLD, tidak di segmen terakhir)"
          >
            <Timer /> Auto-next
            <Badge variant={detail?.autoNextEnabled ? 'success' : 'secondary'}>
              {detail?.autoNextEnabled ? 'Aktif' : 'Nonaktif'}
            </Badge>
          </Button>
        )}
        {canControl && (
          <Button type="button" size="sm" variant="outline" onClick={() => void openPingModal()}>
            <Siren /> Ping Monitor
          </Button>
        )}
        <Button asChild variant="outline" size="sm">
          <Link to={`/app/rundowns/${rundownId}/prompter`}>
            <ScrollText /> Prompter
          </Link>
        </Button>
        {canControl && (
          <Button variant="outline" size="sm" onClick={() => { setOutputOpen(true); setOutputUrl(null); }}>
            <MonitorSmartphone /> Stage monitor
          </Button>
        )}
      </div>

      {finished && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-success/40 bg-success/10 px-4 py-3" role="status">
          <p className="text-sm font-medium">Show sudah {snapshot.status === 'finished' ? 'selesai' : 'dibatalkan'}. Laporan finalnya siap.</p>
          <div className="flex gap-2">
            <Button asChild size="sm">
              <Link to={`/app/rundowns/${rundownId}/report`}>
                <FileBarChart2 /> Lihat laporan
              </Link>
            </Button>
            {canControl && (
              <Button size="sm" variant="secondary" onClick={() => void startShow()} disabled={busy === 'start'}>
                {busy === 'start' && <Spinner />} Mulai show baru
              </Button>
            )}
          </div>
        </div>
      )}

      {snapshot.isPaused && snapshot.status === 'running' && (
        <div className="rounded-2xl border border-warning/50 bg-warning/10 px-4 py-3 text-sm" role="status">
          <b>Show ditahan (HOLD).</b> Timer berhenti — total jeda segmen ini {formatDuration(timing.holdElapsedSec)}.
        </div>
      )}

      <div className="grid items-start gap-4 xl:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <Card className={cn('overflow-hidden', warn && 'border-warning/60')}>
            <CardContent className="pt-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Segmen sekarang</p>
                  <h2 className="mt-1 font-display text-3xl font-bold leading-tight sm:text-4xl">{seg?.title ?? '—'}</h2>
                  {seg?.category && <Badge variant="secondary" className="mt-2">{seg.category}</Badge>}
                </div>
                <div className="text-right">
                  <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                    {snapshot.isPaused ? 'Ditahan' : overtime ? 'Overtime' : 'Sisa waktu'}
                  </p>
                  <p
                    className={cn(
                      'font-mono text-5xl font-bold tabular-nums sm:text-6xl',
                      snapshot.isPaused ? 'text-warning' : overtime ? 'text-destructive' : warn ? 'text-warning' : 'text-foreground',
                    )}
                    aria-live="off"
                  >
                    {formatDuration(Math.abs(timing.remainingSec))}
                  </p>
                  <p className="mt-1 font-mono text-sm text-muted-foreground">
                    dari {formatDuration(seg?.durationSec ?? 0)} · lewat {formatDuration(timing.elapsedSec)}
                  </p>
                </div>
              </div>
              <div className="mt-5 h-2.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} aria-label="Progres segmen">
                <div
                  className={cn('h-full rounded-full transition-[width] duration-300', snapshot.isPaused ? 'bg-warning' : warn || overtime ? 'bg-destructive' : 'bg-brand-gradient')}
                  style={{ width: `${progress}%` }}
                />
              </div>

              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-border bg-background/40 p-3.5">
                  <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Berikutnya</p>
                  <p className="mt-1 truncate font-medium">{snapshot.next?.title ?? '— segmen terakhir —'}</p>
                  {snapshot.next && <p className="text-sm text-muted-foreground">{formatDuration(snapshot.next.durationSec)}</p>}
                </div>
                <div className="rounded-xl border border-border bg-background/40 p-3.5">
                  <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Cue MC sekarang</p>
                  <p className="mt-1 line-clamp-3 text-sm leading-relaxed text-muted-foreground">
                    {seg?.prompterText || 'Belum ada teks prompter untuk segmen ini.'}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {snapshot.isPaused && holdLimitSec !== null && holdRemainingSec !== null && (
            <Card
              className={cn('border-2', holdUrgent ? 'animate-pulse border-red-500 bg-red-500/10' : 'border-warning/60 bg-warning/10')}
              role="alert"
            >
              <CardContent className="pt-5">
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                  <span className={cn('flex items-center gap-2 font-display text-lg font-bold', holdUrgent ? 'text-red-400' : 'text-warning')}>
                    <Timer className="h-5 w-5" /> SHOW DITAHAN
                  </span>
                  <span className={cn('font-mono text-3xl font-bold tabular-nums', holdUrgent ? 'text-red-400' : 'text-foreground')}>
                    {formatDuration(holdRemainingSec)}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    tersisa sebelum batas HOLD {snapshot.holdLimitMinutes} menit tercapai — show dan presentasi
                    akan diakhiri otomatis tanpa konfirmasi.
                  </span>
                </div>
                <div
                  className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  aria-valuenow={Math.min(100, Math.round(((holdLimitSec - holdRemainingSec) / holdLimitSec) * 100))}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Sisa waktu HOLD"
                >
                  <div
                    className={cn('h-full transition-[width] duration-300', holdUrgent ? 'bg-red-500' : 'bg-warning')}
                    style={{ width: `${Math.min(100, Math.max(0, ((holdLimitSec - holdRemainingSec) / holdLimitSec) * 100))}%` }}
                  />
                </div>
              </CardContent>
            </Card>
          )}

          {/* Controls */}
          {canControl && snapshot.status === 'running' ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Button variant="outline" size="lg" disabled={busy !== null || snapshot.currentSegmentIndex === 0} onClick={doBack}>
                {busy === 'back' ? <Spinner /> : <RotateCcw />} Kembali
              </Button>
              <Button
                size="lg"
                className={snapshot.isPaused ? 'bg-success text-white hover:brightness-110' : ''}
                variant={snapshot.isPaused ? 'default' : 'secondary'}
                disabled={busy !== null}
                onClick={doHoldResume}
              >
                {busy === 'hold' ? <Spinner /> : snapshot.isPaused ? <Play /> : <Pause />}
                {snapshot.isPaused ? 'Lanjutkan' : 'Tahan'}
              </Button>
              <Button size="lg" disabled={busy !== null} onClick={doNext} aria-label="Segmen berikutnya">
                {busy === 'next' ? <Spinner /> : <SkipForward />} Next
              </Button>
              <Button variant="destructive" size="lg" disabled={busy !== null} onClick={() => setStopOpen(true)}>
                <Square /> Akhiri show
              </Button>
            </div>
          ) : isCrew && snapshot.status === 'running' ? (
            readySegmentIndex === snapshot.currentSegmentIndex ? (
              <Button size="lg" variant="secondary" disabled>
                <Check /> Sudah siap untuk segmen ini
              </Button>
            ) : (
              <Button size="lg" variant="secondary" disabled={busy !== null} onClick={doReady}>
                {busy === 'ready' ? <Spinner /> : <Check />} Saya siap untuk segmen ini
              </Button>
            )
          ) : isPlatformAdmin && snapshot.status === 'running' ? (
            <Button variant="destructive" size="lg" disabled={busy !== null} onClick={() => setStopOpen(true)}>
              <Square /> Akhiri sesi (admin)
            </Button>
          ) : snapshot.status === 'running' ? (
            <p className="rounded-xl border border-border bg-surface px-4 py-3 text-center text-sm text-muted-foreground">
              Mode lihat saja — hanya owner/manager yang bisa mengontrol NEXT dan HOLD.
            </p>
          ) : null}

          {canControl && snapshot.status === 'running' && (
            <div className="space-y-3">
              {readyUserIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-success/40 bg-success/10 px-3.5 py-2.5 text-sm" role="status">
                  <span className="font-semibold text-success">Kru siap segmen ini:</span>
                  {readyUserIds.map((uid) => (
                    <Badge key={uid} variant="success">
                      {detail?.crew?.find((c) => c.userId === uid)?.email ?? `Kru #${uid}`}
                    </Badge>
                  ))}
                </div>
              )}
              <div className="space-y-1.5 rounded-xl border border-border bg-background/40 p-3.5">
                <Label htmlFor="live-prompter-text">Teks prompter — Cue MC (live)</Label>
                <Textarea
                  id="live-prompter-text"
                  rows={3}
                  value={prompterDraft}
                  onFocus={() => {
                    prompterFocusedRef.current = true;
                  }}
                  onBlur={() => {
                    prompterFocusedRef.current = false;
                  }}
                  onChange={(e) => setPrompterDraft(e.target.value)}
                  placeholder="Teks yang dibaca MC pada segmen ini — langsung tampil di prompter & stage monitor…"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5 rounded-xl border border-border bg-background/40 p-3.5">
                  <Label htmlFor="live-prod-notes">Catatan produksi (live)</Label>
                  <Textarea
                    id="live-prod-notes"
                    rows={3}
                    value={prodDraft}
                    onFocus={() => {
                      prodFocusedRef.current = true;
                    }}
                    onBlur={() => {
                      prodFocusedRef.current = false;
                    }}
                    onChange={(e) => setProdDraft(e.target.value)}
                    placeholder="Catatan produksi segmen ini — langsung tampil di stage monitor…"
                  />
                </div>
                <div className="space-y-1.5 rounded-xl border border-border bg-background/40 p-3.5">
                  <Label htmlFor="live-tech-notes">Catatan teknis — videotron &amp; lighting (live)</Label>
                  <Textarea
                    id="live-tech-notes"
                    rows={3}
                    value={techDraft}
                    onFocus={() => {
                      techFocusedRef.current = true;
                    }}
                    onBlur={() => {
                      techFocusedRef.current = false;
                    }}
                    onChange={(e) => setTechDraft(e.target.value)}
                    placeholder="Cue teknis LED/videotron & lighting segmen ini…"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <Button size="sm" disabled={busy !== null} onClick={() => void saveLiveNotes()}>
                  {busy === 'notes' ? <Spinner /> : <Check />} Simpan catatan live
                </Button>
              </div>

              {presCurrent?.presentation && (
                <Card className="overflow-hidden border-primary/40">
                  <CardHeader className="flex-row items-center gap-2 pb-2">
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <Badge variant="live" className="animate-pulse">PRESENTASI LIVE</Badge>
                      {presCurrent.presentation.title}
                    </CardTitle>
                    <span className="ml-auto font-mono text-xs tabular-nums text-muted-foreground">
                      slide {(presCurrent.presentation.currentSlideIndex ?? 0) + 1} / {presCurrent.presentation.slideCount}
                    </span>
                  </CardHeader>
                  <CardContent>
                    {presFrameUrl ? (
                      <img src={presFrameUrl} alt="Slide presentasi yang sedang tayang" className="max-h-80 w-full rounded-xl border border-border bg-black object-contain" />
                    ) : (
                      <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                        Menunggu frame slide dari aplikasi desktop…
                      </p>
                    )}
                    {role === 'owner' && (
                      <div className="mt-3 flex justify-end">
                        <Button
                          variant="destructive"
                          size="sm"
                          disabled={busy === 'pres-disable'}
                          onClick={() => setPresDisableOpen(true)}
                        >
                          <Ban /> Nonaktifkan sesi presentasi
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}

              <div className="space-y-2 rounded-xl border border-border bg-background/40 p-3.5">
                <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                  Resolume — komposisi sesi ini
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void toggleResolume('blackout')}
                    className={cn(
                      'gap-2 border',
                      effBlackout === true
                        ? 'resolume-glow-on'
                        : effBlackout === false
                          ? 'resolume-glow-off'
                          : 'border-border bg-surface text-foreground',
                    )}
                    aria-pressed={effBlackout === true}
                  >
                    <LightbulbOff /> Blackout
                    <Badge variant={effBlackout === true ? 'destructive' : 'success'}>
                      {effBlackout === null ? 'belum diketahui' : effBlackout ? 'AKTIF' : 'NONAKTIF'}
                    </Badge>
                  </Button>
                  <Button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void toggleResolume('masterMute')}
                    className={cn(
                      'gap-2 border',
                      effMasterMute === true
                        ? 'resolume-glow-on'
                        : effMasterMute === false
                          ? 'resolume-glow-off'
                          : 'border-border bg-surface text-foreground',
                    )}
                    aria-pressed={effMasterMute === true}
                  >
                    <VolumeX /> Mute Master Audio
                    <Badge variant={effMasterMute === true ? 'destructive' : 'success'}>
                      {effMasterMute === null ? 'belum diketahui' : effMasterMute ? 'AKTIF' : 'NONAKTIF'}
                    </Badge>
                  </Button>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Merah menyala = aktif di Resolume Arena. Hijau berpendar pelan = nonaktif. Status mengikuti
                  kondisi komposisi di Arena secara realtime (desktop membaca opacity/volume komposisi).
                  {resolumeState?.pending ? ' Perintah terakhir sedang dikirim ke desktop…' : ''}
                  {resolumeState?.desktopSeenAt &&
                  Date.now() - new Date(resolumeState.desktopSeenAt).getTime() > 8000
                    ? ' Desktop operator belum terhubung — buka sesi ini di aplikasi desktop (yang terhubung ke Resolume) agar tombol berfungsi.'
                    : !resolumeState?.desktopSeenAt
                      ? ' Desktop operator belum terhubung — buka sesi ini di aplikasi desktop (yang terhubung ke Resolume) agar tombol berfungsi.'
                      : ''}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Rundown schedule */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Susunan rundown</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {snapshot.segments.map((s, i) => {
              const state =
                snapshot.status === 'finished' || i < snapshot.currentSegmentIndex
                  ? 'done'
                  : i === snapshot.currentSegmentIndex && snapshot.status === 'running'
                    ? 'current'
                    : 'upcoming';
              return (
                <div
                  key={s.id}
                  className={cn(
                    'flex items-center gap-3 rounded-xl border px-3 py-2.5',
                    state === 'current' && 'border-primary/60 bg-primary/10',
                    state === 'done' && 'border-transparent text-muted-foreground',
                    state === 'upcoming' && 'border-border bg-background/40',
                  )}
                >
                  <span
                    className={cn(
                      'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold',
                      state === 'current' ? 'bg-brand-gradient text-white' : 'bg-surface text-muted-foreground',
                    )}
                  >
                    {state === 'done' ? <Check className="h-3.5 w-3.5" /> : i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn('block truncate text-sm', state === 'current' && 'font-semibold')}>{s.title}</span>
                    <span className="block text-xs text-muted-foreground">{formatDuration(s.durationSec)}{s.pic ? ` · ${s.pic}` : ''}</span>
                  </span>
                  {state === 'current' && <Badge variant="live">live</Badge>}
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>

      <ConfirmDialog
        open={presDisableOpen}
        onOpenChange={setPresDisableOpen}
        title="Nonaktifkan sesi presentasi?"
        description="Sesi presentasi yang sedang tayang dari desktop akan dihentikan sekarang: frame dihapus dan semua stage monitor berhenti menayangkan slide. Tindakan ini hanya bisa dilakukan owner rundown."
        confirmLabel="Nonaktifkan sesi"
        destructive
        loading={busy === 'pres-disable'}
        onConfirm={() => void doDisablePresentation()}
      />

      <ConfirmDialog
        open={stopOpen}
        onOpenChange={setStopOpen}
        title="Akhiri show sekarang?"
        description="Sesi ditandai selesai dan laporan show dibuat dari waktu aktual tiap segmen. Tindakan ini mengakhiri session live untuk semua layar."
        confirmLabel="Akhiri & buat laporan"
        destructive
        loading={busy === 'stop'}
        onConfirm={() => void doStop()}
      />

      <Dialog
        open={pingOpen}
        onOpenChange={(open) => {
          if (!open) stopPing();
          setPingOpen(open);
        }}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Ping stage monitor</DialogTitle>
            <DialogDescription>
              Tahan tombol kirim untuk menampilkan peringatan besar di stage monitor terpilih — overlay hilang
              otomatis saat tombol dilepas (seperti trigger piano di Resolume). Tidak tampil di monitor mode
              presentasi penuh.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium">Stage monitor tujuan</p>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => applyPingSelected(pingOutputs.map((o) => o.id))}
                >
                  Pilih semua
                </Button>
              </div>
              {pingOutputs.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Belum ada stage monitor aktif di rundown ini. Buat dari tombol Stage monitor.
                </p>
              ) : (
                <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                  {pingOutputs.map((o) => (
                    <label
                      key={o.id}
                      className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-border bg-background/40 px-3 py-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-[#FF6A00]"
                        checked={pingSelected.includes(o.id)}
                        onChange={() => togglePingOutput(o.id)}
                      />
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {o.name?.trim() ? o.name : `Monitor #${o.id}`}
                      </span>
                      <Badge variant="secondary">{o.displayMode}</Badge>
                      {o.displayMode === 'presentation' && (
                        <span className="text-xs text-muted-foreground">(ping tidak tampil)</span>
                      )}
                    </label>
                  ))}
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ping-message">Pesan ping</Label>
              <Input
                id="ping-message"
                value={pingMessage}
                onChange={(e) => setPingMessage(e.target.value.slice(0, 300))}
                placeholder="mis. Bersiap — segmen berikutnya 2 menit lagi"
                maxLength={300}
              />
            </div>
            <Button
              type="button"
              size="lg"
              className={cn('w-full select-none', pingHolding && 'brightness-150')}
              variant={pingHolding ? 'destructive' : 'default'}
              disabled={pingSelected.length === 0}
              onClick={() => togglePing()}
              aria-pressed={pingHolding}
            >
              <Siren /> {pingHolding ? 'Matikan ping' : 'Aktifkan ping'}
            </Button>
            <p className="text-center text-xs text-muted-foreground">
              {pingSelected.length === 0
                ? 'Pilih minimal satu stage monitor.'
                : `${pingSelected.length} monitor dipilih${pingHolding ? ' — ping aktif, ketuk lagi untuk mematikan' : ''}.`}
            </p>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={outputOpen} onOpenChange={setOutputOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Stage monitor</DialogTitle>
            <DialogDescription>Buat link baru untuk TV/laptop panggung, atau salin ulang link monitor yang sudah ada.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Button onClick={() => void createOutput()} disabled={creatingOutput} className="w-full">
              {creatingOutput && <Spinner />} Buat link stage monitor baru
            </Button>
            {outputUrl && (
              <div className="flex gap-2">
                <Input readOnly value={outputUrl} aria-label="Link stage monitor baru" />
                <Button
                  variant="secondary"
                  onClick={async () => {
                    const ok = await copyText(outputUrl);
                    if (ok) toast.success('Link disalin');
                    else toast.error('Gagal menyalin link.');
                  }}
                >
                  Salin
                </Button>
              </div>
            )}
            <div className="space-y-2">
              <p className="text-sm font-semibold">Monitor yang sudah ada</p>
              {outputsLoading ? (
                <p className="text-sm text-muted-foreground" role="status">Memuat daftar monitor…</p>
              ) : outputsList.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">
                  Belum ada stage monitor untuk rundown ini. Buat link baru lewat tombol di atas.
                </p>
              ) : (
                outputsList.map((o) => (
                  <div key={o.id} className="flex items-center gap-3 rounded-xl border border-border px-3.5 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{o.name?.trim() || `Monitor ${o.id}`}</p>
                      <p className="text-xs text-muted-foreground">{OUTPUT_MODE_LABELS[o.displayMode] ?? o.displayMode}</p>
                    </div>
                    {o.revokedAt ? (
                      <Badge variant="destructive">Dicabut</Badge>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          const ok = await copyText(outputWebUrl(o));
                          if (ok) toast.success('Link disalin');
                          else toast.error('Gagal menyalin link.');
                        }}
                      >
                        <Copy /> Salin link
                      </Button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOutputOpen(false)}>Tutup</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function BackLink({ id }: { id: number }) {
  return (
    <Link to={`/app/rundowns/${id}/editor`} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground">
      <ArrowLeft className="h-4 w-4" /> Editor
    </Link>
  );
}

export function ShowtimeLoading() {
  return (
    <div className="flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" /> Memuat sesi…
    </div>
  );
}
