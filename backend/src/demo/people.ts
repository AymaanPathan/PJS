/** The practice warehouses and the people who work there: one per role, all invented (prisma/demoUsers.ts makes the list). */
import type { PrismaClient } from "@prisma/client";
import type { DemoPerson } from "@anagroci/contract/types/demo";
import { demoUsersFor, type DemoUser } from "../../prisma/demoUsers.js";

// "DEMO" is in every name on purpose: a screenshot or an export of practice data can't pass for the client's.
export const DEMO_UNIT = { name: "DEMO UNIT", kind: "REGIONAL_CENTRAL", type: "UNIT", code: "DMU" } as const;
export const DEMO_FACTORY = { name: "DEMO FACTORY", kind: "FACTORY", type: "CENTRAL", code: "DMO" } as const;

export const DEMO_PEOPLE: DemoUser[] = demoUsersFor([DEMO_UNIT, DEMO_FACTORY]);
const USERNAMES = DEMO_PEOPLE.map((p) => p.username);
export const isDemoPerson = (username: string) => USERNAMES.includes(username);

/** The practice people who can be signed in as, in the order they are listed above. Accounts trainees add themselves are left out. */
export async function listDemoPeople(prisma: PrismaClient): Promise<DemoPerson[]> {
  const rows = await prisma.user.findMany({
    where: { username: { in: USERNAMES }, active: true }, select: { username: true, displayName: true, role: true, warehouse: true },
  });
  return (rows as DemoPerson[]).sort((a, b) => USERNAMES.indexOf(a.username) - USERNAMES.indexOf(b.username));
}
