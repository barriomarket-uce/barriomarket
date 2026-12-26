/** Set by the development screen /servidor. The build has neither the screen nor this key (check-build.mjs). */
const DEV_SERVER_KEY = 'bm.dev.server';

/** Origin of the API: the one of the page, because Kong serves both (ADR-010). */
export function serverUrl(): string {
  if (process.env.NODE_ENV !== 'production') {
    const chosen = window.localStorage.getItem(DEV_SERVER_KEY);
    if (chosen) return chosen;
  }
  return window.location.origin;
}

/** Development only. An empty value goes back to the origin of the page. */
export function setDevServerUrl(value: string): void {
  if (process.env.NODE_ENV !== 'production') {
    if (value) window.localStorage.setItem(DEV_SERVER_KEY, new URL(value).origin);
    else window.localStorage.removeItem(DEV_SERVER_KEY);
  }
}
