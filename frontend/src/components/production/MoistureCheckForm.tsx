import { useState, type FormEvent } from "react";
import { FigureTiles } from "../ui/FigureTiles";
import { Button } from "../ui/Button";
import { Field, Input, ProblemText } from "../ui/Input";
import { api, ApiError } from "../../repository/api";
import {
  DEFAULT_SAMPLE_G, cutTestSum, moistureCheckProblems, qualityFigures, type RcnCheckPoint, type MoistureDecision, type MoistureField,
} from "@anagroci/contract/domain/rcnReceipt";
import type { MoistureCheckInput } from "@anagroci/contract/types/rcnReceipt";

/**
 * The client's "2. Input RCN Quality report" columns, in its order and in its words, so the form reads like the sheet:
 * Nut Count, Moisture, Sample Weight, then the cut test's grams.
 */
export const SHEET_FIELDS: { key: keyof MoistureCheckInput & MoistureField; label: string; placeholder?: string; required?: boolean }[] = [
  { key: "nutCount", label: "Nut Count", placeholder: "e.g. 180", required: true },
  { key: "moisture", label: "Moisture (%)", placeholder: "e.g. 9.8", required: true },
  { key: "sampleG", label: "Sample Weight (g)" },
  { key: "gkG", label: "GK (g)" },
  { key: "spotG", label: "Spot (g)" },
  { key: "immatureG", label: "Immature (g)" },
  { key: "oilG", label: "Oil (g)" },
  { key: "rejectionG", label: "Rejection (g)" },
  { key: "voidsG", label: "Voids (g)" },
  { key: "shellG", label: "Shell (g)" },
  { key: "fruitWasteG", label: "Fruit Waste (g)" },
];

/**
 * The cut test's parts added up against the sample they were cut from (contract cutTestSum). `entering`: while the form is
 * being filled, parts still blank are "still to enter", not a mismatch; more than the sample is one at once.
 */
export function CutTestTotal({ values, entering }: { values: Parameters<typeof cutTestSum>[0]; entering?: boolean }) {
  const s = cutTestSum(values);
  if (!s) return null;
  const g = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} g`;
  if (s.warning && !(entering && !s.complete && s.totalG < s.sampleG)) return <ProblemText problem={{ message: s.warning, soft: true }} />;
  const left = Math.round((s.sampleG - s.totalG) * 100) / 100;
  return <p className="text-[12px] text-warmstone-500 mt-1 tabular-nums">Parts: {g(s.totalG)} of the {g(s.sampleG)} sample{left > 0 ? ` · ${g(left)} still to enter` : ""}.</p>;
}

/** The sheet's formula columns, worked out with its own factor (contract qualityFigures); "-" until their parts are in. */
export function FiguresRow({ values }: { values: Parameters<typeof qualityFigures>[0] }) {
  const f = qualityFigures(values);
  const lbs = (n: number | null) => (n === null ? "-" : n.toFixed(2));
  const pct = (n: number | null) => (n === null ? "-" : `${n.toFixed(2)} %`);
  const items: [string, string][] = [
    ["KOR (lbs)", lbs(f.kor)], ["SHOT (lbs)", lbs(f.shot)], ["FOT (lbs)", lbs(f.fot)],
    ["Fruit Waste %", pct(f.fruitWastePct)], ["GK-Yield %", pct(f.gkYieldPct)], ["Total Yield %", pct(f.totalYieldPct)],
  ];
  return <FigureTiles items={items} />;
}

/**
 * A load's quality check, as the QFS Officer (or an Admin) fills it in: on the load's page or on the Quality checks page. Each
 * value is checked as it is typed, with the contract's rules (moistureCheckProblems): a warning (amber) still saves, only a
 * value that can't be right (red) holds the form back, and the server refuses the same.
 */
export function MoistureCheckForm({ receiptId, point = "intake", direct, onSaved, onCancel }: {
  receiptId: string;
  /** At intake (the default) or at issue: its own usual ranges, and saved as that point's check. */
  point?: RcnCheckPoint;
  /** An Admin's own check applies at once; the QFS Officer's waits for the Warehouse Incharge. */
  direct: boolean;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const [v, setV] = useState<MoistureCheckInput>({ sampleG: DEFAULT_SAMPLE_G });
  const [touched, setTouched] = useState<Partial<Record<MoistureField, boolean>>>({});
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problems = moistureCheckProblems(v, point);
  // A typed value is judged as it is typed; a blank required one says "enter …" only once the person has left it, or tried to send.
  const shown = (k: MoistureField) => (tried || touched[k] || (v[k as keyof MoistureCheckInput] ?? "").trim() ? problems[k] : undefined);
  const set = (key: keyof MoistureCheckInput) => (e: { target: { value: string } }) => setV((p) => ({ ...p, [key]: e.target.value }));
  const blocked = Object.values(problems).some((p) => p && !p.soft);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (blocked) return;
    setSaving(true);
    setError(null);
    try {
      await api.submitMoistureCheck(receiptId, { ...v, point });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {SHEET_FIELDS.map((f) => (
          <Field key={f.key} label={f.required ? `${f.label} *` : f.label} problem={shown(f.key)}>
            <Input numeric value={v[f.key] ?? ""} onChange={set(f.key)} onBlur={() => setTouched((t) => ({ ...t, [f.key]: true }))} placeholder={f.placeholder} />
          </Field>
        ))}
      </div>
      <CutTestTotal values={v} entering />

      <div>
        <p className="text-[12px] font-semibold text-warmstone-700 mb-1.5">Worked out</p>
        <FiguresRow values={v} />
      </div>

      <div>
        <p className="text-[12px] font-semibold text-warmstone-700 mb-1.5">Result *</p>
        <div className="flex flex-wrap gap-2">
          {(["ok", "hold"] as MoistureDecision[]).map((d) => {
            const on = v.decision === d;
            const tone = d === "ok" ? "border-success-600 bg-success-50 text-success-800" : "border-danger-600 bg-danger-50 text-danger-700";
            return (
              <button
                key={d} type="button" aria-pressed={on}
                onClick={() => setV((p) => ({ ...p, decision: d }))}
                className={`px-4 py-2 rounded-xl border text-[13px] font-semibold transition-colors ${on ? tone : "border-warmstone-200 bg-white text-warmstone-800 hover:bg-warmstone-50"}`}
              >
                {d === "ok" ? "OK · dry enough" : "Hold · too wet, check again"}
              </button>
            );
          })}
        </div>
        {tried && problems.decision && <ProblemText problem={problems.decision} />}
      </div>

      {error && <p role="alert" className="text-[12px] text-danger-700 bg-danger-100 rounded-lg px-3 py-2">{error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-3">
        {!direct && <span className="text-[12px] text-warmstone-500">The Warehouse Incharge approves it before it counts.</span>}
        {onCancel && <Button variant="secondary" onClick={onCancel}>Cancel</Button>}
        <Button type="submit" icon={direct ? "check" : "send"} disabled={saving}>{saving ? "Sending…" : direct ? "Save quality check" : "Send for approval"}</Button>
      </div>
    </form>
  );
}
