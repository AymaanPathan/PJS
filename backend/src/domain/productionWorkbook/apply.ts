/**
 * An uploaded production workbook, row by row, through the SAME rule code the production screens call
 * (createRcnReceiptIn, submitMoistureCheckIn, addPalletsIn, saveFinalWeightIn,
 * submitSizingCheckIn, addManualCalibrationIn). A load's final weight is also its calibration: it puts the load in the silos,
 * and there is no tab for calibration. Only Admin and the Production Incharge upload (tabs.ts mayUploadTab), and nothing they
 * upload waits for an approval: checks are saved approved.
 * Nothing here re-states a rule: a bin already in a batch, a load that isn't due a check, a pallet on a load
 * that isn't weighable — each is refused by the function that refuses it on screen, with the same words.
 *
 * Unlike Reception's workbook, whose sheets are planned without writing, this runs inside one transaction
 * that the caller rolls back for a preview and commits for an Apply. That is what lets a row lean on the rows
 * above it, as the screens lean on what was saved before: a load made from the tally sheet is there for its checks.
 *
 * Saved records are never rewritten from the file except where the app itself edits them (a load's final weight). Anything else that differs is reported, so an edit is never silently lost.
 * A new row identical to a saved one (a silo check, a move, a cooking row) is the same record uploaded twice, not a
 * second record: the doc says an upload is "never duplicated".
 *
 * The floor uploads its own files whole (10 Dec 2026), every row since April, so most rows are for things the app doesn't
 * have yet: a bin the warehouse hasn't sent, a load or a Lot not made yet. Such a row WAITS: counted and named in the
 * preview, never an error, so the rest of the file still goes in and the same file uploaded later takes it. A production
 * upload no longer starts a run: the warehouse sends its bins (user, 10 Dec 2026).
 */
import type { Prisma } from "@prisma/client";
import type { WarehouseBinStock } from "@anagroci/contract/domain/productionBatch";
import { WASTE_CATEGORIES, streamFromCategory, truckCategory, type Stream } from "@anagroci/contract/domain/byProducts";
import { SILO_SIZES, SIZING_GRADES, samplingPointFromWord, siloFromWord, siloLabel, type SizingGrams } from "@anagroci/contract/domain/calibration";
import { ENTRY_DEFS, normalizeEntryValues, type EntryKind } from "@anagroci/contract/domain/lotEntries";
import { SHELLING_KG_FIELDS, shellDustWorkedOut } from "@anagroci/contract/domain/shelling";
import { CUT_TEST_GRAMS, sameBtmAndBin } from "@anagroci/contract/domain/rcnReceipt";
import { palletBagsKg, palletError, weighingTotals } from "@anagroci/contract/domain/rcnWeighing";
import type { MoistureCheckInput } from "@anagroci/contract/types/rcnReceipt";
import { ValidationError } from "../validation.js";
import { parseCell } from "../workbook/cells.js";
import { normalizeHeader } from "../workbook/fields.js";
import type { Change, ParsedSheet, ParsedWorkbook, RowError, RowWarning, Sample } from "../workbook/types.js";
import { SAMPLE_LIMIT } from "../workbook/types.js";
import { runWhere } from "../../services/production/batches.js";
import { addBoilerReadingIn, addTruckIn, updateTruckIn } from "../../services/production/byProducts.js";
import { addManualCalibrationIn, submitSizingCheckIn } from "../../services/production/calibration.js";
import { addLotEntryIn, addShellingDayIn, cookLotIn, moveToCoolingIn } from "../../services/production/factoryLots.js";
import { createRcnReceiptIn, receiptAt, runSizes, setRcnCropYearIn, submitMoistureCheckIn, toView, type Actor } from "../../services/production/rcnReceipts.js";
import { addPalletsIn, saveFinalWeightIn } from "../../services/production/rcnWeighing.js";
import { README_TITLE, RETIRED_TABS, RUN_ORDER, SORTER_POINTS, gramKey, mayUploadTab, runKgKey, splitList, tabHeader, TABS, type Tab, type TabId } from "./tabs.js";
import { tabOfSheet } from "./recognise.js";
import { runCookerLogFile } from "./cookerLogFile.js";

type Tx = Prisma.TransactionClient;

export interface ProductionCtx {
  tx: Tx;
  site: string;
  actor: Actor;
  /** The site's bin stock, as the New run screen reads it. */
  stock: Map<string, WarehouseBinStock>;
  /** What the upload has looked up already: is a Lot / a source bin in the app (see known()). */
  seen?: Map<string, boolean>;
}

export interface TabResult {
  name: string;
  rows: number;
  created: number;
  changed: number;
  unchanged: number;
  /** Rows for something the app doesn't have yet (a bin not sent, a load or Lot not made): left for a later upload. */
  waiting: number;
  /** What they wait for, by reason: the bins, loads and Lots named, and how many rows each reason holds back. */
  waitingFor: Map<WaitKind, { rows: number; items: Set<string> }>;
  errors: RowError[];
  warnings: RowWarning[];
  samples: Sample[];
}

/** One uploaded row, re-keyed from the file's headers to the tab's keys; only the columns the file has. */
export type Cells = Map<string, string | null>;
type Outcome = "created" | "changed" | "unchanged";

/**
 * A row that names something the app doesn't have yet. Thrown by the lookups, counted by the row loop: never an error, so
 * a whole-history file still goes in.
 */
export class Waiting extends Error {
  constructor(public kind: WaitKind, public item: string) { super(`waiting for ${kind} ${item}`); }
}

/**
 * Why a row waits, so the preview can say what to do about it in one line per reason: a bin the warehouse hasn't sent, a
 * load (BTM) not recorded, a Lot not started (it starts from the cooker log), or no production run at all yet.
 */
export type WaitKind = "bin" | "load" | "lot" | "run";

function addWaiting(result: TabResult, kind: WaitKind, item: string, rows = 1) {
  const g = result.waitingFor.get(kind) ?? { rows: 0, items: new Set<string>() };
  g.rows += rows;
  g.items.add(item);
  result.waitingFor.set(kind, g);
  result.waiting += rows;
}

/** Whether a Lot or a source bin is in the app at this site, looked up once per upload (cleared when a tab makes Lots). */
async function known(ctx: ProductionCtx, key: string, look: () => Promise<unknown>): Promise<boolean> {
  ctx.seen ??= new Map();
  const had = ctx.seen.get(key);
  if (had !== undefined) return had;
  const yes = Boolean(await look());
  ctx.seen.set(key, yes);
  return yes;
}

/** The Lot a row names, or the row waits for it. Lots start from the cooker log (file 17), never from a later step. */
async function lotOrWait(ctx: ProductionCtx, code: string) {
  if (!(await known(ctx, `lot:${code}`, () => ctx.tx.factoryLot.findFirst({ where: { code, batch: { warehouse: ctx.site } }, select: { code: true } })))) {
    throw new Waiting("lot", code);
  }
}

