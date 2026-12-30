/**
 * The portal by year, on a database of its own (as demoData.test.ts): a year is opened through the app, so every migration
 * must build in a schema that isn't public, and the two years must share nothing but accounts and the stock carried over.
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";

const DB = "anagroci_vitest_years";
const PW = "test-password-1";
const server = new PrismaClient();
const url = new URL(process.env.DATABASE_URL ?? "postgresql://anagroci:anagroci@localhost:5432/anagroci?schema=public");
url.pathname = `/${DB}`;

let app: FastifyInstance;
let db: typeof import("../src/db.js");
let cookie: Record<string, string>;
let userId: string;
const SITE = "YEARTEST FACTORY";
const BIN = "YT-BIN-01";
/** An Admin names the factory once there are two (one is made below). */
const AT = `?warehouse=${encodeURIComponent(SITE)}`;

const call = async (who: string, method: "GET" | "POST" | "PATCH" | "DELETE", path: string, payload?: object) => {
  const res = await app.inject({ method, url: path, headers: { cookie: cookie[who] ?? "" }, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: res.json(), set: String(res.headers["set-cookie"] ?? "") };
};
const signIn = async (username: string, year = "", password = PW) => {
  const r = await call("", "POST", `${year}/api/auth/login`, { username, password });
  if (r.status === 200) cookie[username] = r.set.split(";")[0]!;
  return r.status;
};
const binKg = async (year: string) =>
  (await call("admin", "GET", `${year}/api/production/batch-bins${AT}`)).body.find((b: { binCode: string }) => b.binCode === BIN)?.kg ?? 0;

beforeAll(async () => {
  cookie = {};
  await server.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  await server.$executeRawUnsafe(`CREATE DATABASE ${DB}`);
  execFileSync(process.execPath, [createRequire(import.meta.url).resolve("prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url.href }, stdio: "pipe" });
  vi.stubEnv("DATABASE_URL", url.href);
  vi.resetModules();
  app = (await import("../src/app.js")).buildApp({ logger: false });
  db = await import("../src/db.js");
  const { hashPassword } = await import("../src/auth/password.js");
  const first = db.accountsDb;
  await first.warehouse.create({ data: { name: SITE, type: "CENTRAL", code: "YTF" } });
  await first.bin.createMany({ data: [{ code: BIN, warehouseName: SITE }, { code: "YT-BIN-02", warehouseName: SITE }] });
  await first.supplier.create({ data: { code: "LBA-001-YT", name: "Year test" } });
  await first.user.create({ data: { username: "admin", displayName: "Admin", role: "admin", passwordHash: hashPassword(PW) } });
  userId = (await first.user.create({ data: { username: "incharge", displayName: "Incharge", role: "warehouse_incharge", warehouse: SITE, passwordHash: hashPassword(PW) } })).id;
  // 1,000 kg in the first year's Bin, by a move from another: stock without having to walk a truck to its GRN.
  await first.binMove.create({ data: { warehouse: SITE, fromBin: "YT-BIN-02", toBin: BIN, kg: 1000, date: new Date("2026-12-01") } });
  expect(await signIn("admin")).toBe(200);
  expect(await signIn("incharge")).toBe(200);
}, 120_000);

afterAll(async () => {
  await app?.close();
  await Promise.all([db?.yearDb(2026).$disconnect(), db?.yearDb(2027).$disconnect(), db?.yearDb(2028).$disconnect()]);
  await server.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  await server.$disconnect();
  vi.unstubAllEnvs();
});

describe("opening a year", () => {
  it("has its tables built ahead, which doesn't open it", async () => {
    const { prepareNextYear } = await import("../src/services/years.js");
    const applied = async () => (await db.accountsDb.$queryRaw<{ n: number; last: Date }[]>`SELECT count(*)::int AS n, max(finished_at) AS last FROM y2027._prisma_migrations`)[0]!;
    // Asked twice at once (a restart, and an Admin opening it): one build, and the other waits for it.
    await Promise.all([prepareNextYear(), prepareNextYear()]);
    const built = await applied();
    expect(built.n).toBeGreaterThan(90);
    await prepareNextYear();
    expect(await applied()).toEqual(built);
    expect((await call("", "GET", "/api/years")).body).toMatchObject({ open: [2026], next: 2027 });
    expect((await call("admin", "GET", "/2027/api/masters")).status).toBe(404);
  }, 60_000);

  it("is an Admin's, one year after another, and a year not opened answers nothing", async () => {
    expect((await call("", "GET", "/api/years")).body).toMatchObject({ open: [2026], current: 2026, next: 2027 });
    expect((await call("admin", "GET", "/2027/api/masters")).status).toBe(404);
    expect((await call("incharge", "POST", "/api/years", { year: 2027 })).status).toBe(403);
    expect((await call("admin", "POST", "/api/years", { year: 2028 })).status).toBe(422);
    const opened = await call("admin", "POST", "/api/years", { year: 2027 });
    expect(opened.status).toBe(201);
    expect(opened.body.open).toEqual([2026, 2027]);
    expect((await call("admin", "POST", "/api/years", { year: 2027 })).status).toBe(422);
  }, 60_000);

  it("starts with the setup and not one record", async () => {
    const { Prisma } = await import("@prisma/client");
    const y = db.yearDb(2027) as unknown as Record<string, { count: () => Promise<number> }>;
    const filled: string[] = [];
    for (const m of Prisma.dmmf.datamodel.models) if (await y[m.name[0]!.toLowerCase() + m.name.slice(1)]!.count()) filled.push(m.name);
    expect(filled.sort()).toEqual(["Bin", "Supplier", "User", "Warehouse"]);
    expect(await binKg("/2027")).toBe(0);
    expect(await binKg("")).toBe(1000);
  });
});

describe("two years side by side", () => {
  it("keep their records and their numbers apart, whatever the day typed", async () => {
    const plan = { destinationWarehouse: SITE, supplierName: "Year test", supplierCode: "LBA-001-YT", expectedArrivalDate: "2026-12-30", expectedQuantityKg: 1000 };
    const a = await call("admin", "POST", "/api/delivery-plans", plan);
    const b = await call("admin", "POST", "/2027/api/delivery-plans", plan);
    expect([a.status, b.status], JSON.stringify([a.body, b.body])).toEqual([201, 201]);
    const idOf = (r: { body: { id?: string; data?: { id: string } } }) => r.body.id ?? r.body.data?.id;
    expect([idOf(a), idOf(b)]).toEqual(["DP-YTF-2026-001", "DP-YTF-2027-001"]);
    expect(await db.yearDb(2026).deliveryPlan.count()).toBe(1);
    expect(await db.yearDb(2027).deliveryPlan.count()).toBe(1);
    // Logged in the year it was done in, not the other.
    expect(await db.yearDb(2027).changeLog.count({ where: { recordId: "DP-YTF-2027-001" } })).toBeGreaterThan(0);
    expect(await db.yearDb(2026).changeLog.count({ where: { recordId: "DP-YTF-2027-001" } })).toBe(0);
  });

  it("supplier numbers go on after the ones the year started with", async () => {
    const [a, b] = await Promise.all([2026, 2027].map((y) => db.yearDb(y).supplier.create({ data: { code: "LBA-002-YT", name: "Next" } })));
    expect([a!.supplierNo, b!.supplierNo]).toEqual(["SUP-0002", "SUP-0002"]);
  });

  it("share one sign-in, and an account changed in one is changed in both", async () => {
    expect((await call("incharge", "GET", "/2027/api/auth/me")).body).toMatchObject({ id: userId, warehouse: SITE });
    expect((await call("admin", "PATCH", `/2027/api/users/${userId}`, { password: "another-password-2" })).status).toBe(200);
    // Every session of theirs is over, and only the new password works, in either year.
    expect((await call("incharge", "GET", "/api/auth/me")).status).toBe(401);
    expect(await signIn("incharge")).toBe(401);
    expect(await signIn("incharge", "", "another-password-2")).toBe(200);
    expect((await call("admin", "PATCH", `/api/users/${userId}`, { active: false })).status).toBe(200);
    expect(await signIn("incharge", "/2027", "another-password-2")).toBe(401);
    expect((await call("admin", "PATCH", `/2027/api/users/${userId}`, { active: true })).status).toBe(200);
    expect(await signIn("incharge", "", "another-password-2")).toBe(200);
  });

  it("a user made in one year is in the other, and a warehouse the other doesn't have leaves the account where it was", async () => {
    await db.yearDb(2027).warehouse.create({ data: { name: "NEW IN 2027", type: "CENTRAL", code: "NIY" } });
    expect((await call("admin", "PATCH", `/2027/api/users/${userId}`, { warehouse: "NEW IN 2027" })).status).toBe(200);
    expect((await db.yearDb(2026).user.findUnique({ where: { id: userId } }))!.warehouse).toBe(SITE);
    // An unrelated change in 2026 must not undo 2027's.
    expect((await call("admin", "PATCH", `/api/users/${userId}`, { warehouse: SITE, displayName: "Renamed" })).status).toBe(200);
    expect((await db.yearDb(2027).user.findUnique({ where: { id: userId } }))!.displayName).toBe("Renamed");
    const made = await call("admin", "POST", "/2027/api/users", { username: "second", password: PW, role: "admin" });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(await signIn("second")).toBe(200);
  });
});

describe("stock moved into a later year", () => {
  const today = new Date().toISOString().slice(0, 10);
  const carry = (year: string, kg: number, fromYear = 2026, stockYear = fromYear) => call("admin", "POST", `${year}/api/production/carry-forward${AT}`, { binCode: BIN, fromYear, stockYear, kg, date: today });
  const view = async (year: string) => (await call("admin", "GET", `${year}/api/production/carry-forward${AT}`)).body;

  it("leaves the old year's Bin as it enters the new one's, and never more than was there", async () => {
    expect(await view("")).toEqual({ toYear: 2026, bins: [], carried: [] });
    expect((await carry("", 100)).status).toBe(422);
    expect((await view("/2027")).bins).toMatchObject([{ binCode: BIN, fromYear: 2026, stockYear: 2026, kg: 1000, inRun: null }]);
    expect((await carry("/2027", 100, 2027)).status).toBe(422);
    expect((await carry("/2027", 1000.5)).status).toBe(422);
    expect((await carry("/2027", 600)).status).toBe(201);
    expect([await binKg(""), await binKg("/2027")]).toEqual([400, 600]);
    expect((await carry("/2027", 500)).status).toBe(422);
  });

  it("two people carrying the same kg at once don't both get it", async () => {
    const both = await Promise.all([carry("/2027", 400), carry("/2027", 400)]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 422]);
    expect([await binKg(""), await binKg("/2027")]).toEqual([0, 1000]);
  });

  it("can be put back until production has it, and starts a run like any stock", async () => {
    const { carried } = (await call("admin", "GET", `/2027/api/production/carry-forward${AT}`)).body;
    expect((await call("admin", "DELETE", `/2027/api/production/carry-forward/${carried[1].id}${AT}`)).status).toBe(200);
    expect([await binKg(""), await binKg("/2027")]).toEqual([400, 600]);
    const run = await call("admin", "POST", `/2027/api/production/batches${AT}`, { startDate: "2027-01-04", bins: [BIN] });
    expect(run.status, JSON.stringify(run.body)).toBe(201);
    expect(run.body).toMatchObject({ code: "PR-YTF-2027-001", plannedKg: 600 });
    expect((await call("admin", "DELETE", `/2027/api/production/carry-forward/${carried[0].id}${AT}`)).status).toBe(422);
    expect((await call("admin", "GET", `/api/production/batches${AT}`)).body).toEqual([]);
  });

  it("2028 takes what every earlier year has left, and still knows whose it is", async () => {
    expect((await call("admin", "POST", "/2027/api/years", { year: 2028 })).body.open).toEqual([2026, 2027, 2028]);
    // 250 kg of 2027's own beside the 600 moved there from 2026.
    await db.yearDb(2027).binMove.create({ data: { warehouse: SITE, fromBin: "YT-BIN-02", toBin: BIN, kg: 250, date: new Date("2027-02-01") } });
    expect((await view("/2028")).bins).toMatchObject([
      { fromYear: 2027, stockYear: 2026, kg: 600, inRun: "PR-YTF-2027-001" }, { fromYear: 2026, stockYear: 2026, kg: 400, inRun: null }, { fromYear: 2027, stockYear: 2027, kg: 250 },
    ]);
    // A load sent to production and not weighed still reads as in the Bin: nothing leaves until it is.
    const load = await db.yearDb(2027).rcnReceipt.create({ data: { id: "RR-YTF-2027-0001", batchCode: "PR-YTF-2027-001", binCode: BIN, date: "2027-02-02", btmNo: "245", createdById: userId } });
    expect((await view("/2028")).bins.map((b: { fromYear: number; notWeighed: string[] }) => [b.fromYear, b.notWeighed])).toEqual([[2027, ["245"]], [2026, []], [2027, ["245"]]]);
    const refused = await carry("/2028", 100, 2027);
    expect([refused.status, refused.body.error]).toEqual([422, expect.stringContaining("not weighed yet (BTM 245)")]);
    await db.yearDb(2027).rcnReceipt.delete({ where: { id: load.id } });
    // Straight from 2026, past 2027; then each year's part of 2027's Bin, never more than its own.
    expect((await carry("/2028", 400)).status).toBe(201);
    expect((await carry("/2028", 300, 2027)).status).toBe(422);
    expect((await carry("/2028", 600, 2027, 2026)).status).toBe(201);
    expect((await carry("/2028", 250, 2027)).status).toBe(201);
    expect([await binKg(""), await binKg("/2027"), await binKg("/2028")]).toEqual([0, 0, 1250]);
    const { bins, carried } = await view("/2028");
    expect(bins).toEqual([]);
    const bin = (await call("admin", "GET", `/2028/api/production/batch-bins${AT}`)).body.find((b: { binCode: string }) => b.binCode === BIN);
    expect(bin.carried).toEqual([{ stockYear: 2026, kg: 1000 }, { stockYear: 2027, kg: 250 }]);
    // Put back, it returns to the year it left.
    expect((await call("admin", "DELETE", `/2028/api/production/carry-forward/${carried[0].id}${AT}`)).status).toBe(200);
    expect([await binKg(""), await binKg("/2027"), await binKg("/2028")]).toEqual([400, 0, 850]);
  }, 60_000);

  it("a restart updates every open year and refills nothing", async () => {
    const { updateOpenYears } = await import("../src/services/years.js");
    expect(await updateOpenYears()).toEqual([2027, 2028]);
    expect(await binKg("/2028")).toBe(850);
  }, 60_000);
});
