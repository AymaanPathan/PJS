/** The wrong-year warning on an upload, and the year in a download's name (domain/workbook/yearCheck.ts, write.ts). No database. */
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { readWorkbook } from "../src/domain/workbook/read.js";
import { workbookFilename } from "../src/domain/workbook/write.js";
import { otherYearWarning, rowsByYear, yearWarningOf } from "../src/domain/workbook/yearCheck.js";
import { inYear } from "../src/years/context.js";

const day = (s: string) => new Date(`${s}T00:00:00Z`);
async function file(sheets: Record<string, unknown[][]>) {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) wb.addWorksheet(name).addRows(rows);
  return readWorkbook(await wb.xlsx.writeBuffer() as ArrayBuffer);
}

describe("a file uploaded into another year's portal", () => {
  it("counts each row once, by its first date, however the date is written", async () => {
    const parsed = await file({ Sheet1: [
      ["Lot No", "Start time", "Date", "Finished"],
      ["L-2025", new Date(Date.UTC(1899, 11, 30, 8, 30)), day("2026-12-31"), day("2027-01-01")],
      ["L-2", null, "05/01/2027", null],
      ["L-3", null, "2026-06-01", null],
      ["L-4", 2026, { formula: "C2", result: day("2026-07-01") }, null],
      ["no date", 12.5, "later", null],
    ] });
    expect([...rowsByYear(parsed)].sort()).toEqual([[2026, 3], [2027, 1]]);
    expect(inYear(2027, () => yearWarningOf(parsed))).toContain("You are in 2027, but this file has 3 rows dated 2026.");
    expect(inYear(2026, () => yearWarningOf(parsed))).toContain("1 row dated 2027");
  });
  it("says nothing when every row is the portal's own, and leaves what is older than 2026 to 2026", () => {
    expect(otherYearWarning(2027, new Map([[2027, 40]]))).toBeNull();
    expect(otherYearWarning(2027, new Map())).toBeNull();
    expect(otherYearWarning(2026, new Map([[2025, 3], [2026, 9]]))).toBeNull();
    expect(otherYearWarning(2028, new Map([[2027, 1200], [2026, 3], [2028, 1]]))).toContain("3 rows dated 2026 and 1,200 rows dated 2027.");
  });
});

describe("a download's name", () => {
  it("says whose year it is, not only the day it was made", () => {
    expect(inYear(2026, () => workbookFilename("UNIT", {}, false, "2027-01-05"))).toBe("ANAGROCI - 2026 - Unit Warehouse - Export 2027-01-05.xlsx");
    expect(inYear(2027, () => workbookFilename("CENTRAL", {}, true, "2027-01-05"))).toBe("ANAGROCI - Central Warehouse - Sample.xlsx");
  });
});
