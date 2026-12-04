import { formatKg } from "./batchUi";
import { StepCard } from "./StepCard";
import { loadHref } from "./IntakeStage";
import { DataTable, type Column } from "../ui/DataTable";
import { isIntakeDone } from "@anagroci/contract/domain/rcnReceipt";
import { pctOfNet } from "@anagroci/contract/domain/rcnWeighing";
import type { RcnReceipt } from "@anagroci/contract/types/rcnReceipt";
import { PRODUCTION_PAGE_SIZE, inDetails, kgCol, textCol } from "./columns";


/**
 * The two reports the client keeps by hand for this phase, worked out from what was entered, so nobody types them:
 * "4. Calibration Process report" (a load's weights) and "5. Calibrated RCN Silos Stock report" (SiloStockReport.tsx,
 * shown on Cooking). "24. Wholes Manual Calibration" is the list of checks above. All three are in
 * the Excel download on the Batches page.
 */
export function CalibrationReportsStep({ n, receipts }: { n: number; receipts: RcnReceipt[] }) {
  // The loads that went straight into the silos with their own final weight (before 1 Dec 2026, or the tally sheet). Since
  // then a load goes into a production bin, whose dust and voids are its day-end's, and reaches the silos by a take-out.
  const loads = receipts.filter((r) => isIntakeDone(r.status) && r.weighing.source === "load").map((r) => ({ r, t: r.weighing }));
  type Load = (typeof loads)[number];

  const loadColumns: Column<Load>[] = [
    textCol("Load (BTM)", ({ r }) => r.btmNo, { strong: true }),
    textCol("From bin", ({ r }) => r.binCode, { mono: true }),
    kgCol("Gross", ({ t }) => t.grossKg),
    inDetails(kgCol("Bags and pallets", ({ t }) => t.bagsKg + t.palletKg)),
    kgCol("Net", ({ t }) => t.netKg),
    inDetails({ ...kgCol("Dust", ({ t }) => t.dustKg), render: ({ t }) => `${formatKg(t.dustKg)} · ${pctOfNet(t.dustKg, t.netKg).toFixed(2)} %` }),
    inDetails({ ...kgCol("Voids", ({ t }) => t.voidsKg), render: ({ t }) => `${formatKg(t.voidsKg)} · ${pctOfNet(t.voidsKg, t.netKg).toFixed(3)} %` }),
    kgCol("To the silos", ({ t }) => t.toSilosKg, { strong: true }),
  ];

  // The silo stock day by day moved to Cooking (user, 4 Dec 2026), as cooking is what empties the silos: so this step only
  // shows for a run that has such loads.
  if (loads.length === 0) return null;

  return (
    <StepCard n={n} title="Reports" status="Worked out from what was entered · nothing to type" active={false} done={false}>
      {/* Only a run with such loads (user, 4 Dec 2026: "do we need this?"): loads weighed since 1 Dec are in the production
          bins table, so for a new run this report is always empty. */}
      <h4 className="text-[13px] font-bold text-warmstone-900">Calibration process, load by load</h4>
      <p className="text-[12px] text-warmstone-500 mt-1 mb-2">Loads weighed before 1 Dec 2026 or uploaded from the tally sheet, with their own empty pallets, dust and voids. To the silos = net − dust − voids.</p>
      <DataTable pageSize={PRODUCTION_PAGE_SIZE} columns={loadColumns} rows={loads} keyFn={({ r }) => r.id} details={{ title: ({ r }) => `${r.id} · BTM ${r.btmNo}` }} openHref={({ r }) => loadHref(r)} openLabel="Open RCN receipt" />
    </StepCard>
  );
}
