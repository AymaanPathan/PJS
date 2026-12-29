/**
 * The year in a request's address: /2027/api/… is /api/… in 2027's portal. Fastify drops the year before routing, so routes,
 * auth/policy.ts and the rest read the address they always did; the hook below runs the request in that year. An address with
 * no year is the first one's: that is what every link and open tab from before years existed means.
 */
import type { IncomingMessage } from "node:http";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { FIRST_YEAR, splitYear } from "@anagroci/contract/domain/portalYear";
import { YearNotOpenError } from "../domain/validation.js";
import { inYear } from "./context.js";
import { openYears } from "./openYears.js";

const yearOfRequest = new WeakMap<IncomingMessage, number>();

/** Fastify's `rewriteUrl`. */
export function dropYear(req: IncomingMessage): string {
  const url = req.url ?? "/";
  const { year, rest } = splitYear(url);
  if (year === null || !rest.startsWith("/api")) return url;
  yearOfRequest.set(req, year);
  return rest;
}

export const yearOf = (req: FastifyRequest): number => yearOfRequest.get(req.raw) ?? FIRST_YEAR;

/** First of all the hooks: everything after it, sign-in included, reads the request's year. The callback form keeps the rest
 * of the request inside the context (as audit/context.ts). */
export function registerYear(app: FastifyInstance) {
  app.addHook("onRequest", (req, _reply, done) => {
    const year = yearOf(req);
    if (year === FIRST_YEAR) return inYear(year, done);
    openYears().then((open) => (open.includes(year) ? inYear(year, done) : done(new YearNotOpenError(year))), done);
  });
}
