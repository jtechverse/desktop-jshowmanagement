import { api, API_BASE_URL } from './api';
import { isDesktopApp } from './platform';
import { getAccessToken } from './token';
import type { ResolumeMarker } from './types';

export interface ResolumeSettings {
  host: string;
  port: number;
  /** UDP port this app listens on for Arena OSC feedback (blackout/mute state). */
  feedbackPort?: number;
}

export interface ClipMapping {
  id: string;
  name: string;
  timecodeSec: number;
  layer: number;
  clip: number;
  value: number;
  oscAddress: string;
  enabled: boolean;
}

export interface ShowSync {
  sessionId: number;
  positionSec: number;
  running: boolean;
  paused: boolean;
  rundownId?: number;
  segmentId?: number;
  apiBase?: string;
  accessToken?: string;
}

export interface ResolumeMarkerInput {
  name?: string;
  triggerType: 'timecode' | 'segment_start';
  timecodeSec?: number | null;
  segmentId?: number | null;
  layer: number;
  clip: number;
  value: number;
  oscAddress?: string | null;
  enabled?: boolean;
}

export async function listResolumeMarkers(rundownId: number): Promise<ResolumeMarker[]> {
  const res = await api.get<ResolumeMarker[]>(`/rundowns/${rundownId}/resolume-markers`);
  return res.data;
}

export async function createResolumeMarker(
  rundownId: number,
  input: ResolumeMarkerInput,
): Promise<ResolumeMarker> {
  const res = await api.post<ResolumeMarker>(`/rundowns/${rundownId}/resolume-markers`, input);
  return res.data;
}

export async function updateResolumeMarker(
  rundownId: number,
  markerId: number,
  input: ResolumeMarkerInput,
): Promise<ResolumeMarker> {
  const res = await api.patch<ResolumeMarker>(`/rundowns/${rundownId}/resolume-markers/${markerId}`, input);
  return res.data;
}

export async function deleteResolumeMarker(rundownId: number, markerId: number): Promise<void> {
  await api.delete(`/rundowns/${rundownId}/resolume-markers/${markerId}`);
}

/** Tell the Go engine which rundown's backend markers to sync (desktop only). */
export function setResolumeBackend(rundownId: number): void {
  if (!isDesktopApp()) return;
  try {
    window.go?.main?.App?.SetResolumeBackend?.(rundownId, API_BASE_URL, getAccessToken() ?? '');
  } catch {
    // Next Showtime heartbeat re-primes it.
  }
}

export interface ResolumeStatus {
  running: boolean;
  paused: boolean;
  sessionId: number;
  positionSec: number;
  firedCount: number;
  lastFired: {
    mappingId: string;
    name: string;
    address: string;
    value: number;
    timecodeSec: number;
    at: string;
  } | null;
}

function bindings(): WailsDesktopApp {
  const app = window.go?.main?.App;
  if (!app) throw new Error('Fitur Resolume hanya tersedia di aplikasi desktop JSHOWMANAGEMENT.');
  return app;
}

export async function loadResolumeSettings(): Promise<ResolumeSettings> {
  return (await bindings().GetResolumeSettings!()) as ResolumeSettings;
}

export async function saveResolumeSettings(settings: ResolumeSettings): Promise<void> {
  await bindings().SaveResolumeSettings!(settings);
}

export async function listClipMappings(): Promise<ClipMapping[]> {
  return ((await bindings().ListClipMappings!()) ?? []) as ClipMapping[];
}

export async function saveClipMapping(mapping: ClipMapping): Promise<ClipMapping> {
  return (await bindings().SaveClipMapping!(mapping)) as ClipMapping;
}

export async function deleteClipMapping(id: string): Promise<void> {
  await bindings().DeleteClipMapping!(id);
}

export async function testTrigger(mapping: ClipMapping): Promise<void> {
  await bindings().TestTrigger!(mapping);
}

/** Fire-and-forget sync from the showtime page; never throws into the UI. */
export function pushShowSync(sync: ShowSync): void {
  if (!isDesktopApp()) return;
  try {
    window.go?.main?.App?.SyncShowPosition?.(sync);
  } catch {
    // Desktop binding unavailable (e.g. mid-restart) — next heartbeat retries.
  }
}

export async function getResolumeStatusSafe(): Promise<ResolumeStatus | null> {
  if (!isDesktopApp()) return null;
  try {
    return (await window.go?.main?.App?.GetResolumeStatus?.()) as ResolumeStatus;
  } catch {
    return null;
  }
}
