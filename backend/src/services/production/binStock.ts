/**
 * The production bin stock report (user, 4 Dec 2026; the client's "3. RCN Stock Report"): every production bin at the
 * factory, across every run, from what the floor already recorded. Read only; the rules are contract domain/binStockReport.ts.
 */
import { binStockLedger, binStockNow } from "@anagroci/contract/domain/binStockReport";
import type { BinStockReport } from "@anagroci/contract/types/productionBins";
import { prisma } from "../../db.js";
import { dayEndGroupsOf, runFacts } from "./productionBins.js";

export async function getBinStockReport(site: string): Promise<BinStockReport> {
  const runs = await prisma.productionBatch.findMany({ where: { warehouse: site }, select: { code: true } });
  const codes = runs.map((r) => r.code);
  const [facts, loads] = await Promise.all([
    runFacts(prisma, codes),
    prisma.rcnReceipt.findMany({ where: { batchCode: { in: codes } }, select: { id: true, btmNo: true, binCode: true, batchCode: true } }),
  ]);
  const byId = new Map(loads.map((l) => [l.id, { id: l.id, btmNo: l.btmNo, sourceBin: l.binCode, batchCode: l.batchCode }]));
  const lines = binStockLedger(dayEndGroupsOf(facts), facts.takeOuts, (id) => byId.get(id));
  return { lines, bins: binStockNow(lines) };
}
