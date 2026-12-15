/**
 * Access token lives in memory only (never localStorage). The long-lived
 * credential is the backend's HttpOnly refresh cookie; on reload the app
 * silently exchanges it via POST /auth/refresh.
 */
let accessToken: string | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}
