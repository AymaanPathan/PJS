import { useState, type FormEvent, type ReactNode } from "react";
import { ProductionBinSelect } from "./ProductionBinSelect";
import { Button } from "../ui/Button";
import { ProblemText, inputClass } from "../ui/Input";
import { api, ApiError } from "../../repository/api";
import { palletBagsKg, palletProblems } from "@anagroci/contract/domain/rcnWeighing";
import { TotalsBox } from "./DayEndWeights";
import { Pill } from "../ui/Pill";
import { Link } from "react-router-dom";
import type { FieldProblem } from "@anagroci/contract/domain/fieldRules";
import { formatDate, formatDateTime } from "@anagroci/contract/domain/dateFormat";
import type { RcnPallet, RcnPalletInput, RcnReceipt } from "@anagroci/contract/types/rcnReceipt";

const cellInput = `${inputClass} tabular-nums`;
const kg2 = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/**
 * A load's weighing, as the client's "19. RCN Receipts Tally Sheet" records it, in three plain parts: the pallets (their
 * Online sheet's columns), where its empty pallets, jute bags, dust and voids stand, then the Print form's totals box in its own words.
 * Since 1 Dec 2026 the empty pallets, dust and voids, and since 29 Dec the jute bags, are each production bin's day-end weights, entered on the run's page
 * (Production bins); a load weighed before then, or uploaded from the tally sheet, keeps its own. Totals are the server's
 * (receipt.weighing). Production weighs (30 Nov 2026); read-only for everyone else.
 */
export function WeighingCard({ receipt, canEdit, onChanged }: {
  receipt: RcnReceipt;
  canEdit: boolean;
  /** The production bins this run's pallets already went into, offered while typing one. */
  onChanged: () => void;
}) {
  return (
    <div className="space-y-6">
      {!canEdit && <p className="text-[12px] text-warmstone-500">Production weighs the load on the scale in the production area. What it has weighed so far shows here.</p>}
      <Part n={1} title="Pallets weighed · one row per pallet">
        {canEdit && (
          <p className="text-[12px] text-warmstone-500">
            Each row is one pallet on the scale. Put the pallet on the scale, fill in the new pallet's row and press Add pallet: it is
            saved and a new row opens for the next pallet.
          </p>
        )}
        <PalletTable receipt={receipt} editable={canEdit} onChanged={onChanged} />
      </Part>
      <Part n={2} title="Empty pallets, jute bags, dust and voids">
        {receipt.finalWeight ? <SavedFinal receipt={receipt} /> : <LoadDayEnds receipt={receipt} />}
      </Part>
      <Part n={3} title="Totals">
        <TotalsBox
          t={receipt.weighing}
          mode={receipt.weighing.source === "load" ? "silos" : "net"}
          // Both are day-end weights: until those are saved, only the gross is known.
          pending={{ pallets: !receipt.weighing.closed, bags: !receipt.weighing.closed }}
        />
      </Part>
    </div>
  );
}

function Part({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h4 className="flex items-center gap-2 text-[13px] font-bold text-warmstone-900">
        <span className="w-6 h-6 rounded-full bg-brand-50 border border-brand-200 text-brand-800 text-[11px] font-bold flex items-center justify-center">{n}</span>
        {title}
      </h4>
      {children}
    </section>
  );
}

const TH = "text-left font-semibold px-3 py-2 align-bottom";

/** A column heading with a line under it saying what the figure covers, so nobody reads a pallet's total as one bag's. */
function Th({ label, sub, className = "" }: { label: string; sub?: string; className?: string }) {
  return (
    <th className={`${TH} ${className}`}>
      {label}
      {sub && <span className="block text-[11px] font-normal text-warmstone-500">{sub}</span>}
    </th>
  );
}