/** A source bin in a production run here, or the row waits for the warehouse to send it. */
async function binOrWait(ctx: ProductionCtx, bin: string) {
  if (!(await known(ctx, `bin:${bin}`, () => ctx.tx.productionBatchBin.findFirst({ where: { binCode: bin, batch: { warehouse: ctx.site } }, select: { binCode: true } })))) {
    throw new Waiting("bin", bin);
  }
}

/** A row the file got wrong in a way the rules never see (a cell, a missing link): reported like a rule's refusal. */
const refuse = (message: string): never => { throw new ValidationError(message); };

export const upper = (v: string | null) => (v ?? "").trim().toUpperCase();
const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim() === (b ?? "").trim();
const label = (tab: Tab, key: string) => tab.fields.find((f) => f.key === key)?.label ?? key;

/** The labels of the given columns whose file value differs from the saved one (only columns the file has). */
function differs(tab: Tab, cells: Cells, saved: Record<string, string | null | undefined>, eq = same): string[] {
  return Object.keys(saved).filter((k) => cells.has(k) && !eq(cells.get(k), saved[k])).map((k) => label(tab, k));
}
const savedNote = (what: string, cols: string[], how: string) =>
  `${what} is already saved, and the file can't change it (it differs in ${cols.join(", ")}). ${how}`;

/** RCN Receipt ID, or BTM No (and Source Bin, when given) → the one load it names at this site. */
async function loadOf(ctx: ProductionCtx, cells: Cells) {
  const id = upper(cells.get("receiptId") ?? null);
  const btm = (cells.get("btmNo") ?? "").trim();
  const bin = upper(cells.get("binCode") ?? null);
  if (id) {
    const load = await ctx.tx.rcnReceipt.findFirst({ where: { id, batch: { warehouse: ctx.site } }, select: { id: true, btmNo: true, finalisedAt: true } });
    if (!load) return refuse(`RCN Receipt ${id} doesn't exist at ${ctx.site}.`);
    if (btm && upper(btm) !== upper(load.btmNo)) refuse(`${id} is BTM ${load.btmNo}, not BTM ${btm}.`);
    return load;
  }
  if (!btm) return refuse("Give the RCN Receipt ID or the BTM No of the load.");
  const from = bin ? ` from ${bin}` : "";
  const loads = await ctx.tx.rcnReceipt.findMany({
    where: { btmNo: { equals: btm, mode: "insensitive" }, ...(bin ? { binCode: bin } : {}), batch: { warehouse: ctx.site } },
    select: { id: true, btmNo: true, finalisedAt: true }, orderBy: { id: "asc" },
  });
  if (loads.length === 0) throw new Waiting("load", `BTM ${btm}${from}`);
  // One BTM can come from several bins (BTM 122 from three), and the client's file has real repeats (BTM 120 twice
  // from BIN-03B), so a BTM alone may not be enough.
  if (loads.length > 1) refuse(`BTM ${btm}${from} is on ${loads.length} loads (${loads.map((l) => l.id).join(", ")}). Give the RCN Receipt ID${bin ? "" : " or the Source Bin"} instead.`);
  return loads[0]!;
}

// ── One processor per tab: what a new row does, and what an existing one may and may not do ─────────

/** The production run a row names (by its ID or its name), as its ID; the text itself when no run has it. */
async function runCodeOf(ctx: ProductionCtx, written: string | null | undefined): Promise<string | null> {
  const ref = upper(written ?? null);
  if (!ref) return null;
  const run = await ctx.tx.productionBatch.findFirst({ where: runWhere(ctx.site, ref), select: { code: true } });
  return run?.code ?? ref;
}

/**
 * The register's row: a load by its BTM No and Source Bin, with no ID (the IDs live in the app, team decision Nov 2026).
 * A load already saved with them is that load — the tally sheet (the first tab) makes its loads, a person may well fill
 * both tabs in, and an export comes back with every load on it. A genuine second load of the same BTM and bin (the
 * register's BTM 120) is recorded on screen, where the doc makes it a warning rather than a refusal.
 */
async function receiptRow(ctx: ProductionCtx, cells: Cells, warn: (m: string) => void): Promise<Outcome> {
  const input = { date: cells.get("date") ?? undefined, cropYear: cells.get("cropYear") ?? undefined, btmNo: cells.get("btmNo") ?? undefined, binCode: cells.get("binCode") ?? undefined };
  const others = await ctx.tx.rcnReceipt.findMany({ where: { batch: { warehouse: ctx.site } }, select: { id: true, btmNo: true, binCode: true, date: true, cropYear: true } });
  const saved = sameBtmAndBin(others, (input.btmNo ?? "").trim(), upper(input.binCode ?? null));
  if (saved.length) {
    // A saved load's date isn't changed from the file; a different one is said, not silently dropped.
    const off = saved.filter((r) => input.date && r.date !== input.date.trim());
    if (off.length === saved.length) warn(`BTM ${input.btmNo} from ${upper(input.binCode ?? null)} is already ${saved.map((r) => `${r.id}, dated ${r.date}`).join("; ")}: the file's date ${input.date} isn't used.`);
    // The register is where a crop year comes from for a load the tally sheet made: it fills the gap, as the screen does.
    const year = (input.cropYear ?? "").trim();
    if (year && saved.length === 1 && saved[0]!.cropYear !== year) {
      if (saved[0]!.cropYear) warn(`${saved[0]!.id} has crop year ${saved[0]!.cropYear}; the file's ${year} isn't used. Change it on the load's page.`);
      else { await setRcnCropYearIn(ctx.tx, ctx.site, saved[0]!.id, year); return "changed"; }
    }
    return "unchanged";
  }
  if (input.binCode) await binOrWait(ctx, upper(input.binCode));
  await createRcnReceiptIn(ctx.tx, ctx.site, ctx.actor.id, input);
  return "created";
}

const GRAM_KEYS = CUT_TEST_GRAMS.map(([key]) => key);
/** The file says OK or Hold (the screen's "Fail" is accepted too); anything else goes to the rule's own check. */
const decisionOf = (v: string | null) => {
  const d = (v ?? "").trim().toLowerCase();
  return d === "ok" ? "ok" : d === "hold" || d === "fail" ? "hold" : d;
};

