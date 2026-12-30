/** The years of the portal: which are open (read before signing in, to know which one to open), and opening the next. */
import type { FastifyInstance } from "fastify";
import { requireRole } from "../auth/plugin.js";
import { openYear, portalYears, prepareNextYear } from "../services/years.js";

export async function yearRoutes(app: FastifyInstance) {
  app.get("/api/years", async () => portalYears());

  app.post("/api/years", { preHandler: requireRole("admin") }, async (req, reply) => {
    const { year } = (req.body ?? {}) as { year?: unknown };
    const years = await openYear(Number(year));
    prepareNextYear().catch((err) => req.log.warn(err, "the next year's tables weren't built ahead"));
    return reply.code(201).send(years);
  });
}
