/**
 * Reads the change log (written by audit/changeLog.ts) for the Logs pages: newest first, between two dates, for the
 * warehouses a person may see. A row belongs to the warehouses of its record (a BKT: both ends); a row that belongs to
 * none (users, supplier access) is an admin's only, and an admin who picks no warehouse sees everything.
 *
 * Two pages read it (user, 1 Dec 2026): the warehouse's Logs page, and production's, which the Admin and the Production
 * Incharge read. The warehouse's keeps production's intake only (the run, its loads and their quality checks); production's
 * has the intake and everything the factory does after it. One load's own history is production's, narrowed to that load.
 */
import type { Prisma } from "@prisma/client";
import type { ChangeLogRecord } from "@anagroci/contract/types/changeLog";
import { prisma } from "../db.js";
import { FACTORY_ONLY_ENTITIES, LOAD_WEIGHING_FIELDS, PRODUCTION_ENTITIES, entityLabel, fieldLabel } from "../audit/labels.js";
import { SITE_LOG_LIMIT } from "./fieldHistory.js";

/** Which log: the warehouse's, production's, or one load's (its record, pallets, empty pallets and quality checks). */
export type LogView = { kind: "warehouse" } | { kind: "production" } | { kind: "load"; loadId: string };

const LOAD_PARTS = ["RcnPallet", "RcnEmptyPalletStack", "RcnMoistureCheck"];

function viewWhere(view: LogView): Prisma.ChangeLogWhereInput {
  switch (view.kind) {
    case "warehouse":
      return { NOT: [{ entity: { in: [...FACTORY_ONLY_ENTITIES] } }, { entity: "RcnReceipt", field: { in: [...LOAD_WEIGHING_FIELDS] } }] };
    case "production":
      return { entity: { in: [...PRODUCTION_ENTITIES] } };
    case "load":
      return { OR: [{ entity: "RcnReceipt", recordId: view.loadId }, { entity: { in: LOAD_PARTS }, recordId: { startsWith: `${view.loadId} · ` } }] };
  }
}

/**
 * Rows written before record names left people out (audit/changeLog.ts foreignKeys) carry a user's id inside the name
 * ("RR-1 · <id> · #5"): it is read without it. Never the first part, which is the record's own key (a user's own record is
 * named by their id). The stored row is not touched.
 */
const tidyRecordId = (recordId: string | null, userIds: Set<string>) =>
  recordId === null ? null : recordId.split(" · ").filter((part, i) => i === 0 || !userIds.has(part)).join(" · ");

/** A column that holds a person (weighedById, reviewedById…): its value is read as their name, as the screens show it. */
const isPersonField = (field: string | null) => field !== null && /ById$/.test(field);

export async function listChangeLog(site: string[] | undefined, from?: string, to?: string, view: LogView = { kind: "warehouse" }): Promise<ChangeLogRecord[]> {
  const at = {
    ...(from ? { gte: new Date(`${from}T00:00:00Z`) } : {}),
    ...(to ? { lt: new Date(new Date(`${to}T00:00:00Z`).getTime() + 86400000) } : {}),
  };
  const rows = await prisma.changeLog.findMany({
    where: { AND: [{ ...(site ? { warehouses: { hasSome: site } } : {}), ...(from || to ? { at } : {}) }, viewWhere(view)] },
    include: { user: { select: { displayName: true } } },
    orderBy: [{ at: "desc" }, { id: "desc" }],
    take: SITE_LOG_LIMIT,
  });

  const ids = new Set<string>();
  for (const r of rows) {
    for (const part of r.recordId?.split(" · ") ?? []) ids.add(part);
    if (isPersonField(r.field)) for (const v of [r.oldValue, r.newValue]) if (v) ids.add(v);
  }
  const people = ids.size ? await prisma.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, displayName: true } }) : [];
  const nameOf = new Map(people.map((u) => [u.id, u.displayName]));
  const userIds = new Set(nameOf.keys());
  const person = (field: string | null, v: string | null) => (v !== null && isPersonField(field) ? nameOf.get(v) ?? v : v);
  const runOf = await runCodes(rows.map((r) => ({ entity: r.entity, recordId: tidyRecordId(r.recordId, userIds) })));

  return rows.map((r) => {
    const { label, area } = entityLabel(r.entity);
    const recordId = tidyRecordId(r.recordId, userIds);
    return {
      id: r.id, at: r.at.toISOString(), by: r.user?.displayName ?? r.byName ?? "Unknown", via: r.via as ChangeLogRecord["via"],
      action: r.action as ChangeLogRecord["action"], entity: r.entity, entityLabel: label, area,
      recordId, field: r.field, fieldLabel: fieldLabel(r.entity, r.field, recordId),
      oldValue: person(r.field, r.oldValue), newValue: person(r.field, r.newValue),
      ...(runOf.has(r.entity, recordId) ? { runCode: runOf.get(r.entity, recordId) } : {}),
    };
  });
}

/**
 * The production run each production row belongs to, so the page can open it: a run is named by its own code, a bin of a
 * run and a load by their first part, a load's pallets and checks by their load. One read for every load the rows name.
 */
async function runCodes(rows: { entity: string; recordId: string | null }[]) {
  const first = (id: string | null) => id?.split(" · ")[0] ?? "";
  const loadIds = [...new Set(rows.filter((r) => r.entity === "RcnReceipt" || LOAD_PARTS.includes(r.entity)).map((r) => first(r.recordId)).filter(Boolean))];
  const loads = loadIds.length ? await prisma.rcnReceipt.findMany({ where: { id: { in: loadIds } }, select: { id: true, batchCode: true } }) : [];
  const runOfLoad = new Map(loads.map((l) => [l.id, l.batchCode]));
  const of = (entity: string, recordId: string | null): string | undefined => {
    // A run, a bin of it, a day-end of it and a take-out from it are each named by the run first.
    if (["ProductionBatch", "ProductionBatchBin", "DayEndWeight", "DayEndPalletStack", "ProductionBinTakeOut"].includes(entity)) return first(recordId) || undefined;
    if (entity === "RcnReceipt" || LOAD_PARTS.includes(entity)) return runOfLoad.get(first(recordId));
    return undefined;
  };
  return { has: (entity: string, recordId: string | null) => of(entity, recordId) !== undefined, get: (entity: string, recordId: string | null) => of(entity, recordId)! };
}
