import { useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { formatKg, formatTonnes } from "../../components/production/batchUi";
import { binQualityColumns } from "../../components/production/binQualityColumns";
import { CarryForwardCard } from "../../components/production/CarryForwardCard";
import { PageHeader } from "../../components/ui/PageHeader";
import { DateInput } from "../../components/ui/DateInput";
import { Button } from "../../components/ui/Button";
import { Card, CardTitle } from "../../components/ui/Card";
import { Field, inputClass } from "../../components/ui/Input";
import { PRODUCTION_PAGE_SIZE, kgCol, numCol, statusCol, textCol } from "../../components/production/columns";
import { DataTable, type Column } from "../../components/ui/DataTable";
import { Pill } from "../../components/ui/Pill";
import { useBatchBins } from "../../state/productionBatches";
import { ProductionFactorySwitcher, useProductionFactory } from "../../state/productionFactory";
import { api, ApiError } from "../../repository/api";
import { DAILY_CAPACITY_KG, MONTHLY_GUIDE_KG, planBatch } from "@anagroci/contract/domain/productionBatch";
import { formatDate, todayIso } from "@anagroci/contract/domain/dateFormat";
import type { AvailableBin } from "@anagroci/contract/types/productionBatch";
import { useMe } from "../../state/AuthContext";
import { runWordsFor, type RunWords } from "../../config/runWords";
/** Why a bin can't be ticked, or undefined when it can. */
function unavailableReason(b: AvailableBin, words: RunWords): string | undefined {
  if (b.inBatch) return words.inRun(b.inBatch);
  if (!b.inMaster) return "Not in Masters › Bins";
  // A Bin filled by a move from another Bin, or by sun drying, holds kg and no Lot of its own.
  if (b.lotCount === 0 && b.kg <= 0) return "No stock";
  // The Truck column marks which truck has no weight; that's the one to open and fix.
  if (b.kg === 0) return "No net stock: record the weight on its truck first";
  return undefined;
}

/**
 * Start a production run: tick the warehouse bins going to production, and say when. Its loads (each BTM slip becomes
 * an RCN receipt) are recorded only on the run's page as they arrive: this screen used to take loads already brought too,
 * and that was removed (Dec 2026) as confusing. The run gets its ID from the system (PR-YAK-2026-001), so there is no
 * name to invent. The bins and their Lots come from procurement, so what is sent is what procurement recorded. The
 * monthly range is a guide only: outside it the screen warns, never blocks.
 */
export function NewProductionRunPage() {
  const navigate = useNavigate();
  const words = runWordsFor(useMe().role);
  const { rows: bins, loading, error: loadError, refetch } = useBatchBins();
  // An admin picks the factory on the runs list; with more than one, say which this run is for.
  const { factory, factories } = useProductionFactory();
  const [selected, setSelected] = useState<string[]>([]);
  const [startDate, setStartDate] = useState(todayIso());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chosen = useMemo(() => bins.filter((b) => selected.includes(b.binCode)), [bins, selected]);
  const plan = planBatch(chosen.map((b) => b.kg), startDate);
  const lots = chosen.reduce((n, b) => n + b.lotCount, 0);
  const lotsWithoutKg = chosen.reduce((n, b) => n + b.lotsWithoutKg, 0);

  const toggle = (binCode: string) => {
    const off = selected.includes(binCode);
    setSelected((s) => (off ? s.filter((c) => c !== binCode) : [...s, binCode]));
  };
  // The bins on offer, as a filterable, paged table: tick a row (or click it) to take the bin into the run.
  const binColumns: Column<AvailableBin>[] = [
    {
      label: "", nowrap: true,
      render: (b) => (
        <input type="checkbox" disabled={Boolean(unavailableReason(b, words))} checked={selected.includes(b.binCode)} onChange={() => toggle(b.binCode)} aria-label={`Select ${b.binCode}`} />
      ),
    },
    {
      ...textCol<AvailableBin>("Bin", (b) => b.binCode, { mono: true, strong: true }),
      render: (b) => (
        <span>
          <span className="block font-mono font-semibold">{b.binCode}</span>
          {b.carried.length > 0 && <span className="block font-sans text-[11px] font-semibold text-warmstone-500">Includes {formatKg(b.carried.reduce((a, c) => a + c.kg, 0))} from {b.carried[0]!.fromYear}</span>}
          {b.lotsKept > 0 && <span className="block text-[11px] font-semibold text-ambernut-700">{b.lotsKept} Lot{b.lotsKept === 1 ? " is" : "s are"} being kept in the warehouse and {b.lotsKept === 1 ? "isn't" : "aren't"} counted</span>}
        </span>
      ),
    },
    textCol("Warehouse", (b) => b.store, { mono: true }),
    // The Bin's quality, not its trucks (26 Nov 2026, user): production picks Bins by moisture and KOR.
    // Stock from last year has no Lots here, but it kept the quality it had.
    ...binQualityColumns<AvailableBin>((b) => [...b.lots, ...b.carried]),
    numCol("Lots", (b) => b.lotCount, { digits: 0 }),
    { ...kgCol("Net stock", (b) => b.kg, { zeroAsDash: true, strong: true }), render: (b) => (b.kg ? <b className="font-semibold">{formatTonnes(b.kg)}</b> : "-") },
    statusCol("Can be taken", (b) => unavailableReason(b, words) ?? "Yes", (b) => {
      const reason = unavailableReason(b, words);
      return reason ? <span className="text-[12px] text-warmstone-500">{reason}</span> : <Pill tone="entry" label={selected.includes(b.binCode) ? "Ticked" : "Yes"} />;
    }),
  ];
  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const run = await api.createBatch({ startDate, bins: selected });
      // Straight to its loads, every form open.
      navigate(`/production/runs/${encodeURIComponent(run.code)}?stage=intake`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <PageHeader
        kicker={factories.length > 1 ? `Production · ${factory}` : "Production"}
        title={words.start}
        lede="Tick the warehouse bins that go to the factory floor together. Each bin shows how many Lots it holds and their weight."
        actions={<ProductionFactorySwitcher />}
      />

      <div className="grid lg:grid-cols-[1fr_320px] gap-5 items-start">
        <div className="space-y-5 min-w-0">
        <Card>
          <div className="px-5 pt-4 pb-3">
            <CardTitle>Warehouse bins</CardTitle>
            <p className="text-[12px] text-warmstone-500 mt-0.5">
              Bins holding Lots that passed quality and have their GRN weight. Stock is that GRN weight; a Lot that came on a
              transfer (BKT) counts in the bin it was unloaded into, at the net weighed on arrival.
            </p>
          </div>
          {loadError && <p role="alert" className="px-5 pb-4 text-[13px] text-danger-700">{loadError}</p>}
          {!loading && bins.length === 0 && (
            <p className="px-5 pb-5 text-[13px] text-warmstone-500">No bin at the factory holds a Lot with its GRN weight yet.</p>
          )}
          {bins.length > 0 && (
            <div className="px-5 pb-5">
              <DataTable pageSize={PRODUCTION_PAGE_SIZE} columns={binColumns} rows={bins} keyFn={(b) => b.binCode} onRowClick={(b) => !unavailableReason(b, words) && toggle(b.binCode)} />
            </div>
          )}
        </Card>
        <CarryForwardCard onChanged={() => void refetch()} />
        </div>

        <aside className="bg-white border border-warmstone-200 rounded-2xl p-5 shadow-xs space-y-4 lg:sticky lg:top-20">
          <CardTitle>This run</CardTitle>
          <Field label="Start date">
            <DateInput value={startDate} onChange={setStartDate} className={inputClass} />
          </Field>
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-warmstone-500">Selected net stock</div>
            <div className="text-[28px] font-bold tracking-tight tabular-nums text-warmstone-900">{formatTonnes(plan.plannedKg)}</div>
          </div>
          <dl className="text-[13px] space-y-1.5">
            <Row label="Bins" value={String(chosen.length)} />
            <Row label="Lots" value={String(lots)} />
            <Row label="Daily capacity" value={`${DAILY_CAPACITY_KG / 1000} t/day`} />
            <Row label="Estimated duration" value={chosen.length ? `≈ ${plan.days} days` : "-"} />
            <Row label="Estimated end" value={chosen.length && plan.endDate ? formatDate(plan.endDate) : "-"} />
          </dl>
          {chosen.length > 0 && (
            <p className={`rounded-xl border p-3 text-[12px] ${plan.withinMonthlyGuide ? "bg-success-50 border-success-200 text-success-800" : "bg-ambernut-50 border-ambernut-200 text-ambernut-800"}`}>
              <b>{plan.withinMonthlyGuide ? "Within the monthly range." : "Outside the monthly range."}</b> About {formatTonnes(MONTHLY_GUIDE_KG.min)}–{formatTonnes(MONTHLY_GUIDE_KG.max)} a month; outside it this is only a warning.
            </p>
          )}
          {lotsWithoutKg > 0 && (
            <p className="text-[12px] text-ambernut-800">
              {lotsWithoutKg} Lot{lotsWithoutKg === 1 ? "" : "s"} in the selected bins add no kg (no GRN weight recorded, or split over several bins) and are not in the total.
            </p>
          )}
          {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
          <div className="flex gap-2 pt-1">
            <Button variant="secondary" onClick={() => navigate("/production/runs")}>Cancel</Button>
            <Button type="submit" icon="play_arrow" disabled={saving || !selected.length || !startDate}>{words.startSubmit}</Button>
          </div>
        </aside>
      </div>
    </form>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <dt className="text-warmstone-500">{label}</dt>
      <dd className="font-semibold tabular-nums text-warmstone-900">{value}</dd>
    </div>
  );
}
