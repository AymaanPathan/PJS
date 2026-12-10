/**
 * The small records a Lot collects in Phases 3 and 4: one definition each, one form and one table to show them all,
 * so a new record is a data change here rather than a new component. Fields and rules are the "Production module"
 * document's; column words and the formulas it leaves out come from the client's own sheets, measured on every row:
 * "23. Shelling Line wise Processing Data", "21.Shelling Frequency Machine Report", "13. Shelling Machine Quality
 * Reports" (9,173 sampled rows) and "11. Shell Waste Sample Report" (1,449 sampled rows).
 *
 * `who: "qfs"` is a quality check: a QFS Officer's waits for the Incharge, an Incharge's or Admin's is approved as it
 * is saved. `who: "floor"` is the floor's own record: the Production Incharge's or Admin's.
 */
import { COOLING_HOURS, COOLING_SILOS, coolingSiloNote, hoursBetween, isTime, usualCoolingSilo } from "./cooking.js";
import { clockTime } from "./dateFormat.js";
import { BORMA_CYCLES, BORMA_DESTINATIONS, BORMA_MATERIALS, BORMA_OVENS, BORMA_PRESSURE_BAR, QC8_MOISTURE_USUAL, QC8_PARTS, cycleHours, ovenHours, ovenNotes, qc8Figures, qc8Notes, trolleyFigures, trolleyInOven, trolleyNotes } from "./borma.js";
import { SILO_SIZES, siloFromWord, siloLabel, type SiloSize } from "./calibration.js";
import { SORTER_SIZE_GROUPS, SORTER_STREAMS, sorterFigures } from "./colourSort.js";

