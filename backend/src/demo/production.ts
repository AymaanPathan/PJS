/**
 * The practice production data: a factory with work waiting at every stage, for demo mode (demo/reset.ts) and, by hand, a dev
 * database (prisma/demoProduction.ts).
 *
 * Loaded through the production workbook upload (preview, then apply), so every row passes the same rules as the
 * screens: what the demo shows is what the app would accept.
 *   DEMO-RUN-A    12 loads weighed and calibrated; 7 Lots: 01 all the way through the Borma, 02–03 shelled, 04–05 cooled and
 *                 ready to shell, 06–07 cooked. Lot DEM26K01 has several of each check and log. Peeled, packed, part dispatched.
 *   DEMO-RUN-B    8 loads at every step of Intake: weighed, checked, on hold, just arrived.
 *   DEMO-RUN-C    2 loads just recorded.
 *   Plus 4 bins with stock that no run has taken (the "Start a production run" list).
 */
import ExcelJS from "exceljs";
import type { MachinePeelingInput } from "@anagroci/contract/domain/machinePeeling";
import { prisma } from "../db.js";
import { createReceipt, setBranch, setStageFields } from "../services/receipts.js";
import { commitProductionWorkbook, previewProductionWorkbook } from "../services/productionWorkbook.js";
import { startRun } from "../services/production/startRun.js";
import { addMachinePeelingDay } from "../services/production/machinePeeling.js";
import { addPeelingDay } from "../services/production/peeling.js";
import { TABS } from "../domain/productionWorkbook/tabs.js";

const bin = (n: number) => `DEMO-BIN-${String(n).padStart(2, "0")}`;
const BINS = Array.from({ length: 9 }, (_, i) => bin(i + 1));
const GRN = "GRN Weight (kept separate from Gross/Net/Paid)";

type Row = Record<string, string | number>;
/** The rows below run from day 0 to day 40, so the last of them was yesterday. */
const DAYS_BACK = 41;
const day = (days: number) => new Date(Date.now() + (days - DAYS_BACK) * 86_400_000).toISOString().slice(0, 10);
const two = (n: number) => String(n).padStart(2, "0");

const RUNS = [
  { name: "DEMO-RUN-A", startDate: day(5), bins: [bin(1), bin(2)] },
  { name: "DEMO-RUN-B", startDate: day(31), bins: [bin(3), bin(4)] },
  { name: "DEMO-RUN-C", startDate: day(39), bins: [bin(5)] },
];
export const PRODUCTION_BIN = "ANA-DEMO";
export const demoLot = (n: number) => `DEM26K${two(n)}`;

// ── The rows, tab by tab, under the workbook's own column words ─────────────────────────────────────────────────────

