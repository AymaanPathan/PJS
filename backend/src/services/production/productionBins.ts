/**
 * Production runs by production bin (user, 1 Dec 2026; production meeting 18 Nov 2026). Each day's empty pallets, dust and
 * voids per production bin (a day-end record), and RCN taken out of a production bin for calibration. Everything else — a
 * load's net, a production bin's stock, what is in the silos — is worked out from them by contract domain/dayEndWeights.ts,
 * never stored. Production records both; no approval.
 *
 * Every change is checked against the three stocks it moves (assertStocksAfter): a warehouse bin may not give more than it
 * holds, a production bin may not be left below zero, and the silos may not hold less than was already cooked out of them.
 */
import type { Prisma } from "@prisma/client";
import {
  dayEndGroups, dayEndKey, loadWeighings, productionBinStock, splitTakeOut, takeOutError, takeOutsError,
  type DayEndFacts, type LoadFacts, type LoadWeighing, type ProductionBinStock, type TakeOutFacts,
} from "@anagroci/contract/domain/dayEndWeights";
import { finalWeightError } from "@anagroci/contract/domain/rcnWeighing";
import { productionLoadStockProblem } from "@anagroci/contract/domain/productionBatch";
import { formatDate, isIsoDate } from "@anagroci/contract/domain/dateFormat";
import type { DayEndInput, DayEndRecord, DayEndSummary, ProductionBinTakeOut, ProductionBinsView, TakeOutInput } from "@anagroci/contract/types/productionBins";
import { prisma } from "../../db.js";
import { ValidationError } from "../../domain/validation.js";
import { procurementBinStock, runWhere } from "./batches.js";
import { assertSilosCoverCooked } from "./calibration.js";
import { loadsOutOfBins } from "../binStock.js";

type Db = Prisma.TransactionClient | typeof prisma;
export type Actor = { id: string };

const blank = (v: string | undefined) => ((v ?? "").trim() === "" ? null : v!.trim());

/** A run's facts as the rules read them: its loads (with their source bin), day-end records and take-outs. */
export interface RunFacts {
  loads: (LoadFacts & { binCode: string; batchCode: string; finalisedAt: Date | null })[];
  records: (DayEndFacts & { batchCode: string; dustKg: string | null; voidsKg: string | null; bagsKg: string | null; savedAt: Date; savedBy: string | null; stacks: { weightKg: string; count: string | null }[] })[];
  takeOuts: (TakeOutFacts & { id: number; batchCode: string; createdAt: Date; createdBy: string | null })[];
}

/**
 * A run's production bins: where its loads' pallets went, and what was sent from them to the silos. The bin last sent
 * to the silos is the one being cooked, as the factory empties one bin at a time.
 */
export async function runFactoryBins(db: Db, batchCode: string): Promise<{ bins: string[]; lastSent: string | null }> {
  const [pallets, takeOuts] = await Promise.all([
    db.rcnPallet.findMany({ where: { rcnReceipt: { batchCode } }, select: { factoryBin: true }, distinct: ["factoryBin"] }),
    db.productionBinTakeOut.findMany({ where: { batchCode }, select: { factoryBin: true }, orderBy: [{ date: "asc" }, { id: "asc" }] }),
  ]);
  const norm = (b: string | null) => (b ?? "").trim().toUpperCase();
  const bins = [...new Set([...pallets.map((p) => norm(p.factoryBin)), ...takeOuts.map((t) => norm(t.factoryBin))])].filter(Boolean).sort();
  return { bins, lastSent: takeOuts.length ? norm(takeOuts.at(-1)!.factoryBin) : null };
}

