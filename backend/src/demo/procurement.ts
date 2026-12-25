/**
 * The practice records at the warehouses: every kind of work waiting at the step where someone has to act, so each role
 * opens the demo to something to do, plus finished trucks for the lists and the dashboard. Dates count back from today, so a
 * demo reset next year looks as fresh as one reset now.
 *
 * All invented, and named so. What the class can do with it is written up in docs/DEMO_MODE.md: keep the two together.
 */
import type { Call } from "./client.js";
import { DEMO_FACTORY, DEMO_UNIT } from "./people.js";

const U = DEMO_UNIT.name;
const F = DEMO_FACTORY.name;
const GRN = "GRN Weight (kept separate from Gross/Net/Paid)";

/** `days` from today, as an ISO date. */
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const SUPPLIERS = ["NORTH", "SOUTH", "EAST", "WEST"].map((side, i) => ({
  code: `LBA-90${i + 1}-DEM`, name: `DEMO SUPPLIER ${side}`, zone: "Demo zone", managerName: `Demo manager ${side}`,
  phonePrimary: `+225 00 00 00 00 0${i + 1}`, registrationRef: `DEMO-REG-0${i + 1}`,
  bankAccountHolder: `Demo supplier ${side}`, bankName: "Demo bank", bankAccountRef: `DEMO-ACCOUNT-0${i + 1}`,
}));
const ORIGINS = ["DIANRA", "BOUNA", "KORHOGO"];

/** How far a truck has been taken. */
type Upto = "arrived" | "weighed" | "qfs sent" | "passed" | "unloaded" | "binned" | "graded" | "grn" | "priced" | "stocked";
const STEPS: Upto[] = ["arrived", "weighed", "qfs sent", "passed", "unloaded", "binned", "graded", "grn", "priced", "stocked"];

interface Truck { at: "unit" | "factory"; upTo: Upto; daysAgo: number; supplier: number; bin?: string; plan?: string; loadedKg?: number }

