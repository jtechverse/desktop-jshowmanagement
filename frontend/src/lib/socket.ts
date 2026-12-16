import { io, type Socket } from 'socket.io-client';
import { silentRefresh, SOCKET_URL } from './api';
import { isDesktopApp } from './platform';
import { getAccessToken } from './token';

/** True when a JWT's `exp` is in the past (unparseable counts as expired). */
function tokenExpired(token: string): boolean {
  try {
    const payload = token.split('.')[1];
    if (!payload) return true;
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof json.exp !== 'number' || json.exp * 1000 <= Date.now();
  } catch {
    return true;
  }
}

// SOCKET_URL is imported live from ./api (deliberately NOT redeclared here):
// it follows the persisted custom server endpoint, so in the desktop shell
// the socket connects to the LAN server the REST client uses — never to the
// wails.localhost asset origin. (A module-local copy pinned the local
// desktop client to wails.localhost → realtime permanently disconnected,
// masked only by REST fallbacks.)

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
      // Access tokens live 15 minutes; a reconnect with a stale token lands
      // as an anonymous socket whose privileged events (session:join, hold,
      // next...) can never ack — the user-visible "no response" failure.
      // Refresh first when expired (bounded so auth can never hang).
      auth: async (cb) => {
        let token = getAccessToken();
        if (!token || tokenExpired(token)) {
          try {
            const refreshed = await Promise.race([
              silentRefresh(),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 3_000)),
            ]);
            token = refreshed ?? token;
          } catch {
            // keep whatever token we had; server will ack UNAUTHORIZED fast
          }
        }
        cb({ token: token ?? '', platform: isDesktopApp() ? 'desktop' : 'web' });
      },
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

/** Drops the current socket entirely so the next connection re-reads SOCKET_URL (server switch). */
export function resetSocket(): void {
  socket?.disconnect();
  socket = null;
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
