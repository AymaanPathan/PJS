/**
 * The demo's reset empties every table, so what matters most is where it can't run: the real server has no such route, and
 * even a server started in demo mode by mistake on a real database refuses.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth/password.js";
import { SESSION_COOKIE } from "../src/auth/session.js";
import { resetDemo } from "../src/demo/reset.js";

const prisma = new PrismaClient();
const app = buildApp({ logger: false });
const USER = "demoguard-admin";
let cookie = "";

beforeAll(async () => {
  await prisma.user.deleteMany({ where: { username: USER } });
  await prisma.user.create({ data: { username: USER, displayName: "guard", role: "admin", passwordHash: hashPassword("test-password-1") } });
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: USER, password: "test-password-1" } });
  cookie = String(res.headers["set-cookie"]).split(";")[0]!;
});
afterAll(async () => {
  await prisma.user.deleteMany({ where: { username: USER } });
  await prisma.$disconnect();
  await app.close();
  vi.unstubAllEnvs();
});

describe("the real server", () => {
  it("has no demo routes, not even for an Admin", async () => {
    for (const [method, url] of [["GET", "/api/demo/people"], ["POST", "/api/demo/switch"], ["POST", "/api/demo/reset"]] as const) {
      expect((await app.inject({ method, url, headers: { cookie } })).statusCode, url).toBe(404);
    }
  });

  it("keeps its own session cookie name", () => expect(SESSION_COOKIE).toBe("anagroci_session"));

  it("refuses a reset called from code, and leaves its records alone", async () => {
    await expect(resetDemo(app)).rejects.toThrow(/DEMO_MODE isn't on/);
    expect(await prisma.user.count({ where: { username: USER } })).toBe(1);
  });
});

it("a server in demo mode refuses a database whose name doesn't end in _demo", async () => {
  vi.stubEnv("DEMO_MODE", "true");
  vi.resetModules();
  const { assertDemoDatabase } = await import("../src/demo/mode.js");
  await expect(assertDemoDatabase(prisma)).rejects.toThrow(/Refusing to touch the database/);
});
