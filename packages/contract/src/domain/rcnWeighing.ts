/**
 * Production Phase 1, steps 3–4 (Weigh pallets, Final weight), from the client's "RCN Receipts Tally Sheet"
 * (docs/Production/19.RCN Receipts Tally Sheet.xlsx, form ANGR-PG-FRM-025). Its "Online" sheet is one row per
 * pallet of a BTM (gross kg, no. of bags, factory bin); its "Print" form closes the load with the empty
 * pallets' weight, dust and voids. Every total here is calculated from those, never stored.
 */

/**
 * The sheet's own bags-weight formula on every row: `=J*0.65` (one jute bag = 0.65 kg). Production types the total of the
 * day's jute bags at day end (user, 29 Dec 2026), and no weight per pallet; this only counts for an uploaded pallet with none.
 */
export const JUTE_BAG_KG = 0.65;

import { numberProblem, type FieldProblem, type NumberRule } from "./fieldRules.js";
import { USUAL_RANGES as U } from "../data/fieldRanges.js";

const num = (v: string | undefined): number | null => {
  const t = (v ?? "").trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};


/** Kg to 2 decimals, so summed floats (the sheet's own pivot shows 98009.69999999998) read as the scale did. */
const kg2 = (n: number) => Math.round(n * 100) / 100;

export interface PalletValues {
  grossKg?: string;
  bags?: string;
  /** The bags' weight, from the client's tally sheet ("Bags Weight (kg's)"). Not asked on screen: it is the day end's (29 Dec 2026). */
  bagsKg?: string;
  /**
   * The production bin the pallet goes into: the tally sheet's "Bin No" (ANA-03B), its print form's "Factory BIN No". Per
   * pallet, not per load: in the sheet one BTM from BIN-16 went to both ANA-16 and ANA-03B (BTM 121). The load's own bin
   * (BIN-03B) is its source bin.
   */
  factoryBin?: string;
}

const hard = (message: string): FieldProblem => ({ message, soft: false });
const soft = (message: string): FieldProblem => ({ message, soft: true });

/**
 * The numbers on the scale. Hard limits are only what can't be: a weight of 0 or less, part of a bag. The usual range of each
 * is the client's tally sheet's own (data/fieldRanges.ts: 2,960 pallets, 775 empty-pallet weighings); outside it only warns.
 */
export const WEIGHING_NUMBER_RULES = {
  grossKg: { positive: true, unit: "kg", usual: U.palletGrossKg },
  bags: { integer: true, positive: true, unit: "bags", usual: U.palletBags },
  // No usual range: the sheet never typed it (every row is its =J*0.65), so there are no real readings to take one from.
  bagsKg: { positive: true, unit: "kg" },
  emptyPalletKg: { positive: true, unit: "kg", usual: U.emptyPalletKg },
  emptyPalletCount: { integer: true, positive: true, unit: "pallets" },
  // No usual range: the sheet has dust and voids for 24 loads only (BTM 109–130), too few to say what is usual. The final
  // weight's own check still points out dust and voids heavier than the net.
  dustKg: { min: 0, unit: "kg" },
  voidsKg: { min: 0, unit: "kg" },
} satisfies Record<string, NumberRule>;

/**
 * Kg per bag a pallet usually shows (gross ÷ bags, the pallet's own weight included): 9 of the tally sheet's 2,960 pallets
 * fall outside 65–95 kg, the middle half sits at 74–79. Outside it, the weight or the bag count is most likely a slip.
 */
export const PALLET_KG_PER_BAG = { min: 65, max: 95 } as const;

/** A production bin as the sheets write it (ANA-03B, ANA-10): letters and digits, with - or / between them. Stored in capitals. */
const BIN_NAME = /^[A-Z0-9](?:[A-Z0-9/-]{0,18}[A-Z0-9])?$/;

/** A typed number, or what is wrong with it; `required` makes a blank a hard problem. */
function weighingNumber(rule: NumberRule, raw: string | undefined, name: string, required: boolean): FieldProblem | undefined {
  const t = (raw ?? "").trim();
  if (!t) return required ? hard(`Enter the ${name.toLowerCase()}.`) : undefined;
  if (t.startsWith("-")) return hard(`${name} can't be negative.`);
  return numberProblem(rule, t, name);
}