async function checkRow(ctx: ProductionCtx, tab: Tab, cells: Cells): Promise<Outcome> {
  const raw = (cells.get("id") ?? "").trim();
  if (raw) {
    const id = Number(raw);
    const saved = Number.isInteger(id) ? await ctx.tx.rcnMoistureCheck.findFirst({ where: { id, rcnReceipt: { batch: { warehouse: ctx.site } } } }) : null;
    if (!saved) refuse(`Moisture check ${raw} doesn't exist at ${ctx.site}. Leave the Check ID blank to add a new check.`);
    if (cells.get("receiptId") || cells.get("btmNo")) {
      const load = await loadOf(ctx, cells);
      if (load.id !== saved!.rcnReceiptId) refuse(`Check ${raw} is for ${saved!.rcnReceiptId}, not ${load.id}.`);
    }
    const off = [
      ...differs(tab, cells, { moisture: saved!.moisture, nutCount: saved!.nutCount, sampleG: saved!.sampleG, ...Object.fromEntries(GRAM_KEYS.map((k) => [k, saved![k]])) }),
      ...differs(tab, cells, { decision: saved!.decision }, (a, b) => decisionOf(a ?? null) === b),
    ];
    if (off.length) refuse(savedNote(`Check ${raw}`, off, "A saved check isn't edited: add a re-check as a new row."));
    return "unchanged";
  }
  const load = await loadOf(ctx, cells);
  const input: MoistureCheckInput = {
    moisture: cells.get("moisture") ?? undefined, nutCount: cells.get("nutCount") ?? undefined, sampleG: cells.get("sampleG") ?? undefined,
    decision: decisionOf(cells.get("decision") ?? null) as MoistureCheckInput["decision"],
    ...Object.fromEntries(GRAM_KEYS.map((k) => [k, cells.get(k) ?? undefined])),
  };
  // The same check of the same load again is the file uploaded twice, as the other tabs read their twins; a real
  // re-check after drying has its own readings.
  const twins = await ctx.tx.rcnMoistureCheck.findMany({ where: { rcnReceiptId: load.id, status: { not: "rejected" } } });
  const keys = ["moisture", "nutCount", "sampleG", ...GRAM_KEYS] as const;
  if (twins.some((c) => c.decision === input.decision && keys.every((k) => sameNumber(cells.get(k), c[k])))) return "unchanged";
  // An upload needs no approval (team, 18 Nov 2026): only Admin and the Production Incharge upload, so the check counts as saved.
  await submitMoistureCheckIn(ctx.tx, ctx.site, ctx.actor, load.id, input, { approved: true });
  return "created";
}

// ── The tally sheet: one row per pallet, one load per BTM and Source BIN ─────────────────────────────

/**
 * The client's tally sheet holds a whole load's weighing on its pallet rows: each row's gross and bags, the empty
 * pallets' weighings scattered over some rows, dust and voids on one. So its rows are read a load at a time: every row of
 * one BTM from one Source BIN is one load, made when the app doesn't have it yet. The register's one-row-per-load view is
 * then the RCN Receipts tab of the export, worked out, never typed.
 *
 * The tab carries none of the app's IDs (no Pallet ID, no RCN Receipt ID): it is the client's sheet as they know it, and
 * the IDs live in the app (team decision, Nov 2026). So a pallet is never corrected from the file — that is done on the
 * load's screen — and a file's rows for a load already weighed must be that same weighing.
 */
type TallyRow = { rowNumber: number; cells: Cells };
type Tally = { rows: TallyRow[]; btm: string; bin: string };

const filled = (cells: Cells, key: string) => (cells.get(key) ?? "").trim() !== "";
const palletOf = (cells: Cells) => ({ grossKg: cells.get("grossKg") ?? undefined, bags: cells.get("bags") ?? undefined, bagsKg: cells.get("bagsKg") ?? undefined, factoryBin: cells.get("factoryBin") ?? undefined });
const isPalletRow = (cells: Cells) => ["grossKg", "bags"].some((k) => filled(cells, k));
const kgWord = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** The load the rows are for; made from their first row when the app doesn't have it yet. */
async function tallyLoad(ctx: ProductionCtx, t: Tally, warn: (row: number, m: string) => void): Promise<{ id: string; isNew: boolean }> {
  const loads = await ctx.tx.rcnReceipt.findMany({
    where: { btmNo: { equals: t.btm, mode: "insensitive" }, binCode: t.bin, batch: { warehouse: ctx.site } }, select: { id: true, date: true }, orderBy: { id: "asc" },
  });
  // The client's own register has a real repeat (BTM 120 twice from BIN-03B). With no ID in the sheet, the file can't say
  // which of the two loads its rows are for: they are entered on that load's screen instead.
  if (loads.length > 1) refuse(`BTM ${t.btm} from ${t.bin} is on ${loads.length} loads (${loads.map((l) => l.id).join(", ")}), so the file can't tell which one these rows are for. Enter them on that load's screen.`);
  const dates = [...new Set(t.rows.map((r) => (r.cells.get("date") ?? "").trim()).filter(Boolean))];
  const loadDate = loads[0]?.date ?? dates[0];
  const others = dates.filter((d) => d !== loadDate);
  if (others.length) warn(t.rows[0]!.rowNumber, `BTM ${t.btm} from ${t.bin} has rows dated ${others.join(", ")}; the load is dated ${loadDate}.`);
  if (loads[0]) return { id: loads[0].id, isNew: false };
  await binOrWait(ctx, t.bin);
  const row = await createRcnReceiptIn(ctx.tx, ctx.site, ctx.actor.id, { date: dates[0], btmNo: (t.rows[0]!.cells.get("btmNo") ?? "").trim(), binCode: t.bin });
  return { id: row.id, isNew: true };
}

/** A row's Dust (or Voids): as typed when one row has it, their sum when several do (the sheet's own SUMIF). */
function combined(rows: TallyRow[], key: string): string | undefined {
  const xs = rows.map((r) => (r.cells.get(key) ?? "").trim()).filter(Boolean);
  if (xs.length <= 1) return xs[0];
  const ns = xs.map(Number);
  // Not all numbers: handed to the rule as written, whose own check then names the problem.
  if (ns.some((n) => !Number.isFinite(n))) return xs.join(" + ");
  return String(Math.round(ns.reduce((a, b) => a + b, 0) * 100) / 100);
}

