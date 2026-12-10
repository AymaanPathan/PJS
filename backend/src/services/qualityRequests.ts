/**
 * Live quality requests (27 Nov 2026, user): the Incharge's open drying form asks the QFS Officer at once, and the request
 * stays until the Incharge cancels the form. The rules are the contract's (domain/qualityRequests.ts); this file keeps them.
 *
 * The QFS Officer's reading is always a QualitySubmission, approved or rejected in Approvals (services/qualitySubmissions.ts).
 * Before drying, with no round yet, the check is about the request ("request:<id>"); approved, its reading is kept here and
 * fills the Incharge's form.
 */
import { Prisma } from "@prisma/client";
import {
  CANCELLED_NOTE, LOAD_REQUEST_KIND, isLiveRequest, isQualityRequestKind, parseScope, requestTargetId, scopeFitsKind, scopeKey,
  type QualityRequestKind, type QualityRequestScope, type QualityRequestStatus, type QualityRequestView,
} from "@anagroci/contract/domain/qualityRequests";
import { dryingPhase } from "@anagroci/contract/domain/sunDrying";
import { prisma } from "../db.js";
import { ValidationError } from "../domain/validation.js";
import { dryingRoundName } from "./dryingBatches.js";
import { submitQualityCheck } from "./qualitySubmissions.js";
import { siteOf } from "./ids.js";
import { askQualityProblem, rcnQualityStatus, type MoistureCheckStatus, type MoistureDecision, type RcnCheckPoint, type RcnQualityStatus } from "@anagroci/contract/domain/rcnReceipt";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;
type Person = { id: string; displayName?: string | null };

const INCLUDE = { openedBy: { select: { displayName: true } }, answeredBy: { select: { displayName: true } } } as const;
type Row = Prisma.QualityRequestGetPayload<{ include: typeof INCLUDE }>;
const LIVE = ["open", "answered"];

const notFound = () => Object.assign(new Error("Quality request not found"), { code: "P2025" });

/** A scope from the request, checked against its kind. */
export function readScope(kind: unknown, raw: unknown): { kind: QualityRequestKind; scope: QualityRequestScope } {
  if (!isQualityRequestKind(kind)) throw new ValidationError("Choose which quality check is asked for.");
  const s = raw as Partial<Record<string, unknown>> | null;
  const scope: QualityRequestScope | null =
    s?.kind === "receipt" && typeof s.receiptId === "string" && s.receiptId.trim() ? { kind: "receipt", receiptId: s.receiptId.trim() }
    : s?.kind === "bin" && typeof s.binCode === "string" && s.binCode.trim() ? { kind: "bin", binCode: s.binCode.trim().toUpperCase() }
    : s?.kind === "round" && typeof s.roundId === "string" && s.roundId.trim() ? { kind: "round", roundId: s.roundId.trim() }
    : s?.kind === "load" && typeof s.loadId === "string" && s.loadId.trim() ? { kind: "load", loadId: s.loadId.trim() }
    : null;
  if (!scope || !scopeFitsKind(kind, scope)) throw new ValidationError("Say which truck, Bin, drying round or load the quality check is for.");
  return { kind, scope };
}

/** The load's live ask, by its scope: one open request per load (openQualityRequest finds it again rather than asking twice). */
const loadKey = (loadId: string) => scopeKey({ kind: "load", loadId });

