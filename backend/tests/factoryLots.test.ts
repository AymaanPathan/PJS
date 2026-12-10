/**
 * Production Phases 3–4 through the API: cooking takes kg out of the silos, QC-4 gates shelling, shelling
 * fills the shell silo, and trucks and the boiler empty it. What matters most here is what must be refused, and that
 * removing something can't leave a store or a silo below zero.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import ExcelJS from "exceljs";
import { PrismaClient } from "@prisma/client";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth/password.js";
import { createReceipt, setBranch, setStageFields } from "../src/services/receipts.js";
import { commitProductionWorkbook, downloadProductionWorkbook, previewProductionWorkbook } from "../src/services/productionWorkbook.js";
import { batchCalibration } from "../src/services/production/calibration.js";
import { addLotEntry, listLots } from "../src/services/production/factoryLots.js";
import { TABS } from "../src/domain/productionWorkbook/tabs.js";
import { commitCookerLog, downloadCookingReport, previewCookerLog } from "../src/services/production/cookerLogUpload.js";

const prisma = new PrismaClient();
const app = buildApp();
const PW = "test-password-1";
const SITE = "FLT-FACTORY";
const BATCH = "FLT-ANA-01";
const GRN = "GRN Weight (kept separate from Gross/Net/Paid)";
const cookies: Record<string, string> = {};
let piId = "";
let qfsId = "";
const IN_SILOS = 198_722.5;

async function cleanup() {
  const atLot = { lot: { batch: { warehouse: SITE } } };
  const atLoad = { rcnReceipt: { batch: { warehouse: SITE } } };
  await prisma.lotEntry.deleteMany({ where: atLot });
  await prisma.shellingDay.deleteMany({ where: atLot });
  await prisma.lotCookRun.deleteMany({ where: atLot });
  await prisma.factoryLot.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.truckMovement.deleteMany({ where: { warehouse: SITE } });
  await prisma.boilerReading.deleteMany({ where: { warehouse: SITE } });
  await prisma.manualCalibration.deleteMany({ where: { sizingCheck: { batch: { warehouse: SITE } } } });
  await prisma.sizingCheck.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.rcnPallet.deleteMany({ where: atLoad });
  await prisma.rcnEmptyPalletStack.deleteMany({ where: atLoad });
  await prisma.rcnMoistureCheck.deleteMany({ where: atLoad });
  await prisma.rcnReceipt.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.dayEndWeight.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.productionBinTakeOut.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.peelingDay.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.productionBatch.deleteMany({ where: { warehouse: SITE } });
  await prisma.receipt.deleteMany({ where: { warehouse: SITE } });
  await prisma.bin.deleteMany({ where: { code: { startsWith: "FLT-" } } });
  // The workbook uploads name their uploader: left in place they stopped the users' delete, and with it the warehouse's,
  // leaving a second Central factory behind that broke every admin production page ("Choose which factory", 23 Nov 2026).
  await prisma.productionWorkbookUpload.deleteMany({ where: { OR: [{ warehouse: SITE }, { uploadedBy: { username: { startsWith: "flt-" } } }] } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "flt-" } } });
  await prisma.factoryBin.deleteMany({ where: { warehouse: SITE } });
  await prisma.warehouse.deleteMany({ where: { name: SITE } });
}

async function login(key: string, role: string) {
  const u = await prisma.user.create({ data: { username: `flt-${key}`, displayName: key, role, warehouse: SITE, passwordHash: hashPassword(PW) } });
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: `flt-${key}`, password: PW } });
  cookies[key] = String(res.headers["set-cookie"]).split(";")[0]!;
  return u.id;
}

const call = (who: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url: `/api/production${url}`, payload: payload as object | undefined, headers: { cookie: cookies[who]!, ...(payload ? { "content-type": "application/json" } : {}) } });

const lots = async () => (await call("pi", "GET", `/batches/${BATCH}/lots`)).json();
const lot = async (code: string) => (await lots()).lots.find((l: { code: string }) => l.code === code);
/** The silos' kg now: one total, as no kg per silo is recorded (decision, Nov 2026). */
const silos = async () => (await batchCalibration(SITE, BATCH))!.silos.stockKg;
const trucks = async (stream: string) => (await lots()).trucks.filter((t: { stream: string }) => t.stream === stream);
const entry = (who: string, code: string, body: object) => call(who, "POST", `/factory-lots/${code}/entries`, body);
/**
 * A quality check sent for approval. No screen role sends one now — the QFS Officer is the warehouse's, and the Production
 * Incharge's own checks count as saved (18 Nov 2026) — but the service still holds a check from someone who can't approve
 * it, for the factory's Quality roles to come (Lokesh, 16 Nov 2026), so its approval is tested through the service.
 */
const submit = (code: string, body: object) => addLotEntry(SITE, { id: qfsId, role: "qfs_officer" }, code, body as never);

const cookerLog = { kind: "cooker_log", date: "2026-07-20", values: { cookerNo: "2", size: "A", start: "06:00", stop: "07:00", tempC: "100", pressureBar: "2", siloName: "B1", gateNo: "3", kg: "30000", binNo: "ANA-01" } };
/** A cooker load of this size and kg. */
const load = (size: string, kg: string) => ({ ...cookerLog, values: { ...cookerLog.values, size, kg } });
const qc4Ok = { kind: "qc4", date: "2026-07-21", values: { time: "10:00", moisture: "9", tempC: "30" }, decision: "ok" };
const dayRow = { date: "2026-07-21", inputKg: "20000", wholesKg: "5000", piecesKg: "200", rejectionKg: "400", oilKg: "60", blackRejectionKg: "120", firstPassUncutKg: "1800", finalUncutKg: "150" };
// Final kernels 5,780; dust 300; shell 13,920.

/** A Lot of 20,000 kg through cooking, cooling and QC-4, as the Incharge. */
async function readyLot(code: string) {
  expect((await call("pi", "POST", "/factory-lots", { batchCode: BATCH, bags: "500", code, date: "2026-07-20", factoryBin: "ANA-01" })).statusCode).toBe(201);
  expect((await entry("pi", code, load("A", "20000"))).statusCode).toBe(201);
  expect((await call("pi", "POST", `/factory-lots/${code}/cooling`, { silo: "B1", date: "2026-07-20", time: "09:00" })).statusCode).toBe(200);
  expect((await entry("pi", code, qc4Ok)).statusCode).toBe(201);
}