export const ENTRY_KINDS = ["cooker_log", "qc4", "line_run", "qc5_frequency", "qc5_capacity", "qty1", "qc6", "qc7_before", "qc7_after", "borma_trolley", "borma_run", "qc8"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

/** The 14 cutting lines, as the sheets name them; the doc: "14 cutting lines open the shells". */
export const SHELLING_LINES = ["A++", "A+", "A1", "A2", "AB", "B1", "B2", "B3", "BC", "C1", "C2", "C3", "D", "DE"];
/**
 * The shelling floor's shifts. The sheet's Shift column has A, B and G; the team works A, B and C (user, 8 Dec 2026).
 * An uploaded row keeps its G as typed: only the form offers these.
 */
export const SHIFTS = ["A", "B", "C"];
/** All values of the shell sample sheet's Sampling Point column. */
export const SHELL_SAMPLE_POINTS = ["Line 1", "Line 2", "Direct Line", "Before Conveyor", "After Conveyor"];
export const YES_NO = ["Yes", "No"];
/** A cooling silo's gates: the cooker log names the one a run goes in by. */
export const COOLING_GATES = ["1", "2", "3"];

/** The doc's targets: "Wholes % (target 95 %)", "Alert if kernel left in shell > 0.5 %". */
export const WHOLES_TARGET_PCT = 95;
export const KERNEL_IN_SHELL_ALERT_PCT = 0.5;

export type EntryFieldType = "number" | "text" | "time" | "size" | "line" | "select";

export interface EntryField {
  key: string;
  label: string;
  type: EntryFieldType;
  required?: boolean;
  options?: string[];
  hint?: string;
  /** Kept when "Save and add another" clears the rest: what stays the same from one sample to the next. */
  keep?: boolean;
  /** Shown in a line's details, not on the table's row, which keeps to the main things (user, 5 Dec 2026). */
  detail?: boolean;
}

export interface EntryFigure {
  label: string;
  value: string;
  /** Out of the doc's target: shown in red. */
  alert?: boolean;
}

type Values = Record<string, string | undefined>;

export interface EntryDef {
  kind: EntryKind;
  /**
   * The tab of the production workbook: the client's own file it comes from ("17. Cooking Cycles Monitoring", cut to
   * Excel's 31 characters), or "New · …" for a record no client file has.
   */
  sheet: string;
  title: string;
  /** "QC-3" and so on, for what the doc numbers. */
  check?: string;
  who: "qfs" | "floor";
  /** How it asks for the decision; absent where the doc only raises an alert. */
  decision?: { ok: string; okHint: string; no: string; noHint: string; noValue: "no" | "wait" };
  /** One line above the form, in plain words. */
  help: string;
  fields: EntryField[];
  figures?: (v: Values) => EntryFigure[];
  /**
   * What a new line starts with, every value still editable: `last` is the line before it (the Lot's newest, or the one
   * just saved with "Save and add another"), `now` the person's own clock.
   */
  starts?: (ctx: { now: Date; last?: Values; busy?: string[] }) => Record<string, string>;
  /** Soft alerts, never refusals: the sheets break them on real rows. */
  notes?: (v: Values, ctx: EntryContext) => string[];
  /** Soft alerts about one field, shown under its box; saved with the line's other notes. */
  fieldNotes?: (v: Values) => Record<string, string>;
  /**
   * What else a change fills in: `prev` is the form before `key` became `value`. Only a value the person hasn't chosen
   * themselves is replaced, so a typed one stays.
   */
  follows?: (key: string, value: string, prev: Values) => Record<string, string>;
  /**
   * A line saved before it is over and finished later (8 Dec 2026): a load goes into one of 14 cookers and is stopped when
   * it comes out; a trolley goes into the Borma and is weighed after. `keys` are what finishing fills in, `required` the
   * ones it must; `machine` is what a line occupies while open, so the next line goes to a free one.
   */
  open?: {
    isOpen: (v: Values) => boolean;
    keys: string[];
    required: string[];
    /** The list's title, e.g. "In the cookers now". */
    title: string;
    /** The button that finishes a line, e.g. "Stop". */
    action: string;
    /** What finishing starts with: the time now, the trolley weighed before. */
    starts?: (v: Values, now: Date) => Record<string, string>;
    machine?: { key: string; count: number; word: string };
  };
}

export interface EntryContext {
  date?: string;
  /** The machines with a line still open (isOpenEntry): a cooker with a load in it, a Borma oven running. */
  busy?: string[];
  /** "YYYY-MM-DDTHH:MM" the Lot went into its cooling silo. */
  coolingAt?: string | null;
  /** Every other cooker load of the run (every Lot's): a load is checked against them for a cooker already in use. */
  loads?: readonly CookerLoadAt[];
}

const num = (v: string | undefined | null): number | null => {
  const t = (v ?? "").trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};
const n0 = (v: string | undefined | null) => num(v) || 0;
const sum = (v: Values, keys: string[]) => keys.reduce((n, k) => n + n0(v[k]), 0);
const pct = (n: number, digits = 1) => `${n.toFixed(digits)} %`;
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** Hours from one "HH:MM" to another on the same shift; past midnight when the end is earlier. */
export function durationHours(start: string | undefined, end: string | undefined): number | null {
  if (!isTime(start) || !isTime(end)) return null;
  const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const d = mins(end!.trim()) - mins(start!.trim());
  return (d < 0 ? d + 1440 : d) / 60;
}
const hrs = (h: number | null) => (h === null ? "-" : `${h.toFixed(2)} h`);

/**
 * How long one cooker load takes, measured on the client's "17. Cooking Cycles Monitoring report" (Online sheet, 7,539
 * loads): 16 to 49 minutes, median 30, 99 % under 40. 385 of them run past midnight (Stop earlier than Start on the
 * clock), so that alone is no slip. Outside this a load is only warned about (never-block rule): it is most likely
 * AM/PM picked wrong or a digit off, as 18:20 → 20:20.
 */
export const COOK_MINUTES_USUAL: readonly [min: number, max: number] = [16, 49];

/** A duration as people say it: "30 min", "2 h 5 min". */
const minutesText = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`);

/**
 * The working day a cutting line's Gap Time is counted against: the client's "23. Shelling Line wise Processing Data"
 * writes Gap Time = 16 − Cutting Hrs − Breakdown on all 350 rows. Why 16 h (two 8-hour shifts?) is to confirm with the client.
 */
export const LINE_DAY_HOURS = 16;

export interface LineRunFigures {
  /** End − Start, past midnight when End is earlier: the sheet's =MOD(H−G,1)×24. */
  durationH: number | null;
  uncutDurationH: number | null;
  uncutPct: number | null;
  /** Duration + Uncut Duration: the sheet's Cutting Hrs. */
  cuttingH: number | null;
  /**
   * 16 − Cutting Hrs − Breakdown: the sheet's Gap Time, the part of the day the line wasn't cutting. The sheet takes a
   * breakdown typed as a clock time (1:54) off as if it were hours, so 1:54 removes 0.08 h there (2 of 350 rows); here it
   * is 1.9 h, as meant.
   */
  gapH: number | null;
}

export function lineRunFigures(v: Values): LineRunFigures {
  const durationH = durationHours(v.start, v.end);
  const uncutDurationH = durationHours(v.uncutStart, v.uncutEnd);
  const input = n0(v.inputKg);
  const cuttingH = durationH === null ? null : durationH + (uncutDurationH ?? 0);
  const breakdownH = isTime(v.breakdown) ? durationHours("00:00", v.breakdown) ?? 0 : 0;
  return {
    durationH, uncutDurationH, uncutPct: input > 0 ? (n0(v.uncutKg) / input) * 100 : null,
    cuttingH, gapH: cuttingH === null ? null : LINE_DAY_HOURS - cuttingH - breakdownH,
  };
}

/** A cooker load's running time in minutes, or null until both times are given. */
const cookMinutes = (v: Values): number | null => {
  const h = durationHours(v.start, v.stop);
  return h === null ? null : Math.round(h * 60);
};
const cookOutOfRange = (m: number | null) => m !== null && m > 0 && (m < COOK_MINUTES_USUAL[0] || m > COOK_MINUTES_USUAL[1]);

/**
 * A cooker load's settings, measured on file 17's Online sheet (8,113 loads): Set Pressure is 3 bar on all but 7 (those
 * are blank); Set temperature is 108, 110 or 112 °C, 110 on most sizes and 112 on most of C, D and DE; Quantity is 800 to
 * 900 kg on 98 % of loads (133 to 1,016 in all: a size's last load is often part of one). Outside these is only warned.
 */
export const COOKER_PRESSURE_BAR = 3;
export const COOKER_TEMP_USUAL: readonly [min: number, max: number] = [108, 112];
export const COOKER_KG_MAX_SEEN = 1016;
/**
 * What a cooker load's Quantity starts at (8 Dec 2026, user: "make quantity 800 kg auto fill"). File 17's 8,114 loads are
 * nearly all 800–805 kg (802 × 2,246, 801 × 1,862, 803 × 1,483, 800 × 265): the scale's figure is typed over it.
 */
export const COOKER_KG_USUAL = 800;
/** The temperature a size is usually cooked at in file 17. */
export const usualCookerTempC = (size: string | undefined): number => (size === "C" || size === "D" || size === "E" ? 112 : 110);

/**
 * The client's 14 cookers (8 Dec 2026, user). They run side by side: file 17 has about 188 loads a day of 20–36 min,
 * loads of a size starting in pairs a few minutes apart. Its Dec 2026 copy names a Cooker No (1–14) on all 20,697 lines.
 */
export const COOKERS = 14;

/** A cooker load anywhere in the run, as the cooker board and the clash check read it. */
export interface CookerLoadAt {
  id?: number;
  lotCode: string;
  date: string;
  values: Values;
}

const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/**
 * When a load is in its cooker, in minutes on one clock: from its Start on its date to its Stop (the next day when the
 * Stop is earlier, as past midnight), or with no end while it still cooks. Null without a date and Start.
 */
function loadSpan(date: string, v: Values): [number, number] | null {
  const d = (date ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !isTime(v.start)) return null;
  const day = Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / 60_000;
  const from = day + minutesOf(v.start!.trim());
  if (!isTime(v.stop)) return [from, Infinity];
  let to = day + minutesOf(v.stop!.trim());
  if (to <= from) to += 24 * 60;
  return [from, to];
}

/**
 * The other loads in the same cooker at the same time as this one: still cooking when it went in, or with Start–Stop
 * overlapping it. Only a warning (user, 9 Dec 2026, "if cooker is busy user can't"): the client's own file 17 has one
 * cooker holding two or more loads at once in 116 of its 118 Lots (3,343 of 19,098 back-to-back loads, most starting
 * 0–5 min apart), so either a cooker takes two loads or the sheet's numbers slip; which, is the client's to say.
 */
export function cookerClashes(date: string, v: Values, others: readonly CookerLoadAt[]): CookerLoadAt[] {
  const cooker = (v.cookerNo ?? "").trim();
  const span = loadSpan(date, v);
  if (!cooker || !span) return [];
  return others.filter((o) => {
    if ((o.values.cookerNo ?? "").trim() !== cooker) return false;
    const s = loadSpan(o.date, o.values);
    return s !== null && s[0] < span[1] && span[0] < s[1];
  });
}

/** One clash in words: "Lot ANG26L02, A+ (25 mm), 20:01 – still cooking". */
const clashText = (o: CookerLoadAt) =>
  `Lot ${o.lotCode}, ${o.values.size ? siloLabel(o.values.size as SiloSize) : "no size"}, ${o.values.start ?? "?"} – ${(o.values.stop ?? "").trim() || "still cooking"}`;

/** A line still open (EntryDef.open): a load in its cooker, a trolley in the Borma, an oven running. A rejected one never is. */
export const isOpenEntry = (e: { kind: string; status?: string; values: Values }): boolean =>
  e.status !== "rejected" && (ENTRY_DEFS[e.kind as EntryKind]?.open?.isOpen(e.values) ?? false);

/** Started and not stopped: a cooker load or an oven run still going. */
const running = (v: Values): boolean => isTime(v.start) && !(v.stop ?? "").trim();

/**
 * The machine the next line goes into: on from the last one, the highest back to 1, past the ones still busy. A number
 * that isn't one is kept as typed. Cookers by default; the Borma ovens pass their own count.
 */
export function nextCooker(last: string | undefined, busyNow: readonly string[] = [], count = COOKERS): string {
  const t = (last ?? "").trim();
  if (t && !/^\d+$/.test(t)) return t;
  const busy = new Set(busyNow.map((c) => c.trim()));
  const from = t ? Number(t) : 0;
  for (let i = 1; i <= count; i++) {
    const n = String(((from + i - 1) % count) + 1);
    if (!busy.has(n)) return n;
  }
  return String((from % count) + 1);
}

/** The sheet's own factor for Kernel lbs: 176.36, to the last decimal on its rows. */
const LBS_PER_BAG = 176.36;

/**
 * QC-5's numbers, as the sheet's formulas on all 9,173 rows. Knife-marked kernels are already among the wholes, so they
 * count in Total Kernels but not towards what the sample must add up to (the sheet's Error column).
 */
export function machineSampleFigures(v: Values) {
  const sample = n0(v.sampleG);
  const totalKernels = sum(v, ["wholesG", "piecesG", "edgeCutG", "buttsG", "knifeMarkG"]);
  const ofKernels = (g: number) => (totalKernels > 0 ? (g / totalKernels) * 100 : 0);
  return {
    totalKernels,
    wholesPct: ofKernels(n0(v.wholesG)),
    piecesPct: ofKernels(n0(v.piecesG) + n0(v.buttsG)),
    knifeMarkPct: ofKernels(n0(v.knifeMarkG)),
    edgeCutPct: ofKernels(n0(v.edgeCutG)),
    uncutPct: sample > 0 ? (n0(v.uncutG) / sample) * 100 : 0,
    unscoopPct: sample > 0 ? ((n0(v.unscoopWholesG) + n0(v.unscoopPiecesG)) / sample) * 100 : 0,
    errorG: sample - sum(v, ["wholesG", "piecesG", "edgeCutG", "buttsG", "uncutG", "unscoopWholesG", "unscoopPiecesG", "shellG"]),
  };
}

/**
 * QC-6's kernel left in the shell, as the sheet's Kernel % on all 1,449 sampled rows: an unscooped nut still holds 0.4 of
 * its weight in kernel and an uncut one 0.28; the Rejection column is weighed but never counted. Real check (row of
 * 1000 g, 5 g whole, 8 g brokens, 5 g unscoop, 12 g uncut): 1.836 %.
 */
export function shellSampleFigures(v: Values) {
  const sample = n0(v.sampleG);
  const kernelPct = sample > 0 ? ((n0(v.wholeG) + n0(v.brokensG) + 0.4 * n0(v.unscoopG) + 0.28 * n0(v.uncutG)) / sample) * 100 : 0;
  return { kernelPct, kernelLbs: (kernelPct / 100) * LBS_PER_BAG, errorG: sample - sum(v, ["wholeG", "brokensG", "rejectionG", "unscoopG", "uncutG", "shellG"]) };
}

/** QC-7's sample, the same on both sides of the sorter: the sheet's columns, with the doc's stream and size group. */
const SORTER_FIELDS: EntryField[] = [
  { key: "stream", label: "Stream", type: "select", options: [...SORTER_STREAMS], required: true, keep: true },
  { key: "sizes", label: "Size group", type: "select", options: SORTER_SIZE_GROUPS, keep: true },
  { key: "shift", label: "Shift", type: "select", options: ["A", "B"], keep: true },
  { key: "sampleG", label: "Sample (g)", type: "number", required: true, keep: true },
  { key: "nutCount", label: "Nut count", type: "number" },
  { key: "moisture", label: "Moisture (%)", type: "number" },
  { key: "wholesG", label: "Wholes (g)", type: "number" },
  { key: "brokensG", label: "Brokens (g)", type: "number" },
  { key: "buttsG", label: "Butts (g)", type: "number" },
  { key: "knifeMarkG", label: "Knife mark (g)", type: "number", hint: "The sheet's Backcut." },
  { key: "rejectionG", label: "Rejection (g)", type: "number" },
  { key: "oilDirtG", label: "Oil / dirt (g)", type: "number" },
  { key: "edgeCutG", label: "Edge cut (g)", type: "number" },
  { key: "uncutG", label: "Uncut (g)", type: "number" },
  { key: "unscoopG", label: "Unscoop (g)", type: "number" },
  { key: "shellG", label: "Shell (g)", type: "number" },
];

const sorterFigureList = (v: Values): EntryFigure[] => {
  const f = sorterFigures(v);
  return [
    { label: "Wholes %", value: pct(f.wholesPct) },
    { label: "Brokens %", value: pct(f.brokensPct) },
    { label: "Rejection %", value: pct(f.rejectionPct) },
    { label: "Knife mark %", value: pct(f.knifeMarkPct) },
    { label: "Shell %", value: pct(f.shellPct) },
  ];
};

/** "Parts must add up to the sample": a note, as the sheet has a real row off by grams. */
const sorterNotes = (v: Values): string[] => {
  const f = sorterFigures(v);
  return n0(v.sampleG) > 0 && Math.abs(f.errorG) > 0.0001 ? [`The parts add up to ${fmt(n0(v.sampleG) - f.errorG)} g, not the ${fmt(n0(v.sampleG))} g sample.`] : [];
};

export const ENTRY_DEFS: Record<EntryKind, EntryDef> = {
  cooker_log: {
    kind: "cooker_log", sheet: "17. Cooking Cycles Monitoring", title: "Cooker log", who: "floor",
    help: "One line for each run of a cooker: which size, how many kg, and the cooling silo and gate it went to. A Lot's cooling silos are read from these lines. A re-cook is a new line, so both runs stay on record.",
    // The client's "17. Cooking Cycles Monitoring report" (its Online sheet). Cooker no, size, the target silo and its
    // gate (1–3) are asked for (Nov 2026: to follow each run through its 24 h of cooling). The production bin too (Dec
    // 2026: all 8,113 lines of the sheet name one; the screen fills it in from the Lot). Quantity
    // is required (Dec 2026): the Lot's kg per size are these loads added up, as the floor does (all 8,113 lines of the
    // sheet have one).
    fields: [
      { key: "cookerNo", label: "Cooker no", type: "text", required: true, hint: `The next free one of the ${COOKERS} cookers. Change it if needed.` },
      { key: "size", label: "Size", type: "size", required: true, keep: true },
      { key: "start", label: "Start", type: "time", required: true, hint: "Filled in with the time now." },
      { key: "stop", label: "Stop", type: "time", hint: "Leave it blank while the load cooks: press Stop on it when it comes out." },
      { key: "tempC", label: "Temperature (°C)", type: "number", required: true, detail: true },
      { key: "pressureBar", label: "Pressure (bar)", type: "number", required: true, detail: true, hint: `Every load in the cooker log is set at ${COOKER_PRESSURE_BAR} bar.` },
      { key: "binNo", label: "Production bin", type: "text", required: true, hint: "Filled in from the Lot's production bin. Change it only if this load came from another." },
      { key: "siloName", label: "Cooling silo", type: "select", options: COOLING_SILOS, required: true, keep: true, detail: true, hint: "Filled in from the size. Change it if this load went into another silo." },
      { key: "gateNo", label: "Gate", type: "select", options: COOLING_GATES, required: true, detail: true },
      { key: "kg", label: "Quantity (kg)", type: "number", required: true, hint: `Filled in with ${COOKER_KG_USUAL} kg. Type the scale's figure: loads are usually 800–805 kg.` },
    ],
    figures: (v) => {
      const m = cookMinutes(v);
      return [{ label: "Running time", value: m === null ? (isTime(v.start) && !(v.stop ?? "").trim() ? "Still cooking" : "-") : minutesText(m), alert: cookOutOfRange(m) }];
    },
    // User, 8 Dec 2026: the form fills in what is nearly always the same, and every value can still be changed.
    starts: ({ now, last, busy }) => {
      const size = last?.size;
      const out: Record<string, string> = {
        cookerNo: nextCooker(last?.cookerNo, busy),
        start: clockTime(now),
        pressureBar: String(COOKER_PRESSURE_BAR),
        kg: String(COOKER_KG_USUAL),
        tempC: last?.tempC || String(usualCookerTempC(size)),
      };
      if (size) out.size = size;
      const silo = last?.siloName || usualCoolingSilo(size);
      if (silo) out.siloName = silo;
      return out;
    },
    // Choosing a size fills in its cooling silo (8 Dec 2026, user: "if user selects size A++ then cooling silo should be
    // auto filled"), unless the person picked another silo for this load.
    follows: (key, value, prev): Record<string, string> =>
      key === "size" && (!prev.siloName || prev.siloName === usualCoolingSilo(prev.size)) && usualCoolingSilo(value)
        ? { siloName: usualCoolingSilo(value) }
        : {},
    fieldNotes: (v): Record<string, string> => {
      const note = coolingSiloNote(v.size, v.siloName);
      return note ? { siloName: note } : {};
    },
    open: {
      isOpen: running, keys: ["stop"], required: ["stop"], title: "In the cookers now", action: "Stop",
      starts: (_v, now) => ({ stop: clockTime(now) }),
      machine: { key: "cookerNo", count: COOKERS, word: "cooker" },
    },
    notes: (v, ctx) => {
      const out: string[] = [];
      const m = cookMinutes(v);
      if (cookOutOfRange(m)) {
        const past = isTime(v.start) && isTime(v.stop) && v.stop!.trim() < v.start!.trim() ? ", past midnight" : "";
        out.push(`Running time ${minutesText(m!)}${past}: a cooker load usually takes ${COOK_MINUTES_USUAL[0]}–${COOK_MINUTES_USUAL[1]} min. Check Start, Stop and AM/PM.`);
      }
      const cooker = (v.cookerNo ?? "").trim();
      if (cooker && !/^\d+$/.test(cooker)) out.push(`Cooker no "${cooker}" is not a number.`);
      else if (cooker && (Number(cooker) < 1 || Number(cooker) > COOKERS)) out.push(`Cooker no ${cooker}: the factory has ${COOKERS} cookers, 1 to ${COOKERS}.`);
      const clashes = ctx.loads ? cookerClashes(ctx.date ?? "", v, ctx.loads) : [];
      if (clashes.length) out.push(`Cooker ${cooker} already has a load in it then (${clashes.map(clashText).join("; ")}). Check the cooker no; save anyway if it really took both.`);
      else if (!ctx.loads && cooker && ctx.busy?.includes(cooker)) out.push(`Cooker ${cooker} still has a load cooking in it: stop that load first, or check the number.`);
      const temp = num(v.tempC);
      if (temp !== null && !Number.isNaN(temp) && (temp < COOKER_TEMP_USUAL[0] || temp > COOKER_TEMP_USUAL[1])) {
        out.push(`Temperature ${fmt(temp)} °C: the cooker is usually set at ${COOKER_TEMP_USUAL[0]}–${COOKER_TEMP_USUAL[1]} °C.`);
      }
      const bar = num(v.pressureBar);
      if (bar !== null && !Number.isNaN(bar) && bar !== COOKER_PRESSURE_BAR) out.push(`Pressure ${fmt(bar)} bar: the cooker is always set at ${COOKER_PRESSURE_BAR} bar.`);
      const kg = num(v.kg);
      if (kg === 0) out.push("Quantity is 0 kg: a cooker load has kg in it.");
      if (kg !== null && kg > COOKER_KG_MAX_SEEN) out.push(`Quantity ${fmt(kg)} kg is more than any load in the cooker log (up to ${fmt(COOKER_KG_MAX_SEEN)} kg; usually about ${COOKER_KG_USUAL}).`);
      return out;
    },
  },
  qc4: {
    kind: "qc4", sheet: "New · Cooling Checks (QC-4)", title: "Moisture and temperature check", check: "QC-4", who: "qfs",
    decision: { ok: "OK", okHint: "The Lot can go to shelling.", no: "Wait", noHint: "The Lot stays in the cooling silos and is checked again.", noValue: "wait" },
    help: "After 24 hours in the cooling silos. Shelling can't start until this says OK.",
    fields: [
      { key: "time", label: "Time of the check", type: "time", required: true, hint: "Filled in with the time now." },
      { key: "moisture", label: "Moisture (%)", type: "number", required: true },
      { key: "tempC", label: "Temperature (°C)", type: "number", required: true },
    ],
    // The check is recorded as it is done (8 Dec 2026, user: "autofill current device time"); still editable.
    starts: ({ now }) => ({ time: clockTime(now) }),
    notes: (v, ctx) => {
      if (!ctx.coolingAt || !ctx.date || !isTime(v.time)) return [];
      const h = hoursBetween(ctx.coolingAt, `${ctx.date}T${v.time!.trim()}`);
      return h < COOLING_HOURS ? [`Only ${Math.max(0, h).toFixed(1)} hours in the cooling silos; ${COOLING_HOURS} hours are expected.`] : [];
    },
  },
  line_run: {
    kind: "line_run", sheet: "23. Line wise Processing Data", title: "Line run", who: "floor",
    help: "One line for each cutting line that ran this Lot.",
    // The client's "23. Shelling Line wise Processing Data": the uncut re-run's own times and the breakdown are its columns.
    fields: [
      { key: "line", label: "Line", type: "line", required: true },
      { key: "size", label: "Size", type: "size", required: true },
      { key: "inputKg", label: "Input (kg)", type: "number", required: true },
      { key: "start", label: "Start", type: "time", required: true },
      { key: "end", label: "End", type: "time", required: true },
      { key: "uncutKg", label: "Uncut (kg)", type: "number" },
      { key: "uncutStart", label: "Uncut start", type: "time" },
      { key: "uncutEnd", label: "Uncut end", type: "time" },
      { key: "breakdown", label: "Breakdown time (hh:mm)", type: "time" },
    ],
    figures: (v) => {
      const f = lineRunFigures(v);
      return [
        { label: "Duration", value: hrs(f.durationH) },
        { label: "Uncut %", value: f.uncutPct === null ? "-" : pct(f.uncutPct) },
        ...(f.uncutDurationH !== null ? [{ label: "Uncut duration", value: hrs(f.uncutDurationH) }] : []),
        { label: "Cutting hrs", value: hrs(f.cuttingH) },
        // Below 0: the line ran longer than the day it is counted against; worth a look.
        { label: "Gap time", value: hrs(f.gapH), alert: f.gapH !== null && f.gapH < 0 },
      ];
    },
  },
  qc5_frequency: {
    kind: "qc5_frequency", sheet: "21. Shelling Frequency Machine", title: "Machine frequency", check: "QC-5", who: "qfs",
    help: "How fast each machine runs. Count the grams it cuts in one minute.",
    fields: [
      { key: "line", label: "Line", type: "line", required: true, keep: true },
      // The sheet's "Material": the size the line is cutting.
      { key: "material", label: "Size", type: "size", keep: true },
      { key: "machine", label: "Machine no", type: "number", required: true },
      { key: "gramsPerMin", label: "Grams per minute", type: "number", required: true },
    ],
    figures: (v) => [{ label: "Kg per hour", value: fmt(n0(v.gramsPerMin) * 0.06) }],
  },
  qc5_capacity: {
    kind: "qc5_capacity", sheet: "13. Shelling Machine Quality", title: "Machine capacity sample", check: "QC-5", who: "qfs",
    help: "A 1,000 g sample from one machine, weighed into its parts. The percentages tell you if the machine needs adjusting.",
    fields: [
      { key: "shift", label: "Shift", type: "select", options: SHIFTS, required: true, keep: true },
      { key: "line", label: "Line", type: "line", required: true, keep: true },
      { key: "machine", label: "Machine no", type: "number", required: true },
      { key: "sampleG", label: "Sample (g)", type: "number", required: true, keep: true },
      { key: "wholesG", label: "Wholes (g)", type: "number" },
      { key: "piecesG", label: "Pieces (g)", type: "number" },
      { key: "edgeCutG", label: "Edge cut (g)", type: "number" },
      { key: "buttsG", label: "Butts (g)", type: "number" },
      { key: "knifeMarkG", label: "Knife mark (g)", type: "number", hint: "Already among the wholes." },
      { key: "uncutG", label: "Uncut (g)", type: "number" },
      { key: "unscoopWholesG", label: "Unscoop wholes (g)", type: "number" },
      { key: "unscoopPiecesG", label: "Unscoop pieces (g)", type: "number" },
      { key: "shellG", label: "Shell (g)", type: "number" },
    ],
    figures: (v) => {
      const f = machineSampleFigures(v);
      return [
        { label: "Wholes %", value: pct(f.wholesPct), alert: f.totalKernels > 0 && f.wholesPct < WHOLES_TARGET_PCT },
        { label: "Uncut %", value: pct(f.uncutPct) },
        { label: "Unscoop %", value: pct(f.unscoopPct) },
        { label: "Knife mark %", value: pct(f.knifeMarkPct) },
      ];
    },
    notes: (v) => {
      const f = machineSampleFigures(v);
      const out: string[] = [];
      if (f.totalKernels > 0 && f.wholesPct < WHOLES_TARGET_PCT) out.push(`Wholes ${pct(f.wholesPct)} is below the ${WHOLES_TARGET_PCT} % target: check the machine.`);
      if (Math.abs(f.errorG) > 0.0001) out.push(`The parts add up to ${fmt(n0(v.sampleG) - f.errorG)} g, not the ${fmt(n0(v.sampleG))} g sample.`);
      return out;
    },
  },
  qty1: {
    kind: "qty1", sheet: "New · Uncut Checks (QTY-1)", title: "Uncut quantity check", check: "QTY-1", who: "qfs",
    help: "Shells that did not open, per line. They go back through shelling until only the final uncut is left.",
    fields: [
      { key: "line", label: "Line", type: "line", required: true },
      { key: "kg", label: "Uncut (kg)", type: "number", required: true },
      { key: "repassed", label: "Repassed?", type: "select", options: YES_NO, required: true },
    ],
  },
  qc6: {
    kind: "qc6", sheet: "11. Shell Waste Sample Report", title: "Kernel left in the shell", check: "QC-6", who: "qfs",
    help: "A sample of the shell before it goes to the silo. Too much kernel means a line must be checked; the shell still moves on.",
    fields: [
      { key: "point", label: "Sampling point", type: "select", options: SHELL_SAMPLE_POINTS, required: true, keep: true },
      { key: "sampleG", label: "Sample (g)", type: "number", required: true, keep: true },
      { key: "wholeG", label: "Whole (g)", type: "number" },
      { key: "brokensG", label: "Brokens (g)", type: "number" },
      { key: "rejectionG", label: "Rejection (g)", type: "number" },
      { key: "unscoopG", label: "Unscoop (g)", type: "number" },
      { key: "uncutG", label: "Uncut (g)", type: "number" },
      { key: "shellG", label: "Shell (g)", type: "number" },
    ],
    figures: (v) => {
      const f = shellSampleFigures(v);
      return [
        { label: "Kernel left in shell", value: pct(f.kernelPct, 2), alert: f.kernelPct > KERNEL_IN_SHELL_ALERT_PCT },
        { label: "Kernel lbs per bag", value: f.kernelLbs.toFixed(2) },
      ];
    },
    notes: (v) => {
      const f = shellSampleFigures(v);
      const out: string[] = [];
      if (f.kernelPct > KERNEL_IN_SHELL_ALERT_PCT) out.push(`${pct(f.kernelPct, 2)} kernel left in the shell, above ${KERNEL_IN_SHELL_ALERT_PCT} %: check the line.`);
      if (Math.abs(f.errorG) > 0.0001) out.push(`The parts add up to ${fmt(n0(v.sampleG) - f.errorG)} g, not the ${fmt(n0(v.sampleG))} g sample.`);
      return out;
    },
  },
  qc7_before: {
    kind: "qc7_before", sheet: "12. Shelled Kernels Quality", title: "Sample before the sorter", check: "QC-7", who: "qfs",
    help: "A 1,000 g sample of the shelled kernels going into the colour sorter, weighed into its parts.",
    fields: SORTER_FIELDS, figures: sorterFigureList, notes: sorterNotes,
  },
  qc7_after: {
    kind: "qc7_after", sheet: "12. Shelled Kernels Quality", title: "Sample after the sorter", check: "QC-7", who: "qfs",
    decision: { ok: "OK", okHint: "The stream goes on to the Borma ovens.", no: "No · sort again", noHint: "The stream goes through the sorter again before Borma.", noValue: "no" },
    help: "A 1,000 g sample of one stream coming out of the sorter. One check for each stream: wholes, pieces, and rejection + oil.",
    fields: SORTER_FIELDS, figures: sorterFigureList, notes: sorterNotes,
  },
  // Phase 6 · Borma. File 18's trolley line, saved when the trolley goes in and weighed after (8 Dec 2026). Its Week,
  // Month, SL.NO and BIN No are not asked for: the date and the Lot give them; its nets and loss are worked out.
  borma_trolley: {
    kind: "borma_trolley", sheet: "18. Borma Loss Tally Sheet", title: "Borma trolley", who: "floor",
    help: "One line for each trolley: weighed empty, then with its kernels, before the Borma. Weigh it again when it comes out, and say where it goes next.",
    fields: [
      { key: "bormaNo", label: "Borma no", type: "text", required: true, keep: true, hint: `One of the ${BORMA_OVENS} Borma ovens.` },
      { key: "trolleyNo", label: "Trolley no", type: "text", required: true },
      { key: "material", label: "Material", type: "select", options: [...BORMA_MATERIALS], required: true, keep: true },
      { key: "trolleyKg", label: "Empty trolley (kg)", type: "number", required: true },
      { key: "grossKg", label: "Gross before (kg)", type: "number", required: true, hint: "Kernels and trolley, before the Borma." },
      { key: "afterTrolleyKg", label: "Trolley after (kg)", type: "number", detail: true, hint: "Blank means the same trolley weight as before." },
      { key: "afterGrossKg", label: "Gross after (kg)", type: "number", hint: "Leave it blank until the trolley comes out: press Weigh after on it." },
      { key: "to", label: "To", type: "select", options: [...BORMA_DESTINATIONS], hint: "Where the trolley goes after the Borma." },
    ],
    figures: (v) => {
      const f = trolleyFigures(v);
      const kg = (n: number | null) => (n === null ? "-" : `${fmt(n)} kg`);
      return [
        { label: "Net before", value: kg(f.netBeforeKg) },
        { label: "Net after", value: f.netAfterKg === null && trolleyInOven(v) ? "In the Borma" : kg(f.netAfterKg) },
        { label: "Loss", value: kg(f.lossKg) },
        { label: "Loss %", value: f.lossPct === null ? "-" : pct(f.lossPct), alert: f.lossPct !== null && (f.lossPct < 0 || f.lossPct > 9) },
      ];
    },
    notes: (v) => {
      const out = trolleyNotes(v);
      const n = (v.bormaNo ?? "").trim();
      if (n && (!/^\d+$/.test(n) || Number(n) < 1 || Number(n) > BORMA_OVENS)) out.push(`Borma no ${n}: the factory has ${BORMA_OVENS} Borma ovens, 1 to ${BORMA_OVENS}.`);
      return out;
    },
    open: {
      isOpen: trolleyInOven, keys: ["afterTrolleyKg", "afterGrossKg", "to"], required: ["afterGrossKg", "to"], title: "Trolleys in the Borma", action: "Weigh after",
      // File 18: wholes go to packing (6,118 of 6,622), pieces, reject and oil mostly to peeling.
      starts: (v) => ({ afterTrolleyKg: v.trolleyKg ?? "", to: v.material === "Wholes" ? "Packing" : "Peeling" }),
    },
  },
  // File 20's oven run: started when the oven is loaded, stopped when it is done. Its Source BIN and Bin No come from
  // the Lot; Running Hours is worked out.
  borma_run: {
    kind: "borma_run", sheet: "20. Borma Machine Monitoring", title: "Borma oven run", who: "floor",
    help: "One line for each Borma oven run: its pressure and its four heat cycles. Start it when the oven is loaded and press Stop when it is done.",
    fields: [
      { key: "bormaNo", label: "Borma no", type: "text", required: true, hint: `The next free one of the ${BORMA_OVENS} Borma ovens. Change it if needed.` },
      { key: "start", label: "Start", type: "time", required: true, hint: "Filled in with the time now." },
      { key: "stop", label: "Stop", type: "time", hint: "Leave it blank while the oven runs: press Stop on it when it is done." },
      { key: "pressureBar", label: "Pressure (bar)", type: "number", required: true, keep: true },
      ...[1, 2, 3, 4].flatMap((i): EntryField[] => [
        { key: `cycle${i}Temp`, label: `Cycle ${i} temperature (°C)`, type: "number", required: true, keep: true, detail: true },
        { key: `cycle${i}Hours`, label: `Cycle ${i} time (h)`, type: "number", required: true, keep: true, detail: true },
      ]),
    ],
    figures: (v) => {
      const h = ovenHours(v);
      return [
        { label: "Running hours", value: h === null ? (running(v) ? "Running" : "-") : `${fmt(h)} h` },
        { label: "Cycles add up to", value: `${fmt(cycleHours(v))} h` },
      ];
    },
    starts: ({ now, last, busy }) => ({
      bormaNo: nextCooker(last?.bormaNo, busy, BORMA_OVENS),
      start: clockTime(now),
      pressureBar: last?.pressureBar || String(BORMA_PRESSURE_BAR),
      ...Object.fromEntries(BORMA_CYCLES.flatMap((c, i) => [[`cycle${i + 1}Temp`, last?.[`cycle${i + 1}Temp`] || String(c.temp)], [`cycle${i + 1}Hours`, last?.[`cycle${i + 1}Hours`] || String(c.hours)]])),
    }),
    notes: (v, ctx) => {
      const out = ovenNotes(v);
      const n = (v.bormaNo ?? "").trim();
      if (n && (!/^\d+$/.test(n) || Number(n) < 1 || Number(n) > BORMA_OVENS)) out.push(`Borma no ${n}: the factory has ${BORMA_OVENS} Borma ovens, 1 to ${BORMA_OVENS}.`);
      if (n && ctx.busy?.includes(n)) out.push(`Borma ${n} is still running: stop that run first, or check the number.`);
      return out;
    },
    open: {
      isOpen: running, keys: ["stop"], required: ["stop"], title: "Borma ovens running", action: "Stop",
      starts: (_v, now) => ({ stop: clockTime(now) }),
      machine: { key: "bormaNo", count: BORMA_OVENS, word: "Borma" },
    },
  },
  // QC-8 on the client's Flow Chart, recorded in "14. Final Output Analysis Report" (Sampling Point "After Borma" on all
  // 262 rows, so it isn't asked). Its Shift is filled on 26 rows only and is left out. The chart's "No" sends the
  // trolleys back into the Borma.
  qc8: {
    kind: "qc8", sheet: "14. Final Output Analysis", title: "Quality after Borma", check: "QC-8", who: "qfs",
    decision: { ok: "OK", okHint: "The Lot's trolleys go on to packing or peeling.", no: "No · back to Borma", noHint: "The trolleys go into the Borma again and are sampled again.", noValue: "no" },
    help: "A 1,000 g sample of the kernels after the Borma, weighed into its parts.",
    fields: [
      { key: "sampleG", label: "Sample (g)", type: "number", required: true, keep: true },
      { key: "nutCount", label: "Nut count", type: "number" },
      { key: "moisture", label: "Moisture (%)", type: "number", required: true },
      ...QC8_PARTS.map(([key, label]): EntryField => ({ key, label, type: "number", required: key === "goodKernelsG" })),
    ],
    figures: (v) => {
      const f = qc8Figures(v);
      return [
        { label: "Good kernels %", value: pct(f.goodKernelsPct) },
        { label: "Pieces %", value: pct(f.piecesPct) },
        { label: "Scorched %", value: pct(f.scorchedPct) },
        { label: "Spotted %", value: pct(f.spottedPct) },
        { label: "Shrivelled / blemished %", value: pct(f.shrivelledPct) },
        { label: "Dessert %", value: pct(f.dessertPct) },
        { label: "Dirt / oil %", value: pct(f.dirtOilPct) },
        { label: "Rejection %", value: pct(f.rejectionPct) },
        { label: "Husk %", value: pct(f.huskPct) },
      ];
    },
    notes: (v) => {
      const out = qc8Notes(v);
      const m = num(v.moisture);
      if (m !== null && !Number.isNaN(m) && (m < QC8_MOISTURE_USUAL[0] || m > QC8_MOISTURE_USUAL[1])) out.push(`Moisture ${fmt(m)} %: after the Borma it is usually ${QC8_MOISTURE_USUAL[0]}–${QC8_MOISTURE_USUAL[1]} %.`);
      return out;
    },
  },
};

