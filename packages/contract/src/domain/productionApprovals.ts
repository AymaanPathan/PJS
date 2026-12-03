/**
 * Production's approvals, as one queue per role. Each step goes up to the role above it: a QFS Officer's moisture check to
 * the Warehouse Incharge, a QFS Officer's checks in the factory to the Production Incharge. A weighed load is no longer
 * accepted (user, 1 Dec 2026): saving its final weight puts it in the silos, so it waits for nobody.
 * The Approvals page and its sidebar badge read the same queue, so the count is the list.
 */
import { canRecordIntake, canRunProduction, type Role } from "../data/roles.js";

export type ProductionApprovalKind = "moisture_check" | "sizing_check" | "lot_entry";

export const PRODUCTION_APPROVAL_LABELS: Record<ProductionApprovalKind, string> = {
  moisture_check: "Moisture check",
  sizing_check: "Silo check (QC-2)",
  lot_entry: "Lot check",
};

/** The approvals a role decides: the warehouse's side before the handover, production's from it on. Admin decides both. */
export function productionApprovalKinds(role: Role): ProductionApprovalKind[] {
  return [
    ...(canRecordIntake(role) ? (["moisture_check"] as const) : []),
    ...(canRunProduction(role) ? (["sizing_check", "lot_entry"] as const) : []),
  ];
}

/** One thing waiting for a decision. `id` is what the decision's own endpoint takes: a load's ID, or a check's number. */
export interface ProductionApproval {
  kind: ProductionApprovalKind;
  id: string | number;
  /** The production run it belongs to: its system ID, and the name the team gave it, if any. */
  runCode: string;
  runName: string | null;
  /** The load (RR-…) or Lot it is about, to open its page; the warehouse bin a load came from. */
  loadId: string | null;
  binCode: string | null;
  lotCode: string | null;
  /** One line naming it, then one line of its figures, in the words the screens use. */
  title: string;
  detail: string;
  /** Who it is waiting from, and since when (ISO). */
  submittedBy: string | null;
  at: string;
}
