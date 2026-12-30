/**
 * Which years are open. A year is open once its schema is built and filled, which is written last, as the schema's own comment:
 * one half made by a failed attempt has none, so it is never served and the next attempt starts it over. Kept in memory
 * after the first read; the API is one process (events/bus.ts), and opening a year refreshes it.
 */
import { FIRST_YEAR } from "@anagroci/contract/domain/portalYear";
import { accountsDb } from "../db.js";
import { DEMO_MODE } from "../demo/mode.js";

const OPENED = "portal year opened ";
let known: Promise<number[]> | null = null;

async function read(): Promise<number[]> {
  // Demo mode practises one year; its reset empties one schema (demo/reset.ts).
  if (DEMO_MODE) return [FIRST_YEAR];
  const rows = await accountsDb.$queryRaw<{ name: string }[]>`
    SELECT nspname::text AS name FROM pg_namespace WHERE nspname ~ '^y20[0-9]{2}$' AND obj_description(oid, 'pg_namespace') LIKE ${`${OPENED}%`}`;
  return [FIRST_YEAR, ...rows.map((r) => Number(r.name.slice(1)))].sort((a, b) => a - b);
}

/** Oldest first; always at least the first year. */
export function openYears(): Promise<number[]> {
  known ??= read().catch((e) => { known = null; throw e; });
  return known;
}

export const forgetOpenYears = () => { known = null; };

export const openedComment = (at: Date) => `${OPENED}${at.toISOString()}`;