function PalletTable({ receipt, editable, onChanged }: { receipt: RcnReceipt; editable: boolean; onChanged: () => void }) {
  const [editingId, setEditingId] = useState<number | null>(null);
  const last = receipt.pallets.at(-1);
  // Bags' weight per pallet only for a load that brought its own (the client's tally sheet): on screen the day's total is
  // typed at day end instead (user, 29 Dec 2026).
  const withBags = receipt.finalWeight !== null;

  if (receipt.pallets.length === 0 && !editable) return <p className="text-[13px] text-warmstone-500">No pallets weighed yet.</p>;

  return (
    <div className="rounded-xl border border-warmstone-200 bg-white overflow-x-auto">
      {/* The tally sheet's Online columns: Pallet No, Gross Weight, No of Bags, Bags Weight, Bin No (the production bin). */}
      <table className="w-full text-[13px]">
        <thead className="bg-warmstone-50 text-[12px] text-warmstone-600">
          <tr>
            <Th className="w-20" label="Pallet No" />
            <Th label="Gross weight (kg)" sub="this pallet on the scale: RCN + bags + pallet" />
            <Th label="No of bags" sub="on this pallet" />
            {withBags && <Th label="Total bags weight (kg)" sub="all bags on this pallet" />}
            <Th label="Production bin" sub="where this pallet's RCN goes" />
            {editable && <th className="px-3 py-2" />}
          </tr>
        </thead>
        <tbody>
          {receipt.pallets.map((p) =>
            editingId === p.id ? (
              <PalletRow key={p.id} label={String(p.no)} withBags={withBags} initial={{ ...p, bagsKg: p.bagsKg || (withBags ? String(palletBagsKg(p)) : "") }} submitLabel="Save pallet" onCancel={() => setEditingId(null)} save={(v) => api.updateRcnPallet(p.id, v)} onSaved={() => { setEditingId(null); onChanged(); }} />
            ) : (
              <tr key={p.id} className="border-t border-warmstone-100">
                <td className="px-3 py-2 text-warmstone-500 tabular-nums">{p.no}</td>
                <td className="px-3 py-2 tabular-nums">{p.grossKg}</td>
                <td className="px-3 py-2 tabular-nums">{p.bags}</td>
                {withBags && (
                  <td className="px-3 py-2 tabular-nums">
                    {p.bagsKg || <span className="text-warmstone-500" title="The tally sheet's own bags × 0.65">{kg2(palletBagsKg(p))}</span>}
                  </td>
                )}
                <td className="px-3 py-2 font-mono">{p.factoryBin}</td>
                {editable && (
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <button type="button" className="text-brand-700 font-semibold hover:underline mr-3" onClick={() => setEditingId(p.id)}>Edit</button>
                    <DeleteButton pallet={p} onChanged={onChanged} />
                  </td>
                )}
              </tr>
            ),
          )}
          {editable && editingId === null && (
            <PalletRow
              key={receipt.pallets.length}
              label={String(receipt.pallets.length + 1)}
              isNew
              withBags={withBags}
              // Most pallets carry 30 bags into the same factory bin as the one before, so both carry over.
              initial={{ grossKg: "", bags: last?.bags ?? "30", bagsKg: "", factoryBin: last?.factoryBin ?? "" }}
              submitLabel="Add pallet"
              autoFocus={receipt.pallets.length > 0}
              save={(v) => api.addRcnPallet(receipt.id, v)}
              onSaved={onChanged}
            />
          )}
        </tbody>
      </table>
    </div>
  );
}

/**
 * One pallet's inputs as a table row; Enter saves, as on the scale you type the next one right away. Each value is checked as
 * it is typed (contract palletProblems): amber warns and still saves, red can't be right and holds the row back.
 */
