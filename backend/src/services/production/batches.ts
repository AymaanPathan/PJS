/**
 * Production Phase 0: batches — which of the factory's warehouse bins will be processed next.
 *
 * The bins and their stock come straight from procurement (contract's warehouseBinStock over the
 * site's receipts), so a batch always starts from what procurement actually recorded, and every
 * batch bin leads back to the Lots in it, their trucks and suppliers.
 */
import { Prisma } from "@prisma/client";
import { BATCH_CODE_PATTERN, batchStatus, keptLotsByBin, planBatch, type WarehouseBinStock } from "@anagroci/contract/domain/productionBatch";
import { MOISTURE_DECISION_LABELS, type MoistureDecision } from "@anagroci/contract/domain/rcnReceipt";
import { weighingTotals } from "@anagroci/contract/domain/rcnWeighing";
import { SIZING_DECISION_LABELS, samplingPointLabel, siloLabel, sizesTotal, type SamplingPoint, type SiloSize, type SizingDecision } from "@anagroci/contract/domain/calibration";
import { ENTRY_DEFS, ENTRY_KINDS, entryFieldText, type EntryKind } from "@anagroci/contract/domain/lotEntries";
import { shellingFigures } from "@anagroci/contract/domain/shelling";
import { isIsoDate } from "@anagroci/contract/domain/dateFormat";
import type { AvailableBin, BatchDetail, BatchHistoryEntry, BatchSummary } from "@anagroci/contract/types/productionBatch";
import { prisma } from "../../db.js";
import { resolveSite } from "../../domain/site.js";
import { ValidationError } from "../../domain/validation.js";
import { listReceipts } from "../receipts.js";
import { siteBinStock } from "../binStock.js";
import { nextProductionRunId, siteOf } from "../ids.js";
import { parseSiteId } from "@anagroci/contract/domain/ids";
import { isUsableSite } from "@anagroci/contract/domain/siteType";

/**
 * Only the record kinds the app still has. A retired kind's saved lines (the uncut check, QTY-1, merged into the line runs
 * on 16 Dec 2026) stay in the database untouched, but nothing reads them: every screen looks a kind up in ENTRY_DEFS.
 */
export const LIVE_ENTRY_KINDS = { kind: { in: [...ENTRY_KINDS] } } satisfies Prisma.LotEntryWhereInput;

/**
 * How anything finds a run at a site: by its system ID (PR-YAK-2026-001) or by the name the team gave it (ANA-03B).
 * Every lookup goes through this, so a workbook or an old link that names a run still reaches it.
 */
export function runWhere(site: string, ref: string) {
  return { warehouse: site, OR: [{ code: ref }, { name: ref }] };
}

/** How a message names a run: its ID, and the name people know it by when it has one — "PR-YAK-2026-003 (ANA-03B)". */
export const runLabel = (code: string, name: string | null) => (name ? `${code} (${name})` : code);

/**
 * The factory site production works at. Production happens only at a FACTORY site (Yakro); a user
 * pinned to another site is refused rather than shown an empty screen. An admin with no site chosen
 * gets the factory, as long as there is exactly one.
 */
export async function productionSite(scoped: string | undefined): Promise<string> {
  if (scoped) {
    // A production run belongs to the factory, not to one of its stores, so a store-bound user's runs are their site's.
    const site = (await siteOf(prisma, scoped)) ?? scoped;
    // A Central site, by the type set in Masters (contract's canAccessProduction) — not by its Village/Regional/Factory kind.
    const row = await prisma.warehouse.findUnique({ where: { name: site }, select: { type: true, site: true, code: true } });
    if (!row || !isUsableSite(row) || row.type !== "CENTRAL") throw new ValidationError(`Production runs at a Central warehouse; ${scoped} isn't one.`);
    return site;
  }
  const factories = await prisma.warehouse.findMany({ where: { type: "CENTRAL", site: null, code: { not: null } }, select: { name: true } });
  if (factories.length !== 1) throw new ValidationError("Choose which factory (?warehouse=).");
  return factories[0]!.name;
}

