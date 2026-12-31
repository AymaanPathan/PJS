/**
 * The warehouse's issue of a load to production (4 Dec 2026, user: "build this also; if the client says no we will remove
 * it"): one row of the client's "Factory Warehouse RCN Transfer to Production Report" ("Issued to Production Section"), typed
 * by the warehouse for a load it has recorded. Production's side of the same load is the tally sheet (pallets, day-end
 * weights); the two nets are compared, never merged (issueDifference).
 *
 * What the sheet itself shows, measured on its 124 rows:
 * - Bag Wt = No of Bag issued × Avg Bag Wt (119 rows) and Pallet Weight = No of Pallet × Avg Pallet Wt (119 rows), so both
 *   are worked out here. The few rows that disagree are why each worked-out figure may be typed over (7 Dec 2026, user:
 *   "even after calculated user can change the value if needed"): a typed figure wins, cleared it is worked out again.
 * - Net Wt (Without Jute Bag) = Gross (with jute bag) − Bag Wt on 123 of 124 rows: the pallets are written down but never
 *   taken off. The net here does the same.
 * - Its quality columns (KOR-Issued to Shell) are not typed here: they are the load's quality check at issue, asked for by the
 *   warehouse, taken by the QFS Officer and approved like every other check (4 Dec 2026, user; domain/rcnReceipt.ts
 *   RCN_CHECK_POINTS). In the app KOR comes from the cut test, as in every check: the sheet's typed KOR-Issued matches the
 *   formula on only 54 of its 124 rows.
 */

import { numberProblem, type FieldProblem, type NumberRule } from "./fieldRules.js";
import { USUAL_RANGES as U } from "../data/fieldRanges.js";

/**
 * The sheet's "RCN" column holds only "Dry Rcn" (125 rows); its remarks say 76 loads were a "Direct Issue from Bin due to
 * Low moisture", i.e. not dried. The user asked for the two as a choice (4 Dec 2026).
 */
export const RCN_TYPES = ["Dry RCN", "Undried RCN"] as const;
/** The sheet's "Bin Status" values: Running (95), Closed (29). */
export const ISSUE_BIN_STATUSES = ["Running", "Closed"] as const;

/** The typed values, as typed ("" for blank). */
export interface RcnIssueValues {
  rcnType: string;
  binStatus: string;
  dryBin: string;
  bagsInStock: string;
  bags: string;
  avgBagKg: string;
  pallets: string;
  avgPalletKg: string;
  grossKg: string;
  /** Typed over the worked-out Bag Wt, Pallet Weight and Net; blank = worked out (rcnIssueFigures). */
  bagsKgTyped: string;
  palletKgTyped: string;
  netKgTyped: string;
  remarks: string;
}

export type RcnIssueField = keyof RcnIssueValues;

export const RCN_ISSUE_FIELDS: readonly RcnIssueField[] = [
  "rcnType", "binStatus", "dryBin", "bagsInStock", "bags", "avgBagKg", "pallets", "avgPalletKg", "grossKg",
  "bagsKgTyped", "palletKgTyped", "netKgTyped", "remarks",
];

/**
 * What a new issue starts with (user, 31 Dec 2026): the usual load is dry RCN from a running bin, dried in the bin it comes
 * from. Only a start: each can be changed before saving, and a saved issue keeps its own values.
 */
export function newRcnIssue(sourceBin: string): RcnIssueValues {
  const blank = Object.fromEntries(RCN_ISSUE_FIELDS.map((f) => [f, ""])) as unknown as RcnIssueValues;
  return { ...blank, rcnType: "Dry RCN", binStatus: "Running", dryBin: sourceBin };
}

/** Changes the RCN type; the filled-in dry bin goes with it, as undried RCN has none. A dry bin the user typed is left alone. */
export function withRcnType(v: RcnIssueValues, rcnType: string, sourceBin: string): RcnIssueValues {
  const next = { ...v, rcnType };
  if (!rcnIssueRequired("dryBin", next)) return v.dryBin === sourceBin ? { ...next, dryBin: "" } : next;
  return v.rcnType !== rcnType && !v.dryBin.trim() ? { ...next, dryBin: sourceBin } : next;
}

