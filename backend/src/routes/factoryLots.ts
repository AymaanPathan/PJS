/**
 * Production Phases 3–4: Lots, by-products and the boiler. Thin, like calibration.ts. The factory's side, after a load
 * is accepted: the production team sees it, and the Production Incharge (or Admin) records it, quality checks included.
 * The warehouse team never reaches it (18 Nov 2026).
 */
import type { FastifyInstance } from "fastify";
import type { BatchLots, BoilerInput, CoolingInput, CookRunInput, CookRunPatch, LotEntryInput, ShellingDayInput, TruckInput } from "@anagroci/contract/types/lots";
import { currentUser, requireRole } from "../auth/plugin.js";
import { prisma } from "../db.js";
import {
  addBoilerReading, addTruck, deleteBoilerReading, deleteTruck, listBoilerReadings, listTrucks, storeBalances, updateTruck,
} from "../services/production/byProducts.js";
import {
  addLotEntry, addShellingDay, approveAllOfKind, deleteCookRun, deleteLotEntry, deleteShellingDay, listLots, moveToCooling, reviewLotEntry, startLot, updateCookRun,
} from "../services/production/factoryLots.js";
import { runFactoryBins } from "../services/production/productionBins.js";
import { coolingLines, coolingStockReport } from "../services/production/coolingStock.js";
import { siteFor } from "./productionBatches.js";
import { runWhere } from "../services/production/batches.js";

export async function factoryLotRoutes(app: FastifyInstance) {
  const reviewers = { preHandler: requireRole("admin", "production_incharge") };
  // The factory is the production team's to see (canSeeFactory): the warehouse team sees its loads, nothing after.
  const watchers = { preHandler: requireRole("admin", "production_incharge", "factory_manager", "qfs_officer") };
  // A Lot's quality checks: a QFS Officer's wait for the Production Incharge; the floor's own records stay the Incharge's
  // (addLotEntryIn refuses them to anyone else).
  const checkers = { preHandler: requireRole("admin", "production_incharge", "qfs_officer") };

  app.get("/api/production/batches/:code/lots", watchers, async (req, reply): Promise<BatchLots | undefined> => {
    const { code } = req.params as { code: string };
    const site = await siteFor(req);
    const batch = await prisma.productionBatch.findFirst({ where: runWhere(site, code), select: { code: true } });
    if (!batch) {
      reply.code(404).send({ error: `Production run ${code} not found` });
      return undefined;
    }
    const [lots, stores, trucks, boiler, all, bins, cooling] = await Promise.all([
      listLots(site, batch.code), storeBalances(prisma, site), listTrucks(site), listBoilerReadings(site),
      prisma.factoryLot.findMany({ where: { batch: { warehouse: site } }, select: { code: true } }),
      runFactoryBins(prisma, batch.code), coolingLines(site, [batch.code]),
    ]);
    const lastLotBin = [...lots].reverse().find((l) => l.factoryBin)?.factoryBin ?? null;
    return {
      lots, stores, trucks, boiler, allLotCodes: all.map((l) => l.code),
      factoryBins: bins.bins, suggestedBin: lastLotBin && bins.bins.includes(lastLotBin) ? lastLotBin : bins.lastSent, coolingLines: cooling,
    };
  });

  // The cooling silos for the whole factory: the Daily production report's "Cooling Silos Stock Report", and each silo now.
  app.get("/api/production/cooling-stock", watchers, async (req) => coolingStockReport(await siteFor(req)));

  app.post("/api/production/factory-lots", reviewers, async (req, reply) => {
    const lot = await startLot(await siteFor(req), currentUser(req).id, (req.body ?? {}) as CookRunInput);
    return reply.code(201).send(lot);
  });

  app.patch("/api/production/lot-cook-runs/:id", reviewers, async (req) =>
    updateCookRun(await siteFor(req), Number((req.params as { id: string }).id), (req.body ?? {}) as CookRunPatch));

  app.delete("/api/production/lot-cook-runs/:id", reviewers, async (req, reply) => {
    await deleteCookRun(await siteFor(req), Number((req.params as { id: string }).id));
    return reply.code(204).send();
  });

  app.post("/api/production/factory-lots/:code/cooling", reviewers, async (req) => {
    const { code } = req.params as { code: string };
    return moveToCooling(await siteFor(req), code, (req.body ?? {}) as CoolingInput);
  });

  app.post("/api/production/factory-lots/:code/entries", checkers, async (req, reply) => {
    const { code } = req.params as { code: string };
    const lot = await addLotEntry(await siteFor(req), currentUser(req), code, (req.body ?? {}) as LotEntryInput);
    return reply.code(201).send(lot);
  });

  app.post("/api/production/factory-lots/:code/entries/approve-all", reviewers, async (req) => {
    const { code } = req.params as { code: string };
    const { kind } = (req.body ?? {}) as { kind?: string };
    return approveAllOfKind(await siteFor(req), currentUser(req).id, code, kind ?? "");
  });

  app.post("/api/production/lot-entries/:id/approve", reviewers, async (req) => {
    return reviewLotEntry(await siteFor(req), currentUser(req).id, Number((req.params as { id: string }).id), true);
  });

  app.post("/api/production/lot-entries/:id/reject", reviewers, async (req) => {
    const { reason } = (req.body ?? {}) as { reason?: string };
    return reviewLotEntry(await siteFor(req), currentUser(req).id, Number((req.params as { id: string }).id), false, reason);
  });

  app.delete("/api/production/lot-entries/:id", reviewers, async (req, reply) => {
    await deleteLotEntry(await siteFor(req), Number((req.params as { id: string }).id));
    return reply.code(204).send();
  });

  app.post("/api/production/factory-lots/:code/shelling-days", reviewers, async (req, reply) => {
    const { code } = req.params as { code: string };
    const lot = await addShellingDay(await siteFor(req), currentUser(req).id, code, (req.body ?? {}) as ShellingDayInput);
    return reply.code(201).send(lot);
  });

  app.delete("/api/production/shelling-days/:id", reviewers, async (req, reply) => {
    await deleteShellingDay(await siteFor(req), Number((req.params as { id: string }).id));
    return reply.code(204).send();
  });

  app.post("/api/production/trucks", reviewers, async (req, reply) => {
    return reply.code(201).send(await addTruck(await siteFor(req), currentUser(req).id, (req.body ?? {}) as TruckInput));
  });

  app.put("/api/production/trucks/:id", reviewers, async (req) => {
    return updateTruck(await siteFor(req), Number((req.params as { id: string }).id), (req.body ?? {}) as TruckInput);
  });

  app.delete("/api/production/trucks/:id", reviewers, async (req, reply) => {
    await deleteTruck(await siteFor(req), Number((req.params as { id: string }).id));
    return reply.code(204).send();
  });

  app.post("/api/production/boiler", reviewers, async (req, reply) => {
    return reply.code(201).send(await addBoilerReading(await siteFor(req), currentUser(req).id, (req.body ?? {}) as BoilerInput));
  });

  app.delete("/api/production/boiler/:id", reviewers, async (req, reply) => {
    await deleteBoilerReading(await siteFor(req), Number((req.params as { id: string }).id));
    return reply.code(204).send();
  });
}
