import { useEffect, useRef, useState } from "react";
import { Callout } from "./ui/Callout";
import { Modal } from "./ui/Modal";
import { Pill } from "./ui/Pill";
import { DateRangeInputs, type DateRange } from "./ui/DateRangeInputs";
import { UploadIssueList } from "./UploadIssueList";
import { api, ApiError } from "../repository/api";
import type { WaitKind, WorkbookCommitResult, WorkbookInfo, WorkbookPreview } from "../repository/api";

/**
 * Where a workbook comes from and goes to, and the few sentences that differ. Reception's section workbook is
 * the default; the production workbook passes its own (see productionWorkbookClient).
 */
export interface WorkbookClient {
  info(warehouse: string): Promise<WorkbookInfo>;
  download(warehouse: string, opts: { from?: string; to?: string; blank?: boolean }): Promise<{ blob: Blob; filename: string; exported: number; withoutDate: number }>;
  /** Several files go in one preview (the production floor's own Excel files); the first only when not set. */
  multiple?: boolean;
  /**
   * Uploads the client's own files rather than our layout: no sample to download, and the dialog lists the files it
   * reads instead (production, 10 Dec 2026).
   */
  ownFiles?: boolean;
  /** The title over the list of own files; "Your production files" when not set. */
  filesTitle?: string;
  /**
   * A row with a problem is skipped and the rest is saved (the warehouse's transfer report, 10 Dec 2026); otherwise one
   * problem stops the whole upload.
   */
  skipsBadRows?: boolean;
  preview(files: File[], warehouse: string): Promise<WorkbookPreview>;
  commit(token: string): Promise<WorkbookCommitResult>;
  text: { newRow: string; exportNote: string; warnings: string };
}

export const sectionWorkbookClient: WorkbookClient = {
  info: (w) => api.workbookInfo(w),
  download: (w, o) => api.downloadWorkbook(w, o),
  preview: (f, w) => api.previewWorkbook(f[0]!, w),
  commit: (t) => api.commitWorkbook(t),
  text: {
    newRow: "To add a new row, leave its first column (Receipt ID / Row ID) empty. Nothing is ever deleted.",
    exportNote: "Suppliers, bins, origins and warehouses are always complete.",
    warnings: "the upload still goes through, and each is saved on its truck",
  },
};

/**
 * The warehouse's own "Factory Warehouse RCN Transfer to Production Report", as it keeps it: each row sends its Source Bin
 * to production (when not sent yet) and records the load and its issue. There is nothing to download: the file is theirs.
 */
export const transferReportClient: WorkbookClient = {
  info: async () => ({
    warehouse: "", type: "CENTRAL", sheets: [],
    files: [{ no: "", name: "Factory Warehouse RCN Transfer to Production Report", stage: "Issued to Production Section" }],
  }),
  download: () => Promise.reject(new Error("There is nothing to download: upload the report as you keep it.")),
  ownFiles: true,
  filesTitle: "Your file",
  skipsBadRows: true,
  preview: (f) => api.previewTransferReport(f[0]!),
  commit: (t) => api.commitTransferReport(t),
  text: {
    newRow: "Choose the report as you keep it. Each Source Bin must be in Masters › Bins and have RCN in the app. Uploading the same file again adds nothing twice.",
    exportNote: "",
    warnings: "these rows are still saved",
  },
};

export const productionWorkbookClient: WorkbookClient = {
  info: () => api.productionWorkbookInfo(),
  download: (_w, o) => api.downloadProductionWorkbook(o),
  multiple: true,
  ownFiles: true,
  preview: (f) => api.previewProductionWorkbook(f),
  commit: (t) => api.commitProductionWorkbook(t),
  text: {
    newRow: "Choose your Excel files as they are, several at once. Each is recognised by its columns. Rows for a bin not sent to production yet, or a Lot not started yet, wait for a later upload. Nothing is ever deleted.",
    exportNote: "Checks and pallets are filtered on their load's date.",
    warnings: "the upload still goes through",
  },
};

