import { useState } from "react";
import { formatKg } from "./batchUi";
import { LotStatusPill } from "./CookingSection";
import { EntryList, type LotPermissions } from "./LotEntries";
import { NextStep } from "./NextStep";
import { StepCard } from "./StepCard";
import { openEntries } from "./OpenEntries";
import { PRODUCTION_PAGE_SIZE, grouped, kgCol, pctCol, textCol } from "./columns";
import { DataTable, type Column } from "../ui/DataTable";
import { Field, Select } from "../ui/Input";
import { Pill } from "../ui/Pill";
import { BORMA_MATERIALS } from "@anagroci/contract/domain/borma";
import { canColourSort, type CoolingCheckState } from "@anagroci/contract/domain/cooking";
import type { BatchLots, LotView } from "@anagroci/contract/types/lots";

/** QC-8's state, in its own words: the chart's "No" sends the trolleys back into the Borma. */
const CHECK_LABEL: Record<CoolingCheckState, string> = { not_checked: "Not checked yet", waiting: "Waiting for approval", ok: "OK", wait: "Back to Borma" };
const CHECK_TONE: Record<CoolingCheckState, string> = { not_checked: "system", waiting: "decision", ok: "entry", wait: "gap" };

/** The client's "Before Borma" columns say Rejection for file 18's Reject. */
const MATERIAL_WORD: Record<(typeof BORMA_MATERIALS)[number], string> = { Wholes: "Wholes", Pieces: "Pieces", Reject: "Rejection", Oil: "Oil" };

/**
 * Phase 6, the Borma ovens, as the client's files record it: each trolley weighed before and after (18. Borma Loss Tally
 * Sheet), each oven run (20. Borma Machine Monitoring), QC-8 after it (14. Final Output Analysis), and the Lot's summary
 * worked out from the trolleys (8. Borma Process Report).
 */
export function BormaSection({ data, can, onChanged }: { data: BatchLots; can: LotPermissions; onChanged: () => void }) {
  const [pickedCode, setPickedCode] = useState<string | null>(null);
  const lots = data.lots.filter((l) => canColourSort(l.status));
  // The oldest Lot not dried yet, else the newest.
  const lot = lots.find((l) => l.code === pickedCode) ?? lots.find((l) => l.status !== "dried") ?? lots.at(-1) ?? null;
  const of = (kind: string) => lot?.entries.filter((e) => e.kind === kind && e.status !== "rejected") ?? [];
  const waiting = lot?.entries.filter((e) => e.kind === "qc8" && e.status === "submitted") ?? [];
  const inOven = lot ? openEntries(lot, "borma_trolley").length : 0;
  const running = lot ? openEntries(lot, "borma_run").length : 0;
  const done = lot?.status === "dried" && waiting.length === 0;

  const nextText = !lot ? "Nothing to dry yet. A Lot arrives here once its day record is entered in Shelling."
    : can.canReview && waiting.length > 0 ? `Next: approve or reject the QC-8 sample${waiting.length === 1 ? "" : "s"} waiting for you on Lot ${lot.code}.`
    : lot.borma.trolleys === 0 ? `Next: in step 1, record each trolley of Lot ${lot.code} as it goes into the Borma: empty, then with its kernels.`
    : inOven > 0 ? `${inOven} trolley${inOven === 1 ? " is" : "s are"} in the Borma. Next: weigh ${inOven === 1 ? "it" : "each"} when ${inOven === 1 ? "it comes" : "they come"} out, in step 1.`
    : lot.bormaCheck === "wait" ? `QC-8 sent Lot ${lot.code} back to the Borma. Next: run it again, then the QFS Officer takes a new sample in step 3.`
    : lot.bormaCheck === "not_checked" ? `Next: in step 3, the QFS Officer takes a sample of Lot ${lot.code} after the Borma (QC-8).`
    : done ? `Lot ${lot.code} is dried. ${formatKg(lot.borma.toPacking)} went to packing and ${formatKg(lot.borma.toPeeling)} to peeling.`
    : `Nothing for you to do on Lot ${lot.code} right now.`;

  return (
    <div className="space-y-4">
      <NextStep done={Boolean(done)}>{nextText}</NextStep>
      {lot && (
        <>
          {lots.length > 1 && (
            <div className="max-w-sm">
              <Field label="Which Lot are you working on?">
                <Select value={lot.code} onChange={(e) => setPickedCode(e.target.value)}>
                  {lots.map((l) => <option key={l.code} value={l.code}>{l.code} · {formatKg(l.shelledKg)} shelled</option>)}
                </Select>
              </Field>
            </div>
          )}
          <h3 className="flex items-center gap-2 text-[15px] font-bold text-warmstone-900">Lot {lot.code} · {formatKg(lot.borma.beforeKg)} into the Borma <LotStatusPill status={lot.status} /></h3>
          <StepCard n={1} title="Trolleys, before and after the Borma" status={`${lot.borma.trolleys} trolley${lot.borma.trolleys === 1 ? "" : "s"}${inOven ? ` · ${inOven} in the Borma` : ""}`} active={lot.borma.trolleys === 0 || inOven > 0} done={lot.borma.trolleys > 0 && inOven === 0}>
            <EntryList kind="borma_trolley" lot={lot} can={can} onChanged={onChanged} />
          </StepCard>
          <StepCard n={2} title="Borma oven runs" status={`${of("borma_run").length} run${of("borma_run").length === 1 ? "" : "s"}${running ? ` · ${running} running` : ""}`} active={false} done={of("borma_run").length > 0 && running === 0}>
            <EntryList kind="borma_run" lot={lot} can={can} onChanged={onChanged} />
          </StepCard>
          <StepCard n={3} title="Quality after Borma (QC-8)" status={CHECK_LABEL[lot.bormaCheck]} active={lot.borma.trolleys > 0 && inOven === 0 && lot.bormaCheck !== "ok"} done={lot.bormaCheck === "ok"}>
            <div className="mb-3"><Pill tone={CHECK_TONE[lot.bormaCheck]} label={CHECK_LABEL[lot.bormaCheck]} /></div>
            <EntryList kind="qc8" lot={lot} can={can} onChanged={onChanged} />
          </StepCard>
        </>
      )}
      <StepCard n={4} title="Borma process report" status="Worked out by the app from the trolleys" active={false} done={false}>
        <BormaProcessReport lots={lots.filter((l) => l.borma.trolleys > 0)} />
      </StepCard>
    </div>
  );
}

