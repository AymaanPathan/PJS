import { useState } from "react";
import { DataTable, type Column } from "../ui/DataTable";
import { StockScopeSelect, type StockScope } from "./StockScopeSelect";
import { PRODUCTION_PAGE_SIZE, dateCol, grouped, inDetails, kgCol, textCol } from "./columns";
import { useSiloStockReport } from "../../state/productionBatches";
import { SILO_SIZES, type SiloStockLine } from "@anagroci/contract/domain/calibration";

type Row = SiloStockLine & { n: number };

const LINE_LABELS: Record<SiloStockLine["kind"], string> = { in: "Sized in", cook: "Cooked" };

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
    grouped(kgCol("Sized in", (l) => l.inKg, { zeroAsDash: true }), "Stock"),
    ...SILO_SIZES.map((s) => grouped(kgCol(s.code, (l: Row) => l.sizes[s.key], { zeroAsDash: true }), "Cooked per size")),
    grouped(kgCol("Cooked", (l) => l.cookedKg, { zeroAsDash: true }), "Cooked per size"),
    grouped(kgCol("Adjusted qty", (l) => l.adjustedKg, { zeroAsDash: true }), "Cooked per size"),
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
