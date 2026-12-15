import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { getAccessToken, setAccessToken } from './token';
import type { ApiErrorBody } from './types';

export const API_BASE_URL = import.meta.env.VITE_API_URL ?? '/api';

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
