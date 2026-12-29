/**
 * Production Phase 1, steps 1–2 (RCN Receipt, Moisture check): one load arriving on the production floor
 * from one bin of a batch, with its BTM slip, then checked for moisture. Source: the client's
 * "Phase 1 — Batch & Intake" document (Oct 2026). Weighing (steps 3–4) is in rcnWeighing.ts.
 */

import { numberProblem, type FieldProblem, type NumberRule } from "./fieldRules.js";
import { USUAL_RANGES as U } from "../data/fieldRanges.js";

/**
 * A load's intake is three teams side by side, none waiting for another (user, 30 Nov 2026): the warehouse records the load
 * and asks for its quality, the QFS Officer checks it, production weighs it. So a load has two statuses, each derived and
 * never stored: where its kg stand (this one) and where its quality stands (RcnQualityStatus). Intake and Calibration are
 * one stage (decision, Nov 2026: the 9 silos' kg per size are never known, only the total). There is no separate acceptance
 * (user, 1 Dec 2026: "we don't need this"). A load is weighed pallet by pallet; once its production bins' day-end weights are
 * saved (domain/dayEndWeights.ts) its net is out of its warehouse bin and in the production bin(s), "calibrated" here. A load
 * with its own final weight (before 1 Dec 2026, or from the tally sheet) is the same once that is saved, and in the silos.
 */
export type RcnReceiptStatus = "waiting_for_weighing" | "weighing" | "calibrated";

export const RCN_RECEIPT_STATUS_LABELS: Record<RcnReceiptStatus, string> = {
  waiting_for_weighing: "Waiting for weighing",
  weighing: "Weighing · day-end weights to come",
  calibrated: "Weighed · out of the warehouse",
};

/**
 * Where a load's quality stands. not_asked: the Warehouse Incharge hasn't asked the QFS Officer yet. asked: the QFS Officer
 * is asked (their check rejected counts as still asked: it is theirs to take again). pending_approval: their check waits for
 * the Warehouse Incharge. ok / on_hold: the newest approved check's result.
 */
export type RcnQualityStatus = "not_asked" | "asked" | "pending_approval" | "ok" | "on_hold";

export const RCN_QUALITY_STATUS_LABELS: Record<RcnQualityStatus, string> = {
  not_asked: "Not asked yet",
  asked: "Waiting for QFS",
  pending_approval: "Waiting for approval",
  ok: "OK",
  on_hold: "Failed · on hold",
};

/** Whose move the quality is, as the screens say it; null when nobody's. */
export const RCN_QUALITY_WAITS_ON: Record<RcnQualityStatus, string | null> = {
  not_asked: "Warehouse Incharge, to ask the QFS Officer",
  asked: "QFS Officer",
  pending_approval: "Warehouse Incharge, to approve",
  ok: null,
  on_hold: "Warehouse Incharge, to ask for a new check",
};

/** Whose move the kg are. */
export const RCN_STATUS_WAITS_ON: Record<RcnReceiptStatus, string | null> = {
  waiting_for_weighing: "Production, to weigh",
  weighing: "Production, to save the day-end weights",
  calibrated: null,
};

/** "OK → the load is fine; Hold → too wet, checked again later." Neither holds back the weighing (user, 30 Nov 2026). */
export type MoistureDecision = "ok" | "hold";

export const MOISTURE_DECISION_LABELS: Record<MoistureDecision, string> = { ok: "OK", hold: "Fail · hold for re-check" };

/** A QFS Officer's check waits for the Warehouse Incharge; an Admin's own entry is approved as it is saved. */
export type MoistureCheckStatus = "submitted" | "approved" | "rejected";

/** Where the kg stand: a pallet weighed is Weighing; its day-end weights (or its own final weight) saved, Calibrated. */
export function rcnReceiptStatus(weighing: { pallets: number; finalised: boolean }): RcnReceiptStatus {
  if (weighing.finalised) return "calibrated";
  return weighing.pallets > 0 ? "weighing" : "waiting_for_weighing";
}

