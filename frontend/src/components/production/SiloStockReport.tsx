import { useState } from "react";
import { DataTable, type Column } from "../ui/DataTable";
import { StockScopeSelect, type StockScope } from "./StockScopeSelect";
import { PRODUCTION_PAGE_SIZE, dateCol, grouped, inDetails, kgCol, sentKgCol, textCol } from "./columns";
import { useSiloStockReport } from "../../state/productionBatches";
import { SILO_SIZES, type SiloStockLine } from "@anagroci/contract/domain/calibration";

type Row = SiloStockLine & { n: number };

// Said as what happened to the silos (7 Dec 2026, user: "make the wording clear"; "Sized in" read as jargon).
const LINE_LABELS: Record<SiloStockLine["kind"], string> = { in: "Into the silos", cook: "Out to cooking" };

/**
 * The client's "5. Calibrated RCN Silos Stock report", as its columns read: a line for each lot of RCN sized into the
 * silos and for each Lot cooked (Batch No, BIN No, kg per size, Adjusted qty), each carrying the stock on. "This production
 * run" is the run's own stock, what its Lots may cook; "Whole factory" is the Excel's single running total.
 */
export function SiloStockReport({ runLines }: { runLines: SiloStockLine[] }) {
  const [scope, setScope] = useState<StockScope>("run");
  const factory = useSiloStockReport(scope === "factory");
  const lines = scope === "run" ? runLines : (factory.report?.lines ?? []);
  // Newest first, as every table here; `n` keeps two like lines apart.
  const rows: Row[] = lines.map((l, n) => ({ ...l, n })).reverse();

  const columns: Column<Row>[] = [
    grouped(dateCol("Date", (l) => l.date), "Line"),
    grouped(textCol("Line", (l) => LINE_LABELS[l.kind]), "Line"),
    (scope === "factory" ? grouped : inDetails)(textCol("Production run", (l) => l.batchCode, { mono: true }), "Line"),
    grouped(textCol("Lot", (l) => l.lotCode ?? "-", { strong: true }), "Line"),
    grouped(textCol("Production bin", (l) => l.factoryBin ?? "-", { mono: true }), "Line"),
    grouped(kgCol("Opening", (l) => l.openingKg), "Stock"),
    // A send from a production bin before its day's net is known is in at its gross (8 Dec 2026), its net once known.
    grouped(sentKgCol("Into the silos", (l) => l.inKg - l.pendingGrossKg, (l) => l.pendingGrossKg), "Stock"),
    ...SILO_SIZES.map((s) => grouped(kgCol(s.code, (l: Row) => l.sizes[s.key], { zeroAsDash: true }), "Out to cooking, per size")),
    grouped(kgCol("Out to cooking", (l) => l.cookedKg, { zeroAsDash: true }), "Out to cooking, per size"),
    grouped(kgCol("Adjusted qty", (l) => l.adjustedKg, { zeroAsDash: true }), "Out to cooking, per size"),
    grouped(kgCol("Closing", (l) => l.closingKg, { strong: true }), "Stock"),
  ];

  return (
    <>
      {factory.error && scope === "factory" && <p role="alert" className="text-[12px] text-danger-700 mb-2">{factory.error}</p>}
      <DataTable
        toolbar={<StockScopeSelect id="silo-stock-scope" value={scope} onChange={setScope} />}
        pageSize={PRODUCTION_PAGE_SIZE}
        columns={columns}
        rows={rows}
        keyFn={(l) => String(l.n)}
        details={{ title: (l) => `${LINE_LABELS[l.kind]}${l.lotCode ? ` · Lot ${l.lotCode}` : ""}` }}
        emptyTitle="Nothing has gone into the silos yet"
      />
    </>
  );
}
