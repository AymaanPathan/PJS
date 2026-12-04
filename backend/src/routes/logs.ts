/**
 * The Logs page: every field change on a warehouse's trucks, and every other saved change at it (the change log). Warehouse Incharge sees their own warehouse (scopedSite pins
 * it), an admin any or all. Branch Managers and QFS Officers are refused by auth/policy.ts's default-deny; price and
 * amount rows are dropped for roles that may not see them by auth/redact.ts, like every other response.
 *
 * Production has its own log (user, 1 Dec 2026), for the Admin and the Production Incharge only: every saved change at the
 * factory's production, or one load's. The warehouse's Logs page keeps production's intake only (services/changeLog.ts).
 */
import type { FastifyInstance } from "fastify";
import { listSiteFieldChanges } from "../services/fieldHistory.js";
import { canReadProductionLogs } from "@anagroci/contract/data/roles";
import { listChangeLog } from "../services/changeLog.js";
import { scopedSite } from "../auth/scope.js";
import { currentUser } from "../auth/plugin.js";
import { resolveSite } from "../domain/site.js";
import { ForbiddenError } from "../domain/validation.js";
import { siteFor } from "./productionBatches.js";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function logRoutes(app: FastifyInstance) {
  app.get("/api/field-changes", async (req, reply) => {
    const { warehouse, from, to } = req.query as { warehouse?: string; from?: string; to?: string };
    for (const d of [from, to]) if (d && !ISO_DATE.test(d)) return reply.code(400).send({ error: "Dates must be YYYY-MM-DD." });
    return listSiteFieldChanges(await scopedSite(req, warehouse), from, to);
  });

  // Everything else that was saved: transfers, delivery plans, masters, production… (audit/changeLog.ts).
  app.get("/api/change-log", async (req, reply) => {
    const { warehouse, from, to } = req.query as { warehouse?: string; from?: string; to?: string };
    for (const d of [from, to]) if (d && !ISO_DATE.test(d)) return reply.code(400).send({ error: "Dates must be YYYY-MM-DD." });
    return listChangeLog(await scopedSite(req, warehouse), from, to);
  });

  app.get("/api/production/logs", async (req, reply) => {
    if (!canReadProductionLogs(currentUser(req).role)) throw new ForbiddenError("Production's log is for the Admin and the Production Incharge.");
    const { from, to, load } = req.query as { from?: string; to?: string; load?: string };
    for (const d of [from, to]) if (d && !ISO_DATE.test(d)) return reply.code(400).send({ error: "Dates must be YYYY-MM-DD." });
    // The factory, as every production page has it: an Admin's choice (?warehouse=), anyone else's own.
    const site = await resolveSite(await siteFor(req));
    return listChangeLog(site, from, to, load ? { kind: "load", loadId: load } : { kind: "production" });
  });
}
