import { useState, type FormEvent } from "react";
import { formatKg } from "./batchUi";
import { NextStep } from "./NextStep";
import { StepCard } from "./StepCard";
import { PRODUCTION_PAGE_SIZE, dateCol, grouped, inDetails, kgCol, numCol, statusCol, textCol } from "./columns";
import type { LotPermissions } from "./LotEntries";
import { Notes } from "./LotEntries";
import { Button } from "../ui/Button";
import { DataTable, type Column } from "../ui/DataTable";
import { DateInput } from "../ui/DateInput";
import { IconButton } from "../ui/IconButton";
import { Field, Input, inputClass } from "../ui/Input";
import { Modal } from "../ui/Modal";
import { Pill } from "../ui/Pill";
import { SearchSelect } from "../ui/SearchSelect";
import { StatBlock } from "../ui/StatBlock";
import { api, ApiError } from "../../repository/api";
import { formatDate, todayIso } from "@anagroci/contract/domain/dateFormat";
import {
  PEELING_GRADES, peelerSummary, peelingDayNotes, peelingDayProblems, peelingFigures,
  type PeelerBand, type PeelerSummary, type PeelingDayView, type PeelingGrade, type PeelingWorker,
} from "@anagroci/contract/domain/peeling";
import type { BatchLots } from "@anagroci/contract/types/lots";

const BAND_TONE: Record<PeelerBand, string> = { Good: "entry", Average: "system", "Need improvement": "decision", Poor: "gap", "V. poor": "gap" };

/**
 * Phase 7, manual peeling and grading, as the client's "Manual Peeling Individual peformance" workbook: a day's kg per
 * grade (its Online Sheet) and each worker's kg (its Database), with the workers' bands (its Summary). What is peeled is
 * what the Borma trolleys sent to peeling.
 */