/**
 * Stock of every bin at the site: its own procurement receipts, plus the Lots other sites sent here on a BKT, less the
 * loads production weighed out of it (at their net weight, the same function a load's own page shows).
 */
export async function procurementBinStock(site: string): Promise<Map<string, WarehouseBinStock>> {
  // The same stock the Warehouse activities pages show, Bin moves (drying, trucks loaded from Bins) included.
  return siteBinStock(await resolveSite(site), site);
}

/**
 * Which batch each bin is already in. Every batch counts as running until closing exists (Phase 8);
 * when it does, closed batches drop out here and their bins become selectable again.
 */
async function runningBatchOfBins(binCodes?: string[]): Promise<Map<string, string>> {
  const rows = await prisma.productionBatchBin.findMany({
    where: binCodes ? { binCode: { in: binCodes } } : {},
    select: { binCode: true, batchCode: true },
  });
  return new Map(rows.map((r) => [r.binCode, r.batchCode]));
}

/** The New batch screen's list: the site's bins holding stock, plus bins already in a batch (greyed out). */
export async function listAvailableBins(site: string): Promise<AvailableBin[]> {
  const stock = await procurementBinStock(site);
  const kept = keptLotsByBin(await listReceipts(await resolveSite(site)));
  const batchBins = await prisma.productionBatchBin.findMany({ where: { batch: { warehouse: site } }, select: { binCode: true, batchCode: true } });
  const codes = [...new Set([...stock.keys(), ...batchBins.map((b) => b.binCode)])];
  const [master, inBatch] = await Promise.all([
    prisma.bin.findMany({ where: { code: { in: codes } }, select: { code: true, warehouseName: true } }),
    runningBatchOfBins(codes),
  ]);
  const storeOf = new Map(master.map((b) => [b.code, b.warehouseName]));
  return codes
    .map((code) => {
      const s = stock.get(code);
      const lotWarehouses = [...new Set(s?.lots.map((l) => l.warehouse) ?? [])];
      return {
        binCode: code,
        store: lotWarehouses.length ? lotWarehouses.join(" / ") : (storeOf.get(code) ?? null),
        lots: s?.lots ?? [],
        kg: s?.kg ?? 0,
        lotCount: s?.lots.length ?? 0,
        lotsWithoutKg: s?.lots.filter((l) => l.kg === undefined).length ?? 0,
        lotsKept: kept.get(code) ?? 0,
        inBatch: inBatch.get(code) ?? null,
        inMaster: storeOf.has(code),
      };
    })
    .sort((a, b) => b.kg - a.kg || a.binCode.localeCompare(b.binCode));
}

export interface CreateBatchInput {
  /** An optional name for the run (ANA-03B). Never its ID: the ID is always issued by the system. */
  name?: string;
  /** What older clients sent as the name, read the same way. */
  code?: string;
  startDate?: string;
  proposedBy?: string;
  bins?: string[];
}

export async function createBatch(site: string, actorId: string, input: CreateBatchInput) {
  const stock = await procurementBinStock(site);
  return prisma.$transaction((tx) => createBatchIn(tx, site, actorId, input, stock));
}

/**
 * The batch rules, inside the caller's transaction: the New batch screen runs them in one of its own, the
 * production workbook upload in the one that holds the whole file. `stock` is the site's bin stock as
 * procurementBinStock gives it.
 */
