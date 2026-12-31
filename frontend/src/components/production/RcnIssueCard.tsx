import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "../ui/Button";
import { EmptyState } from "../ui/EmptyState";
import { Field, Input, ProblemText, inputClass } from "../ui/Input";
import { CalculatedInput } from "../ui/CalculatedInput";
import { SearchSelect } from "../ui/SearchSelect";
import { formatKg, formatKgDiff } from "./batchUi";
import { api, ApiError } from "../../repository/api";
import { formatDateTime } from "@anagroci/contract/domain/dateFormat";
import {
  ISSUE_BIN_STATUSES, RCN_ISSUE_FIELDS, RCN_ISSUE_LABELS, RCN_TYPES, issueDifference, newRcnIssue, rcnIssueProblems,
  rcnIssueRequired, rcnIssueWorkedOut, withRcnType, type RcnIssueField, type RcnIssueValues,
} from "@anagroci/contract/domain/rcnIssue";
import type { RcnReceipt } from "@anagroci/contract/types/rcnReceipt";

/** The unit after each number's label, as the sheet's columns give it. */
const UNIT: Partial<Record<RcnIssueField, string>> = {
  avgBagKg: "kg", avgPalletKg: "kg", palletKgTyped: "kg",
};
const withUnit = (f: RcnIssueField) => `${RCN_ISSUE_LABELS[f]}${UNIT[f] ? ` (${UNIT[f]})` : ""}`;

/** The worked-out figure each typed-over field stands for, and how it is worked out. */
type TypedField = "palletKgTyped";
const WORKED_OUT: Record<TypedField, { figure: "palletKg"; how: string }> = {
  palletKgTyped: { figure: "palletKg", how: "pallets × average pallet weight" },
};

/**
 * The warehouse's issue of the load to production: its row of the client's "Factory Warehouse RCN Transfer to Production
 * Report" (contract domain/rcnIssue.ts). The warehouse types its bags and pallets; it doesn't weigh the load, so
 * the form asks for no gross, net or bags weight (user, 29 Dec 2026) and the weights shown are production's day-end ones. A load from the client's
 * uploaded report has both, shown as the report gave them. Saved again to correct it. The sheet's quality
 * columns are not asked for at issue (user, 8 Dec 2026): the load's one quality check is its Quality check step.
 */