/**
 * Where the quality stands, from the load's checks (oldest first) and whether the QFS Officer is asked right now. A check
 * waiting for approval wins (the screen says who is next); then a live ask; then the newest approved check. A rejected
 * check changes nothing.
 */
export function rcnQualityStatus(checks: { status: MoistureCheckStatus; decision: MoistureDecision }[], asked: boolean): RcnQualityStatus {
  if (checks.some((c) => c.status === "submitted")) return "pending_approval";
  if (asked) return "asked";
  const approved = checks.filter((c) => c.status === "approved").at(-1);
  if (!approved) return "not_asked";
  return approved.decision === "ok" ? "ok" : "on_hold";
}

/** Why the Warehouse Incharge can't ask the QFS Officer for a check now, or null. One ask, or one check, at a time. */
export function askQualityProblem(quality: RcnQualityStatus): string | null {
  if (quality === "asked") return "The QFS Officer is already asked for this load's quality check.";
  if (quality === "pending_approval") return "A quality check of this load is waiting for your approval.";
  return null;
}

/**
 * Why a quality check can't be sent now, or null. The QFS Officer checks a load the Warehouse Incharge asked for (user, 30 Nov
 * 2026: "the warehouse team will initiate the quality check"); an Admin may enter one directly. Either way, a check already
 * waiting for approval holds back a second, which would race it.
 */
export function moistureCheckRefusal(quality: RcnQualityStatus, byQfs: boolean): string | null {
  if (quality === "pending_approval") return "A quality check of this load is already waiting for approval.";
  if (byQfs && quality !== "asked") return "The Warehouse Incharge hasn't asked for a quality check of this load.";
  return null;
}

/** The load's intake is over: its net is known and out of the warehouse bin. */
export const isIntakeDone = (status: RcnReceiptStatus): boolean => status === "calibrated";

/** The cut-test parts, as in the client's "2. Input RCN Quality report" columns. */
export const CUT_TEST_GRAMS = [
  ["gkG", "Good kernel"],
  ["spotG", "Spotted"],
  ["immatureG", "Immature"],
  ["oilG", "Oil"],
  ["rejectionG", "Rejection"],
  ["voidsG", "Voids"],
  ["shellG", "Shell"],
  ["fruitWasteG", "Fruit waste"],
] as const;

export type CutTestGram = (typeof CUT_TEST_GRAMS)[number][0];

/**
 * What the form starts with (the doc: "cuts 1 kg of nuts open"; the client's sheet has 1000 on every row). Only a start: the
 * QFS Officer types the sample they cut (user, 29 Dec 2026), and every rule and figure below follows that weight.
 */
export const DEFAULT_SAMPLE_G = "1000";

type GramValues = Partial<Record<CutTestGram | "sampleG", string>>;

const num = (v: string | undefined): number | null => {
  const t = (v ?? "").trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};

/**
 * The production quality sheet's own factor: its KOR column is `SUM(GK, Immature×0.5, Spot×0.5)*(80*2.2046/1000)`
 * on all 113 rows. Procurement's sheets use the rounded 0.17637 (receiptMath.KOR_FACTOR); each side keeps
 * its own sheet's number, so production's KOR matches the client's file to the last decimal.
 */
export const PRODUCTION_KOR_FACTOR = (80 * 2.2046) / 1000;

/**
 * What turns grams into the sheet's lbs figures for this sample. The sheet's factor is per 1,000 g and all its samples are, so
 * a 500 g sample's grams count double. No sample given counts as 1,000 g; null for one that isn't a weight.
 */
function lbsPerGram(v: GramValues): number | null {
  const sample = num(v.sampleG) ?? Number(DEFAULT_SAMPLE_G);
  return sample > 0 ? PRODUCTION_KOR_FACTOR * (Number(DEFAULT_SAMPLE_G) / sample) : null;
}

/**
 * KOR from the cut test. Null until good kernel, spotted and immature are all there: the cut test is
 * optional, and KOR is never typed. Real check: BTM 1001 (GK 230, spot 12, immature 13) → 42.76924.
 */
