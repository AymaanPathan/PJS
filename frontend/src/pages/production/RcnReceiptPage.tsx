import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Card, CardTitle } from "../../components/ui/Card";
import { Button } from "../../components/ui/Button";
import { inputClass } from "../../components/ui/Input";
import { api, ApiError } from "../../repository/api";
import { Pill } from "../../components/ui/Pill";
import { ProgressBar } from "../../components/ui/ProgressBar";
import { StatBlock } from "../../components/ui/StatBlock";
import { StepNav, type StepItem } from "../../components/ui/StepNav";
import { RcnQualityPill, RcnReceiptStatusPill, formatKg, formatKgDiff } from "../../components/production/batchUi";
import { MoistureCard } from "../../components/production/MoistureCard";
import { WeighingCard } from "../../components/production/WeighingCard";
import { RcnIssueCard } from "../../components/production/RcnIssueCard";
import { SheetRef } from "../../components/ui/SheetRef";
import { LOAD_STEPS, firstStepFor, loadStepStatuses, stepsDone, type LoadPermissions, type LoadStepId } from "../../components/production/loadSteps";
import { useProductionLogs, useRcnReceipts } from "../../state/rcnReceipts";
import { CollapsibleCard } from "../../components/ui/CollapsibleCard";
import { ActivityLog } from "../../components/logs/ActivityLog";
import { useProductionPermissions } from "../../state/AuthContext";
import { formatDate, formatDateTime } from "@anagroci/contract/domain/dateFormat";
import { issueDifference } from "@anagroci/contract/domain/rcnIssue";
import type { RcnReceipt } from "@anagroci/contract/types/rcnReceipt";

const isStep = (v: string | null): v is LoadStepId => LOAD_STEPS.some((s) => s.id === v);

/**
 * One load (RCN receipt) on a page of its own, laid out like a truck's Reception page: where it came from and where each
 * team's step stands at the top, its kg at a glance, then its steps down the side and the picked step's form beside them.
 * One step per client Excel file, each saying which file it replaces (loadSteps.ts). Three teams work on a load side by
 * side (user, 30 Nov 2026), so every step can be opened at any time and each says on its own whose move it is. The page
 * reads itself again on every live update, so one team sees another's step move. The picked step is in the URL (?step=).
 */
