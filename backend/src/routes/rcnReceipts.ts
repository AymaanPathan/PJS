/**
 * Production Phase 1: RCN Receipts, their quality checks and their weighing. Thin, like
 * productionBatches.ts. Three teams, side by side (user, 30 Nov 2026): Admin / Warehouse Incharge record the load, ask the
 * QFS Officer for its quality (routes/qualityRequests.ts) and approve the check; the QFS Officer (or an Admin) takes it;
 * Admin / Production Incharge weigh the load; its final weight puts it in the silos. auth/policy.ts opens these routes to the narrower roles.
 */
import type { FastifyInstance } from "fastify";
import type { MoistureCheckInput, RcnIssueInput, RcnPalletInput, RcnReceiptInput } from "@anagroci/contract/types/rcnReceipt";
import { currentUser, requireRole } from "../auth/plugin.js";
import { createRcnReceipt, listRcnReceipts, reviewMoistureCheck, setRcnCropYear, submitMoistureCheck } from "../services/production/rcnReceipts.js";
import { saveRcnIssue } from "../services/production/rcnIssue.js";
import { addPallet, deletePallet, updatePallet } from "../services/production/rcnWeighing.js";
import { siteFor } from "./productionBatches.js";

export async function rcnReceiptRoutes(app: FastifyInstance) {
  const warehouse = { preHandler: requireRole("admin", "warehouse_incharge") };
  const checkers = { preHandler: requireRole("admin", "qfs_officer") };
  const production = { preHandler: requireRole("admin", "production_incharge") };

  app.get("/api/production/rcn-receipts", async (req) => {
    const { batch } = req.query as { batch?: string };
    return listRcnReceipts(await siteFor(req), batch || undefined);
  });

  app.post("/api/production/rcn-receipts", warehouse, async (req, reply) => {
    const created = await createRcnReceipt(await siteFor(req), currentUser(req).id, (req.body ?? {}) as RcnReceiptInput);
    return reply.code(201).send(created);
  });

  app.put("/api/production/rcn-receipts/:id/crop-year", warehouse, async (req) => {
    const { id } = req.params as { id: string };
    const { cropYear } = (req.body ?? {}) as { cropYear?: string };
    return setRcnCropYear(await siteFor(req), id, cropYear);
  });

  // The net the warehouse issued (4 Dec 2026): the warehouse's figure, as the crop year is.
  // The warehouse's issue of the load (the transfer-to-production report row): saved, then saved again to correct it.
  app.put("/api/production/rcn-receipts/:id/issue", warehouse, async (req) => {
    const { id } = req.params as { id: string };
    return saveRcnIssue(await siteFor(req), currentUser(req).id, id, (req.body ?? {}) as RcnIssueInput);
  });

  app.post("/api/production/rcn-receipts/:id/moisture-checks", checkers, async (req, reply) => {
    const { id } = req.params as { id: string };
    const receipt = await submitMoistureCheck(await siteFor(req), currentUser(req), id, (req.body ?? {}) as MoistureCheckInput);
    return reply.code(201).send(receipt);
  });

  app.post("/api/production/moisture-checks/:id/approve", warehouse, async (req) => {
    const { id } = req.params as { id: string };
    return reviewMoistureCheck(await siteFor(req), currentUser(req).id, Number(id), true);
  });

  app.post("/api/production/moisture-checks/:id/reject", warehouse, async (req) => {
    const { id } = req.params as { id: string };
    const { reason } = (req.body ?? {}) as { reason?: string };
    return reviewMoistureCheck(await siteFor(req), currentUser(req).id, Number(id), false, reason);
  });

  app.post("/api/production/rcn-receipts/:id/pallets", production, async (req, reply) => {
    const { id } = req.params as { id: string };
    const receipt = await addPallet(await siteFor(req), currentUser(req), id, (req.body ?? {}) as RcnPalletInput);
    return reply.code(201).send(receipt);
  });

  app.put("/api/production/rcn-pallets/:id", production, async (req) => {
    const { id } = req.params as { id: string };
    return updatePallet(await siteFor(req), currentUser(req), Number(id), (req.body ?? {}) as RcnPalletInput);
  });

  app.delete("/api/production/rcn-pallets/:id", production, async (req) => {
    const { id } = req.params as { id: string };
    return deletePallet(await siteFor(req), currentUser(req), Number(id));
  });
}
