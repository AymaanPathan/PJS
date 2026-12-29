/**
 * What an open page is told when someone saves (routes/events.ts). A truck Bouaké dispatched used to reach Yakro's screen only
 * after a refresh: the change was announced to the warehouse that made it, never to the one the truck was going to.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Fastify from "fastify";
import { onChange, type ChangeEvent } from "../src/events/bus.js";
import { registerChangeEvents, trucksTouched } from "../src/routes/events.js";

const app = Fastify();
const heard: ChangeEvent[] = [];
let stop: () => void;

beforeAll(async () => {
  app.addHook("onRequest", async (req) => { (req as unknown as { user: unknown }).user = { id: "u", role: "warehouse_incharge", warehouse: "BOUAKE", site: "BOUAKE" }; });
  registerChangeEvents(app);
  app.post("/api/*", async (req, reply) => (req.url.includes("refused") ? reply.code(422).send({}) : {}));
  await app.ready();
  stop = onChange((e) => heard.push(e));
});
afterAll(async () => { stop(); await app.close(); });

const afterPost = async (url: string) => { heard.length = 0; await app.inject({ method: "POST", url }); return heard; };

describe("who hears of a save", () => {
  it("everyone, when it is a BKT: it is the receiving warehouse's truck too", async () => {
    expect(await afterPost("/api/transfers/BKT-2026-001/dispatch")).toEqual([{ year: 2026, warehouse: null, trucks: "all" }]);
  });
  it("only the warehouse it happened at, for anything else, with the one truck it was about", async () => {
    expect(await afterPost("/api/receipts/REC-BKE-2026-0001/branch")).toEqual([{ year: 2026, warehouse: "BOUAKE", trucks: { id: "REC-BKE-2026-0001" } }]);
    expect(await afterPost("/api/transfer-lots/5/weighing")).toMatchObject([{ warehouse: "BOUAKE" }]);
  });
  it("nobody, when the save was refused", async () => {
    expect(await afterPost("/api/transfers/refused")).toEqual([]);
  });
});

describe("which trucks a save may have changed", () => {
  it("is one, any or none, from the address", () => {
    expect(trucksTouched("/api/receipts/REC-YAK-2026-0311/stages/n-gate")).toEqual({ id: "REC-YAK-2026-0311" });
    for (const p of ["/api/receipts", "/api/receipts/batch", "/api/submissions/4/approve", "/api/workbook/tok/commit", "/api/masters/origins", "/api/something-new"]) expect(trucksTouched(p)).toBe("all");
    for (const p of ["/api/production/batches", "/api/quality-requests/1/answer", "/api/jute-vendor-receipts", "/api/workbook/preview"]) expect(trucksTouched(p)).toBe("none");
  });
});
