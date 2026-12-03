import { useState, type FormEvent } from "react";
import { Button } from "../ui/Button";
import { DataTable, type Column } from "../ui/DataTable";
import { DateInput } from "../ui/DateInput";
import { EmptyState } from "../ui/EmptyState";
import { Field, Input, Select } from "../ui/Input";
import { Modal } from "../ui/Modal";
import { Pill } from "../ui/Pill";
import { PRODUCTION_PAGE_SIZE, dateCol, kgCol, numCol, textCol } from "./columns";
import { formatKg } from "./batchUi";
import { EmptyPalletsForm } from "./DayEndWeights";
import { api, ApiError } from "../../repository/api";
import { useProductionBins } from "../../state/rcnReceipts";
import { formatDate, formatDateTime } from "@anagroci/contract/domain/dateFormat";
import { takeOutError, type DayEndGroup, type ProductionBinStock } from "@anagroci/contract/domain/dayEndWeights";
import type { DayEndRecord, ProductionBinTakeOut } from "@anagroci/contract/types/productionBins";
import type { RcnReceipt } from "@anagroci/contract/types/rcnReceipt";

type Group = DayEndGroup<DayEndRecord>;

/**
 * Production runs by production bin (1 Dec 2026; production meeting, 18 Nov 2026). Three parts, in the order the floor works:
 * each production bin's stock; each day's day-end weights per production bin (the empty pallets weighed together, dust and
 * voids), which move that day's loads out of their warehouse bins and into the production bin; and the RCN taken out of a
 * production bin for calibration, into the size silos. Everything is worked out by contract domain/dayEndWeights.ts.
 */