export type PalletField = keyof PalletValues;

/** One pallet row's problems, by field: hard ones keep it from saving, soft ones warn. */
export function palletProblems(v: PalletValues): Partial<Record<PalletField, FieldProblem>> {
  const out: Partial<Record<PalletField, FieldProblem>> = {};
  const gross = weighingNumber(WEIGHING_NUMBER_RULES.grossKg, v.grossKg, "Gross weight", true);
  const bags = weighingNumber(WEIGHING_NUMBER_RULES.bags, v.bags, "Number of bags", true);
  const bagsKg = weighingNumber(WEIGHING_NUMBER_RULES.bagsKg, v.bagsKg, "Total bags weight", false);
  if (gross) out.grossKg = gross;
  if (bags) out.bags = bags;
  if (bagsKg) out.bagsKg = bagsKg;
  // The bags can't weigh as much as everything on the scale: most likely the gross weight typed in the wrong box.
  else if (!gross && (v.bagsKg ?? "").trim() && Number(v.bagsKg) >= Number(v.grossKg)) out.bagsKg = soft("The bags weigh as much as the whole pallet. Please check the bags' weight and the gross weight.");
  const bin = (v.factoryBin ?? "").trim().toUpperCase();
  if (!bin) out.factoryBin = hard("Enter the production bin the pallet goes into.");
  else if (!BIN_NAME.test(bin)) out.factoryBin = hard("Letters, numbers, - and / only (up to 20), like ANA-10.");
  // Weight against bags, when both are numbers that can be right (unusual is fine) and the weight has nothing else to say.
  if (!gross && (!bags || bags.soft)) {
    const perBag = Number(v.grossKg) / Number(v.bags);
    if (perBag < PALLET_KG_PER_BAG.min || perBag > PALLET_KG_PER_BAG.max) {
      out.grossKg = soft(`That makes ${Math.round(perBag * 10) / 10} kg in each bag; a pallet usually shows ${PALLET_KG_PER_BAG.min}–${PALLET_KG_PER_BAG.max} kg a bag. Please check the weight and the bags.`);
    }
  }
  return out;
}

/** One pallet row's first problem that keeps it from saving, or null. Values are kept exactly as typed. */
export function palletError(v: PalletValues): string | null {
  return Object.values(palletProblems(v)).find((p) => p && !p.soft)?.message ?? null;
}

/**
 * One weighing of empty pallets. The Print form's "Empty pallets weight (kg) / NO of pallets" table: pallets
 * are weighed in stacks (BTM 130's 3,159.2 kg is ten weighings, 374.3 + 211.2 + …). The Online sheet keeps
 * no count, so the count is optional.
 */
export interface EmptyPalletStackValues {
  weightKg?: string;
  count?: string;
}

export interface FinalWeightValues {
  emptyPallets?: EmptyPalletStackValues[];
  /** Optional: the sheet has dust and voids for BTM 109–130, none after. Blank is "not recorded", not 0. */
  dustKg?: string;
  voidsKg?: string;
  /** All the jute bags' weight, typed at day end (user, 29 Dec 2026). Blank only on older day-ends and the tally sheet's loads: the pallets' own added up. */
  bagsKg?: string;
}

/**
 * The Final weight form's problems: `stacks[i]` per empty-pallet weighing, dust and voids, and `form` for the step itself
 * (a pallet weighed first, an empty-pallet weight given, figures that can't add up).
 */
export interface FinalWeightProblems {
  stacks: { weightKg?: FieldProblem; count?: FieldProblem }[];
  dustKg?: FieldProblem;
  voidsKg?: FieldProblem;
  bagsKg?: FieldProblem;
  /** Day end only: the empty pallets' total against how many pallets there were. */
  palletsKg?: FieldProblem;
  form?: FieldProblem;
}

/**
 * The total jute bags' weight of a day-end. Required: no pallet has one of its own any more, so without it the net would be a
 * guess. The usual weight is the client's own average empty bag (data/fieldRanges.ts issueAvgBagKg) times the day's bags:
 * outside it only warns, most likely one bag's weight typed for all of them.
 */
