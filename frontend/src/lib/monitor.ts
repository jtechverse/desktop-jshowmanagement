import { API_BASE_URL } from './api';
import { isDesktopApp } from './platform';

/**
 * Origin for public stage-monitor links (/m/:token).
 *
 * Production runs the live stage monitor on its own subdomain
 * (stage-monitor.jshow.my.id) so TV/laptop panggung links never depend on
 * the API or app hosts. Resolution order:
 *   1. VITE_STAGE_MONITOR_URL baked at build time (web & desktop releases).
 *   2. Desktop shell: derived from the API origin (api.<apex> -> stage-monitor.<apex>).
 *   3. Web: the current origin (app subdomain in production, Vite in dev).
 */
export function stageMonitorOrigin(): string {
  const configured = (import.meta.env.VITE_STAGE_MONITOR_URL ?? '').trim().replace(/\/$/, '');
  if (configured) return configured;
  if (isDesktopApp()) {
    try {
      const url = new URL(API_BASE_URL);
      if (url.hostname.startsWith('api.')) {
        const port = url.port ? `:${url.port}` : '';
        return `${url.protocol}//stage-monitor.${url.hostname.slice(4)}${port}`;
      }
      return url.origin;
    } catch {
      return window.location.origin;
    }
  }
  return window.location.origin;
}

export function stageMonitorUrl(urlPath: string): string {
  return `${stageMonitorOrigin()}${urlPath}`;
}

/**
 * Full stage-monitor URL for an output DTO. ALWAYS resolves through
 * urlPath (or rebuilds `/m/<token>` from the plain token) — never
 * returns the bare origin while the output has a token. (A previous
 * copy handler fell back to '' and copied only the domain.)
 */
export function outputWebUrl(o: { urlPath?: string | null; token?: string | null }): string {
  const path = o.urlPath ?? (o.token ? `/m/${o.token}` : '');
  return stageMonitorUrl(path);
}

/**
 * Clipboard write with a textarea fallback: the async Clipboard API is
 * unavailable/rejected in some WebView2 contexts, which used to leave
 * stale clipboard content behind. Returns whether the copy succeeded.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.setAttribute('readonly', '');
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