/** Recorded on a Lot only once it is shelled: the sorter and the Borma work on what shelling gave. */
export const AFTER_SHELLING: EntryKind[] = ["qc7_before", "qc7_after", "borma_trolley", "borma_run", "qc8"];

/** Recorded on a Lot only once QC-4 has passed it. */
export const AFTER_COOLING: EntryKind[] = ["line_run", "qc5_frequency", "qc5_capacity", "qty1", "qc6"];

export const isEntryKind = (v: unknown): v is EntryKind => typeof v === "string" && (ENTRY_KINDS as readonly string[]).includes(v);

export const sizeWord = (size: string | undefined): string => SILO_SIZES.find((s) => s.key === size)?.sheet ?? (size ?? "");

/** A field's value as a person reads it. */
export function entryFieldText(field: EntryField, value: string | undefined): string {
  if (!value) return "-";
  return field.type === "size" && SILO_SIZES.some((s) => s.key === value) ? siloLabel(value as SiloSize) : value;
}

/** A value from a form or a file → as stored: a size word read to its silo; everything else trimmed. */
export function normalizeEntryValues(kind: EntryKind, raw: Values): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of ENTRY_DEFS[kind].fields) {
    const t = (raw[f.key] ?? "").trim();
    if (!t) continue;
    out[f.key] = f.type === "size" ? (SILO_SIZES.some((s) => s.key === t) ? t : siloFromWord(t) ?? t) : t;
  }
  return out;
}

