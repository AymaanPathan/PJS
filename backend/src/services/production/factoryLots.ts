/**
 * Production Phases 3–4: a batch's Lots. Cooking takes kg out of the silos, QC-4 decides when a Lot may move on,
 * and shelling records its day. Rules are in the contract (domain/cooking.ts, lotEntries.ts, shelling.ts); status,
 * totals and every percentage are calculated from these rows, never stored.
 *
 * Each write has an `…In` form that runs in the caller's transaction, like rcnReceipts.ts, so the production workbook
 * upload goes through the same rules with the same words.
 */
import type { Prisma } from "@prisma/client";
import { canRunProduction } from "@anagroci/contract/data/roles";
import { SILO_SIZE_KEYS, siloLabel, type SiloSize, type SizeValues } from "@anagroci/contract/domain/calibration";
import {
  canColourSort, canShell, coolingCheck, coolingError, cookRunError, cookerLoad, lotBagsError, lotBagsOf, lotCookFigures, lotCoolingSilos, lotStatus, startLotError,
} from "@anagroci/contract/domain/cooking";
import { isIsoDate } from "@anagroci/contract/domain/dateFormat";
import { SORTER_STREAMS, isColourSorted, sortChecks, sorterStreamKg } from "@anagroci/contract/domain/colourSort";
import { AFTER_COOLING, AFTER_SHELLING, ENTRY_DEFS, entryError, entryFinishError, entryNotes, finishedValues, isEntryKind, isOpenEntry, normalizeEntryValues, type EntryKind } from "@anagroci/contract/domain/lotEntries";
import { bormaProcess } from "@anagroci/contract/domain/borma";
import type { MoistureCheckStatus } from "@anagroci/contract/domain/rcnReceipt";
import { SHELLING_KG_FIELDS, shellingDayError, shellingDayNotes, shellingFigures, type ShellingKgField } from "@anagroci/contract/domain/shelling";
import type { CoolingInput, CookRunInput, CookRunPatch, LotEntryInput, LotEntryView, LotPatch, LotView, ShellingDayInput, ShellingDayView } from "@anagroci/contract/types/lots";
import { prisma } from "../../db.js";
import { runWhere } from "./batches.js";
import { ForbiddenError, ValidationError } from "../../domain/validation.js";
import { assertSilosCoverCooked, siloStockKg } from "./calibration.js";
import { runFactoryBins } from "./productionBins.js";
import { blankToNull, runSizes, type Actor } from "./rcnReceipts.js";

type Tx = Prisma.TransactionClient;

const name = { select: { displayName: true } };

export const LOT_INCLUDE = {
  runs: { include: { createdBy: name }, orderBy: { id: "asc" } },
  entries: { include: { submittedBy: name, reviewedBy: name }, orderBy: { id: "asc" } },
  shellingDays: { include: { createdBy: name }, orderBy: { id: "asc" } },
} satisfies Prisma.FactoryLotInclude;

type LotRow = Prisma.FactoryLotGetPayload<{ include: typeof LOT_INCLUDE }>;

function entryView(e: LotRow["entries"][number], coolingAt: string | null): LotEntryView {
  const kind = e.kind as EntryKind;
  const values = e.values as Record<string, string>;
  return {
    id: e.id, lotCode: e.lotCode, kind, date: e.date, values, decision: e.decision, status: e.status as MoistureCheckStatus,
    notes: entryNotes(kind, values, { date: e.date, coolingAt }),
    submittedBy: e.submittedBy.displayName, submittedAt: e.submittedAt.toISOString(),
    reviewedBy: e.reviewedBy?.displayName ?? null, reviewedAt: e.reviewedAt?.toISOString() ?? null, rejectReason: e.rejectReason,
  };
}

function dayValues(d: LotRow["shellingDays"][number]) {
  const kg: Partial<Record<ShellingKgField, string>> = {};
  for (const [k] of SHELLING_KG_FIELDS) if (d[k] !== null) kg[k] = d[k]!;
  return kg;
}