/** Everything the rules need about these runs, in one read each. */
export async function runFacts(db: Db, batchCodes: string[]): Promise<RunFacts> {
  if (!batchCodes.length) return { loads: [], records: [], takeOuts: [] };
  const [loads, records, takeOuts] = await Promise.all([
    db.rcnReceipt.findMany({
      where: { batchCode: { in: batchCodes } },
      select: {
        id: true, date: true, binCode: true, batchCode: true, dustKg: true, voidsKg: true, finalisedAt: true,
        pallets: { select: { grossKg: true, bags: true, bagsKg: true, factoryBin: true }, orderBy: { id: "asc" } },
        emptyPallets: { select: { weightKg: true }, orderBy: { id: "asc" } },
      },
    }),
    db.dayEndWeight.findMany({
      where: { batchCode: { in: batchCodes } },
      include: { emptyPallets: { orderBy: { id: "asc" } }, savedBy: { select: { displayName: true } } },
    }),
    db.productionBinTakeOut.findMany({ where: { batchCode: { in: batchCodes } }, include: { createdBy: { select: { displayName: true } } }, orderBy: { id: "asc" } }),
  ]);
  return {
    loads: loads.map((l) => ({
      id: l.id, date: l.date, binCode: l.binCode, batchCode: l.batchCode, finalisedAt: l.finalisedAt, pallets: l.pallets,
      finalWeight: l.finalisedAt ? { emptyPallets: l.emptyPallets, dustKg: l.dustKg ?? undefined, voidsKg: l.voidsKg ?? undefined } : null,
    })),
    records: records.map((r) => ({
      batchCode: r.batchCode, date: r.date, factoryBin: r.factoryBin, dustKg: r.dustKg, voidsKg: r.voidsKg, bagsKg: r.bagsKg, savedAt: r.savedAt,
      savedBy: r.savedBy.displayName, emptyPallets: r.emptyPallets.map((s) => ({ weightKg: s.weightKg })), stacks: r.emptyPallets,
    })),
    takeOuts: takeOuts.map((t) => ({ id: t.id, batchCode: t.batchCode, date: t.date, factoryBin: t.factoryBin, kg: t.kg, basis: t.basis, createdAt: t.createdAt, createdBy: t.createdBy.displayName })),
  };
}

/** Each run's loads, day-ends and take-outs on their own: a day-end is one run's, never shared with another run's loads. */
function perRun<T>(facts: RunFacts, fn: (loads: RunFacts["loads"], records: RunFacts["records"], takeOuts: RunFacts["takeOuts"]) => T): Map<string, T> {
  const codes = new Set([...facts.loads.map((l) => l.batchCode), ...facts.records.map((r) => r.batchCode), ...facts.takeOuts.map((t) => t.batchCode)]);
  return new Map([...codes].map((c) => [c, fn(facts.loads.filter((l) => l.batchCode === c), facts.records.filter((r) => r.batchCode === c), facts.takeOuts.filter((t) => t.batchCode === c))]));
}

/** Every day × production bin of these runs (contract dayEndGroups, run by run: a day-end is one run's). */
export function dayEndGroupsOf(facts: RunFacts) {
  return [...perRun(facts, (loads, records) => dayEndGroups(loads, records)).values()].flat();
}

/** Every load's kg in these runs (contract loadWeighings, run by run). */
export function weighingsOf(facts: RunFacts): Map<string, LoadWeighing> {
  const out = new Map<string, LoadWeighing>();
  for (const m of perRun(facts, (loads, records) => loadWeighings(loads, records)).values()) for (const [id, w] of m) out.set(id, w);
  return out;
}

export async function loadWeighingsOf(db: Db, batchCodes: string[]): Promise<Map<string, LoadWeighing>> {
  return weighingsOf(await runFacts(db, [...new Set(batchCodes)]));
}

function recordView(r: RunFacts["records"][number]): DayEndRecord {
  return {
    batchCode: r.batchCode, date: r.date, factoryBin: r.factoryBin,
    emptyPallets: r.stacks.map((s) => ({ weightKg: s.weightKg, count: s.count ?? "" })),
    dustKg: r.dustKg ?? "", voidsKg: r.voidsKg ?? "", bagsKg: r.bagsKg ?? "", savedBy: r.savedBy, savedAt: r.savedAt.toISOString(),
  };
}

const takeOutView = (t: RunFacts["takeOuts"][number]): ProductionBinTakeOut =>
  ({ id: t.id, batchCode: t.batchCode, date: t.date, factoryBin: t.factoryBin, kg: t.kg, basis: t.basis === "gross" ? "gross" : "net", createdBy: t.createdBy, createdAt: t.createdAt.toISOString() });

async function runCode(db: Db, site: string, ref: string): Promise<string> {
  const run = await db.productionBatch.findFirst({ where: runWhere(site, ref), select: { code: true } });
  if (!run) throw new ValidationError(`Production run ${ref} doesn't exist at ${site}.`);
  return run.code;
}

const dayEndsView = (facts: RunFacts) =>
  dayEndGroups(facts.loads, facts.records.map((r) => ({ ...recordView(r), emptyPallets: r.stacks.map((s) => ({ weightKg: s.weightKg, count: s.count ?? "" })) })));

/** The run's day-ends alone, for the warehouse team too (contract DayEndSummary). */
export async function getDayEndSummary(site: string, ref: string): Promise<DayEndSummary> {
  return { dayEnds: dayEndsView(await runFacts(prisma, [await runCode(prisma, site, ref)])) };
}