export function moistureKor(v: GramValues): number | null {
  const [gk, spot, imm] = [num(v.gkG), num(v.spotG), num(v.immatureG)];
  if (gk === null || spot === null || imm === null || [gk, spot, imm].some(Number.isNaN)) return null;
  const factor = lbsPerGram(v);
  return factor === null ? null : (gk + 0.5 * (spot + imm)) * factor;
}

/**
 * The cut test's parts against the sample they were cut from (user, 29 Dec 2026): the eight parts are the whole sample, so
 * they add up to it — exactly 1,000 g on all 113 rows of the client's "2. Input RCN Quality report". Null until a part is
 * typed, or while the sample or a part isn't a number. A mismatch only warns: a small loss in cutting is real.
 */
export interface CutTestSum {
  totalG: number;
  sampleG: number;
  /** Every part is typed: what is missing isn't just still to enter. */
  complete: boolean;
  /** Why it needs a look, or null when the parts add up to the sample. */
  warning: string | null;
}

export function cutTestSum(v: GramValues): CutTestSum | null {
  const parts = CUT_TEST_GRAMS.map(([k]) => num(v[k]));
  const typed = parts.filter((x): x is number => x !== null);
  const sampleG = num(v.sampleG);
  if (!typed.length || sampleG === null || !(sampleG > 0) || typed.some(Number.isNaN)) return null;
  const round = (n: number) => Math.round(n * 100) / 100;
  const totalG = round(typed.reduce((a, b) => a + b, 0));
  const gap = round(totalG - sampleG);
  const g = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} g`;
  return {
    totalG, sampleG, complete: typed.length === parts.length,
    warning: gap === 0 ? null : `The parts add up to ${g(totalG)}, ${g(Math.abs(gap))} ${gap > 0 ? "more" : "less"} than the ${g(sampleG)} sample. Please check.`,
  };
}

/**
 * The rest of the client's "2. Input RCN Quality report" formula columns, with its own factor (80 kg × 2.2046 lb, per
 * 1000 g) and its own sums: SHOT = GK + Spot + Immature; FOT = GK + Spot + Immature + Oil + Rejection; Fruit Waste % of
 * the sample; GK-Yield and Total Yield as a share of the sample. Real check, BTM 1001 (GK 230, spot 12, immature 13,
 * oil 5, rejection 32, fruit waste 19, sample 1000): SHOT 44.97384, FOT 51.499456, Fruit Waste 1.9 %, GK-Yield 25.5 %,
 * Total Yield 29.2 %. A figure is null until every part it needs is there.
 */
export interface QualityFigures {
  kor: number | null;
  shot: number | null;
  fot: number | null;
  fruitWastePct: number | null;
  gkYieldPct: number | null;
  totalYieldPct: number | null;
}

export function qualityFigures(v: GramValues): QualityFigures {
  const n = (k: CutTestGram | "sampleG") => {
    const x = num(v[k]);
    return x === null || Number.isNaN(x) ? null : x;
  };
  const sum = (...xs: (number | null)[]) => (xs.some((x) => x === null) ? null : (xs as number[]).reduce((a, b) => a + b, 0));
  const sample = n("sampleG");
  const kernels = sum(n("gkG"), n("spotG"), n("immatureG"));
  const total = sum(kernels, n("oilG"), n("rejectionG"));
  const fw = n("fruitWasteG");
  const factor = lbsPerGram(v);
  const lbs = (x: number | null) => (x === null || factor === null ? null : x * factor);
  const share = (x: number | null) => (x === null || !sample ? null : (x / sample) * 100);
  return {
    kor: moistureKor(v),
    shot: lbs(kernels),
    fot: lbs(total),
    fruitWastePct: share(fw),
    gkYieldPct: share(kernels),
    totalYieldPct: share(total),
  };
}

/** A crop year as the client writes it: four digits ("2026"). Blank is allowed — it is filled in later. */
export function cropYearError(v: string | undefined): string | null {
  const t = (v ?? "").trim();
  if (t === "") return null;
  return /^\d{4}$/.test(t) && Number(t) >= 2000 && Number(t) <= 2100 ? null : `Crop year "${t}" should be a year, like 2026.`;
}

const hard = (message: string): FieldProblem => ({ message, soft: false });
const soft = (message: string): FieldProblem => ({ message, soft: true });

/**
 * The BTM number off the slip. The client's sheets have only numbers (109, 1001): anything else is a warning, letters and
 * digits with - or / still save (a slip may carry a prefix); other characters are a typing slip.
 */
export function btmNoProblem(v: string | undefined): FieldProblem | undefined {
  const t = (v ?? "").trim();
  if (!t) return hard("Enter the BTM number from the slip.");
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9/-]{0,18}[A-Za-z0-9])?$/.test(t)) return hard("Letters, numbers, - and / only (up to 20).");
  return /^\d+$/.test(t) ? undefined : soft("BTM numbers on the slips are numbers only, like 112. Please check.");
}

/**
 * The load's date: required, and never in the future (user, 2 Dec 2026: "user can't select for future"). It decides which
 * day-end weights the load's pallets belong to (domain/dayEndWeights.ts), so a load dated ahead would sit in a day that hasn't
 * come. `today` is the caller's day; the server allows one day more, for a clock in another time zone (rcnFutureLimit).
 */
export function rcnDateProblem(date: string | undefined, today: string): FieldProblem | undefined {
  const d = (date ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return hard("Enter the date.");
  return d > today ? hard("A load can't be dated in the future.") : undefined;
}

/**
 * The latest date the server takes for a load: its own today plus one day, so a screen whose clock is already on tomorrow
 * (another time zone) is never refused for a date its own calendar allowed. The screen itself stops at its own today.
 */
export function rcnFutureLimit(today: string): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** The crop year against the load's date: a crop year far from the day the load came is pointed out. */
export function cropYearProblem(cropYear: string | undefined, date: string | undefined): FieldProblem | undefined {
  const problem = cropYearError(cropYear);
  if (problem) return hard(problem);
  const t = (cropYear ?? "").trim();
  const year = Number((date ?? "").slice(0, 4));
  return t && year && Math.abs(Number(t) - year) > 1 ? soft(`Crop year ${t} is far from the load's date (${year}). Please check.`) : undefined;
}

