/**
 * Demo mode (docs/DEMO_MODE.md): the same app at /demo, talking to the demo server and its own database. The address alone
 * decides, once, when the page loads: a tab is one or the other for as long as it is open, and nothing a person clicks inside
 * the app can carry a practice save to the real records or the other way round.
 */
export const DEMO_ROOT = "/demo";
export const IS_DEMO = typeof window !== "undefined" && /^\/demo(\/|$)/.test(window.location.pathname);

/** What the router's own paths, and the API's, start with. */
export const APP_ROOT = IS_DEMO ? DEMO_ROOT : "";
/** Where this mode's start page is, for a full reload. */
export const HOME_URL = `${APP_ROOT}/`;

/** The browser remembers a few conveniences per site (last warehouse, last data seen). Both modes are one site to it, so each
 * keeps its own under its own name. */
const DEMO_PREFIX = "demo:";
export const storageKey = (key: string): string => (IS_DEMO ? DEMO_PREFIX + key : key);

/** Empties what this mode remembered, leaving the other's: signing out of the demo is not signing out of the app. */
export function clearStorage(storage: Storage): void {
  for (const key of Object.keys(storage)) if (key.startsWith(DEMO_PREFIX) === IS_DEMO) storage.removeItem(key);
}
