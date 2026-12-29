import { useEffect, useRef, useState } from "react";
import { YEAR, yearUrl } from "../config/appMode";
import { useMe } from "../state/AuthContext";
import { usePortalYears } from "../state/usePortalYears";
import { OpenYearModal } from "./OpenYearModal";

const rowClass = "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] transition-colors";

/**
 * Which year's portal is on screen, in the header of every page, and the way to another (contract domain/portalYear.ts). Amber
 * when it isn't the current year, so nobody types this year's truck into last year's records without seeing it. Another year is
 * a full page load: nothing of this one's stays in memory.
 */
export function YearMenu() {
  const isAdmin = useMe().role === "admin";
  const years = usePortalYears();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open]);

  const other = years !== null && years.current !== YEAR;
  return (
    <div ref={root} className="relative">
      <button
        ref={button} type="button" aria-expanded={open} aria-label={`Year ${YEAR}: change year`} onClick={() => setOpen(!open)}
        title={other ? `You are in ${YEAR}. The current year is ${years.current}.` : undefined}
        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[13px] font-bold tabular-nums transition-colors ${
          other ? "border-ambernut-200 bg-ambernut-100 text-ambernut-800" : "border-warmstone-200 bg-white text-warmstone-900 hover:bg-warmstone-50"
        }`}
      >
        <span aria-hidden="true" className="material-symbols-outlined text-[18px]">calendar_month</span>
        {YEAR}
        <span aria-hidden="true" className="material-symbols-outlined text-[18px]">{open ? "expand_less" : "expand_more"}</span>
      </button>

      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 w-56 overflow-hidden rounded-2xl border border-warmstone-200 bg-white shadow-xl">
          <h2 className="border-b border-warmstone-100 px-5 py-3 text-[13px] font-bold text-warmstone-900">Year</h2>
          <div className="scrollbar-visible max-h-72 overflow-y-auto p-2">
            {!years && <p className="px-3 py-2 text-[12px] text-warmstone-500">Loading the years…</p>}
            {[...(years?.open ?? [])].reverse().map((y) => (
              <a
                key={y} href={yearUrl(y)} aria-current={y === YEAR || undefined}
                className={`${rowClass} tabular-nums ${y === YEAR ? "bg-brand-50 font-semibold text-brand-800" : "text-warmstone-800 hover:bg-warmstone-100"}`}
              >
                <span className="flex-1">{y}</span>
                {y === years?.current && <span className="text-[11px] font-normal text-warmstone-500">Current year</span>}
                {y === YEAR && <span aria-hidden="true" className="material-symbols-outlined text-[16px]">check</span>}
              </a>
            ))}
          </div>
          {isAdmin && years && (
            <div className="border-t border-warmstone-100 p-2">
              <button type="button" onClick={() => { setOpen(false); setAdding(true); }} className={`${rowClass} font-semibold text-warmstone-800 hover:bg-warmstone-100`}>
                <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-warmstone-500">add</span>
                Open {years.next}
              </button>
            </div>
          )}
        </div>
      )}
      {adding && years && <OpenYearModal year={years.next} onClose={() => setAdding(false)} />}
    </div>
  );
}
