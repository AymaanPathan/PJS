/**
 * RCN of the year before, brought into this year's Bins for production (contract domain/yearCarry.ts). The rows are saved here,
 * in the new year; services/binStock.ts reads them in both years, so the kg leaves one as it enters the other.
 */
import { addDays, binQuality } from "@anagroci/contract/domain/productionBatch";
import { parseQty } from "@anagroci/contract/domain/receiptMath";
import { FIRST_YEAR } from "@anagroci/contract/domain/portalYear";
import { undoCarryProblem, yearCarryProblems, type CarryableBin, type CarryForwardView, type YearCarryDraft } from "@anagroci/contract/domain/yearCarry";
import { Prisma } from "@prisma/client";
import { prisma, yearDb } from "../../db.js";
import { resolveSite } from "../../domain/site.js";
import { ValidationError } from "../../domain/validation.js";
import { currentYear, inYear } from "../../years/context.js";
import { tableIn } from "../../years/schema.js";
import { carriesInto, siteBinStock } from "../binStock.js";

const previousYear = () => (currentYear() === FIRST_YEAR ? null : currentYear() - 1);

/** The factory's Bins in `year`, by the names that year has for the site. */
const stockIn = (year: number, site: string) => inYear(year, async () => siteBinStock(await resolveSite(site), site));

export async function carryForwardView(site: string): Promise<CarryForwardView> {
  const fromYear = previousYear();
  if (fromYear === null) return { fromYear, bins: [], carried: [] };
  const [stock, runs, carried] = await Promise.all([
    stockIn(fromYear, site),
    yearDb(fromYear).productionBatchBin.findMany({ where: { batch: { warehouse: site } }, select: { binCode: true, batchCode: true } }),
    carriesInto(currentYear(), await resolveSite(site)),
  ]);
  const runOf = new Map(runs.map((r) => [r.binCode, r.batchCode]));
  const bins = [...stock.values()].filter((b) => b.kg > 0).map((b): CarryableBin => {
    const { moisture, kor } = binQuality([...b.lots, ...b.carried]);
    return { binCode: b.binCode, kg: b.kg, moisture, kor, inRun: runOf.get(b.binCode) ?? null };
  });
  return { fromYear, bins: bins.sort((a, b) => b.kg - a.kg || a.binCode.localeCompare(b.binCode)), carried };
}

/** Held in the year whose kg is about to leave, as every other thing that takes RCN out of a Bin holds it (services/binMoves.ts). */
const lockBin = (tx: Prisma.TransactionClient, year: number, code: string) =>
  tx.$queryRawUnsafe(`SELECT code FROM ${tableIn(year, "Bin")} WHERE code = $1 FOR UPDATE`, code);

export async function carryForward(site: string, actorId: string, input: YearCarryDraft): Promise<CarryForwardView> {
  const fromYear = previousYear();
  if (fromYear === null) throw new ValidationError(`${FIRST_YEAR} is the first year: there is no earlier stock to bring over.`);
  const binCode = String(input.binCode ?? "").trim().toUpperCase();
  if (!binCode) throw new ValidationError("Choose the Bin to bring over.");
  await prisma.$transaction(async (tx) => {
    await lockBin(tx, fromYear, binCode);
    const held = (await stockIn(fromYear, site)).get(binCode);
    // The server's clock is UTC: a day ahead of it may already be today where the person is (services/binMoves.ts).
    const latest = addDays(new Date().toISOString().slice(0, 10), 1)!;
    const problem = Object.values(yearCarryProblems(fromYear, held?.kg ?? 0, { ...input, binCode }, latest))[0];
    if (problem) throw new ValidationError(problem);

    // A Bin added to the old year after this one was opened isn't in this year's list yet.
    const here = await tx.bin.findUnique({ where: { code: binCode }, select: { warehouseName: true } });
    if (!here) await tx.bin.create({ data: { code: binCode, warehouseName: site, source: `carried from ${fromYear}`, createdAt: new Date() } });
    else if (here.warehouseName && !(await resolveSite(site)).includes(here.warehouseName)) {
      throw new ValidationError(`Bin ${binCode} is ${here.warehouseName}'s in ${currentYear()}, so ${site}'s stock can't go into it.`);
    }
    const quality = binQuality([...held!.lots, ...held!.carried]);
    await tx.yearCarry.create({
      data: {
        fromYear, warehouse: site, binCode, kg: new Prisma.Decimal(parseQty(String(input.kg))!), moisture: quality.moisture, kor: quality.kor,
        date: new Date(`${input.date!.trim()}T00:00:00Z`), createdById: actorId,
      },
    });
  }, { timeout: 30_000 });
  return carryForwardView(site);
}

/** Puts it back in the old year, as long as none of it was used in this one. */
export async function undoCarry(site: string, id: number): Promise<CarryForwardView> {
  const row = Number.isInteger(id) ? await prisma.yearCarry.findFirst({ where: { id, warehouse: site } }) : null;
  if (!row) throw new ValidationError("That stock was already put back.");
  await prisma.$transaction(async (tx) => {
    await lockBin(tx, currentYear(), row.binCode);
    const held = (await stockIn(currentYear(), site)).get(row.binCode)?.kg ?? 0;
    const problem = undoCarryProblem({ binCode: row.binCode, kg: Number(row.kg) }, held);
    if (problem) throw new ValidationError(problem);
    const run = await tx.productionBatchBin.findFirst({ where: { binCode: row.binCode }, select: { batchCode: true } });
    if (run) throw new ValidationError(`Bin ${row.binCode} is in production run ${run.batchCode}, which was planned with this stock.`);
    await tx.yearCarry.delete({ where: { id } });
  }, { timeout: 30_000 });
  return carryForwardView(site);
}
