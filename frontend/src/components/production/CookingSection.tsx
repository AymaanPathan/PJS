import { useState, type FormEvent, type ReactNode } from "react";
import { formatKg } from "./batchUi";
import { EntryList, type LotPermissions } from "./LotEntries";
import { openEntries } from "./OpenEntries";
import { NextStep } from "./NextStep";
import { SiloStockReport } from "./SiloStockReport";
import { CoolingSilos } from "./CoolingSilos";
import { CookingFiles } from "./CookerLogUpload";
import { CookerBoard } from "./CookerBoard";
import { SiloTiles } from "./SiloTiles";
import { Button } from "../ui/Button";
import { DataTable, type Column } from "../ui/DataTable";
import { DateInput } from "../ui/DateInput";
import { EmptyState } from "../ui/EmptyState";
import { Field, Input, inputClass } from "../ui/Input";
import { Modal } from "../ui/Modal";
import { Card, CardTitle } from "../ui/Card";
import { IconButton } from "../ui/IconButton";
import { Pill } from "../ui/Pill";
import { SearchSelect } from "../ui/SearchSelect";
import { StatBlock } from "../ui/StatBlock";
import { StepMark, type StepState } from "../ui/StepNav";
import { api, ApiError } from "../../repository/api";
import { SILO_SIZES } from "@anagroci/contract/domain/calibration";
import {
  COOLING_HOURS, LOT_STATUS_LABELS, canShell, coolingError, hoursBetween, nextCookingStep, nextLotCode, startLotError, type LotStatus,
} from "@anagroci/contract/domain/cooking";
import { formatDate, todayIso } from "@anagroci/contract/domain/dateFormat";
import type { BatchCalibration } from "@anagroci/contract/types/calibration";
import type { BatchLots, LotEntryView, LotView } from "@anagroci/contract/types/lots";
import { PRODUCTION_PAGE_SIZE, dateCol, kgCol, numCol, statusCol, textCol } from "./columns";

const STATUS_TONE: Record<LotStatus, string> = { cooking: "decision", cooling: "decision", ready: "entry", shelled: "term", colour_sorted: "term", dried: "term" };
export const LotStatusPill = ({ status }: { status: LotStatus }) => <Pill tone={STATUS_TONE[status]} label={LOT_STATUS_LABELS[status]} />;

/** The Lot this person should be looking at: the oldest with something left to do in this phase, or else the newest. */
const firstOpen = (lots: LotView[]) => lots.find((l) => l.status === "cooking" || l.status === "cooling") ?? lots.at(-1) ?? null;

const cookerLoads = (lot: LotView) => lot.entries.filter((e) => e.kind === "cooker_log" && e.status !== "rejected");

const stepOf = (lot: LotView, can: LotPermissions) => nextCookingStep({
  ...can, cookerLoads: cookerLoads(lot).length, inCooling: lot.coolingAt !== null, cooling: lot.coolingCheck,
});

/** Now, as the floor types times: "YYYY-MM-DDTHH:MM", local. */
const nowLocal = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${todayIso()}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** Hours still to rest in the cooling silos; 0 once its 24 hours are up. */
const restLeft = (lot: LotView) => (lot.coolingAt ? Math.max(0, COOLING_HOURS - hoursBetween(lot.coolingAt, nowLocal())) : null);

/**
 * Phase 3: the run's Lots in one list, and the Lot picked there as one card that follows its journey: cook it (its
 * cooker loads, each into a cooling silo), cooking finished (its 24 hours of rest start), check it (QC-4), then Shelling. The floor knows the
 * kg per silo only after cooking, by adding up the cooker loads (client, Dec 2026), so a Lot starts with its date,
 * number and production bin only.
 */
