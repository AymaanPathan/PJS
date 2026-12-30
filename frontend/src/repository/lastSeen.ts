/**
 * What this person last had on screen — trucks, jute ledgers, masters — kept in the browser so a refresh shows it at once while
 * the server is asked again (24 Dec 2026). Never the truth: the app marks it as old and takes no typing over it until the
 * fresh copy is in (state/TrackingContext.tsx, App.tsx's LoadGate). One copy, for one user: it is read only by the user it
 * was saved for, and signing out or an ended session empties it (state/AuthContext.tsx).
 *
 * IndexedDB, not localStorage: a thousand trucks are over 2 MB, about all localStorage holds. Blocked or full storage only
 * means nothing is remembered.
 */
import { IS_DEMO, storageKey } from "../config/appMode";
import type { ReceiptRecord } from "../types/receipt";
import type { LedgerEntries } from "./juteRepo";
import type { Masters } from "./mastersRepo";

export interface LastSeen { receipts: ReceiptRecord[]; ledgers: LedgerEntries; masters: Masters; savedAt: string }
interface Kept extends LastSeen { userId: string; build: string }

const DB = storageKey("anagroci-last-seen");
const STORE = "last";
const KEY = "last";
/** A new version of the app may read records differently, so it starts without the old one's copy. The built file's own address
 * changes with its content; the dev server has no such address. */
const BUILD = import.meta.env.DEV ? "dev" : import.meta.url;
/** Set while a remembered copy is on screen. Still there at the next start, it means that copy never gave way to a fresh one —
 * perhaps because it broke the page — so it isn't used again. */
const IN_USE = storageKey("anagroci-last-seen-in-use");

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  try {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = act(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
}

export async function readLastSeen(userId: string): Promise<LastSeen | null> {
  try { if (sessionStorage.getItem(IN_USE)) return null; } catch { return null; }
  const kept = (await run("readonly", (s) => s.get(KEY))) as Kept | undefined;
  return kept && kept.userId === userId && kept.build === BUILD ? kept : null;
}

export const saveLastSeen = (userId: string, seen: Omit<LastSeen, "savedAt">) =>
  run("readwrite", (s) => s.put({ ...seen, userId, build: BUILD, savedAt: new Date().toISOString() } satisfies Kept, KEY));

/** Every year's copy, not only this one's: one sign-in, and so one sign-out, is for all of them. */
export async function clearLastSeen(): Promise<void> {
  await run("readwrite", (s) => s.clear());
  if (IS_DEMO) return;
  try {
    // Older Firefox can't list them; a copy left behind is still only ever read by the user it was saved for.
    for (const { name } of await indexedDB.databases()) {
      if (name && name !== DB && /^(y\d{4}:)?anagroci-last-seen$/.test(name)) indexedDB.deleteDatabase(name);
    }
  } catch { /* nothing more to forget */ }
}

export function markLastSeenInUse(inUse: boolean): void {
  try { if (inUse) sessionStorage.setItem(IN_USE, "1"); else sessionStorage.removeItem(IN_USE); } catch { /* storage blocked: nothing was remembered either */ }
}