export async function addPractice(call: Call): Promise<void> {
  const people = (at: Truck["at"]) => ({ incharge: `incharge.demo-${at}`, qfs: `qfs.demo-${at}`, price: `price.demo-${at}` });
  let n = 0;

  async function truck({ at, upTo, daysAgo, supplier, bin, plan, loadedKg = 56_000 }: Truck): Promise<string> {
    const { incharge, qfs, price } = people(at);
    const no = ++n;
    const s = SUPPLIERS[supplier]!;
    const date = day(-daysAgo);
    const { id } = await call(incharge, "POST", "/api/receipts", { arrivalDate: date, deliveryPlanId: plan });
    const fill = (stage: string, fields: Record<string, string>) => call(incharge, "PATCH", `/api/receipts/${id}/stages/${stage}`, { fields });
    const has = (step: Upto) => STEPS.indexOf(upTo) >= STEPS.indexOf(step);
    // The QFS Officer sends the readings and the Warehouse Incharge approves them, as every quality check goes.
    const check = async (values: Record<string, string>, approve: boolean) => {
      const sent = await call(qfs, "POST", `/api/receipts/${id}/submissions`, { values: { "n-qfs": values } });
      if (approve) await call(incharge, "POST", `/api/submissions/${sent.id}/approve`);
    };

    await fill("n-gate", { "DATE OF ARRIVAL": date, "CREDIT/CASH": "CASH", "VEHICLE NO.": `DEMO${String(no).padStart(3, "0")}CI` });
    if (!has("weighed")) return id;
    await fill("n-verify", { "SUPPLIERS NAME": s.name, "LBA CODE": s.code, "FICHE CODE": "0401-0007", FICHE: String(990_000 + no), ORIGIN: ORIGINS[no % ORIGINS.length]! });
    await fill("n-gross", { "Loaded truck weight (kg)": String(loadedKg), "Tare / empty truck weight (kg)": "15000" });
    if (!has("qfs sent")) return id;
    await check({
      "Sample moisture (%)": (8 + (no % 5) / 5).toFixed(1), "Sample nut count": String(172 + (no % 12)),
      "Sample – Good Kernel (g)": String(262 + (no % 9)), "Sample – Immature (g)": "28", "Sample – Spotted (g)": "18",
    }, has("passed"));
    if (!has("passed")) return id;
    await call(incharge, "POST", `/api/receipts/${id}/branch`, { stageId: "n-qfs", branchId: "pass" });
    if (!has("unloaded")) return id;
    await fill("n-unload", { "DATE OF OFFLOADING": date, "BON SACS (good bags)": "480", "HUMID SACS (damp bags)": "5", "Sacs déchirés (torn bags)": "10", Refraction: "60", "Reconditioning of torn bags": "10" });
    if (!has("binned")) return id;
    await fill("n-bin", { "Bin Number": bin!, "Basis for allocation (moisture / quality / KOR / space)": "Moisture", "Finalised (same day / next day)": "Same day" });
    await call(incharge, "POST", `/api/receipts/${id}/bin/finalise`);
    if (!has("graded")) return id;
    await check({
      "Final moisture (%)": (7.8 + (no % 5) / 5).toFixed(1), "Final nut count": String(170 + (no % 12)),
      "Final – Good Kernel (g)": String(264 + (no % 9)), "Final – Immature (g)": "26", "Final – Spotted (g)": "18",
    }, true);
    if (!has("grn")) return id;
    await fill("n-grn", { [GRN]: String(loadedKg - 15_000 - 560) });
    if (!has("priced")) return id;
    await call(price, "PUT", `/api/receipts/${id}/price`, { price: String(460 + (no % 4) * 5) });
    if (!has("stocked")) return id;
    await call(incharge, "POST", `/api/receipts/${id}/branch`, { stageId: "n-drying", branchId: "none" });
    return id;
  }

  // ── Masters ───────────────────────────────────────────────────────────────────────────────────────────────────────
  for (const s of SUPPLIERS) await call("admin", "POST", "/api/masters/suppliers", s);
  for (const name of ORIGINS) await call("admin", "POST", "/api/masters/origins", { name });
  for (let i = 1; i <= 6; i++) await call("admin", "POST", "/api/masters/bins", { code: `DEMO-U-BIN-0${i}`, warehouseName: U });
  for (let i = 1; i <= 4; i++) await call("admin", "POST", "/api/masters/bins", { code: `DEMO-F-BIN-0${i}`, warehouseName: F });

  // ── Delivery plans: one half received, one still to come, one for the factory ─────────────────────────────────────
  const plan = (who: string, supplier: number, expectedTrucks: number, from: number, to: number) => call(who, "POST", "/api/delivery-plans", {
    supplierName: SUPPLIERS[supplier]!.name, supplierCode: SUPPLIERS[supplier]!.code, expectedQuantityKg: expectedTrucks * 40_000, expectedTrucks,
    expectedArrivalDate: day(from), expectedDeliveryEnd: day(to),
  });
  const northPlan = await plan("manager.demo-unit", 0, 4, -12, 10);
  await plan("incharge.demo-unit", 1, 2, 1, 8);
  await plan("manager.demo-factory", 2, 3, 0, 14);

  // ── Trucks at the Unit warehouse: finished ones, then one or more waiting at every step ───────────────────────────
  const unit = (upTo: Upto, daysAgo: number, supplier: number, extra: Partial<Truck> = {}) => truck({ at: "unit", upTo, daysAgo, supplier, ...extra });
  await unit("stocked", 34, 0, { bin: "DEMO-U-BIN-01" });
  await unit("stocked", 27, 1, { bin: "DEMO-U-BIN-01", loadedKg: 52_000 });
  await unit("stocked", 20, 2, { bin: "DEMO-U-BIN-02", loadedKg: 54_500 });
  await unit("stocked", 12, 0, { bin: "DEMO-U-BIN-02", plan: northPlan.id });
  await unit("stocked", 9, 3, { bin: "DEMO-U-BIN-03", loadedKg: 50_000 });

  const rejected = await unit("qfs sent", 8, 3);
  const [waiting] = await call("incharge.demo-unit", "GET", `/api/submissions?receiptId=${rejected}&status=submitted`);
  await call("incharge.demo-unit", "POST", `/api/submissions/${waiting.id}/approve`);
  await call("incharge.demo-unit", "POST", `/api/receipts/${rejected}/branch`, { stageId: "n-qfs", branchId: "fail", reason: "Too many damp bags (practice example)" });

  await unit("priced", 5, 1, { bin: "DEMO-U-BIN-04" });
  await unit("grn", 4, 0, { bin: "DEMO-U-BIN-04", plan: northPlan.id });
  const toCorrect = await unit("grn", 4, 2, { bin: "DEMO-U-BIN-05" });
  await unit("graded", 3, 3, { bin: "DEMO-U-BIN-05" });
  await unit("binned", 3, 1, { bin: "DEMO-U-BIN-05" });
  await unit("unloaded", 2, 2);
  await unit("passed", 2, 0);
  await unit("qfs sent", 1, 1);
  await unit("weighed", 1, 2);
  await unit("weighed", 0, 3);
  await unit("arrived", 0, 0);

  await call("price.demo-unit", "POST", `/api/receipts/${toCorrect}/corrections`, {
    values: { "n-unload": { "BON SACS (good bags)": "478" } }, message: "The fiche says 478 good bags (practice example).",
  });

  // ── Sun drying: one round out on the yard, one back and waiting for its quality check ─────────────────────────────
  await unit("priced", 7, 1, { bin: "DEMO-U-BIN-06" });
  const dry = (issuedNetKg: number, issuedBags: number, daysAgo: number) => call("incharge.demo-unit", "POST", "/api/bins/DEMO-U-BIN-06/drying", {
    dryType: "SUN DRYING", issuedNetKg, issuedBags, date: day(-daysAgo), inputMoisture: 11.4, inputNutCount: 180, inputGoodKernelG: 250, inputImmatureG: 26, inputSpottedG: 18,
  });
  await dry(12_000, 148, 1);
  const back = await dry(16_000, 197, 4);
  await call("incharge.demo-unit", "POST", `/api/drying-batches/${back.id}/return`, { receivedNetKg: 15_500, receivedBags: 195, destinationBin: "DEMO-U-BIN-03" });

  // ── Unit → factory: a truck received, one on the road, a lot ready to load and one with the QFS team ──────────────
  const sender = "incharge.demo-unit";
  const lot = async (bin: string, bags: number, daysAgo: number) =>
    call(sender, "POST", "/api/transfer-lots", { lotDate: day(-daysAgo), bins: [{ binCode: bin, bags }] });
  const readyLot = async (bin: string, bags: number, daysAgo: number) => {
    const { id } = await lot(bin, bags, daysAgo);
    return call(sender, "POST", `/api/transfer-lots/${id}/weighing`, { grossWeightKg: String(bags * 83), moisture: "8.9", goodKernelG: "266", immatureG: "24", spottedG: "16", nutCount: "178" });
  };
  const send = async (lotId: number, bags: number, no: number, daysAgo: number) => {
    const t = await call(sender, "POST", "/api/transfers", { transferDate: day(-daysAgo), toWarehouse: F, lines: [{ transferLotId: lotId, bags }] });
    return call(sender, "POST", `/api/transfers/${t.id}/dispatch`, {
      whReceiptNo: `90${no}`, truckNo: `DEMO9${no}CI`, transporter: "DEMO TRANSPORT", driver: `Demo driver ${no}`, driverPhone: `000000000${no}`,
      transferFicheNo: `99900${no}`, dispatchedGrossKg: bags * 83,
    });
  };
  const arrived = await send((await readyLot("DEMO-U-BIN-01", 200, 3)).id, 200, 1, 3);
  await call("incharge.demo-factory", "POST", `/api/transfers/${arrived.id}/receptions`);
  await send((await readyLot("DEMO-U-BIN-01", 180, 1)).id, 180, 2, 1);
  await readyLot("DEMO-U-BIN-02", 150, 0);
  const unchecked = await lot("DEMO-U-BIN-02", 120, 0);
  await call(sender, "POST", `/api/transfer-lots/${unchecked.id}/send-to-qfs`);

  // ── Supplier trucks straight to the factory ───────────────────────────────────────────────────────────────────────
  const factory = (upTo: Upto, daysAgo: number, supplier: number, bin?: string) => truck({ at: "factory", upTo, daysAgo, supplier, bin });
  await factory("stocked", 15, 2, "DEMO-F-BIN-01");
  await factory("grn", 3, 3, "DEMO-F-BIN-02");
  await factory("passed", 1, 2);
  await factory("qfs sent", 1, 0);
  await factory("weighed", 0, 1);

  // ── Jute bags, a Bin activity and a Branch Manager's request ──────────────────────────────────────────────────────
  await call(sender, "PUT", "/api/jute-opening-balances", { bags: "5000", date: day(-40), remarks: "Practice opening count" });
  await call("incharge.demo-factory", "PUT", "/api/jute-opening-balances", { bags: "3000", date: day(-40), remarks: "Practice opening count" });
  await call(sender, "POST", "/api/jute-vendor-receipts", { vendorName: "Demo bag vendor", deliveryNoteNo: "DEMO-DN-1", date: day(-10), invoicedQty: "1000", receivedQty: "980", remarks: "20 bags missing" });
  await call("incharge.demo-factory", "POST", "/api/jute-empty-bag-receipts", { fromWarehouse: U, date: day(-5), truckNumber: "DEMO950CI", warehouseReceiptNo: "950", bagsReceived: "400", responsibleParty: "Demo driver 5" });
  await call(sender, "POST", "/api/warehouse-activity-ledger", { category: "stacking", locationFrom: "DEMO-U-BIN-03", bags: 120 });
  await call("manager.demo-unit", "POST", "/api/supplier-requests", { name: "DEMO SUPPLIER NEW", code: "LBA-905-DEM" });
}

/** The end of production, as the Production Incharge records it: pouches of two grades, part of them sent out on a contract. */
export async function addPacking(call: Call, run: string, factoryBin: string, lotCode: string): Promise<void> {
  const pi = "production.demo-factory";
  const pack = (productCode: string, pouches: string, daysAgo: number) =>
    call(pi, "POST", "/api/production/packed-lines", { batchCode: run, date: day(-daysAgo), productCode, source: "Peeling", factoryBin, lotCode, pouches });
  await pack("100000000127", "7", 12); // SW240, 50 lb
  await pack("100000000128", "4", 12); // SW320, 50 lb
  const { lines } = await call(pi, "GET", "/api/production/packing");
  await call(pi, "POST", "/api/production/packed-outs", { kind: "dispatch", contractNo: "DEMO/001", lines: [{ packedId: lines[0].id, pouches: "3" }] });
}
