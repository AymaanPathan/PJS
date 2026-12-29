/**
 * RCN brought from one year's portal into the next (28 Dec 2026, client: "for production, prior-year stock can be carried
 * forward"). Only a Central (factory) warehouse's Bins, since only production may use it: kg of a Bin, never a Lot, as with a
 * move between Bins (binMove.ts). It leaves the Bin in the old year and is in the same Bin in the new one, so no kg is ever
 * counted in both. Saved once, in the new year; the old year reads it from there.
 */
import type { BinMovement } from "./productionBatch.js";
import { isIsoDate } from "./dateFormat.js";
import { parseQty } from "./receiptMath.js";

export interface YearCarry {
  id: number;
  fromYear: number;
  binCode: string;
  kg: number;
  /** The Bin's quality in the old year when it was brought over (binQuality); null when nothing in it was measured. */
  moisture: number | null;
  kor: number | null;
  /** ISO date. */
  date: string;
  carriedBy: string | null;
}

/** A Bin of the previous year that still holds RCN. */
export interface CarryableBin {
  binCode: string;
  kg: number;
  moisture: number | null;
  kor: number | null;
  /** The old year's production run that has this Bin, if any: that run can't use what is brought over. */
  inRun: string | null;
}

/** GET /api/production/carry-forward. `fromYear` is null in the first year, which has none before it. */
export interface CarryForwardView {
  fromYear: number | null;
  bins: CarryableBin[];
  carried: YearCarry[];
}

export interface YearCarryDraft { binCode?: string; kg?: string | number; date?: string }

const fmt = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} kg`;

/** What stops a carry, by field; empty when it can be saved. The same check on the form and on the server. */
export function yearCarryProblems(fromYear: number, heldKg: number, d: YearCarryDraft, latestDate: string): Partial<Record<keyof YearCarryDraft, string>> {
  const out: Partial<Record<keyof YearCarryDraft, string>> = {};
  const text = String(d.kg ?? "").trim();
  const kg = parseQty(text);
  if (!text) out.kg = "Type the kg to bring over.";
  else if (kg === undefined || !Number.isFinite(kg)) out.kg = `"${text}" isn't a number.`;
  else if (kg <= 0) out.kg = "Must be more than 0.";
  else if (kg > heldKg) out.kg = heldKg > 0 ? `Bin ${d.binCode} holds ${fmt(heldKg)} in ${fromYear}: you can't bring over ${fmt(kg)}.` : `Bin ${d.binCode} holds no RCN in ${fromYear}.`;
  const date = (d.date ?? "").trim();
  if (!isIsoDate(date)) out.date = "Choose the day.";
  else if (date > latestDate) out.date = "The day can't be in the future.";
  return out;
}

/** Why a carry can't be undone: part of it was already used in the new year. Null when it can. */
export function undoCarryProblem(c: Pick<YearCarry, "binCode" | "kg">, heldKg: number): string | null {
  return heldKg >= c.kg ? null : `Bin ${c.binCode} holds ${fmt(Math.max(heldKg, 0))} now, less than the ${fmt(c.kg)} brought over: some of it was already used.`;
}

type Moved = Pick<YearCarry, "id" | "fromYear" | "binCode" | "kg" | "date">;

/** As the new year's Bins see it. */
export const carriedInMovements = (carries: readonly Moved[]): BinMovement[] =>
  carries.map((c) => ({ binCode: c.binCode, kg: c.kg, kind: "year_in", ref: `From ${c.fromYear}`, date: c.date }));

/** As the old year's Bins see it. */
export const carriedOutMovements = (carries: readonly Moved[]): BinMovement[] =>
  carries.map((c) => ({ binCode: c.binCode, kg: -c.kg, kind: "year_out", ref: `To ${c.fromYear + 1}`, date: c.date }));
