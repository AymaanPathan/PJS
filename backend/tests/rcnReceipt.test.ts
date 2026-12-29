/**
 * Production Phase 1, step 1 (client's "Phase 1 — Batch & Intake" doc): a load is received from one bin of
 * its batch, gets an RR- ID, puts the batch In process, and — having no weight yet — moves no stock.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth/password.js";
import { createReceipt, setBranch, setStageFields } from "../src/services/receipts.js";

const prisma = new PrismaClient();
const app = buildApp();
const PW = "test-password-1";
const SITE = "RRT-FACTORY";
const GRN = "GRN Weight (kept separate from Gross/Net/Paid)";
const cookies: Record<string, string> = {};

async function cleanup() {
  await prisma.rcnPallet.deleteMany({ where: { rcnReceipt: { batch: { warehouse: SITE } } } });
  await prisma.rcnEmptyPalletStack.deleteMany({ where: { rcnReceipt: { batch: { warehouse: SITE } } } });
  await prisma.rcnMoistureCheck.deleteMany({ where: { rcnReceipt: { batch: { warehouse: SITE } } } });
  await prisma.qualityRequest.deleteMany({ where: { warehouse: SITE } });
  await prisma.rcnReceipt.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.dayEndWeight.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.productionBinTakeOut.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.productionBatch.deleteMany({ where: { warehouse: SITE } });
  await prisma.receipt.deleteMany({ where: { warehouse: SITE } });
  await prisma.bin.deleteMany({ where: { code: { startsWith: "RRT-" } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "rrt-" } } });
  await prisma.factoryBin.deleteMany({ where: { warehouse: SITE } });
  await prisma.warehouse.deleteMany({ where: { name: SITE } });
}

async function login(key: string, role: string) {
  await prisma.user.create({ data: { username: `rrt-${key}`, displayName: key, role, warehouse: SITE, passwordHash: hashPassword(PW) } });
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: `rrt-${key}`, password: PW } });
  cookies[key] = String(res.headers["set-cookie"]).split(";")[0]!;
}

async function lotInBin(bin: string, kg: string) {
  const r = await createReceipt(SITE, "2026-06-01");
  await setBranch(r.id, "n-qfs", "pass");
  await setStageFields(r.id, "n-bin", { "Bin Number": bin }, { bypassValidation: true });
  await setStageFields(r.id, "n-grn", { [GRN]: kg, PRICE: "470" }, { bypassValidation: true });
  await setBranch(r.id, "n-drying", "none");
  await setBranch(r.id, "n-xferdec", "production");
}

const call = (who: string, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as object | undefined, headers: { cookie: cookies[who]!, ...(payload ? { "content-type": "application/json" } : {}) } });

beforeAll(async () => {
  await cleanup();
  await prisma.warehouse.create({ data: { name: SITE, kind: "FACTORY", type: "CENTRAL", code: "RRT" } });
  // A pallet's production bin is picked from the factory's list (8 Dec 2026).
  await prisma.factoryBin.createMany({ data: [{ warehouse: SITE, code: "ANA-03B" }, { warehouse: SITE, code: "ANA-10" }] });
  for (const code of ["RRT-03B", "RRT-10", "RRT-11"]) await prisma.bin.create({ data: { code } });
  await lotInBin("RRT-03B", "2950400");
  await lotInBin("RRT-10", "878200");
  await lotInBin("RRT-11", "640000");
  await login("wi", "warehouse_incharge");
  await login("qfs", "qfs_officer");
  const batch = await call("wi", "POST", "/api/production/batches", { code: "RRT-ANA-03B", startDate: "2026-07-19", bins: ["RRT-03B", "RRT-10"] });
  expect(batch.statusCode).toBe(201);
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
  await app.close();
});

describe("RCN Receipt: a load arrives from one bin of the batch", () => {
  it("issues RR-<code>-<year>-0001, waits for moisture, and puts the batch In process", async () => {
    expect((await call("wi", "GET", "/api/production/batches/RRT-ANA-03B")).json().status).toBe("open");

    const res = await call("wi", "POST", "/api/production/rcn-receipts", { batchCode: "rrt-ana-03b", date: "2026-07-19", btmNo: " 108 ", binCode: "rrt-03b" });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ id: "RR-RRT-2026-0001", batchCode: expect.stringMatching(/^PR-RRT-2026-\d{3}$/), date: "2026-07-19", btmNo: "108", binCode: "RRT-03B", status: "waiting_for_weighing", quality: "not_asked", qualityRequest: null, createdBy: "wi" });

    const batch = (await call("wi", "GET", "/api/production/batches/RRT-ANA-03B")).json();
    expect(batch.status).toBe("in_process");
    expect(batch.history[0].text).toBe("First RCN Receipt, BTM 108 from RRT-03B: batch In process");
  });

  it("moves no stock: with no weight recorded yet, the bins hold what they held", async () => {
    const batch = (await call("wi", "GET", "/api/production/batches/RRT-ANA-03B")).json();
    expect(batch.bins.map((b: { binCode: string; currentKg: number }) => [b.binCode, b.currentKg])).toEqual([["RRT-03B", 2_950_400], ["RRT-10", 878_200]]);
  });

  it("accepts the same BTM from the same bin again (the doc makes that a warning, not a refusal)", async () => {
    const res = await call("wi", "POST", "/api/production/rcn-receipts", { batchCode: "RRT-ANA-03B", date: "2026-07-20", btmNo: "108", binCode: "RRT-03B" });
    expect(res.statusCode).toBe(201);
    expect(res.json().id).toBe("RR-RRT-2026-0002");
  });

  it("refuses a bin outside the batch, an unknown batch, and missing fields — and says why", async () => {
    const ok = { batchCode: "RRT-ANA-03B", date: "2026-07-21", btmNo: "110", binCode: "RRT-10" };
    const cases: [object, RegExp][] = [
      [{ ...ok, binCode: "RRT-11" }, /RRT-11 is not in production run PR-RRT-2026-\d{3} \(RRT-ANA-03B\)/],
      [{ ...ok, batchCode: "RRT-NOPE" }, /Production run RRT-NOPE doesn't exist/],
      // No run named: the bin finds it (the production workbook never names one) — unless the bin is in no run.
      [{ ...ok, batchCode: "", binCode: "RRT-11" }, /RRT-11 isn't in any production run .* Start a production run with it first/],
      [{ ...ok, date: "21/07/2026" }, /date is required/],
      [{ ...ok, btmNo: " " }, /BTM number/],
      [{ ...ok, btmNo: "11 0" }, /Letters, numbers/],
      [{ ...ok, binCode: "" }, /warehouse bin/],
    ];
    for (const [body, message] of cases) {
      const res = await call("wi", "POST", "/api/production/rcn-receipts", body);
      expect(res.statusCode, JSON.stringify(body)).toBe(422);
      expect(res.json().error).toMatch(message);
    }
    expect(await prisma.rcnReceipt.count({ where: { batch: { name: "RRT-ANA-03B" } } })).toBe(2);
  });

  it("lists the batch's receipts, newest first", async () => {
    const res = await call("wi", "GET", "/api/production/rcn-receipts?batch=RRT-ANA-03B");
    expect(res.json().map((r: { id: string }) => r.id)).toEqual(["RR-RRT-2026-0002", "RR-RRT-2026-0001"]);
  });

  it("is read-only to a QFS Officer: they can see loads, not create them", async () => {
    expect((await call("qfs", "GET", "/api/production/rcn-receipts")).statusCode).toBe(200);
    expect((await call("qfs", "POST", "/api/production/rcn-receipts", { batchCode: "RRT-ANA-03B", date: "2026-07-21", btmNo: "111", binCode: "RRT-10" })).statusCode).toBe(403);
  });

  // User, 2 Dec 2026: a load can't be dated in the future; its date decides which day-end weights its pallets belong to.
  it("refuses a load dated in the future, whoever sends it", async () => {
    const future = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    const res = await call("wi", "POST", "/api/production/rcn-receipts", { batchCode: "RRT-ANA-03B", date: future, btmNo: "199", binCode: "RRT-03B" });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe("A load can't be dated in the future.");
  });
});

// User, 30 Nov 2026: three teams work on a load side by side, none waiting for another. The warehouse records the load
// and asks the QFS Officer for its quality; the QFS Officer checks it; the Warehouse Incharge approves; production weighs
// it whatever the quality says, and its final weight puts it in the silos (1 Dec 2026: no acceptance after).
describe("Quality check (Phase 1, step 2): the warehouse asks, the QFS Officer checks, the Warehouse Incharge approves", () => {
  // The client's "2. Input RCN Quality report", BTM 1001: KOR (lbs) 42.76924 in their file.
  const btm1001 = { moisture: "9.8", nutCount: "180", sampleG: "1000", gkG: "230", spotG: "12", immatureG: "13", oilG: "5", rejectionG: "32", voidsG: "25", shellG: "664", fruitWasteG: "19" };
  const load = async (id: string) =>
    (await call("wi", "GET", "/api/production/rcn-receipts?batch=RRT-ANA-03B")).json().find((r: { id: string }) => r.id === id);
  const ask = (id: string, who = "wi") => call(who, "POST", "/api/quality-requests", { kind: "production_intake", scope: { kind: "load", loadId: id } });

  it("isn't the QFS Officer's until the Warehouse Incharge asks; asking twice is the same ask", async () => {
    const early = await call("qfs", "POST", "/api/production/rcn-receipts/RR-RRT-2026-0001/moisture-checks", { ...btm1001, decision: "ok" });
    expect(early.statusCode).toBe(422);
    expect(early.json().error).toMatch(/hasn't asked for a quality check/);
    expect((await call("qfs", "GET", `/api/quality-checks?warehouse=${SITE}`)).json().items.some((i: { key: string }) => i.key === "load-RR-RRT-2026-0001")).toBe(false);

    // Only the warehouse asks.
    expect((await ask("RR-RRT-2026-0001", "qfs")).statusCode).toBe(403);
    const first = await ask("RR-RRT-2026-0001");
    expect(first.statusCode).toBe(200);
    expect((await ask("RR-RRT-2026-0001")).json().id).toBe(first.json().id);
    expect(await load("RR-RRT-2026-0001")).toMatchObject({ quality: "asked", status: "waiting_for_weighing", qualityRequest: { id: first.json().id, askedBy: "wi" } });

    // It is on the QFS Officer's Quality checks page at once, asked by the Incharge, to fill there.
    const item = (await call("qfs", "GET", `/api/quality-checks?warehouse=${SITE}`)).json().items.find((i: { key: string }) => i.key === "load-RR-RRT-2026-0001");
    expect(item).toMatchObject({ section: "production_intake", state: "to_do", live: { by: "wi" }, link: { kind: "load", loadId: "RR-RRT-2026-0001" } });
  });

  it("the QFS Officer's check waits for the Warehouse Incharge; the Incharge doesn't take it, and the QFS Officer doesn't approve it", async () => {
    const res = await call("qfs", "POST", "/api/production/rcn-receipts/RR-RRT-2026-0001/moisture-checks", { ...btm1001, decision: "ok" });
    expect(res.statusCode).toBe(201);
    const check = res.json().moistureChecks[0];
    // The quality waits; the kg don't: weighing is still open (no team waits for another).
    expect(res.json()).toMatchObject({ quality: "pending_approval", status: "waiting_for_weighing" });
    expect(check).toMatchObject({ status: "submitted", moisture: "9.8", grams: { gkG: "230", shellG: "664" }, submittedBy: "qfs" });
    expect(check.kor).toBeCloseTo(42.76924, 8);

    expect((await call("wi", "POST", "/api/production/rcn-receipts/RR-RRT-2026-0001/moisture-checks", { ...btm1001, decision: "ok" })).statusCode).toBe(403);
    const second = await call("qfs", "POST", "/api/production/rcn-receipts/RR-RRT-2026-0001/moisture-checks", { ...btm1001, decision: "ok" });
    expect(second.json().error).toMatch(/already waiting for approval/);
    expect((await call("qfs", "POST", `/api/production/moisture-checks/${check.id}/approve`)).statusCode).toBe(403);

    const approved = await call("wi", "POST", `/api/production/moisture-checks/${check.id}/approve`);
    expect(approved.statusCode).toBe(200);
    // Approving answers the ask: the load leaves the QFS Officer's list.
    expect(approved.json()).toMatchObject({ quality: "ok", qualityRequest: null, moistureChecks: [{ status: "approved", reviewedBy: "wi" }] });
    expect((await call("qfs", "POST", "/api/production/rcn-receipts/RR-RRT-2026-0001/moisture-checks", { ...btm1001, decision: "ok" })).json().error).toMatch(/hasn't asked/);
  });

  it("a rejected check needs a reason and stays the QFS Officer's to take again; a failed one can be asked for again", async () => {
    const id = "RR-RRT-2026-0002";
    await ask(id);
    const sub = (await call("qfs", "POST", `/api/production/rcn-receipts/${id}/moisture-checks`, { moisture: "12.5", nutCount: "176", decision: "hold" })).json();
    const checkId = sub.moistureChecks[0].id;
    expect((await call("wi", "POST", `/api/production/moisture-checks/${checkId}/reject`, { reason: " " })).statusCode).toBe(422);
    const rejected = await call("wi", "POST", `/api/production/moisture-checks/${checkId}/reject`, { reason: "Wrong BTM" });
    expect(rejected.json()).toMatchObject({ quality: "asked", moistureChecks: [{ status: "rejected", rejectReason: "Wrong BTM" }] });
    const item = (await call("qfs", "GET", `/api/quality-checks?warehouse=${SITE}`)).json().items.find((i: { key: string }) => i.key === `load-${id}`);
    expect(item).toMatchObject({ state: "rejected", note: "Wrong BTM" });

    const held = (await call("qfs", "POST", `/api/production/rcn-receipts/${id}/moisture-checks`, { moisture: "12.5", nutCount: "176", decision: "hold" })).json();
    expect((await call("wi", "POST", `/api/production/moisture-checks/${held.moistureChecks[1].id}/approve`)).json()).toMatchObject({ quality: "on_hold", qualityRequest: null });

    // Failed: asked again once it has dried.
    expect((await ask(id)).statusCode).toBe(200);
    expect((await load(id)).quality).toBe("asked");
  });

  it("the Warehouse Incharge can take the ask back", async () => {
    const r = (await call("wi", "POST", "/api/production/rcn-receipts", { batchCode: "RRT-ANA-03B", date: "2026-07-22", btmNo: "112", binCode: "RRT-10" })).json();
    const asked = (await ask(r.id)).json();
    expect((await call("wi", "POST", `/api/quality-requests/${asked.id}/cancel`)).statusCode).toBe(200);
    expect(await load(r.id)).toMatchObject({ quality: "not_asked", qualityRequest: null });
  });

  it("keeps the warehouse's issue of the load, works out its net, and refuses only what can't be right", async () => {
    const r = (await call("wi", "POST", "/api/production/rcn-receipts", { batchCode: "RRT-ANA-03B", date: "2026-07-22", btmNo: "114", binCode: "RRT-10" })).json();
    expect(r.issue).toBeNull();
    // The client's transfer-to-production report, first row (BTM 1001).
    const row = { rcnType: "Dry RCN", binStatus: "Running", dryBin: "ANA-01", bagsInStock: "644", bags: "644", avgBagKg: "0.69", pallets: "25", avgPalletKg: "71.32", grossKg: "48375" };
    const saved = await call("wi", "PUT", `/api/production/rcn-receipts/${r.id}/issue`, row);
    expect(saved.statusCode).toBe(200);
    expect(saved.json().issue).toMatchObject({ ...row, remarks: "", bagsKg: 444.36, palletKg: 1783, netKg: 47930.64, savedBy: "wi" });
    // Saved again to correct it; a possible but unusual value is kept.
    expect((await call("wi", "PUT", `/api/production/rcn-receipts/${r.id}/issue`, { ...row, avgBagKg: "1", remarks: "Direct Issue from Bin due to Low moisture" })).statusCode).toBe(200);
    expect((await load(r.id)).issue).toMatchObject({ avgBagKg: "1", remarks: "Direct Issue from Bin due to Low moisture" });
    // 7 Dec 2026: a worked-out figure typed over wins, and the net comes off the typed bags weight; cleared, it is worked out again.
    const typed = await call("wi", "PUT", `/api/production/rcn-receipts/${r.id}/issue`, { ...row, bagsKgTyped: "450", palletKgTyped: "1800" });
    expect(typed.json().issue).toMatchObject({ bagsKg: 450, palletKg: 1800, netKg: 47925 });
    expect((await call("wi", "PUT", `/api/production/rcn-receipts/${r.id}/issue`, { ...row, netKgTyped: "47900" })).json().issue).toMatchObject({ bagsKg: 444.36, netKg: 47900 });
    // Every field is required but the remarks; an undried load has no dry bin.
    expect((await call("wi", "PUT", `/api/production/rcn-receipts/${r.id}/issue`, { ...row, rcnType: "Undried RCN", dryBin: "" })).statusCode).toBe(200);
    for (const body of [{ ...row, grossKg: "abc" }, { ...row, rcnType: "Wet" }, { ...row, bags: "" }, { ...row, bags: "644.5" }, { ...row, pallets: "" }, { ...row, avgPalletKg: "" }, { ...row, bagsInStock: "" }, { ...row, dryBin: "" }]) {
      expect((await call("wi", "PUT", `/api/production/rcn-receipts/${r.id}/issue`, body)).statusCode, JSON.stringify(body)).toBe(422);
    }
    expect((await call("qfs", "PUT", `/api/production/rcn-receipts/${r.id}/issue`, row)).statusCode).toBe(403);
  });

  // 29 Dec 2026, user: the warehouse doesn't know the gross or net, so its form sends neither.
  it("saves an issue with no gross weight: the Bin gives up nothing until production's weighing says how much", async () => {
    const binKg = async () => (await call("wi", "GET", "/api/production/batches/RRT-ANA-03B")).json().bins.find((b: { binCode: string }) => b.binCode === "RRT-10").currentKg as number;
    const r = (await call("wi", "POST", "/api/production/rcn-receipts", { batchCode: "RRT-ANA-03B", date: "2026-07-21", btmNo: "116", binCode: "RRT-10" })).json();
    const before = await binKg();
    const saved = await call("wi", "PUT", `/api/production/rcn-receipts/${r.id}/issue`, { rcnType: "Dry RCN", binStatus: "Running", dryBin: "ANA-01", bagsInStock: "644", bags: "644", avgBagKg: "0.69", pallets: "25", avgPalletKg: "71.32" });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().issue).toMatchObject({ grossKg: "", bagsKg: 444.36, netKg: null });
    expect(await binKg()).toBe(before);
  });

  // 14 Dec 2026, client: "the stock will reduce once the RCN transfer to Production. It considered once the BTM issued."
  it("takes the load out of its Bin at the issue's net the moment the BTM is issued, and the Dashboard lists the balance after it", async () => {
    const binKg = async () => (await call("wi", "GET", "/api/production/batches/RRT-ANA-03B")).json().bins.find((b: { binCode: string }) => b.binCode === "RRT-10").currentKg as number;
    const r = (await call("wi", "POST", "/api/production/rcn-receipts", { batchCode: "RRT-ANA-03B", date: "2026-07-23", btmNo: "115", binCode: "RRT-10" })).json();
    const before = await binKg();
    const row = { rcnType: "Dry RCN", binStatus: "Running", dryBin: "ANA-01", bagsInStock: "644", bags: "644", avgBagKg: "0.69", pallets: "25", avgPalletKg: "71.32", grossKg: "48375" };
    expect((await call("wi", "PUT", `/api/production/rcn-receipts/${r.id}/issue`, row)).statusCode).toBe(200);
    // No weighing by production yet: the issue alone takes its net (47,930.64 kg) out.
    expect(await binKg()).toBeCloseTo(before - 47930.64, 2);

    const view = (await call("wi", "GET", `/api/rcn-closing-stock?warehouse=${encodeURIComponent(SITE)}`)).json();
    expect(view.warehouses).toEqual([SITE]);
    const mine = view.issues.find((i: { loadId: string }) => i.loadId === r.id);
    expect(mine).toMatchObject({ warehouse: SITE, binCode: "RRT-10", date: "2026-07-23", issuedKg: 47930.64, btmNo: "115" });
    // Issued last of all, so what is left after it is what the warehouse holds now.
    expect(view.issues[0].loadId).toBe(r.id);
    expect(mine.balanceAfterKg).toBeCloseTo(view.totalKg, 2);
    expect(view.bins.find((b: { binCode: string }) => b.binCode === "RRT-10").kg).toBeCloseTo(before - 47930.64, 2);
    // Another warehouse's stock is not this Incharge's to read.
    expect((await call("wi", "GET", "/api/rcn-closing-stock?warehouse=SOMEWHERE-ELSE")).statusCode).toBeGreaterThanOrEqual(403);
  });

  // 8 Dec 2026, user: QFS no longer checks the load at issue. Its one quality check is at intake.
  it("asks QFS for no check at issue, and the QFS Officer can't send one", async () => {
    const r = (await call("wi", "POST", "/api/production/rcn-receipts", { batchCode: "RRT-ANA-03B", date: "2026-07-22", btmNo: "115", binCode: "RRT-10" })).json();
    const row = { rcnType: "Dry RCN", binStatus: "Running", dryBin: "ANA-01", bagsInStock: "644", bags: "644", avgBagKg: "0.69", pallets: "25", avgPalletKg: "71.32", grossKg: "48375" };
    expect((await call("wi", "PUT", `/api/production/rcn-receipts/${r.id}/issue`, row)).statusCode).toBe(200);
    const asked = await call("wi", "POST", "/api/quality-requests", { kind: "production_issue", scope: { kind: "load", loadId: r.id } });
    expect(asked.statusCode).toBe(422);
    expect((await call("qfs", "POST", `/api/production/rcn-receipts/${r.id}/moisture-checks`, { ...btm1001, point: "issue", decision: "ok" })).statusCode).toBe(422);
    expect(await load(r.id)).toMatchObject({ issueQuality: "not_asked", quality: "not_asked" });
    expect(JSON.stringify((await call("qfs", "GET", "/api/quality-checks")).json())).not.toContain(`load-issue-${r.id}`);
  });

  it("refuses only what can't be right; a possible value outside the usual range is saved", async () => {
    const r = (await call("wi", "POST", "/api/production/rcn-receipts", { batchCode: "RRT-ANA-03B", date: "2026-07-23", btmNo: "113", binCode: "RRT-10" })).json();
    await ask(r.id);
    for (const [body, message] of [
      [{ ...btm1001, moisture: "101", decision: "ok" }, /Moisture is above 100 %/],
      [{ ...btm1001, moisture: "-1", decision: "ok" }, /can't be negative/],
      [{ ...btm1001, shellG: "1200", decision: "ok" }, /Shell is above 1,000 g/],
      [{ ...btm1001, nutCount: "180.5", decision: "ok" }, /whole number/],
      [{ ...btm1001, decision: "maybe" }, /OK or Fail/],
    ] as const) {
      const res = await call("qfs", "POST", `/api/production/rcn-receipts/${r.id}/moisture-checks`, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(422);
      expect(res.json().error).toMatch(message);
    }
    // 21 % was refused before; it is possible, so it saves (the form warns).
    const wet = await call("qfs", "POST", `/api/production/rcn-receipts/${r.id}/moisture-checks`, { ...btm1001, moisture: "21", decision: "hold" });
    expect(wet.statusCode).toBe(201);
  });

  it("writes each step to the batch history, with who did it", async () => {
    const texts = (await call("wi", "GET", "/api/production/batches/RRT-ANA-03B")).json().history.map((h: { text: string; actor: string }) => `${h.text} · ${h.actor}`);
    expect(texts).toEqual(expect.arrayContaining([
      "BTM 108 moisture 9.8 %, OK: submitted for approval · qfs",
      "BTM 108 moisture check approved · wi",
      "BTM 108 moisture check rejected: Wrong BTM · wi",
      "BTM 108 moisture 12.5 %, Fail · hold for re-check: submitted for approval · qfs",
    ]));
  });
});

describe("Weighing (Phase 1, steps 3–4): production's", () => {
  // The first pallets of BTM 130 in the client's tally sheet (BIN-10 → ANA-10), and its empty-pallet weighings.
  const id = "RR-RRT-2026-0001";
  const pallet = (grossKg: string, bags: string, factoryBin = "ana-10", bagsKg = String(Math.round(Number(bags) * 65) / 100)) => ({ grossKg, bags, bagsKg, factoryBin });
  const receipt = async () =>
    (await call("pi", "GET", "/api/production/rcn-receipts?batch=RRT-ANA-03B")).json().find((r: { id: string }) => r.id === id);

  beforeAll(async () => {
    await login("pi", "production_incharge");
    await login("fm", "factory_manager");
    await login("admin", "admin");
  });

  it("is production's alone: not the warehouse's, the QFS Officer's or the Factory Manager's", async () => {
    for (const who of ["wi", "qfs", "fm"]) expect((await call(who, "POST", `/api/production/rcn-receipts/${id}/pallets`, pallet("2308.9", "30"))).statusCode, who).toBe(403);
    expect((await call("wi", "PUT", `/api/production/batches/RRT-ANA-03B/day-ends`, { date: "2026-07-19", factoryBin: "ANA-10", emptyPallets: [{ weightKg: "300" }] })).statusCode).toBe(403);
  });

  // 8 Dec 2026, user: a pallet's production bin comes from the factory's list; a new one is added to it, never twice.
  it("picks a pallet's production bin from the list, and adds a new bin only once", async () => {
    const bins = async () => (await call("pi", "GET", "/api/production/factory-bins")).json();
    expect(await bins()).toEqual(["ANA-03B", "ANA-10"]);
    // A bin not in the list can't be weighed into from the screen.
    const unlisted = await call("pi", "POST", `/api/production/rcn-receipts/${id}/pallets`, pallet("2308.9", "30", "ANA-77"));
    expect(unlisted.statusCode).toBe(422);
    expect(unlisted.json().error).toMatch(/ANA-77 isn't in the list/);
    // Added once; the same bin again, or another spelling of it, is refused.
    const added = await call("pi", "POST", "/api/production/factory-bins", { code: " ana-12 " });
    expect(added.statusCode).toBe(201);
    expect(added.json()).toEqual(["ANA-03B", "ANA-10", "ANA-12"]);
    expect((await call("pi", "POST", "/api/production/factory-bins", { code: "ANA-12" })).json().error).toMatch(/ANA-12 is already in the list/);
    expect((await call("pi", "POST", "/api/production/factory-bins", { code: "ANA-3B" })).json().error).toMatch(/ANA-3B is the same bin as ANA-03B/);
    // The warehouse team doesn't add production bins.
    expect((await call("wi", "POST", "/api/production/factory-bins", { code: "ANA-13" })).statusCode).toBe(403);
  });

  it("doesn't wait for the quality: a load the QFS Officer is still asked about is weighed", async () => {
    const asked = (await call("pi", "GET", "/api/production/rcn-receipts?batch=RRT-ANA-03B")).json().find((r: { quality: string }) => r.quality === "asked");
    const res = await call("pi", "POST", `/api/production/rcn-receipts/${asked.id}/pallets`, pallet("2308.9", "30"));
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ status: "weighing", quality: "asked", pallets: [{ grossKg: "2308.9", factoryBin: "ANA-10" }] });
  });

  it("adds pallets in order, keeps them as typed, and the load is Weighing in progress", async () => {
    for (const [g, b] of [["2308.9", "30"], ["2270.3", "31"], ["964.8", "12"]]) {
      expect((await call("pi", "POST", `/api/production/rcn-receipts/${id}/pallets`, pallet(g!, b!))).statusCode).toBe(201);
    }
    const r = await receipt();
    expect(r.status).toBe("weighing");
    expect(r.pallets.map((p: { no: number; grossKg: string; bags: string; factoryBin: string }) => [p.no, p.grossKg, p.bags, p.factoryBin])).toEqual([
      [1, "2308.9", "30", "ANA-10"],
      [2, "2270.3", "31", "ANA-10"],
      [3, "964.8", "12", "ANA-10"],
    ]);
    expect(r.finalWeight).toBeNull();

    for (const [body, message] of [
      [pallet("2300", "30.5"), /whole number/],
      [pallet("-2300", "30"), /can't be negative/],
      [pallet("23o0", "30"), /must be a number/],
      [pallet("2300", "30", " "), /production bin/],
      [pallet("2300", "30", "ANA 10"), /Letters, numbers/],
    ] as const) {
      const bad = await call("pi", "POST", `/api/production/rcn-receipts/${id}/pallets`, body);
      expect(bad.statusCode, JSON.stringify(body)).toBe(422);
      expect(bad.json().error).toMatch(message);
    }
  });

  it("corrects and removes a pallet until the final weight is saved; the others renumber", async () => {
    const [, second, third] = (await receipt()).pallets;
    expect((await call("pi", "PUT", `/api/production/rcn-pallets/${second.id}`, pallet("2270.3", "31", "ana-03b"))).json().pallets[1].factoryBin).toBe("ANA-03B");
    // An unusual weight (here 9,999 kg on 1 bag) only warns on the form: it saves.
    expect((await call("pi", "POST", `/api/production/rcn-receipts/${id}/pallets`, pallet("9999", "1"))).statusCode).toBe(201);
    const typo = (await receipt()).pallets[3];
    const after = (await call("pi", "DELETE", `/api/production/rcn-pallets/${typo.id}`)).json();
    expect(after.pallets.map((p: { id: number; no: number }) => [p.id, p.no])).toEqual([[expect.any(Number), 1], [second.id, 2], [third.id, 3]]);
  });

  // 1 Dec 2026: the empty pallets, dust and voids are the production bin's, weighed once at day end (meeting, 18 Nov 2026).
  it("needs the day's empty pallets' weight; saving the day-end weights takes the load's net into its production bin, and they can't be changed once saved", async () => {
    const day = (body: object) => call("pi", "PUT", `/api/production/batches/RRT-ANA-03B/day-ends`, { date: "2026-07-19", factoryBin: "ANA-10", ...body });
    const missing = await day({ emptyPallets: [], dustKg: "925.7" });
    expect(missing.statusCode).toBe(422);
    expect(missing.json().error).toMatch(/empty pallets' weight/);
    expect((await day({ emptyPallets: [{ weightKg: "300" }], dustKg: "-1" })).json().error).toMatch(/Dust can't be negative/);
    expect((await day({ factoryBin: "ANA-99", emptyPallets: [{ weightKg: "300" }] })).json().error).toMatch(/No pallet went into production bin ANA-99 on 2026-07-19/);

    // Pallets 1 and 3 went into ANA-10, pallet 2 into ANA-03B (corrected above): the load waits for both bins' day-ends.
    const saved = await day({ emptyPallets: [{ weightKg: "374.3", count: "" }, { weightKg: "", count: "" }], dustKg: "925.7", voidsKg: "" });
    expect(saved.statusCode, saved.body).toBe(200);
    const group = saved.json().dayEnds.find((g: { date: string; factoryBin: string }) => g.date === "2026-07-19" && g.factoryBin === "ANA-10");
    expect(group.record).toMatchObject({ emptyPallets: [{ weightKg: "374.3", count: "" }], dustKg: "925.7", voidsKg: "", savedBy: "pi" });
    expect(await receipt()).toMatchObject({ status: "weighing", weighing: { closed: false, waitingFor: [{ date: "2026-07-19", factoryBin: "ANA-03B" }] } });

    const other = await day({ factoryBin: "ana-03b", emptyPallets: [{ weightKg: "211.2", count: "3" }] });
    expect(other.statusCode, other.body).toBe(200);
    // ANA-10: 2308.9 + 964.8 − 42 bags × 0.65 − 374.3 = 2,872.1 in, − 925.7 dust = 1,946.4. ANA-03B: 2270.3 − 20.15 − 211.2 = 2,038.95.
    const bins = other.json().bins;
    expect(bins.find((b: { factoryBin: string }) => b.factoryBin === "ANA-10")).toMatchObject({ inKg: 2872.1, dustKg: 925.7, balanceKg: 1946.4 });
    expect(bins.find((b: { factoryBin: string }) => b.factoryBin === "ANA-03B")).toMatchObject({ inKg: 2038.95, balanceKg: 2038.95 });
    // The load's net, both bins together: 5544 − 47.45 bags − 585.5 empty pallets = 4,911.05, as the tally sheet's own sum.
    expect(await receipt()).toMatchObject({ status: "calibrated", finalWeight: null, weighing: { closed: true, source: "day_end", palletKg: 585.5, netKg: 4911.05 } });

    // Saved once: nobody changes them after (user, 4 Dec 2026).
    const resaved = await day({ emptyPallets: [{ weightKg: "1" }], dustKg: "1", voidsKg: "" });
    expect(resaved.statusCode).toBe(422);
    expect(resaved.json().error).toMatch(/ANA-10 on 2026-07-19 are already saved\. They can't be changed/);
    // No per-load final weight on screen any more.
    expect((await call("pi", "POST", `/api/production/rcn-receipts/${id}/final-weight`, { emptyPallets: [{ weightKg: "300" }] })).statusCode).toBe(404);
  });

  it("writes the day-end weights to the run's history, for the production team", async () => {
    const texts = (await call("pi", "GET", "/api/production/batches/RRT-ANA-03B")).json().history.map((h: { text: string; actor: string }) => `${h.text} · ${h.actor}`);
    expect(texts).toContain("Day-end weights of production bin ANA-10 on 2026-07-19: empty pallets 374.3 kg, dust 925.7 kg · pi");
    expect(texts).toContain("Day-end weights of production bin ANA-03B on 2026-07-19: empty pallets 211.2 kg · pi");
    expect(texts.some((t: string) => /accepted by production/.test(t))).toBe(false);
  });
});

// Lokesh, 16 Nov 2026: once the load is confirmed, "stock of RCN should be debited from warehouse stock". User, 1 Dec 2026:
// no acceptance step ("we don't need this"), so the saved final weight is that confirmation. The quality never holds it back.
describe("The day-end weights take the load out of its warehouse bin", () => {
  const id = "RR-RRT-2026-0001"; // weighed above: net 4,911.05 kg from RRT-03B, 3,985.35 kg to the silos
  const bin = async () => (await call("pi", "GET", "/api/production/batches/RRT-ANA-03B")).json().bins.find((b: { binCode: string }) => b.binCode === "RRT-03B");
  const load = async (who = "pi", loadId = id) => (await call(who, "GET", "/api/production/rcn-receipts?batch=RRT-ANA-03B")).json().find((r: { id: string }) => r.id === loadId);

  it("has no accept step left: the old route is gone, and production still can't record a load", async () => {
    expect((await call("pi", "POST", `/api/production/rcn-receipts/${id}/accept`)).statusCode).toBe(404);
    for (const who of ["wi", "qfs", "fm"]) expect((await call(who, "PUT", `/api/production/batches/RRT-ANA-03B/day-ends`, { date: "2026-07-19", factoryBin: "ANA-10", emptyPallets: [{ weightKg: "300" }] })).statusCode, who).toBe(403);
    expect((await call("pi", "POST", "/api/production/rcn-receipts", { batchCode: "RRT-ANA-03B", date: "2026-07-20", btmNo: "200", binCode: "RRT-03B" })).statusCode).toBe(403);
    expect((await call("pi", "POST", "/api/production/batches", { startDate: "2026-07-19", bins: ["RRT-11"] })).statusCode).toBe(403);
  });

  // The Approvals page and its sidebar badge: each step goes up to the role above it. A weighed load waits for nobody.
  it("puts a QFS check in the warehouse's queue, and no weighed load in production's", async () => {
    const queue = async (who: string) => {
      const res = await call(who, "GET", "/api/production/approvals");
      expect(res.statusCode, `${who}: ${res.body}`).toBe(200);
      return res.json() as { kind: string; id: string | number; loadId: string | null }[];
    };
    const asked = (await call("pi", "GET", "/api/production/rcn-receipts?batch=RRT-ANA-03B")).json().find((r: { quality: string }) => r.quality === "asked");
    expect((await call("qfs", "POST", `/api/production/rcn-receipts/${asked.id}/moisture-checks`, { moisture: "9", nutCount: "180", decision: "ok" })).statusCode).toBe(201);

    const production = await queue("pi");
    expect(production.some((a) => a.loadId === id)).toBe(false);
    expect(production.some((a) => a.kind === "moisture_check")).toBe(false);
    const warehouse = await queue("wi");
    const check = warehouse.find((a) => a.kind === "moisture_check" && a.loadId === asked.id)!;
    expect(check).toBeTruthy();
    expect(await queue("fm")).toEqual([]);
    expect((await call("qfs", "GET", "/api/production/approvals")).statusCode).toBe(403);

    // Deciding it takes it off the queue: the queue is read off the records, never kept beside them.
    expect((await call("wi", "POST", `/api/production/moisture-checks/${check.id}/approve`)).statusCode).toBe(200);
    expect((await queue("wi")).some((a) => a.kind === "moisture_check" && a.id === check.id)).toBe(false);
  });

  it("has taken the net out of the source bin since the day-end weights were saved, and the load is Calibrated", async () => {
    expect((await load()).status).toBe("calibrated");
    // Exactly the net the load's own page shows: gross − bags − pallets, before the factory's dust and voids.
    expect(await bin()).toMatchObject({ currentKg: 2_945_488.95, issuedKg: 4911.05 });
    // The warehouse's own Bin page reads the same stock.
    const warehouseView = (await call("wi", "GET", `/api/bins/RRT-03B?warehouse=${encodeURIComponent(SITE)}`)).json();
    expect(warehouseView).toMatchObject({ kg: 2_945_488.95, issuedKg: 4911.05 });
    expect(warehouseView.history[0]).toMatchObject({ kind: "production", kg: -4911.05, ref: id });
  });

  // 25 Nov 2026 (team): production can't take a load bigger than its Bin's stock, not even by a kilo. Here RRT-03B is
  // brought down to 3,400 kg before this load (sun drying took the rest out of it); the drying is then undone.
  it("refuses a weighing that takes more than the Bin holds, naming the load, the Bin and both weights, but lets it be corrected down", async () => {
    const drying = await prisma.dryingBatch.create({
      data: { sn: 99001, source: "entered", warehouseSite: SITE, sourceBinNo: "RRT-03B", issuedNetWeightKg: 2_947_000, status: "IN DRYING", dryingDate: new Date("2026-07-20") },
    });
    const [first] = (await load()).pallets;
    try {
      // The load's own 4,911.05 kg are already out of it: 3,400 − 4,911.05.
      expect(await bin()).toMatchObject({ currentKg: -1511.05 });
      // One more pallet of 100 kg and 1 bag (0.65 kg): 4,911.05 + 99.35.
      const more = await call("pi", "POST", `/api/production/rcn-receipts/${id}/pallets`, { grossKg: "100", bags: "1", bagsKg: "0.65", factoryBin: "ANA-10" });
      expect(more.statusCode).toBe(422);
      expect(more.json().error).toMatch(/^Not enough RCN in warehouse bin RRT-03B: 5,010\.4 kg needed, 3,400 kg available\./);
      expect((await load()).pallets).toHaveLength(3);
      // Less out of the Bin is never refused, so a Bin already below zero can still be put right.
      expect((await call("pi", "PUT", `/api/production/rcn-pallets/${first.id}`, { grossKg: "2208.9", bags: "30", bagsKg: "19.5", factoryBin: first.factoryBin })).statusCode).toBe(200);
    } finally {
      await prisma.dryingBatch.delete({ where: { id: drying.id } });
    }
    expect((await call("pi", "PUT", `/api/production/rcn-pallets/${first.id}`, { grossKg: "2308.9", bags: "30", bagsKg: "19.5", factoryBin: first.factoryBin })).statusCode).toBe(200);
    expect(await bin()).toMatchObject({ currentKg: 2_945_488.95, issuedKg: 4911.05 });
  });

  it("stays production's to correct, the bin's debit moving with it, and its quality stays open: a check can still be asked for", async () => {
    const [first] = (await load()).pallets;
    expect((await call("pi", "PUT", `/api/production/rcn-pallets/${first.id}`, { grossKg: "2408.9", bags: "30", bagsKg: "19.5", factoryBin: "ANA-10" })).statusCode).toBe(200);
    // One number, never a copy.
    expect(await bin()).toMatchObject({ issuedKg: 5011.05, currentKg: 2_945_388.95 });

    expect((await call("wi", "POST", "/api/quality-requests", { kind: "production_intake", scope: { kind: "load", loadId: id } })).statusCode).toBe(200);
    const late = await call("qfs", "POST", `/api/production/rcn-receipts/${id}/moisture-checks`, { moisture: "8", nutCount: "180", decision: "ok" });
    expect(late.statusCode).toBe(201);
    expect(late.json()).toMatchObject({ status: "calibrated", quality: "pending_approval" });
  });

  it("takes a weighed load out of its warehouse bin whatever its quality: one nobody asked about", async () => {
    const r = (await call("wi", "POST", "/api/production/rcn-receipts", { batchCode: "RRT-ANA-03B", date: "2026-07-24", btmNo: "114", binCode: "RRT-10" })).json();
    await call("pi", "POST", `/api/production/rcn-receipts/${r.id}/pallets`, { grossKg: "2308.9", bags: "30", bagsKg: "19.5", factoryBin: "ANA-10" });
    expect((await load("pi", r.id)).status).toBe("weighing");
    const res = await call("pi", "PUT", `/api/production/batches/RRT-ANA-03B/day-ends`, { date: "2026-07-24", factoryBin: "ANA-10", emptyPallets: [{ weightKg: "80" }] });
    expect(res.statusCode).toBe(200);
    expect(await load("pi", r.id)).toMatchObject({ status: "calibrated", quality: "not_asked" });
  });

  // User, 1 Dec 2026: "Bags Weight (kg) should be manual". It is typed per pallet, and the net is worked out from what was
  // typed; a pallet weighed before then has none and keeps counting the tally sheet's =J*0.65, so its load doesn't move.
  it("takes the bags' weight as typed on each pallet, asks for it, and a pallet weighed before it keeps bags × 0.65", async () => {
    const binOf = async (code: string) => (await call("pi", "GET", "/api/production/batches/RRT-ANA-03B")).json().bins.find((b: { binCode: string }) => b.binCode === code);
    const r = (await call("wi", "POST", "/api/production/rcn-receipts", { batchCode: "RRT-ANA-03B", date: "2026-07-25", btmNo: "115", binCode: "RRT-10" })).json();
    const missing = await call("pi", "POST", `/api/production/rcn-receipts/${r.id}/pallets`, { grossKg: "2300", bags: "30", factoryBin: "ANA-10" });
    expect(missing.statusCode).toBe(422);
    expect(missing.json().error).toMatch(/Enter the bags weight/);

    const typed = await call("pi", "POST", `/api/production/rcn-receipts/${r.id}/pallets`, { grossKg: "2300", bags: "30", bagsKg: "18", factoryBin: "ANA-10" });
    expect(typed.statusCode).toBe(201);
    expect(typed.json().pallets[0]).toMatchObject({ grossKg: "2300", bags: "30", bagsKg: "18" });
    // A pallet as one weighed before the bags' weight was typed: none stored.
    await prisma.rcnPallet.create({ data: { rcnReceiptId: r.id, grossKg: "2300", bags: "30", factoryBin: "ANA-10", weighedById: (await prisma.user.findFirstOrThrow({ where: { username: "rrt-pi" } })).id } });
    expect((await load("pi", r.id)).pallets[1]).toMatchObject({ bags: "30", bagsKg: "" });

    const before = (await binOf("RRT-10")).issuedKg;
    expect((await call("pi", "PUT", `/api/production/batches/RRT-ANA-03B/day-ends`, { date: "2026-07-25", factoryBin: "ANA-10", emptyPallets: [{ weightKg: "80" }] })).statusCode).toBe(200);
    // 4,600 gross − (18 typed + 30 × 0.65 = 19.5) − 80 pallets = 4,482.5 kg out of the bin.
    expect((await binOf("RRT-10")).issuedKg - before).toBeCloseTo(4482.5, 2);
  });

  // 29 Dec 2026, user: a jute bag weight field on the day-end weights.
  it("takes the day's jute bags as typed at day end over the pallets' own", async () => {
    const r = (await call("wi", "POST", "/api/production/rcn-receipts", { batchCode: "RRT-ANA-03B", date: "2026-07-28", btmNo: "128", binCode: "RRT-10" })).json();
    await call("pi", "POST", `/api/production/rcn-receipts/${r.id}/pallets`, { grossKg: "2300", bags: "30", bagsKg: "19.5", factoryBin: "ANA-10" });
    const day = await call("pi", "PUT", "/api/production/batches/RRT-ANA-03B/day-ends", { date: "2026-07-28", factoryBin: "ANA-10", emptyPallets: [{ weightKg: "80" }], bagsKg: "21" });
    expect(day.statusCode, day.body).toBe(200);
    expect(day.json().dayEnds.find((g: { date: string }) => g.date === "2026-07-28")).toMatchObject({ record: { bagsKg: "21" }, totals: { bagsKg: 21, netKg: 2199 } });
    expect(await load("pi", r.id)).toMatchObject({ weighing: { closed: true, bagsKg: 21, netKg: 2199 } });
  });

  it("lets the Factory Manager read the load and change nothing", async () => {
    expect((await load("fm")).status).toBe("calibrated");
    expect((await call("fm", "PUT", `/api/production/batches/RRT-ANA-03B/day-ends`, {})).statusCode).toBe(403);
    expect((await call("fm", "GET", "/api/production/batches/RRT-ANA-03B/production-bins")).statusCode).toBe(200);
  });
});
