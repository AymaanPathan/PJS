/**
 * The client's own "17. Cooking Cycles Monitoring report" (its Online sheet), uploaded on a run's Cooking page (user,
 * 9 Dec 2026: "user uploads this excel and cooker logs created in our app automatically … based on that step 1 should
 * auto create"). 14 cookers run at once, ~190 loads a day, so typing them one by one can't keep up.
 *
 * A Lot in the file is the app's step 1 (Start a Lot); its lines are step 2 (the cooker log). In the file every Lot has
 * one Bin No and one date (118 of 118 Lots, Dec 2026), so a Lot the app doesn't have yet starts on its first line's date,
 * from its Bin No, under the Start a Lot rules (cookLotIn "start"). Its kg per size are then its loads added up: that is
 * the client's "6. Cooking Process Report" (91 of the file's 118 Lots match their file-6 row to the kg; the rest are the
 * client's own typing slips in file 6).
 *
 * The file is the whole factory's, every run, so only this run's Lots are taken: Lots it already has, and new Lots whose
 * Bin No is one of its production bins and whose date isn't before it started. Others are left alone and said so.
 *
 * Lines are compared with the Lot's saved loads, so the same file uploaded again each day only adds the new lines. A line
 * is saved as the file has it (never "fixed"): a missing pressure or a Stop equal to Start is a warning on the line, as
 * the sheet has some (7 and 15 lines). Only a line that can't be a load (no Lot, no size, no kg) is refused.
 */
import { canRunProduction } from "@anagroci/contract/data/roles";
import { formatDate } from "@anagroci/contract/domain/dateFormat";
import { SILO_SIZES, type SiloSize } from "@anagroci/contract/domain/calibration";
import { entryFieldProblems, normalizeEntryValues, ENTRY_DEFS } from "@anagroci/contract/domain/lotEntries";
import { ForbiddenError, ValidationError } from "../validation.js";
import { normalizeHeader } from "../workbook/fields.js";
import type { ParsedSheet, ParsedWorkbook, RowError, RowWarning } from "../workbook/types.js";
import { assertSilosCoverCooked, siloStockKg } from "../../services/production/calibration.js";
import { cookLotIn, lotAt, lotView } from "../../services/production/factoryLots.js";
import { runFactoryBins } from "../../services/production/productionBins.js";
import { cellsOf, sameNumber, upper, type Cells, type ProductionCtx } from "./apply.js";
import { TABS, tabHeader, type Tab } from "./tabs.js";

const KIND = "cooker_log";
const DEF = ENTRY_DEFS[KIND];
/** A line without these isn't a load: refused. Every other problem is the sheet's own and is only a warning. */
const MUST = new Set(["date", "size", "kg"]);

export type CookerLotOutcome = "new" | "adds" | "unchanged" | "skipped" | "refused";

/** One Lot of the file, as the preview shows it: what its row of the cooking report (file 6) will be, and what happens. */
export interface CookerLogLot {
  code: string;
  bin: string;
  date: string;
  /** Its lines in the file, and of those, the ones the app doesn't have yet. */
  loads: number;
  newLoads: number;
  /** Its lines added up per size, and in all: its row of the cooking report. */
  sizes: Partial<Record<SiloSize, number>>;
  totalKg: number;
  outcome: CookerLotOutcome;
  /** Why a Lot is skipped (another run's) or refused (a rule said no: see the errors). */
  reason?: string;
}

export interface CookerLogResult {
  /** The sheet read, as the file names it. */
  sheet: string | null;
  rows: number;
  lots: CookerLogLot[];
  newLots: number;
  newLoads: number;
  unchangedLoads: number;
  skippedLoads: number;
  errors: RowError[];
  warnings: RowWarning[];
  notices: string[];
}

const tab = (): Tab => TABS.find((t) => t.id === `entry:${KIND}`)!;

/**
 * The file's cooker log: the sheet called Online, or this tab's own name, or else the first sheet whose headers have the
 * load's columns (Lot No, Size Description, Quantity). The client's file also has Print, Summary and Sheet2: never read.
 */
function sheetOf(wb: ParsedWorkbook): ParsedSheet | null {
  const t = tab();
  const names = ["Online", t.title, ...(t.aliases ?? [])].map(normalizeHeader);
  const sheets = [...wb.sheets.values()];
  const byName = names.map((n) => sheets.find((s) => normalizeHeader(s.name) === n)).find(Boolean);
  if (byName) return byName;
  const words = (key: string) => {
    const f = t.fields.find((x) => x.key === key)!;
    return [f.label, ...(f.aliases ?? [])].map(tabHeader);
  };
  const has = (s: ParsedSheet, key: string) => s.headers.some((h) => words(key).includes(tabHeader(h)));
  return sheets.find((s) => has(s, "lotCode") && has(s, "v_size") && has(s, "v_kg")) ?? null;
}

const valuesOf = (cells: Cells) => normalizeEntryValues(KIND, Object.fromEntries(DEF.fields.map((f) => [f.key, cells.get(`v_${f.key}`) ?? undefined])));