/** One load's rows: the load, its pallets, then its final weight. Problems are the rows' own; a load-wide one is its first row's. */
async function tallyOne(ctx: ProductionCtx, tab: Tab, t: Tally, result: TabResult, details: string[], sample: (row: number, key: string, changes: Change[]) => void) {
  const first = t.rows[0]!.rowNumber;
  const warn = (row: number, message: string) => result.warnings.push({ row, message, severity: "warning" });
  const fail = (row: number, e: unknown) => {
    if (e instanceof ValidationError) result.errors.push({ row, message: e.message });
    else throw e;
  };
  let load: { id: string; isNew: boolean };
  try { load = await tallyLoad(ctx, t, warn); } catch (e) {
    if (e instanceof Waiting) return addWaiting(result, e.kind, e.item, t.rows.length);
    return fail(first, e);
  }
  const name = `BTM ${t.btm} from ${t.bin}`;

  const adds = t.rows.filter((r) => isPalletRow(r.cells));
  const saved = (await receiptAt(ctx.tx, ctx.site, load.id)).pallets;
  let wrote = load.isNew;
  if (adds.length && saved.length) {
    // A tally sheet uploaded again (or the export uploaded back): the same pallets are the same weighing, never a second.
    const same = saved.length === adds.length && adds.every((r, i) => {
      const p = saved[i]!;
      // The bags' weight as the pallet counts it, typed or the sheet's formula: an export uploaded back is the same weighing.
      const bagsKg = palletBagsKg({ bags: r.cells.get("bags") ?? "", bagsKg: r.cells.get("bagsKg") ?? null });
      return sameNumber(r.cells.get("grossKg"), p.grossKg) && sameNumber(r.cells.get("bags"), p.bags) && sameNumber(String(bagsKg), String(palletBagsKg(p)))
        && upper(r.cells.get("factoryBin") ?? null) === upper(p.factoryBin);
    });
    if (!same) return fail(first, new ValidationError(`${name} already has ${saved.length} pallet${saved.length === 1 ? "" : "s"} weighed (${load.id}), and these ${adds.length} rows don't match them. To correct a pallet, change it on ${load.id}'s screen.`));
    result.unchanged += adds.length;
  } else if (adds.length) {
    // Each pallet through the screen's own check first, so a problem names its row; then the load's pallets in one write.
    let ok = true;
    for (const r of adds) {
      const problem = palletError(palletOf(r.cells));
      if (problem) { ok = false; result.errors.push({ row: r.rowNumber, message: problem }); }
    }
    if (!ok) return;
    try { await addPalletsIn(ctx.tx, ctx.site, ctx.actor, load.id, adds.map((r) => palletOf(r.cells)), { fromUpload: true }); } catch (e) { return fail(adds[0]!.rowNumber, e); }
    result.created += adds.length;
    wrote = true;
  }

  // The final weight: the empty pallets' weighings wherever they sit, dust and voids from whichever row has them.
  const stacks = t.rows.flatMap((r) => splitList(r.cells.get("palletKg") ?? null));
  const dustKg = combined(t.rows, "dustKg");
  const voidsKg = combined(t.rows, "voidsKg");
  if (stacks.length || dustKg || voidsKg) {
    try {
      const now = await receiptAt(ctx.tx, ctx.site, load.id);
      const sameFinal = now.finalisedAt !== null && stacks.length === now.emptyPallets.length
        && stacks.every((w, i) => sameNumber(w, now.emptyPallets[i]!.weightKg)) && sameNumber(dustKg, now.dustKg) && sameNumber(voidsKg, now.voidsKg);
      if (!sameFinal) {
        // Saved again, a final weight replaces the one before, as on screen ("both stay correctable").
        if (now.finalisedAt) sample(first, `${load.id} final weight`, [{ column: "Pallet Weight / Dust / Voids", from: [now.emptyPallets.map((s) => s.weightKg).join(" / "), now.dustKg ?? "", now.voidsKg ?? ""].join(" · "), to: [stacks.join(" / "), dustKg ?? "", voidsKg ?? ""].join(" · ") }]);
        await saveFinalWeightIn(ctx.tx, ctx.site, ctx.actor, load.id, { emptyPallets: stacks.map((weightKg) => ({ weightKg })), dustKg, voidsKg }, { fromUpload: true });
        if (!wrote) result.changed++;
        wrote = true;
      }
    } catch (e) { return fail(first, e); }
  }

  // What the load comes to, as the tally's own totals box says it, so the preview can be read against the paper.
  if (wrote) {
    const view = toView(await receiptAt(ctx.tx, ctx.site, load.id));
    const w = weighingTotals(view.pallets, view.finalWeight ?? undefined);
    const net = view.finalWeight ? ` · net ${kgWord(w.netKg)} kg · to silos ${kgWord(w.toSilosKg)} kg` : " · no pallet weight yet";
    details.push(`${result.name}: ${name}${load.isNew ? " (new load)" : ` (${load.id})`} · ${w.pallets} pallets · ${kgWord(w.bags)} bags · gross ${kgWord(w.grossKg)} kg${net}.`);
  }
}

async function tallyTab(ctx: ProductionCtx, tab: Tab, rows: { rowNumber: number; cells: Cells; bad: RowError[] }[], result: TabResult, details: string[]) {
  const sample = (row: number, key: string, changes: Change[]) => { if (result.samples.length < SAMPLE_LIMIT) result.samples.push({ row, key, changes }); };
  const loads = new Map<string, Tally>();
  let skipped = 0;
  for (const { rowNumber, cells, bad } of rows) {
    if (bad.length) { result.errors.push(...bad); continue; }
    // The client's sheet runs its formulas down thousands of empty rows and ends on a totals row (=SUBTOTAL): none has
    // a BTM, bin or date of its own.
    if (!["btmNo", "binCode", "date"].some((k) => filled(cells, k))) { skipped++; continue; }
    const [btm, bin] = [upper(cells.get("btmNo") ?? null), upper(cells.get("binCode") ?? null)];
    if (!btm || !bin) { result.errors.push({ row: rowNumber, message: btm ? "Give the Source BIN the pallet came from." : "Give the BTM No of the pallet's load." }); continue; }
    const key = `${btm}|${bin}`;
    const t = loads.get(key) ?? { rows: [], btm, bin };
    t.rows.push({ rowNumber, cells });
    loads.set(key, t);
  }
  if (skipped) details.push(`${result.name}: ${skipped} empty row${skipped === 1 ? "" : "s"} skipped (no BTM, bin or date: the sheet's empty formula rows or its total).`);
  for (const t of loads.values()) await tallyOne(ctx, tab, t, result, details, sample);
}

// ── Phase 2: Calibration ─────────────────────────────────────────────────────────────────────────

/** Kg or grams compare as numbers: Excel hands 2335 back for a cell the screen saved as "2335.0". */
export const sameNumber = (a: string | null | undefined, b: string | null | undefined) => {
  const [x, y] = [(a ?? "").trim(), (b ?? "").trim()];
  return x === y || (x !== "" && y !== "" && Number(x) === Number(y));
};
const sizesOfFile = (cells: Cells) => Object.fromEntries(SILO_SIZES.flatMap((s) => {
  const v = cells.get(runKgKey(s.key));
  return v ? [[s.key, v]] : [];
})) as Partial<Record<(typeof SILO_SIZES)[number]["key"], string>>;
const sameSizes = (a: Record<string, string | undefined>, b: Record<string, string | undefined>) => SILO_SIZES.every((s) => sameNumber(a[s.key], b[s.key]));

const siloDecisionOf = (v: string | null) => {
  const d = (v ?? "").trim().toLowerCase();
  return d === "no" ? "fail" : d;
};
const gramsOfFile = (cells: Cells): SizingGrams => Object.fromEntries(SIZING_GRADES.flatMap((g) => {
  const v = cells.get(gramKey(g));
  return v ? [[g, v]] : [];
}));
const savedGrams = (c: Record<string, unknown>): SizingGrams => Object.fromEntries(SIZING_GRADES.flatMap((g) => {
  const v = c[g === "under" ? "gUnder" : `g${g}`];
  return typeof v === "string" ? [[g, v]] : [];
}));
const sameGrams = (a: SizingGrams, b: SizingGrams) => SIZING_GRADES.every((g) => sameNumber(a[g], b[g]));