export function RcnIssueCard({ receipt, canEdit, onChanged }: { receipt: RcnReceipt; canEdit: boolean; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const issue = receipt.issue;

  if (editing) return <IssueForm receipt={receipt} onDone={(saved) => { setEditing(false); if (saved) onChanged(); }} />;
  if (!issue) {
    return (
      <EmptyState
        title="Not issued yet"
        hint={canEdit ? "Enter what the warehouse gave production for this load: its bags and pallets." : "The warehouse enters what it gave production for this load."}
        action={canEdit ? <Button icon="add" onClick={() => setEditing(true)}>Enter the issue</Button> : undefined}
      />
    );
  }
  const diff = issueDifference(issue.netKg, receipt.weighing);
  const show = (f: RcnIssueField) => issue[f] || "-";
  return (
    <div className="space-y-5">
      <Section title="Load">
        <Value label="RCN" value={show("rcnType")} />
        <Value label="Bin status" value={show("binStatus")} />
        <Value label="Dry bin" value={show("dryBin")} />
      </Section>
      <Section title="Bags and pallets">
        <Value label="Bags in stock after drying" value={show("bagsInStock")} />
        <Value label="Bags issued" value={show("bags")} />
        <Value label="Average empty bag weight" value={issue.avgBagKg ? `${issue.avgBagKg} kg` : "-"} />
        {issue.grossKg && <Value label="Bags weight, from the uploaded report" value={issue.bagsKg === null ? "-" : formatKg(issue.bagsKg)} calculated={!issue.bagsKgTyped} typed={Boolean(issue.bagsKgTyped)} />}
        <Value label="Pallets" value={show("pallets")} />
        <Value label="Average pallet weight" value={issue.avgPalletKg ? `${issue.avgPalletKg} kg` : "-"} />
        <Value label="Pallet weight" value={issue.palletKg === null ? "-" : formatKg(issue.palletKg)} calculated={!issue.palletKgTyped} typed={Boolean(issue.palletKgTyped)} />
      </Section>
      <Section title="Weight">
        {issue.grossKg && <Value label="Gross weight with jute bags, from the uploaded report" value={formatKg(Number(issue.grossKg))} />}
        {issue.netKg !== null && <Value label="Net issued (without jute bags)" value={formatKg(issue.netKg)} calculated={!issue.netKgTyped} typed={Boolean(issue.netKgTyped)} strong />}
        <Value label="Jute bags, weighed by production" value={receipt.weighing.closed ? formatKg(receipt.weighing.bagsKg) : receipt.pallets.length ? "Pending day-end weights" : "Not weighed yet"} />
        <Value label="Received by production (net)" value={receipt.weighing.closed ? formatKg(receipt.weighing.netKg) : receipt.pallets.length ? "Pending day-end weights" : "Not weighed yet"} />
        {issue.netKg !== null && <Value label="Diff in issue" value={diff === null ? "-" : formatKgDiff(diff)} calculated strong />}
      </Section>
      {issue.remarks && <Section title="Remarks"><p className="col-span-full text-[13px] text-warmstone-800 whitespace-pre-wrap">{issue.remarks}</p></Section>}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-[12px] text-warmstone-500">Saved {formatDateTime(issue.savedAt)}{issue.savedBy ? ` by ${issue.savedBy}` : ""}</p>
        {canEdit && <Button variant="secondary" icon="edit" onClick={() => setEditing(true)}>Correct the issue</Button>}
      </div>
    </div>
  );
}

function IssueForm({ receipt, onDone }: { receipt: RcnReceipt; onDone: (saved: boolean) => void }) {
  const start = receipt.issue ? (Object.fromEntries(RCN_ISSUE_FIELDS.map((f) => [f, receipt.issue![f] ?? ""])) as unknown as RcnIssueValues) : newRcnIssue(receipt.binCode);
  const [v, setV] = useState<RcnIssueValues>(start);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (f: RcnIssueField) => (value: string) => setV((x) => ({ ...x, [f]: value }));

  const all = rcnIssueProblems(v);
  const blank = (f: RcnIssueField) => !(v[f] ?? "").trim();
  // A required field left blank isn't marked red: the Save button waits for it and says which are left (7 Dec 2026, user).
  const problemOf = (f: RcnIssueField) => (blank(f) ? undefined : all[f]);
  const missing = RCN_ISSUE_FIELDS.filter((f) => rcnIssueRequired(f, v) && blank(f));
  const hasHard = Object.values(all).some((p) => p && !p.soft);
  const worked = rcnIssueWorkedOut(v);
  const label = (f: RcnIssueField) => <FieldLabel text={withUnit(f)} required={rcnIssueRequired(f, v)} tag={f === "remarks" ? "optional" : undefined} />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (hasHard) return;
    setSaving(true);
    setError(null);
    try {
      await api.saveRcnIssue(receipt.id, v);
      onDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSaving(false);
    }
  }

  const num = (f: RcnIssueField, placeholder: string, hint?: string) => (
    <Field label={label(f)} hint={hint} problem={problemOf(f)}>
      <Input numeric value={v[f]} onChange={(e) => set(f)(e.target.value)} placeholder={placeholder} />
    </Field>
  );
  const choice = (f: "rcnType" | "binStatus", options: readonly string[], onChange: (value: string) => void = set(f)) => (
    <div>
      <span className="block text-[12px] font-semibold text-warmstone-700 mb-1.5">{label(f)}</span>
      <SearchSelect id={`issue-${f}-${receipt.id}`} value={v[f]} options={options} onChange={onChange} clearable={false} aria-label={RCN_ISSUE_LABELS[f]} />
      {problemOf(f) && <ProblemText problem={problemOf(f)!} />}
    </div>
  );
  const calculated = (f: TypedField) => (
    <CalculatedInput
      label={withUnit(f)} typed={v[f]} worked={worked[WORKED_OUT[f].figure]} how={WORKED_OUT[f].how} problem={problemOf(f)}
      format={formatKg} onChange={set(f)}
    />
  );

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <FormSection title="Load">
        {choice("rcnType", RCN_TYPES, (value) => setV((x) => withRcnType(x, value, receipt.binCode)))}
        {choice("binStatus", ISSUE_BIN_STATUSES)}
        <Field label={label("dryBin")} hint={rcnIssueRequired("dryBin", v) ? "The bin it dried in. Filled in with the source bin; change it if it dried in another." : "Not needed: undried RCN never was in a drying bin."} problem={problemOf("dryBin")}>
          <Input value={v.dryBin} onChange={(e) => set("dryBin")(e.target.value)} placeholder="e.g. ANA-03B-DRY" />
        </Field>
      </FormSection>

      <FormSection title="Bags and pallets">
        {num("bagsInStock", "e.g. 644", "In the bin after drying.")}
        {num("bags", "e.g. 644")}
        {num("avgBagKg", "e.g. 0.69", "One empty jute bag.")}
        {num("pallets", "e.g. 25")}
        {num("avgPalletKg", "e.g. 71.32", "One empty pallet.")}
        {calculated("palletKgTyped")}
      </FormSection>

      <Field label={label("remarks")} problem={problemOf("remarks")}>
        <textarea className={`${inputClass} min-h-20`} value={v.remarks} onChange={(e) => set("remarks")(e.target.value)} placeholder="e.g. Direct issue from bin due to low moisture" />
      </Field>

      {hasHard && missing.length === 0 && <p role="alert" className="text-[12px] text-danger-700">Some values can't be saved. They are marked in red above.</p>}
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      <div className="flex items-center justify-end gap-3 flex-wrap">
        {missing.length > 0 && (
          <p className="mr-auto text-[12px] text-warmstone-500">Still to fill in: {missing.map((f) => RCN_ISSUE_LABELS[f]).join(", ")}.</p>
        )}
        <Button variant="secondary" onClick={() => onDone(false)}>Cancel</Button>
        <Button type="submit" icon="check" disabled={saving || missing.length > 0 || hasHard}>Save the issue</Button>
      </div>
    </form>
  );
}

