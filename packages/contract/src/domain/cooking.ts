/**
 * Production Phase 3: Cooking & cooling. Each size is steam-cooked, rested 24 hours in a cooling silo and checked
 * (QC-4); only then may the Lot be shelled. There is no check after the cooker (QC-3 was dropped, Nov 2026): the cooker
 * log's settings are the record of the cook. Source: the client's "Production module" document
 * (Oct 2026), Phase 3, and docs/Production/6. Cooking Process Report (Sheet1).
 */
import { SILO_SIZES, SILO_SIZE_KEYS, isSiloSize, siloFromWord, siloLabel, sizesTotal, type SiloSize, type SizeValues } from "./calibration.js";

const num = (v: string | undefined | null): number | null => {
  const t = (v ?? "").trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};

const kg2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** The sheet's "No of Bags" = total ÷ 80 on all 107 cooked Lots: the figure the app offers while none is typed. */
export const KG_PER_BAG = 80;
export const lotBags = (totalKg: number): number => totalKg / KG_PER_BAG;

/**
 * The Lot's No of Bags: typed by the Production Incharge, as the bags' weight isn't always 80 kg (7 Dec 2026, user: "add a
 * manual field so the client itself will add"). Left blank, it is the sheet's own total ÷ 80.
 */
export function lotBagsOf(totalKg: number, typed: string | null | undefined): { bags: number; typed: boolean } {
  const n = num(typed);
  return n === null || Number.isNaN(n) ? { bags: lotBags(totalKg), typed: false } : { bags: n, typed: true };
}

/**
 * What can't be a No of Bags. Required when a person starts or corrects a Lot (7 Dec 2026, user: "it's mandatory"): the
 * bags are counted, so a whole number above 0. Only an uploaded cooking report row may leave it blank (`required` false):
 * there it is the sheet's own formula, total ÷ 80.
 */
export function lotBagsError(v: string | undefined, required = true): string | null {
  const n = num(v);
  if (n === null) return required ? "Enter the No of bags." : null;
  if (Number.isNaN(n)) return `No of bags must be a number, not "${(v ?? "").trim()}".`;
  if (!Number.isInteger(n)) return "No of bags must be a whole number of bags.";
  if (n <= 0) return "No of bags must be more than 0.";
  return null;
}

/**
 * "ANG · 26 year · G = July · 16th lot of the month": what the client writes on every sheet (E = May … I = September
 * on all 107 Lots). The app only suggests it; a Lot's code stays typed, as the sheet has real exceptions (ANG26F20A).
 */
export function nextLotCode(date: string, existing: string[]): string {
  const year = date.slice(2, 4);
  const month = Number(date.slice(5, 7));
  const prefix = `ANG${year}${String.fromCharCode(64 + month)}`;
  const seqs = existing.filter((c) => c.startsWith(prefix)).map((c) => parseInt(c.slice(prefix.length), 10)).filter(Number.isFinite);
  return `${prefix}${String(Math.max(0, ...seqs) + 1).padStart(2, "0")}`;
}

export interface CookRunValues {
  date?: string;
  code?: string;
  /** The production bin cooked from (ANA-01), the cooking report's "BIN No". */
  factoryBin?: string;
  /** Kg per size as the cooking report (file 6) types them: only an uploaded row has them. The app works them out. */
  sizes?: SizeValues;
  /**
   * The cooking report's "Adjusted Quantity": taken out of the silos with the Lot, but under no size. Used on 17 of the
   * 107 Lots, in May and June only. What it is isn't confirmed by the client yet (asked, Dec 2026); it has no cooling
   * silo, so it isn't counted as going on to shelling.
   */
  adjustedKg?: string;
}

const kgProblem = (label: string, v: string | undefined): string | null => {
  const n = num(v);
  return n !== null && (Number.isNaN(n) || n < 0) ? `${label} must be a number of kg, 0 or more.` : null;
};

/**
 * Step 1 in the app, "Start a Lot" (client, Dec 2026): nobody knows the kg per silo before cooking, only after it, by
 * adding up the cooker loads. So a Lot starts with its date and number; its kg come from the cooker log (lotCookFigures).
 */
