/**
 * RCN moved from an earlier year's portal into this one (28 Dec 2026, client: "for production, prior-year stock can be carried
 * forward"; 30 Dec, user: from any earlier year, not only the one before). Only a Central (factory) warehouse's Bins, since only
 * production may use it: kg of a Bin, never a Lot, as with a move between Bins (binMove.ts). It leaves the Bin in the old year
 * and is in the same Bin in the new one, so no kg is ever counted in both. Saved once, in the new year; the old year reads it
 * from there.
 *
 * Two years are kept apart: `fromYear` is the portal whose Bin it left, `stockYear` the year the RCN belongs to. 2026's RCN
 * that went to 2027 and on to 2028 left 2027's Bin, and is still 2026's.
 */
import { binQuality, type BinHistoryKind, type BinMovement, type CarriedStock, type WarehouseBinStock } from "./productionBatch.js";
import { isIsoDate } from "./dateFormat.js";
import { parseQty } from "./receiptMath.js";

export interface YearCarry {
  id: number;
  fromYear: number;
  stockYear: number;
  toYear: number;
  binCode: string;
  kg: number;
  /** Its quality in the old year when it was moved (binQuality); null when nothing in it was measured. */
  moisture: number | null;
  kor: number | null;
  /** ISO date. */
  date: string;
  carriedBy: string | null;
}

/** One year's RCN still in a Bin of an earlier year's portal. */
export interface CarryableBin {
  binCode: string;
  /** The portal it is in now. */
  fromYear: number;
  /** The year it belongs to: `fromYear`, or an earlier one it was moved from. */
  stockYear: number;
  kg: number;
  moisture: number | null;
  kor: number | null;
  /** The production run of `fromYear` that has this Bin, if any: that run can't use what is moved. */
  inRun: string | null;
  /** BTM numbers of loads sent to production from this Bin and not weighed yet: nothing can be moved until they are. */
  notWeighed: string[];
}

/** GET /api/production/carry-forward. */
export interface CarryForwardView {
  /** The portal it is moved into. */
  toYear: number;
  /** Oldest RCN first. */
  bins: CarryableBin[];
  carried: YearCarry[];
}

export interface YearCarryDraft { binCode?: string; fromYear?: number; stockYear?: number; kg?: string | number; date?: string }

const fmt = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} kg`;
const round = (n: number) => Math.round(n * 100) / 100;

/** What stops a move, by field; empty when it can be saved. The same check on the form and on the server. */
export function yearCarryProblems(stockYear: number, heldKg: number, d: YearCarryDraft, latestDate: string): Partial<Record<keyof YearCarryDraft, string>> {
  const out: Partial<Record<keyof YearCarryDraft, string>> = {};
  const text = String(d.kg ?? "").trim();
  const kg = parseQty(text);
  if (!text) out.kg = "Type the kg to move.";
  else if (kg === undefined || !Number.isFinite(kg)) out.kg = `"${text}" isn't a number.`;
  else if (kg <= 0) out.kg = "Must be more than 0.";
  else if (kg > heldKg) out.kg = heldKg > 0 ? `Bin ${d.binCode} holds ${fmt(heldKg)} from ${stockYear}: you can't move ${fmt(kg)}.` : `Bin ${d.binCode} holds no RCN from ${stockYear}.`;
  const date = (d.date ?? "").trim();
  if (!isIsoDate(date)) out.date = "Choose the day.";
  else if (date > latestDate) out.date = "The day can't be in the future.";
  return out;
}

/**
 * Why nothing can be moved out of a Bin yet (30 Dec 2026, user). A load leaves its Bin's stock only once production weighed it;
 * until then its kg still reads as in the Bin, and moving it too would leave production unable to save the load's weight.
 */
export function notWeighedProblem(binCode: string, btmNos: readonly string[]): string | null {
  if (!btmNos.length) return null;
  const one = btmNos.length === 1;
  return `${one ? "A load" : `${btmNos.length} loads`} from Bin ${binCode} went to production and ${one ? "is" : "are"} not weighed yet (BTM ${btmNos.join(", ")}). `
    + `Ask the Production Incharge to enter the day-end weights first. Then you can move what is left in the Bin.`;
}

/** Why a move can't be undone: part of it was already used in the new year. `leftKg`: that year's RCN still in the Bin. */
export function undoCarryProblem(c: Pick<YearCarry, "binCode" | "kg" | "stockYear">, leftKg: number): string | null {
  return leftKg >= c.kg ? null : `Bin ${c.binCode} holds ${fmt(Math.max(leftKg, 0))} from ${c.stockYear} now, less than the ${fmt(c.kg)} moved: some of it was already used.`;
}

