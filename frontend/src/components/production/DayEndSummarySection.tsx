import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "../ui/Button";
import { Card, CardTitle } from "../ui/Card";
import { DataTable, type Column } from "../ui/DataTable";
import { EmptyState } from "../ui/EmptyState";
import { Modal } from "../ui/Modal";
import { PRODUCTION_PAGE_SIZE, dateCol, kgCol, textCol } from "./columns";
import { TotalsBox } from "./DayEndWeights";
import { loadHref } from "./IntakeStage";
import { useDayEndSummary } from "../../state/rcnReceipts";
import { dayEndKey, type DayEndGroup } from "@anagroci/contract/domain/dayEndWeights";
import { formatDate, formatDateTime } from "@anagroci/contract/domain/dateFormat";
import type { DayEndRecord } from "@anagroci/contract/types/productionBins";
import type { RcnReceipt } from "@anagroci/contract/types/rcnReceipt";

type Day = DayEndGroup<DayEndRecord>;
const keyOf = (d: Day) => dayEndKey(d.date, d.factoryBin);

/**
 * Production's day-end weights as the warehouse team reads them on the run's page (user, 29 Dec 2026: the "day end summary
 * will be replicated to warehouse team"): one line per day and production bin, gross to net from left to right. "View" opens
 * the same sum production saw when saving it. Read only; the silos and the bins' stock stay production's.
 */
export function DayEndSummarySection({ batchCode, loads }: { batchCode: string; loads: RcnReceipt[] }) {
  const { summary, loading, error } = useDayEndSummary(batchCode);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const byId = new Map(loads.map((r) => [r.id, r]));

  if (!summary) return <p className="text-[13px] text-warmstone-500">{loading ? "Loading the day-end summary…" : error}</p>;
  // Found again by its key, so a live update shows in the open window too.
  const open = summary.dayEnds.find((d) => keyOf(d) === openKey) ?? null;
  const pending = (d: Day) => !d.record;

  const columns: Column<Day>[] = [
    dateCol("Day", (d) => d.date),
    textCol("Production bin", (d) => d.factoryBin, { mono: true, strong: true }),
    textCol("BTM No", (d) => d.loadIds.map((id) => byId.get(id)?.btmNo ?? id).join(", "), { wrap: true }),
    kgCol("Gross", (d) => d.totals.grossKg),
    kgCol("Empty pallets", (d) => (d.record ? d.totals.palletKg : null), { pending }),
    kgCol("Jute bags", (d) => (d.record ? d.totals.bagsKg : null), { pending }),
    kgCol("Net", (d) => (d.record ? d.totals.netKg : null), { strong: true, pending }),
    { label: "", render: (d) => (d.record ? <Button variant="secondary" onClick={() => setOpenKey(keyOf(d))}>View</Button> : null) },
  ];

  return (
    <Card>
      <div className="px-5 pt-4 pb-3">
        <CardTitle>Day-end summary</CardTitle>
        <p className="text-[12px] text-warmstone-500 mt-0.5">
          What production weighed at the end of each day. Net = gross − empty pallets − jute bags. Pending: production has not saved that day yet.
        </p>
      </div>
      <div className="px-5 pb-5">
        {summary.dayEnds.length === 0
          ? <EmptyState title="No day-end weights yet" hint="A line shows here for each day production weighs pallets." />
          : <DataTable columns={columns} rows={summary.dayEnds} keyFn={keyOf} pageSize={PRODUCTION_PAGE_SIZE} />}
      </div>

      {open?.record && (
        <Modal title={`Day-end summary · ${open.factoryBin} · ${formatDate(open.date)}`} onClose={() => setOpenKey(null)}>
          <div className="space-y-4">
            <ul className="space-y-1 text-[13px] text-warmstone-800">
              {open.loadIds.map((id) => {
                const r = byId.get(id);
                return <li key={id}>{r ? <><Link to={loadHref(r)} className="font-semibold text-brand-700 hover:text-brand-800">BTM {r.btmNo}</Link> · from warehouse bin <span className="font-mono">{r.binCode}</span></> : id}</li>;
              })}
            </ul>
            <TotalsBox mode="bin" t={open.totals} />
            <p className="text-[12px] text-warmstone-500">Saved by {open.record.savedBy ?? "production"}, {formatDateTime(open.record.savedAt)}</p>
          </div>
        </Modal>
      )}
    </Card>
  );
}