async function siloCheckRow(ctx: ProductionCtx, cells: Cells): Promise<Outcome> {
  const raw = (cells.get("id") ?? "").trim();
  const point = samplingPointFromWord(cells.get("point"));
  const grams = gramsOfFile(cells);
  const decision = siloDecisionOf(cells.get("decision") ?? null);
  if (raw) {
    const id = Number(raw);
    const saved = Number.isInteger(id) ? await ctx.tx.sizingCheck.findFirst({ where: { id, batch: { warehouse: ctx.site } } }) : null;
    if (!saved) return refuse(`Silo check ${raw} doesn't exist at ${ctx.site}. Leave the Check ID blank to add a new check.`);
    const unchanged = same(cells.get("date"), saved.date) && point === saved.point && sameGrams(grams, savedGrams(saved)) && decision === saved.decision;
    if (!unchanged) refuse(`Silo check ${raw} is already saved, and the file can't change it. A saved check isn't edited: add a new check as a new row.`);
    return "unchanged";
  }
  // The client's file 24 names no run, only the warehouse bin the nuts came from: the run is the one that bin is in.
  let batchCode = upper(cells.get("batchCode") ?? null);
  const bin = upper(cells.get("binCode") ?? null);
  if (!batchCode && bin) {
    await binOrWait(ctx, bin);
    batchCode = (await ctx.tx.productionBatchBin.findFirst({ where: { binCode: bin, batch: { warehouse: ctx.site } }, select: { batchCode: true } }))!.batchCode;
  }
  const date = (cells.get("date") ?? "").trim();
  if (point) {
    // A row naming no run matches no saved check; submitting it then says the run is missing.
    const runCode = (await runCodeOf(ctx, batchCode)) ?? "";
    const twins = await ctx.tx.sizingCheck.findMany({ where: { batchCode: runCode, date, point, decision, batch: { warehouse: ctx.site } } });
    if (twins.some((c) => sameGrams(grams, savedGrams(c)))) return "unchanged";
  }
  // As on screen: an Incharge's or Admin's check is approved as it is saved (they are the only ones who upload).
  await submitSizingCheckIn(ctx.tx, ctx.site, ctx.actor, {
    batchCode, date, point: point ?? undefined, binCode: cells.get("binCode") ?? undefined, nutCount: cells.get("nutCount") ?? undefined,
    sampleG: cells.get("sampleG") ?? undefined, grams, decision,
  });
  return "created";
}

async function siloMoveRow(ctx: ProductionCtx, cells: Cells): Promise<Outcome> {
  const raw = (cells.get("id") ?? "").trim();
  const from = siloFromWord(cells.get("fromSize"));
  const to = siloFromWord(cells.get("toSize"));
  const kg = (cells.get("kg") ?? "").trim();
  const date = (cells.get("date") ?? "").trim();
  if (raw) {
    const id = Number(raw);
    const saved = Number.isInteger(id) ? await ctx.tx.manualCalibration.findFirst({ where: { id, sizingCheck: { batch: { warehouse: ctx.site } } } }) : null;
    if (!saved) return refuse(`Silo move ${raw} doesn't exist at ${ctx.site}. Leave the Move ID blank to add a new move.`);
    if (!(same(date, saved.date) && from === saved.fromSize && to === saved.toSize && sameNumber(kg, saved.kg))) refuse(`Silo move ${raw} is already saved, and the file can't change it.`);
    return "unchanged";
  }
  if (!from) return refuse("From Silo must be one of A++, A+, A, AB, B, BC, C, D or DE.");
  // The check that decides the silo now, as on screen: nuts move only because of it, and a silo that has since passed needs no move.
  const standing = await ctx.tx.sizingCheck.findFirst({ where: { point: from, status: "approved", batch: { warehouse: ctx.site } }, orderBy: { id: "desc" } });
  if (!standing || standing.decision !== "fail") return refuse(`Silo ${siloLabel(from)} has no failed check to act on. Add its failed check on the Silo Checks tab first.`);
  const twin = await ctx.tx.manualCalibration.findMany({ where: { sizingCheckId: standing.id, date, toSize: to ?? "" } });
  if (twin.some((m) => sameNumber(m.kg, kg))) return "unchanged";
  await addManualCalibrationIn(ctx.tx, ctx.site, ctx.actor.id, standing.id, { date, fromSize: from, toSize: to ?? undefined, kg });
  return "created";
}

// ── Phases 3–4: Lots, by-products and the boiler ─────────────────────────────────────────────────

async function cookingRow(ctx: ProductionCtx, cells: Cells): Promise<Outcome> {
  const raw = (cells.get("id") ?? "").trim();
  const sizes = sizesOfFile(cells);
  const date = (cells.get("date") ?? "").trim();
  if (raw) {
    const id = Number(raw);
    const saved = Number.isInteger(id) ? await ctx.tx.lotCookRun.findFirst({ where: { id, lot: { batch: { warehouse: ctx.site } } } }) : null;
    if (!saved) return refuse(`Cooking row ${raw} doesn't exist at ${ctx.site}. Leave the Cooking ID blank to add a new row.`);
    if (!same(date, saved.date) || !sameSizes(sizes, runSizes(saved)) || !same(cells.get("adjustedKg") ?? null, saved.adjustedKg)) refuse(`Cooking row ${raw} is already saved, and the file can't change it. Remove it on the batch page and add it again.`);
    return "unchanged";
  }
  const code = upper(cells.get("lotCode") ?? null);
  // The client's file 6 names no run: it is worked out from the cooker log (file 17), where a Lot starts, and a Lot with
  // cooker loads takes its kg from them, so its file 6 row adds nothing (cookerLogFile.ts). Our own download names the
  // run (Batch Name), and its row still starts the Lot.
  if (code && !filled(cells, "batchCode")) {
    await lotOrWait(ctx, code);
    if (await ctx.tx.lotEntry.count({ where: { lotCode: code, kind: "cooker_log" } })) return "unchanged";
  }
  const twins = code ? await ctx.tx.lotCookRun.findMany({ where: { lotCode: code, date, lot: { batch: { warehouse: ctx.site } } } }) : [];
  if (twins.some((r) => sameSizes(sizes, runSizes(r)) && same(cells.get("adjustedKg") ?? null, r.adjustedKg))) return "unchanged";
  await cookLotIn(ctx.tx, ctx.site, ctx.actor.id, { batchCode: cells.get("batchCode") ?? undefined, code, date, sizes, adjustedKg: cells.get("adjustedKg") ?? undefined, factoryBin: cells.get("factoryBin") ?? undefined });
  return "created";
}

async function coolingRow(ctx: ProductionCtx, cells: Cells): Promise<Outcome> {
  const code = upper(cells.get("lotCode") ?? null);
  if (!code) return refuse("Give the Lot No.");
  await lotOrWait(ctx, code);
  const lot = (await ctx.tx.factoryLot.findFirst({ where: { code, batch: { warehouse: ctx.site } } }))!;
  const [date, time, silo] = [(cells.get("date") ?? "").trim(), (cells.get("time") ?? "").trim(), (cells.get("silo") ?? "").trim()];
  if (lot.coolingAt === `${date}T${time}` && (lot.coolingSilo ?? "") === silo) return "unchanged";
  await moveToCoolingIn(ctx.tx, ctx.site, code, { silo, date, time });
  return lot.coolingAt ? "changed" : "created";
}