function dayEndBagsProblem(raw: string | undefined, bags: number): FieldProblem | undefined {
  const problem = weighingNumber(WEIGHING_NUMBER_RULES.bagsKg, raw, "Total jute bags weight", true);
  if (problem || !bags) return problem;
  const [min, max] = [Math.floor(bags * U.issueAvgBagKg.min), Math.ceil(bags * U.issueAvgBagKg.max)];
  const fmt = (n: number) => n.toLocaleString("en-US");
  const kg = Number(raw);
  return kg < min || kg > max ? soft(`${fmt(bags)} empty bag${bags === 1 ? " usually weighs" : "s usually weigh"} ${fmt(min)}–${fmt(max)} kg together. Please check.`) : undefined;
}

/**
 * The total of the empty pallets at day end, typed as one figure or as several weighings, against the client's own average
 * pallet (data/fieldRanges.ts issueAvgPalletKg; the tally sheet's 44 BTMs come to 70–77.5 kg a pallet). Only warns.
 */
function dayEndPalletsProblem(kg: number, pallets: number): FieldProblem | undefined {
  if (kg <= 0 || !pallets) return undefined;
  const [min, max] = [Math.floor(pallets * U.issueAvgPalletKg.min), Math.ceil(pallets * U.issueAvgPalletKg.max)];
  const fmt = (n: number) => n.toLocaleString("en-US");
  return kg < min || kg > max ? soft(`${fmt(pallets)} empty pallet${pallets === 1 ? " usually weighs" : "s usually weigh"} ${fmt(min)}–${fmt(max)} kg${pallets === 1 ? "" : " together"}. Please check.`) : undefined;
}

export function finalWeightProblems(
  v: FinalWeightValues,
  pallets: { grossKg: string; bags: string; bagsKg?: string | null }[],
  /** `dayEnd`: a production bin's day-end weights, which must have the jute bags' weight; an uploaded load's are its pallets'. */
  opts: { dayEnd?: boolean } = {},
): FinalWeightProblems {
  const typed = (s: EmptyPalletStackValues) => (s.weightKg ?? "").trim() !== "" || (s.count ?? "").trim() !== "";
  const stacks = (v.emptyPallets ?? []).map((s) => typed(s) ? {
    // At day end one figure may be all the pallets together, so one weighing's usual range says nothing: the total is judged.
    weightKg: weighingNumber(opts.dayEnd ? { ...WEIGHING_NUMBER_RULES.emptyPalletKg, usual: undefined } : WEIGHING_NUMBER_RULES.emptyPalletKg, s.weightKg, "Empty pallet weight", true),
    count: weighingNumber(WEIGHING_NUMBER_RULES.emptyPalletCount, s.count, "Number of pallets", false),
  } : {});
  const out: FinalWeightProblems = {
    stacks,
    dustKg: weighingNumber(WEIGHING_NUMBER_RULES.dustKg, v.dustKg, "Dust", false),
    voidsKg: weighingNumber(WEIGHING_NUMBER_RULES.voidsKg, v.voidsKg, "Voids", false),
    bagsKg: opts.dayEnd
      ? dayEndBagsProblem(v.bagsKg, weighingTotals(pallets).bags)
      : weighingNumber(WEIGHING_NUMBER_RULES.bagsKg, v.bagsKg, "Jute bags weight", false),
  };
  if (opts.dayEnd && !stacks.some((s) => s.weightKg)) {
    out.palletsKg = dayEndPalletsProblem(weighingTotals([], { emptyPallets: (v.emptyPallets ?? []).map((s) => ({ weightKg: s.weightKg ?? "" })) }).palletKg, pallets.length);
  }
  if (pallets.length === 0) out.form = hard("Weigh at least one pallet before the final weight.");
  // Every load in the sheet has a pallet weight, so the net is never left including the pallets.
  else if (!(v.emptyPallets ?? []).some(typed)) out.form = hard("Enter the empty pallets' weight.");
  else {
    const anyHard = [out.dustKg, out.voidsKg, out.bagsKg, ...stacks.flatMap((s) => [s.weightKg, s.count])].some((p) => p && !p.soft);
    if (!anyHard) {
      const t = weighingTotals(pallets, { emptyPallets: (v.emptyPallets ?? []).map((s) => ({ weightKg: s.weightKg ?? "" })), dustKg: v.dustKg, voidsKg: v.voidsKg, bagsKg: v.bagsKg });
      if (t.netKg <= 0) out.form = soft(`The empty pallets and bags (${(t.palletKg + t.bagsKg).toLocaleString("en-US")} kg) weigh as much as the whole gross weight. Please check.`);
      else if (t.toSilosKg < 0) out.form = soft(`Dust and voids (${(t.dustKg + t.voidsKg).toLocaleString("en-US")} kg) are more than the net weight received. Please check.`);
    }
  }
  return out;
}

