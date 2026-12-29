/**
 * Production's own log (user, 1 Dec 2026: "add logs of production as well ... displayed to admin and production incharge").
 * What would go wrong silently: the warehouse team reading production's weighing on its own Logs page, a reader outside the
 * two roles getting the log at all, a load's history picking up another load's rows, record names that change once a check
 * is reviewed, and a table quietly labelled Production that isn't production's.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Prisma, PrismaClient } from "@prisma/client";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth/password.js";
import { isLogged } from "../src/audit/changeLog.js";
import { PRODUCTION_ENTITIES, entityLabel } from "../src/audit/labels.js";
import { createReceipt, setBranch, setStageFields } from "../src/services/receipts.js";

const prisma = new PrismaClient();
const app = buildApp();
const PW = "test-password-1";
const SITE = "PLOG-FACTORY";
const BATCH = "PLOG-ANA-01";
const BIN = "PLOG-03B";
const GRN = "GRN Weight (kept separate from Gross/Net/Paid)";
const cookies: Record<string, string> = {};

async function cleanup() {
  const atSite = { rcnReceipt: { batch: { warehouse: SITE } } };
  await prisma.changeLog.deleteMany({ where: { warehouses: { hasSome: [SITE] } } });
  await prisma.qualityRequest.deleteMany({ where: { warehouse: SITE } });
  await prisma.rcnPallet.deleteMany({ where: atSite });
  await prisma.rcnEmptyPalletStack.deleteMany({ where: atSite });
  await prisma.rcnMoistureCheck.deleteMany({ where: atSite });
  await prisma.rcnReceipt.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.dayEndWeight.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.productionBinTakeOut.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.productionBatch.deleteMany({ where: { warehouse: SITE } });
  await prisma.receipt.deleteMany({ where: { warehouse: SITE } });
  await prisma.bin.deleteMany({ where: { code: BIN } });
  await prisma.changeLog.deleteMany({ where: { user: { username: { startsWith: "plog-" } } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "plog-" } } });
  await prisma.factoryBin.deleteMany({ where: { warehouse: SITE } });
  await prisma.warehouse.deleteMany({ where: { name: SITE } });
}

async function login(key: string, role: string) {
  await prisma.user.create({ data: { username: `plog-${key}`, displayName: `plog ${key}`, role, warehouse: SITE, passwordHash: hashPassword(PW) } });
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: `plog-${key}`, password: PW } });
  cookies[key] = String(res.headers["set-cookie"]).split(";")[0]!;
}

const call = (who: string, method: "GET" | "POST" | "PUT", url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as object | undefined, headers: { cookie: cookies[who]!, ...(payload ? { "content-type": "application/json" } : {}) } });

type Row = { entity: string; recordId: string | null; field: string | null; fieldLabel: string | null; newValue: string | null; by: string; area: string; runCode?: string };
const productionLog = async (who = "pi", query = "") => {
  const res = await call(who, "GET", `/api/production/logs?warehouse=${SITE}${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as Row[];
};

let first = "";
let second = "";

beforeAll(async () => {
  await cleanup();
  await prisma.warehouse.create({ data: { name: SITE, kind: "FACTORY", type: "CENTRAL", code: "PLOG" } });
  // A pallet's production bin is picked from the factory's list (8 Dec 2026).
  await prisma.factoryBin.createMany({ data: [{ warehouse: SITE, code: "ANA-01" }] });
  await prisma.bin.create({ data: { code: BIN, warehouseName: SITE } });
  // Stock in the Bin, outside any request: nothing here is logged, and the loads below have something to come out of.
  const r = await createReceipt(SITE, "2026-06-01");
  await setBranch(r.id, "n-qfs", "pass");
  await setStageFields(r.id, "n-bin", { "Bin Number": BIN }, { bypassValidation: true });
  await setStageFields(r.id, "n-grn", { [GRN]: "500000", PRICE: "470" }, { bypassValidation: true });
  await setBranch(r.id, "n-drying", "none");
  await setBranch(r.id, "n-xferdec", "production");
  for (const [key, role] of [["wi", "warehouse_incharge"], ["qfs", "qfs_officer"], ["pi", "production_incharge"], ["fm", "factory_manager"], ["admin", "admin"]]) await login(key!, role!);

  expect((await call("wi", "POST", "/api/production/batches", { code: BATCH, startDate: "2026-07-19", bins: [BIN] })).statusCode).toBe(201);
  first = (await call("wi", "POST", "/api/production/rcn-receipts", { batchCode: BATCH, date: "2026-07-20", btmNo: "501", binCode: BIN })).json().id;
  second = (await call("wi", "POST", "/api/production/rcn-receipts", { batchCode: BATCH, date: "2026-07-21", btmNo: "502", binCode: BIN })).json().id;
  // The warehouse asks, the QFS Officer checks, the Warehouse Incharge approves: the check is renamed by nothing on the way.
  expect((await call("wi", "POST", "/api/quality-requests", { kind: "production_intake", scope: { kind: "load", loadId: first } })).statusCode).toBe(200);
  const checked = await call("qfs", "POST", `/api/production/rcn-receipts/${first}/moisture-checks`, { moisture: "9", nutCount: "180", decision: "ok" });
  expect(checked.statusCode, checked.body).toBe(201);
  expect((await call("wi", "POST", `/api/production/moisture-checks/${checked.json().moistureChecks[0].id}/approve`)).statusCode).toBe(200);
  // Production weighs both loads.
  for (const id of [first, second]) {
    expect((await call("pi", "POST", `/api/production/rcn-receipts/${id}/pallets`, { grossKg: "2300", bags: "30", bagsKg: "19.5", factoryBin: "ANA-01" })).statusCode).toBe(201);
  }
  // The day-end weights of ANA-01 on the first load's day, then RCN taken out of it for calibration (1 Dec 2026).
  expect((await call("pi", "PUT", `/api/production/batches/${BATCH}/day-ends?warehouse=${SITE}`, { date: "2026-07-20", factoryBin: "ANA-01", emptyPallets: [{ weightKg: "80" }], bagsKg: "19.5", dustKg: "4" })).statusCode).toBe(200);
  expect((await call("pi", "POST", `/api/production/batches/${BATCH}/take-outs?warehouse=${SITE}`, { date: "2026-07-20", factoryBin: "ANA-01", kg: "2000" })).statusCode).toBe(201);
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
  await app.close();
});

describe("production's log", () => {
  it("is the Admin's and the Production Incharge's only", async () => {
    expect((await call("admin", "GET", `/api/production/logs?warehouse=${SITE}`)).statusCode).toBe(200);
    for (const who of ["wi", "qfs", "fm"]) expect((await call(who, "GET", `/api/production/logs?warehouse=${SITE}`)).statusCode, who).toBe(403);
  });

  it("has the whole of it: the run, the loads, their quality checks and production's weighing, each named as on its screen", async () => {
    const log = await productionLog();
    const entities = new Set(log.map((r) => r.entity));
    for (const e of ["ProductionBatch", "RcnReceipt", "RcnMoistureCheck", "RcnPallet", "DayEndWeight", "DayEndPalletStack", "ProductionBinTakeOut"]) expect(entities, e).toContain(e);
    expect(log.every((r) => r.area === "Production")).toBe(true);
    expect(log).toContainEqual(expect.objectContaining({ entity: "RcnPallet", fieldLabel: "Gross weight (kg)", newValue: "2300", by: "plog pi" }));
    expect(log).toContainEqual(expect.objectContaining({ entity: "DayEndWeight", fieldLabel: "Dust (kg)", newValue: "4" }));
    expect(log).toContainEqual(expect.objectContaining({ entity: "ProductionBinTakeOut", fieldLabel: "Kg sent to silos", newValue: "2000" }));
    expect(log).toContainEqual(expect.objectContaining({ entity: "RcnMoistureCheck", fieldLabel: "Moisture (%)", newValue: "9", by: "plog qfs" }));
  });

  it("says who in a person's column by name, never by account id", async () => {
    const log = await productionLog();
    expect(log).toContainEqual(expect.objectContaining({ entity: "RcnPallet", fieldLabel: "Weighed by", newValue: "plog pi" }));
    expect(log).toContainEqual(expect.objectContaining({ entity: "RcnMoistureCheck", fieldLabel: "Reviewed by", newValue: "plog wi" }));
  });

  it("names a load's check the same before and after it is reviewed: the load and the check's number, no person in it", async () => {
    const names = new Set((await productionLog()).filter((r) => r.entity === "RcnMoistureCheck").map((r) => r.recordId));
    expect([...names]).toEqual([expect.stringMatching(new RegExp(`^${first} · #\\d+$`))]);
  });

  it("links each row to its run: the run, the load, and a load's pallets and checks", async () => {
    const log = await productionLog();
    // The run's system ID (PR-…), which its page opens by; the name given here is only its name.
    const run = (await prisma.productionBatch.findFirstOrThrow({ where: { warehouse: SITE } })).code;
    for (const e of ["ProductionBatch", "RcnReceipt", "RcnMoistureCheck", "RcnPallet", "DayEndWeight", "ProductionBinTakeOut"]) {
      const rows = log.filter((r) => r.entity === e);
      expect(rows.length, e).toBeGreaterThan(0);
      expect(rows.every((r) => r.runCode === run), e).toBe(true);
    }
  });

  it("narrows to one load's own history, with none of the other load's rows", async () => {
    const log = await productionLog("pi", `&load=${first}`);
    expect(log.length).toBeGreaterThan(0);
    expect(log.every((r) => r.recordId === first || r.recordId!.startsWith(`${first} · `))).toBe(true);
    expect(log.some((r) => r.recordId?.startsWith(second))).toBe(false);
  });
});

// The warehouse's Logs page keeps production's intake only (user, 1 Dec 2026), as the team decided on 18 Nov 2026: "the
// warehouse guy will not see the entire production process".
describe("the warehouse's Logs page", () => {
  it("keeps the intake (the run, the load, its quality check) and leaves production's weighing out", async () => {
    const res = await call("wi", "GET", `/api/change-log?warehouse=${SITE}`);
    expect(res.statusCode).toBe(200);
    const log = res.json() as Row[];
    const entities = new Set(log.map((r) => r.entity));
    for (const e of ["ProductionBatch", "RcnReceipt", "RcnMoistureCheck"]) expect(entities, e).toContain(e);
    for (const e of ["RcnPallet", "DayEndWeight", "DayEndPalletStack", "ProductionBinTakeOut"]) expect(entities, e).not.toContain(e);
    expect(log.some((r) => r.entity === "RcnReceipt" && ["dustKg", "voidsKg", "finalisedAt", "finalisedById"].includes(r.field ?? ""))).toBe(false);
    expect(log).toContainEqual(expect.objectContaining({ entity: "RcnReceipt", recordId: first, fieldLabel: "BTM No", newValue: "501" }));
  });
});

describe("every logged table has an area of its own", () => {
  it("names each one on purpose: none falls back to Other, and Production is production's tables and nothing else", () => {
    const logged = Prisma.dmmf.datamodel.models.map((m) => m.name).filter((m) => isLogged(m, "create"));
    expect(logged.filter((m) => entityLabel(m).area === "Other")).toEqual([]);
    expect(logged.filter((m) => entityLabel(m).area === "Production").sort()).toEqual([...PRODUCTION_ENTITIES].sort());
  });
});
