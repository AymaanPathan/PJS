import { useState, type FormEvent } from "react";
import { Button } from "../ui/Button";
import { Field, Input } from "../ui/Input";
import { Modal } from "../ui/Modal";
import { SearchSelect } from "../ui/SearchSelect";
import { api, ApiError } from "../../repository/api";
import { useFactoryBins } from "../../state/rcnReceipts";
import { factoryBinCode, factoryBinProblem } from "@anagroci/contract/domain/factoryBins";

/**
 * A production bin, picked from the factory's list (8 Dec 2026, user: "production bin selection should be a reusable
 * dropdown"), with a last row to add a bin the list doesn't have. A bin already there, or another spelling of it
 * (ANA-3B for ANA-03B), can't be added: the form says so as it is typed, and the server refuses it too.
 */
export function ProductionBinSelect({ id, value, onChange, canAdd, "aria-label": ariaLabel }: {
  id: string;
  value: string;
  onChange: (code: string) => void;
  /** Production may add a bin to the list; anyone else only picks. */
  canAdd: boolean;
  "aria-label"?: string;
}) {
  const { bins, refetch } = useFactoryBins();
  const [adding, setAdding] = useState<string | null>(null);

  return (
    <>
      <SearchSelect
        id={id} value={value} options={bins} onChange={onChange} clearable={false} placeholder="Choose a bin…"
        aria-label={ariaLabel} onOpen={() => void refetch()}
        onCreate={canAdd ? (typed) => setAdding(typed) : undefined} createLabel="Add a new production bin"
      />
      {adding !== null && (
        <Modal title="Add a new production bin" onClose={() => setAdding(null)}>
          <NewBinForm
            typed={adding} bins={bins}
            onAdded={(code) => { setAdding(null); void refetch(); onChange(code); }}
            onCancel={() => setAdding(null)}
          />
        </Modal>
      )}
    </>
  );
}

function NewBinForm({ typed, bins, onAdded, onCancel }: { typed: string; bins: string[]; onAdded: (code: string) => void; onCancel: () => void }) {
  const [code, setCode] = useState(factoryBinCode(typed));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = code.trim() ? factoryBinProblem(code, bins) : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    // The modal sits inside a pallet row's form on the page: this save is its own.
    e.stopPropagation();
    if (!code.trim() || problem) return;
    setSaving(true);
    setError(null);
    try {
      await api.addFactoryBin(code);
      onAdded(factoryBinCode(code));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="text-[12px] text-warmstone-500">The bin joins the list for every load at this factory. Check it isn't there already under another name.</p>
      <Field label="Production bin" hint="As written on the bin, e.g. ANA-10." problem={problem ? { message: problem, soft: false } : undefined}>
        <Input autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. ANA-10" />
      </Field>
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      <div className="flex justify-end gap-3">
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button type="submit" icon="add" disabled={saving || !code.trim() || Boolean(problem)}>Add the bin</Button>
      </div>
    </form>
  );
}
