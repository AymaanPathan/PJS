/**
 * One account for every year (28 Dec 2026): a person signs in once and may change year. Their row is in each year's User table,
 * since that year's records point at it, and every change is copied to all of them in the same save: someone deactivated in one
 * year is out of every year, and a new password works in all.
 *
 * The warehouse is the exception it has to be. Each year has its own warehouse list, so a year without the one an account
 * was moved to leaves the account where it was there.
 */
import { Prisma } from "@prisma/client";
import { currentYear } from "./context.js";
import { openYears } from "./openYears.js";
import { tableIn } from "./schema.js";

const COLUMNS = Prisma.dmmf.datamodel.models.find((m) => m.name === "User")!.fields.filter((f) => f.kind === "scalar").map((f) => f.name);
const list = COLUMNS.map((c) => `"${c}"`).join(", ");
const SHARED = COLUMNS.filter((c) => !["id", "createdAt", "warehouse"].includes(c));

/** The account's columns as another year can hold them. */
const columnsFor = (to: number) => COLUMNS
  .map((c) => (c === "warehouse" ? `(SELECT w."name" FROM ${tableIn(to, "Warehouse")} w WHERE w."name" = u."warehouse")` : `u."${c}"`)).join(", ");

type Db = Pick<Prisma.TransactionClient, "$executeRawUnsafe">;

/** Copies one account, just saved in this year, to every other open year. Inside the save's transaction. */
export async function copyAccountToOtherYears(tx: Db, userId: string): Promise<void> {
  const from = currentYear();
  for (const to of (await openYears()).filter((y) => y !== from)) {
    await tx.$executeRawUnsafe(
      `INSERT INTO ${tableIn(to, "User")} AS t (${list}) SELECT ${columnsFor(to)} FROM ${tableIn(from, "User")} u WHERE u."id" = $1
       ON CONFLICT ("id") DO UPDATE SET ${SHARED.map((c) => `"${c}" = excluded."${c}"`).join(", ")},
         "warehouse" = CASE WHEN excluded."role" = 'admin' THEN NULL ELSE COALESCE(excluded."warehouse", t."warehouse") END`,
      userId,
    );
  }
}

/** Accounts made outside the app since (the seed's first admin): added to the year where missing, never changed there. */
export async function addMissingAccounts(db: Db, from: number, to: number): Promise<void> {
  await db.$executeRawUnsafe(`INSERT INTO ${tableIn(to, "User")} (${list}) SELECT ${columnsFor(to)} FROM ${tableIn(from, "User")} u ON CONFLICT DO NOTHING`);
}
