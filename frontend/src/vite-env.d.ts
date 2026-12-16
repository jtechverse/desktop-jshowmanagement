/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_SOCKET_URL?: string;
  readonly VITE_STAGE_MONITOR_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface WailsDesktopApp {
  GetAppInfo?: () => Promise<{ version: string; platform: string; goVersion: string }>;
  GetPlatform?: () => Promise<string>;
  // Resolume OSC bindings (desktop only). Typed properly in lib/resolume.ts.
  GetResolumeSettings?: () => Promise<unknown>;
  SaveResolumeSettings?: (settings: unknown) => Promise<void>;
  ListClipMappings?: () => Promise<unknown[]>;
  SaveClipMapping?: (mapping: unknown) => Promise<unknown>;
  DeleteClipMapping?: (id: string) => Promise<void>;
  TestTrigger?: (mapping: unknown) => Promise<void>;
  SyncShowPosition?: (sync: unknown) => void;
  GetResolumeStatus?: () => Promise<unknown>;
  // Presentation bindings (desktop only). Typed properly in lib/presentation.ts.
  PickPresentationFile?: () => Promise<string>;
  PreparePresentation?: (path: string) => Promise<unknown>;
  GetSlidePreview?: (index: number) => Promise<string>;
  StartPresentation?: (rundownId: number, apiBase: string, accessToken: string) => Promise<unknown>;
  ResumePresentation?: (apiBase: string, accessToken: string) => Promise<unknown>;
  SetPresentationToken?: (accessToken: string) => void;
  ShowSlide?: (index: number) => Promise<unknown>;
  NextSlide?: () => Promise<unknown>;
  PrevSlide?: () => Promise<unknown>;
  EndPresentation?: () => Promise<void>;
  GetPresentationState?: () => Promise<unknown>;
  ToggleFullscreen?: () => void;
  SetResolumeBackend?: (rundownId: number, apiBase: string, accessToken: string) => void;
  DesktopLogin?: (email: string, password: string, apiBase: string) => Promise<unknown>;
  DesktopRegister?: (name: string, email: string, password: string, apiBase: string) => Promise<unknown>;
  DesktopLogout?: () => Promise<void>;
  ClearDesktopSession?: () => void;
  StartDesktopGoogleLogin?: (apiBase: string) => Promise<unknown>;
  RestoreDesktopSession?: (apiBase: string) => Promise<unknown>;
  // Auto-update bindings (desktop only). Typed properly in lib/update.ts.
  CheckDesktopUpdate?: (apiBase: string) => Promise<unknown>;
  InstallDesktopUpdate?: (info: unknown) => Promise<void>;
  // Native toast notification from the system tray (desktop only).
  ShowBroadcastNotification?: (title: string, message: string) => Promise<void>;
  // Discover SERVER JSHOWMANAGEMENT LOKAL beacons on the LAN (desktop only).
  DiscoverLocalServers?: () => Promise<import('@/lib/platform').LocalServerBeacon[]>;
  // Open a URL in the system browser instead of navigating the WebView.
  OpenExternalURL?: (url: string) => Promise<void>;
}

interface Window {
  go?: { main?: { App?: WailsDesktopApp } };
  runtime?: {
    EventsOn?: (event: string, callback: (data: never) => void) => unknown;
    EventsOff?: (event: string, ...additionalEventNames: string[]) => void;
  };
}