/** OK and the kind's other answer; the screen's words are accepted too. Anything else goes to the rule's own check. */
const entryDecisionOf = (kind: EntryKind, v: string | null) => {
  const d = (v ?? "").trim().toLowerCase();
  const no = ENTRY_DEFS[kind].decision?.noValue;
  return d === "ok" ? "ok" : no && ["no", "wait", "fail"].includes(d) ? no : d;
};

async function entryRow(ctx: ProductionCtx, kind: EntryKind, cells: Cells): Promise<Outcome> {
  const def = ENTRY_DEFS[kind];
  const raw = (cells.get("id") ?? "").trim();
  const date = (cells.get("date") ?? "").trim();
  const values = normalizeEntryValues(kind, Object.fromEntries(def.fields.map((f) => [f.key, cells.get(`v_${f.key}`) ?? undefined])));
  const decision = def.decision ? entryDecisionOf(kind, cells.get("decision") ?? null) : undefined;
  const sameEntry = (e: { date: string; values: unknown; decision: string | null }) =>
    same(date, e.date) && (e.decision ?? undefined) === decision && def.fields.every((f) => sameNumber(values[f.key], (e.values as Record<string, string>)[f.key]));
  if (raw) {
    const id = Number(raw);
    const saved = Number.isInteger(id) ? await ctx.tx.lotEntry.findFirst({ where: { id, kind, lot: { batch: { warehouse: ctx.site } } } }) : null;
    if (!saved) return refuse(`${def.title} ${raw} doesn't exist at ${ctx.site}. Leave the Entry ID blank to add a new one.`);
    if (!sameEntry(saved)) refuse(`${def.title} ${raw} is already saved, and the file can't change it.`);
    return "unchanged";
  }
  const code = upper(cells.get("lotCode") ?? null);
  if (!code) return refuse("Give the Lot No.");
  await lotOrWait(ctx, code);
  const twins = await ctx.tx.lotEntry.findMany({ where: { lotCode: code, kind, date, lot: { batch: { warehouse: ctx.site } } } });
  if (twins.some(sameEntry)) return "unchanged";
  await addLotEntryIn(ctx.tx, ctx.site, ctx.actor, code, { kind, date, values, decision });
  return "created";
}

async function shellingDayRow(ctx: ProductionCtx, cells: Cells): Promise<Outcome> {
  const raw = (cells.get("id") ?? "").trim();
  const date = (cells.get("date") ?? "").trim();
  const input = (cells.get("inputKg") ?? "").trim();
  const kg = Object.fromEntries(SHELLING_KG_FIELDS.map(([k]) => [k, cells.get(k) ?? undefined]));
  // A day saved with no shell dust has 1.5 % of its input (the sheet's formula): the export writes that figure, and it
  // comes back as the same day.
  // A file without the column says nothing about it.
  const savedKg = (d: { inputKg: string } & Record<string, unknown>, k: string) =>
    k === "shellDustKg" && !d[k] && cells.has(k) ? shellDustWorkedOut(d.inputKg) : (d[k] as string | null);
  const sameDay = (d: { date: string; inputKg: string } & Record<string, unknown>) =>
    same(date, d.date) && sameNumber(input, d.inputKg) && SHELLING_KG_FIELDS.every(([k]) => sameNumber(kg[k], savedKg(d, k) === null ? null : String(savedKg(d, k))));
  if (raw) {
    const id = Number(raw);
    const saved = Number.isInteger(id) ? await ctx.tx.shellingDay.findFirst({ where: { id, lot: { batch: { warehouse: ctx.site } } } }) : null;
    if (!saved) return refuse(`Day record ${raw} doesn't exist at ${ctx.site}. Leave the Day ID blank to add a new one.`);
    if (!sameDay(saved)) refuse(`Day record ${raw} is already saved, and the file can't change it. Remove it on the batch page and add it again.`);
    return "unchanged";
  }
  const code = upper(cells.get("lotCode") ?? null);
  if (!code) return refuse("Give the Lot No.");
  await lotOrWait(ctx, code);
  const twins = await ctx.tx.shellingDay.findMany({ where: { lotCode: code, date, lot: { batch: { warehouse: ctx.site } } } });
  if (twins.some(sameDay)) return "unchanged";
  await addShellingDayIn(ctx.tx, ctx.site, ctx.actor.id, code, { date, inputKg: input, ...kg });
  return "created";
}

async function boilerRow(ctx: ProductionCtx, cells: Cells): Promise<Outcome> {
  const raw = (cells.get("id") ?? "").trim();
  const [date, shellKg, runningHours] = [(cells.get("date") ?? "").trim(), (cells.get("shellKg") ?? "").trim(), (cells.get("runningHours") ?? "").trim()];
  const sameReading = (b: { date: string; shellKg: string; runningHours: string | null }) => same(date, b.date) && sameNumber(shellKg, b.shellKg) && sameNumber(runningHours, b.runningHours);
  if (raw) {
    const id = Number(raw);
    const saved = Number.isInteger(id) ? await ctx.tx.boilerReading.findFirst({ where: { id, warehouse: ctx.site } }) : null;
    if (!saved) return refuse(`Boiler reading ${raw} doesn't exist at ${ctx.site}. Leave the Reading ID blank to add a new one.`);
    if (!sameReading(saved)) refuse(`Boiler reading ${raw} is already saved, and the file can't change it.`);
    return "unchanged";
  }
  const twins = await ctx.tx.boilerReading.findMany({ where: { warehouse: ctx.site, date } });
  if (twins.some(sameReading)) return "unchanged";
  await addBoilerReadingIn(ctx.tx, ctx.site, ctx.actor.id, { date, shellKg, runningHours });
  return "created";
}

/** File 12's row: its Sampling Point says which side of the colour sorter, and so which check it is. */
async function sorterRow(ctx: ProductionCtx, cells: Cells): Promise<Outcome> {
  const word = (cells.get("point") ?? "").trim().toLowerCase();
  const point = SORTER_POINTS.find((p) => p.word.toLowerCase() === word);
  if (!point) {
    return refuse(word.includes("borma")
      ? `"${cells.get("point")}" is a Borma sample; Borma isn't in the app yet.`
      : `Sampling Point must be ${SORTER_POINTS.map((p) => p.word).join(" or ")}.`);
  }
  return entryRow(ctx, point.kind, cells);
}

