import { useState } from "react";
import { formatDateTime } from "@anagroci/contract/domain/dateFormat";
import { HOME_URL } from "../../config/appMode";
import { api } from "../../repository/api";
import { useAuth, useMe } from "../../state/AuthContext";
import { useDemoPeople } from "../../state/useDemoPeople";
import { Button, buttonClass } from "../ui/Button";
import { Callout } from "../ui/Callout";
import { Modal } from "../ui/Modal";
import { DemoPersonSelect } from "./DemoPersonSelect";

const describe = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** On every page of demo mode, so nobody can take practice for real: says which it is, changes person, starts over, leaves. */
export function DemoBar() {
  const me = useMe();
  const { switchDemoPerson } = useAuth();
  const demo = useDemoPeople();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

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
            <p className="text-[12px]">Practice data only. Nothing here changes the real records.</p>
          </div>
        </div>
        {demo && (
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <span className="shrink-0 text-[12px] font-semibold text-warmstone-700">Practise as</span>
            <div className="min-w-0 flex-1 sm:w-64"><DemoPersonSelect label="Practise as" people={demo.people} value={me.username} disabled={busy} onChange={(u) => void change(u)} /></div>
          </div>
        )}
        {me.role === "admin" && <Button variant="secondary" icon="restart_alt" onClick={() => setResetting(true)}>Reset demo data</Button>}
        <a href="/" className={buttonClass("secondary")}>Leave demo</a>
      </div>
      {error && <Callout tone="danger" text={error} />}
      {resetting && <ResetDialog loadedAt={demo?.loadedAt ?? null} onClose={() => setResetting(false)} />}
    </section>
  );
}

function ResetDialog({ loadedAt, onClose }: { loadedAt: string | null; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function reset() {
    setBusy(true);
    setError(null);
    try {
      await api.resetDemo();
      // Every session went with the old data, this one included.
      window.location.replace(HOME_URL);
    } catch (e) { setError(describe(e)); setBusy(false); }
  }

  return (
    <Modal title="Reset demo data" onClose={busy ? () => {} : onClose}>
      <div className="space-y-4">
        <p className="text-[13px] text-warmstone-800">
          Everything practised{loadedAt ? ` since ${formatDateTime(loadedAt)}` : ""} is removed and the starting data is loaded again. Everyone in the demo is signed out. The real records are not touched.
        </p>
        {error && <Callout tone="danger" text={error} />}
        <div className="flex items-center justify-end gap-2">
          {busy && <span role="status" className="mr-auto text-[12px] text-warmstone-500">Loading the practice data. This can take a minute.</span>}
          <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={busy} onClick={() => void reset()}>{busy ? "Resetting…" : "Reset demo data"}</Button>
        </div>
      </div>
    </Modal>
  );
}