interface Props {
  /** "export" downloads the workbook; "upload" takes the same file back. One format, both ways. */
  mode: "upload" | "export";
  /** The section's warehouse (a site name). A Warehouse Incharge's is pinned to their own by the API. */
  warehouse: string;
  /** Shown in the dialog, e.g. "Unit / Regional Warehouse · Bouaké". */
  sectionLabel: string;
  onClose: () => void;
  /** After an upload is applied, so the host page can refresh its data. */
  onCommitted?: (result: WorkbookCommitResult) => void;
  /** Which workbook; Reception's section workbook when omitted. */
  client?: WorkbookClient;
}

const ghostBtn =
  "inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-warmstone-200 text-warmstone-700 text-[12.5px] font-semibold hover:bg-warmstone-50 hover:border-warmstone-300 transition-colors whitespace-nowrap disabled:opacity-50";
const primaryBtn =
  "inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-[13px] font-bold transition-all shadow-sm disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap";

/** Saves a fetched file through a temporary link — the browser's own download, no new tab. */
export function saveFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * The Reception/Drying/Lots/Jute pages' Export and Upload dialogs. There is ONE file format — the
 * ANAGROCI workbook, one sheet per kind of record — and these are its two ends: Export downloads
 * it, Upload takes it back (and offers a blank copy). It differs only by section: which sheets it
 * carries and whose rows it holds (this warehouse's), both decided by the API.
 */
export function WorkbookModal({ mode, warehouse, sectionLabel, onClose, onCommitted, client = sectionWorkbookClient }: Props) {
  return (
    <Modal title={mode === "upload" ? "Upload workbook" : "Export workbook"} onClose={onClose} wide={mode === "upload"}>
      {mode === "export" ? (
        <>
          <p className="text-[12.5px] text-warmstone-500 mb-4">
            The Excel file for <span className="font-semibold text-warmstone-800">{sectionLabel}</span>, with one sheet for each kind of
            record. You can edit it and upload it again - the same file works both ways.
          </p>
          <ExportBody warehouse={warehouse} client={client} />
        </>
      ) : (
        <UploadBody warehouse={warehouse} sectionLabel={sectionLabel} onCommitted={onCommitted} client={client} />
      )}
    </Modal>
  );
}

function useInfo(warehouse: string, client: WorkbookClient) {
  const [info, setInfo] = useState<WorkbookInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    client.info(warehouse).then(setInfo).catch((e) => setError(msgOf(e)));
  }, [warehouse, client]);
  return { info, error };
}

function SheetChips({ info }: { info: WorkbookInfo }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {info.sheets.map((s) => (
        <span key={s.name} className="px-2 py-0.5 rounded-md bg-warmstone-100 border border-warmstone-200 text-[11.5px] font-medium text-warmstone-700">
          {s.name}
        </span>
      ))}
    </div>
  );
}

/** What each reason for waiting means, and what to do about it, in the floor's words. */
const WAIT_TEXT: Record<WaitKind, { title: string; todo: string }> = {
  bin: { title: "Bins not sent to production yet", todo: "Ask the warehouse to send these bins, then upload the same file again." },
  load: { title: "Loads (BTM) not in the app yet", todo: "They go in once their tally sheet rows (file 19) are in." },
  lot: { title: "Lots not started yet", todo: "A Lot starts from the cooker log (file 17). Upload it too, or wait until it has the Lot." },
  run: { title: "No production run yet", todo: "Ask the warehouse to send bins to production first." },
};
const WAIT_ORDER: WaitKind[] = ["run", "bin", "load", "lot"];

/**
 * Rows the app can't take yet, grouped by why, across every file of the upload: nothing is wrong with them, and the same
 * file uploaded later takes them.
 */
