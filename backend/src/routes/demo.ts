/**
 * The demo server's own routes (demo/mode.ts), registered only there: who can be signed in as, changing between them
 * without typing a password again, and starting over.
 */
import type { FastifyInstance } from "fastify";
import { parseCookie } from "cookie";
import { prisma } from "../db.js";
import { currentUser, requireRole } from "../auth/plugin.js";
import { createSession, revokeSession, SESSION_COOKIE } from "../auth/session.js";
import { setSessionCookie } from "./auth.js";
import { getUserView } from "../services/users.js";
import { ValidationError } from "../domain/validation.js";
import { isDemoPerson, listDemoPeople } from "../demo/people.js";
import { demoLoadedAt, isResetting, LOADER_HEADER, LOADER_KEY, resetDemo } from "../demo/reset.js";

/** Before sign-in, so a class sees "being reset" rather than being told it is signed out halfway through. */
export function registerDemoHold(app: FastifyInstance) {
  app.addHook("onRequest", async (req, reply) => {
    if (!isResetting() || req.headers[LOADER_HEADER] === LOADER_KEY || req.url.startsWith("/api/health")) return;
    return reply.code(503).send({ error: "The demo is being reset. Try again in a minute." });
  });
}

export async function demoRoutes(app: FastifyInstance) {
  // Public (auth/plugin.ts): the sign-in page lists them. They are invented people, and the password is still asked for.
  app.get("/api/demo/people", async () => ({ people: await listDemoPeople(prisma), loadedAt: await demoLoadedAt() }));

  // One truck passes through four people's hands, so a trainee changes person all the time. Only between the practice
  // people, and only for someone already signed in.
  app.post("/api/demo/switch", async (req, reply) => {
    currentUser(req);
    const { username } = (req.body ?? {}) as { username?: string };
    const next = username && isDemoPerson(username) ? await prisma.user.findUnique({ where: { username } }) : null;
    if (!next?.active) throw new ValidationError("That isn't one of the demo's people.");
    const old = parseCookie(req.headers.cookie ?? "")[SESSION_COOKIE];
    if (old) await revokeSession(old);
    setSessionCookie(reply, await createSession(next.id));
    return getUserView(next.id);
  });

  app.post("/api/demo/reset", { preHandler: requireRole("admin") }, async () => {
    await resetDemo(app);
    return { ok: true };
  });
}
