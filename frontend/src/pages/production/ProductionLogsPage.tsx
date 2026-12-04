import { useState } from "react";
import { PageHeader } from "../../components/ui/PageHeader";
import { FilterBar } from "../../components/ui/FilterBar";
import { DateRangeInputs, type DateRange } from "../../components/ui/DateRangeInputs";
import { ActivityLog } from "../../components/logs/ActivityLog";
import { lastThirtyDays } from "../../components/logs/logRange";
import { ProductionFactorySwitcher } from "../../state/productionFactory";
import { useProductionLogs } from "../../state/rcnReceipts";

/**
 * Production's Logs page (user, 1 Dec 2026: "add logs of production as well ... displayed to admin and production incharge"):
 * every saved change at the factory's production, newest first, as the warehouse's Logs page lists its own. The run and its
 * bins, each load and its quality checks, the weighing, and everything after it on the factory floor. Read-only: the log is
 * written by the saves themselves. The server keeps every other role off it.
 */
export function ProductionLogsPage() {
  const [range, setRange] = useState<DateRange>(lastThirtyDays);
  const log = useProductionLogs(range.from, range.to);

  return (
    <>
      <PageHeader
        kicker="Production"
        title="Logs"
        lede="Every saved change in production - runs, loads, quality checks, weighing and the factory floor: who made it, when and how."
        actions={<ProductionFactorySwitcher />}
      />
      <FilterBar>
        <DateRangeInputs value={range} onChange={setRange} />
      </FilterBar>
      <div className="mt-4">
        <ActivityLog
          other={log.rows}
          loading={log.loading}
          error={log.error}
          emptyHint="Every saved change in production shows here, with who made it and when."
        />
      </div>
    </>
  );
}