export interface EntryValues {
  date?: string;
  values?: Values;
  decision?: string;
}

/** What the form says is wrong, by field: its own key, or "date" / "decision". In the form's order. */
export type EntryProblems = Partial<Record<string, string>>;

/**
 * The form's checks, field by field, so each shows under its own box as it is typed (7 Dec 2026, user: "there is no
 * validation in this modal"). `sizes` limits a size field to the sizes this Lot actually cooked. Values are stored as typed;
 * a number is only checked to be one. A required value left blank is a problem too: the form keeps Save shut for it.
 */
export function entryFieldProblems(kind: EntryKind, v: EntryValues, sizes?: SiloSize[]): EntryProblems {
  const def = ENTRY_DEFS[kind];
  const out: EntryProblems = {};
  if (!(v.date ?? "").trim()) out.date = "A date is required.";
  const values = normalizeEntryValues(kind, v.values ?? {});
  for (const f of def.fields) {
    const t = values[f.key];
    const problem = ((): string | null => {
      if (!t) return f.required ? `Enter ${f.label.toLowerCase().replace(/ \(.*\)$/, "")}.` : null;
      if (f.type === "number") {
        const n = Number(t);
        if (!Number.isFinite(n) || n < 0) return `${f.label} must be a number, 0 or more.`;
      }
      if (f.type === "time" && !isTime(t)) return `${f.label} must be a time, as HH:MM.`;
      if (f.type === "line" && !SHELLING_LINES.includes(t)) return `${t} is not one of the 14 lines.`;
      if (f.type === "select" && !f.options!.includes(t)) return `${f.label} must be one of ${f.options!.join(", ")}.`;
      if (f.type === "size") {
        if (!SILO_SIZES.some((s) => s.key === t)) return `${t} is not one of the 9 sizes.`;
        if (sizes && kind !== "line_run" && kind !== "qc5_frequency" && kind !== "cooker_log" && !sizes.includes(t as SiloSize)) return `This Lot cooked no size ${siloLabel(t as SiloSize)}.`;
      }
      return null;
    })();
    if (problem) out[f.key] = problem;
  }
  // A cook takes time: the same Start and Stop is a slip (15 of the sheet's 7,539 loads), not a reading.
  if (kind === "cooker_log" && !out.stop && isTime(values.start) && isTime(values.stop) && values.start!.trim() === values.stop!.trim()) out.stop = "Stop can't be the same time as Start.";
  if (kind === "qc4" && !out.moisture && Number(values.moisture) > 20) out.moisture = "Moisture must be a number between 0 and 20.";
  if (def.decision && v.decision !== "ok" && v.decision !== def.decision.noValue) out.decision = `Choose ${def.decision.ok} or ${def.decision.no}.`;
  return out;
}

