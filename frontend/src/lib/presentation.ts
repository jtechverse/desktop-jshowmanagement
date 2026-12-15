import { API_BASE_URL } from './api';
import { isDesktopApp } from './platform';
import { getAccessToken } from './token';

export interface SlideInfo {
  index: number;
  label: string;
}

export interface PreparedPresentation {
  title: string;
  sourceType: string;
  slideCount: number;
  slides: SlideInfo[];
}

export interface PresentationState {
  loaded: boolean;
  fileName: string;
  sourceType: string;
  slideCount: number;
  current: number;
  started: boolean;
  rundownId: number;
  backendId: number;
  title: string;
  slides: SlideInfo[] | null;
  /** True only right after ResumePresentation recovered a previous session. */
  resumed?: boolean;
}

function bindings(): WailsDesktopApp {
  const app = window.go?.main?.App;
  if (!app) throw new Error('Fitur presentasi hanya tersedia di aplikasi desktop JSHOWMANAGEMENT.');
  return app;
}

export async function pickPresentationFile(): Promise<string> {
  return (await bindings().PickPresentationFile!()) as string;
}

export async function preparePresentation(path: string): Promise<PreparedPresentation> {
  return (await bindings().PreparePresentation!(path)) as PreparedPresentation;
}

export async function getSlidePreview(index: number): Promise<string> {
  return (await bindings().GetSlidePreview!(index)) as string;
}

export async function startPresentation(rundownId: number): Promise<PresentationState> {
  const token = getAccessToken();
  if (!token) throw new Error('Sesi login tidak ditemukan. Masuk lagi ya.');
  return (await bindings().StartPresentation!(rundownId, API_BASE_URL, token)) as PresentationState;
}

/**
 * Re-attach to a presentation session left live by a previous app run
 * (closed abruptly / crashed). Returns the current state with
 * `resumed: true` when a session was recovered; a plain not-started state
 * when there is nothing to resume.
 */
export async function resumePresentation(): Promise<PresentationState> {
  const token = getAccessToken();
  if (!token) throw new Error('Sesi login tidak ditemukan. Masuk lagi ya.');
  return (await bindings().ResumePresentation!(API_BASE_URL, token)) as PresentationState;
}

export function pushPresentationToken(): void {
  if (!isDesktopApp()) return;
  const token = getAccessToken();
  if (token) {
    try {
      window.go?.main?.App?.SetPresentationToken?.(token);
    } catch {
      // Next heartbeat retries.
    }
  }
}

export async function showSlide(index: number): Promise<PresentationState> {
  return (await bindings().ShowSlide!(index)) as PresentationState;
}

export async function nextSlide(): Promise<PresentationState> {
  return (await bindings().NextSlide!()) as PresentationState;
}

export async function prevSlide(): Promise<PresentationState> {
  return (await bindings().PrevSlide!()) as PresentationState;
}

export async function endPresentation(): Promise<void> {
  await bindings().EndPresentation!();
}

export async function getPresentationState(): Promise<PresentationState> {
  return (await bindings().GetPresentationState!()) as PresentationState;
}

export function togglePresentationFullscreen(): void {
  try {
    window.go?.main?.App?.ToggleFullscreen?.();
  } catch {
    // Non-desktop fallback: ignore.
  }
}