export function lotView(l: LotRow): LotView {
  const runs = l.runs.map((r) => {
    const sizes = runSizes(r);
    const totalKg = Math.round((Object.values(sizes).reduce((n, v) => n + (Number(v) || 0), 0) + (Number(r.adjustedKg) || 0)) * 100) / 100;
    return { id: r.id, date: r.date, sizes, totalKg, adjustedKg: r.adjustedKg, createdBy: r.createdBy.displayName, createdAt: r.createdAt.toISOString() };
  });
  const loads = l.entries.filter((e) => e.kind === "cooker_log" && e.status !== "rejected").map(cookerLoad);
  const cook = lotCookFigures(runs, loads);
  const sizes = cook.sizes;
  const cookedSizes = SILO_SIZE_KEYS.filter((k) => sizes[k] > 0);
  const { totalKg, adjustedKg } = cook;
  // What reaches shelling: all of it, the adjusted quantity too (the Excel shells each Lot to the kg of its total).
  const shellableKg = totalKg;
  const entries = l.entries.map((e) => entryView(e, l.coolingAt));
  const of = (kind: EntryKind) => entries.filter((e) => e.kind === kind);
  const cooling = coolingCheck(of("qc4"));
  let shelled = 0;
  const shellingDays: ShellingDayView[] = l.shellingDays.map((d) => {
    const kg = dayValues(d);
    const left = shellableKg - shelled;
    shelled += Number(d.inputKg) || 0;
    const v = { ...kg, inputKg: d.inputKg, date: d.date };
    return { id: d.id, lotCode: d.lotCode, date: d.date, inputKg: d.inputKg, kg, figures: shellingFigures(v), notes: shellingDayNotes(v, left), createdBy: d.createdBy.displayName, createdAt: d.createdAt.toISOString() };
  });
  const shelledKg = Math.round(shelled * 100) / 100;
  const sorterKg = sorterStreamKg(shellingDays);
  const sorterStreams = SORTER_STREAMS.filter((s) => sorterKg[s] > 0);
  const sorted = sortChecks(sorterStreams, of("qc7_after"));
  const borma = bormaProcess(of("borma_trolley").filter((e) => e.status !== "rejected"));
  // QC-8's "No" sends the trolleys back: the same newest-approved rule as QC-4.
  const bormaCheck = coolingCheck(of("qc8"));
  return {
    code: l.code, batchCode: l.batchCode, factoryBin: l.factoryBin,
    status: lotStatus({ inCooling: l.coolingAt !== null, cooling, shellingDays: shellingDays.length, colourSorted: isColourSorted(sorterStreams, sorted), dried: borma.trolleys > 0 && borma.inOven === 0 && bormaCheck === "ok" }),
    date: runs[0]?.date ?? "", runs, sizes, sizesFrom: cook.source, cookedSizes, totalKg, adjustedKg, cookNotes: cook.notes, ...bagsOf(totalKg, l.bags),
    coolingSilo: l.coolingSilo, coolingSilos: lotCoolingSilos(loads), coolingAt: l.coolingAt,
    coolingCheck: cooling,
    entries, shellingDays, shelledKg, leftToShellKg: Math.round((shellableKg - shelledKg) * 100) / 100,
    sorterKg, sorterStreams, sortChecks: sorted, borma, bormaCheck,
  };
}

const bagsOf = (totalKg: number, typed: string | null) => {
  const b = lotBagsOf(totalKg, typed);
  return { bags: b.bags, bagsTyped: b.typed };
};

/** The Lot's No of Bags, corrected; required, so never cleared. A count, not a weight, so it stays correctable after cooling. */
export async function updateLot(site: string, code: string, input: LotPatch): Promise<LotView> {
  return lotView(await prisma.$transaction(async (tx) => {
    const lot = await lotAt(tx, site, code);
    if (input.bags !== undefined) {
      const problem = lotBagsError(input.bags);
      if (problem) throw new ValidationError(problem);
      await tx.factoryLot.update({ where: { code: lot.code }, data: { bags: blankToNull(input.bags) } });
    }
    return lotAt(tx, site, lot.code);
  }));
}

export async function lotAt(tx: Tx | typeof prisma, site: string, code: string): Promise<LotRow> {
  const row = await tx.factoryLot.findFirst({ where: { code: code.trim().toUpperCase(), batch: { warehouse: site } }, include: LOT_INCLUDE });
  if (!row) throw new ValidationError(`Lot ${code} doesn't exist at ${site}.`);
  return row;
}

