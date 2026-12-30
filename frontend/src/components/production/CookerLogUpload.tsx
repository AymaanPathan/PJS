import { useRef, useState } from "react";
import { PRODUCTION_PAGE_SIZE, dateCol, inDetails, kgCol, numCol, statusCol, textCol } from "./columns";
import { saveFile } from "../WorkbookModal";
import { Button } from "../ui/Button";
import { Callout } from "../ui/Callout";
import { DataTable, type Column } from "../ui/DataTable";
import { Modal } from "../ui/Modal";
import { Pill } from "../ui/Pill";
import { StatBlock } from "../ui/StatBlock";
import { api, ApiError, type CookerLogLot, type CookerLogPreview } from "../../repository/api";
import { SILO_SIZES } from "@anagroci/contract/domain/calibration";
import { formatDate } from "@anagroci/contract/domain/dateFormat";

const msgOf = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));
const count = (n: number) => n.toLocaleString("en-US");

const OUTCOME: Record<CookerLogLot["outcome"], { word: (l: CookerLogLot) => string; tone: string }> = {
  new: { word: (l) => `New Lot · ${count(l.newLoads)} loads`, tone: "entry" },
  adds: { word: (l) => `Adds ${count(l.newLoads)} loads`, tone: "decision" },
  unchanged: { word: () => "Already in the app", tone: "system" },
  skipped: { word: () => "Another run's", tone: "system" },
  refused: { word: () => "Can't go in", tone: "gap" },
};

/** The Lot's row of the cooking report (file 6): its kg per size, as the file's loads add up. */
const sizesText = (l: CookerLogLot) => SILO_SIZES.filter((s) => l.sizes[s.key]).map((s) => `${s.code} ${count(l.sizes[s.key]!)}`).join(" · ");

/**
 * The Cooking page's two file buttons (user, 9 Dec 2026): the client's own cooker log in, and their cooking report out.
 * 14 cookers run at once, so the floor keeps file 17 as it always has and uploads it; each Lot in it the run doesn't have
 * yet is started (step 1) and each line becomes a cooker load (step 2). File 6 is then those loads added up per Lot.
 */
export function CookingFiles({ batchCode, canUpload, onChanged }: { batchCode: string; canUpload: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const { blob, filename } = await api.downloadCookingReport(batchCode);
      saveFile(blob, filename);
    } catch (e) {
      setError(msgOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <span className="flex items-center gap-2 flex-wrap">
        <Button variant="secondary" icon="download" disabled={busy} onClick={() => void download()} title="The client's 6. Cooking Process Report: one row per Lot, its kg per size added up from its cooker loads">Download cooking report</Button>
        {canUpload && <Button variant="secondary" icon="upload_file" onClick={() => setOpen(true)} title="The client's 17. Cooking Cycles Monitoring report">Upload cooker log</Button>}
      </span>
      {error && <p role="alert" className="basis-full text-[12px] text-danger-700">{error}</p>}
      {open && <CookerLogUpload batchCode={batchCode} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); onChanged(); }} />}
    </>
  );
}