export function PeelingSection({ batchCode, data, can, onChanged }: { batchCode: string; data: BatchLots; can: LotPermissions; onChanged: () => void }) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const days = data.peelingDays;
  const sentKg = data.lots.reduce((n, l) => n + l.borma.toPeeling, 0);
  const peeledKg = days.reduce((n, d) => n + d.figures.totalKg, 0);
  const leftKg = sentKg - peeledKg;
  const workers = peelerSummary(days);

  const nextText = sentKg === 0 && days.length === 0
    ? "Nothing to peel yet. Kernels arrive here when a Borma trolley is weighed after and sent To Peeling."
    : can.canFloor ? `Next: record each day of peeling, the kg of each grade and each worker's kg. ${formatKg(Math.max(0, leftKg))} sent to peeling is not peeled yet.`
    : `${formatKg(Math.max(0, leftKg))} sent to peeling is not peeled yet.`;

  async function remove(d: PeelingDayView, close: () => void) {
    if (!window.confirm(`Remove the peeling day of ${formatDate(d.date)}?`)) return;
    setError(null);
    try {
      await api.deletePeelingDay(d.id);
      close();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  }

  const columns: Column<PeelingDayView>[] = [
    dateCol("Date", (d) => d.date),
    ...PEELING_GRADES.map((g) => inDetails(kgCol(g, (d: PeelingDayView) => Number(d.grades[g]) || 0, { zeroAsDash: true }), "Kg per grade")),
    kgCol("Total", (d) => d.figures.totalKg, { strong: true }),
    kgCol("Rejection", (d) => d.figures.rejectionKg, { zeroAsDash: true }),
    numCol("Manpower", (d) => d.figures.manpower),
    kgCol("Avg per head", (d) => d.figures.avgPerHead),
    inDetails(textCol("Workers", (d) => d.workers.map((w) => `${w.name} ${w.kg} kg`).join(" · "), { wrap: true })),
    inDetails(textCol("Recorded by", (d) => d.createdBy)),
  ];
  const workerColumns: Column<PeelerSummary>[] = [
    textCol("Worker", (w) => w.name, { strong: true }),
    numCol("Days", (w) => w.days),
    kgCol("Kg peeled", (w) => w.kg),
    kgCol("Kg per day", (w) => w.kgPerDay),
    statusCol("Band", (w) => w.band, (w) => <Pill tone={BAND_TONE[w.band]} label={w.band} />),
  ];

  return (
    <div className="space-y-4">
      <NextStep done={false}>{nextText}</NextStep>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatBlock icon="call_received" label="Sent to peeling" value={formatKg(sentKg)} sub="Borma trolleys To Peeling, weighed after" />
        <StatBlock icon="back_hand" label="Peeled" value={formatKg(peeledKg)} sub={`${days.length} day${days.length === 1 ? "" : "s"}`} />
        <StatBlock icon="hourglass_top" label="Not peeled yet" value={formatKg(leftKg)} sub={leftKg < 0 ? "More peeled than sent: check the days" : "Sent, less peeled"} />
        <StatBlock icon="group" label="Workers" value={String(workers.length)} sub="Over the days recorded" />
      </div>
      <StepCard n={1} title="Peeling days" status={`${days.length} day${days.length === 1 ? "" : "s"}`} active={can.canFloor} done={false}>
        <div className="space-y-3">
          <p className="text-[13px] text-warmstone-800">One record a day: the kg peeled into each grade, and each worker's kg. Total, manpower and kg per head are worked out.</p>
          {can.canFloor && <Button icon="add" onClick={() => setAdding(true)}>Record a peeling day</Button>}
          {days.length > 0 && (
            <DataTable
              pageSize={PRODUCTION_PAGE_SIZE} columns={columns} rows={[...days].reverse()} keyFn={(d) => String(d.id)}
              details={{
                title: (d) => `Peeling day · ${formatDate(d.date)}`,
                actions: can.canFloor ? (d, close) => <Button variant="danger" icon="delete" onClick={() => remove(d, close)}>Remove this day</Button> : undefined,
              }}
            />
          )}
          {days.length > 0 && <Notes notes={days.at(-1)!.notes} />}
          {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
        </div>
      </StepCard>
      <StepCard n={2} title="Workers' performance" status="Worked out by the app from the days" active={false} done={false}>
        <p className="text-[13px] text-warmstone-800 mb-3">Each worker's kg per day on the days present, in the workbook's bands: Good above 11 kg, Average 9–11, Need improvement 7–9, Poor 5–7, V. poor below 5.</p>
        <DataTable pageSize={PRODUCTION_PAGE_SIZE} columns={workerColumns} rows={workers} keyFn={(w) => w.name} emptyTitle="No worker yet" emptyHint="Workers are listed as peeling days are recorded." />
      </StepCard>
      {adding && (
        <Modal wide title="Record a peeling day" onClose={() => setAdding(false)}>
          <PeelingDayForm batchCode={batchCode} leftKg={leftKg} names={workers.map((w) => w.name)} onSaved={() => { setAdding(false); onChanged(); }} onClose={() => setAdding(false)} />
        </Modal>
      )}
    </div>
  );
}

const blankWorker = (): PeelingWorker => ({ name: "", kg: "" });

function PeelingDayForm({ batchCode, leftKg, names, onSaved, onClose }: { batchCode: string; leftKg: number; names: string[]; onSaved: () => void; onClose: () => void }) {
  const [date, setDate] = useState(todayIso());
  const [grades, setGrades] = useState<Partial<Record<PeelingGrade, string>>>({});
  const [workers, setWorkers] = useState<PeelingWorker[]>([blankWorker()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const day = { batchCode, date, grades, workers };
  const problems = peelingDayProblems(day);
  const figures = peelingFigures(day);
  const notes = peelingDayNotes(day, leftKg);
  const shown = (key: string) => (problems[key] ? { message: problems[key]!, soft: false } : undefined);
  // Names already on this form, so a worker isn't offered twice.
  const taken = new Set(workers.map((w) => w.name.trim().toUpperCase()));
  const setWorker = (i: number, w: Partial<PeelingWorker>) => setWorkers((p) => p.map((x, j) => (j === i ? { ...x, ...w } : x)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (Object.keys(problems).length) return;
    setSaving(true);
    setError(null);
    try {
      await api.addPeelingDay(day);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="max-w-xs">
        <Field label="Date *" problem={shown("date")}><DateInput value={date} onChange={setDate} className={inputClass} /></Field>
      </div>
      <div>
        <h4 className="text-[13px] font-bold text-warmstone-900 mb-2">Kg per grade</h4>
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-3">
          {PEELING_GRADES.map((g) => (
            <Field key={g} label={g} problem={shown(g)}>
              <Input numeric value={grades[g] ?? ""} onChange={(e) => setGrades((p) => ({ ...p, [g]: e.target.value }))} />
            </Field>
          ))}
        </div>
        {problems.grades && Object.values(grades).some((v) => (v ?? "").trim()) && <p role="alert" className="text-[12px] text-danger-700 mt-1">{problems.grades}</p>}
      </div>
      <div>
        <h4 className="text-[13px] font-bold text-warmstone-900 mb-2">Workers</h4>
        <ul className="space-y-2">
          {workers.map((w, i) => (
            <li key={i} className="grid grid-cols-[1fr_8rem_auto] gap-2 items-start">
              <Field label={i === 0 ? "Name" : ""} problem={shown(`worker:${i}`)}>
                <SearchSelect
                  id={`peeler-${i}`} value={w.name} options={names.filter((n) => n === w.name || !taken.has(n.toUpperCase()))} clearable={false}
                  placeholder="Choose a worker…" aria-label={`Worker ${i + 1}`} onChange={(name) => setWorker(i, { name })}
                  onCreate={(typed) => setWorker(i, { name: typed.trim().toUpperCase() })} createLabel="Add a new worker"
                />
              </Field>
              <Field label={i === 0 ? "Kg" : ""}>
                <Input numeric value={w.kg} onChange={(e) => setWorker(i, { kg: e.target.value })} aria-label={`Kg, worker ${i + 1}`} />
              </Field>
              <div className={i === 0 ? "pt-6" : ""}>
                <IconButton icon="close" label={`Remove worker ${i + 1}`} onClick={() => setWorkers((p) => (p.length === 1 ? [blankWorker()] : p.filter((_, j) => j !== i)))} />
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-2"><Button variant="secondary" icon="person_add" onClick={() => setWorkers((p) => [...p, blankWorker()])}>Add a worker</Button></div>
      </div>
      <p className="text-[13px] tabular-nums text-warmstone-800">
        Total: <b>{formatKg(figures.totalKg)}</b> · Manpower: <b>{figures.manpower}</b> · Avg per head: <b>{figures.avgPerHead === null ? "-" : formatKg(figures.avgPerHead)}</b> · Workers' kg: <b>{formatKg(figures.workersKg)}</b>
      </p>
      <Notes notes={notes} />
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" icon="check" disabled={saving || Object.keys(problems).length > 0}>Save the day</Button>
      </div>
    </form>
  );
}