/** The first problem that keeps the record from being saved, or null: what the server says. */
export function entryError(kind: EntryKind, v: EntryValues, sizes?: SiloSize[]): string | null {
  return Object.values(entryFieldProblems(kind, v, sizes))[0] ?? null;
}

/** What a new line of this kind starts with (see EntryDef.starts); nothing for a kind without defaults. */
export const entryStarts = (kind: EntryKind, now: Date, last?: Values, busy?: string[]): Record<string, string> => ENTRY_DEFS[kind].starts?.({ now, last, busy }) ?? {};

/** What finishing an open line starts with (EntryDef.open.starts): the time now, the trolley weighed before. */
export const entryOpenStarts = (kind: EntryKind, values: Values, now: Date): Record<string, string> => ENTRY_DEFS[kind].open?.starts?.(values, now) ?? {};

/** The line as finishing leaves it: only the open keys change. */
export function finishedValues(kind: EntryKind, values: Values, finish: Values): Values {
  const keys = ENTRY_DEFS[kind].open?.keys ?? [];
  return { ...values, ...Object.fromEntries(keys.map((k) => [k, (finish[k] ?? "").trim()])) };
}

/** Why finishing an open line can't be saved, or null: the same checks as the form, on the keys it fills. */
export function entryFinishError(kind: EntryKind, date: string, values: Values, finish: Values): string | null {
  const open = ENTRY_DEFS[kind].open;
  if (!open) return "This line has nothing to finish.";
  const next = finishedValues(kind, values, finish);
  for (const k of open.required) {
    if (!(next[k] ?? "").trim()) return `Enter ${(ENTRY_DEFS[kind].fields.find((f) => f.key === k)?.label ?? k).toLowerCase().replace(/ \(.*\)$/, "")}.`;
  }
  const problems = entryFieldProblems(kind, { date, values: next });
  return open.keys.map((k) => problems[k]).find(Boolean) ?? null;
}

