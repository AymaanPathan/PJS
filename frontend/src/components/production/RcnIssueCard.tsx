import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "../ui/Button";
import { EmptyState } from "../ui/EmptyState";
import { Field, Input, ProblemText, inputClass } from "../ui/Input";
import { SearchSelect } from "../ui/SearchSelect";
import { formatKg, formatKgDiff } from "./batchUi";
import { api, ApiError } from "../../repository/api";
import { formatDateTime } from "@anagroci/contract/domain/dateFormat";
import {
  ISSUE_BIN_STATUSES, RCN_ISSUE_FIELDS, RCN_ISSUE_LABELS, RCN_TYPES, issueDifference, rcnIssueFigures, rcnIssueProblems,
  type RcnIssueField, type RcnIssueValues,
} from "@anagroci/contract/domain/rcnIssue";
import type { RcnReceipt } from "@anagroci/contract/types/rcnReceipt";

/** The unit after each number's label, as the sheet's columns give it. */
const UNIT: Partial<Record<RcnIssueField, string>> = { avgBagKg: "kg", avgPalletKg: "kg", grossKg: "kg" };
const REQUIRED = new Set<RcnIssueField>(["rcnType", "binStatus", "bags", "avgBagKg", "grossKg"]);
const label = (f: RcnIssueField) => `${RCN_ISSUE_LABELS[f]}${UNIT[f] ? ` (${UNIT[f]})` : ""}${REQUIRED.has(f) ? " *" : ""}`;

const emptyValues = (): RcnIssueValues => Object.fromEntries(RCN_ISSUE_FIELDS.map((f) => [f, ""])) as unknown as RcnIssueValues;

/**
 * The warehouse's issue of the load to production: its row of the client's "Factory Warehouse RCN Transfer to Production
 * Report" (contract domain/rcnIssue.ts). The warehouse types it; bag weight, pallet weight and the net are worked out as the
 * sheet does, and the net is set against production's (issued vs received). Saved again to correct it. The sheet's quality
 * columns are not typed here: they are the load's quality check at issue, the QFS Officer's (MoistureCard, point "issue").
 */
