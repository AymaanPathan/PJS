import { useState, type FormEvent } from "react";
import { Button } from "../ui/Button";
import { IconButton } from "../ui/IconButton";
import { Field, Input, ProblemText } from "../ui/Input";
import { ApiError } from "../../repository/api";
import { finalWeightProblems, weighingTotals, type WeighingTotals } from "@anagroci/contract/domain/rcnWeighing";

const kg2 = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/**
 * What the sum ends on. "silos": a load with its own final weight (before 1 Dec 2026, or the tally sheet), straight into the
 * silos. "net": a load weighed since, whose net goes into its production bin(s); its dust and voids are the bins'. "bin": one
 * day's pallets into one production bin, its dust and voids off what stays in the bin.
 */
export type TotalsMode = "silos" | "net" | "bin";

/**
 * The tally sheet's totals, laid out as the sum itself (start with gross, take things off, land on a result) so whoever reads
 * it can follow the arithmetic without knowing the sheet's formulas.
 */
export function TotalsBox({ t, mode = "silos", pending = {} }: {
  t: WeighingTotals;
  mode?: TotalsMode;
  /** Weights not known yet: they and every net that needs them say Pending, never a figure worked out without them. */
  pending?: { pallets?: boolean; bags?: boolean };
}) {
  const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
  const noNet = Boolean(pending.pallets || pending.bags);
  const lines: { sign: "" | "−" | "="; label: string; hint?: string; kg: number; pending?: boolean }[] = [
    { sign: "", label: "Gross weight", hint: `everything on the scale · ${plural(t.pallets, "pallet")}`, kg: t.grossKg },
    { sign: "−", label: "Empty pallets", hint: mode === "net" ? "its share of the day's" : undefined, kg: t.palletKg, pending: pending.pallets },
    { sign: "−", label: "Jute bags", hint: plural(t.bags, "bag"), kg: t.bagsKg, pending: pending.bags },
    { sign: "=", label: mode === "silos" ? "Net weight received" : "Net · out of the warehouse bin", kg: t.netKg, pending: noNet },
    ...(mode === "net" ? [] : [
      { sign: "−" as const, label: "Dust", kg: t.dustKg },
      { sign: "−" as const, label: "Voids", kg: t.voidsKg },
      { sign: "=" as const, label: mode === "silos" ? "Net weight to silos" : "Left in the production bin", kg: t.toSilosKg, pending: noNet },
    ]),
  ];
  return (
    <div className={`w-full ${mode === "bin" ? "" : "max-w-xl"} rounded-xl border border-warmstone-200 overflow-hidden text-[13px]`}>
      {lines.map(({ sign, label, hint, kg, pending: waits }) => {
        const result = sign === "=";
        return (
          <div key={label} className={`flex items-baseline gap-3 px-3 py-2 ${result ? "border-t-2 border-warmstone-300 bg-warmstone-50 font-bold text-warmstone-900" : "border-t border-warmstone-100 first:border-t-0 text-warmstone-800"}`}>
            <span className="w-3 text-center text-warmstone-500">{sign}</span>
            <span className="flex-1">
              {label}
              {hint && <span className="ml-2 text-[12px] font-normal text-warmstone-500">{hint}</span>}
            </span>
            {waits ? <span className="font-medium text-ambernut-700">Pending</span> : <span className="tabular-nums">{kg2(kg)} kg</span>}
          </div>
        );
      })}
    </div>
  );
}

type Stack = { weightKg: string; count: string };

export interface EmptyPalletsValues {
  emptyPallets: Stack[];
  dustKg: string;
  voidsKg: string;
  /** All the day's empty jute bags together. */
  bagsKg: string;
}

/**
 * The empty pallets (one total, or each weighing of a group of them, as the client's tally sheet lists them), the day's
 * jute bags all together, dust and voids, with the totals they make, worked out with the server's own function. Used for a
 * production bin's day-end weights; each value is checked as it is typed (contract finalWeightProblems).
 */
