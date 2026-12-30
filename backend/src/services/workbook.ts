/**
 * The ANAGROCI workbook's three operations — download (or a blank template), preview an upload,
 * commit it. The format and rules are in domain/workbook/; this wires them to a section (one
 * warehouse, Unit or Central) and a user.
 */
import type { WarehouseType } from "@anagroci/contract/data/warehouseTypes";
import type { Role } from "@anagroci/contract/data/roles";
import { prisma } from "../db.js";
import { resolveSite } from "../domain/site.js";
import { ForbiddenError, ValidationError } from "../domain/validation.js";
import { cachePut, cacheTake } from "../domain/workbook/cache.js";
import type { DateRange } from "../domain/workbook/dateFilter.js";
import { applyWorkbook, errorCount, planWorkbook } from "../domain/workbook/plan.js";
import { readWorkbook } from "../domain/workbook/read.js";
import type { Ctx, ReceiptOp, RowError, WorkbookPlan } from "../domain/workbook/types.js";
import { RowFailure } from "../domain/workbook/rowFailure.js";
import { sheetByTitle } from "../domain/workbook/sheets.js";
import { yearWarningOf } from "../domain/workbook/yearCheck.js";
import { buildWorkbookFile } from "../domain/workbook/write.js";
import { ImportRejectedError, ImportTokenError } from "./imports.js";

export interface Section { warehouse: string; type: WarehouseType; site: string[] }
export interface Uploader { id: string; role: Role }

const today = () => new Date().toISOString().slice(0, 10);

/** A section is one warehouse SITE that has a Unit/Central type — the type decides which sheets the
 * workbook carries, so a warehouse without one can't have a workbook until an admin sets it. */
export async function sectionFor(warehouse: string, scope?: string[]): Promise<Section> {
  const named = await prisma.warehouse.findUnique({ where: { name: warehouse } });
  // A store-bound user's workbook is their site's section (Unit/Central), with rows limited to `scope`.
  const wh = named?.site ? await prisma.warehouse.findUnique({ where: { name: named.site } }) : named;
  if (!wh || wh.site !== null) throw new ValidationError(`"${warehouse}" isn't a warehouse site.`);
  warehouse = wh.name;
  if (wh.type !== "UNIT" && wh.type !== "CENTRAL") {
    throw new ValidationError(`"${warehouse}" has no Unit/Central type yet — an admin sets it under Masters › Warehouses.`);
  }
  return { warehouse, type: wh.type, site: scope ?? await resolveSite(warehouse) };
}

export async function downloadWorkbook(section: Section, range: DateRange, blank: boolean, role?: Role) {
  return buildWorkbookFile({ type: section.type, warehouse: section.warehouse, site: section.site, range, blank, today: today(), role });
}

const ctxFor = (db: Ctx["db"], section: Section, user: Uploader, filename: string): Ctx => ({
  db, userId: user.id, isAdmin: user.role === "admin", role: user.role, warehouse: section.warehouse, type: section.type, site: section.site, filename, today: today(),
});


/** The plan as the UI shows it: counts, a few sample changes, and every error and warning (the dialog pages through them). */
export function summarize(plan: WorkbookPlan) {
  const sheets = plan.sheets.map((s) => ({
    name: s.name, rows: s.rows, created: s.created, changed: s.changed, unchanged: s.unchanged,
    errorCount: s.errors.length, errors: s.errors as RowError[], samples: s.samples,
    warningCount: (s.warnings ?? []).length, warnings: s.warnings ?? [],
  }));
  return {
    sheets, notices: plan.notices, errorCount: errorCount(plan), warningCount: sheets.reduce((n, s) => n + s.warningCount, 0),
    totalCreated: sheets.reduce((n, s) => n + s.created, 0),
    totalChanged: sheets.reduce((n, s) => n + s.changed, 0),
  };
}

/** Thrown to roll a trial run back once it has written everything. */
const TRIAL_DONE = Symbol("trial done");

/**
 * Whether the upload writes through services whose rules are met only as they write — the transfer sheets (a lot sent with
 * more bags than it holds, a truck already on the road, a BKT received twice). Those rows are tried: see trialRun.
 */
function needsTrial(plan: WorkbookPlan): boolean {
  return plan.sheets.some((s) => s.ops.length && (sheetByTitle(s.name)?.kind === "custom" || (s.ops as ReceiptOp[]).some((o) => o.transfer)));
}

/**
 * Writes the whole upload in a transaction and rolls it back, so the preview shows the first row the app's own rules refuse
 * (with its sheet and row) before the person commits. Nothing it writes stays: the change log rolls back with it (db.ts).
 */
async function trialRun(section: Section, user: Uploader, filename: string, parsed: Awaited<ReturnType<typeof readWorkbook>>): Promise<RowFailure | undefined> {
  try {
    await prisma.$transaction(async (tx) => {
      const ctx = ctxFor(tx, section, user, filename);
      await applyWorkbook(ctx, await planWorkbook(ctx, parsed));
      throw TRIAL_DONE;
    }, { timeout: 300_000, maxWait: 10_000 });
  } catch (e) {
    if (e === TRIAL_DONE) return undefined;
    if (e instanceof RowFailure) return e;
    throw e;
  }
  return undefined;
}

export async function previewWorkbook(user: Uploader, section: Section, buffer: Buffer, filename: string) {
  const parsed = await readWorkbook(buffer);
  const plan = await planWorkbook(ctxFor(prisma, section, user, filename), parsed);
  if (!errorCount(plan) && needsTrial(plan)) {
    const failure = await trialRun(section, user, filename, parsed);
    if (failure) {
      const sheet = plan.sheets.find((s) => s.name === failure.sheet);
      if (sheet) sheet.errors.push({ row: failure.row, message: failure.reason });
      else plan.notices.push(failure.message);
    }
  }
  const token = cachePut({ userId: user.id, warehouse: section.warehouse, filename, parsed });
  return { token, filename, warehouse: section.warehouse, type: section.type, yearWarning: yearWarningOf(parsed), ...summarize(plan) };
}

export async function commitWorkbook(user: Uploader, token: string) {
  const taken = cacheTake(token);
  const entry = taken?.kind === "production" ? undefined : taken;
  if (!entry) throw new ImportTokenError("That preview has expired — upload the file again.");
  if (entry.userId !== user.id) throw new ForbiddenError("That preview belongs to another user.");
  const section = await sectionFor(entry.warehouse);

  // Re-planned inside the transaction: the database may have moved since the preview, and the
  // commit must be judged against what is there NOW. Anything wrong aborts the lot.
  return prisma.$transaction(async (tx) => {
    const ctx = ctxFor(tx, section, user, entry.filename);
    const plan = await planWorkbook(ctx, entry.parsed);
    if (errorCount(plan)) {
      throw new ImportRejectedError("The data changed since the preview and the upload no longer passes — nothing was written. Upload it again.", summarize(plan));
    }
    const applied = await applyWorkbook(ctx, plan);
    return { applied, totalCreated: applied.reduce((n, a) => n + a.created, 0), totalUpdated: applied.reduce((n, a) => n + a.updated, 0) };
  }, { timeout: 300_000, maxWait: 10_000 });
}