/** The run's production bins: each day-end, each bin's stock, each take-out. */
export async function getProductionBins(site: string, ref: string): Promise<ProductionBinsView> {
  const code = await runCode(prisma, site, ref);
  const facts = await runFacts(prisma, [code]);
  return {
    dayEnds: dayEndsView(facts),
    bins: productionBinStock(facts.loads, facts.records, facts.takeOuts),
    takeOuts: [...facts.takeOuts].reverse().map(takeOutView),
  };
}

/** What a change may move, as it stands before the change: the run's loads' kg and its production bins. */
export interface StockSnapshot { batchCode: string; weighings: Map<string, LoadWeighing>; binOf: Map<string, string>; bins: ProductionBinStock[] }

export async function stockSnapshot(db: Db, batchCode: string): Promise<StockSnapshot> {
  const facts = await runFacts(db, [batchCode]);
  return {
    batchCode,
    weighings: weighingsOf(facts),
    binOf: new Map(facts.loads.map((l) => [l.id, l.binCode.trim().toUpperCase()])),
    bins: productionBinStock(facts.loads, facts.records, facts.takeOuts),
  };
}

/**
 * After a change, inside its transaction: refuse it (rolling it back) when it would take more out of a warehouse bin than the
 * bin holds (25 Nov 2026, the team), leave a production bin below zero, or leave the silos holding less than was cooked.
 * Only what the change made worse is refused, so a stock already wrong can still be corrected. An upload records what already
 * happened: it is not held back by a warehouse bin's stock (a bin it takes below zero is reported by the data-quality checks).
 */
export async function assertStocksAfter(db: Prisma.TransactionClient, site: string, before: StockSnapshot, what: string, opts: { fromUpload?: boolean; silosMayDrop?: boolean } = {}): Promise<void> {
  const after = await stockSnapshot(db, before.batchCode);
  const kg = (x: number) => `${x.toLocaleString("en-US", { maximumFractionDigits: 2 })} kg`;

  if (!opts.fromUpload) {
    const out = (s: StockSnapshot) => {
      const m = new Map<string, { kg: number; ids: string[] }>();
      for (const [id, w] of s.weighings) {
        if (!w.closed) continue;
        const bin = s.binOf.get(id)!;
        const was = m.get(bin) ?? { kg: 0, ids: [] };
        m.set(bin, { kg: was.kg + w.netKg, ids: [...was.ids, id] });
      }
      return m;
    };
    const was = out(before);
    const now = out(after);
    const grew = [...now].filter(([bin, n]) => n.kg - (was.get(bin)?.kg ?? 0) > 0.001);
    if (grew.length) {
      // The warehouse's stock as every page shows it, read outside the transaction: it already counts what this run's loads took
      // before — at their BTM's issue net once issued (14 Dec 2026), else at their closed weighing — so exactly that is put back.
      const [stock, taken] = await Promise.all([procurementBinStock(site), loadsOutOfBins([before.batchCode])]);
      const tookBefore = new Map<string, number>();
      for (const t of taken) tookBefore.set(t.binCode, (tookBefore.get(t.binCode) ?? 0) + t.netKg);
      for (const [bin, n] of grew) {
        const held = (stock.get(bin)?.kg ?? 0) + (tookBefore.get(bin) ?? 0);
        const problem = productionLoadStockProblem(bin, held, Math.round(n.kg * 100) / 100);
        if (problem) throw new ValidationError(problem);
      }
    }
  }

  for (const b of after.bins) {
    const prior = before.bins.find((x) => x.factoryBin === b.factoryBin)?.balanceKg ?? 0;
    if (b.balanceKg < -0.001 && b.balanceKg < prior - 0.001) {
      throw new ValidationError(`${what} would leave production bin ${b.factoryBin} at ${kg(b.balanceKg)}: more has been taken out of it for calibration than that leaves in it.`);
    }
  }
  if (!opts.silosMayDrop) await assertSilosCoverCooked(db, site, before.batchCode, what);
}

/**
 * The day's empty pallets, jute bags, dust and voids for one production bin, saved once: nobody changes them after (user, 4 Dec 2026:
 * "nobody can change once entered"). Only a day and bin
 * that pallets went into (from loads weighed since 1 Dec 2026) has one: a day-end of nothing would share out nothing.
 */