/** The Final weight form's first problem that keeps it from saving, or null. */
export function finalWeightError(v: FinalWeightValues, pallets: { grossKg: string; bags: string; bagsKg?: string | null }[], opts: { dayEnd?: boolean } = {}): string | null {
  const p = finalWeightProblems(v, pallets, opts);
  return [p.form, p.dustKg, p.voidsKg, p.bagsKg, ...p.stacks.flatMap((s) => [s.weightKg, s.count])].find((x) => x && !x.soft)?.message ?? null;
}

export interface WeighingTotals {
  pallets: number;
  bags: number;
  grossKg: number;
  /** The jute bags' weight typed at day end, else each pallet's as typed (palletBagsKg), summed. */
  bagsKg: number;
  /** The empty pallets' weight, summed over the stacks. */
  palletKg: number;
  /** "Total Net Weight Received" = gross − bags − pallets (the sheet's `=I-K-L`). */
  netKg: number;
  dustKg: number;
  voidsKg: number;
  /** "Net Weight Transferred to Silos" = net − dust − voids (the sheet's `=R10-R11-R12`). */
  toSilosKg: number;
}

/**
 * The Print form's summary box. Works on a load still being weighed too (no empty pallets yet → palletKg 0),
 * so the screen can show a running total. Real check: BTM 130 → net 98,009.7 kg, as the client's pivot.
 */
/** A pallet's bags' weight: its own where it has one (the tally sheet's, or typed before 29 Dec 2026), else the sheet's bags × 0.65. */
export function palletBagsKg(p: { bags: string; bagsKg?: string | null }): number {
  const typed = num(p.bagsKg ?? undefined);
  return typed !== null && !Number.isNaN(typed) ? typed : (num(p.bags) || 0) * JUTE_BAG_KG;
}

export function weighingTotals(
  pallets: { grossKg: string; bags: string; bagsKg?: string | null }[],
  final: { emptyPallets: { weightKg: string }[]; dustKg?: string; voidsKg?: string; bagsKg?: string } = { emptyPallets: [] },
): WeighingTotals {
  const sum = (xs: (string | undefined)[]) => xs.reduce((n, x) => n + (num(x) || 0), 0);
  const bags = sum(pallets.map((p) => p.bags));
  const grossKg = kg2(sum(pallets.map((p) => p.grossKg)));
  const bagsKg = kg2(num(final.bagsKg) || pallets.reduce((n, p) => n + palletBagsKg(p), 0));
  const palletKg = kg2(sum(final.emptyPallets.map((s) => s.weightKg)));
  const netKg = kg2(grossKg - bagsKg - palletKg);
  const dustKg = kg2(num(final.dustKg) || 0);
  const voidsKg = kg2(num(final.voidsKg) || 0);
  return { pallets: pallets.length, bags, grossKg, bagsKg, palletKg, netKg, dustKg, voidsKg, toSilosKg: kg2(netKg - dustKg - voidsKg) };
}

/** Dust % and Voids %, of the net received, as the Calibration Process report: BTM 113 → 1,250 of 137,831.9 kg = 0.91 %. */
export const pctOfNet = (kg: number, netKg: number): number => (netKg > 0 ? (kg / netKg) * 100 : 0);

/**
 * A soft note, never a refusal: the counts typed with the empty pallets don't add up to the pallets weighed.
 * Null when they agree or when any count was left blank.
 */
export function emptyPalletCountNote(stacks: EmptyPalletStackValues[], palletCount: number): string | null {
  const counts = stacks.filter((s) => (s.weightKg ?? "").trim() !== "").map((s) => num(s.count));
  if (counts.length === 0 || counts.some((c) => c === null || Number.isNaN(c))) return null;
  const total = counts.reduce<number>((n, c) => n + (c ?? 0), 0);
  return total === palletCount ? null : `The empty pallets add up to ${total}, but ${palletCount} pallet${palletCount === 1 ? " was" : "s were"} weighed.`;
}