function PalletRow({ label, isNew, withBags, initial, submitLabel, autoFocus, save, onSaved, onCancel }: {
  label: string;
  /** The empty row at the bottom: the next pallet, not yet saved. */
  isNew?: boolean;
  /** Ask for the bags' weight of this pallet too (see PalletTable). */
  withBags?: boolean;
  initial: RcnPalletInput;
  submitLabel: string;
  autoFocus?: boolean;
  save: (v: RcnPalletInput) => Promise<unknown>;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const [v, setV] = useState<RcnPalletInput>(initial);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formId = `pallet-${label}`;
  const set = (key: keyof RcnPalletInput) => (e: { target: { value: string } }) => setV((p) => ({ ...p, [key]: e.target.value }));
  const problems = palletProblems(v);
  // Blank boxes say "enter …" only once Add pallet is pressed; a typed value is judged at once.
  const shown = (k: keyof RcnPalletInput): FieldProblem | undefined => (tried || (v[k] ?? "").trim() ? problems[k] : undefined);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (Object.values(problems).some((p) => p && !p.soft)) return;
    setSaving(true);
    setError(null);
    try {
      await save(v);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSaving(false);
    }
  }

  const cell = (k: keyof RcnPalletInput, input: ReactNode) => {
    const p = shown(k);
    return <td className="px-3 py-2 align-top">{input}{p && <ProblemText problem={p} />}</td>;
  };

  return (
    <>
      <tr className="border-t border-warmstone-100 bg-brand-50/40">
        <td className="px-3 py-2 text-warmstone-500 tabular-nums align-top whitespace-nowrap">
          {label}
          {isNew && <span className="ml-1.5 text-[11px] font-semibold text-brand-700">New</span>}
          {/* A <form> can't sit inside a table row, so the inputs join it by id. */}
          <form id={formId} onSubmit={submit} noValidate />
        </td>
        {cell("grossKg", <input form={formId} autoFocus={autoFocus} inputMode="decimal" className={cellInput} value={v.grossKg ?? ""} onChange={set("grossKg")} placeholder="e.g. 2308.9" aria-label={`Pallet ${label}: gross weight (kg)`} />)}
        {cell("bags", <input form={formId} inputMode="numeric" className={cellInput} value={v.bags ?? ""} onChange={set("bags")} aria-label={`Pallet ${label}: no of bags`} />)}
        {withBags && cell("bagsKg", <input form={formId} inputMode="decimal" className={cellInput} value={v.bagsKg ?? ""} onChange={set("bagsKg")} placeholder="e.g. 19.5 (all bags)" aria-label={`Pallet ${label}: total bags weight (kg)`} />)}
        {/* Picked from the factory's list, or added to it here (8 Dec 2026): only production weighs, and may add a bin. */}
        {cell("factoryBin", <div className="min-w-40"><ProductionBinSelect id={`${formId}-bin`} canAdd value={v.factoryBin ?? ""} onChange={(code) => setV((p) => ({ ...p, factoryBin: code }))} aria-label={`Pallet ${label}: production bin`} /></div>)}
        <td className="px-3 py-2 text-right whitespace-nowrap align-top">
          {onCancel && <span className="mr-2"><Button variant="secondary" onClick={onCancel}>Cancel</Button></span>}
          <Button type="submit" form={formId} disabled={saving}>{submitLabel}</Button>
        </td>
      </tr>
      {error && (
        <tr>
          <td colSpan={6} role="alert" className="px-3 pb-2 text-[12px] text-danger-700">{error}</td>
        </tr>
      )}
    </>
  );
}

function DeleteButton({ pallet, onChanged }: { pallet: RcnPallet; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  async function remove() {
    if (!window.confirm(`Remove pallet ${pallet.no} (${pallet.grossKg} kg)?`)) return;
    setBusy(true);
    try {
      await api.deleteRcnPallet(pallet.id);
      onChanged();
    } catch (err) {
      window.alert(err instanceof ApiError ? err.message : String(err));
      setBusy(false);
    }
  }
  return <button type="button" disabled={busy} className="text-danger-700 font-semibold hover:underline" onClick={remove}>Remove</button>;
}

function SavedFinal({ receipt }: { receipt: RcnReceipt }) {
  const fw = receipt.finalWeight;
  if (!fw) return <p className="text-[13px] text-warmstone-500">Not saved yet.</p>;
  return (
    <p className="text-[13px] text-warmstone-800">
      Pallet weight {fw.emptyPallets.map((s) => s.weightKg).join(" + ")} kg · dust {fw.dustKg || "-"} kg · voids {fw.voidsKg || "-"} kg
      <span className="text-warmstone-500"> · this load's own, saved {formatDateTime(fw.finalisedAt)}{fw.finalisedBy ? ` by ${fw.finalisedBy}` : ""}</span>
    </p>
  );
}

/**
 * Where the load's empty pallets, jute bags, dust and voids stand: one line per production bin its pallets went into, saved or still to
 * enter at day end, on the run's page. The load's net leaves its warehouse bin once all of them are saved.
 */
function LoadDayEnds({ receipt }: { receipt: RcnReceipt }) {
  const bins = [...new Set(receipt.pallets.map((p) => p.factoryBin.trim().toUpperCase()))];
  if (bins.length === 0) return <p className="text-[13px] text-warmstone-500">Weigh a pallet first.</p>;
  const waiting = new Set(receipt.weighing.waitingFor.map((w) => w.factoryBin));
  const runHref = `/production/runs/${encodeURIComponent(receipt.batchCode)}?stage=intake`;
  return (
    <div className="space-y-2">
      <p className="text-[12px] text-warmstone-500">
        Weighed together at day end for each production bin, then shared between that day's loads by their gross weight. Entered under
        Production bins on the <Link to={runHref} className="font-semibold text-brand-700 hover:text-brand-800">run's page</Link>.
      </p>
      <ul className="space-y-1">
        {bins.map((b) => (
          <li key={b} className="flex items-center gap-2 text-[13px] text-warmstone-800">
            <span className="font-mono font-semibold">{b}</span> · {formatDate(receipt.date)}
            <Pill tone={waiting.has(b) ? "decision" : "entry"} label={waiting.has(b) ? "Day-end weights to enter" : "Saved"} />
          </li>
        ))}
      </ul>
    </div>
  );
}