export function CookingSection({ batchCode, data, calibration, can, onChanged, onGoToShelling }: {
  batchCode: string;
  data: BatchLots;
  calibration: BatchCalibration;
  can: LotPermissions;
  onChanged: () => void;
  onGoToShelling: () => void;
}) {
  const [pickedCode, setPickedCode] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const lot = data.lots.find((l) => l.code === pickedCode) ?? firstOpen(data.lots);
  const step = lot ? stepOf(lot, can) : "none";
  const inSilosKg = calibration.silos.stockKg;
  // Usually one Lot cooks at a time (file 17: 45 Lots on 45 days); not enforced (user, 5 Dec 2026).
  const stillCooking = data.lots.filter((l) => l.coolingAt === null);
  const ready = lot !== null && canShell(lot.status);

  const nextText =
    data.lots.length === 0
      ? (inSilosKg > 0 ? (can.canFloor ? `Next: start the first Lot. This run has ${formatKg(inSilosKg)} in the silos ready to cook.` : "Nothing for you to do yet. The first Lot still has to be started.") : "Nothing to do yet. Nuts arrive here once they are sent to the silos in Intake & Calibration.")
    : step === "cooker_log" ? `Next: add the cooker loads of Lot ${lot!.code} as they are cooked.`
    : step === "cooling" ? `Lot ${lot!.code} is cooking. Add each cooker load; when the last one is done, press Cooking finished.`
    : step === "qc4" ? (can.canReview && lot!.coolingCheck === "waiting" ? `Next: approve or reject the moisture and temperature check of Lot ${lot!.code}.` : `Next: check the moisture and temperature (QC-4) of Lot ${lot!.code}.`)
    : ready ? `Lot ${lot!.code} (${formatKg(lot!.totalKg)}) is cooked, cooled and ready for Shelling.`
    : lot!.coolingAt && restLeft(lot!)! > 0 ? `Lot ${lot!.code} is resting in its cooling silos: ${restLeft(lot!)!.toFixed(1)} hours to go before its check.`
    : `Nothing for you to do on Lot ${lot!.code} right now. The Production Incharge or the QFS Officer does the next job.`;

  const lotColumns: Column<LotView>[] = [
    textCol("Lot", (l) => l.code, { strong: true }),
    textCol("Production bin", (l) => l.factoryBin ?? "-"),
    dateCol("Started on", (l) => l.date),
    numCol("Cooker loads", (l) => cookerLoads(l).length),
    kgCol("Cooked", (l) => l.totalKg, { strong: true, zeroAsDash: true }),
    statusCol("Status", (l) => LOT_STATUS_LABELS[l.status], (l) => <LotStatusPill status={l.status} />),
  ];
  const startButton = can.canFloor && <Button icon="add" disabled={inSilosKg <= 0} onClick={() => setStarting(true)}>Start a Lot</Button>;

  return (
    <div className="space-y-4">
      <NextStep done={ready && step === "none"} action={ready && step === "none" && <Button variant="secondary" icon="arrow_downward" onClick={onGoToShelling}>Go to Shelling</Button>}>{nextText}</NextStep>

      <Card>
        <div className="px-5 pt-4 pb-3 flex items-center gap-3 flex-wrap border-b border-warmstone-100">
          <div className="min-w-0 flex-1">
            <CardTitle>Lots of this run</CardTitle>
            <p className="text-[12px] text-warmstone-500 mt-0.5">
              {data.lots.length === 0 ? "One Lot is one day's cooking." : `${data.lots.length} Lot${data.lots.length === 1 ? "" : "s"} · ${formatKg(data.lots.reduce((n, l) => n + l.totalKg, 0))} cooked · ${formatKg(inSilosKg)} left in the silos`}
            </p>
          </div>
          <CookingFiles batchCode={batchCode} canUpload={can.canFloor} onChanged={onChanged} />
          {data.lots.length > 0 && startButton}
        </div>
        <div className="px-5 pt-4 pb-5">
          {data.lots.length === 0
            ? <EmptyState title="No Lot yet" hint="A Lot is one day's cooking. Start it with its date, number and the production bin being cooked; its kg add up from the cooker loads. Or upload the floor's cooker log (file 17): its Lots start by themselves." action={startButton || undefined} />
            : (
              <>
                <DataTable pageSize={PRODUCTION_PAGE_SIZE} columns={lotColumns} rows={[...data.lots].reverse()} keyFn={(l) => l.code} onRowClick={(l) => setPickedCode(l.code)} selectedKey={lot?.code ?? null} />
                <p className="text-[12px] text-warmstone-500 mt-2">
                  {stillCooking.length > 1 ? `${stillCooking.length} Lots are cooking (${stillCooking.map((l) => l.code).join(", ")}). ` : ""}Click a Lot to open it below.
                </p>
              </>
            )}
        </div>
      </Card>

      {lot && <LotJourney key={lot.code} lot={lot} data={data} can={can} stillCooking={stillCooking} onChanged={onChanged} />}

      <CoolingSilos runLines={data.coolingLines} />

      <Card>
        <div className="px-5 pt-4 pb-3 border-b border-warmstone-100">
          <CardTitle>Silo stock</CardTitle>
          <p className="text-[12px] text-warmstone-500 mt-0.5">
            How much RCN is in the size silos, newest line first. Each line is one movement: calibrated RCN going into the silos, or a Lot taken out to cooking. Closing = opening + into the silos − out to cooking − adjusted qty, as in the client's Calibrated RCN Silos Stock report.
          </p>
        </div>
        <div className="px-5 pt-4 pb-5"><SiloStockReport runLines={calibration.siloLines} /></div>
      </Card>

      {starting && (
        <Modal title="Start a Lot" onClose={() => setStarting(false)}>
          <StartLotForm batchCode={batchCode} data={data} calibration={calibration} onSaved={(code) => { setPickedCode(code); setStarting(false); onChanged(); }} />
        </Modal>
      )}
    </div>
  );
}