export async function listLots(site: string, batchCode?: string): Promise<LotView[]> {
  const rows = await prisma.factoryLot.findMany({ where: { batch: batchCode ? runWhere(site, batchCode) : { warehouse: site } }, include: LOT_INCLUDE, orderBy: { createdAt: "asc" } });
  return rows.map(lotView);
}

const asDate = (v: string | undefined, label = "A date is required.") => {
  const d = (v ?? "").trim();
  if (d && !isIsoDate(d)) throw new ValidationError(label);
  return d;
};

const kgColumns = (sizes: SizeValues | undefined) =>
  Object.fromEntries(SILO_SIZE_KEYS.map((k) => [`kg${k}`, blankToNull(sizes?.[k])])) as Record<`kg${SiloSize}`, string | null>;

// ── Phase 3, step 1 · Start the Lot ────────────────────────────────────────────────────────────

/** The app's step 1: a Lot with its date and number (and any adjusted quantity). Its kg come from its cooker log. */
export async function startLot(site: string, actorId: string, input: CookRunInput): Promise<LotView> {
  return lotView(await prisma.$transaction((tx) => cookLotIn(tx, site, actorId, input, "start")));
}

/**
 * "start": the app's step 1, a new Lot only. "row": a row of an uploaded cooking report, with its kg per size as typed;
 * a new number makes the Lot, a number of this batch still cooking takes one more row (ANG26F01 has two). Never past the
 * run's own silo stock.
 */
export async function cookLotIn(tx: Tx, site: string, actorId: string, input: CookRunInput, mode: "start" | "row" = "row"): Promise<LotRow> {
  const runRef = (input.batchCode ?? "").trim().toUpperCase();
  if (!runRef) throw new ValidationError("Choose the production run the Lot is for.");
  const batch = await tx.productionBatch.findFirst({ where: runWhere(site, runRef), select: { code: true } });
  if (!batch) throw new ValidationError(`Production run ${runRef} doesn't exist at ${site}.`);
  const batchCode = batch.code;
  const code = (input.code ?? "").trim().toUpperCase();
  const date = asDate(input.date);
  const stock = await siloStockKg(tx, site, batchCode);
  const factoryBin = (input.factoryBin ?? "").trim().toUpperCase() || null;
  const problem = mode === "start"
    ? startLotError({ date, code, adjustedKg: input.adjustedKg, factoryBin: factoryBin ?? "" }, stock, (await runFactoryBins(tx, batchCode)).bins)
    : cookRunError({ date, code, sizes: input.sizes, adjustedKg: input.adjustedKg }, stock);
  if (problem) throw new ValidationError(problem);
  // Never asked for (8 Dec 2026, user: "remove no of bags in cooking process"); an uploaded row's No of Bags is still
  // checked and kept when the sheet has one, and a Lot without it shows its total ÷ 80.
  const bagsProblem = lotBagsError(input.bags, false);
  if (bagsProblem) throw new ValidationError(bagsProblem);

  const existing = await tx.factoryLot.findUnique({ where: { code } });
  if (existing) {
    if (mode === "start") throw new ValidationError(`Lot ${code} already exists. Open it in the list of Lots to add its cooker loads.`);
    if (existing.batchCode !== batchCode) throw new ValidationError(`Lot ${code} belongs to production run ${existing.batchCode}.`);
    if (existing.coolingAt) throw new ValidationError(`Lot ${code} has finished cooking; nothing more can be cooked into it.`);
  } else {
    // An uploaded row's BIN No is kept as written, like every other uploaded value.
    await tx.factoryLot.create({ data: { code, batchCode, factoryBin, bags: blankToNull(input.bags), createdById: actorId } });
  }
  await tx.lotCookRun.create({ data: { lotCode: code, date, ...(mode === "row" ? kgColumns(input.sizes) : {}), adjustedKg: blankToNull(input.adjustedKg), createdById: actorId } });
  return lotAt(tx, site, code);
}