export function ProductionBinsSection({ batchCode, loads, canEdit, onChanged }: {
  batchCode: string;
  loads: RcnReceipt[];
  canEdit: boolean;
  onChanged: () => void;
}) {
  const { view, loading, error, refetch } = useProductionBins(batchCode);
  const [editing, setEditing] = useState<Group | null>(null);
  const [takingOut, setTakingOut] = useState(false);
  const changed = () => { void refetch(); onChanged(); };
  const btm = new Map(loads.map((r) => [r.id, r.btmNo]));

  if (!view) return <p className="text-[13px] text-warmstone-500">{loading ? "Loading production bins…" : error}</p>;

  const toEnter = view.dayEnds.filter((g) => !g.record).length;

  const binColumns: Column<ProductionBinStock>[] = [
    textCol("Production bin", (b) => b.factoryBin, { mono: true, strong: true }),
    kgCol("In from the warehouse", (b) => b.inKg),
    kgCol("Dust and voids", (b) => b.dustKg + b.voidsKg, { zeroAsDash: true }),
    kgCol("Taken out for calibration", (b) => b.outKg, { zeroAsDash: true }),
    kgCol("In the bin now", (b) => b.balanceKg, { strong: true }),
    kgCol("Weighed, day-end to come", (b) => b.waitingKg, { zeroAsDash: true }),
  ];

  const dayColumns: Column<Group>[] = [
    dateCol("Day", (g) => g.date),
    textCol("Production bin", (g) => g.factoryBin, { mono: true, strong: true }),
    textCol("Loads (BTM)", (g) => g.loadIds.map((id) => btm.get(id) ?? id).join(", ")),
    numCol("Pallets", (g) => g.totals.pallets),
    kgCol("Gross", (g) => g.totals.grossKg),
    kgCol("Bags", (g) => g.totals.bagsKg),
    kgCol("Empty pallets", (g) => (g.record ? g.totals.palletKg : null)),
    kgCol("Net in", (g) => (g.record ? g.totals.netKg : null), { strong: true }),
    kgCol("Dust", (g) => (g.record?.dustKg ? g.totals.dustKg : null)),
    kgCol("Voids", (g) => (g.record?.voidsKg ? g.totals.voidsKg : null)),
    {
      label: "Day-end weights",
      filter: { value: (g) => (g.record ? "Saved" : "To enter"), kind: "select" },
      render: (g) => g.record
        ? <span className="inline-flex flex-col gap-0.5"><Pill tone="entry" label="Saved" /><span className="text-[11px] text-warmstone-500">{formatDateTime(g.record.savedAt)}{g.record.savedBy ? ` · ${g.record.savedBy}` : ""}</span></span>
        : <Pill tone="decision" label="To enter" />,
    },
    ...(canEdit ? [{
      label: "",
      render: (g: Group) => <Button variant={g.record ? "secondary" : "primary"} onClick={() => setEditing(g)}>{g.record ? "Change" : "Enter"}</Button>,
    }] : []),
  ];

  const takeOutColumns: Column<ProductionBinTakeOut>[] = [
    dateCol("Date", (t) => t.date),
    textCol("Production bin", (t) => t.factoryBin, { mono: true, strong: true }),
    kgCol("Kg into the silos", (t) => Number(t.kg), { strong: true }),
    textCol("Recorded by", (t) => t.createdBy),
    ...(canEdit ? [{ label: "", render: (t: ProductionBinTakeOut) => <RemoveTakeOut takeOut={t} onChanged={changed} /> }] : []),
  ];

  return (
    <div className="space-y-6" id="production-bins">
      <div>
        <h3 className="text-[15px] font-bold text-warmstone-900">Production bins</h3>
        <p className="text-[12px] text-warmstone-500 mt-0.5">
          Production runs by production bin. A load's net comes out of its warehouse bin once its day-end weights are saved; dust and
          voids leave the production bin; RCN taken out for calibration goes into the size silos.
        </p>
      </div>

      <section className="space-y-2">
        <h4 className="text-[13px] font-bold text-warmstone-900">Stock in each production bin</h4>
        {view.bins.length === 0
          ? <EmptyState title="No production bin yet" hint="A production bin shows here once a pallet is weighed into it." />
          : <DataTable columns={binColumns} rows={view.bins} keyFn={(b) => b.factoryBin} pageSize={PRODUCTION_PAGE_SIZE} />}
      </section>

      <section className="space-y-2">
        <div className="flex items-end justify-between gap-3 flex-wrap">
          <div>
            <h4 className="text-[13px] font-bold text-warmstone-900">Day-end weights</h4>
            <p className="text-[12px] text-warmstone-500 mt-0.5">
              One line for each day and production bin pallets went into. At day end, enter the empty pallets (weighed together), the dust and the voids.
              {toEnter > 0 && ` ${toEnter} still to enter.`}
            </p>
          </div>
        </div>
        {view.dayEnds.length === 0
          ? <EmptyState title="No pallet weighed yet" hint="Each day a pallet goes into a production bin, a line shows here for its day-end weights." />
          : <DataTable columns={dayColumns} rows={view.dayEnds} keyFn={(g) => `${g.date}|${g.factoryBin}`} pageSize={PRODUCTION_PAGE_SIZE} />}
      </section>

      <section className="space-y-2">
        <div className="flex items-end justify-between gap-3 flex-wrap">
          <div>
            <h4 className="text-[13px] font-bold text-warmstone-900">Taken out for calibration</h4>
            <p className="text-[12px] text-warmstone-500 mt-0.5">RCN taken out of a production bin goes into this run's size silos, ready for cooking.</p>
          </div>
          {canEdit && <Button icon="move_down" onClick={() => setTakingOut(true)}>Take out for calibration</Button>}
        </div>
        {view.takeOuts.length === 0
          ? <EmptyState title="Nothing taken out yet" hint="Record each time RCN is taken out of a production bin for calibration." />
          : <DataTable columns={takeOutColumns} rows={view.takeOuts} keyFn={(t) => String(t.id)} pageSize={PRODUCTION_PAGE_SIZE} />}
      </section>

      {editing && (
        <Modal wide title={`Day-end weights · ${editing.factoryBin} · ${formatDate(editing.date)}`} onClose={() => setEditing(null)}>
          <p className="text-[12px] text-warmstone-500 mb-4">
            {editing.totals.pallets} pallet{editing.totals.pallets === 1 ? "" : "s"} from {editing.loadIds.length} load{editing.loadIds.length === 1 ? "" : "s"} went
            into {editing.factoryBin} that day. Their empty pallets are shared between those loads by their gross weight.
          </p>
          <EmptyPalletsForm
            initial={editing.record ? { emptyPallets: editing.record.emptyPallets, dustKg: editing.record.dustKg, voidsKg: editing.record.voidsKg } : null}
            pallets={editing.pallets}
            saved={editing.record ? { by: editing.record.savedBy, at: editing.record.savedAt } : undefined}
            onSave={(v) => api.saveDayEnd(batchCode, { date: editing.date, factoryBin: editing.factoryBin, ...v })}
            onSaved={() => { setEditing(null); changed(); }}
          />
        </Modal>
      )}
      {takingOut && (
        <Modal title="Take out for calibration" onClose={() => setTakingOut(false)}>
          <TakeOutForm batchCode={batchCode} bins={view.bins} onSaved={() => { setTakingOut(false); changed(); }} />
        </Modal>
      )}
    </div>
  );
}

