/**
 * The cooling silos (Dec 2026): the Daily production report's "Cooling Silos Stock Report" (its "Shelling Silos"), and what
 * each of the 14 silos holds now. Read only: a Lot goes in on the days it is cooked (what left the size silos, so the two
 * reports can't disagree) and out as its shelling days take it. Rules are in contract domain/cooking.ts.
 */
import { cookerLoad, coolingSilosNow, coolingStockLines, type CoolingMove, type CoolingStockLine } from "@anagroci/contract/domain/cooking";
import type { CoolingStockReport } from "@anagroci/contract/types/lots";
import { prisma } from "../../db.js";
import { siloMovements } from "./calibration.js";
import { listLots } from "./factoryLots.js";

/** The cooling silo stock lines of these production runs: one run's report, or every run's for the factory total. */
export async function coolingLines(site: string, batchCodes: string[]): Promise<CoolingStockLine[]> {
  const [{ cooks }, days] = await Promise.all([
    siloMovements(prisma, site, batchCodes),
    prisma.shellingDay.findMany({
      where: { lot: { batchCode: { in: batchCodes }, batch: { warehouse: site } } },
      select: { date: true, lotCode: true, inputKg: true, lot: { select: { batchCode: true } } },
      orderBy: { id: "asc" },
    }),
  ]);
  const ins: CoolingMove[] = cooks.map((c) => ({ date: c.date, batchCode: c.batchCode, lotCode: c.lotCode, kg: c.cookedKg + c.adjustedKg }));
  const outs: CoolingMove[] = days.map((d) => ({ date: d.date, batchCode: d.lot.batchCode, lotCode: d.lotCode, kg: Number(d.inputKg) || 0 }));
  return coolingStockLines(ins, outs);
}

/** The whole factory: every run on one running total, and each cooling silo's kg now (the silos are shared by every run). */
export async function coolingStockReport(site: string): Promise<CoolingStockReport> {
  const runs = await prisma.productionBatch.findMany({ where: { warehouse: site }, select: { code: true } });
  const [lines, lots] = await Promise.all([coolingLines(site, runs.map((r) => r.code)), listLots(site)]);
  const now = coolingSilosNow(lots.map((l) => ({
    code: l.code, shelledKg: l.shelledKg, leftToShellKg: l.leftToShellKg,
    loads: l.entries.filter((e) => e.kind === "cooker_log" && e.status !== "rejected").map(cookerLoad),
  })));
  return { lines, ...now };
}
