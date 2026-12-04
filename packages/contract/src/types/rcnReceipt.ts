import type { LoadWeighing } from "../domain/dayEndWeights.js";
import type { RcnIssueFigures, RcnIssueValues } from "../domain/rcnIssue.js";
import type { CutTestGram, MoistureCheckStatus, MoistureDecision, RcnCheckPoint, RcnQualityStatus, RcnReceiptStatus } from "../domain/rcnReceipt.js";

/** One moisture check of a load (Phase 1, step 2). Numbers are kept as typed; KOR is calculated. */
export interface MoistureCheck {
  id: number;
  /** Where it was taken: at intake (production's) or at issue (the warehouse's). */
  point: RcnCheckPoint;
  moisture: string;
  nutCount: string;
  /** Sample weight the grams were cut from; blank when no cut test was done. */
  sampleG: string;
  grams: Partial<Record<CutTestGram, string>>;
  /** From the grams (domain/rcnReceipt.moistureKor); null without a cut test. */
  kor: number | null;
  decision: MoistureDecision;
  status: MoistureCheckStatus;
  submittedBy: string | null;
  submittedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectReason: string | null;
}

/** One pallet of a load on the scale (Phase 1, step 3). Its number is its place in the load, not stored. */
export interface RcnPallet {
  id: number;
  no: number;
  grossKg: string;
  bags: string;
  /** The bags' weight as typed (1 Dec 2026); "" on a pallet weighed before it was, which counts the sheet's bags × 0.65. */
  bagsKg: string;
  factoryBin: string;
  weighedBy: string | null;
  weighedAt: string;
}

/** The load's closing figures (Phase 1, step 4). Totals come from domain/rcnWeighing.weighingTotals. */
export interface RcnFinalWeight {
  emptyPallets: { weightKg: string; count: string }[];
  /** Blank when not recorded. */
  dustKg: string;
  voidsKg: string;
  finalisedBy: string | null;
  finalisedAt: string;
}

/** One load that arrived at production from one bin of a batch. */
export interface RcnReceipt {
  id: string;
  batchCode: string;
  /** ISO date the load arrived. */
  date: string;
  /** The crop year, as typed ("2026"); null until given. The client's register and quality report both carry it. */
  cropYear: string | null;
  /** The number on the transfer slip that came with the load. */
  btmNo: string;
  /** The warehouse bin of the batch the load came from. */
  binCode: string;
  /**
   * The warehouse's issue of the load to production (domain/rcnIssue.ts): the client's transfer-to-production report row.
   * Null until the warehouse saves it. Production's own net (weighing.netKg) is what was received; the difference is worked
   * out (rcnIssue.issueDifference), never stored.
   */
  issue: RcnIssue | null;
  /** Where its kg stand: weighing, then in the silos once the final weight is saved (domain/rcnReceipt.rcnReceiptStatus). */
  status: RcnReceiptStatus;
  /** Where its quality stands, on its own: it never holds the kg back (domain/rcnReceipt.rcnQualityStatus). */
  quality: RcnQualityStatus;
  /** The Warehouse Incharge's live ask to the QFS Officer for this load's quality check; null when none is open. */
  qualityRequest: { id: number; askedBy: string | null; askedAt: string } | null;
  /** Its quality checks at intake, oldest first; `quality` and `qualityRequest` are theirs. */
  moistureChecks: MoistureCheck[];
  /** The same at issue, when the warehouse gives the load (domain/rcnReceipt.ts RCN_CHECK_POINTS; contract qualityAt reads either). */
  issueChecks: MoistureCheck[];
  issueQuality: RcnQualityStatus;
  issueQualityRequest: { id: number; askedBy: string | null; askedAt: string } | null;
  /** In the order weighed. */
  pallets: RcnPallet[];
  /**
   * The load's own final weight: saved per load before 1 Dec 2026, or from the client's tally sheet. Null for a load weighed
   * since, whose empty pallets, dust and voids are its production bins' day-end weights (domain/dayEndWeights.ts).
   */
  finalWeight: RcnFinalWeight | null;
  /** Its kg, from its pallets and its own final weight or its share of the day-end weights (domain/dayEndWeights.loadWeighings). */
  weighing: LoadWeighing;
  createdBy: string | null;
  createdAt: string;
}

export interface RcnPalletInput {
  grossKg?: string;
  bags?: string;
  bagsKg?: string;
  factoryBin?: string;
}

export interface RcnFinalWeightInput {
  emptyPallets?: { weightKg?: string; count?: string }[];
  dustKg?: string;
  voidsKg?: string;
}

export interface RcnReceiptInput {
  batchCode?: string;
  date?: string;
  /** "2026", as the client's register and quality report have it. Optional: blank until someone gives it. */
  cropYear?: string;
  btmNo?: string;
  binCode?: string;
}

export interface MoistureCheckInput extends Partial<Record<CutTestGram, string>> {
  /** "intake" (the default) or "issue". */
  point?: string;
  moisture?: string;
  nutCount?: string;
  sampleG?: string;
  decision?: string;
}

/** The warehouse's issue as saved: the values as typed, the sheet's worked-out columns, and who saved it last. */
export interface RcnIssue extends RcnIssueValues, RcnIssueFigures {
  savedBy: string | null;
  savedAt: string;
}

export type RcnIssueInput = Partial<RcnIssueValues>;
