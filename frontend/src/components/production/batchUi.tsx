import { Pill } from "../ui/Pill";
import { BATCH_STATUS_LABELS, type BatchStatus } from "@anagroci/contract/domain/productionBatch";
import { RCN_QUALITY_STATUS_LABELS, RCN_RECEIPT_STATUS_LABELS, type RcnQualityStatus, type RcnReceiptStatus } from "@anagroci/contract/domain/rcnReceipt";
import { siteSlugFor } from "../../config/sites";
import { useSites } from "../../state/SiteContext";
import { useTracking } from "../../state/TrackingContext";

/** Kg as the client reads batch sizes: tonnes, one decimal (4,172.9 t). */
export function formatTonnes(kg: number): string {
  // Under 50 kg rounds to "0.0 t", which reads as empty: show the real kg so a small (or mistyped) quantity stays visible.
  if (kg !== 0 && Math.abs(kg) < 50) return formatKg(kg);
  return `${(kg / 1000).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} t`;
}

export function BatchStatusPill({ status }: { status: BatchStatus }) {
  return <Pill tone={status === "in_process" ? "term" : "system"} label={BATCH_STATUS_LABELS[status]} />;
}

/** A load's kg: grey before weighing, brand while it is weighed, green in the silos (final weight saved). */
const RCN_TONE: Record<RcnReceiptStatus, string> = {
  waiting_for_weighing: "system",
  weighing: "term",
  calibrated: "entry",
};

/** A load's quality: grey not asked, amber waiting on someone, red failed, green OK. */
const QUALITY_TONE: Record<RcnQualityStatus, string> = {
  not_asked: "system",
  asked: "decision",
  pending_approval: "decision",
  ok: "entry",
  on_hold: "gap",
};

export function RcnQualityPill({ quality }: { quality: RcnQualityStatus }) {
  return <Pill tone={QUALITY_TONE[quality]} label={RCN_QUALITY_STATUS_LABELS[quality]} />;
}

/** Kg as the tally sheet shows them: up to 2 decimals, thousands separated. */
export function formatKg(kg: number): string {
  return `${kg.toLocaleString("en-US", { maximumFractionDigits: 2 })} kg`;
}

/** A kg gap with its sign, so it says which way it went: "+12.5 kg", "−388 kg" (issued vs received, contract issueDifference). */
export function formatKgDiff(kg: number): string {
  return kg === 0 ? formatKg(0) : `${kg > 0 ? "+" : "−"}${formatKg(Math.abs(kg))}`;
}

export function RcnReceiptStatusPill({ status }: { status: RcnReceiptStatus }) {
  return <Pill tone={RCN_TONE[status]} label={RCN_RECEIPT_STATUS_LABELS[status]} />;
}

/** Links from a batch back to procurement, resolved against the warehouses of the master. */
export function useSiteHrefs() {
  const sites = useSites();
  const { masters } = useTracking();
  const slug = (warehouse: string) => siteSlugFor(sites, masters, warehouse);
  return {
    /** Where a procurement receipt of `warehouse` opens, so a batch's Lots link back to their trucks. */
    receiptHref: (warehouse: string, receiptId: string) => `/${slug(warehouse)}/receipts/${encodeURIComponent(receiptId)}`,
    /** Where a BKT that brought a Lot to `warehouse` opens. */
    transferHref: (warehouse: string, transferId: string) => `/${slug(warehouse)}/transfers/${encodeURIComponent(transferId)}`,
  };
}

/**
 * The stages a production run walks through (the client's Production module: Intake & Calibration, Cooking, Shelling,
 * Colour sorting, Borma, Peeling & grading, Packing & dispatch), in order. `built` = has screens so far; the rest are
 * listed so nobody wonders where they went. `sheets` are the client's workbooks each stage replaces.
 *
 * Intake and Calibration are one stage (decision, Nov 2026): the 9 silos' kg per size are never weighed, only the
 * total, so a load is in the silos the moment its final weight is saved.
 */
export const PRODUCTION_STAGES = [
  { id: "intake", label: "Intake & Calibration", built: true, sheets: "1. RCN Receipts · 2. Input RCN Quality report · 19. RCN Receipts Tally Sheet · 4. Calibration Process report · 5. Calibrated RCN Silos Stock report", text: "The warehouse records each load from its bins and asks the QFS Officer for its quality check; production weighs it pallet by pallet, and its final weight puts it into the silos: net − dust − voids. No team waits for another." },
  { id: "cooking", label: "Cooking", built: true, sheets: "6. Cooking Process Report · 17. Cooking Cycles Monitoring · Daily production report (cooling silos)", text: "Steam-cook the nuts size by size to make a Lot, each load into a cooling silo, then rest the Lot 24 hours before its check." },
  { id: "shelling", label: "Shelling", built: true, sheets: "7. Shelling process Report · 13. Shelling Machine Quality Reports", text: "Cut the shells open and record what comes out: kernels, uncut nuts, shell and shell dust." },
  { id: "colour_sort", label: "Colour sorting", built: true, sheets: "12. Shelled Kernels Quality Report", text: "A camera machine splits the kernels into wholes, pieces, rejection + oil and black rejection. Check the sorter before and after." },
  { id: "borma", label: "Borma ovens", built: true, sheets: "18. Borma Loss Tally Sheet · 20. Borma Machine Monitoring report · 14. Final Output Analysis Report · 8. Borma Process Report", text: "Dry the kernels in the ovens, trolley by trolley: each trolley weighed before and after, each oven run, then QC-8." },
  { id: "peeling", label: "Peeling & grading", built: true, sheets: "Manual Peeling Individual peformance", text: "Peel by hand what the Borma sent to peeling, into its grades, and follow each worker's kg." },
  { id: "packing", label: "Packing & dispatch", built: false, sheets: "", text: "Pack, check and dispatch the finished goods." },
] as const;

export type ProductionStageId = (typeof PRODUCTION_STAGES)[number]["id"];
