import { useState } from "react";
import { Button } from "../ui/Button";
import { Field } from "../ui/Input";
import { FieldControl } from "./EntryFieldControl";
import { api, ApiError } from "../../repository/api";
import { formatDate } from "@anagroci/contract/domain/dateFormat";
import { ENTRY_DEFS, entryFieldText, entryFinishError, entryOpenStarts, isOpenEntry, type EntryKind } from "@anagroci/contract/domain/lotEntries";
import type { LotEntryView, LotView } from "@anagroci/contract/types/lots";

/** A Lot's lines of this kind still open: a load in its cooker, a trolley in the Borma, an oven running. Oldest first. */
export const openEntries = (lot: LotView, kind?: EntryKind): LotEntryView[] => lot.entries.filter((e) => (!kind || e.kind === kind) && isOpenEntry(e));

const minutesSince = (date: string, start: string | undefined, now: Date): number | null =>
  start ? Math.max(0, Math.round((now.getTime() - new Date(`${date}T${start}`).getTime()) / 60_000)) : null;

const durationText = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);

/**
 * The lines saved when something went in and not finished yet (8 Dec 2026: the client's 14 cookers and 14 Borma ovens run
 * side by side). Each line's button opens what finishing asks for, already filled in (the time now, the trolley weighed
 * before), still editable.
 */
export function OpenEntries({ kind, lot, canFinish, onChanged }: { kind: EntryKind; lot: LotView; canFinish: boolean; onChanged: () => void }) {
  const open = ENTRY_DEFS[kind].open!;
  const lines = openEntries(lot, kind);
  if (lines.length === 0) return null;
  const now = new Date();
  return (
    <div className="rounded-xl border border-ambernut-300 bg-ambernut-50 p-4 space-y-3">
      <h4 className="text-[13px] font-bold text-warmstone-900">
        {open.title} · {lines.length}{open.machine ? ` of ${open.machine.count}` : ""}
      </h4>
      <ul className="divide-y divide-ambernut-200">
        {lines.map((e) => <OpenLine key={e.id} kind={kind} e={e} now={now} canFinish={canFinish} onChanged={onChanged} />)}
      </ul>
    </div>
  );
}

export function OpenLine({ kind, e, now, canFinish, onChanged }: { kind: EntryKind; e: LotEntryView; now: Date; canFinish: boolean; onChanged: () => void }) {
  const def = ENTRY_DEFS[kind];
  const open = def.open!;
  const [values, setValues] = useState<Record<string, string> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What the line is, in a few words: its main fields as the table shows them.
  const said = def.fields.filter((f) => !open.keys.includes(f.key) && !f.detail && e.values[f.key]).map((f) => `${f.label}: ${entryFieldText(f, e.values[f.key])}`);
  const since = minutesSince(e.date, e.values.start, now);
  const problem = values ? entryFinishError(kind, e.date, e.values, values) : null;

  async function save() {
    if (!values || problem) return;
    setSaving(true);
    setError(null);
    try {
      await api.finishLotEntry(e.id, values);
      setValues(null);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className="py-2 first:pt-0 last:pb-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-warmstone-800 tabular-nums">
          {said.join(" · ")} · {formatDate(e.date)}
          {since !== null && <> · <b className="font-semibold">{durationText(since)}</b></>}
        </p>
        {canFinish && values === null && (
          <Button variant="secondary" icon="check" onClick={() => setValues(entryOpenStarts(kind, e.values, new Date()))}>{open.action}</Button>
        )}
      </div>
      {values !== null && (
        <div className="rounded-xl border border-warmstone-200 bg-white p-3 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {open.keys.map((k) => {
              const f = def.fields.find((x) => x.key === k)!;
              return (
                <Field key={k} label={open.required.includes(k) ? `${f.label} *` : f.label}>
                  <FieldControl field={f} sizes={[]} value={values[k] ?? ""} onChange={(v) => setValues((p) => ({ ...p!, [k]: v }))} />
                </Field>
              );
            })}
          </div>
          {(problem || error) && <p role="alert" className="text-[12px] text-danger-700">{error ?? problem}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setValues(null)}>Cancel</Button>
            <Button icon="check" disabled={saving || Boolean(problem)} onClick={save}>Save</Button>
          </div>
        </div>
      )}
    </li>
  );
}
