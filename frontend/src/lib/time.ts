import type { SessionSnapshot } from './types';

/**
 * Live timer math shared by Showtime, Prompter and Stage Monitor.
 * The server sends timestamps + accumulated pause; the client derives
 * elapsed/remaining locally every tick using a server-clock offset
 * captured when the snapshot was received. Server never ticks per second.
 */
export interface LiveTiming {
  elapsedSec: number;
  remainingSec: number;
  isPaused: boolean;
  holdElapsedSec: number;
}

export function serverNowMs(snapshot: SessionSnapshot, receivedAtClientMs: number, clientNowMs: number): number {
  const serverReceiptMs = new Date(snapshot.serverNow).getTime();
  const offset = serverReceiptMs - receivedAtClientMs;
  return clientNowMs + offset;
}

/**
 * Global show-elapsed seconds (since session start, excluding every pause).
 * This is the timeline Resolume timecode mappings key off: it advances
 * continuously while running, freezes during HOLD, and is unaffected by
 * NEXT/BACK segment jumps.
 */
export function showElapsedSec(snapshot: SessionSnapshot, nowServerMs: number): number {
  const startedMs = new Date(snapshot.startedAt).getTime();
  if (!startedMs) return 0;
  const ongoingPause =
    snapshot.isPaused && snapshot.pausedAt
      ? Math.max(0, (nowServerMs - new Date(snapshot.pausedAt).getTime()) / 1000)
      : 0;
  return Math.max(0, (nowServerMs - startedMs) / 1000 - snapshot.totalPauseSec - ongoingPause);
}

export function computeTiming(snapshot: SessionSnapshot, nowServerMs: number): LiveTiming {
  if (snapshot.status !== 'running' || !snapshot.segment || !snapshot.currentSegmentStartedAt) {
    return { elapsedSec: 0, remainingSec: snapshot.segment?.durationSec ?? 0, isPaused: snapshot.isPaused, holdElapsedSec: 0 };
  }
  const startedMs = new Date(snapshot.currentSegmentStartedAt).getTime();
  const ongoingPause = snapshot.isPaused && snapshot.pausedAt
    ? Math.max(0, (nowServerMs - new Date(snapshot.pausedAt).getTime()) / 1000)
    : 0;
  const pauseSec = snapshot.accumulatedPauseSec + ongoingPause;
  const elapsed = Math.max(0, (nowServerMs - startedMs) / 1000 - pauseSec);
  return {
    elapsedSec: elapsed,
    remainingSec: snapshot.segment.durationSec - elapsed,
    isPaused: snapshot.isPaused,
    holdElapsedSec: pauseSec,
  };
}
