import { formatKg } from "./batchUi";

export interface SiloTile {
  name: string;
  kg: number;
  /** A line under the kg: its loads, its Lots. */
  sub?: string;
}

/**
 * A row of silos, each with its kg: the 9 size silos a Lot cooked from, or the cooling silos it lies in. An empty silo shows
 * "-" on a quieter tile, so the full set stays in view.
 */
export function SiloTiles({ tiles, wide = false }: { tiles: SiloTile[]; wide?: boolean }) {
  return (
    <dl className={`mt-2 grid grid-cols-3 sm:grid-cols-5 gap-2 ${wide ? "lg:grid-cols-7" : "lg:grid-cols-9"}`}>
      {tiles.map((t) => (
        <div key={t.name} className={`rounded-xl border p-3 ${t.kg > 0 ? "border-warmstone-200 bg-white" : "border-warmstone-100 bg-warmstone-50"}`}>
          <dt className="text-[11px] font-bold uppercase tracking-wider text-warmstone-500">{t.name}</dt>
          <dd className={`text-[13px] tabular-nums mt-0.5 ${t.kg > 0 ? "font-medium text-warmstone-900" : "text-warmstone-400"}`}>{t.kg > 0 ? formatKg(t.kg) : "-"}</dd>
          {t.kg > 0 && t.sub && <dd className="text-[11px] text-warmstone-500 tabular-nums">{t.sub}</dd>}
        </div>
      ))}
    </dl>
  );
}