export interface MoistureFormValues extends GramValues {
  moisture?: string;
  nutCount?: string;
  decision?: string;
}

export type MoistureField = "moisture" | "nutCount" | "sampleG" | CutTestGram | "decision";

/**
 * Where a load's quality is checked (4 Dec 2026, user): at intake, when production takes it (the client's "2. Input RCN Quality
 * report"), and at issue, when the warehouse gives it (the quality columns of its "Factory Warehouse RCN Transfer to Production
 * Report"). The two sheets' readings differ on all 104 BTMs both have, so they are two checks, each asked for, taken by the
 * QFS Officer and approved on its own. The issue check is built before the client confirms it (remove it if they say no).
 */
export const RCN_CHECK_POINTS = ["intake", "issue"] as const;
export type RcnCheckPoint = (typeof RCN_CHECK_POINTS)[number];
export const isRcnCheckPoint = (p: unknown): p is RcnCheckPoint => RCN_CHECK_POINTS.includes(p as RcnCheckPoint);
export const RCN_CHECK_POINT_LABELS: Record<RcnCheckPoint, string> = { intake: "Quality check at intake", issue: "Quality check at issue" };

/** A load's checks, quality and live ask at one point, as its view carries them (intake: the fields it always had). */
export function qualityAt<C, A>(
  r: { moistureChecks: C[]; quality: RcnQualityStatus; qualityRequest: A; issueChecks: C[]; issueQuality: RcnQualityStatus; issueQualityRequest: A },
  point: RcnCheckPoint,
): { checks: C[]; quality: RcnQualityStatus; request: A } {
  return point === "issue"
    ? { checks: r.issueChecks, quality: r.issueQuality, request: r.issueQualityRequest }
    : { checks: r.moistureChecks, quality: r.quality, request: r.qualityRequest };
}