/** Where the form's record is, and how people name it. The route checks the warehouse before anything is written. */
export async function requestTarget(db: Db, scope: QualityRequestScope): Promise<{ warehouse: string; reference: string }> {
  switch (scope.kind) {
    case "receipt": {
      const r = await db.receipt.findUnique({ where: { id: scope.receiptId }, select: { warehouse: true, vehicleNo: true } });
      if (!r) throw notFound();
      const lot = (await db.stageLotAssignment.findUnique({ where: { receiptId: scope.receiptId }, select: { lotNumber: true } }))?.lotNumber;
      return { warehouse: r.warehouse, reference: [`Truck ${scope.receiptId}`, lot && `Lot ${lot}`, r.vehicleNo].filter(Boolean).join(" · ") + ", straight onto the yard" };
    }
    case "bin": {
      const b = await db.bin.findUnique({ where: { code: scope.binCode }, select: { warehouseName: true } });
      if (!b?.warehouseName) throw new ValidationError(`Bin ${scope.binCode} isn't a Bin of a warehouse.`);
      return { warehouse: (await siteOf(db, b.warehouseName)) ?? b.warehouseName, reference: `Drying from Bin ${scope.binCode}` };
    }
    case "round": {
      const b = await db.dryingBatch.findUnique({ where: { id: scope.roundId } });
      if (!b) throw notFound();
      return { warehouse: b.warehouseSite ?? b.warehouse ?? "", reference: dryingRoundName(b) };
    }
    case "load": {
      const r = await db.rcnReceipt.findUnique({ where: { id: scope.loadId }, select: { btmNo: true, binCode: true, batch: { select: { warehouse: true, code: true, name: true } } } });
      if (!r) throw notFound();
      return { warehouse: r.batch.warehouse, reference: `Load ${scope.loadId} · BTM ${r.btmNo} from ${r.binCode} · run ${r.batch.name ? `${r.batch.name} (${r.batch.code})` : r.batch.code}` };
    }
  }
}

const toView = (r: Row): QualityRequestView => ({
  id: r.id, kind: r.kind as QualityRequestKind, scope: parseScope(r.scope)!, warehouse: r.warehouse, reference: r.reference,
  status: r.status as QualityRequestStatus, openedBy: r.openedBy.displayName, openedAt: r.createdAt.toISOString(),
  values: (r.values ?? null) as Record<string, string> | null,
  answeredBy: r.answeredBy?.displayName ?? null, answeredAt: r.answeredAt?.toISOString() ?? null, roundId: r.roundId,
});

/** The form still open for this truck, Bin or round, if any: the page opens it again when the Incharge comes back. */
export async function findLiveRequest(kind: QualityRequestKind, scope: QualityRequestScope): Promise<QualityRequestView | null> {
  const row = await prisma.qualityRequest.findFirst({ where: { kind, scope: scopeKey(scope), status: { in: LIVE } }, include: INCLUDE });
  return row ? toView(row) : null;
}

/**
 * The Incharge's drying form opened: asks the QFS Officer, or finds the request already asked for this truck, Bin or round
 * (the same form open in two tabs, by two people, or again after leaving the page, is one request).
 */
