/**
 * Which year's portal the work in hand belongs to (contract domain/portalYear.ts). Set once per request from its address
 * (years/plugin.ts); db.ts then gives every service that year's database, so none of them has to know about years. Outside a
 * request (scripts, tests calling services directly) it is the first year, whose records are where they always were.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { FIRST_YEAR } from "@anagroci/contract/domain/portalYear";

const store = new AsyncLocalStorage<number>();

export const currentYear = (): number => store.getStore() ?? FIRST_YEAR;

export const inYear = <T>(year: number, fn: () => T): T => store.run(year, fn);
