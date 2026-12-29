import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Button } from "../ui/Button";
import { DataTable, type Column } from "../ui/DataTable";
import { DateInput } from "../ui/DateInput";
import { EmptyState } from "../ui/EmptyState";
import { Field, inputClass } from "../ui/Input";
import { Modal } from "../ui/Modal";
import { Card, CardTitle } from "../ui/Card";
import { PRODUCTION_PAGE_SIZE, dateCol, grouped, inDetails, kgCol, sentKgCol, textCol } from "./columns";
import { loadHref } from "./IntakeStage";
import { formatKg } from "./batchUi";
import { EmptyPalletsForm } from "./DayEndWeights";
import { api, ApiError } from "../../repository/api";
import { useProductionBins } from "../../state/rcnReceipts";
import { formatDate, todayIso } from "@anagroci/contract/domain/dateFormat";
import { productionBinDays, takeOutsError, type DayEndGroup, type ProductionBinDay, type ProductionBinStock } from "@anagroci/contract/domain/dayEndWeights";
import type { DayEndRecord } from "@anagroci/contract/types/productionBins";
import type { RcnReceipt } from "@anagroci/contract/types/rcnReceipt";

type Group = DayEndGroup<DayEndRecord>;
type Line = ProductionBinDay<DayEndRecord>;

/**
 * Production runs by production bin (1 Dec 2026; production meeting, 18 Nov 2026), as ONE table that reads as the floor works
 * (user, 4 Dec 2026: "make bin only one table ... it should feel like a flow"): one line per day and production bin, left to
 * right — the gross that came in, the bags and empty pallets and the dust and voids that come off, the net, what was sent to
 * the silos, and what is left in the bin. A day still waiting for its day-end weights has the button to enter them; saved
 * ones can't be changed. One "Send to silos" sends from any or all bins at once. The figures are contract
 * domain/dayEndWeights.ts's.
 */
