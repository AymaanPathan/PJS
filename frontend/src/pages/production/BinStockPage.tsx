import { useState } from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "../../components/ui/PageHeader";
import { DataTable, type Column } from "../../components/ui/DataTable";
import { FilterBar } from "../../components/ui/FilterBar";
import { SearchSelect } from "../../components/ui/SearchSelect";
import { StatBlock } from "../../components/ui/StatBlock";
import { formatKg } from "../../components/production/batchUi";
import { PRODUCTION_PAGE_SIZE, dateCol, grouped, inDetails, kgCol, sentKgCol, textCol } from "../../components/production/columns";
import { loadHref } from "../../components/production/IntakeStage";
import { useBinStockReport } from "../../state/rcnReceipts";
import { ProductionFactorySwitcher } from "../../state/productionFactory";
import { formatDate } from "@anagroci/contract/domain/dateFormat";
import { binStockTotals, type BinStockLine } from "@anagroci/contract/domain/binStockReport";

const ALL = "";

/**
 * Production bin stock (user, 4 Dec 2026): the client's "3. RCN Stock Report" — RCN received into the production bins, sent
 * on to calibration, and what is left — for every production bin at the factory. Nothing is typed here: it is read off the
 * pallets, the day-end weights and "Send to silos" (contract domain/binStockReport.ts). "All production bins" is the Excel's
 * own single running total; one bin is that bin's ledger.
 */
export function BinStockPage() {
  const { report, loading, error } = useBinStockReport();
  const [bin, setBin] = useState(ALL);

  const lines = report ? (bin ? report.lines.filter((l) => l.factoryBin === bin) : binStockTotals(report.lines)) : [];
  // Newest first, as every table here: the stock now is on top.
  const rows = [...lines].reverse();
  const totalKg = report?.bins.reduce((n, b) => n + b.stockKg, 0) ?? 0;
  const pendingKg = report?.bins.reduce((n, b) => n + b.pendingGrossKg, 0) ?? 0;
  const pending = (l: BinStockLine) => l.pending && l.netKg === null;

  const columns: Column<BinStockLine>[] = [
    grouped(dateCol("Date", (l) => l.date), "Day"),
    grouped(textCol("Production bin", (l) => l.factoryBin, { mono: true, strong: true }), "Day"),
    grouped(kgCol("Opening", (l) => l.openingKg), "Stock"),
    grouped(kgCol("Received gross", (l) => l.grossKg, { zeroAsDash: true }), "RCN received"),
    inDetails(kgCol("Bags + pallets", (l) => l.bagsPalletKg, { pending }), "RCN received"),
    grouped(kgCol("Received net", (l) => l.netKg, { pending }), "RCN received"),
    grouped(kgCol("Dust + voids", (l) => l.dustVoidsKg, { pending, zeroAsDash: true }), "RCN received"),
    inDetails({
      ...textCol("Loads (BTM · source bin)", (l) => l.loads.map((x) => `BTM ${x.btmNo} · ${x.sourceBin}`).join(", ")),
      render: (l) => (l.loads.length
        ? <span className="flex flex-col gap-1">{l.loads.map((x) => <Link key={x.id} to={loadHref({ id: x.id, batchCode: x.batchCode })} className="font-semibold text-brand-700 hover:text-brand-800">BTM {x.btmNo} · {x.sourceBin} · {x.id}</Link>)}</span>
        : "-"),
    }, "RCN received"),
    grouped(sentKgCol("Sent to silos", (l) => l.sentKg, (l) => l.sentPendingGrossKg), "Calibration"),
    grouped(kgCol("Closing", (l) => l.closingKg, { strong: true }), "Stock"),
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        kicker="Production"
        title="Production bin stock"
        lede="RCN received into each production bin, sent on to calibration, and what is left: the RCN Stock Report, worked out from the weighing, the day-end weights and Send to silos. Nothing is typed here."
        actions={<ProductionFactorySwitcher />}
      />
      {error && <p role="alert" className="text-[13px] text-danger-700">{error}</p>}

      {report && (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
          <StatBlock icon="inventory" label="All production bins" value={formatKg(totalKg)} sub={pendingKg > 0 ? `net · ${formatKg(pendingKg)} gross waiting for day-end` : "net, in stock now"} tone="success" />
          {report.bins.map((b) => (
            <StatBlock key={b.factoryBin} icon="inventory_2" label={b.factoryBin} value={formatKg(b.stockKg)}
              sub={b.pendingGrossKg > 0 ? `+ ${formatKg(b.pendingGrossKg)} gross, net pending` : `last moved ${formatDate(b.lastDate)}`} />
          ))}
        </div>
      )}

      <p className="text-[12px] text-warmstone-500">
        Closing = opening + received net − dust and voids − sent to silos. Dust and voids come off in the production bin at day end; only the net goes to calibration.
        The client's Excel has no dust and voids column, so its closing reads higher by that amount. A day without its day-end weights shows its gross, with the net pending.
      </p>

      {!loading && (
        <DataTable
          toolbar={<FilterBar embedded>
            <div className="w-full sm:w-72">
              <SearchSelect
                id="bin-stock-bin" value={bin} clearable={false} aria-label="Production bin"
                options={[{ value: ALL, label: "All production bins (factory total)" }, ...(report?.bins ?? []).map((b) => ({ value: b.factoryBin, label: b.factoryBin }))]}
                onChange={setBin}
              />
            </div>
          </FilterBar>}
          columns={columns}
          rows={rows}
          keyFn={(l) => `${l.date}|${l.factoryBin}`}
          details={{ title: (l) => `${l.factoryBin || "All production bins"} · ${formatDate(l.date)}` }}
          pageSize={PRODUCTION_PAGE_SIZE}
          emptyTitle="No RCN in the production bins yet"
          emptyHint="A line shows here each day pallets go into a production bin or RCN is sent to the silos."
        />
      )}
    </div>
  );
}
