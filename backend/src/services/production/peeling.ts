/**
 * Phase 7, manual peeling: a day's kg per grade and each worker's kg, per production run (contract domain/peeling.ts).
 * What it peels is what the run's Borma trolleys sent to peeling, so a day peeling more than that is a note, never a
 * refusal: the sheet's own days are typed by hand.
 */
import type { Prisma } from "@prisma/client";
import { PEELING_GRADES, peelingDayError, peelingDayNotes, peelingFigures, type PeelingDayInput, type PeelingDayView, type PeelingGrade, type PeelingWorker } from "@anagroci/contract/domain/peeling";
import { prisma } from "../../db.js";
import { ValidationError } from "../../domain/validation.js";
import { runWhere } from "./batches.js";
import type { Actor } from "./rcnReceipts.js";

type Tx = Prisma.TransactionClient;
type Row = Prisma.PeelingDayGetPayload<{ include: { createdBy: { select: { displayName: true } } } }>;

/** The run's days, oldest first, each with what was left to peel before it (the Borma's kg to peeling, less the days before). */
export function peelingDayViews(rows: Row[], sentToPeelingKg: number): PeelingDayView[] {
  let peeled = 0;
  return [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id).map((d) => {
    const day = { date: d.date, grades: d.grades as Partial<Record<PeelingGrade, string>>, workers: d.workers as unknown as PeelingWorker[] };
    const left = sentToPeelingKg - peeled;
    const figures = peelingFigures(day);
    peeled += figures.totalKg;
    return {
      id: d.id, batchCode: d.batchCode, ...day, figures, notes: peelingDayNotes(day, left),
      createdBy: d.createdBy?.displayName ?? null, createdAt: d.createdAt.toISOString(),
    };
  });
}

export async function listPeelingDays(tx: Tx | typeof prisma, batchCode: string, sentToPeelingKg: number): Promise<PeelingDayView[]> {
  const rows = await tx.peelingDay.findMany({ where: { batchCode }, include: { createdBy: { select: { displayName: true } } } });
  return peelingDayViews(rows, sentToPeelingKg);
}

/** Only what the sheet has: grades with kg, workers with a name. */
function clean(input: PeelingDayInput) {
  const grades = Object.fromEntries(PEELING_GRADES.map((g) => [g, (input.grades?.[g] ?? "").trim()]).filter(([, v]) => v));
  const workers = (input.workers ?? []).map((w) => ({ name: (w.name ?? "").trim(), kg: (w.kg ?? "").trim() })).filter((w) => w.name || w.kg);
  return { grades, workers };
}

export async function addPeelingDay(site: string, actor: Actor, input: PeelingDayInput): Promise<void> {
  const problem = peelingDayError(input);
  if (problem) throw new ValidationError(problem);
  const batch = await prisma.productionBatch.findFirst({ where: runWhere(site, input.batchCode ?? ""), select: { code: true } });
  if (!batch) throw new ValidationError(`Production run ${input.batchCode ?? ""} doesn't exist at ${site}.`);
  const { grades, workers } = clean(input);
  await prisma.peelingDay.create({ data: { batchCode: batch.code, date: input.date!.trim(), grades, workers, createdById: actor.id } });
}

export async function deletePeelingDay(site: string, id: number): Promise<void> {
  const d = await prisma.peelingDay.findFirst({ where: { id, batch: { warehouse: site } } });
  if (!d) throw new ValidationError(`Peeling day ${id} doesn't exist at ${site}.`);
  await prisma.peelingDay.delete({ where: { id: d.id } });
}
