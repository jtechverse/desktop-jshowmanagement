import { ArrowDownWideNarrow, ArrowLeft, Minus, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { RundownGoneState } from '@/components/RundownGoneState';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/feedback';
import { api, apiErrorCode, apiErrorMessage } from '@/lib/api';
import { connectSocket, emitAck } from '@/lib/socket';
import type { SessionSnapshot } from '@/lib/types';
import { cn } from '@/lib/utils';

const SIZES = [28, 36, 44, 56, 68];

export function PrompterPage() {
  const { id } = useParams();
  const rundownId = Number(id);
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [rundownGone, setRundownGone] = useState(false);
  const [sizeIdx, setSizeIdx] = useState(2);
  const [autoScroll, setAutoScroll] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const joinedRef = useRef<number | null>(null);

  const apply = (s: SessionSnapshot) => setSnapshot((prev) => (prev?.id === s.id || !prev ? s : s));

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await api.get<SessionSnapshot>(`/rundowns/${rundownId}/session`);
        if (alive) apply(res.data);
      } catch (err) {
        if (alive && apiErrorCode(err) === 'RUNDOWN_NOT_FOUND') setRundownGone(true);
        else if (alive && apiErrorCode(err) !== 'NO_SESSION') toast.error(apiErrorMessage(err, 'Gagal memuat sesi.'));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [rundownId]);

  useEffect(() => {
    if (!snapshot || snapshot.status !== 'running') return;
    const socket = connectSocket();
    const sessionId = snapshot.id;
    const join = () => {
      if (joinedRef.current === sessionId) return;
      void emitAck('session:join', { sessionId }).then((ack) => {
        if (ack.ok) {
          joinedRef.current = sessionId;
          if (ack.data) apply(ack.data as SessionSnapshot);
        }
      });
    };
    const onSnap = (s: SessionSnapshot) => {
      if (s.id === sessionId) apply(s);
    };
    socket.on('connect', join);
    socket.on('session:update', onSnap);
    socket.on('segment:start', onSnap);
    socket.on('session:finished', onSnap);
    socket.on('session:cancelled', onSnap);
    if (socket.connected) join();
    return () => {
      socket.off('connect', join);
      socket.off('session:update', onSnap);
      socket.off('segment:start', onSnap);
      socket.off('session:finished', onSnap);
      socket.off('session:cancelled', onSnap);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot?.id, snapshot?.status]);

  // Scroll the active cue into view on segment change.
  useEffect(() => {
    if (!autoScroll) return;
    scrollRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [snapshot?.currentSegmentIndex, snapshot?.segment?.id, autoScroll]);

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (rundownGone) return <RundownGoneState />;

  const fontSize = SIZES[Math.min(sizeIdx, SIZES.length - 1)]!;

  return (
    <div className="flex min-h-[calc(100vh-8rem)] flex-col">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link
          to={`/app/rundowns/${rundownId}/showtime`}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Showtime
        </Link>
        <span className="font-display text-lg font-bold">Prompter MC</span>
        <span className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="icon" aria-label="Perkecil teks" disabled={sizeIdx === 0} onClick={() => setSizeIdx((i) => Math.max(0, i - 1))}>
            <Minus />
          </Button>
          <Button variant="outline" size="icon" aria-label="Perbesar teks" disabled={sizeIdx >= SIZES.length - 1} onClick={() => setSizeIdx((i) => Math.min(SIZES.length - 1, i + 1))}>
            <Plus />
          </Button>
          <Button variant={autoScroll ? 'default' : 'outline'} size="sm" onClick={() => setAutoScroll((v) => !v)} aria-pressed={autoScroll}>
            <ArrowDownWideNarrow /> Auto-scroll
          </Button>
        </span>
      </div>

      {!snapshot || snapshot.status !== 'running' ? (
        <div className="flex flex-1 items-center justify-center rounded-3xl border border-dashed border-border p-10 text-center" role="status">
          <div>
            <p className="font-display text-2xl font-bold">Menunggu show dimulai…</p>
            <p className="mt-2 text-sm text-muted-foreground">Teks prompter akan tampil di sini mengikuti segmen aktif.</p>
          </div>
        </div>
      ) : (
        <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto rounded-3xl border border-border bg-black px-6 py-8 sm:px-10" aria-live="polite">
          {snapshot.segments.map((s, i) => {
            const isCurrent = i === snapshot.currentSegmentIndex;
            const isNext = i === snapshot.currentSegmentIndex + 1;
            const isPast = i < snapshot.currentSegmentIndex;
            return (
              <article
                key={s.id}
                data-active={isCurrent}
                className={cn(
                  'rounded-2xl px-5 py-4 transition-opacity',
                  isCurrent && 'border border-primary/50 bg-primary/10',
                  isPast && 'opacity-35',
                  isNext && 'opacity-70',
                  !isCurrent && !isNext && !isPast && 'opacity-50',
                )}
              >
                <p className="text-xs font-semibold uppercase tracking-widest text-primary">
                  {isCurrent ? 'Sekarang' : isNext ? 'Berikutnya' : `Segmen ${i + 1}`}
                </p>
                <h2 className="mt-1 font-display font-bold" style={{ fontSize: Math.max(18, fontSize * 0.55) }}>
                  {s.title}
                </h2>
                <p className="mt-2 whitespace-pre-line leading-snug" style={{ fontSize }}>
                  {s.prompterText?.trim() || (isCurrent ? 'Belum ada teks prompter untuk segmen ini.' : '')}
                </p>
                {s.notes && <p className="mt-3 text-sm text-muted-foreground">Catatan: {s.notes}</p>}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
