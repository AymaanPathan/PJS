import { useEffect, useState, type FormEvent } from "react";
import { formatDate, todayIso } from "@anagroci/contract/domain/dateFormat";
import { yearCarryProblems, type CarryableBin, type CarryForwardView, type YearCarry } from "@anagroci/contract/domain/yearCarry";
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

const reading = (n: number | null, unit: string) => (n === null ? "-" : `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${unit}`);

/**
 * RCN left in the factory's Bins at the end of last year, to bring into this one (28 Dec 2026, client: production can use past
 * years' stock). Shown only while there is some, or some was brought over: never in the first year.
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
  const { fromYear, bins, carried } = view;
  if (fromYear === null || (!bins.length && !carried.length)) return null;

  const left: Column<CarryableBin>[] = [
    { label: "Bin", nowrap: true, render: (b) => <span className="font-mono font-semibold">{b.binCode}</span> },
    { label: "Moisture", align: "right", nowrap: true, render: (b) => reading(b.moisture, "%") },
    { label: "KOR", align: "right", nowrap: true, render: (b) => reading(b.kor, "lbs") },
    { label: `Left in ${fromYear}`, align: "right", nowrap: true, render: (b) => <b className="font-semibold">{formatKg(b.kg)}</b> },
    { label: `${fromYear} run`, nowrap: true, render: (b) => b.inRun ?? "-" },
    { label: "", align: "right", nowrap: true, render: (b) => <Button variant="secondary" onClick={() => setPicked(b)}>Bring over</Button> },
  ];
  const brought: Column<YearCarry>[] = [
    { label: "Date", nowrap: true, render: (c) => formatDate(c.date) },
    { label: "Bin", nowrap: true, render: (c) => <span className="font-mono font-semibold">{c.binCode}</span> },
    { label: "Kg", align: "right", nowrap: true, render: (c) => formatKg(c.kg) },
    { label: "Recorded by", render: (c) => c.carriedBy ?? "-" },
    { label: "", align: "right", nowrap: true, render: (c) => <IconButton icon="undo" label={`Put ${formatKg(c.kg)} back in ${fromYear}`} onClick={() => void undo(c)} /> },
  ];

  return (
    <Card>
      <div className="px-5 pt-4 pb-3">
        <CardTitle>Stock from {fromYear}</CardTitle>
        <p className="mt-0.5 text-[12px] text-warmstone-500">
          RCN still in the factory's Bins in {fromYear}. What you bring over leaves {fromYear} and is in the same Bin here, ready to tick above.
        </p>
      </div>
      <div className="space-y-5 px-5 pb-5">
        {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
        <DataTable columns={left} rows={bins} keyFn={(b) => b.binCode} pageSize={10} emptyTitle={`Nothing left in ${fromYear}`} />
        {carried.length > 0 && (
          <div>
            <h4 className="mb-2 text-[13px] font-bold text-warmstone-900">Brought over</h4>
            <DataTable columns={brought} rows={carried} keyFn={(c) => String(c.id)} pageSize={10} />
          </div>
        )}
      </div>
      {picked && <BringOverModal bin={picked} fromYear={fromYear} onClose={() => setPicked(null)} onSaved={(v) => { setPicked(null); update(v); }} />}
    </Card>
  );
}

function BringOverModal({ bin, fromYear, onClose, onSaved }: { bin: CarryableBin; fromYear: number; onClose: () => void; onSaved: (v: CarryForwardView) => void }) {
  const [kg, setKg] = useState(String(bin.kg));
  const [date, setDate] = useState(todayIso());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draft = { binCode: bin.binCode, kg, date };
  const problems = yearCarryProblems(fromYear, bin.kg, draft, todayIso());

  async function submit(e: FormEvent) {
    e.preventDefault();
    // The dialog is drawn on the page's body, but React still hands its events to the run form it was opened from.
    e.stopPropagation();
    setBusy(true);
    setError(null);
    try { onSaved(await api.carryStock(draft)); } catch (err) { setError(err instanceof Error ? err.message : String(err)); setBusy(false); }
  }

  return (
    <Modal title={`Bring over stock of ${bin.binCode}`} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <Field label="Kg to bring over" hint={`It holds ${formatKg(bin.kg)} in ${fromYear}`} problem={kg.trim() && problems.kg ? { message: problems.kg, soft: false } : undefined}>
          <Input numeric value={kg} onChange={(e) => setKg(e.target.value)} />
        </Field>
        <Field label="Date" problem={problems.date ? { message: problems.date, soft: false } : undefined}>
          <DateInput value={date} max={todayIso()} onChange={setDate} className={inputClass} />
        </Field>
        {bin.inRun && <p className="text-[12px] text-ambernut-800">This Bin is in {fromYear}'s run {bin.inRun}. That run can't use what you bring over.</p>}
        {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" icon="redo" disabled={busy || Object.keys(problems).length > 0}>{busy ? "Saving…" : "Bring over"}</Button>
        </div>
      </form>
    </Modal>
  );
}