export async function createBatchIn(tx: Prisma.TransactionClient, site: string, actorId: string, input: CreateBatchInput, stock: Map<string, WarehouseBinStock>) {
  const startDate = (input.startDate ?? "").trim();
  if (!isIsoDate(startDate)) throw new ValidationError("A start date is required.");
  // Every run gets a system ID (PR-YAK-2026-001), like a truck's REC- ID. A name given (the production workbook's
  // "Batch Name" column, e.g. ANA-03B) is kept beside it, so the team can keep calling it that and a re-uploaded
  // file still finds the same run.
  const name = (input.name ?? input.code ?? "").trim().toUpperCase() || null;
  if (name && !BATCH_CODE_PATTERN.test(name)) throw new ValidationError(`"${name}" can only use letters, digits and - _ .`);
  if (name && parseSiteId(name)?.kind === "PR") throw new ValidationError(`${name} looks like a production run ID. IDs are issued by the system; give a name, or leave it empty.`);
  const binCodes = [...new Set((input.bins ?? []).map((b) => String(b).trim().toUpperCase()).filter(Boolean))];
  if (binCodes.length === 0) throw new ValidationError("Pick at least one warehouse bin.");

  {
    // Lock the chosen bins, so two batches created at the same moment can't both take the same bin.
    const locked = await tx.$queryRaw<{ code: string }[]>`SELECT code FROM "Bin" WHERE code IN (${Prisma.join(binCodes)}) FOR UPDATE`;
    const missing = binCodes.filter((c) => !locked.some((l) => l.code === c));
    if (missing.length) throw new ValidationError(`Not in Masters › Bins: ${missing.join(", ")}. Add the bin there first.`);

    // A Bin filled by a move or by sun drying holds kg and no Lot of its own: that is stock too.
    const empty = binCodes.filter((c) => !stock.get(c)?.lots.length && !((stock.get(c)?.kg ?? 0) > 0));
    if (empty.length) throw new ValidationError(`No procurement stock in ${empty.join(", ")} at ${site}.`);

    // Lots but no kg (GRN weight blank, a split, a BKT weighed with other Lots): the run would plan 0 t. Fix the trucks first.
    const noKg = binCodes.filter((c) => !stock.get(c)!.kg);
    if (noKg.length) {
      const trucks = (c: string) => [...new Set(stock.get(c)!.lots.map((l) => l.transferId ?? l.receiptId))].join(", ");
      throw new ValidationError(noKg.map((c) => `${c} has no net stock: record the weight on ${trucks(c)} first`).join("; ") + ".");
    }

    const taken = await tx.productionBatchBin.findMany({ where: { binCode: { in: binCodes } }, select: { binCode: true, batchCode: true, batch: { select: { name: true } } } });
    if (taken.length) throw new ValidationError(taken.map((t) => `${t.binCode} is already in production run ${runLabel(t.batchCode, t.batch.name)}`).join("; ") + ".");

    if (name && (await tx.productionBatch.findFirst({ where: { warehouse: site, name }, select: { code: true } }))) throw new ValidationError(`A production run named ${name} already exists.`);

    const code = await nextProductionRunId(tx, site, startDate);
    await tx.productionBatch.create({
      data: {
        code,
        name,
        warehouse: site,
        startDate,
        proposedBy: (input.proposedBy ?? "").trim() || null,
        createdById: actorId,
        bins: { create: binCodes.map((binCode) => ({ binCode, plannedKg: new Prisma.Decimal(stock.get(binCode)!.kg) })) },
      },
    });
    return code;
  }
}

const BATCH_INCLUDE = {
  bins: true,
  createdBy: { select: { displayName: true } },
  rcnReceipts: {
    select: {
      btmNo: true, binCode: true, createdAt: true, createdBy: { select: { displayName: true } },
      moistureChecks: {
        select: {
          point: true, moisture: true, decision: true, status: true, submittedById: true, reviewedById: true, submittedAt: true, reviewedAt: true, rejectReason: true,
          submittedBy: { select: { displayName: true } }, reviewedBy: { select: { displayName: true } },
        },
      },
      pallets: { select: { grossKg: true, bags: true, bagsKg: true } },
      emptyPallets: { select: { weightKg: true } },
      dustKg: true, voidsKg: true, finalisedAt: true, finalisedBy: { select: { displayName: true } },
    },
    orderBy: { createdAt: "asc" },
  },
  dayEnds: {
    select: {
      date: true, factoryBin: true, dustKg: true, voidsKg: true, bagsKg: true, savedAt: true, savedBy: { select: { displayName: true } },
      emptyPallets: { select: { weightKg: true } },
    },
  },
  takeOuts: { select: { id: true, date: true, factoryBin: true, kg: true, createdAt: true, createdBy: { select: { displayName: true } } } },
  sizingChecks: {
    select: {
      point: true, decision: true, status: true, submittedById: true, reviewedById: true, submittedAt: true, reviewedAt: true, rejectReason: true,
      submittedBy: { select: { displayName: true } }, reviewedBy: { select: { displayName: true } },
      manualCalibrations: { select: { fromSize: true, toSize: true, kg: true, createdAt: true, createdBy: { select: { displayName: true } } } },
    },
  },
  lots: {
    select: {
      code: true, factoryBin: true, coolingSilo: true, coolingAt: true, createdAt: true, createdBy: { select: { displayName: true } },
      runs: { select: { createdAt: true, createdBy: { select: { displayName: true } }, kgApp: true, kgAp: true, kgA: true, kgAB: true, kgB: true, kgBC: true, kgC: true, kgD: true, kgE: true, adjustedKg: true } },
      entries: {
        where: LIVE_ENTRY_KINDS,
        select: {
          kind: true, values: true, decision: true, status: true, submittedById: true, reviewedById: true, submittedAt: true, reviewedAt: true, rejectReason: true,
          submittedBy: { select: { displayName: true } }, reviewedBy: { select: { displayName: true } },
        },
      },
      shellingDays: { select: { inputKg: true, wholesKg: true, piecesKg: true, rejectionKg: true, oilKg: true, blackRejectionKg: true, shellDustKg: true, createdAt: true, createdBy: { select: { displayName: true } } } },
    },
  },
} satisfies Prisma.ProductionBatchInclude;

