/**
 * Users: creation, listing, updates. Scope rules live here so the route stays thin:
 *  - admin is unscoped (no warehouse);
 *  - every other role is assigned to one WAREHOUSE (BOUAKE, YAKRO FACTORY) — a top-level row of Masters › Warehouses
 *    with its category (Unit/Central) and an ID code, so they land in that warehouse's section. Stores are not a
 *    concept the app offers any more; an account left on an old store row keeps working (domain/site.ts resolveScope)
 *    until an admin moves it, but no account is newly put on one.
 */
import { ROLE_LABEL, isRole, roleFitsWarehouseType, type Role } from "@anagroci/contract/data/roles";
import type { UserView } from "@anagroci/contract/types/user";
import type { WarehouseType } from "@anagroci/contract/data/warehouseTypes";
import { prisma } from "../db.js";
import { hashPassword } from "../auth/password.js";
import { revokeSessionsOf } from "../auth/session.js";
import { copyAccountToOtherYears } from "../years/accounts.js";
import { ValidationError } from "../domain/validation.js";
import { siteSetupGaps } from "@anagroci/contract/domain/siteType";

async function toView(u: { id: string; username: string; displayName: string; role: string; warehouse: string | null; active: boolean }): Promise<UserView> {
  const wh = u.warehouse ? await prisma.warehouse.findUnique({ where: { name: u.warehouse }, select: { site: true, type: true, siteRef: { select: { type: true } } } }) : null;
  const type = wh ? (wh.site ? wh.siteRef?.type : wh.type) : null;
  return {
    id: u.id, username: u.username, displayName: u.displayName, role: u.role as Role, warehouse: u.warehouse,
    site: wh ? wh.site ?? u.warehouse : null, warehouseType: (type as WarehouseType | null | undefined) ?? null, active: u.active,
  };
}

/** Only on a create or a change of warehouse/role: an account already on an old store isn't refused for an unrelated edit. */
async function assertAssignableWarehouse(role: Role, warehouse: string | null | undefined) {
  if (role === "admin") return;
  if (!warehouse) throw new ValidationError("Assign this user to a warehouse.");
  const wh = await prisma.warehouse.findUnique({ where: { name: warehouse }, include: { siteRef: true } });
  if (!wh) throw new ValidationError(`"${warehouse}" isn't in the warehouse master.`);
  if (wh.siteRef) throw new ValidationError(`"${warehouse}" is an old store of ${wh.siteRef.name}, not a warehouse. Choose ${wh.siteRef.name}.`);
  const gaps = siteSetupGaps(wh);
  if (gaps.length) throw new ValidationError(`"${warehouse}" isn't ready yet: it needs ${gaps.join(" and ")} (Masters › Warehouses).`);
  if (!roleFitsWarehouseType(role, wh.type as WarehouseType | null)) {
    throw new ValidationError(`A ${ROLE_LABEL[role]} works at the factory: assign them to a Central warehouse, not "${warehouse}".`);
  }
}

export async function listUsers(): Promise<UserView[]> {
  const rows = await prisma.user.findMany({ orderBy: [{ role: "asc" }, { username: "asc" }] });
  return Promise.all(rows.map(toView));
}

export async function getUserView(id: string): Promise<UserView | null> {
  const u = await prisma.user.findUnique({ where: { id } });
  return u ? toView(u) : null;
}

export interface NewUser { username: string; password: string; displayName?: string; role: string; warehouse?: string | null }

export async function createUser(input: NewUser): Promise<UserView> {
  const username = input.username?.trim();
  if (!username) throw new ValidationError("username is required.");
  if (!input.password) throw new ValidationError("Password is required.");
  if (!isRole(input.role)) throw new ValidationError(`Unknown role "${input.role}".`);
  const warehouse = input.role === "admin" ? null : input.warehouse ?? null;
  await assertAssignableWarehouse(input.role, warehouse);
  const data = { username, passwordHash: hashPassword(input.password), displayName: input.displayName?.trim() || username, role: input.role, warehouse };
  const u = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({ data });
    await copyAccountToOtherYears(tx, created.id);
    return created;
  });
  return toView(u);
}

export interface UserPatch { displayName?: string; role?: string; warehouse?: string | null; active?: boolean; password?: string }

export async function updateUser(id: string, patch: UserPatch): Promise<UserView> {
  const current = await prisma.user.findUnique({ where: { id } });
  if (!current) throw Object.assign(new Error("User not found"), { code: "P2025" });
  const role = patch.role ?? current.role;
  if (!isRole(role)) throw new ValidationError(`Unknown role "${role}".`);
  const warehouse = role === "admin" ? null : patch.warehouse !== undefined ? patch.warehouse : current.warehouse;
  if (role !== current.role || warehouse !== current.warehouse) await assertAssignableWarehouse(role, warehouse);
  if (patch.password !== undefined && !patch.password) throw new ValidationError("Password can't be empty.");

  const u = await prisma.$transaction(async (tx) => {
    const saved = await tx.user.update({
      where: { id },
      data: {
        role, warehouse,
        displayName: patch.displayName?.trim() || undefined,
        active: patch.active,
        passwordHash: patch.password ? hashPassword(patch.password) : undefined,
      },
    });
    await copyAccountToOtherYears(tx, id);
    return saved;
  });
  // A deactivated account or a changed password/role must not keep working through an old cookie.
  if (patch.active === false || patch.password || patch.role) await revokeSessionsOf(id);
  return toView(u);
}