/** One stage of a Lot's journey on the timeline: its mark, joined to the next by a line, and its work beside it. */
function Stage({ n, state, title, sub, last, children }: { n: number; state: StepState; title: string; sub: string; last?: boolean; children: ReactNode }) {
  return (
    <li className="flex gap-4">
      <div className="flex flex-col items-center">
        <StepMark n={n} state={state} />
        {!last && <span aria-hidden className="w-px flex-1 bg-warmstone-200 my-1" />}
      </div>
      <div className={`min-w-0 flex-1 ${last ? "" : "pb-6"}`}>
        <div className="flex items-baseline gap-2 flex-wrap">
          <h4 className={`text-[13px] font-bold ${state === "later" ? "text-warmstone-400" : "text-warmstone-900"}`}>{title}</h4>
          <span className="text-[12px] text-warmstone-500">{sub}</span>
          {state === "current" && <Pill tone="term" label="Do this now" />}
        </div>
        <div className="mt-3">{children}</div>
      </div>
    </li>
  );
}

/**
 * One Lot, start to finish, on one page: its header and figures, then its journey as a timeline (cook, cool, check),
 * every stage open so nothing hides behind a click (user, 5 Dec 2026). Its waste water step went (7 Dec 2026): no client file has it.
 */
function LotJourney({ lot, data, can, stillCooking, onChanged }: { lot: LotView; data: BatchLots; can: LotPermissions; stillCooking: LotView[]; onChanged: () => void }) {
  const next = stepOf(lot, can);
  const loads = cookerLoads(lot);
  const cooled = lot.coolingAt !== null;
  const left = restLeft(lot);
  // Cookers are the factory's, not the Lot's: what is in them comes from every Lot of the run.
  const runLoads = data.lots.flatMap((l) => l.entries);
  const lotChoices = stillCooking.map((l) => ({ code: l.code, startValues: l.factoryBin ? { binNo: l.factoryBin } : undefined }));

  return (
    <Card highlight={next !== "none"}>
      <LotHeader lot={lot} factoryBins={data.factoryBins} canEdit={can.canFloor && !cooled} onChanged={onChanged} />
      <div className="px-5 pt-4 pb-5 space-y-6">
        <LotFigures lot={lot} loads={loads.length} left={left} />
        <ol aria-label={`Steps of Lot ${lot.code}`} className="border-t border-warmstone-100 pt-5">
          <Stage n={1} title="Cook" state={cooled ? "done" : next === "cooker_log" || next === "cooling" ? "current" : "todo"}
            sub={cooled ? `${loads.length} cooker loads · cooking finished ${formatCoolingAt(lot.coolingAt!)}` : "Add a line for each cooker load as it is cooked (about 800 kg). The kg by silo above add up from them."}>
            {!cooled && <div className="mb-4"><CookerBoard lot={lot} runLoads={runLoads} lots={lotChoices} canEdit={can.canFloor} onChanged={onChanged} /></div>}
            <EntryList
              kind="cooker_log" lot={lot} can={can} closed={cooled} choices={{ binNo: data.factoryBins }} hideHelp
              startValues={lot.factoryBin ? { binNo: lot.factoryBin } : undefined}
              // A load goes to a Lot still cooking: this one, unless another is chosen in the form.
              lots={lotChoices} runLoads={runLoads}
              onChanged={onChanged}
            />
            {loads.length > 0 && lot.runs[0] && (can.canFloor || lot.adjustedKg > 0) && <AdjustedQuantity runId={lot.runs[0].id} value={lot.runs[0].adjustedKg ?? ""} canEdit={can.canFloor && !cooled} onChanged={onChanged} />}
          </Stage>
          <Stage n={2} title="Cool" state={cooled ? "done" : loads.length ? "todo" : "later"}
            sub={cooled ? `${silosText(lot)} · ${left! > 0 ? `${left!.toFixed(1)} h of ${COOLING_HOURS} h left` : `${COOLING_HOURS} h done`}` : loads.length ? `${silosText(lot)} so far. When the last cooker load is done, press Cooking finished: its ${COOLING_HOURS} hours start then.` : "Each cooker load goes into a cooling silo."}>
            {loads.length > 0 || cooled ? <CoolingStep lot={lot} canEdit={can.canFloor} onChanged={onChanged} /> : null}
          </Stage>
          <Stage n={3} last title="Check (QC-4)" state={lot.coolingCheck === "ok" ? "done" : lot.coolingCheck === "waiting" ? "waiting" : next === "qc4" ? "current" : cooled ? "todo" : "later"}
            sub={lot.coolingCheck === "ok" ? "OK: ready for shelling" : lot.coolingCheck === "wait" ? "Wait: check again" : lot.coolingCheck === "waiting" ? "Waiting for approval" : cooled ? (left! > 0 ? `Moisture and temperature, after ${COOLING_HOURS} h in the cooling silos` : "Due now: moisture and temperature") : `Moisture and temperature, after ${COOLING_HOURS} h in the cooling silos.`}>
            {cooled ? <EntryList kind="qc4" lot={lot} can={can} hideHelp onChanged={onChanged} /> : null}
          </Stage>
        </ol>
      </div>
    </Card>
  );
}

