import type { DemoPerson } from "@anagroci/contract/types/demo";
import { Select } from "../ui/Input";

/** Everyone who can be practised as, by warehouse. `value` is a username. */
export function DemoPersonSelect({ people, value, onChange, disabled, label }: {
  people: DemoPerson[]; value: string; onChange: (username: string) => void; disabled?: boolean; label: string;
}) {
  const warehouses = [...new Set(people.map((p) => p.warehouse))];
  return (
    <Select aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      {!people.some((p) => p.username === value) && <option value={value}>Choose a person</option>}
      {warehouses.map((w) => (
        <optgroup key={w ?? ""} label={w ?? "Every warehouse"}>
          {people.filter((p) => p.warehouse === w).map((p) => <option key={p.username} value={p.username}>{p.displayName}</option>)}
        </optgroup>
      ))}
    </Select>
  );
}