/** The client's "8. Borma Process Report": a line per Lot, each material before and after, and the dry loss. */
function BormaProcessReport({ lots }: { lots: LotView[] }) {
  const columns: Column<LotView>[] = [
    grouped(textCol("Lot", (l) => l.code, { strong: true }), "Lot"),
    grouped(textCol("BIN No", (l) => l.factoryBin, { mono: true }), "Lot"),
    ...BORMA_MATERIALS.map((m) => grouped(kgCol(MATERIAL_WORD[m], (l: LotView) => l.borma.before[m], { zeroAsDash: true }), "Before Borma")),
    grouped(kgCol("Before Borma", (l) => l.borma.beforeKg, { strong: true }), "Before Borma"),
    ...BORMA_MATERIALS.map((m) => grouped(kgCol(`BK_${MATERIAL_WORD[m]}`, (l: LotView) => l.borma.after[m], { zeroAsDash: true }), "After Borma")),
    grouped(kgCol("After Borma", (l) => l.borma.afterKg, { strong: true }), "After Borma"),
    grouped(kgCol("Loss", (l) => l.borma.lossKg), "Loss"),
    grouped(pctCol("Dry loss %", (l) => l.borma.lossPct), "Loss"),
    grouped(kgCol("To packing", (l) => l.borma.toPacking, { zeroAsDash: true }), "Where it went"),
    grouped(kgCol("To peeling", (l) => l.borma.toPeeling, { zeroAsDash: true }), "Where it went"),
  ];
  return (
    <>
      <p className="text-[13px] text-warmstone-800 mb-3">After Borma counts only the trolleys weighed after; one still in the Borma is left out of the loss until it is weighed.</p>
      <DataTable pageSize={PRODUCTION_PAGE_SIZE} columns={columns} rows={[...lots].reverse()} keyFn={(l) => l.code} emptyTitle="No trolley yet" emptyHint="The report fills in as trolleys are recorded." />
    </>
  );
}
