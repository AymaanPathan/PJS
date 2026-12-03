import { useState, type FormEvent } from "react";
import { DateInput } from "../ui/DateInput";
import { formatTonnes } from "./batchUi";
import { Button } from "../ui/Button";
import { Field, ProblemText, inputClass } from "../ui/Input";
import { api, ApiError } from "../../repository/api";
import { btmNoProblem, cropYearProblem, rcnDateProblem, sameBtmAndBin } from "@anagroci/contract/domain/rcnReceipt";
import { formatDate, todayIso } from "@anagroci/contract/domain/dateFormat";
import type { BatchDetail } from "@anagroci/contract/types/productionBatch";
import type { RcnReceipt } from "@anagroci/contract/types/rcnReceipt";

/**
 * Record one load arriving from a warehouse bin of this production run (Intake, step 1, the warehouse's). The run is the
 * page's own, so only the slip is typed — no weights: production weighs. `existing` is the run's receipts, for the
 * same-BTM-same-bin warning. Each value is checked as it is typed (contract rcnReceipt.ts): amber warns and still saves,
 * red can't be right.
 */
export function RcnReceiptForm({ run, existing, onSaved }: { run: BatchDetail; existing: RcnReceipt[]; onSaved: (saved: RcnReceipt) => void }) {
  const [date, setDate] = useState(todayIso());
  // Offered as the load's year until the person types their own; they see it and confirm it by saving.
  const [cropYear, setCropYear] = useState<string | null>(null);
  const year = cropYear ?? date.slice(0, 4);
  const [btmNo, setBtmNo] = useState("");
  const [binCode, setBinCode] = useState("");
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const duplicates = btmNo.trim() && binCode ? sameBtmAndBin(existing, btmNo, binCode) : [];
  const problems = {
    date: rcnDateProblem(date, todayIso()),
    cropYear: cropYearProblem(year, date),
    btmNo: tried || btmNo.trim() ? btmNoProblem(btmNo) : undefined,
    binCode: tried && !binCode ? { message: "Choose the source bin the load came from.", soft: false } : undefined,
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!binCode || [problems.date, problems.cropYear, btmNoProblem(btmNo)].some((p) => p && !p.soft)) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await api.createRcnReceipt({ batchCode: run.code, date, cropYear: year, btmNo, binCode });
      setBtmNo("");
      setBinCode("");
      onSaved(saved);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {/* In the order of the client's "1. RCN Receipts" register: Date, Crop Year, BTM No, Source Bin No. */}
      <div className="grid sm:grid-cols-3 gap-4">
        <Field label="Date *" problem={problems.date}><DateInput value={date} onChange={setDate} max={todayIso()} className={inputClass} /></Field>
        <Field label="Crop year" problem={problems.cropYear}>
          <input inputMode="numeric" className={`${inputClass} tabular-nums`} value={year} onChange={(e) => setCropYear(e.target.value)} placeholder="e.g. 2026" />
        </Field>
        <Field label="BTM No *" hint="The number on the BTM slip the warehouse issued for the load." problem={problems.btmNo}>
          <input className={`${inputClass} tabular-nums`} value={btmNo} onChange={(e) => setBtmNo(e.target.value)} placeholder="e.g. 112" />
        </Field>
      </div>

      <div>
        <span className="block text-[12px] font-semibold text-warmstone-700 mb-1.5">Source bin No *</span>
        <div className="grid sm:grid-cols-2 gap-3">
          {run.bins.map((b) => {
            const on = binCode === b.binCode;
            return (
              <label key={b.binCode} className={`flex items-center gap-3 rounded-xl border px-4 py-3 cursor-pointer bg-white ${on ? "border-brand-700 bg-brand-50/60" : "border-warmstone-200 hover:bg-warmstone-50"}`}>
                <input type="radio" name="rcn-bin" checked={on} onChange={() => setBinCode(b.binCode)} />
                <span>
                  <span className="block font-semibold text-[13px]">{b.binCode}</span>
                  <span className="block text-[12px] text-warmstone-500">{formatTonnes(b.currentKg)} left</span>
                </span>
              </label>
            );
          })}
        </div>
        {problems.binCode && <ProblemText problem={problems.binCode} />}
        {/* The bin's stock is checked again when production saves the load's final weight; here it is only pointed out. */}
        {binCode && (run.bins.find((b) => b.binCode === binCode)?.currentKg ?? 0) <= 0 && (
          <ProblemText problem={{ message: `${binCode} shows no stock left. Please check the source bin.`, soft: true }} />
        )}
      </div>

      {duplicates.length > 0 && (
        <p className="rounded-xl border bg-ambernut-50 border-ambernut-200 text-ambernut-800 p-3 text-[12px]">
          <b>BTM {btmNo.trim()} from {binCode} is already recorded</b> ({duplicates.map((d) => `${d.id}, ${formatDate(d.date)}`).join("; ")}). Save only if this is really a second load.
        </p>
      )}
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}

      <div className="flex justify-end">
        <Button type="submit" icon="check" disabled={saving}>Save RCN receipt</Button>
      </div>
    </form>
  );
}
