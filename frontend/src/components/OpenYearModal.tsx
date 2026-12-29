import { useState } from "react";
import { yearUrl } from "../config/appMode";
import { api } from "../repository/api";
import { Button } from "./ui/Button";
import { Callout } from "./ui/Callout";
import { Modal } from "./ui/Modal";

/** An Admin opens the next year's portal, and lands in it. It can't be closed again, so it is asked first. */
export function OpenYearModal({ year, onClose }: { year: number; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function openIt() {
    setBusy(true);
    setError(null);
    try {
      await api.openYear(year);
      window.location.assign(yearUrl(year));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <Modal title={`Open ${year}`} onClose={busy ? () => {} : onClose}>
      <div className="space-y-4 text-[13px] text-warmstone-800">
        <p>{year} starts empty: no trucks, stock, production runs or jute balances. {year - 1} stays as it is, and both can be used side by side.</p>
        <ul className="list-disc space-y-1 pl-4">
          <li>Warehouses, Bins, suppliers and origins are copied from {year - 1}. After that, each year keeps its own lists.</li>
          <li>Everyone signs in with the same username and password.</li>
          <li>RCN left at the factory in {year - 1} can be brought over when a production run is started in {year}.</li>
        </ul>
        <p>An opened year can't be removed.</p>
        {error && <Callout tone="danger" text={error} />}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button icon="add" disabled={busy} onClick={() => void openIt()}>{busy ? `Opening ${year}…` : `Open ${year}`}</Button>
        </div>
      </div>
    </Modal>
  );
}