type BatchRow = Prisma.ProductionBatchGetPayload<{ include: typeof BATCH_INCLUDE }>;

function toSummary(b: BatchRow): BatchSummary {
  const plan = planBatch(b.bins.map((x) => Number(x.plannedKg)), b.startDate);
  return {
    code: b.code,
    name: b.name,
    warehouse: b.warehouse,
    startDate: b.startDate,
    proposedBy: b.proposedBy,
    createdBy: b.createdBy.displayName,
    createdAt: b.createdAt.toISOString(),
    status: batchStatus(b.rcnReceipts.length),
    plannedKg: plan.plannedKg,
    days: plan.days,
    endDate: plan.endDate ?? null,
    binCodes: b.bins.map((x) => x.binCode).sort(),
  };
}

export async function listBatches(site: string): Promise<BatchSummary[]> {
  const rows = await prisma.productionBatch.findMany({ where: { warehouse: site }, include: BATCH_INCLUDE, orderBy: { createdAt: "desc" } });
  return rows.map(toSummary);
}

const tonnes = (kg: number) => `${(kg / 1000).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} t`;

/**
 * One run, as its page reads it. `factory: false` is the warehouse team's view (18 Nov 2026: it sees its loads, nothing
 * after them): the History keeps the loads, their checks, weighing and acceptance, and leaves out the silos and the Lots.
 */