/** The file fills a truck in as it moves through the gate, as the screen does, until both weights and the vendor close it. */
async function truckRow(ctx: ProductionCtx, tab: Tab, cells: Cells, sample: (key: string, changes: Change[]) => void): Promise<Outcome> {
  const raw = (cells.get("id") ?? "").trim();
  const text = (k: string) => (cells.get(k) ?? "").trim();
  // File 16 is all shell; in file 15 the Category says which waste.
  const stream = tab.id === "shellTrucks" ? "shell" : streamFromCategory(cells.get("category"));
  if (!stream) {
    return refuse(text("category")
      ? `"${text("category")}" isn't a waste the app follows. Category must be ${WASTE_CATEGORIES.map((c) => c.word).join(", ")}.`
      : `Give the Category: ${WASTE_CATEGORIES.map((c) => c.word).join(", ")}.`);
  }
  const input = {
    stream, date: text("date"), truckNo: text("truckNo"), driver: text("driver"), documentsChecked: text("documentsChecked").toLowerCase() === "yes",
    tareKg: text("tareKg"), grossKg: text("grossKg"), slipNo: text("slipNo"), buyer: text("buyer"), category: text("category"), price: text("price"),
  };
  if (!raw) {
    const twins = await ctx.tx.truckMovement.findMany({ where: { warehouse: ctx.site, date: input.date, truckNo: input.truckNo, stream: input.stream ?? "" } });
    if (twins.some((t) => same(t.slipNo, input.slipNo) && sameNumber(t.tareKg, input.tareKg) && sameNumber(t.grossKg, input.grossKg))) return "unchanged";
    await addTruckIn(ctx.tx, ctx.site, ctx.actor.id, input);
    return "created";
  }
  const id = Number(raw);
  const saved = Number.isInteger(id) ? await ctx.tx.truckMovement.findFirst({ where: { id, warehouse: ctx.site } }) : null;
  if (!saved) return refuse(`Truck ${raw} doesn't exist at ${ctx.site}. Leave the Truck ID blank to add a new truck.`);
  const now: Record<string, string> = { date: saved.date, truckNo: saved.truckNo, driver: saved.driver ?? "", slipNo: saved.slipNo ?? "", tareKg: saved.tareKg ?? "", grossKg: saved.grossKg ?? "", buyer: saved.buyer ?? "", category: tab.id === "wasteTrucks" ? truckCategory(saved.stream as Stream, saved.category) : saved.category ?? "", price: saved.price ?? "", documentsChecked: saved.documentsChecked ? "Yes" : "No" };
  const changes = Object.keys(now).filter((k) => cells.has(k) && !sameNumber(text(k), now[k])).map((k) => ({ column: label(tab, k), from: now[k]!, to: text(k) }));
  if (!changes.length && input.stream === saved.stream) return "unchanged";
  // A column this tab doesn't have (file 16 has no Category) keeps what is saved, never blanked by its absence.
  const kept = { driver: saved.driver ?? "", slipNo: saved.slipNo ?? "", buyer: saved.buyer ?? "", category: saved.category ?? "", price: saved.price ?? "", documentsChecked: saved.documentsChecked };
  await updateTruckIn(ctx.tx, ctx.site, id, { ...input, ...Object.fromEntries(Object.entries(kept).filter(([k]) => !cells.has(k))) });
  sample(`Truck ${raw}`, changes);
  return "changed";
}

// ── The file → tabs → rows ───────────────────────────────────────────────────────────────────────

/**
 * The uploaded sheet's headers → the tab's keys, by the column's word or one of its older ones. Our own derived columns
 * are skipped quietly; strangers are reported.
 */
export function cellsOf(tab: Tab, sheet: ParsedSheet, notices: string[]) {
  const byLabel = new Map(tab.fields.flatMap((f) => [f.label, ...(f.aliases ?? [])].map((w) => [tabHeader(w), f] as const)));
  const timeKeys = new Set(tab.fields.filter((f) => f.time).map((f) => f.key));
  const unknown = sheet.headers.filter((h) => !byLabel.has(tabHeader(h)));
  if (unknown.length) notices.push(`${tab.title}: column${unknown.length > 1 ? "s" : ""} ${unknown.map((u) => `"${u}"`).join(", ")} not used.`);
  const columns = sheet.headers.flatMap((h) => {
    const f = byLabel.get(tabHeader(h));
    return f && !f.derived ? [[h, f.key] as const] : [];
  });
  return {
    keys: new Set(columns.map(([, k]) => k)),
    rows: sheet.rows.map((r) => {
      const cells: Cells = new Map();
      const bad: RowError[] = [];
      for (const [h, key] of columns) {
        const cell = r.cells[h];
        // An Excel time cell comes back as a date on 1899-12-30; only its clock is the value.
        if (timeKeys.has(key) && cell instanceof Date) { cells.set(key, cell.toISOString().slice(11, 16)); continue; }
        const p = parseCell(cell, "String");
        if (p.ok) cells.set(key, p.value === null ? null : String(p.value).trim() || null);
        else bad.push({ row: r.rowNumber, column: label(tab, key), message: p.error });
      }
      return { rowNumber: r.rowNumber, cells, bad };
    }),
  };
}

/**
 * Each tab's link column(s): without them a row could name no load or Lot. The app's ID column isn't among them on a
 * client file's tab: the client's own file has none, and a row identical to a saved one is still known as that record.
 */
const NEEDS: Partial<Record<Tab["id"], string[][]>> = {
  cooking: [["lotCode"]], cooling: [["lotCode"]], shellingDays: [["lotCode"]], boiler: [["date"]],
  wasteTrucks: [["truckNo"]], shellTrucks: [["truckNo"]],
  receipts: [["btmNo"], ["binCode"]], tally: [["btmNo"], ["binCode"]], checks: [["receiptId", "btmNo"]],
  siloChecks: [["batchCode", "binCode"]], siloMoves: [["id"], ["fromSize"]],
};

/**
 * The client's cooker log (file 17) in a factory-wide upload: read by its own reader (cookerLogFile.ts), which starts a
 * Lot from its first line, once per run here. A Lot no run takes (its production bin is in none of them) waits.
 */
async function cookerLogTab(ctx: ProductionCtx, sheet: ParsedSheet, result: TabResult, notices: string[], finish: boolean) {
  const runs = await ctx.tx.productionBatch.findMany({ where: { warehouse: ctx.site }, select: { code: true }, orderBy: { startDate: "asc" } });
  if (!runs.length) {
    return addWaiting(result, "run", "none yet", sheet.rows.length);
  }
  const said = new Set<string>();
  const taken = new Set<string>();
  const waiting = new Map<string, number>();
  let finished = 0;
  for (const run of runs) {
    const r = await runCookerLogFile(ctx, { sheets: new Map([[sheet.name, sheet]]), notices: [] }, run.code, { quiet: true, finish });
    result.created += r.newLoads;
    result.unchanged += r.unchangedLoads;
    finished += r.finishedLots;
    result.errors.push(...r.errors);
    result.warnings.push(...r.warnings);
    // The same sheet read once per run: what it says about the sheet itself (a totals row, a column not used) only once.
    for (const n of r.notices) if (!said.has(n)) { said.add(n); notices.push(n); }
    for (const lot of r.lots) {
      if (lot.outcome === "skipped") waiting.set(lot.code, lot.loads);
      else taken.add(lot.code);
    }
  }
  // As on a run's Cooking page (cookerLogFile.ts): a past day's Lot with every load stopped has finished cooking.
  if (finished) notices.push(`${finished} Lot${finished === 1 ? " was" : "s were"} cooked before today with every load stopped: marked Cooking finished at ${finished === 1 ? "its" : "each one's"} last load's Stop, where the 24 h in the cooling silos start.`);
  for (const [code, loads] of waiting) {
    if (taken.has(code)) continue;
    addWaiting(result, "lot", code, loads);
  }
  // Lots were made: the later tabs (shelling) look them up afresh.
  ctx.seen?.clear();
}