/**
 * The quality check's numbers. Hard limits are only what can't be: over 100 % moisture, part of a nut, a part heavier than
 * its sample. The gram rules here are for a 1,000 g sample, as the sheets' are; gramRuleFor turns them into the typed sample's.
 * The usual range of each is its own sheet's (data/fieldRanges.ts): at intake the "2. Input RCN Quality
 * report" (113 loads), at issue the transfer-to-production report (124 loads, which has no fruit waste: the intake range
 * stands). Outside it only warns (Nov 2026: "all values can be saved, just warn the user").
 */
type NumberField = Exclude<MoistureField, "decision" | "sampleG">;
const gramRule = (usual: NumberRule["usual"]): NumberRule => ({ min: 0, max: 1000, unit: "g", usual });
export const MOISTURE_NUMBER_RULES: Record<RcnCheckPoint, Record<NumberField, NumberRule>> = {
  intake: {
    moisture: { min: 0, max: 100, unit: "%", usual: U.intakeMoisture },
    nutCount: { integer: true, positive: true, unit: "nuts per kg", usual: U.intakeNutCount },
    gkG: gramRule(U.intakeGkG), spotG: gramRule(U.intakeSpotG), immatureG: gramRule(U.intakeImmatureG), oilG: gramRule(U.intakeOilG),
    rejectionG: gramRule(U.intakeRejectionG), voidsG: gramRule(U.intakeVoidsG), shellG: gramRule(U.intakeShellG), fruitWasteG: gramRule(U.intakeFruitWasteG),
  },
  issue: {
    moisture: { min: 0, max: 100, unit: "%", usual: U.issueMoisture },
    nutCount: { integer: true, positive: true, unit: "nuts per kg", usual: U.issueNutCount },
    gkG: gramRule(U.issueGkG), spotG: gramRule(U.issueSpotG), immatureG: gramRule(U.issueImmatureG), oilG: gramRule(U.issueOilG),
    rejectionG: gramRule(U.issueRejectionG), voidsG: gramRule(U.issueVoidsG), shellG: gramRule(U.issueShellG), fruitWasteG: gramRule(U.intakeFruitWasteG),
  },
};

/** A gram rule for the sample typed: no part heavier than it, and the usual range at the same share of it. */
function gramRuleFor(rule: NumberRule, sampleG: number): NumberRule {
  const share = sampleG / Number(DEFAULT_SAMPLE_G);
  const at = (n: number) => Math.round(n * share * 100) / 100;
  return { ...rule, max: sampleG, ...(rule.usual ? { usual: { ...rule.usual, min: at(rule.usual.min), max: at(rule.usual.max) } } : {}) };
}
const isGram = (k: string): k is CutTestGram => CUT_TEST_GRAMS.some(([g]) => g === k);

const MOISTURE_NAMES: Record<MoistureField, string> = {
  moisture: "Moisture", nutCount: "Nut count", sampleG: "Sample weight", decision: "Result",
  ...(Object.fromEntries(CUT_TEST_GRAMS.map(([k, label]) => [k, label])) as Record<CutTestGram, string>),
};

/**
 * What is wrong with each value of a quality check, by field: hard (never saved) or soft (a warning). Moisture, nut count and
 * the result are required; the cut test is optional, but grams need the sample they were cut from.
 */