function WaitingPanel({ preview }: { preview: WorkbookPreview }) {
  const groups = WAIT_ORDER.map((kind) => {
    const parts = preview.sheets.flatMap((s) => (s.waitingFor ?? []).filter((w) => w.kind === kind));
    const named = [...new Set(parts.flatMap((p) => p.items))].sort();
    return { kind, rows: parts.reduce((n, p) => n + p.rows, 0), named, more: parts.reduce((n, p) => n + p.more, 0) };
  }).filter((g) => g.rows > 0);
  const total = groups.reduce((n, g) => n + g.rows, 0);
  return (
    <div className="rounded-xl border border-warmstone-200 bg-warmstone-50 px-4 py-3 space-y-3">
      <div className="flex items-center gap-2">
        <span className="material-symbols-outlined text-[18px] text-warmstone-500">hourglass_top</span>
        <h3 className="text-[13px] font-bold text-warmstone-900">{total.toLocaleString("en-US")} rows are waiting</h3>
        <span className="text-[12px] text-warmstone-500">Nothing is wrong with them: they go in on a later upload.</span>
      </div>
      {groups.map((g) => (
        <div key={g.kind} className="space-y-1">
          <p className="text-[12px] font-semibold text-warmstone-800">
            {WAIT_TEXT[g.kind].title} <span className="font-normal text-warmstone-500">· {g.rows.toLocaleString("en-US")} rows</span>
          </p>
          {g.kind !== "run" && (
            <div className="flex flex-wrap gap-1.5">
              {g.named.map((n) => <span key={n} className="px-2 py-0.5 rounded-md bg-white border border-warmstone-200 text-[11px] font-medium text-warmstone-700">{n}</span>)}
              {g.more > 0 && <span className="px-2 py-0.5 text-[11px] text-warmstone-500">and {g.more} more</span>}
            </div>
          )}
          <p className="text-[12px] text-warmstone-500">{WAIT_TEXT[g.kind].todo}</p>
        </div>
      ))}
    </div>
  );
}

/**
 * The client's files, stage by stage: which to upload, and which the app makes itself from them (so nobody uploads
 * those). There is no sample to fill in: the floor's own files are the format.
 */