function demoRows(): Record<string, Row[]> {
  const rows: Record<string, Row[]> = {};
  const add = (tab: string, row: Row) => (rows[tab] ??= []).push(row);

  // One load, as far as `upTo` says. A weighed load is 2335 + 2445.4 kg gross, less 60 bags, 200 kg of pallets and 2.5 kg of dust.
  type Step = "receipt" | "moisture" | "hold" | "weighed";
  const load = (btm: number, fromBin: string, date: string, upTo: Step) => {
    const BTM = String(btm);
    if (upTo === "weighed") {
      const pallet = { DATE: date, "Source BIN": fromBin, "Bin No": PRODUCTION_BIN, "BTM No": BTM, "No of Bags": 30 };
      add("1. RCN Receipts", { ...pallet, "Gross Weight (kg's)": 2335, "Pallet Weight (Kg's)": 120, Dust: 2.5 });
      add("1. RCN Receipts", { ...pallet, "Gross Weight (kg's)": 2445.4, "Pallet Weight (Kg's)": 80 });
    } else add("2. RCN Receipts summary", { Date: date, "BTM No": BTM, "Source Bin No": fromBin });
    if (upTo === "receipt") return;
    add("3. Input RCN Quality", { "BTM NO": BTM, Moisture: upTo === "hold" ? 12.4 : 9.6, "Nut Count": 176 + (btm % 9), "Sample Weight (g)": 1000, "GK (g)": 228, "Spot (g)": 12, "Immature (g)": 14, Result: upTo === "hold" ? "Hold" : "OK" });
  };
  for (let i = 0; i < 12; i++) load(9101 + i, i % 2 ? bin(2) : bin(1), day(6 + i), "weighed");
  (["weighed", "weighed", "weighed", "moisture", "moisture", "hold", "receipt", "receipt"] as Step[]).forEach((step, i) => load(9201 + i, i % 2 ? bin(4) : bin(3), day(32 + i), step));
  load(9301, bin(5), day(39), "receipt");
  load(9302, bin(5), day(40), "receipt");

  // Silo checks: A is fine; B fails and 100 kg move to BC.
  const check = { "Batch Name": "DEMO-RUN-A", Date: day(19), "Sample Qty (gm)": 1000 };
  add("4. Wholes Manual Calibration", { ...check, "Sampling Point": "A", A: 1000, Result: "OK" });
  add("4. Wholes Manual Calibration", { ...check, "Sampling Point": "B", B: 900, BC: 100, Result: "Fail" });
  add("5. Silo Moves", { Date: day(19), "From Silo": "B", "To Silo": "BC", "Kg Moved": 100 });

  // DEMO-RUN-A's 7 Lots of 1,500 kg from silo A, one a day.
  for (let n = 1; n <= 7; n++) {
    const L = demoLot(n);
    const cooked = day(20 + n);
    add("6. Cooking Process", { "Batch Name": "DEMO-RUN-A", "Lot No": L, Date: cooked, "Size A (24mm)": 1500 });
    for (let i = 0; i < 3; i++) add("7. Cooking Cycles Monitoring", {
      "Lot No": L, DATE: cooked, "Cooker No": "C1", "Size Description": "A", "Start Time": `${two(6 + i)}:00`, "End Time": `${two(6 + i)}:50`, "Set temperature (deg C)": 100,
      "Set Pressure (bar)": 2, "Bin No": PRODUCTION_BIN, "Silo Name": n % 2 ? "A1" : "A2", "Gate No": "2", "Quantity (kg's)": 500,
    });
    if (n > 5) continue;
    add("8. Cooling", { "Lot No": L, "Cooling Silo": n % 2 ? "A1" : "A2", "Date In": cooked, "Time In": "08:50" });
    // Lot 01 was still warm the first time: a Wait, then the check that let it through.
    if (n === 1) add("9. Cooling Checks", { "Lot No": L, Date: day(21 + n), "Time of the check": "09:00", "Moisture (%)": 9.4, "Temperature (°C)": 41, Result: "Wait" });
    add("9. Cooling Checks", { "Lot No": L, Date: day(21 + n), "Time of the check": "13:00", "Moisture (%)": 9, "Temperature (°C)": 30, Result: "OK" });
    if (n > 3) continue;

    const shelled = day(22 + n);
    add("10. Shelling Process", { "Lot No": L, Date: shelled, "Input Quantity (Kg's)": 1500, "Wholes (kg's)": 400, "Pieces (kg's)": 10 });
    const lines = n === 1 ? ["A1", "A2", "AB"] : ["A1"];
    lines.forEach((line, i) => {
      add("11. Shelling Line wise Data", { "Lot number": L, Date: shelled, Line: line, Size: "A", "Input Qty": 1500 / lines.length, "Start Time": "08:00", "End Time": "12:00", "Uncut Qty": 20 / lines.length, "Uncut Start Time": "12:10", "Uncut End Time": "12:40", "Breakdown Time (mins)": "00:15" });
      add("12. Shelling Machine Frequency", { "Lot Number": L, Date: shelled, Line: line, Material: "A", "Machine No": i + 1, "Per minutes": 480 + i * 10 });
      add("13. Shelling Machine Quality", { "Lot No": L, Date: shelled, Shift: "A", Line: line, "Machine No": i + 1, "Sample Qty (g)": 1000, "Wholes (g)": 900 - i, "Pieces (g)": 50 + i, "Butts (g)": 0, "Knife Mark (g)": 0, "Uncut (g)": 0, "Unscoop Wholes (g)": 0, "Unscoop Pieces (g)": 0, Shell: 50 });
      add("14. Shell Waste Sample", { "Lot No": L, Date: shelled, "Sampling Point": ["Line 1", "Line 2", "Direct Line"][i]!, "Sample Qty (g)": 1000, "Brokens (g)": 5, "Whole (g)": 0, "Rejection (g)": 0, "Unscoop (g)": 0, "Uncut (g)": 0, "Shell (g)": 995 });
    });
    // Both sides of the colour sorter on the one sheet, told apart by the Sampling Point.
    const sorter = { "Lot No": L, Date: day(23 + n), Sizes: "A++ to B", Shift: "A", "Sample Qty (g)": 1000, "Nut Count": 180, Moisture: 5, "Butts (g)": 0, "Backcut (g)": 0, "Rejection (g)": 0, "Adhering Matter/Oil (g)": 0, "Edge Cut (g)": 0, Uncut: 0, Unscoop: 0 };
    add("15. Shelled Kernels Quality", { ...sorter, "Sampling Point": "Before CS", Stream: "Wholes", "Wholes (g)": 950, "Brokens (g)": 30, "Shell (g)": 20 });
    add("15. Shelled Kernels Quality", { ...sorter, "Sampling Point": "After CS", Stream: "Wholes", "Wholes (g)": 990, "Brokens (g)": 0, "Shell (g)": 10, Result: "OK" });
    add("15. Shelled Kernels Quality", { ...sorter, "Sampling Point": "After CS", Stream: "Pieces", "Wholes (g)": 0, "Brokens (g)": 990, "Shell (g)": 10, Result: "OK" });
    if (n > 1) continue;

    // Lot 01 through the Borma: what shelling gave (400 kg wholes, 10 kg pieces), on trolleys that weigh 30 kg.
    const dried = day(25);
    const trolley = (no: number, material: string, kg: number) => add("19. Borma Loss Tally", {
      "Lot No": L, DATE: dried, "Borma No": "1", Material: material, "Trolley No": String(no), "Before Borma Trolley Weight (Kg's)": 30, "Before Borma Gross Weight (kg's)": 30 + kg,
      "After Borma Trolley Weight (Kg's)": 30, "After Borma Gross Weight (kg's)": 30 + kg * 0.95, To: "Peeling",
    });
    trolley(1, "Wholes", 200);
    trolley(2, "Wholes", 200);
    trolley(3, "Pieces", 10);
    add("20. Borma Machine Monitoring", {
      "Lot No": L, DATE: dried, "Borma No": "1", "Borma Start Time": "08:00", "Borma Stop Time": "15:00", "Set Pressure (bar)": 3,
      "Cycle 1 Temp (deg C)": 70, "Cycle 1 Time (hrs)": 2, "Cycle 2 Temp (deg C)": 80, "Cycle 2 Time (hrs)": 2, "Cycle 3 Temp (deg C)": 85, "Cycle 3 Time (hrs)": 2, "Cycle 4 Temp (deg C)": 70, "Cycle 4 Time (hrs)": 1,
    });
  }

  // By-products: the calibration dust, and the shell the shelling made.
  add("17. Waste Management Dispatch", { DATE: day(27), "TRUCK NO": "DEMO801CI", "TARE WEIGHT": 1000, "GROSS WEIGHT": 1020, Vendor: "Demo waste buyer", Category: "Calibration Dust", "Documents Checked": "Yes" });
  for (let i = 0; i < 3; i++) {
    add("16. Boiler Consumption", { DATE: day(26 + i), "QTY Consumed (Kg's)": 40 + i, "Running Hours": 8 });
    add("18. Shell Dispatch Tracker", { DATE: day(26 + i), "TRUCK NO": `DEMO81${i}CI`, "Documents Checked": "Yes", "TARE WEIGHT": 1000, "GROSS WEIGHT": 1200 + i, Vendor: "Demo shell buyer" });
  }
  return rows;
}

