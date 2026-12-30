// The cookie carries a random token; only its SHA-256 is stored, so reading the Session table
// can't be replayed as a login.
import { createHash, randomBytes } from "node:crypto";
import type { User } from "@prisma/client";
import { FIRST_YEAR } from "@anagroci/contract/domain/portalYear";
import { accountsDb, prisma } from "../db.js";
import { DEMO_MODE } from "../demo/mode.js";
import { currentYear } from "../years/context.js";

// The demo shares the real app's host, so its cookie has its own name and is only sent under /demo: signing in or out of
// one never touches the other.
export const SESSION_COOKIE = DEMO_MODE ? "anagroci_demo_session" : "anagroci_session";
export const SESSION_PATH = DEMO_MODE ? "/demo" : "/";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export async function createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await accountsDb.session.create({ data: { tokenHash: sha256(token), userId, expiresAt } });
  return { token, expiresAt };
}

/** A signed-in user plus the site their warehouse belongs to (null when it IS a site, or they have none). */
export type SessionUser = User & { warehouseRef: { site: string | null } | null };

/** The active user behind a token, or null (unknown, expired, or a deactivated account). Loads the warehouse's site in
 * the same query, so scoping a request to "my store or my site" costs no extra lookup. One sign-in is for every year: the
 * session is the first year's, the user the request's own year's (their warehouse may differ, years/accounts.ts). */
export async function userForToken(token: string): Promise<SessionUser | null> {
  const session = await accountsDb.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: { include: { warehouseRef: { select: { site: true } } } } },
  });
  if (!session || session.expiresAt.getTime() < Date.now() || !session.user.active) return null;
  if (currentYear() === FIRST_YEAR) return session.user;
  const user = await prisma.user.findUnique({ where: { id: session.userId }, include: { warehouseRef: { select: { site: true } } } });
  return user?.active ? user : null;
}

export async function revokeSession(token: string): Promise<void> {
  await accountsDb.session.deleteMany({ where: { tokenHash: sha256(token) } });
}

/** Ends every session of one person, in every year. */
export async function revokeSessionsOf(userId: string): Promise<void> {
  await accountsDb.session.deleteMany({ where: { userId } });
}
