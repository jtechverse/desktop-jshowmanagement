import { io, type Socket } from 'socket.io-client';
import { isDesktopApp } from './platform';
import { getAccessToken } from './token';

export const SOCKET_URL = import.meta.env.VITE_SOCKET_URL ?? window.location.origin;

let socket: Socket | null = null;

/**
 * Single shared Socket.IO connection. The access token is read at connect
 * (and reconnect) time via the auth callback, so token rotation does not
 * require reconnecting; callers re-join rooms after `connect`.
 */
export function getSocket(): Socket {
  if (!socket) {
    socket = io(SOCKET_URL, {
      autoConnect: false,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 800,
      reconnectionDelayMax: 5_000,
      timeout: 10_000,
      auth: (cb) =>
        cb({ token: getAccessToken() ?? '', platform: isDesktopApp() ? 'desktop' : 'web' }),
    });
  }
  return socket;
}

export function connectSocket(): Socket {
  const s = getSocket();
  if (!s.connected) s.connect();
  return s;
}

export function disconnectSocket(): void {
  socket?.disconnect();
}

export interface Ack<T = any> {
  ok: boolean;
  data?: T;
  code?: string;
  error?: string;
  params?: Record<string, unknown>;
}

export function emitAck<T = any>(event: string, payload: unknown, timeoutMs = 20_000): Promise<Ack<T>> {
  const s = connectSocket();
  return new Promise((resolve) => {
    const timer = setTimeout(
      () => resolve({ ok: false, code: 'TIMEOUT', error: `Tidak ada balasan untuk ${event}` }),
      timeoutMs,
    );
    s.timeout(timeoutMs).emit(event, payload, (ack: Ack<T>) => {
      clearTimeout(timer);
      resolve(ack ?? { ok: false, code: 'NO_RESPONSE', error: 'Tidak ada balasan dari server' });
    });
  });
}