/** One take-out: the day, the production bin and the kg. Not more than the bin holds (contract takeOutError). */
function TakeOutForm({ batchCode, bins, onSaved }: { batchCode: string; bins: ProductionBinStock[]; onSaved: () => void }) {
  const withStock = bins.filter((b) => b.balanceKg > 0);
  const [date, setDate] = useState("");
  const [factoryBin, setBin] = useState(withStock[0]?.factoryBin ?? "");
  const [kg, setKg] = useState("");
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const held = bins.find((b) => b.factoryBin === factoryBin)?.balanceKg ?? null;
  const problem = takeOutError({ date, factoryBin, kg }, held);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (problem) return;
    setSaving(true);
    setError(null);
    try {
      await api.addTakeOut(batchCode, { date, factoryBin, kg });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSaving(false);
    }
  }

  if (withStock.length === 0) return <p className="text-[13px] text-warmstone-500">No production bin holds any RCN yet: save a day's day-end weights first.</p>;

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field label="Date">
        <DateInput value={date} onChange={setDate} />
      </Field>
      <Field label="Production bin" hint={held === null ? undefined : `${formatKg(held)} in it now`}>
        <Select value={factoryBin} onChange={(e) => setBin(e.target.value)}>
          {withStock.map((b) => <option key={b.factoryBin} value={b.factoryBin}>{b.factoryBin}</option>)}
        </Select>
      </Field>
      <Field label="Kg taken out">
        <Input numeric value={kg} onChange={(e) => setKg(e.target.value)} placeholder="e.g. 6000" />
      </Field>
      {(tried || kg.trim() !== "") && problem && <p role="alert" className="text-[12px] text-danger-700">{problem}</p>}
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      <div className="flex justify-end">
        <Button type="submit" icon="check" disabled={saving}>Save take-out</Button>
      </div>
    </form>
  );
}

function RemoveTakeOut({ takeOut, onChanged }: { takeOut: ProductionBinTakeOut; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  async function remove() {
    if (!window.confirm(`Remove the take-out of ${takeOut.kg} kg from ${takeOut.factoryBin}? Its kg go back into the production bin.`)) return;
    setBusy(true);
    try {
      await api.deleteTakeOut(takeOut.id);
      onChanged();
    } catch (err) {
      window.alert(err instanceof ApiError ? err.message : String(err));
      setBusy(false);
    }
  }
  return <button type="button" disabled={busy} className="text-danger-700 font-semibold hover:underline" onClick={remove}>Remove</button>;
}
