import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../ui/Button";
import { DataTable, type Column } from "../ui/DataTable";
import { EmptyState } from "../ui/EmptyState";
import { FilterBar } from "../ui/FilterBar";
import { Modal } from "../ui/Modal";
import { Pill } from "../ui/Pill";
import { useTableSearch } from "../ui/useTableSearch";
import { PRODUCTION_PAGE_SIZE, grouped, inDetails, dateCol, kgCol, numCol, statusCol, textCol } from "./columns";
import { RcnQualityPill, RcnReceiptStatusPill, formatKgDiff } from "./batchUi";
import { RcnReceiptForm } from "./RcnReceiptForm";
import { LOAD_STEPS, loadDone, stepsDone, type LoadPermissions } from "./loadSteps";
import { RCN_QUALITY_STATUS_LABELS, RCN_RECEIPT_STATUS_LABELS, type RcnQualityStatus, type RcnReceiptStatus } from "@anagroci/contract/domain/rcnReceipt";
import { issueDifference } from "@anagroci/contract/domain/rcnIssue";
import type { BatchDetail } from "@anagroci/contract/types/productionBatch";
import type { RcnReceipt } from "@anagroci/contract/types/rcnReceipt";

export type StepPermissions = LoadPermissions;

/** Where a load's own page is. */
export const loadHref = (r: Pick<RcnReceipt, "id" | "batchCode">) => `/production/runs/${encodeURIComponent(r.batchCode)}/loads/${encodeURIComponent(r.id)}`;

/** The latest approved check's moisture, "8.3 %"; null without one. */
function moistureWord(r: RcnReceipt): string | null {
  const c = r.moistureChecks.filter((x) => x.status === "approved").at(-1);
  return c ? `${c.moisture} %` : null;
}

/**
 * One row per load, as the client's "1. RCN Receipts" register reads (date, BTM, source bin, production bin, gross, net),
 * plus where each team's step stands, in the order of the steps: its kg (production), its quality (warehouse and QFS), its
 * issue (warehouse). The kg are the server's (receipt.weighing); a net only once the empty pallets are
 * known (its production bins' day-end weights), since before then there is no tare yet.
 */
function loadColumns(rows: RcnReceipt[]): Column<RcnReceipt>[] {
  return [
    // On the table: what tells loads apart and where each team stands. The rest is in the row's details.
    grouped(textCol("RCN receipt", (r) => r.id, { mono: true, strong: true }), "Load"),
    grouped(dateCol("Date", (r) => r.date), "Load"),
    grouped(textCol("BTM No", (r) => r.btmNo), "Load"),
    grouped(textCol("Source bin", (r) => r.binCode, { mono: true }), "Load"),
    inDetails(textCol("Crop year", (r) => r.cropYear), "Load"),
    grouped(statusCol("Weighing", (r) => RCN_RECEIPT_STATUS_LABELS[r.status], (r) => <RcnReceiptStatusPill status={r.status} />), "Weighing"),
    inDetails(textCol("Production bin", (r) => [...new Set(r.pallets.map((p) => p.factoryBin))].join(", "), { mono: true }), "Weighing"),
    inDetails(numCol("Pallets", (r) => r.pallets.length), "Weighing"),
    inDetails(numCol("Bags", (r) => r.weighing.bags), "Weighing"),
    inDetails(kgCol("Gross", (r) => (r.pallets.length ? r.weighing.grossKg : null)), "Weighing"),
    // The net once the empty pallets are known (its production bins' day-end weights); before then it would include their wood.
    grouped(kgCol("Net", (r) => (r.weighing.closed ? r.weighing.netKg : null), { strong: true, pending: (r) => r.pallets.length > 0 && !r.weighing.closed }), "Weighing"),
    grouped(statusCol("Quality", (r) => RCN_QUALITY_STATUS_LABELS[r.quality], (r) => <RcnQualityPill quality={r.quality} />), "Quality"),
    inDetails(textCol("Moisture", moistureWord), "Quality"),
    grouped(statusCol("Issue", (r) => (r.issue ? "Issued" : "Not issued"), (r) => <Pill tone={r.issue ? "entry" : "system"} label={r.issue ? "Issued" : "Not issued"} />), "Issue to production"),
    // The warehouse's net issued against production's net received: only loads from the client's uploaded report have one.
    ...(!rows.some((r) => typeof r.issue?.netKg === "number") ? [] : [
      inDetails(kgCol("Net issued", (r: RcnReceipt) => r.issue?.netKg ?? null), "Issue to production"),
      inDetails(textCol("Diff in issue", (r: RcnReceipt) => { const d = issueDifference(r.issue?.netKg ?? null, r.weighing); return d === null ? "" : formatKgDiff(d); }), "Issue to production"),
    ]),
    inDetails({ ...numCol("Steps", stepsDone), render: (r) => `${stepsDone(r)} of ${LOAD_STEPS.length}` }, "Load"),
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
        <DataTable
            toolbar={<FilterBar embedded>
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
          </FilterBar>}
            columns={loadColumns(receipts)}
            rows={shown}
            keyFn={(r) => r.id}
            details={{ title: (r) => `${r.id} · BTM ${r.btmNo}` }}
            openHref={loadHref}
            openLabel="Open RCN receipt"
            pageSize={PRODUCTION_PAGE_SIZE}
            emptyTitle="No load matches"
            emptyHint="Clear the search or the filters."
          />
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
