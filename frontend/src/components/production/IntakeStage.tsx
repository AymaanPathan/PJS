import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../ui/Button";
import { DataTable, type Column } from "../ui/DataTable";
import { EmptyState } from "../ui/EmptyState";
import { FilterBar } from "../ui/FilterBar";
import { Modal } from "../ui/Modal";
import { useTableSearch } from "../ui/useTableSearch";
import { PRODUCTION_PAGE_SIZE, dateCol, kgCol, numCol, statusCol, textCol } from "./columns";
import { RcnQualityPill, RcnReceiptStatusPill } from "./batchUi";
import { RcnReceiptForm } from "./RcnReceiptForm";
import { LOAD_STEPS, loadDone, stepsDone, type LoadPermissions } from "./loadSteps";
import { RCN_QUALITY_STATUS_LABELS, RCN_RECEIPT_STATUS_LABELS, type RcnQualityStatus, type RcnReceiptStatus } from "@anagroci/contract/domain/rcnReceipt";
import type { BatchDetail } from "@anagroci/contract/types/productionBatch";
import type { RcnReceipt } from "@anagroci/contract/types/rcnReceipt";

export type StepPermissions = LoadPermissions;

/** Where a load's own page is. */
export const loadHref = (r: RcnReceipt) => `/production/runs/${encodeURIComponent(r.batchCode)}/loads/${encodeURIComponent(r.id)}`;

/** The latest approved check's moisture, "8.3 %"; null without one. */
function moistureWord(r: RcnReceipt): string | null {
  const c = r.moistureChecks.filter((x) => x.status === "approved").at(-1);
  return c ? `${c.moisture} %` : null;
}

/**
 * One row per load, as the client's "1. RCN Receipts" register reads (date, BTM, source bin, production bin, gross, net),
 * plus where each team's step stands: its quality (warehouse and QFS) and its kg (production), side by side, since neither
 * waits for the other (30 Nov 2026). The kg are the server's (receipt.weighing); a net only once the empty pallets are
 * known (its production bins' day-end weights), since before then there is no tare yet.
 */
function loadColumns(): Column<RcnReceipt>[] {
  return [
    textCol("RCN receipt", (r) => r.id, { mono: true, strong: true }),
    dateCol("Date", (r) => r.date),
    textCol("Crop year", (r) => r.cropYear),
    textCol("BTM No", (r) => r.btmNo),
    textCol("Source bin", (r) => r.binCode, { mono: true }),
    // Each team's step, side by side and early in the row, so neither is behind the table's scroll.
    statusCol("Quality", (r) => RCN_QUALITY_STATUS_LABELS[r.quality], (r) => <RcnQualityPill quality={r.quality} />),
    statusCol("Weighing", (r) => RCN_RECEIPT_STATUS_LABELS[r.status], (r) => <RcnReceiptStatusPill status={r.status} />),
    textCol("Production bin", (r) => [...new Set(r.pallets.map((p) => p.factoryBin))].join(", "), { mono: true }),
    numCol("Pallets", (r) => r.pallets.length),
    numCol("Bags", (r) => r.weighing.bags),
    kgCol("Gross", (r) => (r.pallets.length ? r.weighing.grossKg : null)),
    // The net once the empty pallets are known (its production bins' day-end weights); before then it would include their wood.
    kgCol("Net", (r) => (r.weighing.closed ? r.weighing.netKg : null), { strong: true }),
    textCol("Moisture", moistureWord),
    { ...numCol("Steps", stepsDone), render: (r) => `${stepsDone(r)} of ${LOAD_STEPS.length}` },
  ];
}

/**
 * Intake, part of the run's own page: a table of the run's loads (RCN receipts), like Reception's list of trucks. A row
 * opens the load on its own page, where its steps are worked on one at a time.
 */
export function IntakeStage({ run, receipts, can, onChanged }: { run: BatchDetail; receipts: RcnReceipt[]; can: StepPermissions; onChanged: () => void }) {
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  const left = receipts.filter((r) => !loadDone(r)).length;
  // Search and a status filter above the table, as every list in the app has; the columns filter and page on their own.
  const search = useTableSearch(receipts, (r) => [r.id, r.btmNo, r.binCode, ...r.pallets.map((p) => p.factoryBin)]);
  const [status, setStatus] = useState<"" | "unfinished" | RcnReceiptStatus>("");
  const [quality, setQuality] = useState<"" | RcnQualityStatus>("");
  const statuses = [...new Set(receipts.map((r) => r.status))];
  const qualities = [...new Set(receipts.map((r) => r.quality))];
  const shown = search.filtered
    .filter((r) => !status || (status === "unfinished" ? !loadDone(r) : r.status === status))
    .filter((r) => !quality || r.quality === quality)
    .sort((a, b) => (a.date === b.date ? b.id.localeCompare(a.id) : b.date.localeCompare(a.date)));

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h3 className="text-[15px] font-bold text-warmstone-900">RCN receipts ({receipts.length})</h3>
          <p className="text-[12px] text-warmstone-500 mt-0.5">
            One for each load brought from a warehouse bin, with its BTM slip. Open a load to work on its steps.
            {receipts.length > 0 && ` ${left ? `${left} still to finish.` : "All loads are finished."}`}
          </p>
        </div>
        {can.canReceive && <Button icon="add" onClick={() => setAdding(true)}>Record a load</Button>}
      </div>

      {receipts.length === 0 ? (
        <EmptyState title="No load recorded yet" hint={can.canReceive ? "Click Record a load when the first load comes in from a bin." : "The warehouse records each load it sends; it shows here to be weighed."} />
      ) : (
        <>
          <FilterBar>
            <input placeholder="Search RCN receipt, BTM or bin…" value={search.q} onChange={(e) => search.setQ(e.target.value)} className="w-full sm:w-72" />
            <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Weighing">
              <option value="">All loads</option>
              <option value="unfinished">Not finished</option>
              {statuses.map((st) => <option key={st} value={st}>{RCN_RECEIPT_STATUS_LABELS[st]}</option>)}
            </select>
            <select value={quality} onChange={(e) => setQuality(e.target.value as typeof quality)} aria-label="Quality">
              <option value="">Any quality</option>
              {qualities.map((q) => <option key={q} value={q}>Quality: {RCN_QUALITY_STATUS_LABELS[q]}</option>)}
            </select>
            <span className="text-[12px] text-warmstone-500">{shown.length} of {receipts.length}</span>
          </FilterBar>
          <DataTable
            columns={loadColumns()}
            rows={shown}
            keyFn={(r) => r.id}
            rowHref={loadHref}
            pageSize={PRODUCTION_PAGE_SIZE}
            emptyTitle="No load matches"
            emptyHint="Clear the search or the filters."
          />
        </>
      )}

      {adding && (
        <Modal wide title="Record a load" onClose={() => setAdding(false)}>
          {/* A new load opens on its own page, as a new truck does in Reception: its next step is there. */}
          <RcnReceiptForm run={run} existing={receipts} onSaved={(saved) => { setAdding(false); onChanged(); navigate(loadHref(saved)); }} />
        </Modal>
      )}
    </div>
  );
}
