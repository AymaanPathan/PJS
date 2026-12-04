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

export const LOAD_STEPS: LoadStep[] = [
  { id: "receipt", label: "RCN receipt", team: "Warehouse", hint: "The load, its BTM slip and the source bin it came from.", sheet: "1. RCN Receipts", parts: ["receipt"] },
  // 4 Dec 2026, user: the warehouse's side of the transfer, built before the client confirms it (remove if they say no).
  { id: "issue", label: "Issue to production", team: "Warehouse + QFS", hint: "What the warehouse gave production: bags and gross weight, the net worked out and compared with production's. Its quality check at issue goes to the QFS Officer, the Warehouse Incharge approves.", sheet: "Factory Warehouse RCN Transfer to Production Report", parts: [] },
  { id: "moisture", label: "Quality check", team: "Warehouse + QFS", hint: "The Warehouse Incharge asks, the QFS Officer takes nut count, moisture and the cut test of a 1 kg sample, the Warehouse Incharge approves.", sheet: "2. Input RCN Quality report", parts: ["moisture"] },
  { id: "weighing", label: "Weighing", team: "Production", hint: "Each pallet on the scale with its production bin. At day end each production bin's empty pallets, dust and voids are entered on the run's page; then the net leaves the source bin and is in the production bin.", sheet: "19. RCN Receipts Tally Sheet", parts: ["pallets", "final_weight"] },
];

/** Where one step stands: its mark, the words on its pill, the pill's tone, and whose move it is (null: nobody's). */
export interface LoadStepStatus {
  state: RcnStageState;
  label: string;
  tone: string;
  waitsOn: string | null;
}

const TONE: Record<RcnStageState, string> = { done: "entry", waiting: "decision", todo: "system" };

/** Each step's status, on its own: no step's status depends on another's. */
export function loadStepStatuses(r: RcnReceipt): Record<LoadStepId, LoadStepStatus> {
  const parts = rcnReceiptStages({ quality: r.quality, pallets: r.pallets, closed: r.weighing.closed });
  const of = (s: LoadStep): RcnStageState => {
    // Done once the issue is saved and its quality check at issue is in; waiting while the QFS Officer or an approval is.
    if (s.id === "issue") {
      if (r.issue && r.issueQuality === "ok") return "done";
      return r.issueQuality === "asked" || r.issueQuality === "pending_approval" ? "waiting" : "todo";
    }
    const states = s.parts.map((p) => parts[p]);
    if (states.every((x) => x === "done")) return "done";
    return states.includes("waiting") ? "waiting" : "todo";
  };
  const state = Object.fromEntries(LOAD_STEPS.map((s) => [s.id, of(s)])) as Record<LoadStepId, RcnStageState>;
  const pallets = r.pallets.length;
  return {
    receipt: { state: state.receipt, label: "Recorded", tone: TONE.done, waitsOn: null },
    issue: issueStatus(r, state.issue),
    moisture: {
      state: state.moisture, label: RCN_QUALITY_STATUS_LABELS[r.quality],
      tone: r.quality === "on_hold" ? "gap" : r.quality === "not_asked" ? "system" : TONE[state.moisture], waitsOn: RCN_QUALITY_WAITS_ON[r.quality],
    },
    weighing: {
      state: state.weighing,
      label: r.weighing.closed
        ? (r.weighing.source === "load" ? "In the silos" : "In the production bin")
        : pallets ? `Gross ${formatKg(r.weighing.grossKg)} in the production bin · net pending day-end` : "Not started",
      tone: r.weighing.closed ? TONE.done : pallets ? "term" : TONE.todo,
      waitsOn: r.weighing.closed ? null : RCN_STATUS_WAITS_ON[r.status],
    },
  };
}

/**
 * The issue step: the warehouse's figures and the quality check at issue, each on its own. The pill says the quality first
 * when it is someone's move (asked, waiting for approval, failed), else whether the issue is entered.
 */
function issueStatus(r: RcnReceipt, state: RcnStageState): LoadStepStatus {
  const q = r.issueQuality;
  const entered = r.issue ? (r.issue.netKg === null ? "Issued" : `Issued · net ${formatKg(r.issue.netKg)}`) : "Not entered";
  if (q === "asked" || q === "pending_approval" || q === "on_hold") {
    return { state, label: `${entered} · Quality: ${RCN_QUALITY_STATUS_LABELS[q]}`, tone: q === "on_hold" ? "gap" : TONE.waiting, waitsOn: RCN_QUALITY_WAITS_ON[q] };
  }
  if (!r.issue) return { state, label: entered, tone: TONE.todo, waitsOn: "Warehouse Incharge, to enter the issue" };
  if (q === "not_asked") return { state, label: `${entered} · Quality: not asked yet`, tone: TONE.todo, waitsOn: RCN_QUALITY_WAITS_ON.not_asked };
  return { state, label: entered, tone: TONE.done, waitsOn: null };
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