export function EmptyPalletsForm({ initial, pallets, onSave, onSaved }: {
  initial: EmptyPalletsValues | null;
  /** The pallets these weights close: the day's into this production bin. */
  pallets: { grossKg: string; bags: string; bagsKg?: string | null }[];
  onSave: (v: EmptyPalletsValues) => Promise<unknown>;
  onSaved: () => void;
}) {
  const [stacks, setStacks] = useState<Stack[]>(() => (initial?.emptyPallets.length ? initial.emptyPallets.map((s) => ({ ...s })) : [{ weightKg: "", count: "" }]));
  const [dustKg, setDust] = useState(initial?.dustKg ?? "");
  const [voidsKg, setVoids] = useState(initial?.voidsKg ?? "");
  const [bagsKg, setBags] = useState(initial?.bagsKg ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  const values = { emptyPallets: stacks, dustKg, voidsKg, bagsKg };
  const totals = weighingTotals(pallets, values);
  const problems = finalWeightProblems(values, pallets, { dayEnd: true });
  const typed = (x: string) => tried || x.trim() !== "";
  // A blank weight is said under its own boxes, not as a note about the whole form.
  const noPallets = problems.form && !problems.form.soft ? problems.form : undefined;
  const palletsProblem = noPallets ? (tried ? noPallets : undefined) : problems.stacks.find((x) => x.weightKg)?.weightKg ?? problems.palletsKg;
  const setWeight = (i: number, value: string) => setStacks((s) => s.map((x, j) => (j === i ? { ...x, weightKg: value } : x)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if ([problems.form, problems.dustKg, problems.voidsKg, problems.bagsKg, ...problems.stacks.flatMap((x) => [x.weightKg, x.count])].some((x) => x && !x.soft)) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(values);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {/* One box for the whole weight; + adds another for whoever weighs the pallets in groups (user, 29 Dec 2026: keep it simple). */}
      <div>
        <span className="block text-[12px] font-semibold text-warmstone-700 mb-1.5">Empty pallets weight (kg)</span>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {stacks.map((s, i) => (
            <div key={i} className="flex items-center gap-1">
              <Input numeric value={s.weightKg} onChange={(e) => setWeight(i, e.target.value)} placeholder="e.g. 374.3" aria-label={`Empty pallets weight ${i + 1}`} />
              {i > 0 && <IconButton icon="close" label={`Remove weight ${i + 1}`} onClick={() => setStacks((x) => x.filter((_, j) => j !== i))} />}
            </div>
          ))}
          <div className="flex items-center">
            <IconButton icon="add" label="Add another weight" onClick={() => setStacks((x) => [...x, { weightKg: "", count: "" }])} />
          </div>
        </div>
        {palletsProblem && <ProblemText problem={palletsProblem} />}
      </div>
      <div className="grid sm:grid-cols-3 gap-4 items-start">
        <Field label="Jute bags weight (kg)" problem={typed(bagsKg) ? problems.bagsKg : undefined}>
          <Input numeric value={bagsKg} onChange={(e) => setBags(e.target.value)} placeholder="e.g. 351" />
        </Field>
        <Field label="Dust (kg)" problem={typed(dustKg) ? problems.dustKg : undefined}>
          <Input numeric value={dustKg} onChange={(e) => setDust(e.target.value)} placeholder="e.g. 12" />
        </Field>
        <Field label="Voids (kg)" problem={typed(voidsKg) ? problems.voidsKg : undefined}>
          <Input numeric value={voidsKg} onChange={(e) => setVoids(e.target.value)} placeholder="e.g. 3" />
        </Field>
      </div>
      {problems.form?.soft && <ProblemText problem={problems.form} />}
      <TotalsBox mode="bin" t={totals} pending={{ pallets: totals.palletKg <= 0, bags: !(Number(bagsKg) > 0) }} />
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      <div className="flex items-center justify-end gap-3">
        <p className="text-[12px] text-warmstone-500">Check the weights first: they can't be changed once saved.</p>
        <Button type="submit" icon="check" disabled={saving}>Save day-end weights</Button>
      </div>
    </form>
  );
}