function CookerLogUpload({ batchCode, onClose, onSaved }: { batchCode: string; onClose: () => void; onSaved: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<CookerLogPreview | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File | null) {
    if (!file) return;
    setChecking(true);
    setError(null);
    setPreview(null);
    try {
      setPreview(await api.previewCookerLog(batchCode, file));
    } catch (e) {
      setError(msgOf(e));
    } finally {
      setChecking(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function save() {
    if (!preview) return;
    setSaving(true);
    setError(null);
    try {
      await api.commitCookerLog(preview.token);
      onSaved();
    } catch (e) {
      setError(msgOf(e));
      setSaving(false);
    }
  }

  // Other runs' Lots are only counted: the file is the whole factory's.
  const lots = preview?.lots.filter((l) => l.outcome !== "skipped") ?? [];
  const columns: Column<CookerLogLot>[] = [
    textCol("Lot", (l) => l.code, { strong: true }),
    textCol("Production bin", (l) => l.bin),
    dateCol("Date", (l) => l.date),
    numCol("Lines", (l) => l.loads),
    kgCol("Cooked", (l) => l.totalKg, { strong: true }),
    statusCol("What happens", (l) => OUTCOME[l.outcome].word(l), (l) => <Pill tone={OUTCOME[l.outcome].tone} label={OUTCOME[l.outcome].word(l)} />),
    textCol("Cooking finished", (l) => (l.finishedAt ? `${formatDate(l.finishedAt.slice(0, 10))} ${l.finishedAt.slice(11)}` : null)),
    inDetails(textCol("Kg by size", sizesText, { wrap: true })),
    inDetails(textCol("Why", (l) => l.reason ?? null, { wrap: true })),
  ];

  return (
    <Modal wide title="Upload the cooker log" onClose={onClose}>
      <div className="space-y-4">
        <p className="text-[13px] text-warmstone-800">
          Choose the floor's <b>17. Cooking Cycles Monitoring report</b>, as it is. A Lot in it that this run doesn't have yet is started, and each line becomes one of its cooker loads. Lines already in the app are left out, so the whole file can be uploaded again each day. Nothing is saved until you press Save.
        </p>
        <input ref={fileRef} type="file" accept=".xlsx" aria-label="Cooker log file" className="sr-only" onChange={(e) => void pick(e.target.files?.[0] ?? null)} />

        {!preview && (
          <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-warmstone-300 bg-warmstone-50/60 px-6 py-10 text-center">
            <span aria-hidden className="material-symbols-outlined text-[28px] text-brand-700">upload_file</span>
            <Button icon="folder_open" disabled={checking} onClick={() => fileRef.current?.click()}>{checking ? "Checking the file…" : "Choose the file"}</Button>
            <p className="text-[12px] text-warmstone-500">An .xlsx with the Online sheet. A large file takes a few seconds to check.</p>
          </div>
        )}

        {preview && (
          <>
            {preview.yearWarning && <Callout text={preview.yearWarning} />}
            <p className="text-[12px] text-warmstone-500">{preview.filename} · sheet {preview.sheet ?? "-"} · {count(preview.rows)} lines</p>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <StatBlock icon="add_circle" label="Lots to start" value={count(preview.newLots)} sub="Step 1, from the file" />
              <StatBlock icon="local_fire_department" label="Cooker loads to add" value={count(preview.newLoads)} sub="Step 2" tone={preview.newLoads && !preview.errorCount ? "success" : "default"} />
              <StatBlock icon="ac_unit" label="Cooking finished" value={count(preview.finishedLots)} sub="Past days, all loads stopped" />
              <StatBlock icon="check" label="Already in the app" value={count(preview.unchangedLoads)} sub="Lines left out" />
              <StatBlock icon="call_split" label="Other runs' lines" value={count(preview.skippedLoads)} sub="Not this run's Lots" />
            </div>

            {preview.errorCount > 0 && (
              <div role="alert" className="rounded-xl border border-danger-200 bg-danger-50 p-3 space-y-1">
                <p className="text-[13px] font-semibold text-danger-700">{preview.errorCount === 1 ? "1 problem" : `${count(preview.errorCount)} problems`}: nothing can be saved until {preview.errorCount === 1 ? "it is" : "they are"} put right in the file.</p>
                <ul className="text-[12px] text-danger-700 space-y-0.5">
                  {preview.errors.map((e, i) => <li key={i}>Row {e.row}{e.column ? ` · ${e.column}` : ""}: {e.message}</li>)}
                  {preview.errorCount > preview.errors.length && <li>…and {count(preview.errorCount - preview.errors.length)} more.</li>}
                </ul>
              </div>
            )}
            {preview.warningCount > 0 && (
              <div className="rounded-xl border border-ambernut-200 bg-ambernut-50 p-3 space-y-1">
                <p className="text-[13px] font-semibold text-ambernut-800">{preview.warningCount === 1 ? "1 line" : `${count(preview.warningCount)} lines`} to look at. They are saved as the file has them.</p>
                <ul className="text-[12px] text-ambernut-800 space-y-0.5">
                  {preview.warnings.map((w, i) => <li key={i}>Row {w.row}: {w.message}</li>)}
                  {preview.warningCount > preview.warnings.length && <li>…and {count(preview.warningCount - preview.warnings.length)} more.</li>}
                </ul>
              </div>
            )}
            {preview.notices.map((n) => <p key={n} className="text-[12px] text-warmstone-500">{n}</p>)}

            {lots.length > 0
              ? <DataTable pageSize={PRODUCTION_PAGE_SIZE} columns={columns} rows={lots} keyFn={(l) => l.code} />
              : <p className="text-[13px] text-warmstone-800">None of the file's Lots are this run's.</p>}
            {lots.length > 0 && <p className="text-[12px] text-warmstone-500">Each Lot's Cooked is its row of the cooking report: its loads added up per size. Open a Lot's details to see them.</p>}
          </>
        )}

        {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          {preview && <Button variant="secondary" icon="restart_alt" disabled={saving} onClick={() => fileRef.current?.click()}>Choose another file</Button>}
          {preview && (
            <Button icon="check" disabled={saving || preview.errorCount > 0 || (preview.newLoads === 0 && preview.finishedLots === 0)} onClick={() => void save()}>
              {saving ? "Saving…" : preview.newLoads ? `Save ${count(preview.newLoads)} cooker loads` : preview.finishedLots ? `Mark ${count(preview.finishedLots)} Lots cooking finished` : "Nothing new to save"}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
