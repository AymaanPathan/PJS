/**
 * A run's Cooking page, file in and file out (user, 9 Dec 2026):
 * - in: the client's "17. Cooking Cycles Monitoring report", previewed then applied, as the production workbook is
 *   (one transaction; a preview is rolled back, an Apply refused whole if any line has a problem). See
 *   domain/productionWorkbook/cookerLogFile.ts for what a line becomes.
 * - out: the client's "6. Cooking Process Report", one row per Lot, its kg per size its cooker loads added up. Nothing
 *   in it is typed twice: it is worked out from the cooker log every time it is downloaded.
 */
import ExcelJS from "exceljs";
import { SILO_SIZES } from "@anagroci/contract/domain/calibration";
import { prisma } from "../../db.js";
import { ForbiddenError, ValidationError } from "../../domain/validation.js";
import { cachePut, cacheTake } from "../../domain/workbook/cache.js";
import { readWorkbook } from "../../domain/workbook/read.js";
import type { ParsedWorkbook } from "../../domain/workbook/types.js";
import { yearWarningOf } from "../../domain/workbook/yearCheck.js";
import { addTableSheet } from "../../domain/workbook/write.js";
import { runCookerLogFile, type CookerLogResult } from "../../domain/productionWorkbook/cookerLogFile.js";
import { monthWord, weekNum } from "../../domain/productionWorkbook/exportRows.js";
import { RUN_SIZES, runKgKey } from "../../domain/productionWorkbook/tabs.js";
import { ImportRejectedError, ImportTokenError } from "../imports.js";
import { runWhere } from "./batches.js";
import { listLots } from "./factoryLots.js";
import { procurementBinStock } from "./batches.js";
import type { Uploader } from "../productionWorkbook.js";

const SHOWN = 25;
/** The upload log's word for it: the client's file. */
const LOG_NAME = "17. Cooking Cycles Monitoring";

class RolledBack extends Error {
  constructor(public result: CookerLogResult) { super("rolled back"); }
}

async function runOf(site: string, code: string): Promise<string> {
  const batch = await prisma.productionBatch.findFirst({ where: runWhere(site, code), select: { code: true } });
  if (!batch) throw new ValidationError(`Production run ${code} doesn't exist at ${site}.`);
  return batch.code;
}

async function run(site: string, user: Uploader, batchCode: string, parsed: ParsedWorkbook, commit?: { filename: string }) {
  const stock = await procurementBinStock(site);
  try {
    return await prisma.$transaction(async (tx) => {
      const result = await runCookerLogFile({ tx, site, actor: user, stock }, parsed, batchCode);
      if (!commit) throw new RolledBack(result);
      if (result.errors.length) throw new ImportRejectedError("The data changed since the preview and the file no longer goes in — nothing was saved. Upload it again.", summarize(result));
      if (result.newLoads || result.finishedLots) {
        await tx.productionWorkbookUpload.create({
          data: {
            warehouse: site, filename: commit.filename, uploadedById: user.id, created: result.newLots + result.newLoads, updated: result.finishedLots,
            tabs: [{ name: "Cooking Process (Lots started)", created: result.newLots, updated: 0 }, { name: LOG_NAME, created: result.newLoads, updated: 0 }, { name: "Cooking finished", created: 0, updated: result.finishedLots }],
          },
        });
      }
      return result;
    }, { timeout: 300_000, maxWait: 10_000 });
  } catch (e) {
    if (e instanceof RolledBack) return e.result;
    throw e;
  }
}

/** What the preview shows: every Lot (newest first), the first problems, and the counts. */
const summarize = (r: CookerLogResult) => ({
  sheet: r.sheet, rows: r.rows, newLots: r.newLots, newLoads: r.newLoads, finishedLots: r.finishedLots, unchangedLoads: r.unchangedLoads, skippedLoads: r.skippedLoads,
  lots: [...r.lots].sort((a, b) => b.date.localeCompare(a.date) || b.code.localeCompare(a.code)),
  errorCount: r.errors.length, errors: r.errors.slice(0, SHOWN),
  warningCount: r.warnings.length, warnings: r.warnings.slice(0, SHOWN),
  notices: r.notices,
});

export type CookerLogPreview = ReturnType<typeof summarize> & { token: string; filename: string; yearWarning: string | null };

export async function previewCookerLog(user: Uploader, site: string, runCode: string, buffer: Buffer, filename: string): Promise<CookerLogPreview> {
  const batchCode = await runOf(site, runCode);
  const parsed = await readWorkbook(buffer);
  const result = await run(site, user, batchCode, parsed);
  const token = cachePut({ userId: user.id, warehouse: site, filename, parsed, kind: "cooker_log", batchCode });
  return { token, filename, yearWarning: yearWarningOf(parsed), ...summarize(result) };
}

export async function commitCookerLog(user: Uploader, token: string) {
  const taken = cacheTake(token);
  const entry = taken?.kind === "cooker_log" && taken.batchCode ? taken : undefined;
  if (!entry) throw new ImportTokenError("That preview has expired — upload the file again.");
  if (entry.userId !== user.id) throw new ForbiddenError("That preview belongs to another user.");
  const r = await run(entry.warehouse, user, entry.batchCode!, entry.parsed, { filename: entry.filename });
  return { newLots: r.newLots, newLoads: r.newLoads, finishedLots: r.finishedLots };
}

/** "6. Cooking Process Report", Sheet1's columns in its order and words. */
const REPORT_FIELDS = [
  { key: "date", label: "Date" },
  { key: "week", label: "Week" },
  { key: "month", label: "Month" },
  { key: "factoryBin", label: "BIN No" },
  { key: "lotCode", label: "Lot No" },
  ...RUN_SIZES,
  { key: "adjustedKg", label: "Adjusted Quantity" },
  { key: "totalKg", label: "Total Qty" },
  { key: "bags", label: "No of Bags" },
];

/** The run's cooking report: one row per Lot, oldest first, as the client keeps it. */
export async function downloadCookingReport(site: string, runCode: string) {
  const batchCode = await runOf(site, runCode);
  const lots = await listLots(site, batchCode);
  const rows = [...lots].sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code)).map((l) => ({
    date: l.date || null,
    week: l.date ? weekNum(l.date) : null,
    month: l.date ? monthWord(l.date) : null,
    factoryBin: l.factoryBin,
    lotCode: l.code,
    // A size the Lot didn't cook stays blank, as in the client's sheet.
    ...Object.fromEntries(SILO_SIZES.map((s) => [runKgKey(s.key), l.sizes[s.key] || null])),
    adjustedKg: l.adjustedKg || null,
    totalKg: l.totalKg,
    bags: Math.round(l.bags * 100) / 100,
  }));
  const wb = new ExcelJS.Workbook();
  const ws = addTableSheet(wb, "Cooking Report", REPORT_FIELDS, rows);
  // A real date, as in the client's sheet (the shared writer keeps a calendar date as its text).
  rows.forEach((r, i) => { if (r.date) ws.getCell(i + 2, 1).value = new Date(`${r.date}T00:00:00Z`); });
  ws.getColumn(1).numFmt = "dd/mm/yyyy";
  return { buffer: await wb.xlsx.writeBuffer(), filename: `6. Cooking Process Report - ${batchCode}.xlsx`, exported: rows.length };
}