/** A field's label: a * when it is required, or a quiet tag ("optional") beside it. */
function FieldLabel({ text, required, tag }: { text: string; required?: boolean; tag?: string }) {
  return (
    <span className="flex items-center justify-between gap-2">
      <span>{text}{required ? " *" : ""}</span>
      {tag && <span className="shrink-0 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-warmstone-100 text-warmstone-600">{tag}</span>}
    </span>
  );
}

function FormSection({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-[11px] font-bold uppercase tracking-wider text-warmstone-500">{title}</h3>
      {hint && <p className="text-[12px] text-warmstone-500">{hint}</p>}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">{children}</div>
    </section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-[11px] font-bold uppercase tracking-wider text-warmstone-500">{title}</h3>
      <dl className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-3 rounded-xl border border-warmstone-200 bg-warmstone-50 p-4">{children}</dl>
    </section>
  );
}

function Value({ label, value, calculated, typed, strong }: { label: string; value: ReactNode; calculated?: boolean; typed?: boolean; strong?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold text-warmstone-500">
        {label}{calculated && <span className="font-normal"> · calculated</span>}{typed && <span className="font-normal"> · typed over</span>}
      </dt>
      <dd className={`text-[13px] tabular-nums mt-0.5 ${strong ? "font-bold text-warmstone-900" : "font-medium text-warmstone-900"}`}>{value}</dd>
    </div>
  );
}