/** Each field as the sheet's column names it, for messages and labels. */
export const RCN_ISSUE_LABELS: Record<RcnIssueField, string> = {
  rcnType: "RCN", binStatus: "Bin status", dryBin: "Dry bin", bagsInStock: "Bags in stock after drying",
  bags: "Bags issued", avgBagKg: "Average empty bag weight", pallets: "Pallets", avgPalletKg: "Average pallet weight",
  grossKg: "Gross weight with jute bags", bagsKgTyped: "Bags weight", palletKgTyped: "Pallet weight",
  netKgTyped: "Net issued (without jute bags)", remarks: "Remarks",
};

/**
 * Every typed value is required (7 Dec 2026, user: "all the fields are mandatory ... remark is optional"), except the gross:
 * the warehouse doesn't weigh the load, production does (user, 29 Dec 2026), so the form asks for neither gross nor net. Only
 * the client's own report, uploaded, still brings them; without them the load's weight is production's. The worked-out figures aren't: blank, they are worked out. The dry bin is asked
 * only of dried RCN: an undried load never was in a drying bin.
 */
export function rcnIssueRequired(f: RcnIssueField, v: Partial<RcnIssueValues>): boolean {
  if (f === "remarks" || f === "grossKg" || f === "bagsKgTyped" || f === "palletKgTyped" || f === "netKgTyped") return false;
  if (f === "dryBin") return (v.rcnType ?? "").trim() !== "Undried RCN";
  return true;
}

/** Hard limits only for what can't be; the usual range of each is the sheet's own (data/fieldRanges.ts issue*). */
const NUMBER_RULES: Partial<Record<RcnIssueField, NumberRule>> = {
  bagsInStock: { integer: true, min: 0, unit: "bags", usual: U.issueBagsInStock },
  bags: { integer: true, positive: true, unit: "bags", usual: U.issueBags },
  avgBagKg: { positive: true, unit: "kg", usual: U.issueAvgBagKg },
  pallets: { integer: true, min: 0, unit: "pallets", usual: U.issuePallets },
  avgPalletKg: { positive: true, unit: "kg", usual: U.issueAvgPalletKg },
  grossKg: { positive: true, unit: "kg", usual: U.issueGrossKg },
  bagsKgTyped: { min: 0, unit: "kg" },
  palletKgTyped: { min: 0, unit: "kg" },
  netKgTyped: { positive: true, unit: "kg" },
};

/** Free text kept short enough to read in a table cell; a bin code is short. */
const TEXT_MAX: Partial<Record<RcnIssueField, number>> = { dryBin: 40, remarks: 500 };

const hard = (message: string): FieldProblem => ({ message, soft: false });
const soft = (message: string): FieldProblem => ({ message, soft: true });

