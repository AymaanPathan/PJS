/**
 * Demo mode (25 Dec 2026, user: the client teaches their employees the whole app on dummy data, without the real records
 * being touched). It is this same app run a second time with DEMO_MODE=true against its own database, and the browser
 * reaches it under /demo. Nothing in the services knows about it, so what people practise is exactly what they will use.
 *
 * What keeps the two apart: a separate process with only the demo database's address, a separate Postgres
 * (docker-compose*.yml), and a separate session cookie, so one browser can be signed in to both.
 */
import type { PrismaClient } from "@prisma/client";

export const DEMO_MODE = process.env.DEMO_MODE === "true";

/** A demo database says so in its name. Resetting empties every table, so it must never run on any other. */
const DEMO_DB_NAME = /_demo$/;

export async function assertDemoDatabase(prisma: Pick<PrismaClient, "$queryRaw">): Promise<void> {
  if (!DEMO_MODE) throw new Error("DEMO_MODE isn't on: demo data is only ever loaded or reset on the demo server.");
  const [row] = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database()::text AS name`;
  if (!row || !DEMO_DB_NAME.test(row.name)) {
    throw new Error(`Refusing to touch the database "${row?.name}": demo mode only runs on a database whose name ends in "_demo".`);
  }
}
