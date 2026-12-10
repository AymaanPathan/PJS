import { useState, type FormEvent } from "react";
import type { LotPermissions } from "./LotEntries";
import { Card, CardTitle } from "../ui/Card";
import { Button } from "../ui/Button";
import { DataTable, type Column } from "../ui/DataTable";
import { DateInput } from "../ui/DateInput";
import { Field, Input, inputClass } from "../ui/Input";
import { SearchSelect } from "../ui/SearchSelect";
import { Modal } from "../ui/Modal";
import { Pill } from "../ui/Pill";
import { api, ApiError } from "../../repository/api";
import { TRUCK_STATUS_LABELS, boilerError, categoryOf, streamLabel, truckCloses, truckError, truckNetKg, truckProblems, type Stream, type TruckField } from "@anagroci/contract/domain/byProducts";
import { formatDate, todayIso } from "@anagroci/contract/domain/dateFormat";
import { MoneyInput } from "../MoneyInput";
import type { ByProductsView, BoilerInput, BoilerReadingView, TruckInput, TruckView } from "@anagroci/contract/types/lots";
import { PRODUCTION_PAGE_SIZE, dateCol, inDetails, kgCol, numCol, statusCol, textCol } from "./columns";
import { IconButton } from "../ui/IconButton";
import { CalculatedBadge } from "../ui/CalculatedInput";

/**
 * The trucks taking some by-products out, and the boiler with shell: the factory's, not a run's. One truck form, the same
 * gate procedure everywhere. All of them are on the Auxiliary activities page (8 Dec 2026, user: side activities "not binded
 * with the flow"; shell, shell dust and the boiler moved there on 9 Dec). Only the trucks are tracked: no store, no opening
 * or closing stock (9 Dec 2026, user: "just display truck table").
 */
