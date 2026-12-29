import { FIRST_YEAR, splitYear } from "@anagroci/contract/domain/portalYear";

/**
 * Demo mode (docs/DEMO_MODE.md): the same app at /demo, talking to the demo server and its own database. The address alone
 * decides, once, when the page loads: a tab is one or the other for as long as it is open, and nothing a person clicks inside
 * the app can carry a practice save to the real records or the other way round.
 */
export const DEMO_ROOT = "/demo";
export const IS_DEMO = typeof window !== "undefined" && /^\/demo(\/|$)/.test(window.location.pathname);

/**
 * The year's portal this page is in, from its address (/2027/…), for as long as it is open: as with demo mode, nothing a person
 * clicks can carry a save into another year. Null when the address names none — main.tsx then sends it to one before the app
 * starts — and in demo mode, which has no years.
 */
export const YEAR: number | null = typeof window === "undefined" || IS_DEMO ? null : splitYear(window.location.pathname).year;

/** What the router's own paths, and the API's, start with. */
export const APP_ROOT = IS_DEMO ? DEMO_ROOT : YEAR === null ? "" : `/${YEAR}`;
export const yearUrl = (year: number) => `/${year}/`;
/** Where this mode's start page is, for a full reload. */
export const HOME_URL = `${APP_ROOT}/`;

/** The browser remembers a few conveniences per site (last warehouse, last data seen). Both modes, and every year, are one site to it,
 * so each keeps its own under its own name (the first year under the name everything had before years existed). */
const DEMO_PREFIX = "demo:";
export const storageKey = (key: string): string => (IS_DEMO ? DEMO_PREFIX + key : YEAR !== null && YEAR !== FIRST_YEAR ? `y${YEAR}:${key}` : key);

/** Left in the tab by the demo, for the real app to notice if the address is changed (components/demo/LeftDemoNotice.tsx). Kept
 * per tab, and under the demo's prefix so that signing in or out of the real app doesn't lose it. */
const DEMO_VISIT = `${DEMO_PREFIX}visited`;
export function markDemoVisit(): void {
  try { sessionStorage.setItem(DEMO_VISIT, "1"); } catch { /* storage blocked: only the notice is lost */ }
}
export function leftDemo(): boolean {
  try { return !IS_DEMO && sessionStorage.getItem(DEMO_VISIT) !== null; } catch { return false; }
}
export function forgetDemoVisit(): void {
  try { sessionStorage.removeItem(DEMO_VISIT); } catch { /* as above */ }
}

/** Empties what this mode remembered, in every year (one sign-in is for all of them), leaving the other mode's: signing out of
 * the demo is not signing out of the app. */
export function clearStorage(storage: Storage): void {
  for (const key of Object.keys(storage)) if (key.startsWith(DEMO_PREFIX) === IS_DEMO) storage.removeItem(key);
}
