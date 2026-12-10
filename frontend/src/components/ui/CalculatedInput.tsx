import { useState } from "react";
import { Field, Input, type FieldProblem } from "./Input";

/**
 * A worked-out figure that may be typed over, as on the reception page: the box holds the worked-out figure, badged
 * "calculated"; typed over, the typed figure is what is saved ("typed over"); cleared or put back, it is worked out again.
 * `typed` is what the person typed ("" for none); `worked` the figure without it.
 */
export function CalculatedInput({ label, typed, worked, how, problem, format = String, onChange }: {
  label: string;
  typed: string;
  worked: number | null;
  /** How it is worked out, under the box ("bags issued × average bag weight"). */
  how: string;
  problem?: FieldProblem;
  /** The worked-out figure as the "Use the calculated figure (…)" link says it. */
  format?: (n: number) => string;
  onChange: (value: string) => void;
}) {
  const workedText = worked === null ? "" : String(worked);
  const overridden = typed.trim() !== "" && Number(typed) !== worked;
  // What is in the box while it has focus: emptied to retype, it stays empty instead of showing the worked-out figure again.
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Field label={<span className="flex items-center justify-between gap-2"><span>{label}</span><CalculatedBadge typed={overridden} /></span>} problem={problem}>
      <Input
        numeric
        value={draft ?? (typed || workedText)}
        onFocus={() => setDraft(typed || workedText)}
        onChange={(e) => { setDraft(e.target.value); onChange(e.target.value); }}
        // Typed back to the worked-out figure, or left empty: it is worked out again, not saved as typed.
        onBlur={() => { setDraft(null); if (!typed.trim() || Number(typed) === worked) onChange(""); }}
        placeholder="Calculated automatically"
      />
      {!problem && (
        <span className="block text-[12px] text-warmstone-500 mt-1">
          {how}
          {overridden && (
            <>
              {" · "}
              <button type="button" onClick={(e) => { e.preventDefault(); onChange(""); }} className="font-semibold text-brand-700 hover:text-brand-800">
                Use the calculated figure{worked === null ? "" : ` (${format(worked)})`}
              </button>
            </>
          )}
        </span>
      )}
    </Field>
  );
}

/** "calculated" while the figure is the worked-out one, "typed over" once a person typed their own. */
export function CalculatedBadge({ typed }: { typed: boolean }) {
  return (
    <span className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] font-bold ${typed ? "bg-ambernut-100 text-ambernut-800" : "bg-warmstone-200 text-warmstone-700"}`}>
      {typed ? "typed over" : "calculated"}
    </span>
  );
}