export async function getBatch(site: string, code: string, { factory = true }: { factory?: boolean } = {}): Promise<BatchDetail | null> {
  const row = await prisma.productionBatch.findFirst({ where: runWhere(site, code), include: BATCH_INCLUDE });
  if (!row) return null;
  const stock = await procurementBinStock(site);
  const summary = toSummary(row);

  const bins = row.bins
    .map((b) => {
      const s = stock.get(b.binCode);
      return { binCode: b.binCode, plannedKg: Number(b.plannedKg), currentKg: s?.kg ?? 0, issuedKg: s?.issuedKg ?? 0, lots: s?.lots ?? [] };
    })
    .sort((a, b) => b.plannedKg - a.plannedKg);

  // Read off the records themselves (the batch, its receipts and their checks), not kept as a second log.
  const history: BatchHistoryEntry[] = [
    { at: summary.createdAt, text: `Batch created with ${bins.length} bin${bins.length === 1 ? "" : "s"} (${tonnes(summary.plannedKg)})`, actor: summary.createdBy },
    ...row.rcnReceipts.flatMap((r, i) => [
      {
        at: r.createdAt.toISOString(),
        text: i === 0 ? `First RCN Receipt, BTM ${r.btmNo} from ${r.binCode}: batch In process` : `RCN Receipt BTM ${r.btmNo} from ${r.binCode}`,
        actor: r.createdBy.displayName,
      },
      ...r.moistureChecks.flatMap((c) => moistureHistory(r.btmNo, c)),
      ...(r.finalisedAt ? [weighedHistory(r)] : []),
    ]),
    // Production bins (1 Dec 2026): each day's closing weights, and each take-out for calibration.
    ...(factory ? row.dayEnds : []).map((d) => ({
      at: d.savedAt.toISOString(),
      text: `Day-end weights of production bin ${d.factoryBin} on ${d.date}: empty pallets ${kgText(d.emptyPallets.reduce((n, s) => n + (Number(s.weightKg) || 0), 0))}${d.bagsKg ? `, jute bags ${kgText(Number(d.bagsKg))}` : ""}${d.dustKg ? `, dust ${kgText(Number(d.dustKg))}` : ""}${d.voidsKg ? `, voids ${kgText(Number(d.voidsKg))}` : ""}`,
      actor: d.savedBy.displayName,
    })),
    ...(factory ? row.takeOuts : []).map((t) => ({
      at: t.createdAt.toISOString(),
      text: `${kgText(Number(t.kg))} sent from production bin ${t.factoryBin} to the silos (${t.date})`,
      actor: t.createdBy.displayName,
    })),
    ...(factory ? row.sizingChecks : []).flatMap((c) => [
      ...reviewedHistory(
        `Sizing check (QC-2), ${samplingPointLabel(c.point as SamplingPoint)}: ${SIZING_DECISION_LABELS[c.decision as SizingDecision]}`,
        "Sizing check",
        c,
      ),
      ...c.manualCalibrations.map((m) => ({
        at: m.createdAt.toISOString(),
        text: `Re-sized by hand: ${kgText(Number(m.kg))} from silo ${siloLabel(m.fromSize as SiloSize)} to ${siloLabel(m.toSize as SiloSize)}`,
        actor: m.createdBy.displayName,
      })),
    ]),
    ...(factory ? row.lots : []).flatMap(lotHistory),
  ].sort((a, b) => b.at.localeCompare(a.at));

  return { ...summary, bins, history };
}

/** For the procurement Bin page: the batch a bin has been put in, if any. */
export async function batchOfBin(binCode: string): Promise<{ batchCode: string; plannedKg: number } | null> {
  const row = await prisma.productionBatchBin.findFirst({ where: { binCode }, select: { batchCode: true, plannedKg: true } });
  return row ? { batchCode: row.batchCode, plannedKg: Number(row.plannedKg) } : null;
}

type CheckForHistory = BatchRow["rcnReceipts"][number]["moistureChecks"][number];

/** A floor record is one line; a check reads like any other. Machine samples run to hundreds, so only checks with a decision are told one by one. */
function lotHistory(l: BatchRow["lots"][number]): BatchHistoryEntry[] {
  return [
    ...l.runs.map((r) => {
      const sized = sizesTotal({ App: r.kgApp ?? undefined, Ap: r.kgAp ?? undefined, A: r.kgA ?? undefined, AB: r.kgAB ?? undefined, B: r.kgB ?? undefined, BC: r.kgBC ?? undefined, C: r.kgC ?? undefined, D: r.kgD ?? undefined, E: r.kgE ?? undefined });
      const adjusted = Number(r.adjustedKg) > 0 ? `${sized > 0 ? ", plus" : ","} ${kgText(Number(r.adjustedKg))} adjusted quantity` : "";
      // A Lot started in the app has no kg on its row: its cooker loads are its cooking.
      return { at: r.createdAt.toISOString(), text: sized > 0 ? `Lot ${l.code} cooked: ${kgText(sized)}${adjusted}` : `Lot ${l.code} started${l.factoryBin ? ` from production bin ${l.factoryBin}` : ""}${adjusted}`, actor: r.createdBy.displayName };
    }),
    ...(l.coolingAt ? [{ at: l.createdAt.toISOString(), text: `Lot ${l.code} finished cooking at ${l.coolingAt.replace("T", " ")}${l.coolingSilo ? `, cooling silo ${l.coolingSilo}` : ""}`, actor: l.createdBy.displayName }] : []),
    ...l.entries.filter((e) => ENTRY_DEFS[e.kind as EntryKind].decision).flatMap((e) => {
      const def = ENTRY_DEFS[e.kind as EntryKind];
      // Name what the check was about: the stream for QC-7.
      const about_ = def.fields.find((f) => f.type === "size") ?? def.fields.find((f) => f.key === "stream");
      const about = about_ ? `, ${entryFieldText(about_, (e.values as Record<string, string>)[about_.key])}` : "";
      const said = e.decision === "ok" ? def.decision!.ok : def.decision!.no;
      return reviewedHistory(`Lot ${l.code} ${def.check}${about}: ${said}`, `Lot ${l.code} ${def.check}`, e);
    }),
    ...l.shellingDays.map((d) => {
      const f = shellingFigures({ inputKg: d.inputKg, wholesKg: d.wholesKg ?? "", piecesKg: d.piecesKg ?? "", rejectionKg: d.rejectionKg ?? "", oilKg: d.oilKg ?? "", blackRejectionKg: d.blackRejectionKg ?? "", shellDustKg: d.shellDustKg ?? "" });
      return { at: d.createdAt.toISOString(), text: `Lot ${l.code} shelled: ${kgText(Number(d.inputKg))} in, ${kgText(f.finalKg)} kernels (${f.yieldPct.toFixed(2)} % good), ${kgText(f.shellKg)} shell`, actor: d.createdBy.displayName };
    }),
  ];
}

