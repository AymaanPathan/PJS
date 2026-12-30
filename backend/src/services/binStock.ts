/**
 * The stock of a warehouse's Bins, worked out (never stored) from everything that put RCN in or took it out: the Lots
 * reception put there, Lots that arrived on a BKT made per Lot, drying from a Bin, trucks loaded from a Bin, lots made out of
 * Bins to send (once weighed), RCN moved from one Bin to another, and the loads issued to production from them. One function for the Warehouse activities pages and for production's choice of Bins, so the two
 * can never show different stock for the same Bin (contract's warehouseBinStock).
 */
import { arrivedLots, binDryingMovements, binLotMovements, binTransferMovements, lotLinesSentOnBkts, lotsSentOnBkts, warehouseBinStock, type BinDryingRoundFacts, type WarehouseBinStock } from "@anagroci/contract/domain/productionBatch";
import { binMoveMovements, type BinMove } from "@anagroci/contract/domain/binMove";
import { rcnIssueFigures, type RcnIssueValues } from "@anagroci/contract/domain/rcnIssue";
import type { IssuedLoad } from "@anagroci/contract/domain/productionBatch";
import { listTransferLots } from "./transferLots.js";
import { runFacts, weighingsOf } from "./production/productionBins.js";
import { carriedInMovements, carriedOutMovements, type YearCarry } from "@anagroci/contract/domain/yearCarry";
import { FIRST_YEAR } from "@anagroci/contract/domain/portalYear";
import { prisma, yearDb } from "../db.js";
import { currentYear } from "../years/context.js";
import { openYears } from "../years/openYears.js";
import { listReceipts } from "./receipts.js";
import { listTransfers } from "./transfers.js";
import { dryingRoundsByLot } from "./dryingRounds.js";

const num = (d: { toString(): string } | null) => (d === null ? null : Number(d.toString()));

/** Sun drying started from a Bin at these warehouses: in-app rounds with a source Bin and no Lot. */
export async function binDryingRounds(names: readonly string[]): Promise<BinDryingRoundFacts[]> {
  const rows = await prisma.dryingBatch.findMany({
    where: { source: "entered", lotNo: null, sourceBinNo: { not: null }, warehouseSite: { in: [...names] } },
    select: { id: true, sn: true, firstBatchId: true, round: true, status: true, sourceBinNo: true, destinationBinNo: true, issuedNetWeightKg: true, receivedNetWeightKg: true, dryingDate: true },
  });
  return rows.map((r) => ({
    id: r.id, sn: r.sn, firstBatchId: r.firstBatchId, round: r.round, status: r.status,
    sourceBinNo: r.sourceBinNo, destinationBinNo: r.destinationBinNo,
    issuedNetWeightKg: num(r.issuedNetWeightKg), receivedNetWeightKg: num(r.receivedNetWeightKg),
    date: r.dryingDate?.toISOString().slice(0, 10) ?? "",
  }));
}

/** RCN moved between the Bins of these warehouses (services/binMoves.ts). */
export async function binMovesAt(names: readonly string[]): Promise<BinMove[]> {
  const rows = await prisma.binMove.findMany({ where: { warehouse: { in: [...names] } }, include: { createdBy: { select: { displayName: true } } }, orderBy: { id: "asc" } });
  return rows.map((r) => ({ id: r.id, fromBin: r.fromBin, toBin: r.toBin, kg: Number(r.kg), bags: r.bags, date: r.date.toISOString().slice(0, 10), movedBy: r.createdBy?.displayName ?? null }));
}

/** RCN brought into these warehouses' Bins in `year` from the year before (services/production/carryForward.ts), oldest first. */
export async function carriesInto(year: number, names: readonly string[]): Promise<YearCarry[]> {
  // The first year has none before it.
  if (year === FIRST_YEAR || !(await openYears()).includes(year)) return [];
  const rows = await yearDb(year).yearCarry.findMany({ where: { warehouse: { in: [...names] } }, include: { createdBy: { select: { displayName: true } } }, orderBy: { id: "asc" } });
  return rows.map((r) => ({
    id: r.id, fromYear: r.fromYear, binCode: r.binCode, kg: Number(r.kg), moisture: r.moisture, kor: r.kor,
    date: r.date.toISOString().slice(0, 10), carriedBy: r.createdBy?.displayName ?? null,
  }));
}