async function workbook(rows: Record<string, Row[]>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const title of Object.keys(rows)) if (!TABS.some((t) => t.title === title)) throw new Error(`The production workbook has no tab "${title}".`);
  for (const tab of TABS) {
    const labels = tab.fields.map((f) => f.label);
    const ws = wb.addWorksheet(tab.title);
    ws.addRow(labels);
    for (const row of rows[tab.title] ?? []) {
      for (const key of Object.keys(row)) if (!labels.includes(key)) throw new Error(`Demo row on "${tab.title}" has no column "${key}"`);
      ws.addRow(labels.map((l) => row[l] ?? null));
    }
  }
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}

// ── Loading it ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** A finished procurement truck in `inBin`: quality passed, GRN recorded, no drying, ready for production. */
async function stockedLot(site: string, inBin: string, kg: string, date: string, supplier: string) {
  const r = await createReceipt(site, date);
  await setStageFields(r.id, "n-verify", { "SUPPLIERS NAME": supplier }, { bypassValidation: true });
  await setBranch(r.id, "n-qfs", "pass");
  await setStageFields(r.id, "n-bin", { "Bin Number": inBin }, { bypassValidation: true });
  await setStageFields(r.id, "n-grn", { [GRN]: kg, PRICE: "470" }, { bypassValidation: true });
  await setBranch(r.id, "n-drying", "none");
  await setBranch(r.id, "n-xferdec", "production");
}

