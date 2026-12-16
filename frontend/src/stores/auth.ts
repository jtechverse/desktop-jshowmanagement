import { create } from 'zustand';
import { api, setExternalRefreshHandler, setOnSessionExpired, silentRefresh } from '@/lib/api';
import {
  clearDesktopSessionSafe,
  desktopLogin,
  desktopLogoutSafe,
  desktopRegister,
  restoreDesktopSessionSafe,
} from '@/lib/desktopAuth';
import { isDesktopApp, waitForDesktopBindings } from '@/lib/platform';
import { connectSocket, disconnectSocket } from '@/lib/socket';
import { setAccessToken } from '@/lib/token';
import type { AuthResponse, User } from '@/lib/types';

interface AuthState {
  user: User | null;
  booted: boolean;
  setSession: (data: AuthResponse) => void;
  clearSession: () => void;
  boot: () => Promise<void>;
  login: (email: string, password: string) => Promise<User>;
  register: (name: string, email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  booted: false,

  setSession: (data) => {
    setAccessToken(data.accessToken);
    set({ user: data.user, booted: true });
    connectSocket();
  },

  clearSession: () => {
    setAccessToken(null);
    set({ user: null, booted: true });
    disconnectSocket();
    clearDesktopSessionSafe();
  },

  boot: async () => {
    if (get().booted) return;
    // Desktop shell: restore the session persisted by the Go loopback flow.
    // Await bindings briefly: on a slow first load the bundle can run
    // before `window.go` is injected, and treating that as web mode stuck
    // the whole session (menus, login path) in web UI until a restart.
    const desktopReady = await waitForDesktopBindings(1500);
    if (desktopReady) {
      const restored = await restoreDesktopSessionSafe();
      if (restored) {
        setAccessToken(restored.accessToken);
        set({ user: restored.user, booted: true });
        connectSocket();
        return;
      }
    }
    // Late-binding safety net: if the Wails bindings showed up after the
    // bounded wait above (slow first load), the desktop session restore was
    // skipped and this launch would fall into web mode (web login UI inside
    // the desktop shell, ephemeral cookie-jar session). Retry the restore
    // once shortly after boot; adopt it only if nobody signed in meanwhile.
    if (!desktopReady) {
      setTimeout(() => {
        if (get().user || !isDesktopApp()) return;
        void restoreDesktopSessionSafe()
          .then((restored) => {
            if (!restored || get().user) return;
            setAccessToken(restored.accessToken);
            set({ user: restored.user, booted: true });
            connectSocket();
          })
          .catch(() => {});
      }, 3000);
    }
    const token = await silentRefresh();
    if (token) {
      try {
        const me = await api.get<User>('/auth/me');
        set({ user: me.data, booted: true });
        connectSocket();
        return;
      } catch {
        setAccessToken(null);
      }
    }
    set({ user: null, booted: true });
  },

  login: async (email, password) => {
    // Desktop: Go proxies the login and persists the refresh cookie in its
    // own session file, so the next launch restores without the WebView jar.
    const data = isDesktopApp()
      ? await desktopLogin(email, password)
      : (await api.post<AuthResponse>('/auth/login', { email, password })).data;
    get().setSession(data);
    return data.user;
  },

  register: async (name, email, password) => {
    const data = isDesktopApp()
      ? await desktopRegister(name, email, password)
      : (await api.post<AuthResponse>('/auth/register', { name, email, password })).data;
    get().setSession(data);
    return data.user;
  },

  logout: async () => {
    if (isDesktopApp()) {
      await desktopLogoutSafe();
    } else {
      try {
        await api.post('/auth/logout');
      } catch {
        // Session is cleared locally regardless of the server response.
      }
    }
    get().clearSession();
  },
}));

setOnSessionExpired(() => {
  useAuthStore.getState().clearSession();
});

// Desktop: every silent refresh (boot + 401 retries) goes through the Go
// session store instead of the ephemeral WebView cookie jar.
setExternalRefreshHandler(async () => {
  if (!isDesktopApp()) return null;
  const restored = await restoreDesktopSessionSafe();
  if (!restored) return null;
  setAccessToken(restored.accessToken);
  useAuthStore.setState({ user: restored.user, booted: true });
  return restored.accessToken;
});
