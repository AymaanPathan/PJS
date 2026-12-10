import { describe, expect, it } from "vitest";
import { bormaProcess, ovenHours, qc8Figures, trolleyFigures } from "../src/domain/borma.js";
import { busyMachines, entryError, entryFinishError, entryNotes, entryOpenStarts, entryStarts, finishedValues, isOpenEntry } from "../src/domain/lotEntries.js";
import { lotStatus } from "../src/domain/cooking.js";
import { peelerBand, peelerSummary, peelingDayError, peelingDayNotes, peelingFigures } from "../src/domain/peeling.js";

// Real rows of the client's files (8 Dec 2026).
const trolley119 = { bormaNo: "1", trolleyNo: "119", material: "Wholes", trolleyKg: "222.5", grossKg: "567.9", afterTrolleyKg: "222.5", afterGrossKg: "546.5", to: "Packing" };

describe("Borma, as files 18, 20 and 14 have it", () => {
  it("works out a trolley's nets and loss as file 18 (ANG26G15, trolley 119: 345.4 → 324 kg, 6.2 %)", () => {
    const f = trolleyFigures(trolley119);
    expect(f).toMatchObject({ netBeforeKg: 345.4, netAfterKg: 324, lossKg: 21.4 });
    expect(f.lossPct!).toBeCloseTo(6.1957, 3);
    // The trolley after is the one before unless typed (equal on 99.6 % of the sheet's lines).
    expect(trolleyFigures({ ...trolley119, afterTrolleyKg: "" }).netAfterKg).toBe(324);
  });

  it("saves a trolley as it goes in, and weighs it after: the destination starts from its material", () => {
    const going = { ...trolley119, afterTrolleyKg: "", afterGrossKg: "", to: "" };
    expect(entryError("borma_trolley", { date: "2026-07-20", values: going })).toBeNull();
    const line = { kind: "borma_trolley", status: "approved", values: going };
    expect(isOpenEntry(line)).toBe(true);
    expect(entryOpenStarts("borma_trolley", going, new Date())).toEqual({ afterTrolleyKg: "222.5", to: "Packing" });
    expect(entryOpenStarts("borma_trolley", { ...going, material: "Pieces" }, new Date()).to).toBe("Peeling");
    expect(entryFinishError("borma_trolley", "2026-07-20", going, { to: "Packing" })).toMatch(/Enter gross after/);
    expect(entryFinishError("borma_trolley", "2026-07-20", going, { afterGrossKg: "546.5", to: "Packing" })).toBeNull();
    expect(isOpenEntry({ ...line, values: finishedValues("borma_trolley", going, { afterGrossKg: "546.5", to: "Packing" }) })).toBe(false);
  });

  it("only warns about a trolley that gains weight or loses an unusual share", () => {
    expect(entryNotes("borma_trolley", { ...trolley119, afterGrossKg: "570" }, {})).toEqual([expect.stringMatching(/can't gain weight/)]);
    expect(entryNotes("borma_trolley", { ...trolley119, afterGrossKg: "500" }, {})).toEqual([expect.stringMatching(/usually loses 3–9 %/)]);
    expect(entryNotes("borma_trolley", { ...trolley119, bormaNo: "15" }, {})).toEqual([expect.stringMatching(/14 Borma ovens/)]);
  });

  it("starts an oven run as file 20 runs them, on the next free oven, and stops it later", () => {
    const now = new Date(2026, 6, 2, 7, 44);
    const run = entryStarts("borma_run", now, undefined, ["1", "2"]);
    expect(run).toEqual({
      bormaNo: "3", start: "07:44", pressureBar: "3",
      cycle1Temp: "77", cycle1Hours: "4", cycle2Temp: "77", cycle2Hours: "3", cycle3Temp: "77", cycle3Hours: "2", cycle4Temp: "72", cycle4Hours: "0",
    });
    expect(entryError("borma_run", { date: "2026-07-02", values: run })).toBeNull();
    expect(busyMachines("borma_run", [{ kind: "borma_run", status: "approved", values: run }])).toEqual(["3"]);
    // File 20's first line: 07:44 to 16:44 is 9 h, as its cycles add up to.
    expect(ovenHours({ start: "07:44", stop: "16:44" })).toBe(9);
    expect(entryNotes("borma_run", { ...run, stop: "16:44" }, {})).toEqual([]);
    expect(entryNotes("borma_run", { ...run, stop: "10:44" }, {})).toEqual([expect.stringMatching(/ran 3 h but its cycles add up to 9 h/)]);
    expect(entryNotes("borma_run", run, { busy: ["3"] })).toEqual([expect.stringMatching(/Borma 3 is still running/)]);
  });

  it("works out QC-8 as file 14 (ANG26E01,E02 of 22/05: 68 % good, 1.1 % pieces, 2 % dirt/oil)", () => {
    const v = { sampleG: "1000", nutCount: "270", moisture: "3.3", goodKernelsG: "680", piecesG: "11", scorchedG: "9", spottedG: "76", puk3G: "22", shrivelledG: "53", dessertG: "17", oilG: "11", dirtyG: "9", rejectionG: "9", huskG: "103" };
    const f = qc8Figures(v);
    expect(f.goodKernelsPct).toBeCloseTo(68);
    expect(f.piecesPct).toBeCloseTo(1.1);
    expect(f.dirtOilPct).toBeCloseTo(2);
    expect(f.huskPct).toBeCloseTo(10.3);
    expect(f.errorG).toBe(0);
    expect(entryNotes("qc8", v, {})).toEqual([]);
    expect(entryNotes("qc8", { ...v, huskG: "90" }, {})).toEqual([expect.stringMatching(/add up to 987 g/)]);
    expect(entryError("qc8", { date: "2026-05-22", values: v })).toMatch(/Choose OK or No · back to Borma/);
    expect(entryError("qc8", { date: "2026-05-22", values: v, decision: "no" })).toBeNull();
  });

  it("adds a Lot's trolleys up into file 8's report, leaving a trolley still in the oven out of the loss", () => {
    const b = bormaProcess([
      { values: trolley119 },
      { values: { ...trolley119, material: "Pieces", grossKg: "322.5", afterGrossKg: "312.5", to: "Peeling" } },
      { values: { ...trolley119, afterGrossKg: "" } },
    ]);
    expect(b.before).toEqual({ Wholes: 690.8, Pieces: 100, Reject: 0, Oil: 0 });
    expect(b.after).toEqual({ Wholes: 324, Pieces: 90, Reject: 0, Oil: 0 });
    expect(b).toMatchObject({ beforeKg: 790.8, afterKg: 414, lossKg: 31.4, toPacking: 324, toPeeling: 90, trolleys: 3, inOven: 1 });
    expect(b.lossPct!).toBeCloseTo((31.4 / 445.4) * 100);
  });

  it("dries a Lot once every trolley is weighed after and QC-8 says OK", () => {
    expect(lotStatus({ inCooling: true, cooling: "ok", shellingDays: 1, colourSorted: true, dried: true })).toBe("dried");
    expect(lotStatus({ inCooling: true, cooling: "ok", shellingDays: 1, colourSorted: true, dried: false })).toBe("colour_sorted");
  });
});

describe("manual peeling, as the client's workbook has it", () => {
  // Online Sheet, 17/08/2026: 74.8 kg, 11 workers, 6.8 kg a head.
  const grades = { WW: "44", CW: "4", SW: "0.8", DW: "1.6", PUK2: "2.1", PUK3: "0.9", SS: "1", LP: "1.4", OW: "7.5", SB: "5.9", Rejection: "5.6" };
  const workers = Array.from({ length: 11 }, (_, i) => ({ name: `WORKER ${i + 1}`, kg: "6.8" }));

  it("works out the day's total, manpower and kg per head", () => {
    expect(peelingFigures({ grades, workers })).toEqual({ totalKg: 74.8, rejectionKg: 5.6, manpower: 11, avgPerHead: 6.8, workersKg: 74.8 });
    expect(peelingDayError({ date: "2026-08-17", grades, workers })).toBeNull();
    expect(peelingDayError({ date: "2026-08-17", grades: {}, workers })).toMatch(/at least one grade/);
    expect(peelingDayError({ date: "2026-08-17", grades, workers: [{ name: "KONAN", kg: "" }] })).toMatch(/KONAN's kg/);
  });

  it("only warns when the workers and the grades disagree, a worker is twice, or more is peeled than sent", () => {
    expect(peelingDayNotes({ grades, workers }, 100)).toEqual([]);
    expect(peelingDayNotes({ grades, workers: [{ name: "A", kg: "50" }] })).toEqual([expect.stringMatching(/workers' kg add up to 50 kg, the grades to 74.8 kg/)]);
    expect(peelingDayNotes({ grades, workers: [...workers, { name: "worker 1", kg: "0" }] }, 100)).toEqual([expect.stringMatching(/WORKER 1 is on the day twice/)]);
    expect(peelingDayNotes({ grades, workers }, 50)).toEqual([expect.stringMatching(/more than the 50 kg/)]);
  });

  it("rates each worker by kg a day, in the workbook's bands", () => {
    expect([12, 11, 9.5, 7, 6, 4.4].map(peelerBand)).toEqual(["Good", "Average", "Average", "Poor", "Poor", "V. poor"]);
    const s = peelerSummary([{ workers: [{ name: "Konan", kg: "6" }, { name: "Tea", kg: "12" }] }, { workers: [{ name: "KONAN", kg: "8" }] }]);
    expect(s).toEqual([
      { name: "Tea", days: 1, kg: 12, kgPerDay: 12, band: "Good" },
      { name: "Konan", days: 2, kg: 14, kgPerDay: 7, band: "Poor" },
    ]);
  });
});
