/**
 * A previewed upload, held in memory until it's committed or expires. Single-instance, like the
 * existing import preview cache (services/imports.ts) — restart the process and pending previews
 * are gone, which just means "preview again". Used exactly once: a token can't be committed twice.
 */
import { randomUUID } from "node:crypto";
import { currentYear } from "../../years/context.js";
import type { ParsedWorkbook } from "./types.js";

export interface PreviewEntry {
  userId: string;
  warehouse: string;
  filename: string;
  parsed: ParsedWorkbook;
  /** Which workbook previewed it: a token can only be applied by the workbook that issued it. */
  kind?: "section" | "production" | "cooker_log" | "transfer_report";
  /** The production run a cooker log upload is for (kind "cooker_log"). */
  batchCode?: string;
}

const TTL_MS = 15 * 60 * 1000;
const cache = new Map<string, PreviewEntry & { expires: number; year: number }>();

export function cachePut(entry: PreviewEntry): string {
  const now = Date.now();
  for (const [k, v] of cache) if (v.expires < now) cache.delete(k);
  const token = randomUUID();
  cache.set(token, { ...entry, expires: now + TTL_MS, year: currentYear() });
  return token;
}

export function cacheTake(token: string): PreviewEntry | undefined {
  const hit = cache.get(token);
  // Checked against its own year's records, so it can only be saved there.
  if (hit && hit.year !== currentYear()) return undefined;
  cache.delete(token);
  return hit && hit.expires >= Date.now() ? hit : undefined;
}
