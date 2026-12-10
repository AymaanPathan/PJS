/**
 * Phase 7, manual peeling and grading, as the client's "Manual Peeling Individual peformance" workbook records it (8 Dec
 * 2026, user: "complete the ... peeling and grading flow as Excel; if not needed don't add fields"):
 *   - Online Sheet: one row a day, the kg peeled into each grade, the manpower and the kg per head (28 days, Aug–Sep 2026).
 *   - Database: each worker's kg that day (418 worker-days, 97 workers); the day's workers add up to its total.
 * A day, not a Lot: the sheet has no Lot or BIN column. What it peels is what the Borma sent to peeling (file 18's To).
 *
 * Left out, as the sheet never fills them: UNIT (blank on all 28 rows), Recoverability % ("-" on all 28), Input Material
 * ("TW" on all 28), and the grade columns no day uses (PUK1, DP, DW2, FB, FS, LWP, SSP2, KTP, Powder). Total, No of
 * Manpower and Avg Per head are worked out, never typed.
 */

/** The grades the sheet's days peel into, in its column order. Rejection is reject kernels, sold. */
export const PEELING_GRADES = ["WW", "CW", "SW", "SSW", "DW", "PUK2", "PUK3", "SS", "LP", "OW", "SB", "OP", "SP", "Rejection", "SP2"] as const;
export type PeelingGrade = (typeof PEELING_GRADES)[number];

/** The workbook's performance bands, kg a worker peels in a day (its Overview and Summary sheets). */
export const PEELER_BANDS = [
  { min: 11, label: "Good" },
  { min: 9, label: "Average" },
  { min: 7, label: "Need improvement" },
  { min: 5, label: "Poor" },
  { min: 0, label: "V. poor" },
] as const;
export type PeelerBand = (typeof PEELER_BANDS)[number]["label"];

export const peelerBand = (kgPerDay: number): PeelerBand => PEELER_BANDS.find((b) => kgPerDay > b.min || b.min === 0)!.label;

export interface PeelingWorker {
  name: string;
  kg: string;
}

export interface PeelingDayInput {
  batchCode?: string;
  date?: string;
  /** Kg per grade, as typed; blank grades are left out. */
  grades?: Partial<Record<PeelingGrade, string>>;
  workers?: PeelingWorker[];
}

export interface PeelingDayView {
  id: number;
  batchCode: string;
  date: string;
  grades: Partial<Record<PeelingGrade, string>>;
  workers: PeelingWorker[];
  figures: PeelingFigures;
  notes: string[];
  createdBy: string | null;
  createdAt: string;
}

const num = (v: string | undefined): number | null => {
  const t = (v ?? "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface PeelingFigures {
  /** The sheet's Total Qty: every grade added up, Rejection included. */
  totalKg: number;
  rejectionKg: number;
  /** No of Manpower: the workers on the day. */
  manpower: number;
  /** Avg Per head: total ÷ manpower; null with no worker. */
  avgPerHead: number | null;
  /** The workers' own kg added up. */
  workersKg: number;
}

export function peelingFigures(d: { grades?: Partial<Record<string, string>>; workers?: PeelingWorker[] }): PeelingFigures {
  const totalKg = r2(PEELING_GRADES.reduce((n, g) => n + (num(d.grades?.[g]) || 0), 0));
  const workers = (d.workers ?? []).filter((w) => w.name.trim());
  const manpower = workers.length;
  return {
    totalKg, rejectionKg: r2(num(d.grades?.Rejection) || 0), manpower,
    avgPerHead: manpower > 0 ? r2(totalKg / manpower) : null,
    workersKg: r2(workers.reduce((n, w) => n + (num(w.kg) || 0), 0)),
  };
}

/** What can't be saved: by field, "date", "grades", a grade, or "worker:<i>". */
export function peelingDayProblems(d: PeelingDayInput): Record<string, string> {
  const out: Record<string, string> = {};
  if (!(d.date ?? "").trim()) out.date = "A date is required.";
  for (const g of PEELING_GRADES) {
    const n = num(d.grades?.[g]);
    if (n !== null && (Number.isNaN(n) || n < 0)) out[g] = `${g} must be a number, 0 or more.`;
  }
  if (!Object.keys(out).some((k) => (PEELING_GRADES as readonly string[]).includes(k)) && peelingFigures(d).totalKg <= 0) out.grades = "Enter the kg of at least one grade.";
  (d.workers ?? []).forEach((w, i) => {
    const kg = num(w.kg);
    if (!w.name.trim() && (w.kg ?? "").trim()) out[`worker:${i}`] = "Enter the worker's name.";
    else if (w.name.trim() && (kg === null || Number.isNaN(kg) || kg < 0)) out[`worker:${i}`] = `Enter ${w.name.trim()}'s kg: a number, 0 or more.`;
  });
  return out;
}

export const peelingDayError = (d: PeelingDayInput): string | null => Object.values(peelingDayProblems(d))[0] ?? null;

/** Soft alerts, never refusals: the sheet's own days break both. */
export function peelingDayNotes(d: PeelingDayInput, leftToPeelKg?: number): string[] {
  const f = peelingFigures(d);
  const out: string[] = [];
  // The sheet's workers and grades differ by up to 21.7 kg on a day (12/09: 222.2 against 243.9).
  if (f.manpower > 0 && Math.abs(f.workersKg - f.totalKg) > Math.max(1, f.totalKg * 0.02)) {
    out.push(`The workers' kg add up to ${f.workersKg} kg, the grades to ${f.totalKg} kg. Check both.`);
  }
  const names = (d.workers ?? []).map((w) => w.name.trim().toUpperCase()).filter(Boolean);
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice) out.push(`${twice} is on the day twice.`);
  if (leftToPeelKg !== undefined && f.totalKg > leftToPeelKg + 0.001) out.push(`This day peels ${f.totalKg} kg, more than the ${Math.max(0, r2(leftToPeelKg))} kg the Borma has sent to peeling and not yet peeled.`);
  return out;
}

/** Each worker over the days: the workbook's Summary sheet (kg per day on the days present, and the band it falls in). */
export interface PeelerSummary {
  name: string;
  days: number;
  kg: number;
  kgPerDay: number;
  band: PeelerBand;
}

export function peelerSummary(days: { workers: PeelingWorker[] }[]): PeelerSummary[] {
  const by = new Map<string, { name: string; days: number; kg: number }>();
  for (const d of days) {
    for (const w of d.workers) {
      const key = w.name.trim().toUpperCase();
      if (!key) continue;
      const row = by.get(key) ?? { name: w.name.trim(), days: 0, kg: 0 };
      row.days += 1;
      row.kg += num(w.kg) || 0;
      by.set(key, row);
    }
  }
  return [...by.values()].map((r) => {
    const kgPerDay = r.days > 0 ? r2(r.kg / r.days) : 0;
    return { name: r.name, days: r.days, kg: r2(r.kg), kgPerDay, band: peelerBand(kgPerDay) };
  }).sort((a, b) => b.kgPerDay - a.kgPerDay);
}
