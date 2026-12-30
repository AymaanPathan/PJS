/**
 * Identity for every request. One global hook resolves the cookie to `req.user`; everything except
 * the public paths below is 401 without it. Role checks are opt-in per route via requireRole —
 * the role → stage rules themselves live in contract's roles.ts, not here.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { parseCookie } from "cookie";
import type { User } from "@prisma/client";
import { isRole, type Role } from "@anagroci/contract/data/roles";
import { ForbiddenError, UnauthorizedError } from "../domain/validation.js";
import { isAllowed } from "./policy.js";
import { assertProductionAccess, isProductionPath } from "./productionAccess.js";
import { redactForRole } from "./redact.js";
import { auditStore } from "../audit/context.js";
import { SESSION_COOKIE, userForToken, type SessionUser } from "./session.js";

declare module "fastify" {
  interface FastifyRequest {
    user?: SessionUser;
  }
}

// Sign out is public on purpose: it needs no identity (it only deletes the session of the token it is given),
// and a person whose session already expired must still be able to clear the cookie.
// /api/demo/people exists only on the demo server (routes/demo.ts).
const PUBLIC_PATHS = new Set(["/api/health", "/api/auth/login", "/api/auth/logout", "/api/demo/people"]);
// Which years are open is read before signing in, to know which one to open. Opening one (the POST) is an Admin's.
const isPublic = (method: string, path: string) => PUBLIC_PATHS.has(path) || (method === "GET" && path === "/api/years");

/**
 * Called directly (not app.register) so the hook lands on the root instance and covers every route
 * registered after it — a registered plugin's hooks would stay encapsulated inside it. 
 */
export function registerAuth(app: FastifyInstance) {
  app.addHook("onRequest", async (req) => {
    const path = req.url.split("?")[0];
    // Only /api is gated: the SPA itself is served by nginx, not this process.
    if (!path.startsWith("/api") || isPublic(req.method, path)) return;
    const token = parseCookie(req.headers.cookie ?? "")[SESSION_COOKIE];
    const user = token ? await userForToken(token) : null;
    if (!user) throw new UnauthorizedError();
    req.user = user;
    // The change log names whoever this request is for (audit/context.ts opened the store before this hook).
    const audit = auditStore.getStore();
    if (audit) { audit.userId = user.id; audit.userName = user.displayName; }
    if (!isRole(user.role)) return;
    if (!isAllowed(user.role, req.method, path)) throw new ForbiddenError();
    if (isProductionPath(path)) await assertProductionAccess(user as User & { role: Role });
  });
  // What a role may not see never leaves the server (price and amount for the Warehouse Incharge): one hook over every JSON response.
  app.addHook("preSerialization", async (req, _reply, payload) => {
    const role = req.user?.role;
    return isRole(role) ? redactForRole(payload, role) : payload;
  });
}

export function currentUser(req: FastifyRequest): SessionUser & { role: Role } {
  if (!req.user || !isRole(req.user.role)) throw new UnauthorizedError();
  return req.user as SessionUser & { role: Role };
}

/** The site of the caller's warehouse: their store's site, or the warehouse itself when they are assigned a whole site. */
export function currentSite(req: FastifyRequest): string | null {
  const user = currentUser(req);
  return user.warehouseRef?.site ?? user.warehouse;
}

export function requireRole(...roles: Role[]) {
  return async (req: FastifyRequest) => {
    const user = currentUser(req);
    if (!roles.includes(user.role)) throw new ForbiddenError();
  };
}
