/**
 * Production bins (1 Dec 2026): each day's empty pallets, dust and voids per production bin, and RCN taken out of a production
 * bin for calibration. Thin, like calibration.ts. The production team sees them; Admin and the Production Incharge record them.
 * The warehouse team never reaches them (18 Nov 2026: "the warehouse guy will not see the entire production process"), but for
 * one thing: the day-end summary, read only (user, 29 Dec 2026).
 */
import type { FastifyInstance } from "fastify";
import type { DayEndInput, TakeOutInput } from "@anagroci/contract/types/productionBins";
import { currentUser, requireRole } from "../auth/plugin.js";
import { addTakeOut, deleteTakeOut, getDayEndSummary, getProductionBins, saveDayEnd } from "../services/production/productionBins.js";
import { getBinStockReport } from "../services/production/binStock.js";
import { addFactoryBin, listFactoryBins } from "../services/production/factoryBins.js";
import { siteFor } from "./productionBatches.js";

export async function productionBinRoutes(app: FastifyInstance) {
  const watchers = { preHandler: requireRole("admin", "production_incharge", "factory_manager") };
  const production = { preHandler: requireRole("admin", "production_incharge") };

  app.get("/api/production/batches/:code/production-bins", watchers, async (req) => {
    const { code } = req.params as { code: string };
    return getProductionBins(await siteFor(req), code);
  });

  // The production bin stock report: every production bin at the factory, read only (the client's "3. RCN Stock Report").
  app.get("/api/production/bin-stock", watchers, async (req) => getBinStockReport(await siteFor(req)));

  // The factory's list of production bins (8 Dec 2026): read by everyone who sees the production bins, added to by production.
  app.get("/api/production/factory-bins", watchers, async (req) => listFactoryBins(await siteFor(req)));
  app.post("/api/production/factory-bins", production, async (req, reply) =>
    reply.code(201).send(await addFactoryBin(await siteFor(req), currentUser(req), (req.body ?? {}) as { code?: string })));

  app.get("/api/production/batches/:code/day-ends", { preHandler: requireRole("admin", "warehouse_incharge", "production_incharge", "factory_manager") }, async (req) => {
    const { code } = req.params as { code: string };
    return getDayEndSummary(await siteFor(req), code);
  });
  app.put("/api/production/batches/:code/day-ends", production, async (req) => {
    const { code } = req.params as { code: string };
    return saveDayEnd(await siteFor(req), currentUser(req), code, (req.body ?? {}) as DayEndInput);
  });

  app.post("/api/production/batches/:code/take-outs", production, async (req, reply) => {
    const { code } = req.params as { code: string };
    return reply.code(201).send(await addTakeOut(await siteFor(req), currentUser(req), code, (req.body ?? {}) as TakeOutInput));
  });

  app.delete("/api/production/take-outs/:id", production, async (req) => {
    const { id } = req.params as { id: string };
    return deleteTakeOut(await siteFor(req), Number(id));
  });
}