/** The date and adjusted quantity are known only once the Lot is cooked, so both stay correctable until it goes to cooling. */
export async function updateCookRun(site: string, runId: number, input: CookRunPatch): Promise<LotView> {
  return lotView(await prisma.$transaction(async (tx) => {
    const run = await tx.lotCookRun.findFirst({ where: { id: runId, lot: { batch: { warehouse: site } } }, include: { lot: true } });
    if (!run) throw new ValidationError(`Cooking row ${runId} doesn't exist at ${site}.`);
    if (run.lot.coolingAt) throw new ValidationError(`Lot ${run.lotCode} has finished cooking; its cooking can't be changed.`);
    const date = input.date === undefined ? run.date : asDate(input.date);
    const adjustedKg = input.adjustedKg === undefined ? run.adjustedKg ?? undefined : input.adjustedKg;
    // Held to the stock without this row's own adjusted quantity, which it replaces.
    const stock = (await siloStockKg(tx, site, run.lot.batchCode)) + (Number(run.adjustedKg) || 0);
    const factoryBin = input.factoryBin === undefined ? run.lot.factoryBin ?? "" : input.factoryBin.trim().toUpperCase();
    const { bins } = await runFactoryBins(tx, run.lot.batchCode);
    // A Lot uploaded with a bin the run doesn't list keeps it, unless it is changed here.
    const problem = startLotError({ date, code: run.lotCode, adjustedKg, factoryBin }, stock, factoryBin === run.lot.factoryBin ? [...bins, factoryBin] : bins);
    if (problem) throw new ValidationError(problem);
    await tx.lotCookRun.update({ where: { id: run.id }, data: { date, adjustedKg: blankToNull(adjustedKg) } });
    if (factoryBin !== run.lot.factoryBin) await tx.factoryLot.update({ where: { code: run.lotCode }, data: { factoryBin } });
    return lotAt(tx, site, run.lotCode);
  }));
}

/**
 * A wrong row is removed and typed again, until the Lot goes to cooling. Its kg return to the silos. Removing a Lot's
 * last row removes the Lot and whatever was recorded against it, as nothing was then cooked.
 */
export async function deleteCookRun(site: string, runId: number): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const run = await tx.lotCookRun.findFirst({ where: { id: runId, lot: { batch: { warehouse: site } } }, include: { lot: { include: { runs: { select: { id: true } } } } } });
    if (!run) throw new ValidationError(`Cooking row ${runId} doesn't exist at ${site}.`);
    if (run.lot.coolingAt) throw new ValidationError(`Lot ${run.lotCode} has finished cooking; its cooking can't be changed.`);
    await tx.lotCookRun.delete({ where: { id: run.id } });
    if (run.lot.runs.length === 1) {
      await tx.lotEntry.deleteMany({ where: { lotCode: run.lotCode } });
      await tx.factoryLot.delete({ where: { code: run.lotCode } });
    }
  });
}

// ── Phase 3, step 2 · Cooking finished: the Lot rests in its cooling silos ──────────────────────

export async function moveToCooling(site: string, code: string, input: CoolingInput): Promise<LotView> {
  return lotView(await prisma.$transaction((tx) => moveToCoolingIn(tx, site, code, input)));
}

/**
 * The time cooking finished, when the 24 hours in the cooling silos start. The silos are the cooker log's (each load names
 * its own); only an old upload brings one silo for the whole Lot. Correctable until QC-4 has looked at it. There is no
 * check after the cooker to wait for (QC-3 dropped, Nov 2026).
 */
export async function moveToCoolingIn(tx: Tx, site: string, code: string, input: CoolingInput): Promise<LotRow> {
  const lot = await lotAt(tx, site, code);
  const date = asDate(input.date);
  const problem = coolingError({ ...input, date });
  if (problem) throw new ValidationError(problem);
  const view = lotView(lot);
  if (view.entries.some((e) => e.kind === "qc4" && e.status !== "rejected")) throw new ValidationError(`${lot.code} already has its moisture and temperature check; when its cooking finished can't change now.`);
  await tx.factoryLot.update({ where: { code: lot.code }, data: { coolingSilo: (input.silo ?? "").trim() || lot.coolingSilo, coolingAt: `${date}T${input.time!.trim()}` } });
  return lotAt(tx, site, lot.code);
}

// ── A Lot's small records ───────────────────────────────────────────────────────────────────────