/** The machines (cooker nos, Borma nos) with a line of this kind still open: the next line goes to a free one. */
export function busyMachines(kind: EntryKind, entries: { kind: string; status?: string; values: Values }[]): string[] {
  const key = ENTRY_DEFS[kind].open?.machine?.key;
  if (!key) return [];
  return entries.filter((e) => e.kind === kind && isOpenEntry(e)).map((e) => (e.values[key] ?? "").trim()).filter(Boolean);
}

/** The soft alerts tied to one field (see EntryDef.fieldNotes), by field key. */
export const entryFieldNotes = (kind: EntryKind, values: Values): Record<string, string> => ENTRY_DEFS[kind].fieldNotes?.(values) ?? {};
/** What a change to `key` fills in besides (see EntryDef.follows). */
export const entryFollows = (kind: EntryKind, key: string, value: string, prev: Values): Record<string, string> => ENTRY_DEFS[kind].follows?.(key, value, prev) ?? {};
/** Every soft alert on a line, its field ones included: what a saved line carries. */
export const entryNotes = (kind: EntryKind, values: Values, ctx: EntryContext): string[] => [...(ENTRY_DEFS[kind].notes?.(values, ctx) ?? []), ...Object.values(entryFieldNotes(kind, values))];
export const entryFigures = (kind: EntryKind, values: Values): EntryFigure[] => ENTRY_DEFS[kind].figures?.(values) ?? [];