export function RcnReceiptPage() {
  const { code = "", id = "" } = useParams();
  const receipts = useRcnReceipts(code, { enabled: Boolean(code) });
  const perm = useProductionPermissions();
  const [params, setParams] = useSearchParams();

  const receipt = receipts.rows.find((r) => r.id === id);
  if (!receipt) {
    return <div className="p-10 text-warmstone-400 text-[13px]">{receipts.loading ? "Loading…" : receipts.error ?? `Load ${id} isn't in production run ${code}.`}</div>;
  }

  // Every step stays open to its team: the final weight is saved again to correct it, and the silos follow (1 Dec 2026).
  const can: LoadPermissions = {
    canReceive: perm.intake,
    canReview: perm.intake,
    canEnterMoisture: perm.moistureCheck,
    canWeigh: perm.weigh,
  };
  const onChanged = () => void receipts.refetch();
  const statuses = loadStepStatuses(receipt);
  const done = stepsDone(receipt);
  const asked = params.get("step");
  const step: LoadStepId = isStep(asked) ? asked : firstStepFor(receipt, can);
  const pick = (s: LoadStepId) => setParams((p) => { const next = new URLSearchParams(p); next.set("step", s); return next; }, { replace: true });
  const def = LOAD_STEPS.find((s) => s.id === step)!;
  // Under each step, whose it is and where it stands; its mark says the same at a glance.
  const steps: StepItem<LoadStepId>[] = LOAD_STEPS.map((s) => ({ id: s.id, label: s.label, state: statuses[s.id].state, sub: `${s.team} · ${statuses[s.id].label}` }));
  const waits = LOAD_STEPS.filter((s) => statuses[s.id].waitsOn).map((s) => ({ step: s.label, who: statuses[s.id].waitsOn! }));
  const productionBins = [...new Set(receipts.rows.flatMap((r) => r.pallets.map((p) => p.factoryBin)).filter(Boolean))].sort();
  const runHref = `/production/runs/${encodeURIComponent(code)}?stage=intake`;

  return (
    <div className="space-y-5">
      <nav className="flex items-center gap-1.5 text-[13px] text-warmstone-500" aria-label="Breadcrumb">
        <Link to="/production/runs" className="hover:text-brand-700">Production runs</Link>
        <span className="material-symbols-outlined text-[16px] text-warmstone-300">chevron_right</span>
        <Link to={runHref} className="font-mono hover:text-brand-700">{code}</Link>
        <span className="material-symbols-outlined text-[16px] text-warmstone-300">chevron_right</span>
        <span className="font-mono font-semibold text-warmstone-900">{receipt.id}</span>
      </nav>

      <Card>
        <div className="px-5 py-4 flex flex-col lg:flex-row lg:items-start justify-between gap-5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-warmstone-500 mb-1.5">RCN receipt · Production run {code}</p>
            <h1 className="text-2xl font-bold tracking-tight text-warmstone-900 flex flex-wrap items-center gap-3">
              <span className="font-mono">{receipt.id}</span> <RcnReceiptStatusPill status={receipt.status} />
              {/* The quality has its own status, beside the kg's: neither waits for the other (30 Nov 2026). */}
              <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-warmstone-500">Quality <RcnQualityPill quality={receipt.quality} /></span>
            </h1>
            <p className="text-[13px] text-warmstone-500 mt-1">
              BTM {receipt.btmNo} · from source bin <span className="font-mono">{receipt.binCode}</span> · {formatDate(receipt.date)}
            </p>
          </div>
          <div className="bg-warmstone-50 border border-warmstone-200 rounded-xl p-4 w-full lg:w-96">
            <div className="flex items-center justify-between mb-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-warmstone-500">Progress</p>
              <span className="text-[12px] font-semibold text-warmstone-700 tabular-nums">{done} of {LOAD_STEPS.length} steps</span>
            </div>
            <ProgressBar value={done} max={LOAD_STEPS.length} label="Steps done" />
            {/* Each team's move, side by side: no step waits for another (30 Nov 2026). */}
            {waits.length === 0 ? (
              <p className="mt-2 text-[13px] font-semibold text-warmstone-900">Every step is done.</p>
            ) : (
              <ul className="mt-2 space-y-1">
                {waits.map((w) => (
                  <li key={w.step} className="flex items-start gap-1.5 text-[12px] text-warmstone-700">
                    <span aria-hidden="true" className="material-symbols-outlined text-[16px] text-ambernut-700">schedule</span>
                    <span><span className="font-semibold text-warmstone-900">{w.step}:</span> {w.who}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Card>

      <LoadFigures receipt={receipt} />

      <div className="grid lg:grid-cols-[17rem_minmax(0,1fr)] gap-5 items-start">
        <aside className="bg-white border border-warmstone-200 rounded-2xl shadow-xs p-2 lg:sticky lg:top-4">
          <StepNav label="Steps of this load" steps={steps} selected={step} onSelect={pick} />
        </aside>

        <Card>
          <div className="px-5 pt-4 pb-3 border-b border-warmstone-100 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <CardTitle>{def.label}</CardTitle>
                <p className="text-[12px] text-warmstone-500 mt-0.5">{def.hint}</p>
              </div>
              <Pill tone={statuses[step].tone} label={statuses[step].label} />
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <LoadBins receipt={receipt} />
              {def.sheet && <SheetRef sheets={[`${def.sheet}.xlsx`]} />}
            </div>
          </div>
          <div className="p-5">
            {step === "receipt" && <RegisterRow receipt={receipt} runHref={runHref} canEdit={can.canReceive} onChanged={onChanged} />}
            {step === "issue" && (
              <div className="space-y-6">
                <RcnIssueCard receipt={receipt} canEdit={can.canReceive} onChanged={onChanged} />
                {/* The sheet's quality columns: the QFS Officer's check at issue, asked for and approved like the one at intake. */}
                <section className="space-y-3 border-t border-warmstone-100 pt-5">
                  <h3 className="text-[13px] font-bold text-warmstone-900">Quality check at issue</h3>
                  <MoistureCard receipt={receipt} point="issue" canAsk={can.canReview} canEnter={can.canEnterMoisture} direct={perm.isAdmin} onChanged={onChanged} />
                </section>
              </div>
            )}
            {step === "moisture" && <MoistureCard receipt={receipt} canAsk={can.canReview} canEnter={can.canEnterMoisture} direct={perm.isAdmin} onChanged={onChanged} />}
            {step === "weighing" && <WeighingCard receipt={receipt} canEdit={can.canWeigh} productionBins={productionBins} onChanged={onChanged} />}
          </div>
        </Card>
      </div>

      {perm.readLogs && <LoadHistory loadId={receipt.id} />}
    </div>
  );
}

/**
 * The load's own history, as a truck's History tab on Reception: every saved change to it — its record, quality checks,
 * pallets and final weight — newest first, with who made it and how. Production's log narrowed to this load.
 */
function LoadHistory({ loadId }: { loadId: string }) {
  const log = useProductionLogs("", "", loadId);
  return (
    <CollapsibleCard title="History" meta={log.loading ? undefined : `${log.rows.length} change${log.rows.length === 1 ? "" : "s"}`}>
      <ActivityLog other={log.rows} loading={log.loading} error={log.error} emptyHint="Every saved change to this load shows here, with who made it and when." />
    </CollapsibleCard>
  );
}

/**
 * The load's kg at a glance, as the tally's totals box gives them; a net only once its empty pallets are known (its production
 * bins' day-end weights). The net then leaves the warehouse bin and is in the production bin, shown in green; a load with its
 * own final weight (before 1 Dec 2026, or the tally sheet) went straight into the silos at net − dust − voids.
 */
function LoadFigures({ receipt }: { receipt: RcnReceipt }) {
  const t = receipt.weighing;
  const closed = t.closed;
  const own = t.source === "load";
  // Weighed but its day-end weights not saved yet: its gross is in the production bin, its net pending.
  const pending = !closed && t.pallets > 0;
  const bins = [...new Set(receipt.pallets.map((p) => p.factoryBin))].join(", ");
  const issued = receipt.issue?.netKg ?? null;
  const diff = issueDifference(issued, t);
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-4">
      <StatBlock icon="pallet" label="Pallets" value={String(t.pallets)} sub={`${t.bags.toLocaleString("en-US")} bags`} />
      <StatBlock icon="scale" label="Gross" value={t.pallets ? formatKg(t.grossKg) : "-"} />
      <StatBlock icon="remove" label="Pallets + bags" value={closed ? formatKg(t.bagsKg + t.palletKg) : pending ? "Pending" : "-"} sub={closed ? undefined : "after the day-end weights"} />
      <StatBlock icon="outbox" label="Net issued" value={issued === null ? "-" : formatKg(issued)} sub={issued === null ? "not entered yet" : "by the warehouse"} />
      <StatBlock icon="inventory_2" label="Net received" value={closed ? formatKg(t.netKg) : pending ? "Pending" : "-"} sub={closed ? "out of the warehouse bin" : pending ? "after the day-end weights" : undefined} />
      <StatBlock icon="compare_arrows" label="Difference" value={diff === null ? (issued !== null && !closed ? "Pending" : "-") : formatKgDiff(diff)} sub={diff === null ? "received − issued" : diff === 0 ? "issued = received" : diff > 0 ? "more received than issued" : "less received than issued"} />
      {own
        ? <StatBlock icon="move_down" label="In the silos" value={formatKg(t.toSilosKg)} sub={`dust ${formatKg(t.dustKg)} · voids ${formatKg(t.voidsKg)}`} tone="success" />
        : <StatBlock
            icon="move_down" label="In the production bin"
            value={closed ? formatKg(t.netKg) : pending ? formatKg(t.grossKg) : "-"}
            sub={closed ? `net · ${bins}` : pending ? `gross · ${bins} · net pending day-end` : "after the first pallet"}
            tone={closed ? "success" : "default"}
          />}
    </div>
  );
}

/**
 * Which bins this load is worked between, repeated on every step so nobody has to scroll back up to check: the source bin
 * it came from (the warehouse bin, the tally sheet's "Source BIN") and the production bin its pallets went into (its "Bin
 * No"). The production bin only exists once pallets are weighed, so until then it says so.
 */
function LoadBins({ receipt }: { receipt: RcnReceipt }) {
  const productionBins = [...new Set(receipt.pallets.map((p) => p.factoryBin).filter(Boolean))];
  return (
    <p className="inline-flex flex-wrap items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-3 py-1 text-[12px] text-brand-800">
      <span className="material-symbols-outlined text-[16px]">inventory_2</span>
      <span className="font-semibold">Source bin</span>
      <span className="font-mono font-semibold">{receipt.binCode}</span>
      <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
      <span className="font-semibold">Production bin</span>
      {productionBins.length > 0
        ? <span className="font-mono font-semibold">{productionBins.join(", ")}</span>
        : <span>given at weighing</span>}
    </p>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The receipt step: the load as its row in the client's "1. RCN Receipts" register, in the register's columns and words
 * (Date, Month, Year, Crop Year, BTM No, Source Bin No, BIN No (the production bin), Received Gross Qty, Pallets+Bags Wt, Net Weight). The kg
 * are worked out from the weighing; the crop year is the one value typed here.
 */
function RegisterRow({ receipt, runHref, canEdit, onChanged }: { receipt: RcnReceipt; runHref: string; canEdit: boolean; onChanged: () => void }) {
  const t = receipt.weighing;
  const closed = t.closed;
  const factoryBins = [...new Set(receipt.pallets.map((p) => p.factoryBin))];
  const cells: [string, ReactNode][] = [
    ["Date", formatDate(receipt.date)],
    ["Month", `${MONTHS[Number(receipt.date.slice(5, 7)) - 1]}-${receipt.date.slice(2, 4)}`],
    ["Year", receipt.date.slice(0, 4)],
    ["Crop Year", <CropYear key="crop" receipt={receipt} canEdit={canEdit} onChanged={onChanged} />],
    ["BTM No", receipt.btmNo],
    ["Source Bin No", <span key="src" className="font-mono">{receipt.binCode}</span>],
    ["Production Bin No", factoryBins.length ? <span key="bin" className="font-mono">{factoryBins.join(", ")}</span> : "-"],
    ["Received Gross Qty (kgs)", t.pallets ? formatKg(t.grossKg) : "-"],
    ["Pallets+Bags Wt (kgs)", closed ? formatKg(t.bagsKg + t.palletKg) : t.pallets ? "Pending" : "-"],
    ["Net Weight (kgs)", closed ? formatKg(t.netKg) : t.pallets ? "Pending" : "-"],
  ];
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-x-6 gap-y-4">
        {cells.map(([label, value]) => (
          <div key={label}>
            <dt className="text-[11px] font-semibold text-warmstone-500">{label}</dt>
            <dd className="text-[13px] font-medium text-warmstone-900 tabular-nums mt-0.5">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-[12px] text-warmstone-500">
        Production run <Link to={runHref} className="font-mono hover:text-brand-700">{receipt.batchCode}</Link> · recorded {formatDateTime(receipt.createdAt)}{receipt.createdBy ? ` by ${receipt.createdBy}` : ""}
      </p>
    </div>
  );
}

/** The crop year, given or corrected in place: a load made from the tally sheet arrives without one. */
function CropYear({ receipt, canEdit, onChanged }: { receipt: RcnReceipt; canEdit: boolean; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(receipt.cropYear ?? receipt.date.slice(0, 4));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!editing) {
    return (
      <span className="inline-flex items-center gap-2">
        {receipt.cropYear ?? <span className="text-warmstone-400">Not given</span>}
        {canEdit && <button type="button" className="text-[12px] font-semibold text-brand-700 hover:underline" onClick={() => setEditing(true)}>{receipt.cropYear ? "Change" : "Add"}</button>}
      </span>
    );
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.setRcnCropYear(receipt.id, value);
      setEditing(false);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }
  return (
    <form onSubmit={save} className="space-y-1">
      <span className="flex items-center gap-1.5">
        <input autoFocus inputMode="numeric" className={`${inputClass} tabular-nums w-24`} value={value} onChange={(e) => setValue(e.target.value)} aria-label="Crop year" />
        <Button type="submit" disabled={saving}>Save</Button>
      </span>
      {error && <span role="alert" className="block text-[12px] text-danger-700">{error}</span>}
    </form>
  );
}