function OwnFiles({ warehouse, client }: { warehouse: string; client: WorkbookClient }) {
  const { info } = useInfo(warehouse, client);
  const files = info?.files ?? [];
  if (!files.length) return null;
  const stages = [...new Set(files.map((f) => f.stage))];
  return (
    <div className="rounded-xl border border-warmstone-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-warmstone-100">
        <h3 className="text-[13px] font-bold text-warmstone-900">{client.filesTitle ?? "Your production files"}</h3>
        <div className="flex items-center gap-3 text-[11px] text-warmstone-500">
          <span className="inline-flex items-center gap-1"><span className="material-symbols-outlined text-[16px] text-success-700">upload</span>You upload</span>
          <span className="inline-flex items-center gap-1"><span className="material-symbols-outlined text-[16px] text-warmstone-400">auto_awesome</span>The app makes it</span>
        </div>
      </div>
      <div className="max-h-72 overflow-y-auto divide-y divide-warmstone-100">
        {stages.map((stage) => (
          <section key={stage} className="px-4 py-2.5">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-warmstone-500 mb-1.5">{stage}</h4>
            <ul className="space-y-1">
              {files.filter((f) => f.stage === stage).map((f) => (
                <li key={`${f.no}-${f.name}`} className="flex items-center gap-3">
                  <span className={`w-7 shrink-0 text-right text-[12px] font-semibold tabular-nums ${f.madeFrom ? "text-warmstone-400" : "text-warmstone-700"}`}>{f.no}</span>
                  <span className={`flex-1 min-w-0 truncate text-[13px] ${f.madeFrom ? "text-warmstone-400" : "text-warmstone-800"}`}>{f.name}</span>
                  {f.madeFrom
                    ? <Pill tone="system" label={`Made by the app · from ${f.madeFrom}`} />
                    : <Pill tone="entry" label="Upload" />}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

function ExportBody({ warehouse, client }: { warehouse: string; client: WorkbookClient }) {
  const { info, error: infoError } = useInfo(warehouse, client);
  const [range, setRange] = useState<DateRange>({ from: "", to: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ exported: number; withoutDate: number } | null>(null);

  const inverted = Boolean(range.from && range.to && range.from > range.to);
  const hasRange = Boolean(range.from || range.to);
  const dated = info?.sheets.filter((s) => s.dateLabel) ?? [];

  async function download() {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const { blob, filename, exported, withoutDate } = await client.download(warehouse, { from: range.from, to: range.to });
      saveFile(blob, filename);
      setResult({ exported, withoutDate });
    } catch (e) {
      setError(msgOf(e));
    } finally {
      setBusy(false);
    }
  }

  if (infoError) return <p role="alert" className="text-[12.5px] font-medium text-danger-700 bg-danger-100 rounded-lg px-3 py-2">{infoError}</p>;
  if (!info) return <p className="text-[12.5px] text-warmstone-400 animate-pulse">Loading…</p>;

  return (
    <div className="space-y-4">
      <div>
        <span className="block text-[12.5px] font-semibold text-warmstone-700 mb-1.5">Sheets in this workbook · {info.sheets.length}</span>
        <SheetChips info={info} />
      </div>

      <div>
        <span className="block text-[12.5px] font-semibold text-warmstone-700 mb-1.5">
          Date range <span className="font-normal text-warmstone-500">· optional</span>
        </span>
        {/* DateRangeInputs is styled by its parent (see FilterBar); these are the same rules. */}
        <div className="[&_input]:px-3 [&_input]:py-2 [&_input]:rounded-xl [&_input]:border [&_input]:border-warmstone-200 [&_input]:bg-warmstone-50 [&_input]:text-[13px] [&_input]:text-warmstone-900 [&_input]:outline-none [&_input]:focus:border-brand-700 [&_input]:focus:bg-white [&_input]:focus:ring-1 [&_input]:focus:ring-brand-700">
          <DateRangeInputs value={range} onChange={(r) => { setRange(r); setResult(null); }} />
        </div>
        {inverted && <p role="alert" className="mt-1.5 text-[12px] text-danger-700">"From" is after "To".</p>}
        <p className="mt-1.5 text-[12px] text-warmstone-500">
          Each dated sheet is filtered on its own date ({dated.map((s) => `${s.name}: ${s.dateLabel!.toLowerCase()}`).slice(0, 3).join("; ")}…), both ends included.
          {client.text.exportNote}
          {hasRange && " Rows with no usable date are left out, and counted below."}
        </p>
      </div>

      {error && <p role="alert" className="text-[12.5px] font-medium text-danger-700 bg-danger-100 rounded-lg px-3 py-2">{error}</p>}
      {result && (
        <div role="status" className="text-[12.5px] rounded-lg bg-success-100 text-success-800 px-3 py-2 space-y-1">
          <div>Exported {plural(result.exported, "row")} across {plural(info.sheets.length, "sheet")}.</div>
          {result.withoutDate > 0 && (
            <div className="text-ambernut-800">
              {plural(result.withoutDate, "row")} had no usable date and {result.withoutDate === 1 ? "was" : "were"} left out.
              Export without a date range to include {result.withoutDate === 1 ? "it" : "them"}.
            </div>
          )}
        </div>
      )}

      <div className="flex justify-end">
        <button type="button" onClick={download} disabled={busy || inverted} className={primaryBtn}>
          <span className="material-symbols-outlined text-[17px]">download</span>
          {busy ? "Preparing…" : "Download workbook"}
        </button>
      </div>
    </div>
  );
}

/**
 * What the upload will do, in three or four numbers, before any detail (user, 17 Dec 2026): saved, skipped, to check,
 * waiting. A tile shows only when its number is not zero, except "saved", which always shows.
 */
function OutcomeTiles({ preview, changes, skips }: { preview: WorkbookPreview; changes: number; skips: boolean }) {
  const same = preview.sheets.reduce((n, s) => n + s.unchanged, 0);
  const waiting = preview.sheets.reduce((n, s) => n + (s.waiting ?? 0), 0);
  const blocked = preview.errorCount > 0 && !skips;
  const tiles: { icon: string; label: string; value: number; sub: string; tone: string }[] = [
    {
      icon: "check_circle", label: blocked ? "Would be saved" : "Will be saved", value: changes,
      sub: [`${preview.totalCreated} new`, `${preview.totalChanged} changed`, same ? `${same} already in the app` : ""].filter(Boolean).join(" · "),
      tone: "text-success-700",
    },
  ];
  if (preview.errorCount) tiles.push({ icon: "block", label: skips ? "Skipped" : "To fix first", value: preview.errorCount, sub: skips ? "Problem in the row" : "Nothing is saved until fixed", tone: "text-danger-700" });
  if (preview.warningCount) tiles.push({ icon: "warning", label: "To check", value: preview.warningCount, sub: "Saved, but have a look", tone: "text-ambernut-700" });
  if (waiting) tiles.push({ icon: "hourglass_top", label: "Waiting", value: waiting, sub: "Go in on a later upload", tone: "text-warmstone-500" });
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-2">
      {tiles.map((t) => (
        <div key={t.label} className="rounded-xl bg-warmstone-50 border border-warmstone-200 px-3 py-2.5">
          <span className={`flex items-center gap-1 text-[12px] font-semibold ${t.tone}`}>
            <span aria-hidden="true" className="material-symbols-outlined text-[16px]">{t.icon}</span>
            {t.label}
          </span>
          <span className="block text-xl font-bold tracking-tight tabular-nums text-warmstone-900">{t.value.toLocaleString("en-US")}</span>
          <span className="block text-[11px] text-warmstone-500">{t.sub}</span>
        </div>
      ))}
    </div>
  );
}

function UploadBody({ warehouse, sectionLabel, onCommitted, client }: { warehouse: string; sectionLabel: string; onCommitted?: (r: WorkbookCommitResult) => void; client: WorkbookClient }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [previewing, setPreviewing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<WorkbookPreview | null>(null);
  const [applying, setApplying] = useState(false);
  const [done, setDone] = useState<WorkbookCommitResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setFiles([]); setPreview(null); setDone(null); setError(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  async function downloadBlank() {
    setError(null);
    try {
      const { blob, filename } = await client.download(warehouse, { blank: true });
      saveFile(blob, filename);
    } catch (e) {
      setError(msgOf(e));
    }
  }

  /** Choosing files IS the action: they are checked straight away, nothing is written. */
  async function pick(list: FileList | null | undefined) {
    const chosen = [...(list ?? [])].slice(0, client.multiple ? undefined : 1);
    setFiles(chosen);
    setPreview(null);
    setError(null);
    if (!chosen.length) return;
    setPreviewing(true);
    try {
      setPreview(await client.preview(chosen, warehouse));
    } catch (e) {
      setError(msgOf(e));
    } finally {
      setPreviewing(false);
    }
  }

  async function apply() {
    if (!preview) return;
    setApplying(true);
    setError(null);
    try {
      const result = await client.commit(preview.token);
      setDone(result);
      onCommitted?.(result);
    } catch (e) {
      // A commit can fail if the data moved since the preview; the message says so, nothing was written.
      setError(e instanceof ApiError ? e.message : msgOf(e));
      setPreview(null);
    } finally {
      setApplying(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-4">
        <div role="status" className="rounded-xl bg-success-100 text-success-800 px-4 py-3 text-[13px] space-y-1">
          <div className="font-bold">Done - {plural(done.totalCreated, "row")} added, {plural(done.totalUpdated, "row")} updated.</div>
          {(done.skipped ?? 0) > 0 && <div className="text-[12px] text-danger-700">{plural(done.skipped!, "row")} with a problem {done.skipped === 1 ? "was" : "were"} skipped. Fix {done.skipped === 1 ? "it" : "them"} in Excel and upload the file again.</div>}
          {done.applied.map((a) => (
            <div key={a.name} className="text-[12.5px]"><span className="font-semibold">{a.name}</span>: {a.created} added, {a.updated} updated</div>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={reset} className={ghostBtn}>Upload another</button>
        </div>
      </div>
    );
  }

  const changes = preview ? preview.totalCreated + preview.totalChanged : 0;
  const shown = preview?.sheets.filter((s) => s.rows > 0 || s.errorCount > 0) ?? [];
  const empty = preview?.sheets.filter((s) => s.rows === 0 && s.errorCount === 0) ?? [];
  const waits = Boolean(preview?.sheets.some((s) => s.waiting));
  // A problem stops the whole upload, unless this upload skips the rows that have one and saves the rest.
  const blocked = Boolean(preview && preview.errorCount > 0 && !client.skipsBadRows);

  return (
    <div className="space-y-5">
      {/* Sample: a quiet link at the top right - the file chooser below is the point of this dialog. The client's own
          files have no sample: they are uploaded as the floor keeps them. */}
      <div className="flex items-center justify-between gap-3">
        <span className="text-[12px] text-warmstone-500">{sectionLabel}</span>
        {!client.ownFiles && (
          <button type="button" onClick={downloadBlank} className={ghostBtn} title="A blank workbook with every sheet and column, to fill in">
            <span className="material-symbols-outlined text-[16px]">description</span>
            Download sample
          </button>
        )}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept=".xlsx"
        multiple={client.multiple}
        aria-label="Workbook to upload"
        className="sr-only"
        onChange={(e) => void pick(e.target.files)}
      />

      {!files.length ? (
        <div
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); void pick(e.dataTransfer.files); }}
          className={`flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 py-14 text-center transition-colors ${
            dragging ? "border-brand-700 bg-brand-50" : "border-warmstone-300 bg-warmstone-50"
          }`}
        >
          <span className="material-symbols-outlined text-[44px] text-brand-700">upload_file</span>
          <button type="button" onClick={() => fileRef.current?.click()} className={`${primaryBtn} px-6 py-2.5 text-[14px]`}>
            {client.multiple ? "Choose files" : "Choose file"}
          </button>
          <p className="text-[12px] text-warmstone-500">{client.multiple ? "or drop .xlsx files here" : "or drop an .xlsx here"}</p>
        </div>
      ) : (
        <div className="flex items-center gap-3 rounded-xl border border-warmstone-200 bg-warmstone-50 px-4 py-3">
          <span className="material-symbols-outlined text-[22px] text-brand-700">description</span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold text-warmstone-900" title={files.map((f) => f.name).join("\n")}>
              {files.length === 1 ? files[0]!.name : `${files.length} files: ${files.map((f) => f.name).join(", ")}`}
            </div>
            <div className="text-[12px] text-warmstone-500">{previewing ? "Checking…" : "Nothing is written until you apply."}</div>
          </div>
          <button type="button" onClick={() => fileRef.current?.click()} disabled={previewing || applying} className={ghostBtn}>
            {client.multiple ? "Choose other files" : "Choose another"}
          </button>
        </div>
      )}

      {!preview && !done && (
        <p className="text-center text-[12px] text-warmstone-400">
          {client.text.newRow}
        </p>
      )}

      {client.ownFiles && !preview && !done && <OwnFiles warehouse={warehouse} client={client} />}

      {error && <p role="alert" className="text-[12.5px] font-medium text-danger-700 bg-danger-100 rounded-lg px-3 py-2">{error}</p>}

      {preview && (
        <div className="space-y-4">
          {preview.yearWarning && <Callout text={preview.yearWarning} />}
          {preview.notices.length > 0 && (
            <ul className="text-[12px] text-ambernut-800 bg-ambernut-100 rounded-lg px-3 py-2 space-y-0.5 list-disc list-inside">
              {preview.notices.map((n, i) => <li key={i}>{n}</li>)}
            </ul>
          )}

          <OutcomeTiles preview={preview} changes={changes} skips={Boolean(client.skipsBadRows)} />

          {preview.errorCount > 0 && (
            <UploadIssueList
              tone="danger"
              title={client.skipsBadRows
                ? `${plural(preview.errorCount, "row")} can't go in`
                : `${plural(preview.errorCount, "problem")} to fix`}
              sub={client.skipsBadRows
                ? "These rows are skipped; every other row is saved. Fix them in Excel and upload the same file again."
                : "Nothing is saved until these are fixed in Excel and the file is uploaded again."}
              sheets={preview.sheets}
              pick={(s) => s.errors}
            />
          )}

          {preview.warningCount > 0 && (
            <UploadIssueList
              tone="warning"
              title={`${plural(preview.warningCount, "row")} to check`}
              sub={`Nothing stops the upload: ${client.text.warnings}. Have a look that they are right.`}
              sheets={preview.sheets}
              pick={(s) => s.warnings}
            />
          )}

          {waits && <WaitingPanel preview={preview} />}

          {shown.length > 1 && (
            <details className="rounded-xl border border-warmstone-200">
              <summary className="cursor-pointer px-4 py-2.5 text-[13px] font-semibold text-warmstone-800">By file and sheet ({shown.length})</summary>
              <div className="overflow-x-auto border-t border-warmstone-100">
                <table className="w-full text-[13px] border-collapse">
                  <thead>
                    <tr className="border-b border-warmstone-200 text-left text-[11px] uppercase tracking-wider text-warmstone-500">
                      <th className="px-3 py-2">Sheet</th>
                      <th className="px-3 py-2 text-right">Rows</th>
                      <th className="px-3 py-2 text-right">New</th>
                      <th className="px-3 py-2 text-right">Changed</th>
                      <th className="px-3 py-2 text-right">Same</th>
                      {waits && <th className="px-3 py-2 text-right">Waiting</th>}
                      <th className="px-3 py-2 text-right">Problems</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((s) => (
                      <tr key={s.name} className="border-b border-warmstone-100 last:border-0 tabular-nums">
                        <td className="px-3 py-1.5 font-semibold text-warmstone-800">{s.name}</td>
                        <td className="px-3 py-1.5 text-right">{s.rows}</td>
                        <td className="px-3 py-1.5 text-right text-warmstone-800">{s.created}</td>
                        <td className="px-3 py-1.5 text-right text-warmstone-800">{s.changed}</td>
                        <td className="px-3 py-1.5 text-right text-warmstone-500">{s.unchanged}</td>
                        {waits && <td className="px-3 py-1.5 text-right text-warmstone-500">{s.waiting ?? 0}</td>}
                        <td className={`px-3 py-1.5 text-right ${s.errorCount ? "font-semibold text-danger-700" : "text-warmstone-500"}`}>{s.errorCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
          {shown.length === 0 && <p className="text-[12px] text-warmstone-500">No data rows in this file.</p>}
          {empty.length > 0 && (
            <p className="text-[12px] text-warmstone-500">No rows in: {empty.map((s) => s.name).join(", ")}.</p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3">
            {blocked && <span className="text-[12px] text-danger-700">Fix these in Excel and preview again.</span>}
            {!blocked && changes === 0 && (
              <span className="text-[12px] text-warmstone-500">
                {waits ? "Nothing to save yet: every row is waiting (see above)."
                  : preview.errorCount > 0 ? "Nothing new to save: the other rows are already in the app."
                  : "Nothing to change - this file matches the database."}
              </span>
            )}
            <button type="button" onClick={apply} disabled={applying || blocked || changes === 0} className={primaryBtn}>
              <span className="material-symbols-outlined text-[17px]">check</span>
              {applying ? "Applying…" : changes > 0 ? `Apply ${plural(changes, "change")}` : "Apply"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
