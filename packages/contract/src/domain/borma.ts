/**
 * Phase 6, the Borma ovens, as the client's own files record it (8 Dec 2026, user: "complete the borma ... flow as
 * Excel; if not needed don't add fields"). Three files, all per Lot:
 *   - 18. Borma Loss Tally Sheet: one line per trolley, weighed before and after the oven (6,940 lines).
 *   - 20. Borma Machine Monitoring report: one line per oven run, its start, stop, pressure and four heat cycles (1,101).
 *   - 14. Final Output Analysis Report: the 1,000 g sample "After Borma", QC-8 on the Flow Chart (262).
 * The fourth, "8. Borma Process Report", is a summary of file 18 per Lot, so it is worked out here, never typed.
 * Their Week, Month, SL.NO and the BIN No column are not asked for: the date and the Lot give them.
 */
import { isTime } from "./cooking.js";

/** The Borma ovens: Borma No 1 to 14 in both file 18 and file 20. */
export const BORMA_OVENS = 14;

/** File 18's Material, all four as written (Wholes 6,622 lines, Oil 143, Pieces 100, Reject 75). */
export const BORMA_MATERIALS = ["Wholes", "Pieces", "Reject", "Oil"] as const;
export type BormaMaterial = (typeof BORMA_MATERIALS)[number];

/** File 18's To: where the trolley goes after the oven (Packing 6,242, Peeling 698). */
export const BORMA_DESTINATIONS = ["Packing", "Peeling"] as const;
export type BormaDestination = (typeof BORMA_DESTINATIONS)[number];

/**
 * A trolley's dry loss in file 18 (6,771 weighed after): 3.2 % to 8.1 % for 98 % of them, median 6.4 %. Outside this a
 * line is only warned about: most likely a weight typed wrong.
 */
export const BORMA_LOSS_USUAL: readonly [min: number, max: number] = [3, 9];

/**
 * The oven settings of file 20: Set Pressure 3 bar on half the runs (1.5 to 5 on the rest); the cycles 77 °C 4 h, 77 °C 3 h,
 * 77 °C 2 h and 72 °C 0 h on 1,062 of 1,101 runs. A new run starts with these; every value can be changed.
 */
export const BORMA_PRESSURE_BAR = 3;
export const BORMA_CYCLES = [
  { temp: 77, hours: 4 },
  { temp: 77, hours: 3 },
  { temp: 77, hours: 2 },
  { temp: 72, hours: 0 },
] as const;

