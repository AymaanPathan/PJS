import { useState } from "react";
import { EntryForm, type LotChoice } from "./LotEntries";
import { OpenLine } from "./OpenEntries";
import { Modal } from "../ui/Modal";
import { siloLabel, type SiloSize } from "@anagroci/contract/domain/calibration";
import { COOKERS, isOpenEntry } from "@anagroci/contract/domain/lotEntries";
import type { LotEntryView, LotView } from "@anagroci/contract/types/lots";

const minutesSince = (e: LotEntryView, now: Date) =>
  e.values.start ? Math.max(0, Math.round((now.getTime() - new Date(`${e.date}T${e.values.start}`).getTime()) / 60_000)) : null;

/**
 * The 14 cookers at a glance, across every Lot of the run (user, 9 Dec 2026: "multiple cookers running in parallel, how
 * will the user enter manually"). The floor saves a load when it goes in and stops it when it comes out: a free cooker's
 * tile opens the load form with that cooker filled in, an in-use one's tile stops what is in it. A cooker with two loads
 * says so; it isn't refused, as the client's own file 17 has that in 116 of its 118 Lots.
 */
export function CookerBoard({ lot, runLoads, lots, canEdit, onChanged }: {
  /** The Lot the page has open: a new load goes to it, unless another still cooking is picked in the form. */
  lot: LotView;
  runLoads: LotEntryView[];
  lots: LotChoice[];
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [loading, setLoading] = useState<string | null>(null);
  const [stopping, setStopping] = useState<string | null>(null);
  const now = new Date();
  const open = runLoads.filter((e) => e.kind === "cooker_log" && isOpenEntry(e));
  const inCooker = (n: string) => open.filter((e) => (e.values.cookerNo ?? "").trim() === n);
  const cookers = Array.from({ length: COOKERS }, (_, i) => String(i + 1));
  const used = cookers.filter((n) => inCooker(n).length).length;
  // A cooker number outside 1–14 (typed, or from a file) still shows, so no open load is hidden.
  const strays = open.filter((e) => !cookers.includes((e.values.cookerNo ?? "").trim()));

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <h4 className="text-[13px] font-bold text-warmstone-900">Cookers now</h4>
        <p className="text-[12px] text-warmstone-500">{used} of {COOKERS} in use{canEdit ? " · click a free cooker to put a load in, an in-use one to stop it" : ""}</p>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
        {cookers.map((n) => {
          const loads = inCooker(n);
          const first = loads[0];
          const since = first ? minutesSince(first, now) : null;
          const body = (
            <>
              <span className="block text-[12px] font-semibold text-warmstone-700">Cooker {n}</span>
              {first ? (
                <>
                  <span className="block text-[13px] font-bold text-warmstone-900 tabular-nums">{first.values.size ? siloLabel(first.values.size as SiloSize) : "Load"}</span>
                  <span className="block text-[11px] text-warmstone-500 tabular-nums">{first.lotCode} · since {first.values.start}{since !== null ? ` · ${since} min` : ""}</span>
                  {loads.length > 1 && <span className="block text-[11px] font-semibold text-ambernut-800">{loads.length} loads in it</span>}
                </>
              ) : <span className="block text-[13px] text-warmstone-500">Free</span>}
            </>
          );
          const cls = `rounded-xl border p-3 text-left ${first ? "border-ambernut-300 bg-ambernut-50" : "border-warmstone-200 bg-warmstone-50"}`;
          return canEdit ? (
            <button
              key={n} type="button" className={`${cls} transition-colors ${first ? "hover:bg-ambernut-100" : "hover:bg-warmstone-100"}`}
              aria-label={first ? `Stop the load in cooker ${n}` : `Put a load in cooker ${n}`}
              onClick={() => (first ? setStopping(n) : setLoading(n))}
            >{body}</button>
          ) : <div key={n} className={cls}>{body}</div>;
        })}
      </div>
      {strays.length > 0 && <p className="text-[12px] text-ambernut-800">Also cooking, under a cooker no that isn't 1–{COOKERS}: {strays.map((e) => `"${e.values.cookerNo}" (Lot ${e.lotCode})`).join(", ")}.</p>}

      {loading && (
        <Modal wide title={`Cooker ${loading}: a load goes in`} onClose={() => setLoading(null)}>
          <EntryForm kind="cooker_log" lot={lot} direct startValues={{ cookerNo: loading }} lots={lots} runLoads={runLoads} onSaved={onChanged} onClose={() => setLoading(null)} />
        </Modal>
      )}
      {stopping && (
        <Modal title={`Cooker ${stopping}: stop the load`} onClose={() => setStopping(null)}>
          <ul className="divide-y divide-warmstone-100">
            {inCooker(stopping).map((e) => <OpenLine key={e.id} kind="cooker_log" e={e} now={now} canFinish onChanged={() => { setStopping(null); onChanged(); }} />)}
          </ul>
        </Modal>
      )}
    </div>
  );
}
