import Fastify from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import { registerAuth } from "./auth/plugin.js";
import { registerAuditContext } from "./audit/context.js";
import { authRoutes } from "./routes/auth.js";
import { userRoutes } from "./routes/users.js";
import { submissionRoutes } from "./routes/submissions.js";
import { qualityCheckRoutes } from "./routes/qualityChecks.js";
import { qualityRequestRoutes } from "./routes/qualityRequests.js";
import { eventRoutes, registerChangeEvents } from "./routes/events.js";
import { supplierAccessRoutes } from "./routes/supplierAccess.js";
import { receiptRoutes } from "./routes/receipts.js";
import { ficheRoutes } from "./routes/fiche.js";
import { logRoutes } from "./routes/logs.js";
import { ledgerRoutes } from "./routes/ledgers.js";
import { masterRoutes } from "./routes/masters.js";
import { supplierRoutes } from "./routes/suppliers.js";
import { dryingRoutes } from "./routes/drying.js";
import { dashboardRoutes } from "./routes/dashboard.js";
import { dataQualityRoutes } from "./routes/dataQuality.js";
import { importRoutes } from "./routes/imports.js";
import { workbookRoutes } from "./routes/workbook.js";
import { productionRoutes } from "./routes/production.js";
import { productionBatchRoutes } from "./routes/productionBatches.js";
import { productionBinRoutes } from "./routes/productionBins.js";
import { productionWorkbookRoutes } from "./routes/productionWorkbook.js";
import { rcnReceiptRoutes } from "./routes/rcnReceipts.js";
import { productionApprovalRoutes } from "./routes/productionApprovals.js";
import { calibrationRoutes } from "./routes/calibration.js";
import { packingRoutes } from "./routes/packing.js";
import { traceabilityRoutes } from "./routes/traceability.js";
import { factoryLotRoutes } from "./routes/factoryLots.js";
import { warehouseDispatchRoutes } from "./routes/warehouseDispatches.js";
import { dryingBatchRoutes } from "./routes/dryingBatches.js";
import { binRoutes } from "./routes/bins.js";
import { dryingSortingReportRoutes } from "./routes/dryingSortingReports.js";
import { warehouseActivityLedgerRoutes } from "./routes/warehouseActivityLedger.js";
import { juteVendorReceiptRoutes } from "./routes/juteVendorReceipts.js";
import { juteEmptyBagReceiptRoutes } from "./routes/juteEmptyBagReceipts.js";
import { juteOpeningBalanceRoutes } from "./routes/juteOpeningBalances.js";
import { issuedToProductionRoutes } from "./routes/issuedToProduction.js";
import { rcnClosingStockRoutes } from "./routes/rcnClosingStock.js";
import { warehouseDischargeRoutes } from "./routes/warehouseDischarges.js";
import { deliveryPlanRoutes } from "./routes/deliveryPlans.js";
import { transferRoutes } from "./routes/transfers.js";
import { transferDocumentRoutes } from "./routes/transferDocuments.js";
import { transferLotRoutes } from "./routes/transferLots.js";
import { yearRoutes } from "./routes/years.js";
import { carryForwardRoutes } from "./routes/carryForward.js";
import { dropYear, registerYear } from "./years/plugin.js";
import { DEMO_MODE } from "./demo/mode.js";
import { demoRoutes, registerDemoHold } from "./routes/demo.js";
import { ValidationError, UnauthorizedError, ForbiddenError, YearNotOpenError } from "./domain/validation.js";
import { UnknownStageFieldError } from "./stageStore.js";
import { ImportRejectedError, ImportTokenError } from "./services/imports.js";