export function ByProducts({ streams, boiler, data, can, onChanged }: {
  streams: readonly Stream[];
  /** Shell's own: the boiler burns it. */
  boiler?: boolean;
  data: ByProductsView;
  can: LotPermissions;
  onChanged: () => void;
}) {
  const [truck, setTruck] = useState<TruckView | "new" | null>(null);
  const [burning, setBurning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trucks = data.trucks.filter((t) => streams.includes(t.stream));
  const what = streams.map((s) => streamLabel(s).toLowerCase()).join(", ").replace(/, ([^,]*)$/, " or $1");
  // One product: the button names it. Several (file 14's categories, one register): the category is picked in the form.
  const addLabel = streams.length === 1 ? `Record a truck taking ${what} away` : "Record a truck";

  async function removeTruck(t: TruckView) {
    if (!window.confirm(`Remove truck ${t.truckNo}?`)) return;
    setError(null);
    try {
      await api.deleteTruck(t.id);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  }

  async function removeReading(b: BoilerReadingView) {
    if (!window.confirm(`Remove the boiler reading of ${formatDate(b.date)}?`)) return;
    setError(null);
    try {
      await api.deleteBoilerReading(b.id);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  }

  const truckColumns: Column<TruckView>[] = [
    dateCol("Date", (t) => t.date),
    textCol("Truck", (t) => t.truckNo, { strong: true }),
    ...(streams.length > 1 ? [textCol<TruckView>("Category", (t) => categoryOf(t.stream))] : []),
    // The weighbridge columns of the client's trackers: gross, tare, then the net worked out from them.
    kgCol("Loaded (gross)", (t) => (t.grossKg ? Number(t.grossKg) : null)),
    kgCol("Empty (tare)", (t) => (t.tareKg ? Number(t.tareKg) : null)),
    kgCol("Net weight", (t) => t.netKg, { strong: true }),
    textCol("Vendor", (t) => t.buyer, { wrap: true }),
    inDetails(textCol("Weighbridge slip", (t) => t.slipNo)),
    statusCol("Status", (t) => TRUCK_STATUS_LABELS[t.status], (t) => <Pill tone={t.status === "closed" ? "entry" : "decision"} label={TRUCK_STATUS_LABELS[t.status]} />),
    ...(can.canFloor ? [{
      label: "", align: "right" as const, nowrap: true,
      render: (t: TruckView) => (t.status === "closed" ? "" : (
        <span className="inline-flex items-center gap-1">
          <Button variant="secondary" onClick={() => setTruck(t)}>Continue</Button>
          <IconButton icon="delete" label={`Remove truck ${t.truckNo}`} onClick={() => removeTruck(t)} />
        </span>
      )),
    }] : []),
  ];

  const boilerColumns: Column<BoilerReadingView>[] = [
    dateCol("Date", (b) => b.date),
    kgCol("Shell consumed", (b) => Number(b.shellKg)),
    numCol("Running hours", (b) => (b.runningHours ? Number(b.runningHours) : null)),
    ...(can.canFloor ? [{
      label: "", align: "right" as const, nowrap: true,
      render: (b: BoilerReadingView) => (
        <IconButton icon="delete" label={`Remove the boiler reading of ${formatDate(b.date)}`} onClick={() => removeReading(b)} />
      ),
    }] : []),
  ];

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h4 className="text-[13px] font-bold text-warmstone-900">Trucks</h4>
          {can.canFloor && <Button icon="add" onClick={() => setTruck("new")}>{addLabel}</Button>}
        </div>
        {trucks.length > 0
          ? <DataTable pageSize={PRODUCTION_PAGE_SIZE} columns={truckColumns} rows={trucks} keyFn={(t) => String(t.id)} details={{ title: (t) => `Truck ${t.truckNo}` }} />
          : <p className="text-[13px] text-warmstone-500">No truck has taken {what} yet.</p>}
      </div>
      {boiler && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h4 className="text-[13px] font-bold text-warmstone-900">Boiler</h4>
            {can.canFloor && <Button variant="secondary" icon="add" onClick={() => setBurning(true)}>Record shell consumed</Button>}
          </div>
          {data.boiler.length > 0 && <DataTable pageSize={PRODUCTION_PAGE_SIZE} columns={boilerColumns} rows={data.boiler} keyFn={(b) => String(b.id)} />}
        </div>
      )}
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      {truck && (
        <Modal wide title={truck === "new" ? addLabel : `Truck ${truck.truckNo}`} onClose={() => setTruck(null)}>
          <TruckForm truck={truck === "new" ? null : truck} streams={streams} onSaved={() => { setTruck(null); onChanged(); }} />
        </Modal>
      )}
      {burning && (
        <Modal title="Shell consumed by the boiler" onClose={() => setBurning(false)}>
          <BoilerForm onSaved={() => { setBurning(false); onChanged(); }} />
        </Modal>
      )}
    </div>
  );
}

/** A by-product's own card: a title, what it is, then its trucks. */
export function ByProductsCard({ title, hint, ...rest }: { title: string; hint: string } & Parameters<typeof ByProducts>[0]) {
  return (
    <Card>
      <div className="px-5 pt-4 pb-3 border-b border-warmstone-100">
        <CardTitle>{title}</CardTitle>
        <p className="text-[12px] text-warmstone-500 mt-0.5">{hint}</p>
      </div>
      <div className="px-5 pt-4 pb-5"><ByProducts {...rest} /></div>
    </Card>
  );
}

function TruckForm({ truck, streams, onSaved }: { truck: TruckView | null; streams: readonly Stream[]; onSaved: () => void }) {
  // A stage with one by-product names it already.
  const [v, setV] = useState<TruckInput>(truck ?? { date: todayIso(), documentsChecked: false, ...(streams.length === 1 ? { stream: streams[0] } : {}) });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof TruckInput) => (e: { target: { value: string } }) => setV((p) => ({ ...p, [key]: e.target.value }));
  const net = truckNetKg(v);
  const closing = truckCloses(v);
  const today = todayIso();
  const problems = truckProblems(v, today);
  const [tried, setTried] = useState(false);
  // A field's problem shows once something is typed in it, or after a save was tried.
  const shown = (k: TruckField) => (tried || String(v[k] ?? "").trim() ? problems[k] : undefined);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    const hard = Object.values(problems).find((p) => p && !p.soft);
    if (hard) return setError(hard.message);
    const problem = truckError(v);
    if (problem) return setError(problem);
    setSaving(true);
    setError(null);
    try {
      if (truck) await api.updateTruck(truck.id, v);
      else await api.addTruck(v);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-[13px] text-warmstone-800">Save as the truck moves: first at the gate, then each weighing. With both weights and the vendor, the truck is closed.</p>
      <div className="grid sm:grid-cols-2 gap-3">
        {streams.length > 1 && (
          // The client's own Category words (file 14: "Calibration Dust", not the app's "Dust & voids"; 9 Dec 2026, user).
          <Field label="Category">
            <SearchSelect
              id="truck-category" value={v.stream ?? ""} clearable={false} disabled={Boolean(truck)} aria-label="Category" placeholder="Choose the category…"
              options={streams.map((k) => ({ value: k, label: categoryOf(k) }))}
              onChange={(stream) => setV((p) => ({ ...p, stream: stream as Stream }))}
            />
          </Field>
        )}
        <Field label="Date" problem={shown("date")}><DateInput value={v.date ?? ""} max={today} onChange={(d) => setV((p) => ({ ...p, date: d }))} className={inputClass} /></Field>
        <Field label="Truck number" hint="Like 827KT01 or AA459KL03" problem={shown("truckNo")}><Input value={v.truckNo ?? ""} onChange={set("truckNo")} /></Field>
        <Field label="Driver (optional)"><Input value={v.driver ?? ""} onChange={set("driver")} /></Field>
      </div>
      <label className="flex items-center gap-2 text-[13px] font-semibold text-warmstone-900 cursor-pointer">
        <input type="checkbox" checked={Boolean(v.documentsChecked)} onChange={(e) => setV((p) => ({ ...p, documentsChecked: e.target.checked }))} />
        The truck's documents are checked
      </label>
      <fieldset disabled={!v.documentsChecked} className={v.documentsChecked ? "" : "opacity-50"}>
        <legend className="block text-[13px] font-bold text-warmstone-900 mb-3">Weighbridge{v.documentsChecked ? "" : " · opens after the documents are checked"}</legend>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <Field label="Loaded, gross (kg)" problem={shown("grossKg")}><Input numeric value={v.grossKg ?? ""} onChange={set("grossKg")} /></Field>
          <Field label="Empty, tare (kg)" problem={shown("tareKg")}><Input numeric value={v.tareKg ?? ""} onChange={set("tareKg")} /></Field>
          {/* Worked out, never typed: the trackers' NET WEIGHT (KGS) is gross − tare on every row. */}
          <Field label={<span className="flex items-center justify-between gap-2"><span>Net weight (kg)</span><CalculatedBadge typed={false} /></span>} hint="Loaded − empty">
            <Input numeric readOnly tabIndex={-1} value={net !== null && net > 0 ? String(net) : ""} placeholder="Calculated automatically" />
          </Field>
          <Field label="Weighbridge slip" problem={shown("slipNo")}><Input inputMode="numeric" value={v.slipNo ?? ""} onChange={set("slipNo")} /></Field>
        </div>
      </fieldset>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Buyer or vendor" hint="With both weights in, this closes the truck."><Input value={v.buyer ?? ""} onChange={set("buyer")} /></Field>
        <Field label="Price of the truck (optional)" problem={shown("price")}><MoneyInput value={v.price ?? ""} onChange={(price) => setV((f) => ({ ...f, price }))} /></Field>
      </div>
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      <div className="flex justify-end">
        <Button type="submit" icon="check" disabled={saving}>{closing ? "Close the truck" : "Save the truck"}</Button>
      </div>
    </form>
  );
}

function BoilerForm({ onSaved }: { onSaved: () => void }) {
  const [v, setV] = useState<BoilerInput>({ date: todayIso() });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = boilerError(v);
    if (problem) return setError(problem);
    setSaving(true);
    setError(null);
    try {
      await api.addBoilerReading(v);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Date"><DateInput value={v.date ?? ""} max={todayIso()} onChange={(d) => setV((p) => ({ ...p, date: d }))} className={inputClass} /></Field>
      {/* The client's word (file 15 "Boiler Consumption", QTY Consumed), 9 Dec 2026, user. */}
      <Field label="Shell consumed by the boiler (kg)"><Input numeric value={v.shellKg ?? ""} onChange={(e) => setV((p) => ({ ...p, shellKg: e.target.value }))} /></Field>
      <Field label="Running hours (optional)"><Input numeric value={v.runningHours ?? ""} onChange={(e) => setV((p) => ({ ...p, runningHours: e.target.value }))} /></Field>
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      <div className="flex justify-end">
        <Button type="submit" icon="check" disabled={saving}>Save the reading</Button>
      </div>
    </form>
  );
}