export function ProductionBinsSection({ batchCode, loads, canEdit, onChanged }: {
  batchCode: string;
  loads: RcnReceipt[];
  canEdit: boolean;
  onChanged: () => void;
}) {
  const { view, loading, error, refetch } = useProductionBins(batchCode);
  const [editing, setEditing] = useState<Group | null>(null);
  const [sending, setSending] = useState(false);
  const changed = () => { void refetch(); onChanged(); };
  const byId = new Map(loads.map((r) => [r.id, r]));

  if (!view) return <p className="text-[13px] text-warmstone-500">{loading ? "Loading production bins…" : error}</p>;

  const lines = productionBinDays(view.dayEnds, view.takeOuts);
  const inBinsKg = view.bins.reduce((n, b) => n + Math.max(b.balanceKg, 0), 0);
  // Gross still waiting for its day-end weights can be sent too (8 Dec 2026): the floor fills the silos through the day.
  const pendingGrossKg = view.bins.reduce((n, b) => n + Math.max(b.pendingGrossKg, 0), 0);
  const pending = (l: Line) => !!l.group && !l.group.record;
  const saved = (l: Line) => l.group?.record ? l.group.totals : null;

  const columns: Column<Line>[] = [
    grouped(dateCol("Day", (l) => l.date), "Day"),
    grouped(textCol("Production bin", (l) => l.factoryBin, { mono: true, strong: true }), "Day"),
    // Each load opens on its own page from the row's details.
    inDetails({
      ...textCol("Loads (BTM)", (l) => (l.group ? l.group.loadIds.map((id) => byId.get(id)?.btmNo ?? id).join(", ") : "")),
      render: (l) => (l.group?.loadIds.length
        ? <span className="flex flex-wrap gap-2">{l.group.loadIds.map((id) => { const r = byId.get(id); return r ? <Link key={id} to={loadHref(r)} className="font-semibold text-brand-700 hover:text-brand-800">BTM {r.btmNo} · {id}</Link> : <span key={id}>{id}</span>; })}</span>
        : "-"),
    }, "Day"),
    grouped(kgCol("Gross", (l) => l.group?.totals.grossKg ?? null), "Weights"),
    inDetails(kgCol("Bags + pallets", (l) => { const t = saved(l); return t ? t.bagsKg + t.palletKg : null; }, { pending }), "Weights"),
    inDetails(kgCol("Dust + voids", (l) => { const t = saved(l); return t ? t.dustKg + t.voidsKg : null; }, { pending }), "Weights"),
    grouped(kgCol("Net", (l) => { const t = saved(l); return t ? t.netKg - t.dustKg - t.voidsKg : null; }, { strong: true, pending }), "Weights"),
    // Gross sent before the day's net is known says so; it counts at its net once the day-end weights are saved.
    grouped(sentKgCol("Sent to silos", (l) => l.sentKg, (l) => l.sentPendingGrossKg), "Bin"),
    grouped(kgCol("Left in bin", (l) => l.leftKg, { strong: true }), "Bin"),
    ...(canEdit ? [{
      label: "",
      render: (l: Line) => (pending(l) ? <Button onClick={() => setEditing(l.group!)}>Enter day-end weights</Button> : null),
    }] : []),
  ];

  return (
    <Card>
      <div id="production-bins" className="px-5 pt-4 pb-3 flex items-start justify-between gap-3 flex-wrap">
        <div>
          <CardTitle>Production bins</CardTitle>
          <p className="text-[12px] text-warmstone-500 mt-0.5">
            One line per day and bin. Pallets come in as gross and can go on to the silos straight away; at day end, enter the empty pallets, jute bags, dust and voids to get the net.
          </p>
        </div>
        {canEdit && (inBinsKg > 0 || pendingGrossKg > 0) && (
          <div className="flex items-center gap-3">
            <span className="text-[12px] text-warmstone-500">
              {formatKg(inBinsKg)} net in the bins{pendingGrossKg > 0 ? ` · ${formatKg(pendingGrossKg)} gross, net pending` : ""}
            </span>
            <Button icon="move_down" onClick={() => setSending(true)}>Send to silos</Button>
          </div>
        )}
      </div>
      <div className="px-5 pb-5">
        {lines.length === 0
          ? <EmptyState title="No pallet weighed yet" hint="Each day pallets go into a production bin, a line shows here." />
          : <DataTable columns={columns} rows={lines} keyFn={(l) => `${l.date}|${l.factoryBin}`} details={{ title: (l) => `${l.factoryBin} · ${formatDate(l.date)}` }} pageSize={PRODUCTION_PAGE_SIZE} />}
      </div>

      {editing && (
        <Modal wide title={`Day-end weights · ${editing.factoryBin} · ${formatDate(editing.date)}`} onClose={() => setEditing(null)}>
          <p className="text-[12px] text-warmstone-500 mb-4">
            {editing.totals.pallets} pallet{editing.totals.pallets === 1 ? "" : "s"} went into {editing.factoryBin} that day
            {editing.loadIds.length > 1 ? `, from ${editing.loadIds.length} loads: the empty pallets are shared between them by gross weight` : ""}.
          </p>
          <EmptyPalletsForm
            initial={null}
            pallets={editing.pallets}
            onSave={(v) => api.saveDayEnd(batchCode, { date: editing.date, factoryBin: editing.factoryBin, ...v })}
            onSaved={() => { setEditing(null); changed(); }}
          />
        </Modal>
      )}
      {sending && (
        <Modal title="Send to silos" onClose={() => setSending(false)}>
          <SendToSilosForm batchCode={batchCode} bins={view.bins} onSaved={() => { setSending(false); changed(); }} />
        </Modal>
      )}
    </Card>
  );
}

/**
 * RCN sent to the silos (calibration sorts it by size on the way) from any of the bins at once: the kg to send from each,
 * blank for a bin not sent from; "Send everything" fills in every bin's whole stock. A bin's net goes first, then its gross
 * still waiting for its day-end weights (8 Dec 2026), whose net is worked out at day end. Not more than a bin holds
 * (contract takeOutsError).
 */