const numOf = (raw: string | undefined): number | null => {
  const t = (raw ?? "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const round2 = (n: number) => Math.round(n * 1000) / 1000;

/** The sheet's worked-out columns: Bag Wt, Pallet Weight, Net Wt. Each is the typed figure, else null until every value it needs is there. */
export interface RcnIssueFigures {
  bagsKg: number | null;
  palletKg: number | null;
  netKg: number | null;
}

/** Each figure as worked out from the typed values alone, ignoring any typed over it: what the form offers to go back to. */
export function rcnIssueWorkedOut(v: Partial<RcnIssueValues>): RcnIssueFigures {
  const [bags, avgBag, pallets, avgPallet, gross] = [numOf(v.bags), numOf(v.avgBagKg), numOf(v.pallets), numOf(v.avgPalletKg), numOf(v.grossKg)];
  // The net comes off the bags weight in force, typed or worked out, so correcting the bags weight carries through.
  const bagsKg = numOf(v.bagsKgTyped) ?? (bags === null || avgBag === null ? null : round2(bags * avgBag));
  return {
    bagsKg: bags === null || avgBag === null ? null : round2(bags * avgBag),
    palletKg: pallets === null || avgPallet === null ? null : round2(pallets * avgPallet),
    netKg: gross === null || bagsKg === null ? null : round2(gross - bagsKg),
  };
}

/** Real check, the sheet's first row (BTM 1001): 644 bags × 0.69 = 444.36; 25 pallets × 71.32 = 1,783; 48,375 − 444.36 = 47,930.64. */
export function rcnIssueFigures(v: Partial<RcnIssueValues>): RcnIssueFigures {
  const worked = rcnIssueWorkedOut(v);
  return {
    bagsKg: numOf(v.bagsKgTyped) ?? worked.bagsKg,
    palletKg: numOf(v.palletKgTyped) ?? worked.palletKg,
    netKg: numOf(v.netKgTyped) ?? worked.netKg,
  };
}

/**
 * What is wrong with each value, by field: hard (never saved) or soft (a warning, saved anyway: "all values can be saved,
 * just warn the user"). Hard: a required value missing, not a number, negative, part of a bag, a choice not in the list.
 */
export function rcnIssueProblems(v: Partial<RcnIssueValues>): Partial<Record<RcnIssueField, FieldProblem>> {
  const out: Partial<Record<RcnIssueField, FieldProblem>> = {};
  for (const f of RCN_ISSUE_FIELDS) {
    const raw = (v[f] ?? "").trim();
    const name = RCN_ISSUE_LABELS[f];
    if (!raw) {
      if (rcnIssueRequired(f, v)) out[f] = hard(f === "rcnType" || f === "binStatus" ? `Choose the ${name.toLowerCase()}.` : `Enter the ${name.toLowerCase()}.`);
      continue;
    }
    if (f === "rcnType" && !(RCN_TYPES as readonly string[]).includes(raw)) { out[f] = hard(`RCN must be ${RCN_TYPES.join(" or ")}.`); continue; }
    if (f === "binStatus" && !(ISSUE_BIN_STATUSES as readonly string[]).includes(raw)) { out[f] = hard(`Bin status must be ${ISSUE_BIN_STATUSES.join(" or ")}.`); continue; }
    const max = TEXT_MAX[f];
    if (max !== undefined && raw.length > max) { out[f] = hard(`${name} is too long (${max} characters at most).`); continue; }
    const rule = NUMBER_RULES[f];
    if (!rule) continue;
    if (raw.startsWith("-")) { out[f] = hard(`${name} can't be negative.`); continue; }
    const p = numberProblem(rule, raw, name);
    if (p) out[f] = p;
  }
  // Values that must agree, only when each is fine on its own.
  const [bags, stock] = [numOf(v.bags), numOf(v.bagsInStock)];
  if (!out.bags && !out.bagsInStock && bags !== null && stock !== null && bags > stock) {
    out.bags = soft(`More bags issued (${bags}) than in stock after drying (${stock}). Please check.`);
  }
  const { netKg } = rcnIssueFigures(v);
  if (!out.grossKg && !out.netKgTyped && netKg !== null && netKg <= 0) out.grossKg = soft("The gross is not more than the bags' weight, so the net is 0 or less. Please check.");
  return out;
}

/** The first problem that keeps the issue from being saved, or null. */
export function rcnIssueError(v: Partial<RcnIssueValues>): string | null {
  return Object.values(rcnIssueProblems(v)).find((p) => p && !p.soft)?.message ?? null;
}

/**
 * Issued vs received, the sheet's "Diff in Issue" (34 of its 124 loads differ, by 0.4 to 388 kg). Received − issued: above
 * 0, production weighed more than the warehouse gave; below 0, less. Null until both are known: the warehouse's issue saved,
 * and production's net known (its day-end weights saved). The sheet writes the gap without its sign; here the sign says
 * which way it went.
 */
export function issueDifference(issuedNetKg: number | null, received: { closed: boolean; netKg: number }): number | null {
  if (issuedNetKg === null || !received.closed) return null;
  return Math.round((received.netKg - issuedNetKg) * 100) / 100;
}