export function RcnIssueCard({ receipt, canEdit, onChanged }: { receipt: RcnReceipt; canEdit: boolean; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const issue = receipt.issue;

  if (editing) return <IssueForm receipt={receipt} onDone={(saved) => { setEditing(false); if (saved) onChanged(); }} />;
  if (!issue) {
    return (
      <EmptyState
        title="Not issued yet"
        hint={canEdit ? "Enter what the warehouse gave production for this load: its bags and gross weight." : "The warehouse enters what it gave production for this load."}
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
        <Value label="Bags weight" value={issue.bagsKg === null ? "-" : formatKg(issue.bagsKg)} calculated />
        <Value label="Pallets" value={show("pallets")} />
        <Value label="Average pallet weight" value={issue.avgPalletKg ? `${issue.avgPalletKg} kg` : "-"} />
        <Value label="Pallet weight" value={issue.palletKg === null ? "-" : formatKg(issue.palletKg)} calculated />
      </Section>
      <Section title="Weight">
        <Value label="Gross weight with jute bags" value={formatKg(Number(issue.grossKg))} />
        <Value label="Net issued (without jute bags)" value={issue.netKg === null ? "-" : formatKg(issue.netKg)} calculated strong />
        <Value label="Received by production (net)" value={receipt.weighing.closed ? formatKg(receipt.weighing.netKg) : receipt.pallets.length ? "Pending day-end weights" : "Not weighed yet"} />
        <Value label="Diff in issue" value={diff === null ? "-" : formatKgDiff(diff)} calculated strong />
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
  const start = receipt.issue ? (Object.fromEntries(RCN_ISSUE_FIELDS.map((f) => [f, receipt.issue![f]])) as unknown as RcnIssueValues) : emptyValues();
  const [v, setV] = useState<RcnIssueValues>(start);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (f: RcnIssueField) => (value: string) => setV((x) => ({ ...x, [f]: value }));

  const all = rcnIssueProblems(v);
  // A required field left blank is said only once someone tries to save; everything else as it is typed.
  const problemOf = (f: RcnIssueField) => (tried || (v[f] ?? "").trim() ? all[f] : undefined);
  const figures = rcnIssueFigures(v);
  const hasHard = Object.values(all).some((p) => p && !p.soft);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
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
  const choice = (f: "rcnType" | "binStatus", options: readonly string[]) => (
    <div>
      <span className="block text-[12px] font-semibold text-warmstone-700 mb-1.5">{label(f)}</span>
      <SearchSelect id={`issue-${f}-${receipt.id}`} value={v[f]} options={options} onChange={set(f)} clearable={false} aria-label={RCN_ISSUE_LABELS[f]} />
      {problemOf(f) && <ProblemText problem={problemOf(f)!} />}
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <FormSection title="Load">
        {choice("rcnType", RCN_TYPES)}
        {choice("binStatus", ISSUE_BIN_STATUSES)}
        <Field label={label("dryBin")} hint="The bin it dried in, if it was dried." problem={problemOf("dryBin")}>
          <Input value={v.dryBin} onChange={(e) => set("dryBin")(e.target.value)} placeholder="e.g. ANA-03B-DRY" />
        </Field>
      </FormSection>

      <FormSection title="Bags and pallets">
        {num("bagsInStock", "e.g. 644", "In the bin after drying.")}
        {num("bags", "e.g. 644")}
        {num("avgBagKg", "e.g. 0.69", "One empty jute bag.")}
        <Calculated label="Bags weight" value={figures.bagsKg} how="bags issued × average bag weight" />
        {num("pallets", "e.g. 25")}
        {num("avgPalletKg", "e.g. 71.32", "One empty pallet.")}
        <Calculated label="Pallet weight" value={figures.palletKg} how="pallets × average pallet weight" />
      </FormSection>

      <FormSection title="Weight">
        {num("grossKg", "e.g. 48375", "After drying, with the jute bags.")}
        <Calculated label="Net issued (without jute bags)" value={figures.netKg} how="gross − bags weight, as in the sheet" strong />
      </FormSection>

      <Field label={label("remarks")} problem={problemOf("remarks")}>
        <textarea className={`${inputClass} min-h-20`} value={v.remarks} onChange={(e) => set("remarks")(e.target.value)} placeholder="e.g. Direct issue from bin due to low moisture" />
      </Field>

      {tried && hasHard && <p role="alert" className="text-[12px] text-danger-700">Some values can't be saved. They are marked in red above.</p>}
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={() => onDone(false)}>Cancel</Button>
        <Button type="submit" icon="check" disabled={saving}>Save the issue</Button>
      </div>
    </form>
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

/** A worked-out value beside the typed ones: never typed, so it reads as a value, not a box. */
function Calculated({ label, value, how, strong }: { label: string; value: number | null; how: string; strong?: boolean }) {
  return (
    <div>
      <span className="block text-[12px] font-semibold text-warmstone-700 mb-1.5">{label}</span>
      <p className={`px-3 py-2 rounded-xl border border-dashed border-warmstone-300 bg-warmstone-50/60 text-[13px] tabular-nums ${strong ? "font-bold text-warmstone-900" : "text-warmstone-800"}`}>
        {value === null ? "-" : formatKg(value)}
      </p>
      <span className="block text-[12px] text-warmstone-500 mt-1">{how}</span>
    </div>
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

function Value({ label, value, calculated, strong }: { label: string; value: ReactNode; calculated?: boolean; strong?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold text-warmstone-500">{label}{calculated && <span className="font-normal"> · worked out</span>}</dt>
      <dd className={`text-[13px] tabular-nums mt-0.5 ${strong ? "font-bold text-warmstone-900" : "font-medium text-warmstone-900"}`}>{value}</dd>
    </div>
  );
}