function SendToSilosForm({ batchCode, bins, onSaved }: { batchCode: string; bins: ProductionBinStock[]; onSaved: () => void }) {
  const net = (b: ProductionBinStock) => Math.max(b.balanceKg, 0);
  const gross = (b: ProductionBinStock) => Math.max(b.pendingGrossKg, 0);
  const held = (b: ProductionBinStock) => Math.round((net(b) + gross(b)) * 100) / 100;
  const withStock = bins.filter((b) => held(b) > 0);
  // Today on the person's own clock (user, 8 Dec 2026); it can still be changed.
  const [date, setDate] = useState(todayIso());
  const [kg, setKg] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lines = withStock.map((b) => ({ factoryBin: b.factoryBin, kg: kg[b.factoryBin] ?? "" }));
  const find = (bin: string) => bins.find((b) => b.factoryBin === bin);
  const problem = takeOutsError(date, lines, (bin) => find(bin)?.balanceKg ?? null, (bin) => find(bin)?.pendingGrossKg ?? 0);
  const total = lines.reduce((n, l) => n + (Number(l.kg) || 0), 0);
  // The part of the total that goes as gross: what each bin sends past its net.
  const asGross = withStock.reduce((n, b) => n + Math.max((Number(kg[b.factoryBin]) || 0) - net(b), 0), 0);
  // A bin asked for more than it holds: said on its own line, and the send button is hidden until it is put right (user, 4 Dec 2026).
  const over = (b: ProductionBinStock) => Number(kg[b.factoryBin] ?? "") > held(b) + 0.001;
  const anyOver = withStock.some(over);
  const anyGross = withStock.some((b) => gross(b) > 0);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (problem || anyOver) return;
    setSaving(true);
    setError(null);
    try {
      await api.addTakeOut(batchCode, { date, lines });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="text-[12px] text-warmstone-500">
        A bin's <b className="font-semibold text-warmstone-700">net</b> goes first.
        {anyGross && " Past it, the kg go as gross: the day's net isn't known yet. When its day-end weights are saved, the day's bags, empty pallets, dust and voids come off what was sent and what is left in the bin alike."}
      </p>
      <Field label="Date">
        <DateInput value={date} onChange={setDate} max={todayIso()} />
      </Field>
      <div>
        <span className="block text-[12px] font-semibold text-warmstone-700 mb-1.5">Kg to send from each bin</span>
        <table className="w-full text-[13px]">
          <thead className="text-[12px] text-warmstone-600">
            <tr>
              <th className="text-left font-semibold py-1.5">Production bin</th>
              <th className="text-right font-semibold py-1.5 px-3">Net in the bin</th>
              {anyGross && <th className="text-right font-semibold py-1.5 px-3">Gross, net pending</th>}
              <th className="text-left font-semibold py-1.5 w-40">Kg to send</th>
            </tr>
          </thead>
          <tbody>
            {withStock.map((b) => (
              <tr key={b.factoryBin} className="border-t border-warmstone-100 align-top">
                <td className="py-2 font-mono font-semibold">{b.factoryBin}</td>
                <td className="py-2 px-3 text-right tabular-nums">{net(b) ? formatKg(net(b)) : "-"}</td>
                {anyGross && <td className="py-2 px-3 text-right tabular-nums">{gross(b) ? formatKg(gross(b)) : "-"}</td>}
                <td className="py-2">
                  <input inputMode="decimal" className={`${inputClass} tabular-nums`} value={kg[b.factoryBin] ?? ""} onChange={(e) => setKg((x) => ({ ...x, [b.factoryBin]: e.target.value }))} placeholder="blank = none" aria-label={`Kg to send from ${b.factoryBin}`} />
                  {over(b) && <p role="alert" className="text-[12px] text-danger-700 mt-1">More than the {formatKg(held(b))} in {b.factoryBin}.</p>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-2">
          <Button variant="secondary" icon="select_all" onClick={() => setKg(Object.fromEntries(withStock.map((b) => [b.factoryBin, String(held(b))])))}>Send everything</Button>
        </div>
      </div>
      {!anyOver && tried && problem && <p role="alert" className="text-[12px] text-danger-700">{problem}</p>}
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      <div className="flex items-center justify-between gap-3 rounded-xl border border-warmstone-200 bg-warmstone-50 px-4 py-3">
        <span className="text-[13px] text-warmstone-800">
          Going to the silos: <b className="font-bold tabular-nums">{formatKg(total)}</b>
          {asGross > 0.005 && <span className="text-[12px] text-ambernut-700"> · {formatKg(asGross)} of it gross, net pending</span>}
        </span>
        {!anyOver && <Button type="submit" icon="move_down" disabled={saving}>Send to silos</Button>}
      </div>
    </form>
  );
}
