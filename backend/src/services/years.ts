/**
 * Opening a year (28 Dec 2026, client: "when a user selects 2027 it should be a completely fresh portal"). A new year starts
 * with the setup it can't work without — warehouses, accounts, suppliers, origins and Bins, as the year before has them — and
 * not one record: no truck, stock, run, jute balance or log. From then on the two lists are apart: a supplier added in 2027
 * isn't in 2026. Accounts alone stay shared (years/accounts.ts).
 */
import { Prisma } from "@prisma/client";
import { currentPortalYear, FIRST_YEAR, nextYearToOpen, type PortalYears } from "@anagroci/contract/domain/portalYear";
import { accountsDb } from "../db.js";
import { DEMO_MODE } from "../demo/mode.js";
import { ValidationError } from "../domain/validation.js";
import { addMissingAccounts } from "../years/accounts.js";
import { migrateYear } from "../years/migrate.js";
import { forgetOpenYears, openedComment, openYears } from "../years/openYears.js";
import { schemaOf, tableIn } from "../years/schema.js";

/** What a new year takes from the one before, each after what it points at. */
const SETUP = ["Warehouse", "WarehouseAlias", "User", "Supplier", "BranchManagerSupplier", "Origin", "Bin", "FactoryBin"] as const;

export async function portalYears(): Promise<PortalYears> {
  const open = await openYears();
  return { open, current: currentPortalYear(open, new Date().getUTCFullYear()), next: nextYearToOpen(open) };
}

/** A counter of the table's own is left out: the new year numbers its rows itself. */
const columnsOf = (model: string) => Prisma.dmmf.datamodel.models.find((m) => m.name === model)!.fields
  .filter((f) => (f.kind === "scalar" || f.kind === "enum") && !(f.isId && f.type === "Int")).map((f) => `"${f.name}"`).join(", ");

/**
 * Whether a year's tables are built and up to date: it has every migration the first year has, and none half done. Building them
 * is nearly all the time opening a year takes (every migration there has ever been), so it is done ahead: see prepareNextYear.
 */
async function tablesReady(year: number): Promise<boolean> {
  const history = tableIn(year, "_prisma_migrations");
  const [found] = await accountsDb.$queryRawUnsafe<{ there: boolean }[]>(`SELECT to_regclass('${history}') IS NOT NULL AS there`);
  if (!found?.there) return false;
  const [left] = await accountsDb.$queryRawUnsafe<{ n: number }[]>(`SELECT (
    (SELECT count(*) FROM ${tableIn(FIRST_YEAR, "_prisma_migrations")} a WHERE a.finished_at IS NOT NULL AND a.rolled_back_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM ${history} b WHERE b.migration_name = a.migration_name AND b.finished_at IS NOT NULL AND b.rolled_back_at IS NULL))
    + (SELECT count(*) FROM ${history} WHERE finished_at IS NULL AND rolled_back_at IS NULL))::int AS n`);
  return left?.n === 0;
}

let building: Promise<void> | null = null;

/** Builds the tables of a year that isn't open, unless they are ready. One build at a time: a second caller waits for the first. */
function buildTables(year: number): Promise<void> {
  building ??= (async () => {
    if (await tablesReady(year)) return;
    await accountsDb.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS "${schemaOf(year)}"`);
    await migrateYear(year);
  })().finally(() => { building = null; });
  return building;
}

/**
 * Has the next year's tables standing by, so that opening it only copies the setup. Run in the background when the server starts
 * and after a year is opened. They stay empty and unserved until an Admin opens the year (years/openYears.ts). A failure
 * costs nothing but the wait: opening builds what is missing.
 */
export async function prepareNextYear(): Promise<void> {
  if (!DEMO_MODE) await buildTables(nextYearToOpen(await openYears()));
}

let opening = false;

export async function openYear(year: number): Promise<PortalYears> {
  if (DEMO_MODE) throw new ValidationError("Demo mode has one year only.");
  const next = nextYearToOpen(await openYears());
  if (year !== next) throw new ValidationError(year < next && year >= FIRST_YEAR ? `${year} is already open.` : `Years open one after another: ${next} is next.`);
  if (opening) throw new ValidationError("A year is already being opened. Try again in a minute.");
  opening = true;
  try {
    // One already under way may fail for a reason of its own (the server had only just started): then this is the second try.
    await buildTables(year).catch(() => buildTables(year));
    await accountsDb.$transaction(async (tx) => { await fill(tx, year - 1, year); }, { timeout: 60_000 });
  } finally {
    opening = false;
    forgetOpenYears();
  }
  return portalYears();
}

async function fill(tx: Prisma.TransactionClient, from: number, to: number): Promise<void> {
  // Empties what a failed attempt, or a migration that adds rows of its own, left there. Only ever a year that isn't open:
  // read again here, inside the transaction, since this is the one statement that could destroy records.
  const [made] = await tx.$queryRaw<{ comment: string | null }[]>`SELECT obj_description(oid, 'pg_namespace') AS comment FROM pg_namespace WHERE nspname = ${schemaOf(to)}`;
  if (to === FIRST_YEAR || !made || made.comment) throw new Error(`Refusing to fill ${to}: it is already open.`);
  const tables = await tx.$queryRaw<{ t: string }[]>`SELECT tablename::text AS t FROM pg_tables WHERE schemaname = ${schemaOf(to)} AND tablename <> '_prisma_migrations'`;
  await tx.$executeRawUnsafe(`TRUNCATE ${tables.map((r) => tableIn(to, r.t)).join(", ")} RESTART IDENTITY CASCADE`);

  for (const table of SETUP) {
    const cols = columnsOf(table);
    await tx.$executeRawUnsafe(`INSERT INTO ${tableIn(to, table)} (${cols}) SELECT ${cols} FROM ${tableIn(from, table)}`);
  }
  // Supplier numbers (SUP-0001) come from a sequence, which goes on after the suppliers just copied.
  await tx.$executeRawUnsafe(`SELECT setval('"${schemaOf(to)}".supplier_no_seq', last_value, is_called) FROM "${schemaOf(from)}".supplier_no_seq`);
  await tx.$executeRawUnsafe(`COMMENT ON SCHEMA "${schemaOf(to)}" IS '${openedComment(new Date())}'`);
}

/** Every start (prisma/seed.ts): each open year gets the migrations this version brought, as the first year just did. */
export async function updateOpenYears(): Promise<number[]> {
  // Postgres lets one migration run at a time in the whole database: one waiting on a build would give up after ten seconds.
  await building?.catch(() => {});
  const later = (await openYears()).filter((y) => y !== FIRST_YEAR);
  for (const year of later) {
    await migrateYear(year);
    await addMissingAccounts(accountsDb, FIRST_YEAR, year);
  }
  return later;
}