export function moistureCheckProblems(v: MoistureFormValues, point: RcnCheckPoint = "intake"): Partial<Record<MoistureField, FieldProblem>> {
  const out: Partial<Record<MoistureField, FieldProblem>> = {};
  const typedSample = num(v.sampleG);
  const sampleOf = typedSample !== null && typedSample > 0 ? typedSample : Number(DEFAULT_SAMPLE_G);
  for (const [key, rule] of Object.entries(MOISTURE_NUMBER_RULES[point]) as [NumberField, NumberRule][]) {
    const raw = (v[key] ?? "").trim();
    if (!raw) {
      if (key === "moisture" || key === "nutCount") out[key] = hard(`Enter the ${MOISTURE_NAMES[key].toLowerCase()}.`);
      continue;
    }
    if (raw.startsWith("-")) { out[key] = hard(`${MOISTURE_NAMES[key]} can't be negative.`); continue; }
    const p = numberProblem(isGram(key) ? gramRuleFor(rule, sampleOf) : rule, raw, MOISTURE_NAMES[key]);
    if (p) out[key] = p;
  }
  const anyGrams = CUT_TEST_GRAMS.some(([k]) => (v[k] ?? "").trim() !== "");
  const sample = (v.sampleG ?? "").trim();
  if (!sample) {
    if (anyGrams) out.sampleG = hard("Enter the sample weight the grams were cut from.");
  } else {
    const p = numberProblem({ positive: true, unit: "g" }, sample, "Sample weight");
    if (p) out.sampleG = p;
  }
  if (v.decision !== "ok" && v.decision !== "hold") out.decision = hard("Choose OK or Fail.");
  return out;
}

/** The first problem that keeps a quality check from being saved, or null. Values are kept exactly as typed. */
export function moistureCheckError(v: MoistureFormValues, point: RcnCheckPoint = "intake"): string | null {
  return Object.values(moistureCheckProblems(v, point)).find((p) => p && !p.soft)?.message ?? null;
}

const sameBtm = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

/**
 * The receipts already recorded with this BTM from this bin. The doc makes this a warning, not a refusal:
 * the client's own file has real repeats (BTM 120 has two rows from BIN-03B), so a second one can be genuine.
 */
export function sameBtmAndBin<T extends { btmNo: string; binCode: string }>(existing: T[], btmNo: string, binCode: string): T[] {
  return existing.filter((r) => r.binCode === binCode && sameBtm(r.btmNo, btmNo));
}

/**
 * The parts of one load on the production floor, as the client's sheets record them: "1. RCN Receipts" (the load and its BTM
 * slip), "2. Input RCN Quality report" (moisture and cut test), "19. RCN Receipts Tally Sheet" (each pallet on the scale, then
 * empty pallets, dust and voids, now the production bin's day-end weights).
 */
export type RcnStageId = "receipt" | "moisture" | "pallets" | "final_weight";

/** done · waiting (on another team: asked, or for approval) · todo. Every part can be worked on at any time. */
export type RcnStageState = "done" | "waiting" | "todo";

/** In the order the floor works them (user, 29 Dec 2026): the load, its weighing, then its quality. None waits for another. */
export const RCN_STAGES: { id: RcnStageId; label: string; hint: string }[] = [
  { id: "receipt", label: "RCN receipt", hint: "The load and the BTM slip that came with it." },
  { id: "pallets", label: "Pallet weighing", hint: "Each pallet on the scale: gross weight, bags and its production bin." },
  { id: "final_weight", label: "Day-end weights", hint: "The day's empty pallets, dust and voids for each production bin. Saved, the net leaves the source bin and is in the production bin." },
  { id: "moisture", label: "Quality check", hint: "Asked by the warehouse, taken by the QFS Officer, approved by the Warehouse Incharge." },
];

/**
 * Each part of a load stands on its own (user, 30 Nov 2026: "all the steps in intake is async"), so each is done by what it
 * holds: an OK quality check approved, a pallet weighed, its day-end weights saved (`closed`). A quality check asked for or
 * waiting for approval is "waiting". Nothing is locked by another part.
 */
export function rcnReceiptStages(r: {
  quality: RcnQualityStatus;
  pallets: unknown[];
  closed: boolean;
}): Record<RcnStageId, RcnStageState> {
  const done: Record<RcnStageId, boolean> = {
    receipt: true,
    moisture: r.quality === "ok",
    pallets: r.pallets.length > 0,
    final_weight: r.closed,
  };
  const waiting = r.quality === "asked" || r.quality === "pending_approval";
  return Object.fromEntries(RCN_STAGES.map((s) => [s.id, done[s.id] ? "done" : s.id === "moisture" && waiting ? "waiting" : "todo"])) as Record<RcnStageId, RcnStageState>;
}