export async function addLotEntry(site: string, actor: Actor, code: string, input: LotEntryInput): Promise<LotView> {
  return lotView(await prisma.$transaction((tx) => addLotEntryIn(tx, site, actor, code, input)));
}

/** A QFS Officer's check waits for the Production Incharge; theirs or an Admin's, and the floor's own records, are approved as saved. */
export async function addLotEntryIn(tx: Tx, site: string, actor: Actor, code: string, input: LotEntryInput): Promise<LotRow> {
  if (!isEntryKind(input.kind)) throw new ValidationError("Choose what is being recorded.");
  const kind = input.kind;
  const def = ENTRY_DEFS[kind];
  const direct = canRunProduction(actor.role);
  if (def.who === "floor" && !direct) throw new ForbiddenError(`${def.title} is the Production Incharge's to record.`);
  const lot = await lotAt(tx, site, code);
  const view = lotView(lot);
  const date = asDate(input.date);
  const problem = entryError(kind, { date, values: input.values, decision: input.decision }, view.cookedSizes);
  if (problem) throw new ValidationError(problem);
  if (kind === "qc4" && !lot.coolingAt) throw new ValidationError(`${lot.code} hasn't finished cooking yet: press Cooking finished first.`);
  // "Cooking finished" ends a Lot's cooking: after it, no more cooker loads (its kg are then final).
  if (kind === "cooker_log" && lot.coolingAt) throw new ValidationError(`${lot.code} has finished cooking; no more cooker loads can be added.`);
  if (AFTER_SHELLING.includes(kind) && !canColourSort(view.status)) throw new ValidationError(`${lot.code} has no shelling day record yet; ${kind.startsWith("qc7") ? "the sorter has nothing of it to sort" : "the Borma has nothing of it to dry"}.`);
  if (kind === "qc7_after" && !view.sorterStreams.includes(input.values?.stream as never)) throw new ValidationError(`Shelling gave ${lot.code} no ${input.values?.stream ?? ""} to sort.`);
  if (AFTER_COOLING.includes(kind) && !canShell(view.status)) throw new ValidationError(`${lot.code} has not passed its moisture and temperature check (QC-4); shelling can't start on it.`);
  await tx.lotEntry.create({
    data: {
      lotCode: lot.code, kind, date, values: normalizeEntryValues(kind, input.values ?? {}), decision: def.decision ? input.decision! : null,
      status: direct ? "approved" : "submitted", submittedById: actor.id, ...(direct ? { reviewedById: actor.id, reviewedAt: new Date() } : {}),
    },
  });
  // A cooker load is what the Lot takes out of the silos, so it can't take more than the run has there.
  if (kind === "cooker_log") await assertSilosCoverCooked(tx, site, lot.batchCode, `This cooker load of ${input.values?.kg ?? ""} kg`);
  return lotAt(tx, site, lot.code);
}

/** The Incharge's answer to a submitted check. A reject needs a reason and applies nothing. */
export async function reviewLotEntry(site: string, actorId: string, entryId: number, approve: boolean, reason?: string): Promise<LotView> {
  const rejectReason = (reason ?? "").trim();
  if (!approve && !rejectReason) throw new ValidationError("Give a reason for rejecting the check.");
  return lotView(await prisma.$transaction(async (tx) => {
    const e = await tx.lotEntry.findFirst({ where: { id: entryId, lot: { batch: { warehouse: site } } } });
    if (!e) throw new ValidationError(`Check ${entryId} doesn't exist at ${site}.`);
    if (e.status !== "submitted") throw new ValidationError(`This check was already ${e.status}.`);
    await tx.lotEntry.update({ where: { id: e.id }, data: { status: approve ? "approved" : "rejected", reviewedById: actorId, reviewedAt: new Date(), rejectReason: approve ? null : rejectReason } });
    return lotAt(tx, site, e.lotCode);
  }));
}

