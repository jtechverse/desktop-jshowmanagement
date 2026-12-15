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