type Moved = Pick<YearCarry, "id" | "fromYear" | "stockYear" | "toYear" | "binCode" | "kg" | "date">;

const ofYear = (c: Moved) => (c.stockYear === c.fromYear ? "" : ` (${c.stockYear} stock)`);

/** As the new year's Bins see it. */
export const carriedInMovements = (carries: readonly Moved[]): BinMovement[] =>
  carries.map((c) => ({ binCode: c.binCode, kg: c.kg, kind: "year_in", ref: `From ${c.fromYear}${ofYear(c)}`, date: c.date }));

/** As the old year's Bins see it. */
export const carriedOutMovements = (carries: readonly Moved[]): BinMovement[] =>
  carries.map((c) => ({ binCode: c.binCode, kg: -c.kg, kind: "year_out", ref: `To ${c.toYear}${ofYear(c)}`, date: c.date }));

/** What takes RCN out of a Bin without saying which year's: the oldest is counted first. */
const USES: readonly BinHistoryKind[] = ["production", "transfer_out", "bin_out"];
/** Taken out and maybe put back: only what didn't come back was used. */
const RETURNABLE: readonly [BinHistoryKind, BinHistoryKind][] = [["drying_out", "drying_back"], ["lot_out", "lot_back"]];
const LAST = "9999";

/**
 * What is left in a Bin of the RCN moved into it from earlier years, oldest first. Once mixed, nobody can tell whose nuts were
 * taken, so what leaves is counted from the oldest year (30 Dec 2026, user); only what was already there that day can be.
 * RCN moved on to a later year says which year's it is. It never changes the Bin's kg, only whose they are said to be.
 */
export function carriedLeft(bin: Pick<WarehouseBinStock, "binCode" | "kg" | "history">, into: readonly YearCarry[], outOf: readonly YearCarry[]): CarriedStock[] {
  const here = into.filter((c) => c.binCode === bin.binCode);
  if (!here.length) return [];
  const years = [...new Set(here.map((c) => c.stockYear))].sort((a, b) => a - b);
  const left = new Map(years.map((y) => [y, 0]));
  const take = (kg: number) => {
    for (const y of years) {
      const t = Math.min(left.get(y)!, kg);
      left.set(y, left.get(y)! - t);
      kg -= t;
    }
  };

  const of = (kind: BinHistoryKind) => bin.history.filter((h) => h.kind === kind);
  const sum = (kind: BinHistoryKind) => of(kind).reduce((a, h) => a + (h.kg ?? 0), 0);
  const used = USES.flatMap(of).map((h) => ({ date: h.date || LAST, kg: -(h.kg ?? 0) }));
  for (const [out, back] of RETURNABLE) {
    used.push({ date: of(out).reduce((d, h) => ((h.date || LAST) > d ? h.date || LAST : d), ""), kg: -(sum(out) + sum(back)) });
  }
  const events = [
    ...here.map((c) => ({ date: c.date, order: 0, run: () => left.set(c.stockYear, left.get(c.stockYear)! + c.kg) })),
    ...outOf.filter((c) => c.binCode === bin.binCode && left.has(c.stockYear))
      .map((c) => ({ date: c.date, order: 1, run: () => left.set(c.stockYear, Math.max(0, left.get(c.stockYear)! - c.kg)) })),
    ...used.filter((u) => u.kg > 0).map((u) => ({ date: u.date, order: 2, run: () => take(u.kg) })),
  ];
  for (const e of events.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order)) e.run();
  // Never more than the Bin holds.
  take(Math.max(0, [...left.values()].reduce((a, n) => a + n, 0) - Math.max(0, bin.kg)));

  return years.flatMap((stockYear): CarriedStock[] => {
    const kg = round(left.get(stockYear)!);
    if (kg <= 0) return [];
    const q = binQuality(here.filter((c) => c.stockYear === stockYear).map((c) => ({ kg: c.kg, moisture: c.moisture ?? undefined, kor: c.kor ?? undefined })));
    return [{ stockYear, kg, ...(q.moisture !== null ? { moisture: q.moisture } : {}), ...(q.kor !== null ? { kor: q.kor } : {}) }];
  });
}

/** A Bin's stock by the year it belongs to, oldest first: what is left of earlier years', and the rest, which is `year`'s own. */
export function stockByYear(year: number, bin: Pick<WarehouseBinStock, "kg" | "lots" | "carried">): CarriedStock[] {
  const own = round(bin.kg - bin.carried.reduce((a, c) => a + c.kg, 0));
  if (own <= 0) return bin.carried;
  const q = binQuality(bin.lots);
  return [...bin.carried, { stockYear: year, kg: own, ...(q.moisture !== null ? { moisture: q.moisture } : {}), ...(q.kor !== null ? { kor: q.kor } : {}) }];
}
