/**
 * The warehouse's "Factory Warehouse RCN Transfer to Production Report", uploaded as it is (user, 10 Dec 2026): previewed,
 * then applied, as the production files are. Unlike them, a row with a problem doesn't stop the rest: it is skipped and
 * named, the good rows are saved (domain/productionWorkbook/transferReport.ts). The preview is the same answer the
 * production upload gives, so the same dialog shows it.
 */
import { prisma } from "../../db.js";
import { ForbiddenError } from "../../domain/validation.js";
import { cachePut, cacheTake } from "../../domain/workbook/cache.js";
import { readWorkbook } from "../../domain/workbook/read.js";
import type { ParsedWorkbook } from "../../domain/workbook/types.js";
import { TRANSFER_REPORT, runTransferReport, transferHeaderRow, type TransferResult } from "../../domain/productionWorkbook/transferReport.js";
import { yearWarningOf } from "../../domain/workbook/yearCheck.js";
import { ImportTokenError } from "../imports.js";
import { appliedOf, summarize, type Uploader } from "../productionWorkbook.js";
import { procurementBinStock } from "./batches.js";

class RolledBack extends Error {
  constructor(public result: TransferResult) { super("rolled back"); }
}

async function run(site: string, user: Uploader, parsed: ParsedWorkbook, commit?: { filename: string }): Promise<TransferResult> {
  // Read before the transaction, as the "Send RCN to production" screen reads it: the file may send bins.
  const stock = await procurementBinStock(site);
  try {
    return await prisma.$transaction(async (tx) => {
      const result = await runTransferReport({ tx, site, actor: user, stock }, parsed);
      if (!commit) throw new RolledBack(result);
      const applied = appliedOf([result.tab]);
      // Logged with the production uploads: who sent what to production from a file, and when.
      if (applied.length) {
        await tx.productionWorkbookUpload.create({
          data: { warehouse: site, filename: commit.filename, uploadedById: user.id, tabs: applied, created: result.tab.created, updated: result.tab.changed },
        });
      }
      return result;
    }, { timeout: 300_000, maxWait: 10_000 });
  } catch (e) {
    if (e instanceof RolledBack) return e.result;
    throw e;
  }
}

const shape = (r: TransferResult) => summarize({ tabs: [r.tab], notices: r.notices, details: r.details });

export async function previewTransferReport(user: Uploader, site: string, buffer: Buffer, filename: string) {
  const parsed = await readWorkbook(buffer, { headerRow: transferHeaderRow });
  const result = await run(site, user, parsed);
  const token = cachePut({ userId: user.id, warehouse: site, filename, parsed, kind: "transfer_report" });
  return { token, filename, warehouse: site, type: "CENTRAL" as const, yearWarning: yearWarningOf(parsed), ...shape(result) };
}

export async function commitTransferReport(user: Uploader, token: string) {
  const taken = cacheTake(token);
  const entry = taken?.kind === "transfer_report" ? taken : undefined;
  if (!entry) throw new ImportTokenError("That preview has expired — upload the file again.");
  if (entry.userId !== user.id) throw new ForbiddenError("That preview belongs to another user.");
  const { tab } = await run(entry.warehouse, user, entry.parsed, { filename: entry.filename });
  return { applied: appliedOf([tab]), totalCreated: tab.created, totalUpdated: tab.changed, skipped: tab.errors.length };
}

export { TRANSFER_REPORT };
