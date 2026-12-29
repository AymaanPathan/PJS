/**
 * Production Phase 1: RCN Receipts — a load arriving on the production floor from one bin of a batch, with its BTM slip —
 * and its quality check. Weighing is rcnWeighing.ts. Three teams work on a load side by side (user, 30 Nov 2026): the
 * warehouse records it and asks for its quality, the QFS Officer checks it, production weighs it. No team's step waits for
 * another's, and nobody accepts the load after (1 Dec 2026): its final weight is what puts it in the silos.
 */
import type { Prisma } from "@prisma/client";
import type { Role } from "@anagroci/contract/data/roles";
import { isIsoDate, todayIso } from "@anagroci/contract/domain/dateFormat";
import {
  CUT_TEST_GRAMS, btmNoProblem, isRcnCheckPoint, rcnFutureLimit, cropYearError, moistureCheckError, moistureCheckRefusal, moistureKor, rcnQualityStatus,
  rcnReceiptStatus, type CutTestGram, type RcnCheckPoint, type MoistureCheckStatus, type MoistureDecision,
} from "@anagroci/contract/domain/rcnReceipt";
import type { MoistureCheck, MoistureCheckInput, RcnFinalWeight, RcnIssue, RcnReceipt, RcnReceiptInput } from "@anagroci/contract/types/rcnReceipt";
import { RCN_ISSUE_FIELDS, rcnIssueFigures, type RcnIssueValues } from "@anagroci/contract/domain/rcnIssue";
import { SILO_SIZE_KEYS, type SizeValues } from "@anagroci/contract/domain/calibration";
import { prisma } from "../../db.js";
import { ValidationError } from "../../domain/validation.js";
import { nextRcnReceiptId } from "../ids.js";
import { runLabel, runWhere } from "./batches.js";
import { loadWeighings, type LoadWeighing } from "@anagroci/contract/domain/dayEndWeights";
import { loadWeighingsOf } from "./productionBins.js";
import { liveLoadRequests, settleLoadRequest, type LoadAsks } from "../qualityRequests.js";

const INCLUDE = {
  createdBy: { select: { displayName: true } },
  moistureChecks: {
    include: { submittedBy: { select: { displayName: true } }, reviewedBy: { select: { displayName: true } } },
    orderBy: { id: "asc" },
  },
  pallets: { include: { weighedBy: { select: { displayName: true } } }, orderBy: { id: "asc" } },
  emptyPallets: { orderBy: { id: "asc" } },
  finalisedBy: { select: { displayName: true } },
  issue: { include: { savedBy: { select: { displayName: true } } } },
} satisfies Prisma.RcnReceiptInclude;

export type Row = Prisma.RcnReceiptGetPayload<{ include: typeof INCLUDE }>;
type CheckRow = Row["moistureChecks"][number];

export type Actor = { id: string; role: Role };

function checkView(c: CheckRow): MoistureCheck {
  const grams: Partial<Record<CutTestGram, string>> = {};
  for (const [key] of CUT_TEST_GRAMS) if (c[key] !== null) grams[key] = c[key];
  return {
    id: c.id,
    point: c.point as RcnCheckPoint,
    moisture: c.moisture,
    nutCount: c.nutCount,
    sampleG: c.sampleG ?? "",
    grams,
    kor: moistureKor({ ...grams, sampleG: c.sampleG ?? undefined }),
    decision: c.decision as MoistureDecision,
    status: c.status as MoistureCheckStatus,
    submittedBy: c.submittedBy.displayName,
    submittedAt: c.submittedAt.toISOString(),
    reviewedBy: c.reviewedBy?.displayName ?? null,
    reviewedAt: c.reviewedAt?.toISOString() ?? null,
    rejectReason: c.rejectReason,
  };
}

/** The warehouse's issue as typed, with the sheet's worked-out columns (contract domain/rcnIssue.ts). */
function issueView(r: Row): RcnIssue | null {
  const i = r.issue;
  if (!i) return null;
  const values = Object.fromEntries(RCN_ISSUE_FIELDS.map((f) => [f, i[f] ?? ""])) as unknown as RcnIssueValues;
  return { ...values, ...rcnIssueFigures(values), savedBy: i.savedBy.displayName, savedAt: i.savedAt.toISOString() };
}

