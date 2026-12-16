import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { getAccessToken, setAccessToken } from './token';
import type { ApiErrorBody } from './types';

export const DEFAULT_API_BASE_URL = import.meta.env.VITE_API_URL ?? '/api';
export let DEFAULT_SOCKET_URL = import.meta.env.VITE_SOCKET_URL ?? new URL('/api', window.location.origin).origin;

/**
 * Desktop-only custom server endpoint (SERVER JSHOWMANAGEMENT LOKAL).
 * The regular desktop app points at the production platform baked in at
 * build time; a user may instead point it at a local server instance by
 * host/IP + port (with or without scheme, with or without a trailing
 * `/api`). The choice is persisted in localStorage and wins over the
 * baked-in default for REST, Socket.IO, presentations, and Resolume —
 * the desktop OTA channel deliberately stays on the production default.
 */
export const SERVER_URL_STORAGE_KEY = 'jshowmanagement.serverUrl';

export interface ServerEndpoint {
  /** Origin only, e.g. http://192.168.1.20:4310 */
  origin: string;
  /** REST base under that origin, e.g. http://192.168.1.20:4310/api */
  apiBase: string;
}

/** Accepts `192.168.1.20:4311`, `http://192.168.1.20:4310`, `…:4311/api`, dst. */
export function normalizeServerEndpoint(input: string): ServerEndpoint | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname) return null;
    return { origin: url.origin, apiBase: `${url.origin}/api` };
  } catch {
    return null;
  }
}

/** Loopback hosts are never a valid LAN server target for the desktop client. */
export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h === '[::1]' || h.startsWith('127.');
}

export function getConfiguredServerOrigin(): string | null {
  try {
    const raw = window.localStorage.getItem(SERVER_URL_STORAGE_KEY);
    if (!raw) return null;
    const normalized = normalizeServerEndpoint(raw);
    if (!normalized) {
      window.localStorage.removeItem(SERVER_URL_STORAGE_KEY);
      return null;
    }
    return normalized.origin;
  } catch {
    return null;
  }
}

const initialServerOrigin = getConfiguredServerOrigin();
export let API_BASE_URL = initialServerOrigin ? `${initialServerOrigin}/api` : DEFAULT_API_BASE_URL;
export let SOCKET_URL = initialServerOrigin ?? DEFAULT_SOCKET_URL;

/**
 * Switches REST + socket endpoints live (callers reset the socket and
 * clear any session belonging to the previous server first). Pass null
 * to return to the baked-in production default.
 */
export function applyServerEndpoint(origin: string | null): void {
  const normalized = origin ? normalizeServerEndpoint(origin) : null;
  try {
    if (normalized) window.localStorage.setItem(SERVER_URL_STORAGE_KEY, normalized.origin);
    else window.localStorage.removeItem(SERVER_URL_STORAGE_KEY);
  } catch {
    // Storage unavailable (private mode): the switch lasts this session only.
  }
  API_BASE_URL = normalized?.apiBase ?? DEFAULT_API_BASE_URL;
  SOCKET_URL = normalized?.origin ?? DEFAULT_SOCKET_URL;
  api.defaults.baseURL = API_BASE_URL;
  refreshClient.defaults.baseURL = API_BASE_URL;
}

/** Desktop OTA always comes from the production platform, even on a local server. */
export function getDesktopUpdateApiBase(): string {
  return getConfiguredServerOrigin() ? DEFAULT_API_BASE_URL : API_BASE_URL;
}

/** Plain client for the refresh call (must never recurse into the interceptor). */
const refreshClient = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

export const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
  timeout: 30_000,
});

type RetryConfig = InternalAxiosRequestConfig & { _retried?: boolean };

let refreshPromise: Promise<string | null> | null = null;
let onSessionExpired: (() => void) | null = null;
let externalRefreshHandler: (() => Promise<string | null>) | null = null;

export function setOnSessionExpired(handler: () => void): void {
  onSessionExpired = handler;
}

/**
 * Desktop shell registers a Go-backed refresh (persisted refresh cookie),
 * which takes precedence over the WebView cookie jar — that jar does not
 * reliably persist across launches, the Go-side session file does.
 */
export function setExternalRefreshHandler(handler: () => Promise<string | null>): void {
  externalRefreshHandler = handler;
}

/** Exchange the refresh cookie for a fresh access token (single-flight). */
export function silentRefresh(): Promise<string | null> {
  refreshPromise ??= (async () => {
    if (externalRefreshHandler) {
      const token = await externalRefreshHandler().catch(() => null);
      if (token) return token;
      // Fall through to the cookie-jar refresh as a second chance.
    }
    try {
      const res = await refreshClient.post<{ accessToken: string }>('/auth/refresh');
      setAccessToken(res.data.accessToken);
      return res.data.accessToken;
    } catch {
      setAccessToken(null);
      return null;
    }
  })().finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}

api.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (res) => res,
  async (error: AxiosError<ApiErrorBody>) => {
    const config = error.config as RetryConfig | undefined;
    const url = config?.url ?? '';
    const isAuthEndpoint =
      url.includes('/auth/refresh') || url.includes('/auth/login') || url.includes('/auth/register');
    if (error.response?.status === 401 && config && !config._retried && !isAuthEndpoint) {
      config._retried = true;
      const token = await silentRefresh();
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
        return api.request(config);
      }
      onSessionExpired?.();
    }
    return Promise.reject(error);
  },
);

export function apiErrorMessage(error: unknown, fallback = 'Terjadi kesalahan. Coba lagi.'): string {
  if (axios.isAxiosError<ApiErrorBody>(error)) {
    const body = error.response?.data;
    if (body?.code === 'EMAIL_NOT_VERIFIED') return 'Email belum terverifikasi. Cek inbox untuk link verifikasi.';
    if (body?.code === 'PLAN_LIMIT_REACHED') return 'Batas plan tercapai. Upgrade langganan untuk melanjutkan.';
    if (body?.code === 'SEGMENT_INDEX_MISMATCH') return 'Segmen sudah berpindah oleh controller lain. Tampilan diperbarui.';
    if (body?.error) return body.error;
    if (!error.response) return 'Tidak bisa terhubung ke server. Periksa koneksi lalu coba lagi.';
  }
  return fallback;
}

export function apiErrorCode(error: unknown): string | undefined {
  if (axios.isAxiosError<ApiErrorBody>(error)) return error.response?.data?.code;
  return undefined;
}
