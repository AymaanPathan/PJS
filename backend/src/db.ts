/**
 * The one database client every service uses. Every write a signed-in person makes goes through the change log
 * (audit/changeLog.ts): a hook on all models reads the old values, runs the write and records what changed. Inside `prisma.$transaction(async (tx) => …)` the
 * log reads and writes through that same transaction, so a save that is rolled back leaves no log row.
 *
 * Each year's portal has its own tables (years/schema.ts). `prisma` is always the client of the year the request is for
 * (years/context.ts), so a service reads and writes that year and can't reach another by accident. The two things that cross
 * years say so: `yearDb(year)` and `accountsDb`.
 *
 * Use the callback form of $transaction. The list form (`$transaction([q1, q2])`) can't carry the log's own reads and
 * writes, so it isn't offered here.
 */
import { PrismaClient } from "@prisma/client";
import { FIRST_YEAR } from "@anagroci/contract/domain/portalYear";
import { isLogged, loggedWrite } from "./audit/changeLog.js";
import { auditStore, currentAudit } from "./audit/context.js";
import { currentYear } from "./years/context.js";
import { urlOf } from "./years/schema.js";

function connect(year: number) {
  const base = year === FIRST_YEAR ? new PrismaClient() : new PrismaClient({ datasourceUrl: urlOf(year) });

  const logged = base.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          // Only a person's changes are logged: a write no signed-in person made (the seeder, scripts, tests) isn't.
          const audit = currentAudit();
          if (!isLogged(model, operation) || !audit.userId) return query(args);
          return loggedWrite((audit.tx ?? base) as Record<string, any>, model, operation, args, query);
        },
      },
    },
  });

  const runTransaction = logged.$transaction.bind(logged) as (...a: any[]) => Promise<any>;

  /** The logged client, with $transaction putting the open transaction where the log can reach it. */
  return new Proxy(logged, {
    get(target, prop, receiver) {
      if (prop === "$transaction") {
        return (fn: unknown, opts?: unknown) => {
          if (typeof fn !== "function") throw new Error("Use prisma.$transaction(async (tx) => …): the change log needs the callback form.");
          return runTransaction((tx: unknown) => auditStore.run({ ...currentAudit(), tx }, () => (fn as (tx: unknown) => unknown)(tx)), opts);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  }) as unknown as PrismaClient;
}

const clients = new Map<number, PrismaClient>();

/** One year's client, whatever year the request is for. Only for what is meant to cross years. */
export function yearDb(year: number): PrismaClient {
  let client = clients.get(year);
  if (!client) clients.set(year, (client = connect(year)));
  return client;
}

/** The first year's tables: where sign-in sessions are, since one sign-in is for every year. */
export const accountsDb: PrismaClient = yearDb(FIRST_YEAR);

/** Its methods run on the year's own client: Prisma reads its own fields through `this`, and would find another year's here. */
export const prisma = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const db = yearDb(currentYear());
    const value = Reflect.get(db, prop);
    return typeof value === "function" ? value.bind(db) : value;
  },
});