function finalWeightView(r: Row): RcnFinalWeight | null {
  if (!r.finalisedAt) return null;
  return {
    emptyPallets: r.emptyPallets.map((s) => ({ weightKg: s.weightKg, count: s.count ?? "" })),
    dustKg: r.dustKg ?? "",
    voidsKg: r.voidsKg ?? "",
    finalisedBy: r.finalisedBy?.displayName ?? null,
    finalisedAt: r.finalisedAt.toISOString(),
  };
}

/** A cooking row's kg per size, as typed; a blank size is left out. Shared with the silo stock (services/production/calibration.ts). */
export function runSizes(run: Record<`kg${SiloSizeKey}`, string | null>): SizeValues {
  const sizes: SizeValues = {};
  for (const k of SILO_SIZE_KEYS) if (run[`kg${k}`] !== null) sizes[k] = run[`kg${k}`]!;
  return sizes;
}
type SiloSizeKey = (typeof SILO_SIZE_KEYS)[number];


/** The load's facts as the kg rules read them (contract domain/dayEndWeights.ts). */
const factsOf = (r: Row) => ({
  id: r.id, date: r.date, pallets: r.pallets,
  finalWeight: r.finalisedAt ? { emptyPallets: r.emptyPallets, dustKg: r.dustKg ?? undefined, voidsKg: r.voidsKg ?? undefined } : null,
});

/**
 * The load as the screens read it. `ask` is its live quality request (liveLoadRequests), which decides "Waiting for QFS";
 * `weighing` its kg, worked out with the other loads of its day (loadWeighingsOf). Without one, the load is read on its own:
 * right for its own final weight and its pallets, not for a share of a day-end.
 */
export function toView(r: Row, asks: LoadAsks = { intake: null, issue: null }, weighing?: LoadWeighing): RcnReceipt {
  const checks = r.moistureChecks.map(checkView);
  const moistureChecks = checks.filter((c) => c.point === "intake");
  const issueChecks = checks.filter((c) => c.point === "issue");
  const w = weighing ?? loadWeighings([factsOf(r)], []).get(r.id)!;
  return {
    id: r.id,
    batchCode: r.batchCode,
    date: r.date,
    cropYear: r.cropYear,
    btmNo: r.btmNo,
    binCode: r.binCode,
    issue: issueView(r),
    status: rcnReceiptStatus({ pallets: r.pallets.length, finalised: w.closed }),
    quality: rcnQualityStatus(moistureChecks, asks.intake !== null),
    qualityRequest: asks.intake,
    moistureChecks,
    issueChecks,
    issueQuality: rcnQualityStatus(issueChecks, asks.issue !== null),
    issueQualityRequest: asks.issue,
    pallets: r.pallets.map((p, i) => ({
      id: p.id,
      no: i + 1,
      grossKg: p.grossKg,
      bags: p.bags,
      bagsKg: p.bagsKg ?? "",
      factoryBin: p.factoryBin,
      weighedBy: p.weighedBy.displayName,
      weighedAt: p.weighedAt.toISOString(),
    })),
    finalWeight: finalWeightView(r),
    weighing: w,
    createdBy: r.createdBy.displayName,
    createdAt: r.createdAt.toISOString(),
  };
}

/** The site's receipts, newest first; only one batch's when `batchCode` is given. */
export async function listRcnReceipts(site: string, batchCode?: string): Promise<RcnReceipt[]> {
  const rows = await prisma.rcnReceipt.findMany({
    where: { batch: batchCode ? runWhere(site, batchCode) : { warehouse: site } },
    include: INCLUDE,
    orderBy: [{ date: "desc" }, { id: "desc" }],
  });
  const [asks, weighings] = await Promise.all([liveLoadRequests(prisma, rows.map((r) => r.id)), loadWeighingsOf(prisma, rows.map((r) => r.batchCode))]);
  return rows.map((r) => toView(r, asks.get(r.id), weighings.get(r.id)));
}