export function startLotError(v: CookRunValues, stockKg: number, factoryBins?: readonly string[]): string | null {
  if (!(v.date ?? "").trim()) return "A date is required.";
  if (!(v.code ?? "").trim()) return "Give the Lot its number.";
  const bin = (v.factoryBin ?? "").trim().toUpperCase();
  if (!bin) return "Choose the production bin this Lot is cooked from.";
  if (factoryBins && !factoryBins.includes(bin)) return `${bin} is not a production bin of this run. Its production bins are ${factoryBins.join(", ") || "none yet"}.`;
  const bad = kgProblem("Adjusted quantity", v.adjustedKg);
  if (bad) return bad;
  const adjusted = num(v.adjustedKg) ?? 0;
  if (adjusted > Math.round(stockKg * 100) / 100) return `This production run has ${fmt(stockKg)} kg in the silos; ${fmt(adjusted)} kg can't be taken from it.`;
  return null;
}

/**
 * A row of the cooking report, uploaded: its kg per size as typed. "Cannot exceed the silo stock": `stockKg` is the
 * silos' total now, as calibration records no kg per size (decision, Nov 2026).
 */
export function cookRunError(v: CookRunValues, stockKg: number): string | null {
  if (!(v.date ?? "").trim()) return "A date is required.";
  if (!(v.code ?? "").trim()) return "Give the Lot its number.";
  for (const s of SILO_SIZES) {
    const bad = kgProblem(`Size ${s.code}`, v.sizes?.[s.key]);
    if (bad) return bad;
  }
  const bad = kgProblem("Adjusted quantity", v.adjustedKg);
  if (bad) return bad;
  const total = sizesTotal(v.sizes ?? {}) + (num(v.adjustedKg) ?? 0);
  if (total <= 0) return "Enter the kg cooked from at least one silo.";
  if (total > Math.round(stockKg * 100) / 100) return `This production run has ${fmt(stockKg)} kg in the silos; ${fmt(total)} kg can't be cooked from it.`;
  return null;
}

/** The kg per size of a Lot's runs, added up. A Lot can take more than one cooking row (ANG26F01 has two in the sheet). */
export function lotSizes(runs: { sizes: SizeValues }[]): Record<SiloSize, number> {
  return Object.fromEntries(SILO_SIZE_KEYS.map((k) => [k, Math.round(runs.reduce((n, r) => n + (num(r.sizes[k]) || 0), 0) * 100) / 100])) as Record<SiloSize, number>;
}

/** A cooker log's size: saved as the size's key ("Ap"); a sheet's word ("A+", "DE") is read too. */
const sizeOf = (v: string): SiloSize | null => (isSiloSize(v) ? v : siloFromWord(v));

/**
 * The 14 cooling silos, as file 17's "Silo Name" writes them (every one of its 8,113 lines names one of these). They are
 * not the 9 size silos: a size goes to whichever nearby silo has room (size B went to B1, B2, B3, AB and C2), so a Lot
 * lies in 7 to 14 of them. The Daily production report calls them the "Shelling Silos", as shelling takes from them.
 */
export const COOLING_SILOS = ["A++", "A+", "A1", "A2", "AB", "B1", "B2", "B3", "BC", "C1", "C2", "C3", "D", "DE"];

/**
 * The cooling silos each size went into in the cooker log (file 17, Online sheet: all 8,113 lines, counted 8 Dec 2026):
 * A++ 408 of 408 into A++; B into B2 645, B1 535, B3 414, AB 220, C2 11; and so on. The first is what the form fills in
 * when a size is chosen: the silo of the size's own name, or of its letter (A → A1, B → B2, C → C1). Any other silo
 * is only warned about (8 Dec 2026, user: "user can change it if mismatch, just a warning").
 */
export const COOLING_SILOS_BY_SIZE: Record<SiloSize, readonly string[]> = {
  App: ["A++"],
  Ap: ["A+", "A++"],
  A: ["A1", "A+", "A2"],
  AB: ["AB", "A2", "A1", "B1"],
  B: ["B2", "B1", "B3", "AB", "C2"],
  BC: ["BC", "C3", "C2", "B3", "C1"],
  C: ["C1", "C2", "D", "C3"],
  D: ["D", "DE"],
  E: ["DE"],
};

/** The cooling silo a load of this size goes into, filled in on the cooker log; "" for no size. */
export const usualCoolingSilo = (size: string | undefined): string => {
  const s = sizeOf((size ?? "").trim());
  return s ? COOLING_SILOS_BY_SIZE[s][0]! : "";
};

/** A warning when the cooling silo is one this size never went into in the cooker log; null when it did, or one is blank. */
export function coolingSiloNote(size: string | undefined, silo: string | undefined): string | null {
  const s = sizeOf((size ?? "").trim());
  const name = (silo ?? "").trim().toUpperCase();
  if (!s || !name || COOLING_SILOS_BY_SIZE[s].includes(name)) return null;
  const usual = COOLING_SILOS_BY_SIZE[s];
  return `Size ${SILO_SIZES.find((x) => x.key === s)!.code} usually goes into ${usual.length === 1 ? `cooling silo ${usual[0]}` : `cooling silo ${usual.slice(0, -1).join(", ")} or ${usual.at(-1)}`}, not ${name}. Check the silo.`;
}

