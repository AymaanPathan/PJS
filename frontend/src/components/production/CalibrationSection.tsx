import { formatKg } from "./batchUi";
import { CalibrationReportsStep } from "./CalibrationReports";
import { CheckSilosStep, silosToCheck, type CalibrationPermissions } from "./SizingChecks";
import { NextStep } from "./NextStep";
import { Button } from "../ui/Button";
import { StatBlock } from "../ui/StatBlock";
import { nextCalibrationStep } from "@anagroci/contract/domain/calibration";
import type { BatchCalibration } from "@anagroci/contract/types/calibration";
import type { BatchDetail } from "@anagroci/contract/types/productionBatch";
import type { RcnReceipt } from "@anagroci/contract/types/rcnReceipt";

const silos = (n: number) => `${n} silo${n === 1 ? "" : "s"}`;

/**
 * The silo half of "Intake & Calibration", below the production bins. Nobody weighs the 9 silos one by one (decision, Nov
 * 2026), so the silos are one total: what is sent from the production bins (and a load with its own final weight, from an
 * upload), less what is cooked. What is left here is the silos' total, the QC-2 checks and moving nuts after a failed one.
 */
export function CalibrationSection({ batch, receipts, calibration, can, onChanged, onGoToCooking }: {
  batch: BatchDetail;
  receipts: RcnReceipt[];
  calibration: BatchCalibration;
  can: CalibrationPermissions;
  onChanged: () => void;
  onGoToCooking: () => void;
}) {
  const stock = calibration.silos.stockKg;
  const checksWaiting = calibration.sizingChecks.filter((c) => c.status === "submitted").length;
  const toCheck = silosToCheck(calibration).length;
  // No "fix a failed silo" step (user, 4 Dec 2026): moving nuts between silos is in no client workbook, only in
  // Production-Module_Phases.pdf. A failed check is shown on the check itself and holds nothing back.
  const next = nextCalibrationStep({ canSize: can.canSize, canCheck: can.canCheck, checksWaiting, failedSilos: 0, silosToCheck: toCheck });
  const ready = stock > 0 && checksWaiting === 0 && toCheck === 0;

  const nextText =
    next === "check" ? (can.canSize && checksWaiting > 0 ? "Next: in step 1, approve or reject the silo check that is waiting for you." : `Next: in step 1, check the ${silos(toCheck)} whose nuts were moved.`)
    : ready ? `This run has ${formatKg(stock)} in the silos, ready for Cooking.`
    : stock > 0 ? "Nothing for you to do here right now. The Production Incharge or the QFS Officer does the next job."
    : "Nothing in the silos yet. Send RCN from a production bin above.";

  const checkStatus = checksWaiting > 0 ? `${checksWaiting} waiting for approval`
    : toCheck > 0 ? `${silos(toCheck)} to check again`
    : calibration.sizingChecks.length === 0 ? "No silo checked yet"
    : "No silo waiting for a check";

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-[15px] font-bold text-warmstone-900">Silos</h3>
        <p className="text-[12px] text-warmstone-500 mt-0.5">
          RCN sent from the production bins, sorted by size into the 9 silos. Only the total is tracked, not each silo.
        </p>
      </div>
      <NextStep done={ready} action={ready && <Button variant="secondary" icon="arrow_forward" onClick={onGoToCooking}>Go to Cooking</Button>}>{nextText}</NextStep>
      <SiloStock calibration={calibration} />
      <CheckSilosStep n={1} batch={batch} calibration={calibration} can={can} active={next === "check"} status={checkStatus} done={false} onChanged={onChanged} />
      <CalibrationReportsStep n={2} receipts={receipts} />
    </div>
  );
}

/** "Silo stock = calibrated in − cooked", for this production run only: each run's stock is its own. */
function SiloStock({ calibration }: { calibration: BatchCalibration }) {
  const { inKg, cookedKg, stockKg, pendingGrossKg } = calibration.silos;
  return (
    <div className="grid sm:grid-cols-3 gap-4">
      <StatBlock icon="input" label="Sent in" value={formatKg(inKg)} sub="from the production bins" />
      <StatBlock icon="outdoor_grill" label="Cooked" value={formatKg(cookedKg)} sub="this run's Lots" />
      <StatBlock
        icon="move_down" label="In the silos now" value={formatKg(stockKg)} tone={stockKg > 0 ? "success" : "default"}
        sub={pendingGrossKg > 0 ? `of it ${formatKg(pendingGrossKg)} gross, net pending` : "sent in − cooked"}
      />
    </div>
  );
}
