/**
 * Demo mode on a database of its own, made for this file and dropped after it. The practice data goes in through the app's
 * routes and upload, so a rule or a sheet that changes fails here, not in front of a class (the first production demo script
 * stopped working unnoticed when the workbook's tabs were renamed).
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";

const DB = "anagroci_vitest_demo";
const PW = "class-password-1";
const server = new PrismaClient();
const url = new URL(process.env.DATABASE_URL ?? "postgresql://anagroci:anagroci@localhost:5432/anagroci?schema=public");
url.pathname = `/${DB}`;

let app: FastifyInstance;
let demo: PrismaClient;
const signIn = async (username: string, password = PW) => {
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username, password } });
  return { status: res.statusCode, raw: String(res.headers["set-cookie"]), cookie: String(res.headers["set-cookie"]).split(";")[0]! };
};
const get = async (cookie: string, path: string) => (await app.inject({ method: "GET", url: path, headers: { cookie } })).json();

beforeAll(async () => {
  await server.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  await server.$executeRawUnsafe(`CREATE DATABASE ${DB}`);
  execFileSync(process.execPath, [createRequire(import.meta.url).resolve("prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url.href }, stdio: "pipe" });
  vi.stubEnv("DATABASE_URL", url.href);
  vi.stubEnv("DEMO_MODE", "true");
  vi.stubEnv("DEMO_PASSWORD", PW);
  vi.resetModules();
  app = (await import("../src/app.js")).buildApp({ logger: false });
  demo = (await import("../src/db.js")).prisma;
  await (await import("../src/demo/reset.js")).resetDemo(app);
}, 240_000);
afterAll(async () => {
  await app?.close();
  await demo?.$disconnect();
  await server.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  await server.$disconnect();
  vi.unstubAllEnvs();
});

describe("what a class opens to", () => {
  it("lists one person per role and warehouse, before anyone signs in", async () => {
    const { people, loadedAt } = await get("", "/api/demo/people");
    expect(people.map((p: { username: string }) => p.username)).toEqual([
      "admin", "incharge.demo-unit", "manager.demo-unit", "qfs.demo-unit", "price.demo-unit",
      "incharge.demo-factory", "manager.demo-factory", "qfs.demo-factory", "price.demo-factory", "production.demo-factory", "factory.demo-factory",
    ]);
    expect(loadedAt).toMatch(/^\d{4}-/);
    expect(JSON.stringify(people)).not.toMatch(/hash/i);
  });

  it("still asks for the password, under a cookie the real app never reads", async () => {
    expect((await signIn("admin", "wrong")).status).toBe(401);
    const { status, raw } = await signIn("admin");
    expect(status).toBe(200);
    expect(raw).toMatch(/^anagroci_demo_session=/);
    expect(raw).toMatch(/Path=\/demo/);
  });

  it("has trucks waiting at every step, work to approve at both warehouses, and stages of production", async () => {
    const { cookie } = await signIn("incharge.demo-unit");
    const statuses = new Set((await get(cookie, "/api/receipts")).map((r: { status: string }) => r.status));
    expect(statuses.size, [...statuses].join(", ")).toBeGreaterThanOrEqual(6);
    for (const who of ["incharge.demo-unit", "incharge.demo-factory"]) {
      expect((await get((await signIn(who)).cookie, "/api/submissions?status=submitted")).length, who).toBeGreaterThan(0);
    }
    expect(await demo.dryingBatch.count()).toBe(2);
    expect((await demo.transferRequest.findMany({ select: { status: true } })).length).toBe(2);
    expect(await demo.productionBatch.count()).toBe(3);
    expect(await demo.factoryLot.count()).toBe(7);
    expect(await demo.packedLine.count()).toBe(2);
  });

  it("names every warehouse as practice, so none can pass for the client's", async () => {
    expect((await demo.warehouse.findMany()).every((w) => w.name.startsWith("DEMO "))).toBe(true);
  });
});

describe("changing person", () => {
  it("carries on as the other person without a password, and ends the first session", async () => {
    const first = await signIn("incharge.demo-unit");
    const res = await app.inject({ method: "POST", url: "/api/demo/switch", payload: { username: "qfs.demo-unit" }, headers: { cookie: first.cookie } });
    expect(res.json()).toMatchObject({ username: "qfs.demo-unit", role: "qfs_officer" });
    const next = String(res.headers["set-cookie"]).split(";")[0]!;
    expect(await get(next, "/api/auth/me")).toMatchObject({ username: "qfs.demo-unit" });
    expect((await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: first.cookie } })).statusCode).toBe(401);
  });

  it("is only for someone signed in, and only to a practice person", async () => {
    expect((await app.inject({ method: "POST", url: "/api/demo/switch", payload: { username: "admin" } })).statusCode).toBe(401);
    const { cookie } = await signIn("qfs.demo-unit");
    expect((await app.inject({ method: "POST", url: "/api/demo/switch", payload: { username: "someone.else" }, headers: { cookie } })).statusCode).toBe(422);
  });
});

describe("resetting", () => {
  it("is the Admin's: it removes what was practised, brings the same data back, and holds everyone else off meanwhile", async () => {
    const wi = await signIn("incharge.demo-unit");
    expect((await app.inject({ method: "POST", url: "/api/demo/reset", headers: { cookie: wi.cookie } })).statusCode).toBe(403);

    const before = { receipts: await demo.receipt.count(), supplierNos: await demo.supplier.findMany({ select: { supplierNo: true }, orderBy: { supplierNo: "asc" } }) };
    expect((await app.inject({ method: "POST", url: "/api/receipts", payload: {}, headers: { cookie: wi.cookie } })).statusCode).toBe(201);

    const admin = await signIn("admin");
    // inject() only sends once it is awaited or given a then: so it is under way while the others are held off.
    const reset = app.inject({ method: "POST", url: "/api/demo/reset", headers: { cookie: admin.cookie } }).then((r) => r);
    await new Promise((r) => setTimeout(r, 1000));
    const held = await app.inject({ method: "GET", url: "/api/receipts", headers: { cookie: wi.cookie } });
    expect(held.statusCode).toBe(503);
    expect(held.json().error).toMatch(/being reset/);

    expect((await reset).statusCode).toBe(200);
    expect(await demo.receipt.count()).toBe(before.receipts);
    expect(await demo.supplier.findMany({ select: { supplierNo: true }, orderBy: { supplierNo: "asc" } })).toEqual(before.supplierNos);
    expect((await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: wi.cookie } })).statusCode).toBe(401);
  }, 240_000);
});