type Values = Record<string, string | undefined>;
const num = (v: string | undefined): number | null => {
  const t = (v ?? "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface TrolleyFigures {
  /** Gross before − the empty trolley: the sheet's "Before Borma Net Weight of Kernels". */
  netBeforeKg: number | null;
  /** Gross after − the trolley after; null until the trolley is weighed after the oven. */
  netAfterKg: number | null;
  lossKg: number | null;
  lossPct: number | null;
}

/** File 18's formulas, from what is weighed. The trolley after is the one before unless typed (equal on 99.6 % of lines). */
export function trolleyFigures(v: Values): TrolleyFigures {
  const trolley = num(v.trolleyKg);
  const before = num(v.grossKg);
  const after = num(v.afterGrossKg);
  const trolleyAfter = num(v.afterTrolleyKg) ?? trolley;
  const netBeforeKg = trolley !== null && before !== null ? r2(before - trolley) : null;
  const netAfterKg = trolleyAfter !== null && after !== null ? r2(after - trolleyAfter) : null;
  const lossKg = netBeforeKg !== null && netAfterKg !== null ? r2(netBeforeKg - netAfterKg) : null;
  const lossPct = lossKg !== null && netBeforeKg ? (lossKg / netBeforeKg) * 100 : null;
  return { netBeforeKg, netAfterKg, lossKg, lossPct };
}

/** A trolley still to be weighed after the oven. */
export const trolleyInOven = (v: Values): boolean => num(v.grossKg) !== null && !(v.afterGrossKg ?? "").trim();

/** Soft warnings on a trolley line. */
export function trolleyNotes(v: Values): string[] {
  const f = trolleyFigures(v);
  const out: string[] = [];
  if (f.netBeforeKg !== null && f.netBeforeKg <= 0) out.push("The gross before is not more than the empty trolley: check both weights.");
  if (f.lossKg !== null && f.lossKg < 0) out.push("The gross after the Borma is more than before: the kernels can't gain weight in the oven. Check the weights.");
  else if (f.lossPct !== null && (f.lossPct < BORMA_LOSS_USUAL[0] || f.lossPct > BORMA_LOSS_USUAL[1])) {
    out.push(`Loss ${f.lossPct.toFixed(1)} %: a trolley usually loses ${BORMA_LOSS_USUAL[0]}–${BORMA_LOSS_USUAL[1]} % in the Borma. Check the weights.`);
  }
  return out;
}

/** Hours from Start to Stop, past midnight when Stop is earlier: file 20's Running Hours. */
export function ovenHours(v: Values): number | null {
  if (!isTime(v.start) || !isTime(v.stop)) return null;
  const mins = (t: string) => Number(t.trim().slice(0, 2)) * 60 + Number(t.trim().slice(3, 5));
  const d = mins(v.stop!) - mins(v.start!);
  return r2((d < 0 ? d + 1440 : d) / 60);
}

/** The four cycles' hours added up: what the run was set for. */
export const cycleHours = (v: Values): number => r2([1, 2, 3, 4].reduce((n, i) => n + (num(v[`cycle${i}Hours`]) ?? 0), 0));

/** A run that stopped well before or after its cycles add up to: a time typed wrong, or a cycle left as it was. */
export function ovenNotes(v: Values): string[] {
  const h = ovenHours(v);
  const set = cycleHours(v);
  if (h === null || set === 0 || Math.abs(h - set) <= 0.5) return [];
  return [`The oven ran ${h} h but its cycles add up to ${set} h. Check Start, Stop and the cycle hours.`];
}

/**
 * QC-8's sample, the columns of file 14 in its order. Butts, Blemish and Mechanical Damage are filled on few rows
 * (41, 41, 29 of 262) but are parts of the 1,000 g, so they stay.
 */
export const QC8_PARTS = [
  ["goodKernelsG", "Good kernels (g)"],
  ["piecesG", "Pieces (g)"],
  ["buttsG", "Butts (g)"],
  ["scorchedG", "Scorched (g)"],
  ["spottedG", "Spotted (g)"],
  ["puk3G", "PUK3 (g)"],
  ["shrivelledG", "Shrivelled (g)"],
  ["blemishG", "Blemish (g)"],
  ["dessertG", "Dessert / NW (g)"],
  ["oilG", "Oil (g)"],
  ["dirtyG", "Dirty (g)"],
  ["mechanicalDamageG", "Mechanical damage (g)"],
  ["rejectionG", "Rejection (g)"],
  ["huskG", "Husk (g)"],
] as const;

/** File 14's percentages, as its formulas on all 262 rows: pieces count their butts, shrivelled its blemish, oil its dirt. */
export function qc8Figures(v: Values) {
  const sample = num(v.sampleG) ?? 0;
  const g = (k: string) => num(v[k]) ?? 0;
  const of = (n: number) => (sample > 0 ? (n / sample) * 100 : 0);
  return {
    goodKernelsPct: of(g("goodKernelsG")),
    piecesPct: of(g("piecesG") + g("buttsG")),
    scorchedPct: of(g("scorchedG")),
    spottedPct: of(g("spottedG")),
    shrivelledPct: of(g("shrivelledG") + g("blemishG")),
    dessertPct: of(g("dessertG")),
    dirtOilPct: of(g("oilG") + g("dirtyG")),
    rejectionPct: of(g("rejectionG")),
    huskPct: of(g("huskG")),
    /** The sample less its parts: 0 on every row of file 14. */
    errorG: r2(sample - QC8_PARTS.reduce((n, [k]) => n + g(k), 0)),
  };
}

export function qc8Notes(v: Values): string[] {
  const f = qc8Figures(v);
  return (num(v.sampleG) ?? 0) > 0 && Math.abs(f.errorG) > 0.0001 ? [`The parts add up to ${r2((num(v.sampleG) ?? 0) - f.errorG)} g, not the ${num(v.sampleG)} g sample.`] : [];
}

/** Moisture after the Borma in file 14: 2.4 % to 4 %. */
export const QC8_MOISTURE_USUAL: readonly [min: number, max: number] = [2, 5];

type MaterialKg = Record<BormaMaterial, number>;
const zero = (): MaterialKg => ({ Wholes: 0, Pieces: 0, Reject: 0, Oil: 0 });

/**
 * "8. Borma Process Report" for one Lot, from its trolley lines: each material's kg before the Borma (its Wholes, Pieces,
 * Rejection and Oil columns) and after (BK_Wholes …), the loss and the dry loss %. Only trolleys weighed after count
 * after; one still in the oven is listed apart, so the loss is never worked out on half the Lot.
 */
export interface BormaProcess {
  before: MaterialKg;
  after: MaterialKg;
  beforeKg: number;
  afterKg: number;
  lossKg: number;
  lossPct: number | null;
  /** Kg after the oven, by where it went (file 18's To). */
  toPacking: number;
  toPeeling: number;
  trolleys: number;
  inOven: number;
}

export function bormaProcess(trolleys: { values: Values }[]): BormaProcess {
  const before = zero();
  const after = zero();
  let beforeDone = 0;
  let toPacking = 0;
  let toPeeling = 0;
  let inOven = 0;
  for (const t of trolleys) {
    const m = (BORMA_MATERIALS as readonly string[]).includes(t.values.material ?? "") ? (t.values.material as BormaMaterial) : null;
    const f = trolleyFigures(t.values);
    if (!m || f.netBeforeKg === null) continue;
    before[m] = r2(before[m] + f.netBeforeKg);
    if (f.netAfterKg === null) { inOven += 1; continue; }
    after[m] = r2(after[m] + f.netAfterKg);
    beforeDone += f.netBeforeKg;
    if (t.values.to === "Peeling") toPeeling += f.netAfterKg;
    else if (t.values.to === "Packing") toPacking += f.netAfterKg;
  }
  const beforeKg = r2(Object.values(before).reduce((a, b) => a + b, 0));
  const afterKg = r2(Object.values(after).reduce((a, b) => a + b, 0));
  const lossKg = r2(beforeDone - afterKg);
  return {
    before, after, beforeKg, afterKg, lossKg, lossPct: beforeDone > 0 ? (lossKg / beforeDone) * 100 : null,
    toPacking: r2(toPacking), toPeeling: r2(toPeeling), trolleys: trolleys.length, inOven,
  };
}