beforeAll(async () => {
  await cleanup();
  await prisma.warehouse.create({ data: { name: SITE, kind: "FACTORY", type: "CENTRAL", code: "FLT" } });
  // A pallet's production bin is picked from the factory's list (8 Dec 2026).
  await prisma.factoryBin.createMany({ data: [{ warehouse: SITE, code: "ANA-01" }] });
  await prisma.bin.create({ data: { code: "FLT-03B" } });
  const r = await createReceipt(SITE, "2026-06-01");
  await setBranch(r.id, "n-qfs", "pass");
  await setStageFields(r.id, "n-bin", { "Bin Number": "FLT-03B" }, { bypassValidation: true });
  await setStageFields(r.id, "n-grn", { [GRN]: "2950400", PRICE: "470" }, { bypassValidation: true });
  await setBranch(r.id, "n-drying", "none");
  await setBranch(r.id, "n-xferdec", "production");
  await login("wi", "warehouse_incharge");
  piId = await login("pi", "production_incharge");
  await login("admin", "admin");
  qfsId = await login("qfs", "qfs_officer");
  await login("fm", "factory_manager");
  expect((await call("wi", "POST", "/batches", { code: BATCH, startDate: "2026-07-19", bins: ["FLT-03B"] })).statusCode).toBe(201);
  // 202,000 kg gross − 19.5 kg of bags − 2,000 kg of pallets − 1,250 dust − 8 voids = 198,722.5 kg in production bin ANA-01
  // once its day-end weights are saved, all of it then taken out for calibration into the silos (1 Dec 2026).
  const load = (await call("wi", "POST", "/rcn-receipts", { batchCode: BATCH, date: "2026-07-19", btmNo: "113", binCode: "FLT-03B" })).json().id;
  // Production weighs (30 Nov 2026); the load's quality doesn't hold the silos back.
  await call("pi", "POST", `/rcn-receipts/${load}/pallets`, { grossKg: "202000", bags: "30", bagsKg: "19.5", factoryBin: "ANA-01" });
  expect((await call("pi", "PUT", `/batches/${BATCH}/day-ends`, { date: "2026-07-19", factoryBin: "ANA-01", emptyPallets: [{ weightKg: "2000" }], dustKg: "1250", voidsKg: "8" })).statusCode).toBe(200);
  expect((await call("pi", "POST", `/batches/${BATCH}/take-outs`, { date: "2026-07-19", factoryBin: "ANA-01", kg: String(IN_SILOS) })).statusCode).toBe(201);
  expect(await silos()).toBe(IN_SILOS);
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
  await app.close();
});