export async function saveDayEnd(site: string, actor: Actor, ref: string, input: DayEndInput): Promise<ProductionBinsView> {
  const code = await prisma.$transaction(async (tx) => {
    const batchCode = await runCode(tx, site, ref);
    const date = (input.date ?? "").trim();
    if (!isIsoDate(date)) throw new ValidationError("A date is required.");
    const factoryBin = (input.factoryBin ?? "").trim().toUpperCase();
    if (!factoryBin) throw new ValidationError("Choose the production bin.");

    const before = await stockSnapshot(tx, batchCode);
    const facts = await runFacts(tx, [batchCode]);
    const group = dayEndGroups(facts.loads, facts.records).find((g) => dayEndKey(g.date, g.factoryBin) === dayEndKey(date, factoryBin));
    if (!group) throw new ValidationError(`No pallet went into production bin ${factoryBin} on ${date} in this run: weigh the pallets first.`);
    if (group.record) throw new ValidationError(`The day-end weights of production bin ${factoryBin} on ${date} are already saved. They can't be changed.`);
    const problem = finalWeightError(input, group.pallets, { dayEnd: true });
    if (problem) throw new ValidationError(problem);

    const key = { batchCode, date, factoryBin };
    const stacks = (input.emptyPallets ?? []).filter((s) => blank(s.weightKg) !== null);
    const data = { dustKg: blank(input.dustKg), voidsKg: blank(input.voidsKg), bagsKg: blank(input.bagsKg), savedById: actor.id, savedAt: new Date() };
    await tx.dayEndWeight.create({ data: { ...key, ...data } });
    await tx.dayEndPalletStack.createMany({ data: stacks.map((s) => ({ ...key, weightKg: s.weightKg!.trim(), count: blank(s.count) })) });
    // Gross already sent and cooked turns into its net here, so the silos may now hold less than was cooked: the day's real
    // weights are saved all the same, and the silo stock shows the figure to check (never block a value).
    await assertStocksAfter(tx, site, before, `The day-end weights of ${factoryBin} on ${formatDate(date)}`, { silosMayDrop: true });
    return batchCode;
  });
  return getProductionBins(site, code);
}

/**
 * RCN sent from production bins to the silos: one bin (factoryBin, kg) or several at once (lines, 4 Dec 2026), all or none.
 * Not more than each bin holds, net and gross waiting for its day-end weights together (contract takeOutError /
 * takeOutsError). Each bin's kg are saved out of its net first, the rest as gross (contract splitTakeOut, 8 Dec 2026).
 */
export async function addTakeOut(site: string, actor: Actor, ref: string, input: TakeOutInput): Promise<ProductionBinsView> {
  const code = await prisma.$transaction(async (tx) => {
    const batchCode = await runCode(tx, site, ref);
    const date = (input.date ?? "").trim();
    if (date && !isIsoDate(date)) throw new ValidationError("The date isn't a date.");
    const before = await stockSnapshot(tx, batchCode);
    const binOf = (bin: string) => before.bins.find((b) => b.factoryBin === bin);
    const balanceOf = (bin: string) => binOf(bin)?.balanceKg ?? null;
    const pendingOf = (bin: string) => binOf(bin)?.pendingGrossKg ?? 0;
    const lines = input.lines ?? [{ factoryBin: input.factoryBin, kg: input.kg }];
    const one = (input.factoryBin ?? "").trim().toUpperCase();
    const problem = input.lines ? takeOutsError(date, lines, balanceOf, pendingOf) : takeOutError(input, balanceOf(one), pendingOf(one));
    if (problem) throw new ValidationError(problem);
    // One create per bin and part, not createMany: the production logs then show each line, not one bulk summary.
    for (const l of lines.filter((x) => (x.kg ?? "").trim() !== "")) {
      const factoryBin = l.factoryBin!.trim().toUpperCase();
      for (const part of splitTakeOut(Number(l.kg), balanceOf(factoryBin) ?? 0, pendingOf(factoryBin))) {
        await tx.productionBinTakeOut.create({ data: { batchCode, date, factoryBin, kg: String(part.kg), basis: part.basis, createdById: actor.id } });
      }
    }
    return batchCode;
  });
  return getProductionBins(site, code);
}

/** A take-out recorded by mistake: its kg go back into the production bin, out of the silos, unless the run already cooked them. */
export async function deleteTakeOut(site: string, id: number): Promise<ProductionBinsView> {
  const code = await prisma.$transaction(async (tx) => {
    const row = await tx.productionBinTakeOut.findFirst({ where: { id, batch: { warehouse: site } } });
    if (!row) throw new ValidationError(`Take-out ${id} doesn't exist at ${site}.`);
    const before = await stockSnapshot(tx, row.batchCode);
    await tx.productionBinTakeOut.delete({ where: { id } });
    await assertStocksAfter(tx, site, before, `Removing take-out #${id}`);
    return row.batchCode;
  });
  return getProductionBins(site, code);
}