/** A load as it stands after a change, its live ask and its kg read with it (inside the change's transaction when given one). */
export async function loadView(row: Row, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<RcnReceipt> {
  const [asks, weighings] = await Promise.all([liveLoadRequests(db, [row.id]), loadWeighingsOf(db, [row.batchCode])]);
  return toView(row, asks.get(row.id), weighings.get(row.id));
}

/**
 * "1 load = 1 receipt; 1 receipt = 1 bin; only bins of the chosen batch" (Phase 1 doc). The same BTM from
 * the same bin again is allowed: the doc makes it a warning, shown by the screen before saving.
 */
export async function createRcnReceipt(site: string, actorId: string, input: RcnReceiptInput): Promise<RcnReceipt> {
  const row = await prisma.$transaction((tx) => createRcnReceiptIn(tx, site, actorId, input));
  return loadView(row);
}

/** createRcnReceipt's rules inside the caller's transaction (the production workbook upload shares one). */
export async function createRcnReceiptIn(tx: Prisma.TransactionClient, site: string, actorId: string, input: RcnReceiptInput): Promise<Row> {
  const date = (input.date ?? "").trim();
  if (!isIsoDate(date)) throw new ValidationError("A date is required.");
  // Not in the future (2 Dec 2026), screen and upload alike: one day of slack for a screen in another time zone.
  if (date > rcnFutureLimit(todayIso())) throw new ValidationError("A load can't be dated in the future.");
  const btmNo = (input.btmNo ?? "").trim();
  const btmProblem = btmNoProblem(btmNo);
  if (btmProblem && !btmProblem.soft) throw new ValidationError(`BTM No: ${btmProblem.message}`);
  const binCode = (input.binCode ?? "").trim().toUpperCase();
  if (!binCode) throw new ValidationError("Choose the warehouse bin the load came from.");
  const yearProblem = cropYearError(input.cropYear);
  if (yearProblem) throw new ValidationError(yearProblem);
  const cropYear = (input.cropYear ?? "").trim() || null;
  // The client's sheets never name a run, only the bin. A bin is in one run at a time (createBatchIn refuses a second),
  // so the bin alone finds it: the production workbook leaves the run out, the screen still names it.
  const runRef = (input.batchCode ?? "").trim().toUpperCase() || (await runOfBin(tx, site, binCode));

  {
    const batch = await tx.productionBatch.findFirst({ where: runWhere(site, runRef), select: { code: true, name: true, bins: { select: { binCode: true } } } });
    if (!batch) throw new ValidationError(`Production run ${runRef} doesn't exist at ${site}.`);
    const batchCode = batch.code;
    if (!batch.bins.some((b) => b.binCode === binCode)) throw new ValidationError(`${binCode} is not in production run ${runLabel(batch.code, batch.name)}.`);

    return tx.rcnReceipt.create({
      data: { id: await nextRcnReceiptId(tx, site, date), batchCode, binCode, date, cropYear, btmNo, createdById: actorId },
      include: INCLUDE,
    });
  }
}

async function runOfBin(tx: Prisma.TransactionClient, site: string, binCode: string): Promise<string> {
  const inRun = await tx.productionBatchBin.findFirst({ where: { binCode, batch: { warehouse: site } }, select: { batchCode: true } });
  if (!inRun) throw new ValidationError(`${binCode} isn't in any production run at ${site}. Start a production run with it first.`);
  return inRun.batchCode;
}

/** The load's crop year, given or corrected after the load was recorded (a load made from the tally sheet has none). */
export async function setRcnCropYear(site: string, id: string, cropYear: string | undefined): Promise<RcnReceipt> {
  return loadView(await prisma.$transaction((tx) => setRcnCropYearIn(tx, site, id, cropYear)));
}

export async function setRcnCropYearIn(tx: Prisma.TransactionClient, site: string, id: string, cropYear: string | undefined): Promise<Row> {
  const problem = cropYearError(cropYear);
  if (problem) throw new ValidationError(problem);
  await receiptAt(tx, site, id);
  await tx.rcnReceipt.update({ where: { id }, data: { cropYear: (cropYear ?? "").trim() || null } });
  return receiptAt(tx, site, id);
}

export async function receiptAt(tx: Prisma.TransactionClient, site: string, id: string): Promise<Row> {
  const row = await tx.rcnReceipt.findFirst({ where: { id, batch: { warehouse: site } }, include: INCLUDE });
  if (!row) throw new ValidationError(`RCN Receipt ${id} doesn't exist at ${site}.`);
  return row;
}

export const blankToNull = (v: string | undefined) => ((v ?? "").trim() === "" ? null : v!.trim());

/**
 * The load's quality check. The QFS Officer checks a load the Warehouse Incharge asked for, and the check waits for the
 * Incharge's approval; an Admin's own applies at once (user, 30 Nov 2026: the warehouse initiates, the quality team fills,
 * the Warehouse Incharge approves).
 */
export async function submitMoistureCheck(site: string, actor: Actor, receiptId: string, input: MoistureCheckInput): Promise<RcnReceipt> {
  return prisma.$transaction(async (tx) => loadView(await submitMoistureCheckIn(tx, site, actor, receiptId, input), tx));
}

/** submitMoistureCheck's rules inside the caller's transaction (the production workbook upload shares one). */
export async function submitMoistureCheckIn(
  tx: Prisma.TransactionClient, site: string, actor: Actor, receiptId: string, input: MoistureCheckInput,
  /** approved: saved as approved whoever saves it (a production workbook upload, which needs no approval). */
  opts: { approved?: boolean } = {},
): Promise<Row> {
  const point = (input.point ?? "intake").trim() || "intake";
  if (!isRcnCheckPoint(point)) throw new ValidationError("Say whether the check is at intake or at issue.");
  const values = { ...input, sampleG: blankToNull(input.sampleG) ?? undefined };
  const problem = moistureCheckError(values, point);
  if (problem) throw new ValidationError(problem);

  const receipt = await receiptAt(tx, site, receiptId);
  const direct = opts.approved || actor.role === "admin";
  const view = await loadView(receipt, tx);
  const refusal = moistureCheckRefusal(point === "issue" ? view.issueQuality : view.quality, !direct);
  if (refusal) throw new ValidationError(`${receipt.id}: ${refusal}`);

  const grams = Object.fromEntries(CUT_TEST_GRAMS.map(([key]) => [key, blankToNull(input[key])]));
  await tx.rcnMoistureCheck.create({
    data: {
      rcnReceiptId: receipt.id,
      point,
      moisture: input.moisture!.trim(),
      nutCount: input.nutCount!.trim(),
      sampleG: Object.values(grams).some((g) => g !== null) ? blankToNull(input.sampleG) : null,
      ...grams,
      decision: input.decision!,
      status: direct ? "approved" : "submitted",
      submittedById: actor.id,
      ...(direct ? { reviewedById: actor.id, reviewedAt: new Date() } : {}),
    },
  });
  // An Admin's own check, or an uploaded one, is the quality the ask was waiting for.
  if (direct) await settleLoadRequest(tx, receipt.id, point);
  return receiptAt(tx, site, receipt.id);
}

/**
 * The Warehouse Incharge's answer to a submitted check. A reject needs a reason and applies nothing: the ask stays open, so
 * the check is the QFS Officer's to take again. An approval answers the ask.
 */
export async function reviewMoistureCheck(site: string, actorId: string, checkId: number, approve: boolean, reason?: string): Promise<RcnReceipt> {
  const rejectReason = (reason ?? "").trim();
  if (!approve && !rejectReason) throw new ValidationError("Give a reason for rejecting the check.");

  return prisma.$transaction(async (tx) => {
    const check = await tx.rcnMoistureCheck.findFirst({ where: { id: checkId, rcnReceipt: { batch: { warehouse: site } } } });
    if (!check) throw new ValidationError(`Moisture check ${checkId} doesn't exist at ${site}.`);
    if (check.status !== "submitted") throw new ValidationError(`This check was already ${check.status}.`);
    await tx.rcnMoistureCheck.update({
      where: { id: check.id },
      data: { status: approve ? "approved" : "rejected", reviewedById: actorId, reviewedAt: new Date(), rejectReason: approve ? null : rejectReason },
    });
    if (approve) await settleLoadRequest(tx, check.rcnReceiptId, check.point as RcnCheckPoint);
    return loadView(await receiptAt(tx, site, check.rcnReceiptId), tx);
  });
}