describe("Cooking (Phase 3)", () => {
  it("a Lot is born with its date and number only; its kg are its cooker loads added up, out of the silos (Dec 2026)", async () => {
    const res = await call("pi", "POST", "/factory-lots", { batchCode: BATCH, bags: "500", code: "ang26g16", date: "2026-07-20", factoryBin: "ana-01" });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ code: "ANG26G16", factoryBin: "ANA-01", status: "cooking", totalKg: 0, sizesFrom: "none", cookedSizes: [], adjustedKg: 0 });
    expect(await silos()).toBe(IN_SILOS);
    expect((await call("pi", "GET", `/batches/${BATCH}`)).json().history[0].text).toBe("Lot ANG26G16 started from production bin ANA-01");
    expect((await entry("pi", "ANG26G16", cookerLog)).statusCode).toBe(201);
    const l = (await entry("pi", "ANG26G16", load("B", "10000"))).json();
    expect(l).toMatchObject({ totalKg: 40_000, bags: 500, sizes: { A: 30_000, B: 10_000 }, cookedSizes: ["A", "B"], sizesFrom: "cooker_log" });
    expect(await silos()).toBe(IN_SILOS - 40_000);
    const cal = (await batchCalibration(SITE, BATCH))!;
    expect(cal.silos.cookedKg).toBe(40_000);
    expect(cal.siloLines.at(-1)).toMatchObject({ date: "2026-07-20", kind: "cook", lotCode: "ANG26G16", factoryBin: "ANA-01", cookedKg: 40_000, sizes: { A: 30_000, B: 10_000 } });
  });

  it("can't start a Lot twice, nor cook more than its run has in the silos, nor for a batch elsewhere; only the Production Incharge cooks", async () => {
    expect((await call("pi", "POST", "/factory-lots", { batchCode: BATCH, bags: "500", code: "ANG26G16", date: "2026-07-20", factoryBin: "ANA-01" })).json().error).toMatch(/already exists. Open it in the list of Lots/);
    const over = await entry("pi", "ANG26G16", load("A", "158722.6"));
    expect(over.statusCode).toBe(422);
    expect(over.json().error).toMatch(/This cooker load of 158722.6 kg would leave production run .* silo stock at -0.1 kg/);
    expect(await silos()).toBe(IN_SILOS - 40_000);
    expect((await call("pi", "POST", "/factory-lots", { batchCode: BATCH, bags: "500", code: "ANG26G17", date: "2026-07-20", factoryBin: "ANA-01", adjustedKg: "158722.6" })).json().error).toMatch(/has 158,722.5 kg in the silos; 158,722.6 kg can.t be taken/);
    // A Lot is cooked from one of the run's production bins (the cooking report's BIN No).
    expect((await call("pi", "POST", "/factory-lots", { batchCode: BATCH, bags: "500", code: "ANG26G17", date: "2026-07-20" })).json().error).toMatch(/Choose the production bin/);
    expect((await call("pi", "POST", "/factory-lots", { batchCode: BATCH, bags: "500", code: "ANG26G17", date: "2026-07-20", factoryBin: "ANA-09" })).json().error).toMatch(/ANA-09 is not a production bin of this run. Its production bins are ANA-01/);
    expect((await call("pi", "POST", "/factory-lots", { batchCode: "NOPE", code: "X1", date: "2026-07-20" })).json().error).toMatch(/Production run NOPE doesn't exist/);
    // 8 Dec 2026: a Lot starts without No of bags (user: "remove no of bags in cooking process"): a blank count is not a
    // reason to refuse it; a count sent anyway is still a whole number above 0, corrected later, never cleared.
    const start = (bags?: string) => call("pi", "POST", "/factory-lots", { batchCode: BATCH, code: "ANG26G17", date: "2026-07-20", factoryBin: "ANA-01", bags });
    expect((await call("pi", "POST", "/factory-lots", { batchCode: BATCH, code: "ANG26G17", date: "2026-07-20", factoryBin: "ANA-09" })).json().error).not.toMatch(/No of bags/);
    expect((await start("250.5")).json().error).toMatch(/whole number/);
    expect((await start("0")).json().error).toMatch(/more than 0/);
    expect((await call("pi", "PATCH", "/factory-lots/ANG26G16", { bags: "" })).json().error).toMatch(/Enter the No of bags/);
    expect((await call("pi", "PATCH", "/factory-lots/ANG26G16", { bags: "512" })).json()).toMatchObject({ bags: 512, bagsTyped: true });
    expect((await call("qfs", "PATCH", "/factory-lots/ANG26G16", { bags: "1" })).statusCode).toBe(403);
    // Cooking is after the weighing: the warehouse's side records loads, not Lots.
    for (const who of ["qfs", "wi"]) expect((await call(who, "POST", "/factory-lots", { batchCode: BATCH, bags: "500", code: "X1", date: "2026-07-20" })).statusCode).toBe(403);
  });

  it("removing a cooker load gives its kg back to the silos", async () => {
    const l = (await entry("pi", "ANG26G16", load("C", "1000"))).json();
    expect(l).toMatchObject({ totalKg: 41_000, sizes: { C: 1000 } });
    expect(await silos()).toBe(IN_SILOS - 41_000);
    expect((await call("pi", "DELETE", `/lot-entries/${l.entries.at(-1).id}`)).statusCode).toBe(204);
    expect(await silos()).toBe(IN_SILOS - 40_000);
    expect((await lot("ANG26G16")).totalKg).toBe(40_000);
  });

  it("the adjusted quantity, corrected after cooking, leaves the silos with the Lot and goes on to shelling (the Excel shells it)", async () => {
    const run = (await lot("ANG26G16")).runs[0].id;
    const patch = (body: object) => app.inject({ method: "PATCH", url: `/api/production/lot-cook-runs/${run}`, payload: body, headers: { cookie: cookies.pi!, "content-type": "application/json" } });
    expect((await patch({ adjustedKg: "-1" })).json().error).toMatch(/0 or more/);
    const res = await patch({ adjustedKg: "250" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ totalKg: 40_250, adjustedKg: 250, leftToShellKg: 40_250 });
    expect(res.json().runs[0].adjustedKg).toBe("250");
    expect(await silos()).toBe(IN_SILOS - 40_250);
    expect((await call("pi", "GET", `/batches/${BATCH}`)).json().history[0].text).toBe("Lot ANG26G16 started from production bin ANA-01, 250 kg adjusted quantity");
    expect((await patch({ adjustedKg: "" })).json().adjustedKg).toBe(0);
    expect(await silos()).toBe(IN_SILOS - 40_000);
  });

  it("RCN already taken into the silos and cooked can't be taken back, by a lower weighing or by removing the take-out", async () => {
    const load = (await call("pi", "GET", `/rcn-receipts?batch=${BATCH}`)).json()[0];
    const lower = { grossKg: "40000", bags: "30", bagsKg: "19.5", factoryBin: "ANA-01" };
    // Weighing is production's (30 Nov 2026), and stays correctable by production, but a correction still meets the stocks.
    expect((await call("wi", "PUT", `/rcn-pallets/${load.pallets[0].id}`, lower)).statusCode).toBe(403);
    // Everything in ANA-01 was taken out for calibration: weighing less would leave the bin 162,000 kg short.
    const res = await call("pi", "PUT", `/rcn-pallets/${load.pallets[0].id}`, lower);
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatch(/would leave production bin ANA-01 at -162,000 kg/);
    // Removing the take-out would leave the silos below the 40,000 kg already cooked out of them.
    const takeOut = (await call("pi", "GET", `/batches/${BATCH}/production-bins`)).json().takeOuts[0];
    const undo = await call("pi", "DELETE", `/take-outs/${takeOut.id}`);
    expect(undo.statusCode).toBe(422);
    expect(undo.json().error).toMatch(/silo stock at -40,000 kg: the run has already cooked more than that/);
    expect(await silos()).toBe(IN_SILOS - 40_000);
  });

  it("the cooker log is the floor's: it names the cooker, the size, and the cooling silo and gate (1–3) the run goes to", async () => {
    expect((await entry("qfs", "ANG26G16", cookerLog)).statusCode).toBe(403);
    expect((await entry("pi", "ANG26G16", { ...cookerLog, values: { ...cookerLog.values, cookerNo: "" } })).json().error).toMatch(/cooker no/i);
    expect((await entry("pi", "ANG26G16", { ...cookerLog, values: { ...cookerLog.values, siloName: "" } })).json().error).toMatch(/cooling silo/i);
    expect((await entry("pi", "ANG26G16", { ...cookerLog, values: { ...cookerLog.values, gateNo: "4" } })).json().error).toMatch(/Gate must be one of 1, 2, 3/);
    expect((await entry("pi", "ANG26G16", { ...cookerLog, values: { ...cookerLog.values, kg: "" } })).json().error).toMatch(/quantity/i);
    expect((await lot("ANG26G16")).entries.find((e: { kind: string }) => e.kind === "cooker_log")).toMatchObject({ status: "approved", values: { cookerNo: "2", siloName: "B1", gateNo: "3", kg: "30000" } });
    // The cooking check (QC-3) is no longer done: the kind is gone.
    expect((await entry("pi", "ANG26G16", { kind: "qc3", date: "2026-07-20", decision: "ok", values: { size: "A" } })).json().error).toMatch(/Choose what is being recorded/);
  });

  it("14 cookers run side by side: a load is saved as it goes in, with no Stop, and stopped when it comes out (8 Dec 2026)", async () => {
    const { stop: _, ...going } = cookerLog.values;
    expect((await entry("pi", "ANG26G16", { ...cookerLog, values: { ...going, cookerNo: "9", kg: "1" } })).statusCode).toBe(201);
    const line = (await lot("ANG26G16")).entries.find((e: { kind: string; values: { cookerNo?: string } }) => e.kind === "cooker_log" && e.values.cookerNo === "9");
    expect(line.values.stop).toBeUndefined();
    const stop = (who: string, time: string) => call(who, "POST", `/lot-entries/${line.id}/finish`, { values: { stop: time } });
    expect((await stop("qfs", "06:30")).statusCode).toBe(403);
    expect((await stop("pi", "06:00")).json().error).toMatch(/Stop can't be the same time as Start/);
    expect((await stop("pi", "6.30")).json().error).toMatch(/Stop must be a time/);
    expect((await stop("pi", "06:30")).json().entries.find((e: { id: number }) => e.id === line.id).values.stop).toBe("06:30");
    expect((await stop("pi", "06:40")).json().error).toMatch(/already finished/);
    expect((await call("pi", "DELETE", `/lot-entries/${line.id}`)).statusCode).toBe(204);
  });

  it("a Lot goes to its cooling silo straight after cooking, with no check in between; then cooking is over", async () => {
    const cooling = { silo: "B1", date: "2026-07-20", time: "09:00" };
    expect((await call("pi", "POST", "/factory-lots/ANG26G16/cooling", { ...cooling, time: "9am" })).json().error).toMatch(/HH:MM/);
    expect((await call("pi", "POST", "/factory-lots/ANG26G16/cooling", cooling)).json()).toMatchObject({ status: "cooling", coolingSilo: "B1", coolingAt: "2026-07-20T09:00" });
    // Cooking is over: nothing more cooks into it, and its rows stand.
    expect((await call("pi", "DELETE", `/lot-cook-runs/${(await lot("ANG26G16")).runs[0].id}`)).json().error).toMatch(/can't be changed/);
    // Going to the cooling silo is the end of cooking: the cooker log is closed.
    expect((await entry("pi", "ANG26G16", load("A", "800"))).json().error).toMatch(/its cooking is over/);
    const logged = (await lot("ANG26G16")).entries.find((e: { kind: string }) => e.kind === "cooker_log");
    expect((await call("pi", "DELETE", `/lot-entries/${logged.id}`)).json().error).toMatch(/cooker log can't be changed/);
  });

  it("QC-4: shelling stays shut on Wait, a re-check opens it, and under 24 hours is a note", async () => {
    const shelling = () => call("pi", "POST", "/factory-lots/ANG26G16/shelling-days", dayRow);
    expect((await shelling()).json().error).toMatch(/has not passed its moisture and temperature check/);
    const wait = await submit("ANG26G16", { kind: "qc4", date: "2026-07-20", values: { time: "20:00", moisture: "12", tempC: "45" }, decision: "wait" });
    const e = wait.entries.at(-1)!;
    expect(e.notes[0]).toMatch(/Only 11.0 hours in the cooling silo/);
    expect(wait.coolingCheck).toBe("waiting");
    expect((await call("pi", "POST", `/lot-entries/${e.id}/reject`, { reason: " " })).json().error).toMatch(/Give a reason/);
    expect((await call("pi", "POST", `/lot-entries/${e.id}/approve`)).json()).toMatchObject({ status: "cooling", coolingCheck: "wait" });
    expect((await shelling()).statusCode).toBe(422);
    expect((await entry("qfs", "ANG26G16", { kind: "line_run", date: "2026-07-21", values: {} })).statusCode).toBe(403);
    expect((await entry("pi", "ANG26G16", { kind: "qty1", date: "2026-07-21", values: { line: "A1", kg: "1", repassed: "Yes" } })).json().error).toMatch(/shelling can't start/);
    expect((await entry("pi", "ANG26G16", qc4Ok)).json()).toMatchObject({ status: "ready", coolingCheck: "ok", leftToShellKg: 40_250 });
    expect((await call("pi", "POST", "/factory-lots/ANG26G16/cooling", { silo: "B2", date: "2026-07-20", time: "09:00" })).json().error).toMatch(/when its cooking finished can't change now/);
  });

  // 7 Dec 2026: no client file says how much waste water cooking makes, only the tankers taking it (file 15). The Lot's
  // waste water record went; its trucks are recorded and held to no store.
  it("cooking waste water has no record on the Lot: its trucks leave on their own weighbridge net", async () => {
    expect((await entry("pi", "ANG26G16", { kind: "waste_water", date: "2026-07-20", values: { kg: "6000" } })).statusCode).toBe(422);
    const closed = await call("pi", "POST", "/trucks", { stream: "waste_water", date: "2026-07-21", truckNo: "4316CV04", documentsChecked: true, tareKg: "6350", grossKg: "12050", buyer: "BECO" });
    expect(closed.statusCode).toBe(201);
    expect(closed.json()).toMatchObject({ netKg: 5700, status: expect.any(String) });
  });
});

describe("Shelling (Phase 4)", () => {
  it("the day record works out kernels, dust and shell; the Lot is Shelled", async () => {
    const res = await call("pi", "POST", "/factory-lots/ANG26G16/shelling-days", dayRow);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ status: "shelled", shelledKg: 20_000, leftToShellKg: 20_250 });
    // The cooling silos: the Lot went in on its cooking day (with its adjusted quantity) and its shelling day takes it out.
    const cooling = (await call("pi", "GET", `/batches/${BATCH}/lots`)).json().coolingLines.filter((l: { lotCode: string }) => l.lotCode === "ANG26G16");
    expect(cooling.map((l: { kind: string; inKg: number; outKg: number }) => [l.kind, l.inKg, l.outKg])).toEqual([["in", 40_250, 0], ["out", 0, 20_000]]);
    const factory = (await call("pi", "GET", "/cooling-stock")).json();
    expect(factory.beingShelled).toContainEqual({ lotCode: "ANG26G16", leftKg: 20_250 });
    expect(res.json().shellingDays[0].figures).toMatchObject({ goodKg: 5200, finalKg: 5780, shellDustKg: 300, shellKg: 13_920 });
    // No store is kept any more (9 Dec 2026): what the run doesn't pass on lives only in the day record.
    expect((await lots()).stores).toBeUndefined();
    const history = (await call("pi", "GET", `/batches/${BATCH}`)).json().history;
    expect(history[0].text).toBe("Lot ANG26G16 shelled: 20,000 kg in, 5,780 kg kernels (26.00 % good), 13,920 kg shell");
  });

  it("refuses outputs above the input; a QFS Officer can't enter it", async () => {
    expect((await call("pi", "POST", "/factory-lots/ANG26G16/shelling-days", { ...dayRow, wholesKg: "99999" })).json().error).toMatch(/more than the input/);
    expect((await call("qfs", "POST", "/factory-lots/ANG26G16/shelling-days", dayRow)).statusCode).toBe(403);
  });

  it("shelling more than was cooked is a note, as the client's ANG26F10 does it", async () => {
    await readyLot("ANG26G18");
    const res = await call("pi", "POST", "/factory-lots/ANG26G18/shelling-days", { ...dayRow, inputKg: "21000" });
    expect(res.statusCode).toBe(201);
    expect(res.json().shellingDays[0].notes[0]).toMatch(/Only 20,000 kg of this Lot is left to shell/);
    expect(res.json().leftToShellKg).toBe(-1000);
  });

  it("the checks on the line: figures, alerts, and one button to approve a shift's samples", async () => {
    const sample = { kind: "qc5_capacity", date: "2026-07-21", values: { shift: "A", line: "A1", machine: "1", sampleG: "1000", wholesG: "189", piecesG: "1", knifeMarkG: "20", uncutG: "130", unscoopWholesG: "129", unscoopPiecesG: "13", shellG: "538" } };
    await submit("ANG26G16", sample);
    const second = await submit("ANG26G16", { ...sample, values: { ...sample.values, machine: "2" } });
    const made = second.entries.filter((e: { kind: string }) => e.kind === "qc5_capacity");
    expect(made.map((e: { status: string }) => e.status)).toEqual(["submitted", "submitted"]);
    expect(made[0].notes).toEqual([expect.stringMatching(/Wholes 90.0 % is below the 95 % target/)]);
    expect((await call("qfs", "POST", "/factory-lots/ANG26G16/entries/approve-all", { kind: "qc5_capacity" })).statusCode).toBe(403);
    const all = await call("pi", "POST", "/factory-lots/ANG26G16/entries/approve-all", { kind: "qc5_capacity" });
    expect(all.json().entries.filter((e: { kind: string; status: string }) => e.kind === "qc5_capacity" && e.status === "approved")).toHaveLength(2);
    expect((await entry("pi", "ANG26G16", { kind: "qc6", date: "2026-07-21", values: { point: "Line 2", sampleG: "1000", brokensG: "7.8", shellG: "992.2" } })).json().entries.at(-1).notes).toEqual([expect.stringMatching(/0.78 % kernel left in the shell/)]);
    expect((await entry("pi", "ANG26G16", { kind: "line_run", date: "2026-07-21", values: { line: "A++", size: "App", inputKg: "8010", start: "06:25", end: "12:00", uncutKg: "700" } })).statusCode).toBe(201);
    // A check stays on record; only the floor's own lines come off.
    const q = (await lot("ANG26G16")).entries.find((e: { kind: string }) => e.kind === "qc6");
    expect((await call("pi", "DELETE", `/lot-entries/${q.id}`)).json().error).toMatch(/stays on record/);
  });

  // 18 Nov 2026: the warehouse team sees its loads, nothing after them; the production team sees all of it.
  it("the Factory Manager reads the Lots and the stores; the Warehouse Incharge can't, and the QFS Officer reads them for their checks only", async () => {
    const res = await call("fm", "GET", `/batches/${BATCH}/lots`);
    expect(res.statusCode).toBe(200);
    expect(res.json().lots.map((l: { code: string }) => l.code).slice(0, 2)).toEqual(["ANG26G16", "ANG26G18"]);
    expect((await call("wi", "GET", `/batches/${BATCH}/lots`)).statusCode).toBe(403);
    // 26 Nov 2026: the QFS Officer takes the Lots' QC checks, so reads them; the floor's records stay closed to them.
    expect((await call("qfs", "GET", `/batches/${BATCH}/lots`)).statusCode).toBe(200);
    expect((await call("qfs", "POST", "/trucks", { stream: "shell", date: "2026-07-21", truckNo: "X" })).statusCode).toBe(403);
    expect((await call("fm", "POST", "/trucks", { stream: "shell", date: "2026-07-21", truckNo: "X" })).statusCode).toBe(403);
  });
});

describe("Colour sort (Phase 5)", () => {
  // ANG26G16's day record: wholes 5,000, pieces 200, rejection + oil 460, black rejection 120.
  const sample = (stream: string, decision?: string) => ({ kind: decision ? "qc7_after" : "qc7_before", date: "2026-07-22", values: { stream, sizes: "BC to E", sampleG: "1000", wholesG: "916", brokensG: "20", buttsG: "10", knifeMarkG: "36", rejectionG: "12", oilDirtG: "6" }, ...(decision ? { decision } : {}) });

  it("only a shelled Lot can be sampled at the sorter", async () => {
    await readyLot("ANG26G19");
    expect((await entry("pi", "ANG26G19", sample("Wholes"))).json().error).toMatch(/no shelling day record yet/);
  });

  it("a stream that failed is held until a newer check passes it; the Lot is Colour sorted once every stream has", async () => {
    expect((await entry("pi", "ANG26G16", sample("Wholes"))).statusCode).toBe(201);
    const no = await submit("ANG26G16", sample("Wholes", "no"));
    expect(no.sortChecks.Wholes).toBe("waiting");
    const e = no.entries.at(-1)!;
    expect((await call("pi", "POST", `/lot-entries/${e.id}/approve`)).json()).toMatchObject({ status: "shelled", sortChecks: { Wholes: "resort", Pieces: "not_checked" } });
    await entry("pi", "ANG26G16", sample("Wholes", "ok"));
    await entry("pi", "ANG26G16", sample("Pieces", "ok"));
    expect((await lot("ANG26G16")).status).toBe("shelled");
    const sorted = await entry("pi", "ANG26G16", sample("Rejection + oil", "ok"));
    expect(sorted.json()).toMatchObject({ status: "colour_sorted", sorterStreams: ["Wholes", "Pieces", "Rejection + oil"], sorterKg: { Wholes: 5000, Pieces: 200, "Rejection + oil": 460 } });
    const history = (await call("pi", "GET", `/batches/${BATCH}`)).json().history.map((h: { text: string }) => h.text);
    expect(history).toContain("Lot ANG26G16 QC-7, Wholes: No · sort again: submitted for approval");
  });

  it("a stream shelling gave none of can't be checked after the sorter", async () => {
    const lotWithout = await call("pi", "POST", "/factory-lots/ANG26G19/shelling-days", { date: "2026-07-22", inputKg: "1000", wholesKg: "200" });
    expect(lotWithout.json().sorterStreams).toEqual(["Wholes"]);
    expect((await entry("pi", "ANG26G19", sample("Pieces", "ok"))).json().error).toMatch(/Shelling gave ANG26G19 no Pieces to sort/);
  });

  it("a black rejection truck is recorded on its own weighbridge net, held to no store", async () => {
    const res = await call("pi", "POST", "/trucks", { stream: "black_rejection", date: "2026-07-23", truckNo: "BR-1", documentsChecked: true, tareKg: "1000", grossKg: "90000", buyer: "Buyer" });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ status: "closed", netKg: 89_000 });
    expect(await trucks("black_rejection")).toHaveLength(1);
  });
});