/**
 * The loads that have left their warehouse Bin for production. A load leaves the day its BTM is issued, by the net the
 * warehouse issued (client, 14 Dec 2026: "the stock will reduce once the RCN transfer to Production. It considered once the
 * BTM issued"), so production's later weighing no longer moves the warehouse's stock: the two weights' difference is the
 * issue's own (rcnIssue.ts issueDifference). Only the client's uploaded report still gives that net: the warehouse doesn't
 * weigh the load (user, 29 Dec 2026), so a load issued on screen, like one not issued yet, leaves once production weighed it,
 * at production's net.
 */
export async function loadsOutOfBins(batchCodes: string[]): Promise<IssuedLoad[]> {
  if (!batchCodes.length) return [];
  const [facts, issues] = await Promise.all([
    runFacts(prisma, batchCodes),
    prisma.rcnIssue.findMany({ where: { rcnReceipt: { batchCode: { in: batchCodes } } } }),
  ]);
  const weighings = weighingsOf(facts);
  const issuedNet = new Map(issues.map((i) => {
    const values = Object.fromEntries(Object.entries(i).map(([k, v]) => [k, v === null ? "" : String(v)])) as Partial<RcnIssueValues>;
    return [i.rcnReceiptId, rcnIssueFigures(values).netKg] as const;
  }));
  return facts.loads.flatMap((l): IssuedLoad[] => {
    const net = issuedNet.get(l.id);
    // Issued: gone on the BTM's day.
    if (net !== undefined && net !== null) return [{ binCode: l.binCode, netKg: net, date: l.date, ref: l.id }];
    const w = weighings.get(l.id);
    // No net from the warehouse, but weighed by production: the day its final weight was saved, or its day-end's (the load's date).
    return w?.closed ? [{ binCode: l.binCode, netKg: w.netKg, date: l.finalisedAt?.toISOString().slice(0, 10) ?? l.date, ref: l.id }] : [];
  });
}

/**
 * Stock of every Bin at a site (`names`: the site, its stores and aliases — domain/site.ts), less the loads production runs
 * held there weighed out of them (final weight saved) (only a Central site has any). `productionSite` narrows those runs to one site name.
 * Without it the runs are found by the site's own names: the Warehouse activities pages and the drying check used to leave
 * production's loads out, so a Bin read more there than on production's pages (25 Nov 2026: Yakro BIN-10, BIN-16).
 */
export async function siteBinStock(names: readonly string[], productionSite?: string): Promise<Map<string, WarehouseBinStock>> {
  const [receipts, transfers, binRounds, weighed, transferLots, moves, carriedIn, carriedOut] = await Promise.all([
    listReceipts([...names]),
    listTransfers([...names]),
    binDryingRounds(names),
    prisma.productionBatch.findMany({ where: { warehouse: productionSite ?? { in: [...names] } }, select: { code: true } }),
    listTransferLots(names),
    binMovesAt(names),
    carriesInto(currentYear(), names),
    carriesInto(currentYear() + 1, names),
  ]);
  const lotRounds = await dryingRoundsByLot(prisma, receipts.filter((r) => r.stageData["n-drying"]).map((r) => r.lotNo ?? ""));
  const issued = await loadsOutOfBins(weighed.map((r) => r.code));
  const movements = [...binDryingMovements(binRounds), ...binTransferMovements(transfers, names), ...binLotMovements(transferLots), ...binMoveMovements(moves), ...carriedInMovements(carriedIn), ...carriedOutMovements(carriedOut)];
  const stock = warehouseBinStock(receipts, arrivedLots(transfers.filter((t) => names.includes(t.toWarehouse))), lotRounds, issued, movements, lotsSentOnBkts(transfers, names), lotLinesSentOnBkts(transfers, names));
  for (const { kg, moisture, kor, fromYear, binCode } of carriedIn) {
    stock.get(binCode)!.carried.push({ fromYear, kg, ...(moisture !== null ? { moisture } : {}), ...(kor !== null ? { kor } : {}) });
  }
  return stock;
}

/**
 * Why a Bin can't be worked on from this site (`names`: the site first, then its stores and aliases), or null when it can:
 * only a Bin Masters › Bins puts here (team, 23 Nov 2026: a warehouse never works on another's Bins). A Bin with no warehouse
 * waits until an admin gives it one — it is listed under "Bins with no warehouse" so it can be found.
 */
export async function binSiteProblem(names: readonly string[], code: string): Promise<string | null> {
  const bin = await prisma.bin.findUnique({ where: { code }, select: { warehouseName: true } });
  if (!bin) return `Bin "${code}" isn't in the Bin master — add it in Masters › Bins first.`;
  if (!bin.warehouseName) return `Bin ${code} has no warehouse yet. An admin sets it in Masters › Bins, then it can be used.`;
  return names.includes(bin.warehouseName) ? null : `Bin ${code} isn't a Bin of this warehouse.`;
}