/** A load's identity, to find it among the Lot's saved ones: its date and every value, numbers as numbers. */
const sameLoad = (a: { date: string; values: Record<string, string> }, b: { date: string; values: Record<string, string> }) =>
  a.date === b.date && DEF.fields.every((f) => sameNumber(a.values[f.key], b.values[f.key]));

const mostCommon = (xs: string[]) => {
  const n = new Map<string, number>();
  for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
};

export async function runCookerLogFile(ctx: ProductionCtx, wb: ParsedWorkbook, batchCode: string): Promise<CookerLogResult> {
  if (!canRunProduction(ctx.actor.role)) throw new ForbiddenError("The cooker log is the Production Incharge's to upload.");
  const result: CookerLogResult = { sheet: null, rows: 0, lots: [], newLots: 0, newLoads: 0, unchangedLoads: 0, skippedLoads: 0, errors: [], warnings: [], notices: [...wb.notices] };
  const sheet = sheetOf(wb);
  if (!sheet) {
    result.errors.push({ row: 1, message: "No cooker log found in the file: it needs a sheet like the Online sheet of 17. Cooking Cycles Monitoring report, with Lot No, Size Description and Quantity (kg's) columns." });
    return result;
  }
  result.sheet = sheet.name;
  const { keys, rows } = cellsOf(tab(), sheet, result.notices);
  const missing = ["lotCode", "date", "v_size", "v_kg"].filter((k) => !keys.has(k));
  if (missing.length) {
    const words = missing.map((k) => tab().fields.find((f) => f.key === k)!.label);
    result.errors.push({ row: 1, column: words.join(", "), message: `the sheet has no ${words.map((w) => `"${w}"`).join(", ")} column` });
    return result;
  }

  // The file's lines by Lot, in the file's order.
  type Line = { row: number; date: string; values: Record<string, string> };
  const byLot = new Map<string, Line[]>();
  for (const { rowNumber, cells, bad } of rows) {
    if (bad.length) { result.errors.push(...bad); continue; }
    const code = upper(cells.get("lotCode") ?? null);
    // The sheet's own total under its lines (=SUM of Quantity, row 20,699 in Dec 2026): no date, no size, not a load.
    if (!code && !cells.get("date") && !cells.get("v_size")) {
      // A formula Excel never worked out (a file saved by another program) has no figure to show.
      const total = Number(cells.get("v_kg"));
      if (cells.get("v_kg")) result.notices.push(`Row ${rowNumber}: ${Number.isFinite(total) ? `${total.toLocaleString("en-US")} kg ` : ""}with no date, size or Lot, read as the sheet's total and not a load.`);
      continue;
    }
    if (!code) { result.errors.push({ row: rowNumber, column: "Lot No", message: "Give the Lot No." }); continue; }
    result.rows++;
    const line = { row: rowNumber, date: (cells.get("date") ?? "").trim(), values: valuesOf(cells) };
    byLot.set(code, [...(byLot.get(code) ?? []), line]);
  }

  const batch = await ctx.tx.productionBatch.findUniqueOrThrow({ where: { code: batchCode }, select: { startDate: true } });
  const { bins } = await runFactoryBins(ctx.tx, batchCode);
  // What the run's silos still hold: the file's new loads, Lot after Lot, can't take more (the screen's rule, said once
  // per Lot here rather than as a negative stock on every Lot after the first one too many).
  let silosKg = await siloStockKg(ctx.tx, ctx.site, batchCode);
  const saved = await ctx.tx.factoryLot.findMany({ where: { code: { in: [...byLot.keys()] } }, select: { code: true, batchCode: true } });

  for (const [code, lines] of byLot) {
    const bin = upper(mostCommon(lines.map((l) => l.values.binNo ?? "")));
    const date = lines.map((l) => l.date).filter(Boolean).sort()[0] ?? "";
    const sizes: CookerLogLot["sizes"] = {};
    for (const l of lines) {
      const s = l.values.size as SiloSize;
      const kg = Number(l.values.kg);
      if (SILO_SIZES.some((x) => x.key === s) && Number.isFinite(kg)) sizes[s] = Math.round(((sizes[s] ?? 0) + kg) * 100) / 100;
    }
    const lot: CookerLogLot = {
      code, bin, date, loads: lines.length, newLoads: 0, sizes,
      totalKg: Math.round(Object.values(sizes).reduce((n, k) => n + (k ?? 0), 0) * 100) / 100, outcome: "unchanged",
    };
    result.lots.push(lot);
    const skip = (reason: string) => { lot.outcome = "skipped"; lot.reason = reason; result.skippedLoads += lines.length; };

    const other = saved.find((s) => s.code === code);
    if (other && other.batchCode !== batchCode) { skip(`Lot ${code} belongs to production run ${other.batchCode}.`); continue; }
    if (!other) {
      if (!bins.includes(bin)) { skip(`Bin ${bin || "(none)"} is not a production bin of this run.`); continue; }
      if (date && date < batch.startDate) { skip(`Cooked on ${date}, before this run started (${batch.startDate}).`); continue; }
    }

    // Each line through the cooker log's own field checks; only a line that can't be a load is refused.
    const fresh: Line[] = [];
    let refused = false;
    const view = other ? lotView(await lotAt(ctx.tx, ctx.site, code)) : null;
    // The Lot's saved loads, each matched once: the same file uploaded again adds nothing.
    const pool = (view?.entries ?? []).filter((e) => e.kind === KIND && e.status !== "rejected").map((e) => ({ date: e.date, values: e.values as Record<string, string> }));
    for (const l of lines) {
      const problems = entryFieldProblems(KIND, { date: l.date, values: l.values });
      const hard = Object.entries(problems).filter(([k]) => MUST.has(k));
      if (hard.length) {
        refused = true;
        for (const [k, m] of hard) result.errors.push({ row: l.row, column: k === "date" ? "DATE" : tab().fields.find((f) => f.key === `v_${k}`)?.label, message: m! });
        continue;
      }
      const i = pool.findIndex((p) => sameLoad(p, l));
      if (i >= 0) { pool.splice(i, 1); result.unchangedLoads++; continue; }
      for (const [k, m] of Object.entries(problems)) {
        if (m) result.warnings.push({ row: l.row, message: `Lot ${code}, ${tab().fields.find((f) => f.key === `v_${k}`)?.label ?? k}: ${m} Saved as the file has it.`, severity: "warning" });
      }
      fresh.push(l);
    }
    const refuse = (message: string) => { lot.outcome = "refused"; lot.reason = message; result.errors.push({ row: fresh[0]?.row ?? lines[0]!.row, message: `Lot ${code}: ${message}` }); };
    if (refused) { lot.outcome = "refused"; lot.reason = "Some of its lines can't be read: see the problems."; continue; }
    if (!fresh.length) continue;
    const n = `${fresh.length} new cooker load${fresh.length === 1 ? "" : "s"}`;
    if (view?.coolingAt) { refuse(`it has finished cooking, so its ${n} can't be added. Correct its Cooking finished time first if they belong to it.`); continue; }
    const freshKg = Math.round(fresh.reduce((t, l) => t + Number(l.values.kg), 0) * 100) / 100;
    if (freshKg > Math.round(silosKg * 100) / 100) {
      refuse(`its ${n} ${fresh.length === 1 ? "comes" : "come"} to ${freshKg.toLocaleString("en-US")} kg, but the run has only ${Math.max(0, silosKg).toLocaleString("en-US")} kg left in its silos. Send more calibrated RCN to the silos first, or check the Lot is this run's.`);
      continue;
    }

    try {
      if (!other) {
        // Step 1, as Start a Lot does it: the run's own rules (a production bin of the run, silo stock left).
        await cookLotIn(ctx.tx, ctx.site, ctx.actor.id, { batchCode, code, date, factoryBin: bin }, "start");
        lot.outcome = "new";
        result.newLots++;
      } else lot.outcome = "adds";
      await ctx.tx.lotEntry.createMany({
        data: fresh.map((l) => ({
          lotCode: code, kind: KIND, date: l.date, values: l.values, decision: null,
          status: "approved", submittedById: ctx.actor.id, reviewedById: ctx.actor.id, reviewedAt: new Date(),
        })),
      });
      // Cooker loads are what the Lot takes out of the silos: never more than the run has there (the screen's rule).
      await assertSilosCoverCooked(ctx.tx, ctx.site, batchCode, `The ${fresh.length} new cooker load${fresh.length === 1 ? "" : "s"} of Lot ${code}`);
      lot.newLoads = fresh.length;
      result.newLoads += fresh.length;
      silosKg -= freshKg;
    } catch (e) {
      if (!(e instanceof ValidationError)) throw e;
      refuse(e.message);
    }
  }

  const skipped = result.lots.filter((l) => l.outcome === "skipped");
  if (skipped.length) {
    // Said in the run's own terms, so "none of these are this run's" explains itself: which bins and dates the run takes,
    // and which the file's other Lots came from.
    const dates = skipped.map((l) => l.date).filter(Boolean).sort();
    const fileBins = [...new Set(skipped.map((l) => l.bin).filter(Boolean))].sort();
    result.notices.push(
      `${skipped.length} Lot${skipped.length === 1 ? " is" : "s are"} not this run's and left alone (${result.skippedLoads.toLocaleString("en-US")} lines): ` +
      `they were cooked from ${fileBins.join(", ") || "no bin"}${dates.length ? `, ${formatDate(dates[0]!)} to ${formatDate(dates.at(-1)!)}` : ""}. ` +
      `This run started on ${formatDate(batch.startDate)} and cooks from ${bins.join(", ") || "no production bin yet"}. Upload the file on those Lots' own run.`,
    );
  }
  return result;
}
