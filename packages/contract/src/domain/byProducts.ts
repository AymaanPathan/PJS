/**
 * What leaves the floor by truck: the document's "By-products & dispatch", one form with the stream picked from a list.
 * The streams of Phases 1–5 for now; later phases add theirs to this list. Only the trucks are tracked: no store, no
 * opening or closing stock (9 Dec 2026, user: "we just need to track wastage truck takes out"). Source: the doc's page 15, and the client's "15. Waste Management Dispatch
 * Tracker" and "16. Shell Dispatch Tracker", whose net = gross − tare holds on all 1,653 rows.
 */

import { numberProblem, vehicleNoProblem, type FieldProblem } from "./fieldRules.js";
import { USUAL_RANGES as U, type UsualRange } from "../data/fieldRanges.js";

export const STREAMS = [
  { key: "dust_voids", label: "Dust & voids", register: "Waste Management Dispatch Tracker", producedIn: "Intake" },
  { key: "waste_water", label: "Cooking waste water", register: "Waste Management Dispatch Tracker", producedIn: "Cooking" },
  { key: "shell", label: "Shell", register: "16. Shell Dispatch Tracker", producedIn: "Shelling" },
  { key: "shell_dust", label: "Shell dust", register: "Waste Management Dispatch Tracker", producedIn: "Shelling" },
  // No client register for its trucks yet.
  { key: "black_rejection", label: "Black rejection", register: "", producedIn: "Colour sort" },
] as const;

export type Stream = (typeof STREAMS)[number]["key"];
export const isStream = (v: unknown): v is Stream => STREAMS.some((s) => s.key === v);
export const streamLabel = (s: Stream): string => STREAMS.find((x) => x.key === s)!.label;
/** A stream as a workbook names it. */
export const streamFromWord = (w: string | null | undefined): Stream | null => STREAMS.find((s) => s.label.toLowerCase() === (w ?? "").trim().toLowerCase())?.key ?? null;

/**
 * The "Category" words of the client's "15. Waste Management Dispatch Tracker" for the streams the app follows (its
 * 93 rows: Cooking Waste Water 50, Shell Dust 22, Calibration Dust 11). Black rejection isn't in that file, so it takes
 * its own word. Factory, toilet and pouch waste aren't production by-products.
 */
export const WASTE_CATEGORIES: { word: string; stream: Exclude<Stream, "shell"> }[] = [
  { word: "Calibration Dust", stream: "dust_voids" },
  { word: "Cooking Waste Water", stream: "waste_water" },
  { word: "Shell Dust", stream: "shell_dust" },
  { word: "Black Rejection", stream: "black_rejection" },
];

/** A file-15 Category (or the app's own stream name) → its stream; null for a waste the app doesn't follow. */
export function streamFromCategory(w: string | null | undefined): Exclude<Stream, "shell"> | null {
  const t = (w ?? "").trim().toLowerCase();
  const byWord = WASTE_CATEGORIES.find((c) => c.word.toLowerCase() === t)?.stream;
  if (byWord) return byWord;
  const own = streamFromWord(w);
  return own && own !== "shell" ? own : null;
}

/** The Category word file 15 writes for a stream. */
export const categoryOf = (s: Stream): string => WASTE_CATEGORIES.find((c) => c.stream === s)?.word ?? streamLabel(s);

/**
 * A truck's Category as file 15 shows it: what was typed when it names the truck's own stream, else that stream's word.
 * A free-text category typed before (blank, "Processing") would otherwise read back as a different waste.
 */
export const truckCategory = (stream: Stream, typed: string | null | undefined): string =>
  typed && streamFromCategory(typed) === stream ? typed : categoryOf(stream);

