/**
 * RCN of earlier years, moved into this year's Bins for production (contract domain/yearCarry.ts). The rows are saved here,
 * in the new year; services/binStock.ts reads them in both years, so the kg leaves one as it enters the other.
 */
import { addDays } from "@anagroci/contract/domain/productionBatch";
import { parseQty } from "@anagroci/contract/domain/receiptMath";
import { FIRST_YEAR } from "@anagroci/contract/domain/portalYear";
import { notWeighedProblem, stockByYear, undoCarryProblem, yearCarryProblems, type CarryableBin, type CarryForwardView, type YearCarryDraft } from "@anagroci/contract/domain/yearCarry";
import { Prisma } from "@prisma/client";
import { prisma, yearDb } from "../../db.js";
import { resolveSite } from "../../domain/site.js";
import { ValidationError } from "../../domain/validation.js";
import { currentYear, inYear } from "../../years/context.js";
import { openYears } from "../../years/openYears.js";
import { tableIn } from "../../years/schema.js";
import { carriesInto, loadsNotWeighed, siteBinStock } from "../binStock.js";

const earlierYears = async () => (await openYears()).filter((y) => y < currentYear());

/** The factory's Bins in `year`, by the names that year has for the site. */
const stockIn = (year: number, site: string) => inYear(year, async () => siteBinStock(await resolveSite(site), site));

/** The factory's loads of `year` that production hasn't weighed yet, as BTM numbers by the Bin they came from. */
const notWeighedIn = (year: number, site: string) => inYear(year, async () => {
  const runs = await prisma.productionBatch.findMany({ where: { warehouse: site }, select: { code: true } });
  const out = new Map<string, string[]>();
  for (const l of await loadsNotWeighed(runs.map((r) => r.code))) {
    const bin = l.binCode.trim().toUpperCase();
    out.set(bin, [...(out.get(bin) ?? []), l.btmNo]);
  }
  return out;
});

/** What a year's portal still holds, a line for each Bin and year the RCN belongs to. */
async function leftIn(year: number, site: string): Promise<CarryableBin[]> {
  const [stock, runs, waiting] = await Promise.all([
    stockIn(year, site),
    yearDb(year).productionBatchBin.findMany({ where: { batch: { warehouse: site } }, select: { binCode: true, batchCode: true } }),
    notWeighedIn(year, site),
  ]);
  const runOf = new Map(runs.map((r) => [r.binCode, r.batchCode]));
  return [...stock.values()].flatMap((b) => stockByYear(year, b).map((s): CarryableBin => ({
    binCode: b.binCode, fromYear: year, stockYear: s.stockYear, kg: s.kg, moisture: s.moisture ?? null, kor: s.kor ?? null, inRun: runOf.get(b.binCode) ?? null,
    notWeighed: waiting.get(b.binCode) ?? [],
  })));
}

export async function carryForwardView(site: string): Promise<CarryForwardView> {
  const [left, carried] = await Promise.all([
    earlierYears().then((years) => Promise.all(years.map((y) => leftIn(y, site)))),
    resolveSite(site).then((names) => carriesInto(currentYear(), names)),
  ]);
  const bins = left.flat().sort((a, b) => a.stockYear - b.stockYear || b.kg - a.kg || a.binCode.localeCompare(b.binCode) || a.fromYear - b.fromYear);
  return { toYear: currentYear(), bins, carried };
}

/** Held in the year whose kg is about to leave, as every other thing that takes RCN out of a Bin holds it (services/binMoves.ts). */
const lockBin = (tx: Prisma.TransactionClient, year: number, code: string) =>
  tx.$queryRawUnsafe(`SELECT code FROM ${tableIn(year, "Bin")} WHERE code = $1 FOR UPDATE`, code);

export async function carryForward(site: string, actorId: string, input: YearCarryDraft): Promise<CarryForwardView> {
  const years = await earlierYears();
  if (!years.length) throw new ValidationError(`${FIRST_YEAR} is the first year: there is no earlier stock to move.`);
  const fromYear = Number(input.fromYear);
  const stockYear = Number(input.stockYear);
  if (!years.includes(fromYear)) throw new ValidationError(`Choose stock from an earlier year than ${currentYear()}.`);
  const binCode = String(input.binCode ?? "").trim().toUpperCase();
  if (!binCode) throw new ValidationError("Choose the Bin to move stock from.");
  await prisma.$transaction(async (tx) => {
    await lockBin(tx, fromYear, binCode);
    const waiting = notWeighedProblem(binCode, (await notWeighedIn(fromYear, site)).get(binCode) ?? []);
    if (waiting) throw new ValidationError(waiting);
    const bin = (await stockIn(fromYear, site)).get(binCode);
    const held = bin && stockByYear(fromYear, bin).find((s) => s.stockYear === stockYear);
    // The server's clock is UTC: a day ahead of it may already be today where the person is (services/binMoves.ts).
    const latest = addDays(new Date().toISOString().slice(0, 10), 1)!;
    const problem = Object.values(yearCarryProblems(stockYear, held?.kg ?? 0, { ...input, binCode }, latest))[0];
    if (problem) throw new ValidationError(problem);

    // A Bin added to the old year after this one was opened isn't in this year's list yet.
    const here = await tx.bin.findUnique({ where: { code: binCode }, select: { warehouseName: true } });
    if (!here) await tx.bin.create({ data: { code: binCode, warehouseName: site, source: `carried from ${fromYear}`, createdAt: new Date() } });
    else if (here.warehouseName && !(await resolveSite(site)).includes(here.warehouseName)) {
      throw new ValidationError(`Bin ${binCode} is ${here.warehouseName}'s in ${currentYear()}, so ${site}'s stock can't go into it.`);
    }
    await tx.yearCarry.create({
      data: {
        fromYear, stockYear, warehouse: site, binCode, kg: new Prisma.Decimal(parseQty(String(input.kg))!), moisture: held!.moisture ?? null, kor: held!.kor ?? null,
        date: new Date(`${input.date!.trim()}T00:00:00Z`), createdById: actorId,
      },
    });
  }, { timeout: 30_000 });
  return carryForwardView(site);
}

/** Puts it back in the year it left, as long as none of it was used in this one. */
export async function undoCarry(site: string, id: number): Promise<CarryForwardView> {
  const row = Number.isInteger(id) ? await prisma.yearCarry.findFirst({ where: { id, warehouse: site } }) : null;
  if (!row) throw new ValidationError("That stock was already put back.");
  await prisma.$transaction(async (tx) => {
    await lockBin(tx, currentYear(), row.binCode);
    const left = (await stockIn(currentYear(), site)).get(row.binCode)?.carried.find((c) => c.stockYear === row.stockYear)?.kg ?? 0;
    const problem = undoCarryProblem({ binCode: row.binCode, kg: Number(row.kg), stockYear: row.stockYear }, left);
    if (problem) throw new ValidationError(problem);
    const run = await tx.productionBatchBin.findFirst({ where: { binCode: row.binCode }, select: { batchCode: true } });
    if (run) throw new ValidationError(`Bin ${row.binCode} is in production run ${run.batchCode}, which was planned with this stock.`);
    await tx.yearCarry.delete({ where: { id } });
  }, { timeout: 30_000 });
  return carryForwardView(site);
}