const kgText = (kg: number) => `${kg.toLocaleString("en-US", { maximumFractionDigits: 2 })} kg`;

/** One entry when the final weight is saved, not one per pallet: 50–100 pallet rows would drown the history. */
const loadTotals = (r: BatchRow["rcnReceipts"][number]) =>
  weighingTotals(r.pallets, { emptyPallets: r.emptyPallets, dustKg: r.dustKg ?? undefined, voidsKg: r.voidsKg ?? undefined });

function weighedHistory(r: BatchRow["rcnReceipts"][number]): BatchHistoryEntry {
  const t = loadTotals(r);
  return {
    at: r.finalisedAt!.toISOString(),
    text: `BTM ${r.btmNo} weighed: ${t.pallets} pallet${t.pallets === 1 ? "" : "s"}, net ${kgText(t.netKg)} out of ${r.binCode}, ${kgText(t.toSilosKg)} into the silos`,
    actor: r.finalisedBy?.displayName ?? null,
  };
}

/**
 * A check is one entry when the Incharge/Admin entered it directly, two (submitted, then reviewed) otherwise.
 * Only a direct entry is reviewed by its own author: a submitter can't approve.
 */
function moistureHistory(btmNo: string, c: CheckForHistory): BatchHistoryEntry[] {
  // The intake check reads as it always has; the one at issue says so (4 Dec 2026).
  const at = c.point === "issue" ? " at issue" : "";
  return reviewedHistory(`BTM ${btmNo} moisture${at} ${c.moisture} %, ${MOISTURE_DECISION_LABELS[c.decision as MoistureDecision]}`, `BTM ${btmNo} moisture check${at}`, c);
}

type ReviewedForHistory = Pick<CheckForHistory, "status" | "submittedById" | "reviewedById" | "submittedAt" | "reviewedAt" | "rejectReason" | "submittedBy" | "reviewedBy">;

/** A moisture check and a QC-2 sizing check read the same way in the history. */
function reviewedHistory(what: string, name: string, c: ReviewedForHistory): BatchHistoryEntry[] {
  const direct = c.reviewedById === c.submittedById;
  if (direct) return [{ at: c.submittedAt.toISOString(), text: what, actor: c.submittedBy.displayName }];
  const entries: BatchHistoryEntry[] = [{ at: c.submittedAt.toISOString(), text: `${what}: submitted for approval`, actor: c.submittedBy.displayName }];
  if (c.reviewedAt) {
    entries.push({
      at: c.reviewedAt.toISOString(),
      text: c.status === "approved" ? `${name} approved` : `${name} rejected: ${c.rejectReason ?? ""}`,
      actor: c.reviewedBy?.displayName ?? null,
    });
  }
  return entries;
}