describe("Borma (Phase 6) and manual peeling (Phase 7), as the client's files 18, 20, 14 and the peeling workbook", () => {
  // File 18's ANG26G15 trolley 119, on this test's shelled Lot.
  const trolley = { kind: "borma_trolley", date: "2026-07-22", values: { bormaNo: "1", trolleyNo: "119", material: "Pieces", trolleyKg: "222.5", grossKg: "567.9" } };

  it("a trolley is saved as it goes in, weighed after it comes out, and the Lot is dried once QC-8 says OK", async () => {
    expect((await entry("pi", "ANG26G16", trolley)).statusCode).toBe(201);
    let l = await lot("ANG26G16");
    expect(l.borma).toMatchObject({ trolleys: 1, inOven: 1, beforeKg: 345.4, afterKg: 0 });
    const line = l.entries.find((e: { kind: string }) => e.kind === "borma_trolley");
    const weigh = (who: string, values: object) => call(who, "POST", `/lot-entries/${line.id}/finish`, { values });
    expect((await weigh("qfs", { afterGrossKg: "546.5", to: "Peeling" })).statusCode).toBe(403);
    expect((await weigh("pi", { to: "Peeling" })).json().error).toMatch(/Enter gross after/);
    // Only what finishing fills in changes: a trolley no sent with it is not taken.
    l = (await weigh("pi", { afterGrossKg: "546.5", to: "Peeling", trolleyNo: "999" })).json();
    expect(l.entries.find((e: { id: number }) => e.id === line.id).values).toMatchObject({ trolleyNo: "119", afterGrossKg: "546.5", to: "Peeling" });
    expect(l.borma).toMatchObject({ inOven: 0, afterKg: 324, lossKg: 21.4, toPeeling: 324, toPacking: 0 });
    expect(l.status).not.toBe("dried");
    // The oven run, as file 20's first line.
    const run = { kind: "borma_run", date: "2026-07-22", values: { bormaNo: "1", start: "07:44", stop: "16:44", pressureBar: "3", cycle1Temp: "77", cycle1Hours: "4", cycle2Temp: "77", cycle2Hours: "3", cycle3Temp: "77", cycle3Hours: "2", cycle4Temp: "72", cycle4Hours: "0" } };
    expect((await entry("pi", "ANG26G16", run)).statusCode).toBe(201);
    // QC-8 is the QFS Officer's, approved by the Production Incharge.
    const qc8 = { kind: "qc8", date: "2026-07-22", decision: "ok", values: { sampleG: "1000", moisture: "3.3", goodKernelsG: "897", huskG: "103" } };
    expect((await entry("qfs", "ANG26G16", qc8)).statusCode).toBe(201);
    l = await lot("ANG26G16");
    expect(l.bormaCheck).toBe("waiting");
    const sample = l.entries.find((e: { kind: string }) => e.kind === "qc8");
    expect((await call("pi", "POST", `/lot-entries/${sample.id}/approve`)).statusCode).toBe(200);
    expect((await lot("ANG26G16")).status).toBe("dried");
  });

  it("a peeling day keeps its grades and workers, works out its total and kg a head, and notes more peeled than sent", async () => {
    const day = { batchCode: BATCH, date: "2026-08-17", grades: { WW: "44", CW: "4", Rejection: "5.6", KTP: "9" }, workers: [{ name: "KONAN AHOU EDWIG", kg: "30" }, { name: "TEA AHOU ANNE", kg: "23.6" }] };
    expect((await call("qfs", "POST", "/peeling-days", day)).statusCode).toBe(403);
    expect((await call("pi", "POST", "/peeling-days", { ...day, grades: {} })).json().error).toMatch(/at least one grade/);
    expect((await call("pi", "POST", "/peeling-days", day)).statusCode).toBe(201);
    const [saved] = (await lots()).peelingDays;
    // A grade the sheet never fills (KTP) isn't kept.
    expect(saved.grades).toEqual({ WW: "44", CW: "4", Rejection: "5.6" });
    expect(saved.figures).toEqual({ totalKg: 53.6, rejectionKg: 5.6, manpower: 2, avgPerHead: 26.8, workersKg: 53.6 });
    expect(saved.notes).toEqual([]);
    const more = await call("pi", "POST", "/peeling-days", { ...day, date: "2026-08-18", grades: { WW: "300" } });
    expect(more.statusCode).toBe(201);
    expect((await lots()).peelingDays[1].notes).toEqual(expect.arrayContaining([expect.stringMatching(/more than the 270.4 kg the Borma has sent to peeling/)]));
    expect((await call("pi", "DELETE", `/peeling-days/${(await lots()).peelingDays[1].id}`)).statusCode).toBe(204);
  });
});

