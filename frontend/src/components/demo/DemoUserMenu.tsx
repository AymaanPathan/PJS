import { useEffect, useRef, useState } from "react";
import { ROLE_LABEL } from "../../data/roles";
import { useAuth, useMe } from "../../state/AuthContext";
import { useDemoPeople } from "../../state/useDemoPeople";
import { Avatar } from "../ui/Avatar";
import { Callout } from "../ui/Callout";

const rowClass = "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] transition-colors";

/** In demo mode the signed-in user's name, in the header, opens this: carry on as another demo user, or leave the demo. */
export function DemoUserMenu() {
  const me = useMe();
  const { switchDemoPerson } = useAuth();
  const demo = useDemoPeople();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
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

  async function change(username: string) {
    setBusy(true);
    setError(null);
    try { await switchDemoPerson(username); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  }

  const people = demo?.people ?? [];
  const warehouses = [...new Set(people.map((p) => p.warehouse))];
  return (
    // On a phone the panel is placed against the header, not this narrow button, or it would run off the screen.
    <div ref={root} className="sm:relative">
      <button
        ref={button} type="button" aria-expanded={open} aria-label={`${ROLE_LABEL[me.role]}: switch user`} onClick={() => setOpen(!open)}
        className={`flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-warmstone-100 ${open ? "bg-warmstone-100" : ""}`}
      >
        <Avatar name={ROLE_LABEL[me.role]} size="md" />
        <span className="hidden leading-tight sm:block">
          <span className="block text-[13px] font-semibold text-warmstone-900">{ROLE_LABEL[me.role]}</span>
          <span className="block text-[11px] text-warmstone-500">{me.warehouse ?? "Every warehouse"}</span>
        </span>
        {/* The icon font sets its own display, so what hides it on a phone is a span around it. */}
        <span className="hidden sm:flex"><span aria-hidden="true" className="material-symbols-outlined text-[18px] text-warmstone-400">{open ? "expand_less" : "expand_more"}</span></span>
      </button>

      {open && (
        <div className="absolute right-4 top-full z-40 mt-2 flex max-h-[calc(100vh-5rem)] w-72 flex-col overflow-hidden rounded-2xl border border-warmstone-200 bg-white shadow-xl sm:right-0">
          <h2 className="shrink-0 border-b border-warmstone-100 px-5 py-3 text-[13px] font-bold text-warmstone-900">Switch user</h2>
          <div className="scrollbar-visible min-h-0 space-y-3 overflow-y-auto p-2">
            {error && <Callout tone="danger" text={error} />}
            {!demo && <p className="px-3 py-2 text-[12px] text-warmstone-500">Loading the demo users…</p>}
            {warehouses.map((w) => (
              <div key={w ?? ""}>
                <p className="px-3 pb-1 pt-1 text-[11px] font-bold uppercase tracking-wider text-warmstone-500">{w ?? "Every warehouse"}</p>
                {people.filter((p) => p.warehouse === w).map((p) => {
                  const on = p.username === me.username;
                  return (
                    <button
                      key={p.username} type="button" disabled={busy || on} aria-current={on || undefined} onClick={() => void change(p.username)}
                      className={`${rowClass} ${on ? "bg-brand-50 font-semibold text-brand-800" : "text-warmstone-800 hover:bg-warmstone-100 disabled:opacity-50"}`}
                    >
                      <span className="min-w-0 flex-1 truncate">{ROLE_LABEL[p.role]}</span>
                      {on && <span aria-hidden="true" className="material-symbols-outlined text-[16px]">check</span>}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="shrink-0 border-t border-warmstone-100 p-2">
            <a href="/" className={`${rowClass} font-semibold text-warmstone-800 hover:bg-warmstone-100`}>
              <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-warmstone-500">arrow_back</span>
              Leave demo
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