export function buildApp({ logger = true }: { logger?: boolean } = {}) {
  const app = Fastify({ logger, rewriteUrl: dropYear });

  // A request marked application/json with NO body (sign out, "mark reviewed", a DELETE) is a normal thing for a
  // browser to send, but Fastify's own parser answers it with an error before the route runs. For sign out that
  // meant the session was never revoked and the page reopened the same profile. An empty body is just "no body";
  // anything else goes through Fastify's own parser, prototype-poisoning guards included.
  const defaultJson = app.getDefaultJsonParser("error", "error");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    if (body === "") return done(null, undefined);
    defaultJson(req, body as string, done);
  });

  // In compose the browser reaches /api same-origin through nginx, so CORS is never exercised.
  // It matters for `vite dev` against a bare `npm run dev` backend, and for direct API calls.
  const origins = (process.env.CORS_ORIGIN ?? "http://localhost:5173,http://localhost:8080")
    .split(",").map((o) => o.trim()).filter(Boolean);
  // credentials: the session is an httpOnly cookie, which cross-origin fetches only send when allowed.
  // exposedHeaders: a cross-origin fetch (vite dev) can only read these if they're listed — the
  // export download reads its filename and the "rows left out for having no date" count from them.
  app.register(cors, {
    origin: origins, credentials: true, methods: ["GET", "POST", "PATCH", "PUT", "DELETE"],
    exposedHeaders: ["Content-Disposition", "X-Rows-Without-Date", "X-Rows-Exported"],
  });

  // 20MB cap — the largest real workbook is ~395KB; this is headroom against a wrong/huge file,
  // not a tight fit. Row/column guards on top of this live in services/imports.ts.
  app.register(multipart, { limits: { fileSize: 20 * 1024 * 1024 } });

  // Without this a Prisma unique-constraint violation surfaces as an opaque 500.
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof UnauthorizedError) return reply.code(401).send({ error: err.message });
    if (err instanceof ForbiddenError) return reply.code(403).send({ error: err.message });
    if (err instanceof YearNotOpenError) return reply.code(404).send({ error: err.message });
    if (err instanceof ValidationError) return reply.code(422).send(err.detail === undefined ? { error: err.message } : { error: err.message, detail: err.detail });
    if (err instanceof UnknownStageFieldError) return reply.code(400).send({ error: err.message });
    if (err instanceof ImportRejectedError) return reply.code(422).send({ error: err.message, detail: err.detail });
    if (err instanceof ImportTokenError) return reply.code(404).send({ error: err.message });
    const code = (err as { code?: string }).code;
    if (code === "P2002") return reply.code(409).send({ error: "That value is already taken.", meta: (err as any).meta });
    if (code === "P2003") return reply.code(422).send({ error: "Referenced record does not exist.", meta: (err as any).meta });
    if (code === "P2025") return reply.code(404).send({ error: "Record not found." });
    // A mistake in the request itself (a body that isn't valid JSON, too large, the wrong content type) comes with its own
    // 4xx status from Fastify; answering 500 for it blames the server and fills the log with errors that aren't ours.
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) return reply.code(status).send({ error: (err as Error).message });
    reply.log.error(err);
    return reply.code(500).send({ error: "Internal server error" });
  });

  app.get("/api/health", async () => ({ ok: true }));

  if (DEMO_MODE) registerDemoHold(app);
  // Before everything that reads the database, so sign-in too is the year's.
  registerYear(app);
  // Both must come before the route registrations below: their hooks only cover routes added after them. The change
  // log's context opens first, so auth can fill in who the request is for.
  registerAuditContext(app);
  registerAuth(app);
  // After auth, so each announced change knows whose warehouse it was at.
  registerChangeEvents(app);
  app.register(eventRoutes);
  app.register(authRoutes);
  app.register(userRoutes);
  app.register(yearRoutes);
  app.register(submissionRoutes);
  app.register(qualityCheckRoutes);
  app.register(qualityRequestRoutes);
  app.register(supplierAccessRoutes);

  app.register(receiptRoutes);
  app.register(ficheRoutes);
  app.register(logRoutes);
  app.register(deliveryPlanRoutes);
  app.register(transferRoutes);
  app.register(transferDocumentRoutes);
  app.register(transferLotRoutes);
  app.register(ledgerRoutes);
  app.register(masterRoutes);
  app.register(supplierRoutes);
  app.register(dryingRoutes);
  app.register(dashboardRoutes);
  app.register(dataQualityRoutes);
  app.register(importRoutes);
  app.register(workbookRoutes);
  app.register(productionRoutes);
  app.register(productionBatchRoutes);
  app.register(productionBinRoutes);
  app.register(carryForwardRoutes);
  app.register(productionWorkbookRoutes);
  app.register(rcnReceiptRoutes);
  app.register(productionApprovalRoutes);
  app.register(calibrationRoutes);
  app.register(packingRoutes);
  app.register(traceabilityRoutes);
  app.register(factoryLotRoutes);
  app.register(warehouseDispatchRoutes);
  app.register(warehouseActivityLedgerRoutes);
  app.register(juteVendorReceiptRoutes);
  app.register(juteEmptyBagReceiptRoutes);
  app.register(juteOpeningBalanceRoutes);
  app.register(dryingBatchRoutes);
  app.register(binRoutes);
  app.register(dryingSortingReportRoutes);
  app.register(issuedToProductionRoutes);
  app.register(rcnClosingStockRoutes);
  app.register(warehouseDischargeRoutes);
  if (DEMO_MODE) app.register(demoRoutes);

  return app;
}