describe("Trucks and the boiler", () => {
  let id = 0;
  const shellTruck = { stream: "shell", date: "2026-07-22", truckNo: "2040KB01", driver: "Yao" };

  it("the gate procedure, saved as the truck moves; both weights and the vendor close it", async () => {
    expect((await call("pi", "POST", "/trucks", { ...shellTruck, tareKg: "20850" })).json().error).toMatch(/documents are checked" before weighing/);
    const at = await call("pi", "POST", "/trucks", shellTruck);
    id = at.json().id;
    expect(at.json().status).toBe("at_gate");
    const up = (v: object) => call("pi", "PUT", `/trucks/${id}`, { ...shellTruck, documentsChecked: true, ...v });
    expect((await up({})).json().status).toBe("documents_checked");
    expect((await up({ tareKg: "20850" })).json().status).toBe("tare_weighed");
    expect((await up({ tareKg: "20850", grossKg: "40000" })).json()).toMatchObject({ status: "weighed", netKg: 19_150 });
    const closed = await up({ tareKg: "20850", grossKg: "30000", slipNo: "600", buyer: "Revata" });
    expect(closed.json()).toMatchObject({ status: "closed", netKg: 9150 });
  });

  it("a closed truck can't change or be removed; a truck still at the gate can go", async () => {
    expect((await call("pi", "PUT", `/trucks/${id}`, { ...shellTruck, documentsChecked: true, tareKg: "1", grossKg: "2", buyer: "x" })).json().error).toMatch(/has left; it can't be changed/);
    expect((await call("pi", "DELETE", `/trucks/${id}`)).json().error).toMatch(/stays on record/);
    const open = await call("pi", "POST", "/trucks", shellTruck);
    expect((await call("pi", "DELETE", `/trucks/${open.json().id}`)).statusCode).toBe(204);
  });

  it("the boiler records the shell burned, held to no silo stock", async () => {
    const res = await call("pi", "POST", "/boiler", { date: "2026-07-22", shellKg: "7000", runningHours: "8" });
    expect(res.statusCode).toBe(201);
    expect((await lots()).boiler.map((b: { shellKg: string }) => b.shellKg)).toContain("7000");
    expect((await call("qfs", "POST", "/boiler", { date: "2026-07-22", shellKg: "1" })).statusCode).toBe(403);
  });

  it("a calibration dust truck closes on its own net, whatever the day-end weights hold", async () => {
    const res = await call("pi", "POST", "/trucks", { stream: "dust_voids", date: "2026-07-22", truckNo: "2085KA01", documentsChecked: true, tareKg: "10920", grossKg: "17610", buyer: "GI2E" });
    expect(res.json()).toMatchObject({ status: "closed", netKg: 6690 });
  });
});

describe("the production workbook, Phases 3 and 4", () => {
  const WB_BATCH = BATCH;
  // The factory's tabs are the Production Incharge's to upload (tabs.ts INTAKE_TABS).
  const pi = () => ({ id: piId, role: "production_incharge" as const });
  async function xlsx(tabs: Record<string, (string | number | Date | null)[][]>) {
    const wb = new ExcelJS.Workbook();
    for (const [title, rows] of Object.entries(tabs)) {
      const ws = wb.addWorksheet(title);
      for (const r of rows) ws.addRow(r);
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
  const preview = (buf: Buffer) => previewProductionWorkbook(pi(), SITE, buf, "t.xlsx");
  // A tab by its title, or by the older name this test's file still uses: those keep uploading.
  const tabOf = (p: Awaited<ReturnType<typeof preview>>, name: string) => p.sheets.find((s) => s.name === TABS.find((t) => t.title === name || t.aliases?.includes(name))!.title)!;
  const file = () => xlsx({
    Cooking: [["Cooking ID", "Batch Name", "Lot No", "Date", "Size A (24mm)", "Size B (22mm)", "Size E (18mm)", "Adjusted Quantity"], [null, WB_BATCH, "ANG26G20", "2026-07-25", 1000, 500, null, 100]],
    // A real Excel time cell: ExcelJS reads it as a date on 1899-12-30.
    "Cooker Log": [["Entry ID", "Lot No", "Date", "Cooker No", "Size", "Start", "Stop", "Temperature (°C)", "Pressure (bar)", "Silo Name", "Gate No", "Quantity (kg's)", "Bin No"],
      [null, "ANG26G20", "2026-07-25", "1", "A", new Date(Date.UTC(1899, 11, 30, 6, 25)), "07:00", 100, 2, "C3", 2, 1000, "ANA-01"],
      [null, "ANG26G20", "2026-07-25", "1", "B", "07:10", "07:40", 100, 2, "C3", 2, 500, "ANA-01"]],
    // An older file's QC-3 tab: read past, with a word on why.
    "Cooking Checks": [["Entry ID", "Lot No", "Date", "Size", "Remarks", "Result"], [null, "ANG26G20", "2026-07-25", "A", "", "OK"]],
    Cooling: [["Lot No", "Cooling Silo", "Date In", "Time In"], ["ANG26G20", "C3", "2026-07-25", "12:00"]],
    "Cooling Checks": [["Entry ID", "Lot No", "Date", "Time of the check", "Moisture (%)", "Temperature (°C)", "Result"], [null, "ANG26G20", "2026-07-26", "13:00", 9, 30, "OK"]],
    "Shelling Days": [["Day ID", "Lot No", "Date", "Input Quantity (Kg's)", "Wholes (kg's)", "Pieces (kg's)"], [null, "ANG26G20", "2026-07-26", 1500, 400, 10]],
    "Shell Samples": [["Entry ID", "Lot No", "Date", "Sampling point", "Sample (g)", "Brokens (g)", "Shell (g)"], [null, "ANG26G20", "2026-07-26", "Line 1", 1000, 5, 995]],
    Boiler: [["Reading ID", "DATE", "QTY Consumed (Kg's)", "Running Hours"], [null, "2026-07-26", 10, 8]],
    "19. Shell Dispatch Tracker": [["DATE", "TRUCK NO", "TARE WEIGHT", "GROSS WEIGHT", "Vendor", "Truck ID", "Documents Checked"], ["2026-07-26", "WB-1", 1000, 1010, "MTL", null, "Yes"]],
  });

  it("previews Phases 3–4 leaning on each other, and writes nothing", async () => {
    const p = await preview(await file());
    expect(p.sheets.flatMap((s) => s.errors)).toEqual([]);
    // Reported step by step, in the floor's order: the workbook's own.
    expect(p.sheets.map((s) => [s.name, s.created])).toEqual([
      ["6. Cooking Process", 1], ["7. Cooking Cycles Monitoring", 2], ["8. Cooling", 1], ["9. Cooling Checks", 1],
      ["10. Shelling Process", 1], ["15. Shell Waste Sample", 1], ["17. Boiler Consumption", 1], ["19. Shell Dispatch Tracker", 1],
    ]);
    expect(p.notices).toContainEqual(expect.stringMatching(/Sheet "Cooking Checks" — ignored: the cooking check \(QC-3\) is no longer done/));
    expect(await prisma.factoryLot.count({ where: { code: "ANG26G20" } })).toBe(0);
  });

  it("applies them: a real Excel time cell keeps its clock, and the Lot comes out Shelled", async () => {
    await commitProductionWorkbook(pi(), (await preview(await file())).token);
    const l = (await listLots(SITE, BATCH)).find((x) => x.code === "ANG26G20")!;
    expect(l).toMatchObject({ status: "shelled", totalKg: 1600, adjustedKg: 100, sizes: { A: 1000, B: 500 }, cookNotes: [], coolingSilo: "C3", coolingAt: "2026-07-25T12:00", coolingCheck: "ok" });
    expect(l.entries.find((e) => e.kind === "cooker_log")!.values).toMatchObject({ size: "A", start: "06:25", cookerNo: "1", siloName: "C3", gateNo: "2" });
  });

  it("the same file again creates nothing, and an export uploaded back changes nothing", async () => {
    const again = await preview(await file());
    expect(again.sheets.flatMap((s) => s.errors.map((e) => `${s.name} row ${e.row}: ${e.message}`))).toEqual([]);
    expect(again.totalCreated + again.totalChanged).toBe(0);
    const built = await downloadProductionWorkbook(SITE, {}, false);
    const p = await preview(Buffer.from(built.buffer as ArrayBuffer));
    expect(p.sheets.flatMap((s) => s.errors.map((e) => `${s.name} row ${e.row}: ${e.message}`))).toEqual([]);
    expect(p.totalCreated + p.totalChanged).toBe(0);
    expect(tabOf(p, "Cooking").unchanged).toBeGreaterThan(0);
    expect(tabOf(p, "19. Shell Dispatch Tracker").unchanged).toBeGreaterThan(0);
  });

  it("gives the screens' own refusals, row by row", async () => {
    const p = await preview(await xlsx({
      Cooking: [["Cooking ID", "Batch Name", "Lot No", "Date", "Size A (24mm)"], [null, WB_BATCH, "ANG26G21", "2026-07-27", 99_999_999]],
      "Shelling Days": [["Day ID", "Lot No", "Date", "Input Quantity (Kg's)", "Wholes (kg's)"], [null, "NOPE", "2026-07-27", 1, 1]],
      "19. Shell Dispatch Tracker": [["DATE", "TRUCK NO", "TARE WEIGHT"], ["2026-07-27", "T", 100]],
      // File 15's Category says the waste; one the app doesn't follow is refused with the words it does.
      "18. Waste Management Dispatch": [["DATE", "TRUCK NO", "Category"], ["2026-07-27", "T2", "Factory Waste"]],
      // A tab from before the files were followed says where its rows went now.
      Trucks: [["Truck ID", "Stream"], [null, "Shell"]],
    }));
    expect(tabOf(p, "Cooking").errors[0]!.message).toMatch(/can't be cooked from it/);
    expect(tabOf(p, "Shelling Days").errors[0]!.message).toMatch(/Lot NOPE doesn't exist/);
    expect(tabOf(p, "19. Shell Dispatch Tracker").errors[0]!.message).toMatch(/documents are checked" before weighing/);
    expect(tabOf(p, "18. Waste Management Dispatch").errors[0]!.message).toMatch(/"Factory Waste" isn't a waste the app follows. Category must be Calibration Dust, Cooking Waste Water, Shell Dust, Black Rejection/);
    expect(p.notices).toContainEqual(expect.stringMatching(/Sheet "Trucks" — ignored: trucks are now on two tabs/));
  });
});

describe("the client's cooker log (file 17) uploaded on the Cooking page, and its cooking report (file 6) out (9 Dec 2026)", () => {
  const HEAD = ["SL.NO", "DATE", "Week", "Month", "Cooker No", "Size Description", "Size (mm)", "Start Time", "End Time", "Total Time", "Set temperature (deg C)", "Set Pressure (bar)", "Lot No", "Bin No", "Silo Name", "Gate No", "Quantity (kg's)"];
  const day = new Date("2026-07-26T00:00:00Z");
  const line = (n: number, lot: string, bin: string, size: string, kg: number, pressure: number | null = 3) =>
    [n, day, 30, "Jul-26", n, size, 24, "06:00", "06:30", null, 108, pressure, lot, bin, size === "A" ? "A1" : "B1", 1, kg];
  async function file17(rows: unknown[][]) {
    const wb = new ExcelJS.Workbook();
    // The client's file: a Summary sheet first, then the Online sheet, then the sheet's own total under its lines.
    wb.addWorksheet("Summary").addRow(["Lot No", "ANG26G30"]);
    const ws = wb.addWorksheet("Online");
    for (const r of [HEAD, ...rows, [null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, 99_999]]) ws.addRow(r);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
  const pi = () => ({ id: piId, role: "production_incharge" as const });
  const rows = [line(1, "ANG26G30", "ANA-01", "A", 801), line(2, "ANG26G30", "ANA-01", "A", 802), line(3, "ANG26G30", "ANA-01", "B", 800, null), line(4, "ANG26G31", "ANA-77", "A", 800)];

  it("previews: a Lot new to the run starts from its Bin No and first date, another bin's Lot is left alone, and nothing is written", async () => {
    const p = await previewCookerLog(pi(), SITE, BATCH, await file17(rows), "17.xlsx");
    expect(p.errors).toEqual([]);
    expect(p).toMatchObject({ sheet: "Online", rows: 4, newLots: 1, newLoads: 3, unchangedLoads: 0, skippedLoads: 1 });
    expect(p.lots.find((l) => l.code === "ANG26G30")).toMatchObject({ outcome: "new", bin: "ANA-01", date: "2026-07-26", totalKg: 2403, sizes: { A: 1603, B: 800 } });
    expect(p.lots.find((l) => l.code === "ANG26G31")).toMatchObject({ outcome: "skipped" });
    // The sheet's missing pressure is the sheet's own: saved as it is, said as a warning, never refused.
    expect(p.warnings).toHaveLength(1);
    expect(p.notices).toContainEqual(expect.stringMatching(/read as the sheet's total/));
    expect(await lot("ANG26G30")).toBeUndefined();
  });

  it("applies: the Lot's kg are its loads added up, and the same file again adds nothing", async () => {
    const before = await silos();
    const p = await previewCookerLog(pi(), SITE, BATCH, await file17(rows), "17.xlsx");
    expect(await commitCookerLog(pi(), p.token)).toEqual({ newLots: 1, newLoads: 3 });
    expect(await lot("ANG26G30")).toMatchObject({ factoryBin: "ANA-01", date: "2026-07-26", totalKg: 2403, sizes: { A: 1603, B: 800 }, sizesFrom: "cooker_log", status: "cooking" });
    expect(await silos()).toBe(before - 2403);
    // The next day's file holds yesterday's lines too: only the new one goes in.
    const next = await previewCookerLog(pi(), SITE, BATCH, await file17([...rows, line(5, "ANG26G30", "ANA-01", "B", 805)]), "17.xlsx");
    expect(next).toMatchObject({ newLots: 0, newLoads: 1, unchangedLoads: 3 });
  });

  it("refuses loads the silos can't cover, Lot by Lot, with the kg it would take", async () => {
    const p = await previewCookerLog(pi(), SITE, BATCH, await file17([line(1, "ANG26G32", "ANA-01", "A", 99_000_000)]), "17.xlsx");
    expect(p.errors[0]!.message).toMatch(/Lot ANG26G32: its 1 new cooker load comes to 99,000,000 kg, but the run has only/);
    expect(p.lots[0]).toMatchObject({ outcome: "refused" });
  });

  it("the cooking report is the client's file 6: one row per Lot, its sizes its loads added up", async () => {
    const built = await downloadCookingReport(SITE, BATCH);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(built.buffer as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    const head = (ws.getRow(1).values as unknown[]).slice(1);
    expect(head).toEqual(["Date", "Week", "Month", "BIN No", "Lot No", "Size A++ (>25mm)", "Size A+ (25mm)", "Size A (24mm)", "Size AB (23mm)", "Size B (22mm)", "Size BC (21mm)", "Size C (20mm)", "Size D (19mm)", "Size E (18mm)", "Adjusted Quantity", "Total Qty", "No of Bags"]);
    const row = ws.getSheetValues().find((r) => Array.isArray(r) && r[5] === "ANG26G30") as unknown[];
    expect(row.slice(4, 6)).toEqual(["ANA-01", "ANG26G30"]);
    expect(row[8]).toBe(1603);
    expect(row[10]).toBe(800);
    expect(row[16]).toBe(2403);
  });
});
