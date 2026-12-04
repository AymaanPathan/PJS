import { FilterBar } from "../ui/FilterBar";
import { SearchSelect } from "../ui/SearchSelect";

/** "This production run" (its own stock, what its Lots may use) or "Whole factory" (every run on one total, as the Excels keep it). */
export type StockScope = "run" | "factory";

export function StockScopeSelect({ id, value, onChange }: { id: string; value: StockScope; onChange: (v: StockScope) => void }) {
  return (
    <FilterBar embedded>
      <div className="w-full sm:w-80">
        <SearchSelect
          id={id} value={value} clearable={false} aria-label="Which stock"
          options={[{ value: "run", label: "This production run" }, { value: "factory", label: "Whole factory (every run, as the Excel)" }]}
          onChange={(v) => onChange(v as StockScope)}
        />
      </div>
    </FilterBar>
  );
}