/** One cooker load as the cooker log (file 17) has it: its size, its kg and the cooling silo it went into. */
export interface CookerLoad {
  date: string;
  size: string;
  kg: string;
  silo?: string;
}

/** A saved cooker log line (a Lot entry of kind "cooker_log") as a cooker load. */
export const cookerLoad = (e: { date: string; values: unknown }): CookerLoad => {
  const v = (e.values ?? {}) as Record<string, string | undefined>;
  return { date: e.date, size: v.size ?? "", kg: v.kg ?? "", silo: (v.siloName ?? "").trim() };
};

/** The cooling silos a Lot lies in, from its cooker loads: each silo's kg and loads, in the silos' own order. */
export interface LotCoolingSilo {
  silo: string;
  kg: number;
  loads: number;
}

export function lotCoolingSilos(loads: CookerLoad[]): LotCoolingSilo[] {
  const names = [...new Set(loads.map((l) => l.silo || ""))];
  const rank = (s: string) => (COOLING_SILOS.includes(s) ? COOLING_SILOS.indexOf(s) : s ? COOLING_SILOS.length : COOLING_SILOS.length + 1);
  return names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((silo) => {
    const mine = loads.filter((l) => (l.silo || "") === silo);
    return { silo, kg: kg2(mine.reduce((n, l) => n + (num(l.kg) || 0), 0)), loads: mine.length };
  });
}

/** One day of a Lot's cooking, as a line of "5. Calibrated RCN Silos Stock report": kg per size, then the adjusted quantity. */
export interface CookDay {
  date: string;
  sizes: Record<SiloSize, number>;
  /** All the kg cooked that day, sizes added up (a load with no size counts here too, so the total never loses it). */
  cookedKg: number;
  adjustedKg: number;
}

export interface LotCookFigures {
  /** Kg per size cooked. */
  sizes: Record<SiloSize, number>;
  /** Where the kg per size come from: the cooker log when the Lot has one, else an uploaded cooking report's rows. */
  source: "cooker_log" | "cooking_report" | "none";
  adjustedKg: number;
  /**
   * Everything taken out of the silos for the Lot: the sizes and the adjusted quantity, as the report's Total Qty. All of it
   * goes on to the cooling silos and to shelling: in the Daily production report, each of the 18 Lots with an adjusted
   * quantity is shelled to the kg of its total, adjusted included.
   */
  totalKg: number;
  /** Each day's kg out of the silos, for the silo stock report (file 5's cooked lines): the cooker loads on their own dates. */
  cookDays: CookDay[];
  /** Where an uploaded cooking report and the cooker log disagree. Both stay as typed; the cooker log is used. */
  notes: string[];
}

/**
 * A Lot's kg, worked out. The cooking report is the cooker log added up per size (43 of the 47 Lots in both files match
 * to the kg; the other 4 differ by typing), so the cooker log is the one source when there is one. A Lot from before the
 * cooker log was kept (May to July in the workbooks) has only the report's rows, and those are used as typed.
 */
