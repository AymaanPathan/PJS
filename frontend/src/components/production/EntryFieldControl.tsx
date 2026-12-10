import { Input, Select } from "../ui/Input";
import { SearchSelect, type SearchSelectOption } from "../ui/SearchSelect";
import { siloLabel, type SiloSize } from "@anagroci/contract/domain/calibration";
import { SHELLING_LINES, type EntryField } from "@anagroci/contract/domain/lotEntries";

/** One field of a Lot record, drawn by its type: a size, a line or a list as a dropdown, a time, a number, text. */
export function FieldControl({ field, sizes, choices, value, onChange }: { field: EntryField; sizes: SiloSize[]; choices?: readonly (string | SearchSelectOption)[]; value: string; onChange: (v: string) => void }) {
  const change = (e: { target: { value: string } }) => onChange(e.target.value);
  if (choices) return <SearchSelect id={`entry-${field.key}`} value={value} options={choices} onChange={onChange} clearable={false} aria-label={field.label} />;
  if (field.type === "size") {
    return (
      <Select value={value} onChange={change}>
        <option value="">Choose a size…</option>
        {sizes.map((s) => <option key={s} value={s}>{siloLabel(s)}</option>)}
      </Select>
    );
  }
  if (field.type === "line" || field.type === "select") {
    const options = field.type === "line" ? SHELLING_LINES : field.options!;
    return (
      <Select value={value} onChange={change}>
        <option value="">Choose…</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </Select>
    );
  }
  if (field.type === "time") return <Input type="time" value={value} onChange={change} />;
  return <Input numeric={field.type === "number"} value={value} onChange={change} />;
}
