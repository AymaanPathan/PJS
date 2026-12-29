/**
 * What the Intake table and a load's own page both need to know about a load's steps: who may do what, the steps as the
 * page shows them, and where each one stands. The rules for each part are the contract's (rcnReceiptStages,
 * rcnQualityStatus, rcnReceiptStatus).
 *
 * The page shows ONE STEP PER CLIENT EXCEL FILE (team decision, Nov 2026): people know the sheets, so the app follows
 * them, field for field. A step is named by what is done in it and shows the file beside it. The tally sheet holds both the
 * pallets and the closing weighing (empty pallets, dust, voids), so its two parts are one step (Weighing) here, as they are
 * one sheet there. Saving its final weight is what puts the load into the silos: there is no acceptance after it (user,
 * 1 Dec 2026: "we don't need this").
 *
 * Every step is open at any time, and each says on its own where it stands and whose move it is (user, 30 Nov 2026: "all
 * the teams will see the status of steps and no one is waiting for each team to complete the step").
 */
import {
  RCN_QUALITY_STATUS_LABELS, RCN_QUALITY_WAITS_ON, RCN_STATUS_WAITS_ON, rcnReceiptStages, type RcnStageId, type RcnStageState,
} from "@anagroci/contract/domain/rcnReceipt";
import type { RcnReceipt } from "@anagroci/contract/types/rcnReceipt";
import { formatKg } from "./batchUi";

export interface LoadPermissions {
  /** Record a load and correct its crop year (Admin / Warehouse Incharge). */
  canReceive: boolean;
  /** Ask the QFS Officer for the load's quality check, and approve or reject it (Admin / Warehouse Incharge). */
  canReview: boolean;
  /** Take the quality check (the QFS Officer, once asked; an Admin directly). */
  canEnterMoisture: boolean;
  /** Weigh the load: pallets, production bin, empty pallets, dust and voids (Admin / Production Incharge). */
  canWeigh: boolean;
}

export type LoadStepId = "receipt" | "issue" | "moisture" | "weighing";

export interface LoadStep {
  id: LoadStepId;
  label: string;
  hint: string;
  /** The team whose step it is, as the step list says it. */
  team: string;
  /** The client's workbook this step replaces; absent for a step none of their files has. */
  sheet?: string;
  /** The contract's parts of a load this step records. */
  parts: RcnStageId[];
}

/**
 * In the order a load goes through them (user, 29 Dec 2026): received, weighed by production, checked by QFS, then issued by
 * the warehouse, which doesn't know the weight before production's scale does. The order says what comes next; it locks nothing.
 */
export const LOAD_STEPS: LoadStep[] = [
  { id: "receipt", label: "RCN receipt", team: "Warehouse", hint: "The load, its BTM slip and the source bin it came from.", sheet: "1. RCN Receipts", parts: ["receipt"] },
  { id: "weighing", label: "Weighing", team: "Production", hint: "Each pallet on the scale with its production bin. At day end each production bin's empty pallets, jute bags, dust and voids are entered on the run's page; then the net leaves the source bin and is in the production bin.", sheet: "19. RCN Receipts Tally Sheet", parts: ["pallets", "final_weight"] },
  { id: "moisture", label: "Quality check", team: "Warehouse + QFS", hint: "The Warehouse Incharge asks, the QFS Officer takes nut count, moisture and the cut test of a sample, the Warehouse Incharge approves.", sheet: "2. Input RCN Quality report", parts: ["moisture"] },
  // 4 Dec 2026, user: the warehouse's side of the transfer, built before the client confirms it (remove if they say no).
  { id: "issue", label: "Issue to production", team: "Warehouse", hint: "What the warehouse gave production: the bags and pallets. The weight is production's, from its weighing.", sheet: "Factory Warehouse RCN Transfer to Production Report", parts: [] },
];

/** Where one step stands: its mark, the words on its pill, the pill's tone, and whose move it is (null: nobody's). */
export interface LoadStepStatus {
  state: RcnStageState;
  label: string;
  tone: string;
  waitsOn: string | null;
  /** Who entered what the step holds, and when (ISO); null while nothing is entered. */
  entered: { by: string; at: string } | null;
}