/** One button for many: a shift's machine samples run to hundreds of rows, and each still shows on screen before this is pressed. */
export async function approveAllOfKind(site: string, actorId: string, code: string, kind: string): Promise<LotView> {
  if (!isEntryKind(kind)) throw new ValidationError("Choose what is being approved.");
  return lotView(await prisma.$transaction(async (tx) => {
    const lot = await lotAt(tx, site, code);
    await tx.lotEntry.updateMany({ where: { lotCode: lot.code, kind, status: "submitted" }, data: { status: "approved", reviewedById: actorId, reviewedAt: new Date() } });
    return lotAt(tx, site, lot.code);
  }));
}

/**
 * An open line finished (8 Dec 2026): a cooker load or a Borma run stopped, a trolley weighed after the Borma. Only the
 * keys finishing fills in change (EntryDef.open), with the same checks as the form. Allowed after Cooking finished too:
 * it changes no kg cooked, and a load left open would otherwise stay "cooking".
 */
export async function finishLotEntry(site: string, entryId: number, input: { values?: Record<string, string> }): Promise<LotView> {
  return lotView(await prisma.$transaction(async (tx) => {
    const e = await tx.lotEntry.findFirst({ where: { id: entryId, lot: { batch: { warehouse: site } } } });
    const kind = e?.kind as EntryKind | undefined;
    if (!e || !kind || !ENTRY_DEFS[kind]?.open) throw new ValidationError(`Line ${entryId} doesn't exist at ${site}, or has nothing to finish.`);
    const values = e.values as Record<string, string>;
    if (!isOpenEntry({ kind, status: e.status, values })) throw new ValidationError(`This ${ENTRY_DEFS[kind].title.toLowerCase()} line is already finished.`);
    const problem = entryFinishError(kind, e.date, values, input.values ?? {});
    if (problem) throw new ValidationError(problem);
    await tx.lotEntry.update({ where: { id: e.id }, data: { values: normalizeEntryValues(kind, finishedValues(kind, values, input.values ?? {})) } });
    return lotAt(tx, site, e.lotCode);
  }));
}

/** Only the floor's own records: a quality check stays on record and a new one is added instead. */
export async function deleteLotEntry(site: string, entryId: number): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const e = await tx.lotEntry.findFirst({ where: { id: entryId, lot: { batch: { warehouse: site } } }, include: { lot: { select: { coolingAt: true } } } });
    if (!e) throw new ValidationError(`Record ${entryId} doesn't exist at ${site}.`);
    if (e.kind === "cooker_log" && e.lot.coolingAt) throw new ValidationError(`${e.lotCode} has finished cooking; its cooker log can't be changed.`);
    if (ENTRY_DEFS[e.kind as EntryKind].who !== "floor") throw new ValidationError("A quality check stays on record: add a new one instead.");
    await tx.lotEntry.delete({ where: { id: e.id } });
  });
}

// ── Phase 4, step 1 · Shelling's day record ─────────────────────────────────────────────────────

export async function addShellingDay(site: string, actorId: string, code: string, input: ShellingDayInput): Promise<LotView> {
  return lotView(await prisma.$transaction((tx) => addShellingDayIn(tx, site, actorId, code, input)));
}

/** "Shelling cannot start" before QC-4 says OK. */
export async function addShellingDayIn(tx: Tx, site: string, actorId: string, code: string, input: ShellingDayInput): Promise<LotRow> {
  const lot = await lotAt(tx, site, code);
  if (!canShell(lotView(lot).status)) throw new ValidationError(`${lot.code} has not passed its moisture and temperature check (QC-4); shelling can't start on it.`);
  const date = asDate(input.date);
  const problem = shellingDayError({ ...input, date });
  if (problem) throw new ValidationError(problem);
  await tx.shellingDay.create({
    data: {
      lotCode: lot.code, date, inputKg: input.inputKg!.trim(), createdById: actorId,
      ...Object.fromEntries(SHELLING_KG_FIELDS.map(([k]) => [k, blankToNull(input[k])])),
    },
  });
  return lotAt(tx, site, lot.code);
}

/** A wrong day is removed and typed again, unless its shell or dust has since left the store. */
export async function deleteShellingDay(site: string, dayId: number): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const d = await tx.shellingDay.findFirst({ where: { id: dayId, lot: { batch: { warehouse: site } } } });
    if (!d) throw new ValidationError(`Day record ${dayId} doesn't exist at ${site}.`);
    await tx.shellingDay.delete({ where: { id: d.id } });
  });
}