export const formatCoolingAt = (at: string) => `${formatDate(at.slice(0, 10))} ${at.slice(11)}`;

/** The Lot's name, status and where it came from; its start correctable, and the Lot removable, until it cools. */
function LotHeader({ lot, factoryBins, canEdit, onChanged }: { lot: LotView; factoryBins: string[]; canEdit: boolean; onChanged: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const start = lot.runs[0];
  const reportRows = lot.runs.filter((r) => SILO_SIZES.some((s) => r.sizes[s.key]));

  async function remove(id: number) {
    const last = lot.runs.length === 1;
    if (!window.confirm(last ? `Remove Lot ${lot.code}? Its cooker loads and other records are removed with it, and their kg go back to the silos.` : "Remove this cooking report row? Its kg go back to the silos.")) return;
    setError(null);
    try {
      await api.deleteCookRun(id);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  }

  return (
    <div className="px-5 pt-4 pb-3 border-b border-warmstone-100 space-y-3">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <CardTitle>Lot {lot.code}</CardTitle>
            <LotStatusPill status={lot.status} />
          </div>
          <p className="text-[12px] text-warmstone-500 mt-0.5">{lot.factoryBin ? `From production bin ${lot.factoryBin}` : "No production bin given"} · Started {formatDate(lot.date)}</p>
        </div>
        {canEdit && start && !editing && (
          <span className="flex items-center gap-1">
            <Button variant="secondary" icon="edit" onClick={() => setEditing(true)}>Correct the start</Button>
            <IconButton icon="delete" label={`Remove Lot ${lot.code}`} onClick={() => remove(start.id)} />
          </span>
        )}
      </div>
      {editing && start && <CorrectRunForm runId={start.id} lotCode={lot.code} factoryBins={factoryBins} factoryBin={lot.factoryBin ?? ""} date={start.date} onDone={(saved) => { setEditing(false); if (saved) onChanged(); }} />}
      {canEdit && reportRows.length > 0 && (
        <ul className="divide-y divide-warmstone-100">
          {reportRows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-[13px] text-warmstone-800 tabular-nums">
              <span>Cooking report row {formatDate(r.date)} · <b>{formatKg(r.totalKg)}</b> <span className="text-[12px] text-warmstone-500">· {SILO_SIZES.filter((s) => r.sizes[s.key]).map((s) => `${s.code}: ${r.sizes[s.key]} kg`).join(" · ")}</span></span>
              <IconButton icon="delete" label={`Remove the cooking report row of ${formatDate(r.date)}`} onClick={() => remove(r.id)} />
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
    </div>
  );
}

/** The 9 silos' kg for a Lot, largest size first: a "-" where nothing was cooked. */
function SiloStrip({ sizes, loads }: { sizes: LotView["sizes"]; loads?: LotEntryView[] }) {
  return <SiloTiles tiles={SILO_SIZES.map((s) => ({ name: s.code, kg: sizes[s.key], sub: loads ? `${loads.filter((e) => e.values.size === s.key).length} loads` : undefined }))} />;
}

/** The cooling silos a Lot's cooker loads went into, each with its kg and loads. */
function CoolingSiloStrip({ lot }: { lot: LotView }) {
  if (!lot.coolingSilos.length) return lot.coolingSilo ? <p className="text-[13px] text-warmstone-800">Cooling silo <b>{lot.coolingSilo}</b>, as uploaded.</p> : null;
  return <SiloTiles wide tiles={lot.coolingSilos.map((c) => ({ name: c.silo || "No silo given", kg: c.kg, sub: `${c.loads} load${c.loads === 1 ? "" : "s"}` }))} />;
}

const silosText = (lot: LotView) => {
  const n = lot.coolingSilos.filter((c) => c.silo).length;
  return n ? `In ${n} cooling silo${n === 1 ? "" : "s"}` : lot.coolingSilo ? `In cooling silo ${lot.coolingSilo}` : "No cooling silo yet";
};

/** What the Lot has cooked: its total and loads, its cooling, and its kg by silo, all worked out from its records. */
function LotFigures({ lot, loads, left }: { lot: LotView; loads: number; left: number | null }) {
  const from = lot.sizesFrom === "cooker_log" ? "Added up from its cooker loads." : lot.sizesFrom === "cooking_report" ? "As the uploaded cooking report gives them." : "No cooker loads yet.";
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatBlock icon="scale" label="Cooked" value={formatKg(lot.totalKg)} />
        <StatBlock icon="local_fire_department" label="Cooker loads" value={loads.toLocaleString("en-US")} sub={loads ? `${lot.cookedSizes.length} size${lot.cookedSizes.length === 1 ? "" : "s"}` : "None yet"} />
        <StatBlock icon="ac_unit" label="Cooling silos" value={String(lot.coolingSilos.filter((c) => c.silo).length || (lot.coolingSilo ? 1 : 0))} sub={lot.coolingAt ? (left! > 0 ? `${left!.toFixed(1)} h of ${COOLING_HOURS} h left` : `${COOLING_HOURS} h done · since ${formatCoolingAt(lot.coolingAt)}`) : "Cooking not finished yet"} />
        {lot.adjustedKg > 0 && <StatBlock icon="tune" label="Adjusted quantity" value={formatKg(lot.adjustedKg)} sub="Cooled and shelled with the rest" />}
      </div>
      <div>
        <div className="flex items-baseline justify-between gap-3 flex-wrap">
          <h4 className="text-[13px] font-bold text-warmstone-900">Kg by silo</h4>
          <p className="text-[12px] text-warmstone-500">{from}</p>
        </div>
        <SiloStrip sizes={lot.sizes} loads={cookerLoads(lot)} />
        {lot.cookNotes.map((n) => <p key={n} className="text-[12px] text-ambernut-800 mt-2">{n}</p>)}
      </div>
    </div>
  );
}

/**
 * The cooking report's Adjusted Quantity, known only once the day's cooking is done, so it is entered at the end of the
 * Cook step, never when the Lot starts. Correctable until the Lot cools.
 */
function AdjustedQuantity({ runId, value, canEdit, onChanged }: { runId: number; value: string; canEdit: boolean; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [kg, setKg] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.updateCookRun(runId, { adjustedKg: kg });
      setEditing(false);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <div className="mt-4 flex items-center justify-between gap-3 flex-wrap">
        <p className="text-[13px] text-warmstone-800">Adjusted quantity: <b className="tabular-nums">{Number(value) > 0 ? formatKg(Number(value)) : "none"}</b> <span className="text-[12px] text-warmstone-500">· kg taken from the silos under no size, once the day's cooking is done</span></p>
        {canEdit && <Button variant="secondary" icon="edit" onClick={() => { setKg(value); setEditing(true); }}>{Number(value) > 0 ? "Correct it" : "Enter it"}</Button>}
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="mt-4 rounded-xl border border-warmstone-200 bg-warmstone-50 p-3 space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Adjusted quantity (kg)" hint={ADJUSTED_HINT}><Input numeric value={kg} onChange={(e) => setKg(e.target.value)} /></Field>
      </div>
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={() => setEditing(false)}>Cancel</Button>
        <Button type="submit" icon="check" disabled={saving}>Save</Button>
      </div>
    </form>
  );
}

const ADJUSTED_HINT = "The cooking report's Adjusted Quantity: kg taken from the silos under no size. Leave blank if none. What it covers is still to be confirmed with the client; in the Excel it is cooled and shelled with the rest of the Lot.";

/** A Lot's start, corrected: its date and production bin. */
function CorrectRunForm({ runId, lotCode, factoryBins, factoryBin: startBin, date: startDate, onDone }: { runId: number; lotCode: string; factoryBins: string[]; factoryBin: string; date: string; onDone: (saved: boolean) => void }) {
  const [factoryBin, setFactoryBin] = useState(startBin);
  const [date, setDate] = useState(startDate);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.updateCookRun(runId, { date, factoryBin });
      onDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-xl border border-warmstone-200 bg-warmstone-50 p-3 space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Date"><DateInput value={date} onChange={setDate} className={inputClass} /></Field>
        <BinChoice id={`lot-bin-${lotCode}`} value={factoryBin} bins={factoryBins} onChange={setFactoryBin} />
      </div>
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={() => onDone(false)}>Cancel</Button>
        <Button type="submit" icon="check" disabled={saving}>Save</Button>
      </div>
    </form>
  );
}

/** The production bin a Lot is cooked from: one of the run's, as the cooking report's "BIN No". */
function BinChoice({ id, value, bins, onChange }: { id: string; value: string; bins: string[]; onChange: (v: string) => void }) {
  return (
    <div>
      <span className="block text-[12px] font-semibold text-warmstone-700 mb-1.5">Production bin *</span>
      <SearchSelect id={id} value={value} options={bins} onChange={onChange} clearable={false} placeholder="Choose a production bin…" aria-label="Production bin" />
      <p className="text-[12px] text-warmstone-500 mt-1">{bins.length ? "The bin whose nuts are being cooked. Usually the same as the last Lot." : "This run has no production bin yet: weigh a load into one first."}</p>
    </div>
  );
}

function StartLotForm({ batchCode, data, calibration, onSaved }: { batchCode: string; data: BatchLots; calibration: BatchCalibration; onSaved: (code: string) => void }) {
  const [date, setDate] = useState(todayIso());
  const [typedCode, setTypedCode] = useState<string | null>(null);
  // Usually the bin of the last Lot: the factory empties one production bin at a time.
  const [factoryBin, setFactoryBin] = useState(data.suggestedBin ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const code = typedCode ?? (date ? nextLotCode(date, data.allLotCodes) : "");
  const stock = calibration.silos.stockKg;
  const existing = data.allLotCodes.includes(code.trim().toUpperCase());

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = existing ? `Lot ${code.trim().toUpperCase()} already exists. Open it in the list of Lots to add its cooker loads.` : startLotError({ date, code, factoryBin }, stock, data.factoryBins);
    if (problem) return setError(problem);
    setSaving(true);
    setError(null);
    try {
      const lot = await api.startFactoryLot({ batchCode, code, date, factoryBin });
      onSaved(lot.code);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Date"><DateInput value={date} onChange={setDate} className={inputClass} /></Field>
        <Field label="Lot number" hint={existing ? "This Lot already exists: pick another number." : "Suggested from the date. Change it if the floor used another."}>
          <Input value={code} onChange={(e) => setTypedCode(e.target.value)} />
        </Field>
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        <BinChoice id="start-lot-bin" value={factoryBin} bins={data.factoryBins} onChange={setFactoryBin} />
      </div>
      <p className="text-[12px] text-warmstone-500">The kg of each silo are not typed here: they add up from its cooker loads, added once it is started. This run has {formatKg(stock)} in the silos.</p>
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      <div className="flex justify-end">
        <Button type="submit" icon="check" disabled={saving}>Start the Lot</Button>
      </div>
    </form>
  );
}

function CoolingStep({ lot, canEdit, onChanged }: { lot: LotView; canEdit: boolean; onChanged: () => void }) {
  const [date, setDate] = useState(lot.coolingAt?.slice(0, 10) ?? todayIso());
  const [time, setTime] = useState(lot.coolingAt?.slice(11) ?? "");
  const [correcting, setCorrecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const checked = lot.entries.some((e) => e.kind === "qc4" && e.status !== "rejected");

  if (lot.coolingAt && !correcting) {
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <p className="text-[13px] text-warmstone-800">Cooking finished at <b>{formatCoolingAt(lot.coolingAt)}</b>. The Lot rests {COOLING_HOURS} hours in its cooling silos before its check.</p>
          {canEdit && !checked && <Button variant="secondary" icon="edit" onClick={() => setCorrecting(true)}>Correct the time</Button>}
        </div>
        <CoolingSiloStrip lot={lot} />
      </div>
    );
  }
  if (!canEdit) {
    return (
      <div className="space-y-2">
        <CoolingSiloStrip lot={lot} />
        <p className="text-[13px] text-warmstone-800">The Production Incharge presses Cooking finished once the last cooker load is done.</p>
      </div>
    );
  }

  const stillCooking = openEntries(lot, "cooker_log").length;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = coolingError({ date, time });
    if (problem) return setError(problem);
    setSaving(true);
    setError(null);
    try {
      await api.moveLotToCooling(lot.code, { date, time });
      setCorrecting(false);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <CoolingSiloStrip lot={lot} />
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Date cooking finished"><DateInput value={date} onChange={setDate} className={inputClass} /></Field>
        <Field label="Time" hint={`When the last load went into its cooling silo. The ${COOLING_HOURS} h clock starts here.`}><Input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
      </div>
      {stillCooking > 0 && <p role="status" className="text-[12px] text-ambernut-700">{stillCooking === 1 ? "1 load is" : `${stillCooking} loads are`} still in the cookers, with no Stop yet. Stop {stillCooking === 1 ? "it" : "them"} in the cooker log when {stillCooking === 1 ? "it comes" : "they come"} out.</p>}
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      <div className="flex justify-end gap-2">
        {correcting && <Button variant="secondary" onClick={() => setCorrecting(false)}>Cancel</Button>}
        <Button type="submit" icon="check" disabled={saving}>{correcting ? "Save the corrected time" : "Cooking finished"}</Button>
      </div>
    </form>
  );
}