/**
 * notices: what the uploader should read (a retired tab, a report not needed). details: the fine print a person only
 * opens to check (sheets not read, empty rows, columns not used, what each load comes to).
 */
export async function runProductionWorkbook(ctx: ProductionCtx, wb: ParsedWorkbook): Promise<{ tabs: TabResult[]; notices: string[]; details: string[] }> {
  const notices = [...wb.notices];
  const details = [...(wb.details ?? [])];
  // Each sheet's tab, by its headings (the client's own files) or its name (our download): several files may bring the
  // same tab, read one after the other.
  const sheetsOf = new Map<TabId, ParsedSheet[]>();
  for (const s of wb.sheets.values()) {
    const own = s.name.split(" › ").at(-1)!;
    if (normalizeHeader(own) === normalizeHeader(README_TITLE)) continue;
    const retired = Object.entries(RETIRED_TABS).find(([t]) => normalizeHeader(t) === normalizeHeader(own))?.[1];
    if (retired) { notices.push(`Sheet "${s.name}" — ignored: ${retired}`); continue; }
    const tab = tabOfSheet(own, s.headers);
    if (!tab) { details.push(`Sheet "${s.name}" not read: it isn't one of the production files.`); continue; }
    sheetsOf.set(tab.id, [...(sheetsOf.get(tab.id) ?? []), s]);
  }
  if (!wb.sheets.size) notices.push("The file has no data sheets.");

  const tabs: TabResult[] = [];
  // In the order things happen, so each row finds what the rows before it created; reported in the file's tab order.
  for (const tab of RUN_ORDER.map((id) => TABS.find((t) => t.id === id)!)) {
    for (const sheet of sheetsOf.get(tab.id) ?? []) {
      const name = resultName(tab, sheet, sheetsOf.get(tab.id)!.length);
      // The other side's tab is theirs to upload: its rows are left as they are, never refused, so one file can go round.
      if (!mayUploadTab(ctx.actor.role, tab.id)) {
        notices.push(`${name}: skipped — only Admin and the Production Incharge upload this workbook.`);
        continue;
      }
      const result: TabResult = { name, rows: sheet.rows.length, created: 0, changed: 0, unchanged: 0, waiting: 0, waitingFor: new Map(), errors: [], warnings: [], samples: [] };
      tabs.push(result);
      await runTab(ctx, tab, sheet, result, details, sheetsOf.has("cooling"));
    }
  }
  const order = new Map(tabs.map((r, i) => [r, i]));
  return { tabs: tabs.sort((a, b) => order.get(a)! - order.get(b)!), notices, details };
}

/**
 * What the preview calls a sheet: the client's own file name when the sheet was recognised by its headings ("19. RCN
 * Receipts Tally Sheet", not our tab's "1. RCN Receipts"), our tab's title when it is our own download's tab.
 */
function resultName(tab: Tab, sheet: ParsedSheet, sameTab: number): string {
  const own = sheet.name.split(" › ").at(-1)!;
  const byName = [tab.title, ...(tab.aliases ?? [])].some((n) => normalizeHeader(n) === normalizeHeader(own));
  const file = tab.file?.replace(/\.xlsx$/i, "").replace(/^(\d+)\.\s*/, "$1. ");
  const base = !byName && file ? file : tab.title;
  return sameTab > 1 ? `${base} (${sheet.name})` : base;
}

async function runTab(ctx: ProductionCtx, tab: Tab, sheet: ParsedSheet, result: TabResult, details: string[], typedCooling: boolean) {
  // A file with its own cooling tab (the app's workbook) types when cooking finished; without one, file 17 says it.
  if (tab.id === "entry:cooker_log") return cookerLogTab(ctx, sheet, result, details, !typedCooling);
  const { keys, rows } = cellsOf(tab, sheet, details);
  // A Lot's small records name their Lot, or their own row.
  const needs = NEEDS[tab.id] ?? (tab.isNew ? [["id"], ["lotCode"]] : [["lotCode"]]);
  const missing = needs.find((any) => !any.some((k) => keys.has(k)));
  if (missing) {
    result.errors.push({ row: 1, column: missing.map((k) => label(tab, k)).join(" or "), message: `the "${missing.map((k) => label(tab, k)).join('" or "')}" column is missing` });
    return;
  }
  if (tab.id === "tally") return tallyTab(ctx, tab, rows, result, details);

  let blank = 0;
  for (const { rowNumber, cells, bad } of rows) {
    if (bad.length) { result.errors.push(...bad); continue; }
    // The client's sheets run their formulas down empty rows (file 2 to row 195, its S.No and a 1900 date filled in):
    // a row naming nothing its tab needs is one of those, not a record.
    if (!needs.flat().some((k) => filled(cells, k))) { blank++; continue; }
    const warn = (message: string) => result.warnings.push({ row: rowNumber, message, severity: "warning" });
    const sample = (key: string, changes: Change[]) => { if (result.samples.length < SAMPLE_LIMIT) result.samples.push({ row: rowNumber, key, changes }); };
    try {
      const outcome =
        tab.id === "receipts" ? await receiptRow(ctx, cells, warn)
        : tab.id === "checks" ? await checkRow(ctx, tab, cells)
        : tab.id === "siloChecks" ? await siloCheckRow(ctx, cells)
        : tab.id === "siloMoves" ? await siloMoveRow(ctx, cells)
        : tab.id === "cooking" ? await cookingRow(ctx, cells)
        : tab.id === "cooling" ? await coolingRow(ctx, cells)
        : tab.id === "shellingDays" ? await shellingDayRow(ctx, cells)
        : tab.id === "boiler" ? await boilerRow(ctx, cells)
        : tab.id === "wasteTrucks" || tab.id === "shellTrucks" ? await truckRow(ctx, tab, cells, sample)
        : tab.id === "sorter" ? await sorterRow(ctx, cells)
        : await entryRow(ctx, tab.id.slice("entry:".length) as EntryKind, cells);
      result[outcome]++;
    } catch (e) {
      // A row for something not in the app yet waits; a rule's refusal is the row's problem; anything else (the
      // database) stops the whole upload.
      if (e instanceof Waiting) addWaiting(result, e.kind, e.item);
      else if (e instanceof ValidationError) result.errors.push({ row: rowNumber, message: e.message });
      else throw e;
    }
  }
  if (blank) details.push(`${result.name}: ${blank} empty row${blank === 1 ? "" : "s"} skipped (the sheet's formulas run down past its data, or its total).`);
}