export function lotCookFigures(runs: { date: string; sizes: SizeValues; adjustedKg: string | null }[], loads: CookerLoad[]): LotCookFigures {
  const typed = lotSizes(runs);
  const logged = Object.fromEntries(SILO_SIZE_KEYS.map((k) => [k, kg2(loads.filter((l) => sizeOf(l.size) === k).reduce((n, l) => n + (num(l.kg) || 0), 0))])) as Record<SiloSize, number>;
  const fromLog = loads.length > 0;
  const typedAny = SILO_SIZE_KEYS.some((k) => typed[k] > 0);
  const sizes = fromLog ? logged : typed;
  const adjustedKg = kg2(runs.reduce((n, r) => n + (num(r.adjustedKg) || 0), 0));
  const sizedKg = kg2(SILO_SIZE_KEYS.reduce((n, k) => n + sizes[k], 0));
  const notes = fromLog && typedAny
    ? SILO_SIZE_KEYS.filter((k) => typed[k] !== logged[k]).map((k) => `Size ${siloLabel(k)}: the cooking report says ${fmt(typed[k])} kg, the cooker log adds up to ${fmt(logged[k])} kg. The cooker log is used.`)
    : [];
  // Per day, from the same rows as the totals above, so the silo stock report can't disagree with the Lot.
  const out = fromLog
    ? loads.map((l) => ({ date: l.date, size: sizeOf(l.size), kg: num(l.kg) || 0, adjusted: 0 }))
    : runs.flatMap((r) => SILO_SIZE_KEYS.map((k) => ({ date: r.date, size: k as SiloSize | null, kg: num(r.sizes[k]) || 0, adjusted: 0 })));
  out.push(...runs.map((r) => ({ date: r.date, size: null, kg: 0, adjusted: num(r.adjustedKg) || 0 })));
  const cookDays = [...new Set(out.map((o) => o.date))].sort().map((date) => {
    const day = out.filter((o) => o.date === date);
    const sizes = Object.fromEntries(SILO_SIZE_KEYS.map((k) => [k, kg2(day.filter((o) => o.size === k).reduce((n, o) => n + o.kg, 0))])) as Record<SiloSize, number>;
    return { date, sizes, cookedKg: kg2(day.reduce((n, o) => n + o.kg, 0)), adjustedKg: kg2(day.reduce((n, o) => n + o.adjusted, 0)) };
  }).filter((d) => d.cookedKg > 0 || d.adjustedKg > 0);
  return {
    sizes, source: fromLog ? "cooker_log" : typedAny ? "cooking_report" : "none",
    adjustedKg, totalKg: kg2(sizedKg + adjustedKg), cookDays, notes,
  };
}

/** Hours from one "YYYY-MM-DDTHH:MM" to another. Both are factory time as typed, so no timezone comes into it. */
export function hoursBetween(from: string, to: string): number {
  return (Date.parse(`${to}:00Z`) - Date.parse(`${from}:00Z`)) / 3_600_000;
}

/**
 * The client's flow chart: "Transfer to cooling silos for 24 hrs", then QC-4. No workbook records the rest; in the Daily
 * production report no Lot was ever shelled on the day it was cooked (51 the next day, 51 two days on). QC-4 warns under it.
 */
export const COOLING_HOURS = 24;

/**
 * "Cooking finished": the time the Lot's last cooker load went into its cooling silo, where its 24 hours start. The silos
 * themselves come from the cooker log (each load names its own); `silo` is only an old upload's one silo for the Lot.
 */
