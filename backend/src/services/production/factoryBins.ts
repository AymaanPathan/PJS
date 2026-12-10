/**
 * A factory's list of production bins (8 Dec 2026): the Production Incharge picks a pallet's bin from it and adds a bin it
 * doesn't have. The rules are contract domain/factoryBins.ts; the unique index is the last word when two people add the same
 * bin at once.
 */
import { Prisma } from "@prisma/client";
import { factoryBinCode, factoryBinProblem } from "@anagroci/contract/domain/factoryBins";
import { prisma } from "../../db.js";
import { ValidationError } from "../../domain/validation.js";
import type { Actor } from "./productionBins.js";

/** The factory's production bins, by name. */
export async function listFactoryBins(site: string): Promise<string[]> {
  const rows = await prisma.factoryBin.findMany({ where: { warehouse: site }, select: { code: true }, orderBy: { code: "asc" } });
  return rows.map((r) => r.code);
}

/** Adds a bin to the factory's list; refused when it, or another spelling of it, is there already. Returns the list. */
export async function addFactoryBin(site: string, actor: Actor, input: { code?: string }): Promise<string[]> {
  const code = factoryBinCode(input.code);
  const problem = factoryBinProblem(code, await listFactoryBins(site));
  if (problem) throw new ValidationError(problem);
  try {
    await prisma.factoryBin.create({ data: { warehouse: site, code, createdById: actor.id } });
  } catch (err) {
    // Someone else added it a moment ago.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw new ValidationError(`${code} is already in the list.`);
    throw err;
  }
  return listFactoryBins(site);
}
