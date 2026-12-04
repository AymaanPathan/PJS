import { useState } from "react";
import { formatKg } from "./batchUi";
import { SiloTiles } from "./SiloTiles";
import { StockScopeSelect, type StockScope } from "./StockScopeSelect";
import { PRODUCTION_PAGE_SIZE, dateCol, grouped, inDetails, kgCol, textCol } from "./columns";
import { DataTable, type Column } from "../ui/DataTable";
import { Card, CardTitle } from "../ui/Card";
import { useCoolingStockReport } from "../../state/productionBatches";
import { COOLING_SILOS, type CoolingStockLine } from "@anagroci/contract/domain/cooking";

type Row = CoolingStockLine & { n: number };
const LINE_LABELS: Record<CoolingStockLine["kind"], string> = { in: "Cooked in", out: "Shelled out" };

/**
 * The 14 cooling silos (file 17's "Silo Name"), shared by every run: what each holds now, and the Daily production report's
 * "Cooling Silos Stock Report" (a Lot in on the days it is cooked, out as it is shelled). Nothing is typed here.
 */
export function CoolingSilos({ runLines }: { runLines: CoolingStockLine[] }) {
  const [scope, setScope] = useState<StockScope>("run");
  const { report, error } = useCoolingStockReport();
  const lines = scope === "run" ? runLines : (report?.lines ?? []);
  const rows: Row[] = lines.map((l, n) => ({ ...l, n })).reverse();
  const extra = (report?.silos ?? []).filter((s) => !COOLING_SILOS.includes(s.silo));
  const tiles = [...COOLING_SILOS.map((name) => report?.silos.find((s) => s.silo === name) ?? { silo: name, kg: 0, lotCodes: [] }), ...extra]
    .map((s) => ({ name: s.silo || "No silo given", kg: s.kg, sub: s.lotCodes.join(", ") }));
  const nowKg = (report?.silos ?? []).reduce((n, s) => n + s.kg, 0);

  const columns: Column<Row>[] = [
    grouped(dateCol("Date", (l) => l.date), "Line"),
    grouped(textCol("Line", (l) => LINE_LABELS[l.kind]), "Line"),
    (scope === "factory" ? grouped : inDetails)(textCol("Production run", (l) => l.batchCode, { mono: true }), "Line"),
    grouped(textCol("Lot", (l) => l.lotCode, { strong: true }), "Line"),
    grouped(kgCol("Opening", (l) => l.openingKg), "Stock"),
    grouped(kgCol("Cooked in", (l) => l.inKg, { zeroAsDash: true }), "Stock"),
    grouped(kgCol("Shelled out", (l) => l.outKg, { zeroAsDash: true }), "Stock"),
    grouped(kgCol("Closing", (l) => l.closingKg, { strong: true }), "Stock"),
  ];

  return (
    <Card>
      <div className="px-5 pt-4 pb-3 border-b border-warmstone-100">
        <CardTitle>Cooling silos</CardTitle>
        <p className="text-[12px] text-warmstone-500 mt-0.5">
          Each cooker load goes into one of the 14 cooling silos, as the cooker log says. A Lot rests there until it is shelled, which empties its silos.
        </p>
      </div>
      <div className="px-5 pt-4 pb-5 space-y-5">
        {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
        <div>
          <div className="flex items-baseline justify-between gap-3 flex-wrap">
            <h4 className="text-[13px] font-bold text-warmstone-900">In each cooling silo now</h4>
            <p className="text-[12px] text-warmstone-500">Whole factory · {formatKg(nowKg)} in Lots not yet shelled</p>
          </div>
          <SiloTiles tiles={tiles} wide />
          {(report?.beingShelled.length ?? 0) > 0 && (
            <p className="text-[12px] text-warmstone-500 mt-2">
              Being shelled, not counted above: {report!.beingShelled.map((b) => `Lot ${b.lotCode} (${formatKg(b.leftKg)} left)`).join(" · ")}. Nobody records which of its silos went first.
            </p>
          )}
        </div>
        <div>
          <h4 className="text-[13px] font-bold text-warmstone-900">Cooling silo stock</h4>
          <p className="text-[12px] text-warmstone-500 mt-1 mb-2">The Cooling Silos Stock Report, newest line first. Closing = opening + cooked in − shelled out.</p>
          <DataTable
            toolbar={<StockScopeSelect id="cooling-stock-scope" value={scope} onChange={setScope} />}
            pageSize={PRODUCTION_PAGE_SIZE}
            columns={columns}
            rows={rows}
            keyFn={(l) => String(l.n)}
            details={{ title: (l) => `${LINE_LABELS[l.kind]} · Lot ${l.lotCode}` }}
            emptyTitle="Nothing has been cooked yet"
          />
        </div>
      </div>
    </Card>
  );
}