export interface CoolingValues {
  silo?: string;
  date?: string;
  time?: string;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isTime = (v: string | undefined | null): boolean => TIME_RE.test((v ?? "").trim());

export function coolingError(v: CoolingValues): string | null {
  if (!(v.date ?? "").trim()) return "A date is required.";
  if (!isTime(v.time)) return "Enter the time cooking finished, as HH:MM.";
  return null;
}

/** A Lot into the cooling silos on a day it was cooked (its kg out of the size silos that day), or out of them, to shelling. */
export interface CoolingMove {
  date: string;
  batchCode: string;
  lotCode: string;
  kg: number;
}

/** A line of the Daily production report's "Cooling Silos Stock Report" (its "Shelling Silos"), with the running stock. */
export interface CoolingStockLine {
  date: string;
  kind: "in" | "out";
  batchCode: string;
  lotCode: string;
  openingKg: number;
  inKg: number;
  outKg: number;
  closingKg: number;
}

/**
 * The report's lines, oldest first: closing = opening + cooked in − shelled out. A day's cooking comes before its shelling,
 * as in the Excel. Given one run's Lots it is that run's; given every run's, the factory's single total.
 */
export function coolingStockLines(ins: CoolingMove[], outs: CoolingMove[]): CoolingStockLine[] {
  const events = [
    ...ins.map((m, n) => ({ order: [m.date, 0, n] as const, m, kind: "in" as const })),
    ...outs.map((m, n) => ({ order: [m.date, 1, n] as const, m, kind: "out" as const })),
  ].sort((x, y) => x.order[0].localeCompare(y.order[0]) || x.order[1] - y.order[1] || x.order[2] - y.order[2]);
  let closing = 0;
  return events.map(({ m, kind }) => {
    const openingKg = closing;
    const inKg = kind === "in" ? kg2(m.kg) : 0;
    const outKg = kind === "out" ? kg2(m.kg) : 0;
    closing = kg2(openingKg + inKg - outKg);
    return { date: m.date, kind, batchCode: m.batchCode, lotCode: m.lotCode, openingKg, inKg, outKg, closingKg: closing };
  });
}

/**
 * What each cooling silo holds now: the loads of every Lot not yet shelled. Shelling empties a Lot's silos at once (the
 * Excel takes each Lot out whole, 106 of 106); a Lot part shelled is listed on its own, as nobody records which silo
 * went first.
 */
export interface CoolingSiloNow {
  silo: string;
  kg: number;
  lotCodes: string[];
}

export function coolingSilosNow(lots: { code: string; loads: CookerLoad[]; shelledKg: number; leftToShellKg: number }[]): { silos: CoolingSiloNow[]; beingShelled: { lotCode: string; leftKg: number }[] } {
  const waiting = lots.filter((l) => l.shelledKg <= 0 && l.loads.length > 0);
  const bySilo = new Map<string, CoolingSiloNow>();
  for (const l of waiting) {
    for (const c of lotCoolingSilos(l.loads)) {
      const s = bySilo.get(c.silo) ?? { silo: c.silo, kg: 0, lotCodes: [] };
      s.kg = kg2(s.kg + c.kg);
      if (!s.lotCodes.includes(l.code)) s.lotCodes.push(l.code);
      bySilo.set(c.silo, s);
    }
  }
  const rank = (s: string) => (COOLING_SILOS.includes(s) ? COOLING_SILOS.indexOf(s) : COOLING_SILOS.length);
  return {
    silos: [...bySilo.values()].sort((a, b) => rank(a.silo) - rank(b.silo) || a.silo.localeCompare(b.silo)),
    beingShelled: lots.filter((l) => l.shelledKg > 0 && l.leftToShellKg > 0).map((l) => ({ lotCode: l.code, leftKg: l.leftToShellKg })),
  };
}

interface CheckLike {
  id: number;
  status: string;
  decision: string | null;
  values: Record<string, string | undefined>;
}

/** QC-4: "Wait → re-check", and "shelling cannot start on it" until the newest approved one says OK. */
export type CoolingCheckState = "not_checked" | "waiting" | "ok" | "wait";

export function coolingCheck(qc4: CheckLike[]): CoolingCheckState {
  const newestFirst = [...qc4].filter((c) => c.status !== "rejected").sort((a, b) => b.id - a.id);
  if (newestFirst[0]?.status === "submitted") return "waiting";
  const decided = newestFirst.find((c) => c.status === "approved");
  return !decided ? "not_checked" : decided.decision === "ok" ? "ok" : "wait";
}

/** The doc's Lot statuses as far as Colour sort, plus its step 5 "Ready for shelling". Worked out from the records, never typed. */
export type LotStatus = "cooking" | "cooling" | "ready" | "shelled" | "colour_sorted" | "dried";

export const LOT_STATUS_LABELS: Record<LotStatus, string> = {
  cooking: "Cooking",
  cooling: "Cooling",
  ready: "Ready for shelling",
  shelled: "Shelled",
  colour_sorted: "Colour sorted",
  dried: "Dried in Borma",
};

/**
 * `dried`: every Borma trolley of the Lot weighed after the oven and its newest QC-8 OK (8 Dec 2026). Like every status
 * here, worked out from the records.
 */
export function lotStatus(v: { inCooling: boolean; cooling: CoolingCheckState; shellingDays: number; colourSorted?: boolean; dried?: boolean }): LotStatus {
  if (v.shellingDays > 0) return v.dried ? "dried" : v.colourSorted ? "colour_sorted" : "shelled";
  if (!v.inCooling) return "cooking";
  return v.cooling === "ok" ? "ready" : "cooling";
}

/** Past QC-4, so anything of Phase 4 may be recorded on it. */
export const canShell = (status: LotStatus): boolean => status === "ready" || status === "shelled" || status === "colour_sorted" || status === "dried";

/** Shelled, so the sorter has its kernels: Phase 5 may be recorded on it. */
export const canColourSort = (status: LotStatus): boolean => status === "shelled" || status === "colour_sorted" || status === "dried";

export type CookingStep = "cook" | "cooker_log" | "cooling" | "qc4" | "none";

/**
 * The one job to point this person at, for a Lot still in Phase 3. A Lot's cooking is its cooker log, so a Lot with no
 * cooker load yet asks for one; with some, the next job is its cooling silo (more loads can still be added). A QFS Officer is only sent to a check, the
 * Incharge also to the floor's jobs and to approvals.
 */
export function nextCookingStep(v: { canFloor: boolean; canCheck: boolean; canReview: boolean; cookerLoads: number; inCooling: boolean; cooling: CoolingCheckState }): CookingStep {
  if (!v.inCooling) {
    if (!v.canFloor) return "none";
    return v.cookerLoads === 0 ? "cooker_log" : "cooling";
  }
  if (v.canReview && v.cooling === "waiting") return "qc4";
  if (v.canCheck && (v.cooling === "not_checked" || v.cooling === "wait")) return "qc4";
  return "none";
}
