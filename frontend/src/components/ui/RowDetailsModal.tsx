import type { ReactNode } from "react";
import { Modal } from "./Modal";

export interface DetailField {
  label: string;
  value: ReactNode;
  /** The section it is listed under; fields with none go under the first one. */
  group?: string;
}

/**
 * One table row, every field of it, laid out in sections: what a wide table keeps off screen (DataTable's `details`).
 * Labels and values come from the table's own columns, so the two can never say different things.
 */
export function RowDetailsModal({ title, fields, actions, onClose }: {
  title: string;
  fields: DetailField[];
  /** Shown under the fields, e.g. a link to the record's own page. */
  actions?: ReactNode;
  onClose: () => void;
}) {
  const groups = [...new Set(fields.map((f) => f.group ?? ""))];
  return (
    <Modal wide title={title} onClose={onClose}>
      <div className="space-y-5 max-h-[70vh] overflow-y-auto pr-1">
        {groups.map((g) => (
          <section key={g || "main"} className="space-y-2">
            {g && <h3 className="text-[11px] font-bold uppercase tracking-wider text-warmstone-500">{g}</h3>}
            <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3 rounded-xl border border-warmstone-200 bg-warmstone-50 p-4">
              {fields.filter((f) => (f.group ?? "") === g).map((f) => (
                <div key={f.label} className="min-w-0">
                  <dt className="text-[11px] font-semibold text-warmstone-500">{f.label}</dt>
                  <dd className="text-[13px] font-medium text-warmstone-900 break-words mt-0.5">{f.value === "" || f.value === null || f.value === undefined ? "-" : f.value}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      {actions && <div className="flex justify-end gap-2 mt-5">{actions}</div>}
    </Modal>
  );
}