/** Everyone who entered part of a step, named once, at the latest entry's time. */
function enteredBy(entries: { by: string | null; at: string }[]): LoadStepStatus["entered"] {
  const names = [...new Set(entries.map((e) => e.by).filter((n): n is string => Boolean(n)))];
  if (!names.length) return null;
  return { by: names.join(", "), at: entries.map((e) => e.at).sort().at(-1)! };
}

const TONE: Record<RcnStageState, string> = { done: "entry", waiting: "decision", todo: "system" };

/** Each step's status, on its own: no step's status depends on another's. */
export function loadStepStatuses(r: RcnReceipt): Record<LoadStepId, LoadStepStatus> {
  const parts = rcnReceiptStages({ quality: r.quality, pallets: r.pallets, closed: r.weighing.closed });
  const of = (s: LoadStep): RcnStageState => {
    // Done once the issue is saved. It has no QFS check of its own (user, 8 Dec 2026): the load's is the Quality check step.
    if (s.id === "issue") return r.issue ? "done" : "todo";
    const states = s.parts.map((p) => parts[p]);
    if (states.every((x) => x === "done")) return "done";
    return states.includes("waiting") ? "waiting" : "todo";
  };
  const state = Object.fromEntries(LOAD_STEPS.map((s) => [s.id, of(s)])) as Record<LoadStepId, RcnStageState>;
  const pallets = r.pallets.length;
  return {
    receipt: { state: state.receipt, label: "Recorded", tone: TONE.done, waitsOn: null, entered: enteredBy([{ by: r.createdBy, at: r.createdAt }]) },
    issue: issueStatus(r, state.issue),
    moisture: {
      state: state.moisture, label: RCN_QUALITY_STATUS_LABELS[r.quality],
      tone: r.quality === "on_hold" ? "gap" : r.quality === "not_asked" ? "system" : TONE[state.moisture], waitsOn: RCN_QUALITY_WAITS_ON[r.quality],
      entered: enteredBy(r.moistureChecks.filter((c) => c.status !== "rejected").slice(-1).map((c) => ({ by: c.submittedBy, at: c.submittedAt }))),
    },
    weighing: {
      state: state.weighing,
      label: r.weighing.closed
        ? (r.weighing.source === "load" ? "In the silos" : "In the production bin")
        : pallets ? `Gross ${formatKg(r.weighing.grossKg)} in the production bin · net pending day-end` : "Not started",
      tone: r.weighing.closed ? TONE.done : pallets ? "term" : TONE.todo,
      waitsOn: r.weighing.closed ? null : RCN_STATUS_WAITS_ON[r.status],
      entered: enteredBy(r.pallets.map((p) => ({ by: p.weighedBy, at: p.weighedAt }))),
    },
  };
}

/** The issue step: whether the warehouse has entered it, and its net when the uploaded report gave one. */
function issueStatus(r: RcnReceipt, state: RcnStageState): LoadStepStatus {
  if (!r.issue) return { state, label: "Not entered", tone: TONE.todo, waitsOn: "Warehouse Incharge, to enter the issue", entered: null };
  return { state, label: r.issue.netKg === null ? "Issued" : `Issued · net ${formatKg(r.issue.netKg)}`, tone: TONE.done, waitsOn: null, entered: enteredBy([{ by: r.issue.savedBy, at: r.issue.savedAt }]) };
}

/** Every step of a load is done. */
export const loadDone = (r: RcnReceipt) => Object.values(loadStepStatuses(r)).every((s) => s.state === "done");

/** How many of the load's steps are done, for "2 of 4 steps". */
export const stepsDone = (r: RcnReceipt) => Object.values(loadStepStatuses(r)).filter((s) => s.state === "done").length;

/**
 * The step to open first on a load's page: the first one not done that this person works on (the QFS Officer lands on the
 * quality check, production on the weighing), else the first not done, else the first.
 */
export function firstStepFor(r: RcnReceipt, can: LoadPermissions): LoadStepId {
  const statuses = loadStepStatuses(r);
  const mine: Record<LoadStepId, boolean> = {
    receipt: false,
    issue: can.canReceive || can.canReview || can.canEnterMoisture,
    moisture: can.canReview || can.canEnterMoisture,
    weighing: can.canWeigh,
  };
  const open = LOAD_STEPS.filter((s) => statuses[s.id].state !== "done");
  return (open.find((s) => mine[s.id]) ?? open[0] ?? LOAD_STEPS[0]!).id;
}
