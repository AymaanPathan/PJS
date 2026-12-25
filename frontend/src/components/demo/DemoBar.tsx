import { useState } from "react";
import { useAuth, useMe } from "../../state/AuthContext";
import { useDemoPeople } from "../../state/useDemoPeople";
import { buttonClass } from "../ui/Button";
import { Callout } from "../ui/Callout";
import { DemoPersonSelect } from "./DemoPersonSelect";

const describe = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** On every page of demo mode, so nobody can take practice for real: says which it is, changes user, leaves. */
export function DemoBar() {
  const me = useMe();
  const { switchDemoPerson } = useAuth();
  const demo = useDemoPeople();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function change(username: string) {
    setBusy(true);
    setError(null);
    try { await switchDemoPerson(username); } catch (e) { setError(describe(e)); setBusy(false); }
  }

  return (
    <section aria-label="Demo mode" className="mb-6 space-y-3 rounded-2xl border border-ambernut-200 bg-ambernut-50 px-5 py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-2 text-ambernut-800">
          <span aria-hidden="true" className="material-symbols-outlined text-[20px]">school</span>
          <div>
            <p className="text-[13px] font-bold">Demo mode</p>
            <p className="text-[12px]">Demo data only. Nothing here changes the real records.</p>
          </div>
        </div>
        {demo && (
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <span className="shrink-0 text-[12px] font-semibold text-warmstone-700">Switch user</span>
            <div className="min-w-0 flex-1 sm:w-64"><DemoPersonSelect label="Switch user" people={demo.people} value={me.username} disabled={busy} onChange={(u) => void change(u)} /></div>
          </div>
        )}
        <a href="/" className={buttonClass("secondary")}>Leave demo</a>
      </div>
      {error && <Callout tone="danger" text={error} />}
    </section>
  );
}