export async function openQualityRequest(user: Person, kind: QualityRequestKind, scope: QualityRequestScope): Promise<QualityRequestView> {
  return prisma.$transaction(async (tx) => {
    const { warehouse, reference } = await requestTarget(tx, scope);
    if (scope.kind === "load") {
      // QFS doesn't check the load at issue (user, 8 Dec 2026): its one check is the Quality check step, at intake.
      if (kind === "production_issue") throw new ValidationError("QFS doesn't check a load at issue. Ask for its quality check on the Quality check step.");
      const problem = askQualityProblem(await loadQuality(tx, scope.loadId, "intake"));
      // Asked already: the same request again (two clicks, two people), not a refusal.
      if (problem && !(await tx.qualityRequest.findFirst({ where: { kind, scope: scopeKey(scope), status: { in: LIVE } }, select: { id: true } }))) {
        throw new ValidationError(problem);
      }
    }
    if (scope.kind === "round") {
      const b = (await tx.dryingBatch.findUnique({ where: { id: scope.roundId }, select: { status: true, source: true } }))!;
      if (b.source !== "entered" || dryingPhase(b.status) !== "quality_check") throw new ValidationError(`${reference} isn't waiting for its check after drying.`);
    }
    const key = scopeKey(scope);
    const live = await tx.qualityRequest.findFirst({ where: { kind, scope: key, status: { in: LIVE } }, include: INCLUDE });
    if (live) return toView(live);
    return toView(await tx.qualityRequest.create({ data: { kind, scope: key, warehouse, reference, openedById: user.id }, include: INCLUDE }));
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function getQualityRequest(id: number): Promise<QualityRequestView> {
  const row = await prisma.qualityRequest.findUnique({ where: { id }, include: INCLUDE });
  if (!row) throw notFound();
  return toView(row);
}

export async function qualityRequestWarehouse(id: number): Promise<string> {
  const row = await prisma.qualityRequest.findUnique({ where: { id }, select: { warehouse: true } });
  if (!row) throw notFound();
  return row.warehouse;
}

/**
 * The Incharge clicked Cancel. Before drying, a check still waiting for approval is withdrawn, and the QFS Officer sees it
 * as cancelled; after drying it stays in Approvals as the round's check. Cancelling one already saved changes nothing.
 */
export async function cancelQualityRequest(user: Person, id: number): Promise<QualityRequestView> {
  await prisma.$transaction(async (tx) => {
    const row = await tx.qualityRequest.findUnique({ where: { id }, select: { kind: true, status: true } });
    if (!row) throw notFound();
    if (!isLiveRequest(row.status)) return;
    await tx.qualityRequest.update({ where: { id }, data: { status: "cancelled", closedAt: new Date() } });
    if (row.kind === "drying_before") {
      await tx.qualitySubmission.updateMany({
        where: { kind: "drying_before", targetId: requestTargetId(id), status: "submitted" },
        data: { status: "cancelled", reviewedById: user.id, reviewedAt: new Date(), rejectReason: CANCELLED_NOTE },
      });
    }
  });
  return getQualityRequest(id);
}

/**
 * The QFS Officer's reading for the Incharge's open form: a check in Approvals, about the request before drying (or about
 * the round, once it started without the reading), about the round after drying.
 */
export async function answerQualityRequest(user: Person, id: number, raw: unknown) {
  const row = await prisma.qualityRequest.findUnique({ where: { id } });
  if (!row) throw notFound();
  const scope = parseScope(row.scope)!;
  // A production load's check is the load's own moisture check, sent from the load's form (services/production/rcnReceipts.ts).
  if (scope.kind === "load") throw new ValidationError(`Send the quality check of ${row.reference} from its own form.`);
  if (scope.kind === "round") return submitQualityCheck(user, "drying_after", scope.roundId, raw);
  if (row.status === "used") {
    if (!row.roundId) throw new ValidationError(`The Warehouse Incharge entered the quality going onto the yard for ${row.reference} when starting the round.`);
    return submitQualityCheck(user, "drying_before", row.roundId, raw);
  }
  if (row.status === "cancelled") throw new ValidationError(`The Warehouse Incharge cancelled the drying form for ${row.reference}, so there is nothing to measure now.`);
  return submitQualityCheck(user, "drying_before", requestTargetId(id), raw);
}

/**
 * Round 1 was started from the form that asked (dryingBatches.startDrying / startBinDrying, in their transaction). A check
 * still waiting for approval becomes the round's; with no reading at all, the request stands for the round's check to do.
 * `enteredHere`: the form carried a quality reading (typed, or the approved one that filled it).
 */
export async function settleBeforeRequest(
  tx: Tx, requestId: number | undefined, scope: QualityRequestScope, round: { id: string; warehouseSite: string | null }, enteredHere: boolean,
): Promise<void> {
  if (requestId === undefined) return;
  const row = await tx.qualityRequest.findUnique({ where: { id: requestId } });
  if (!row || row.kind !== "drying_before" || row.scope !== scopeKey(scope)) throw new ValidationError("That quality request is for another drying form. Close the form and open it again.");
  if (!isLiveRequest(row.status)) return;
  const waiting = await tx.qualitySubmission.findFirst({ where: { kind: "drying_before", targetId: requestTargetId(requestId), status: "submitted" }, select: { id: true } });
  if (waiting && enteredHere) {
    throw new ValidationError("The QFS Officer's quality going onto the yard is waiting in Approvals. Approve or reject it there first, or leave the quality blank here and approve it on the round.");
  }
  if (waiting) await tx.qualitySubmission.update({ where: { id: waiting.id }, data: { targetId: round.id, warehouse: round.warehouseSite ?? row.warehouse } });
  await tx.qualityRequest.update({ where: { id: requestId }, data: { status: "used", roundId: enteredHere ? null : round.id, closedAt: new Date() } });
}

/** The round's check after drying is recorded, by the Incharge or by approving the QFS Officer's: its form is done. */
export async function settleAfterRequest(tx: Tx, roundId: string): Promise<void> {
  await tx.qualityRequest.updateMany({ where: { kind: "drying_after", scope: scopeKey({ kind: "round", roundId }), status: { in: LIVE } }, data: { status: "used", roundId, closedAt: new Date() } });
}

/**
 * The requests the QFS Officer's list needs at these warehouses: the forms still open, and the rounds started from a form
 * before their reading came (the request stands for the round's check until it is taken, so a QFS form open on it keeps
 * working).
 */
export async function listQualityRequests(sites: string[]): Promise<QualityRequestView[]> {
  const rows = await prisma.qualityRequest.findMany({
    where: { warehouse: { in: sites }, OR: [{ status: { in: LIVE } }, { kind: "drying_before", status: "used", roundId: { not: null } }] },
    include: INCLUDE, orderBy: { createdAt: "asc" },
  });
  return rows.map(toView);
}

// ── Production loads (30 Nov 2026) ──────────────────────────────────────────────────────────────────────────────────────

/** The load's quality at one point as it stands, its live ask included: what decides whether it can be asked again. */
async function loadQuality(db: Db, loadId: string, point: RcnCheckPoint): Promise<RcnQualityStatus> {
  const checks = await db.rcnMoistureCheck.findMany({ where: { rcnReceiptId: loadId, point }, select: { status: true, decision: true }, orderBy: { id: "asc" } });
  const asked = await db.qualityRequest.findFirst({ where: { kind: LOAD_REQUEST_KIND[point], scope: loadKey(loadId), status: { in: LIVE } }, select: { id: true } });
  return rcnQualityStatus(checks.map((c) => ({ status: c.status as MoistureCheckStatus, decision: c.decision as MoistureDecision })), Boolean(asked));
}

export type LoadAsk = { id: number; askedBy: string | null; askedAt: string };
export type LoadAsks = Record<RcnCheckPoint, LoadAsk | null>;

/** The loads' live asks at both points, by load id, as their view carries them. */
export async function liveLoadRequests(db: Db, loadIds: string[]): Promise<Map<string, LoadAsks>> {
  if (loadIds.length === 0) return new Map();
  const rows = await db.qualityRequest.findMany({
    where: { kind: { in: Object.values(LOAD_REQUEST_KIND) }, scope: { in: loadIds.map(loadKey) }, status: { in: LIVE } },
    include: { openedBy: { select: { displayName: true } } },
  });
  const out = new Map<string, LoadAsks>();
  for (const r of rows) {
    const id = r.scope.slice("load:".length);
    const asks = out.get(id) ?? { intake: null, issue: null };
    asks[r.kind === "production_issue" ? "issue" : "intake"] = { id: r.id, askedBy: r.openedBy.displayName, askedAt: r.createdAt.toISOString() };
    out.set(id, asks);
  }
  return out;
}

/** The load's quality at this point is in: its check approved, or an Admin's own saved. That point's ask is answered. */
export async function settleLoadRequest(tx: Tx, loadId: string, point: RcnCheckPoint): Promise<void> {
  await tx.qualityRequest.updateMany({ where: { kind: LOAD_REQUEST_KIND[point], scope: loadKey(loadId), status: { in: LIVE } }, data: { status: "used", closedAt: new Date() } });
}