/** Puts it all at `site`, a Central warehouse already in the master, recorded as the first Admin. Answers how many production records it made. */
export async function addDemoProduction(site: string): Promise<number> {
  const admin = await prisma.user.findFirst({ where: { role: "admin", active: true }, orderBy: { createdAt: "asc" } });
  if (!admin) throw new Error("No admin account to record the demo as. Create one first.");

  await prisma.bin.createMany({ data: BINS.map((code) => ({ code, warehouseName: site, source: "demo data", createdAt: new Date() })) });
  await prisma.factoryBin.create({ data: { warehouse: site, code: PRODUCTION_BIN } });
  for (const [i, b] of BINS.entries()) await stockedLot(site, b, String(40_000 + (i % 5) * 1000), day(i % 5), `Demo supplier ${"ABCDEF"[i % 6]}`);
  for (const run of RUNS) await startRun(site, admin.id, { ...run, proposedBy: "Demo data" });

  const user = { id: admin.id, role: "admin" as const };
  const preview = await previewProductionWorkbook(user, site, [{ name: "demo-production.xlsx", buffer: await workbook(demoRows()) }]);
  const errors = preview.sheets.flatMap((s) => s.errors.map((e) => `${s.name} row ${e.row}: ${e.message}`));
  if (errors.length) throw new Error(`The demo workbook was refused:\n${errors.slice(0, 40).join("\n")}${errors.length > 40 ? `\n… and ${errors.length - 40} more` : ""}`);
  const done = await commitProductionWorkbook(user, preview.token);

  // Peeling has no tab in the workbook: Lot 01's 389.5 kg out of the Borma, by machine and then by hand.
  const machine: MachinePeelingInput = { batchCode: "DEMO-RUN-A", date: day(26), inputKg: "389.5", peeled: { WHOLES: "340", BB: "10", HUSK: "30" }, graded: { SW240: "180", SW320: "110", LP: "15", TW: "40" } };
  await addMachinePeelingDay(site, user, machine);
  await addPeelingDay(site, user, {
    batchCode: "DEMO-RUN-A", date: day(27), grades: { WW: "25", SW: "9", Rejection: "4" },
    workers: [{ name: "Demo worker 1", frNo: "1", kg: "14" }, { name: "Demo worker 2", frNo: "2", kg: "13" }, { name: "Demo worker 3", frNo: "3", kg: "11" }],
  });
  return done.totalCreated;
}
