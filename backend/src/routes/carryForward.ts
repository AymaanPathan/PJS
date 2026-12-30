/** Earlier years' RCN moved into this year for production. The warehouse's work, as starting a run is; thin, like productionBatches.ts. */
import type { FastifyInstance } from "fastify";
import type { YearCarryDraft } from "@anagroci/contract/domain/yearCarry";
import { currentUser, requireRole } from "../auth/plugin.js";
import { carryForward, carryForwardView, undoCarry } from "../services/production/carryForward.js";
import { siteFor } from "./productionBatches.js";

export async function carryForwardRoutes(app: FastifyInstance) {
  const warehouse = { preHandler: requireRole("admin", "warehouse_incharge") };

  app.get("/api/production/carry-forward", warehouse, async (req) => carryForwardView(await siteFor(req)));

  app.post("/api/production/carry-forward", warehouse, async (req, reply) =>
    reply.code(201).send(await carryForward(await siteFor(req), currentUser(req).id, (req.body ?? {}) as YearCarryDraft)));

  app.delete("/api/production/carry-forward/:id", warehouse, async (req) => {
    const { id } = req.params as { id: string };
    return undoCarry(await siteFor(req), Number(id));
  });
}