const num = (v: string | undefined | null): number | null => {
  const t = (v ?? "").trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const kg3 = (n: number) => Math.round(n * 1000) / 1000;

export interface TruckValues {
  stream?: string;
  date?: string;
  truckNo?: string;
  driver?: string;
  documentsChecked?: boolean;
  tareKg?: string;
  grossKg?: string;
  slipNo?: string;
  buyer?: string;
  category?: string;
  price?: string;
}

export const truckNetKg = (v: { tareKg?: string | null; grossKg?: string | null }): number | null => {
  const [t, g] = [num(v.tareKg), num(v.grossKg)];
  return t === null || g === null || Number.isNaN(t) || Number.isNaN(g) ? null : kg3(g - t);
};

/** The gate procedure, worked out from what has been filled in. */
export type TruckStatus = "at_gate" | "documents_checked" | "tare_weighed" | "gross_weighed" | "weighed" | "closed";

export const TRUCK_STATUS_LABELS: Record<TruckStatus, string> = {
  at_gate: "At the gate · check documents",
  documents_checked: "Documents checked · weigh the truck",
  tare_weighed: "Weighed empty · add the loaded weight",
  gross_weighed: "Weighed loaded · add the empty weight",
  weighed: "Weighed · add the vendor",
  closed: "Closed",
};

/**
 * A truck has left (closed) once it has both weights and its vendor: a whole row of the client's dispatch trackers, whose
 * columns end there. No gate pass: no client file has one (9 Dec 2026, user: "remove it"; it came from our own phases doc).
 */
export function truckStatus(v: { documentsChecked?: boolean; tareKg?: string | null; grossKg?: string | null; buyer?: string | null }): TruckStatus {
  if (!v.documentsChecked) return "at_gate";
  // Either weight may come first (9 Dec 2026, user: the form asks for the loaded weight first).
  const tare = Boolean((v.tareKg ?? "").trim()), gross = Boolean((v.grossKg ?? "").trim());
  if (tare && gross) return (v.buyer ?? "").trim() ? "closed" : "weighed";
  return tare ? "tare_weighed" : gross ? "gross_weighed" : "documents_checked";
}

/** Whether these values close the truck: its net then leaves the store. */
export const truckCloses = (v: TruckValues): boolean => truckNetKg(v) !== null && Boolean((v.buyer ?? "").trim());

/** The doc: "Weighing opens only after documents are checked"; net = gross − tare, so loaded must be heavier than empty. */
export function truckError(v: TruckValues): string | null {
  if (!isStream(v.stream)) return "Choose what the truck is taking.";
  if (!(v.date ?? "").trim()) return "A date is required.";
  if (!(v.truckNo ?? "").trim()) return "Enter the truck number.";
  const weighed = (v.tareKg ?? "").trim() || (v.grossKg ?? "").trim();
  if (weighed && !v.documentsChecked) return "Tick \"documents are checked\" before weighing the truck.";
  for (const [key, label] of [["tareKg", "Empty weight"], ["grossKg", "Loaded weight"]] as const) {
    const n = num(v[key]);
    if (n !== null && (Number.isNaN(n) || n <= 0)) return `${label} must be a number of kg, more than 0.`;
  }
  const net = truckNetKg(v);
  if (net !== null && net <= 0) return "The loaded truck must weigh more than the empty truck.";
  const price = num(v.price);
  if (price !== null && (Number.isNaN(price) || price < 0)) return "Price must be a number, like 60000.";
  return null;
}

/** A truck can't come to the gate tomorrow. Checked on what a person types; an imported workbook row is stored as it is. */
export function truckDateError(date: string | undefined, today: string): string | null {
  const d = (date ?? "").trim().slice(0, 10);
  return d && d > today ? "The date can't be in the future." : null;
}

/**
 * Each register's usual ranges (data/fieldRanges.ts, from the updated production files, 9 Dec 2026): a waste truck carries
 * 1–11 t, a shell truck 12–38 t. Black rejection has no weighbridge register to measure, so it gets
 * no usual range: only what can't be right is pointed out.
 */
const TRUCK_RANGES: Partial<Record<Stream, { tare: UsualRange; gross: UsualRange; net: UsualRange; price?: UsualRange }>> = {
  dust_voids: { tare: U.wasteTruckTareKg, gross: U.wasteTruckGrossKg, net: U.wasteTruckNetKg, price: U.wasteTruckPrice },
  waste_water: { tare: U.wasteTruckTareKg, gross: U.wasteTruckGrossKg, net: U.wasteTruckNetKg, price: U.wasteTruckPrice },
  shell_dust: { tare: U.wasteTruckTareKg, gross: U.wasteTruckGrossKg, net: U.wasteTruckNetKg, price: U.wasteTruckPrice },
  shell: { tare: U.shellTruckTareKg, gross: U.shellTruckGrossKg, net: U.shellTruckNetKg },
};

export type TruckField = "date" | "truckNo" | "tareKg" | "grossKg" | "slipNo" | "price";

/**
 * What the truck form shows under each field as it is typed. Red (not soft) can't be right: a date in the future, a weight
 * or price that isn't a number, loaded not heavier than empty. Amber only warns and the value saves: a plate or slip that
 * doesn't look like the trackers' (all 190 slips of file 14 are plain numbers), a figure outside the usual range.
 */
export function truckProblems(v: TruckValues, today: string): Partial<Record<TruckField, FieldProblem>> {
  const out: Partial<Record<TruckField, FieldProblem>> = {};
  const r = isStream(v.stream) ? TRUCK_RANGES[v.stream] : undefined;
  const date = truckDateError(v.date, today);
  if (date) out.date = { message: date, soft: false };
  const plate = vehicleNoProblem(v.truckNo);
  if (plate) out.truckNo = plate;
  const tare = numberProblem({ positive: true, unit: "kg", usual: r?.tare }, v.tareKg, "Empty weight");
  if (tare) out.tareKg = tare;
  const gross = numberProblem({ positive: true, unit: "kg", usual: r?.gross }, v.grossKg, "Loaded weight");
  if (gross) out.grossKg = gross;
  const net = truckNetKg(v);
  if (!out.grossKg && !out.tareKg && net !== null) {
    if (net <= 0) out.grossKg = { message: "The loaded truck must weigh more than the empty truck.", soft: false };
    else if (r && (net < r.net.min || net > r.net.max)) {
      out.grossKg = { message: `That leaves ${fmt(net)} kg on the truck, outside the usual ${fmt(r.net.min)}–${fmt(r.net.max)} kg. Please check both weights.`, soft: true };
    }
  }
  const slip = (v.slipNo ?? "").trim();
  if (slip && !/^\d+$/.test(slip)) out.slipNo = { message: `Weighbridge slip "${slip}" should be a number only, like 2394.`, soft: true };
  const price = numberProblem({ min: 0, unit: "CFA", usual: r?.price }, v.price, "Price");
  if (price) out.price = price;
  return out;
}

export interface BoilerValues {
  date?: string;
  shellKg?: string;
  runningHours?: string;
}

/** A day's shell consumed by the boiler (file 15, Boiler Consumption). No silo stock to check it against: none is kept (9 Dec 2026, user). */
export function boilerError(v: BoilerValues): string | null {
  if (!(v.date ?? "").trim()) return "A date is required.";
  const kg = num(v.shellKg);
  if (kg === null) return "Enter the shell consumed by the boiler, in kg.";
  if (Number.isNaN(kg) || kg <= 0) return "Shell consumed must be a number of kg above 0.";
  const h = num(v.runningHours);
  if (h !== null && (Number.isNaN(h) || h < 0 || h > 24)) return "Running hours must be a number between 0 and 24.";
  return null;
}
