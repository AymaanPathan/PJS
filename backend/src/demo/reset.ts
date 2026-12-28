/**
 * Puts the demo database back to its starting data: empty every table, then load the practice records again. Run when a demo
 * server first starts (prisma/seedDemo.ts) and by an Admin between classes (routes/demo.ts).
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { auditStore } from "../audit/context.js";
import { prisma } from "../db.js";
import { ValidationError } from "../domain/validation.js";
import { ensureDemoUsers } from "../../prisma/demoUsers.js";
import { assertDemoDatabase } from "./mode.js";
import { DEMO_FACTORY, DEMO_UNIT } from "./people.js";
import { signInAs } from "./client.js";
import { addPacking, addPractice } from "./procurement.js";
import { addDemoProduction, demoLot, PRODUCTION_BIN } from "./production.js";

/** Marks the loader's own requests, which must get through while everyone else's are held off. New on every start. */
export const LOADER_HEADER = "x-demo-loader";
export const LOADER_KEY = randomUUID();

let resetting = false;
export const isResetting = () => resetting;

/** Kept as the schema's comment, so it isn't a table of its own: when the data was last loaded in full, or nothing. */
const setLoadedAt = (at: string) => prisma.$executeRawUnsafe(`COMMENT ON SCHEMA public IS '${at}'`);
export async function demoLoadedAt(): Promise<string | null> {
  const [row] = await prisma.$queryRaw<{ at: string | null }[]>`SELECT obj_description('public'::regnamespace, 'pg_namespace') AS at`;
  return row?.at && /^\d{4}-\d\d-\d\dT/.test(row.at) ? row.at : null;
}

async function emptyEverything() {
  await assertDemoDatabase(prisma);
  const tables = await prisma.$queryRaw<{ t: string }[]>`
    SELECT quote_ident(tablename) AS t FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((r) => r.t).join(", ")} RESTART IDENTITY CASCADE`);
  // RESTART IDENTITY covers only sequences a column owns; supplier numbers use one of their own.
  const sequences = await prisma.$queryRaw<{ s: string }[]>`SELECT quote_ident(sequencename) AS s FROM pg_sequences WHERE schemaname = 'public'`;
  for (const { s } of sequences) await prisma.$executeRawUnsafe(`ALTER SEQUENCE ${s} RESTART`);
}

export async function resetDemo(app: FastifyInstance): Promise<void> {
  await assertDemoDatabase(prisma);
  const password = process.env.DEMO_PASSWORD;
  if (!password) throw new Error("DEMO_PASSWORD isn't set: nobody could sign in to the demo.");
  if (resetting) throw new ValidationError("The demo is already being reset. Try again in a minute.");
  resetting = true;
  // Outside the request that asked for it: the change log would otherwise put the new records down to its Admin's account,
  // which is among the first things emptied.
  await auditStore.exit(() => load(app, password)).finally(() => { resetting = false; });
}

async function load(app: FastifyInstance, password: string): Promise<void> {
  // Cleared first: a load that stops halfway is started again on the next start, never taken for a full one.
  await setLoadedAt("");
  await emptyEverything();
  await prisma.warehouse.createMany({ data: [DEMO_UNIT, DEMO_FACTORY].map((w) => ({ ...w, source: "demo data" })) });
  await ensureDemoUsers(prisma, { SEED_DEMO_USERS: "true", DEMO_PASSWORD: password });
  const as = signInAs(app, password, { [LOADER_HEADER]: LOADER_KEY });
  await addDemoProduction(DEMO_FACTORY.name);
  await addPractice(as);
  await addPacking(as, "DEMO-RUN-A", PRODUCTION_BIN, demoLot(1));
  // The loader's own sign-ins are not people using the demo.
  await prisma.session.deleteMany();
  await setLoadedAt(new Date().toISOString());
}
