import { useEffect, useState, type FormEvent } from "react";
import { todayIso } from "@anagroci/contract/domain/dateFormat";
import { notWeighedProblem, yearCarryProblems, type CarryableBin, type CarryForwardView, type YearCarry } from "@anagroci/contract/domain/yearCarry";
import { api } from "../../repository/api";
import { useProductionFactory } from "../../state/productionFactory";
import { Button } from "../ui/Button";
import { Card, CardTitle } from "../ui/Card";
import { DataTable, type Column } from "../ui/DataTable";
import { DateInput } from "../ui/DateInput";
import { IconButton } from "../ui/IconButton";
import { Field, Input, inputClass } from "../ui/Input";
import { Modal } from "../ui/Modal";
import { formatKg } from "./batchUi";
import { dateCol, kgCol, numCol, pctCol, PRODUCTION_PAGE_SIZE, textCol } from "./columns";

/** The portal it is in now, said only when that isn't the year it belongs to. */
const heldIn = (r: { fromYear: number; stockYear: number }) => (r.fromYear === r.stockYear ? "" : ` in the ${r.fromYear} portal`);

/** The year RCN belongs to. */
function yearCol<T extends { fromYear: number; stockYear: number }>(): Column<T> {
  return {
    ...textCol<T>("From year", (r) => String(r.stockYear)),
    render: (r) => (
      <span>
        <span className="block font-semibold tabular-nums">{r.stockYear}</span>
        {r.fromYear !== r.stockYear && <span className="block text-[11px] text-warmstone-500">Was moved to {r.fromYear}</span>}
      </span>
    ),
  };
}

/**
 * RCN left in the factory's Bins in earlier years, to move into this one (28 Dec 2026, client: production can use past years'
 * stock; 30 Dec, user: every earlier year in one table). Shown only while there is some, or some was moved: never in the first year.
 */
export function CarryForwardCard({ onChanged }: { onChanged: () => void }) {
  const { factory } = useProductionFactory();
  const [view, setView] = useState<CarryForwardView | null>(null);
  const [picked, setPicked] = useState<CarryableBin | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setView(null);
    api.carryForward().then((v) => { if (live) setView(v); }).catch((e) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [factory]);

  const update = (v: CarryForwardView) => { setView(v); setError(null); onChanged(); };
  async function undo(c: YearCarry) {
    try { update(await api.undoCarry(c.id)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  if (!view) return error ? <p role="alert" className="text-[12px] text-danger-700">{error}</p> : null;
  const { toYear, bins, carried } = view;
  if (!bins.length && !carried.length) return null;

  const left: Column<CarryableBin>[] = [
    textCol("Bin", (b) => b.binCode, { mono: true, strong: true }),
    yearCol(),
    pctCol("Moisture", (b) => b.moisture),
    { ...numCol<CarryableBin>("KOR", (b) => b.kor), render: (b) => (b.kor === null ? "-" : `${b.kor} lbs`) },
    kgCol("Left", (b) => b.kg, { strong: true }),
    { label: "In run", nowrap: true, render: (b) => b.inRun ?? "-" },
    { label: "", align: "right", nowrap: true, render: (b) => <Button variant="secondary" onClick={() => setPicked(b)}>Move to {toYear}</Button> },
  ];
  const moved: Column<YearCarry>[] = [
    dateCol("Date", (c) => c.date),
    textCol("Bin", (c) => c.binCode, { mono: true, strong: true }),
    yearCol(),
    kgCol("Kg", (c) => c.kg),
    textCol("Recorded by", (c) => c.carriedBy),
    { label: "", align: "right", nowrap: true, render: (c) => <IconButton icon="undo" label={`Put ${formatKg(c.kg)} back in ${c.fromYear}`} onClick={() => void undo(c)} /> },
  ];

  return (
    <Card>
      <div className="px-5 pt-4 pb-3">
        <CardTitle>Stock from earlier years</CardTitle>
        <p className="mt-0.5 text-[12px] text-warmstone-500">
          RCN still in the factory's Bins from before {toYear}, oldest first. Move a Bin's stock to {toYear} and it shows in Warehouse bins above, ready to tick.
        </p>
      </div>
      <div className="space-y-5 px-5 pb-5">
        {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
        <DataTable columns={left} rows={bins} keyFn={(b) => `${b.binCode} ${b.stockYear} ${b.fromYear}`} pageSize={PRODUCTION_PAGE_SIZE} emptyTitle="Nothing left from earlier years" />
        {carried.length > 0 && (
          <div>
            <h4 className="mb-2 text-[13px] font-bold text-warmstone-900">Moved to {toYear}</h4>
            <DataTable columns={moved} rows={carried} keyFn={(c) => String(c.id)} pageSize={PRODUCTION_PAGE_SIZE} />
          </div>
        )}
      </div>
      {picked && picked.notWeighed.length > 0 && (
        <Modal title={`${picked.binCode} can't be moved yet`} onClose={() => setPicked(null)}>
          <p className="text-[13px] text-warmstone-800">{notWeighedProblem(picked.binCode, picked.notWeighed)}</p>
          <div className="mt-4 flex justify-end"><Button variant="secondary" onClick={() => setPicked(null)}>Close</Button></div>
        </Modal>
      )}
      {picked && !picked.notWeighed.length && <MoveStockModal bin={picked} toYear={toYear} onClose={() => setPicked(null)} onSaved={(v) => { setPicked(null); update(v); }} />}
    </Card>
  );
}

function MoveStockModal({ bin, toYear, onClose, onSaved }: { bin: CarryableBin; toYear: number; onClose: () => void; onSaved: (v: CarryForwardView) => void }) {
  const [kg, setKg] = useState(String(bin.kg));
  const [date, setDate] = useState(todayIso());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draft = { binCode: bin.binCode, fromYear: bin.fromYear, stockYear: bin.stockYear, kg, date };
  const problems = yearCarryProblems(bin.stockYear, bin.kg, draft, todayIso());

  async function submit(e: FormEvent) {
    e.preventDefault();
    // The dialog is drawn on the page's body, but React still hands its events to the run form it was opened from.
    e.stopPropagation();
    setBusy(true);
    setError(null);
    try { onSaved(await api.carryStock(draft)); } catch (err) { setError(err instanceof Error ? err.message : String(err)); setBusy(false); }
  }

  return (
    <Modal title={`Move ${bin.stockYear} stock of ${bin.binCode} to ${toYear}`} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <Field label="Kg to move" hint={`It holds ${formatKg(bin.kg)} from ${bin.stockYear}${heldIn(bin)}`} problem={kg.trim() && problems.kg ? { message: problems.kg, soft: false } : undefined}>
          <Input numeric value={kg} onChange={(e) => setKg(e.target.value)} />
        </Field>
        <Field label="Date" problem={problems.date ? { message: problems.date, soft: false } : undefined}>
          <DateInput value={date} max={todayIso()} onChange={setDate} className={inputClass} />
        </Field>
        {bin.inRun && <p className="text-[12px] text-ambernut-800">This Bin is in {bin.fromYear}'s run {bin.inRun}. That run can't use what you move.</p>}
        {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" icon="arrow_forward" disabled={busy || Object.keys(problems).length > 0}>{busy ? "Saving…" : `Move to ${toYear}`}</Button>
        </div>
      </form>
    </Modal>
  );
}
