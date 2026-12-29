import { useState, type FormEvent } from "react";
import { Button } from "../ui/Button";
import { Field, Input, ProblemText, inputClass } from "../ui/Input";
import { CalculatedInput } from "../ui/CalculatedInput";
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
export function TotalsBox({ t, mode = "silos", bagsTyped }: { t: WeighingTotals; mode?: TotalsMode; /** The bags' weight was typed at day end, not added up from the pallets. */ bagsTyped?: boolean }) {
  const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
  const lines: { sign: "" | "−" | "="; label: string; hint?: string; kg: number }[] = [
    { sign: "", label: "Gross weight", hint: `everything on the scale · ${plural(t.pallets, "pallet")}`, kg: t.grossKg },
    { sign: "−", label: "Empty pallets", hint: mode === "net" ? "its share of the day's" : undefined, kg: t.palletKg },
    { sign: "−", label: "Jute bags", hint: `${plural(t.bags, "bag")}, ${bagsTyped ? "typed at day end" : "as weighed"}`, kg: t.bagsKg },
    { sign: "=", label: mode === "silos" ? "Net weight received" : "Net · out of the warehouse bin", kg: t.netKg },
    ...(mode === "net" ? [] : [
      { sign: "−" as const, label: "Dust", kg: t.dustKg },
      { sign: "−" as const, label: "Voids", kg: t.voidsKg },
      { sign: "=" as const, label: mode === "silos" ? "Net weight to silos" : "Left in the production bin", kg: t.toSilosKg },
    ]),
  ];
  return (
    <div className="w-full max-w-xl rounded-xl border border-warmstone-200 overflow-hidden text-[13px]">
      {lines.map(({ sign, label, hint, kg }) => {
        const result = sign === "=";
        return (
          <div key={label} className={`flex items-baseline gap-3 px-3 py-2 ${result ? "border-t-2 border-warmstone-300 bg-warmstone-50 font-bold text-warmstone-900" : "border-t border-warmstone-100 first:border-t-0 text-warmstone-800"}`}>
            <span className="w-3 text-center text-warmstone-500">{sign}</span>
            <span className="flex-1">
              {label}
              {hint && <span className="ml-2 text-[12px] font-normal text-warmstone-500">{hint}</span>}
            </span>
            <span className="tabular-nums">{kg2(kg)} kg</span>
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
  /** "" = the pallets' own bags weights added up. */
  bagsKg: string;
}

/**
 * The empty pallets (one box per weighing: they are weighed in stacks), jute bags, dust and voids, with the totals they make, worked out
 * with the server's own function. Used for a production bin's
 * day-end weights; each value is checked as it is typed (contract finalWeightProblems).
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
  // What the pallets' own bags weights add up to: the figure until a day-end one is typed over it.
  const weighed = weighingTotals(pallets);
  const problems = finalWeightProblems(values, pallets);
  const typed = (x: string) => tried || x.trim() !== "";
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
      <div>
        <span className="block text-[12px] font-semibold text-warmstone-700 mb-1.5">Empty pallets (kg), one box per weighing</span>
        <div className="flex flex-wrap items-center gap-2">
          {stacks.map((s, i) => (
            <span key={i} className="inline-flex flex-col">
              <span className="inline-flex items-center gap-1">
                <input inputMode="decimal" className={`${inputClass} tabular-nums w-28`} value={s.weightKg} onChange={(e) => setWeight(i, e.target.value)} placeholder="e.g. 374.3" aria-label={`Empty pallets weighing ${i + 1}`} />
                {stacks.length > 1 && (
                  <button type="button" className="text-warmstone-400 hover:text-danger-700" onClick={() => setStacks((x) => x.filter((_, j) => j !== i))} aria-label={`Remove weighing ${i + 1}`}>
                    <span className="material-symbols-outlined text-[18px]">close</span>
                  </button>
                )}
              </span>
              {s.weightKg.trim() && problems.stacks[i]?.weightKg && <ProblemText problem={problems.stacks[i]!.weightKg!} />}
            </span>
          ))}
          <Button variant="secondary" icon="add" onClick={() => setStacks((x) => [...x, { weightKg: "", count: "" }])}>Add a weighing</Button>
        </div>
      </div>
      <div className="grid sm:grid-cols-3 gap-4">
        <CalculatedInput
          label="Jute bags (kg)" typed={bagsKg} worked={weighed.bagsKg} problem={problems.bagsKg} onChange={setBags}
          how={`${weighed.bags.toLocaleString("en-US")} bags, added up from the pallets. Type over it if you weighed them again.`}
          format={(n) => `${kg2(n)} kg`}
        />
        <Field label="Dust (kg)" hint="Can't be changed once saved." problem={typed(dustKg) ? problems.dustKg : undefined}>
          <Input numeric value={dustKg} onChange={(e) => setDust(e.target.value)} placeholder="e.g. 12" />
        </Field>
        <Field label="Voids (kg)" hint="Can't be changed once saved." problem={typed(voidsKg) ? problems.voidsKg : undefined}>
          <Input numeric value={voidsKg} onChange={(e) => setVoids(e.target.value)} placeholder="e.g. 3" />
        </Field>
      </div>
      {problems.form && (tried || problems.form.soft) && <ProblemText problem={problems.form} />}
      <TotalsBox mode="bin" bagsTyped={bagsKg.trim() !== ""} t={totalsOf(pallets, values)} />
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      <div className="flex items-center justify-end gap-3">
        <Button type="submit" icon="check" disabled={saving}>Save day-end weights</Button>
      </div>
    </form>
  );
}

const totalsOf = (pallets: { grossKg: string; bags: string; bagsKg?: string | null }[], v: EmptyPalletsValues) =>
  weighingTotals(pallets, { emptyPallets: v.emptyPallets, dustKg: v.dustKg, voidsKg: v.voidsKg, bagsKg: v.bagsKg });
