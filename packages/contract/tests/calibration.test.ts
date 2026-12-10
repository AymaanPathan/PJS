import { describe, expect, it } from "vitest";
import {
  correctSizePct, largestOtherGrade, manualCalibrationError, nextCalibrationStep, samplingPointFromWord, siloChecks, siloStockLines, siloFromWord, siloPool, silosWaiting, sizingCheckError, sizingCheckNotes, sizingCheckProblems, sizingGradePct,
} from "../src/domain/calibration.js";
import { cookRunError } from "../src/domain/cooking.js";
import { RCN_STAGES, rcnReceiptStages, rcnReceiptStatus } from "../src/domain/rcnReceipt.js";
import { pctOfNet } from "../src/domain/rcnWeighing.js";

// Decision, Nov 2026: only the silos' total is known. Intake and Calibration are one stage; a load is in the silos,
// net − dust − voids, the moment its final weight is saved (1 Dec 2026: no acceptance after it).
describe("Intake & Calibration is one stage", () => {
  it("a load being weighed isn't in the silos yet; it is Calibrated once its final weight is saved, with nothing left to sort", () => {
    expect(rcnReceiptStatus({ pallets: 1, finalised: false })).toBe("weighing");
    expect(rcnReceiptStatus({ pallets: 1, finalised: true })).toBe("calibrated");
  });

  it("has no separate calibration or acceptance step on a load: the final weight is the last one", () => {
    expect(RCN_STAGES.map((s) => s.id)).toEqual(["receipt", "moisture", "pallets", "final_weight"]);
    const stages = rcnReceiptStages({ quality: "ok", pallets: [1], closed: true });
    expect(Object.values(stages).every((s) => s === "done")).toBe(true);
  });
});

describe("QC-2 sizing check", () => {
  // 24. Wholes Manual Calibration, Sheet2, 28/08/2026, BIN-08B.
  const a2plus = { point: "App", sampleG: "1000", grams: { App: "727", Ap: "224", A: "49" } };

  it("correct size % is the silo's own grams over the sample, as the doc defines it", () => {
    expect(correctSizePct("App", "1000", a2plus.grams)).toBeCloseTo(72.7, 9);
    expect(correctSizePct("received", "1000", a2plus.grams)).toBeNull();
  });

  it("raises the doc's two alerts as notes, not refusals", () => {
    expect(sizingCheckError({ ...a2plus, date: "2026-08-28", decision: "ok" })).toBeNull();
    expect(sizingCheckNotes(a2plus)).toEqual(["Only 72.7 % is the silo's own size (target 85 %)."]);
    // One of the sheet's four rows whose parts don't add up (Error Check −15).
    expect(sizingCheckNotes({ point: "A", sampleG: "1000", grams: { A: "900", AB: "115" } })).toEqual(["The grams add up to 1,015 g, not the 1,000 g sample."]);
  });
});

describe("a silo's QC-2 standing", () => {
  const check = (over: object) => ({ id: 1, point: "A", status: "approved", decision: "ok", date: "2026-08-28", correctPct: 90, moves: 0, ...over });

  it("is flagged by a failed check, and asks for a new check once re-sized rather than reading as passed", () => {
    expect(siloChecks([]).A.state).toBe("not_checked");
    expect(siloChecks([check({ decision: "fail" })]).A.state).toBe("failed");
    expect(siloChecks([check({ decision: "fail", moves: 1 })]).A.state).toBe("re_sized");
    expect(siloChecks([check({ decision: "fail", moves: 1 }), check({ id: 2 })]).A).toMatchObject({ state: "ok", correctPct: 90 });
  });

  it("changes only on an approved check, and only for its own silo", () => {
    const standing = siloChecks([check({ decision: "fail", status: "submitted" }), check({ id: 2, status: "rejected" }), check({ id: 3, point: "received" })]);
    expect(standing.A.state).toBe("not_checked");
    expect(standing.B.state).toBe("not_checked");
  });
});

describe("the next job on screen", () => {
  const nothing = { checksWaiting: 0, failedSilos: 0, silosToCheck: 0 };
  const incharge = { canSize: true, canCheck: true };
  const qfs = { canSize: false, canCheck: true };

  it("goes approval, then failed silo, then the next check; there is no load to sort any more", () => {
    expect(nextCalibrationStep({ ...incharge, ...nothing, checksWaiting: 1, failedSilos: 1 })).toBe("check");
    expect(nextCalibrationStep({ ...incharge, ...nothing, failedSilos: 1, silosToCheck: 1 })).toBe("fix");
    expect(nextCalibrationStep({ ...incharge, ...nothing, silosToCheck: 1 })).toBe("check");
    expect(nextCalibrationStep({ ...incharge, ...nothing })).toBe("none");
  });

  it("never sends a QFS Officer to a job only the Incharge can do", () => {
    expect(nextCalibrationStep({ ...qfs, ...nothing, checksWaiting: 1, failedSilos: 1 })).toBe("none");
    expect(nextCalibrationStep({ ...qfs, ...nothing, silosToCheck: 1 })).toBe("check");
  });
});

describe("what Intake hands over", () => {
  it("reads dust and voids as a share of the net received: the doc's BTM 113", () => {
    expect(pctOfNet(1250, 137_831.9).toFixed(2)).toBe("0.91");
    expect(pctOfNet(8, 137_831.9).toFixed(3)).toBe("0.006");
    expect(pctOfNet(5, 0)).toBe(0);
  });

  it("gives each size its share of the sample, as the sheet's % columns", () => {
    expect(sizingGradePct("Ap", "1000", { Ap: "224" })).toBeCloseTo(22.4, 9);
    expect(sizingGradePct("under", "1000", {})).toBe(0);
    expect(sizingGradePct("A", "", { A: "5" })).toBeNull();
  });
});

describe("silo stock, as one total", () => {
  it("is calibrated in − cooked; cooking counts only as its total", () => {
    // BTM 1001's two receipts, 48,699.15 kg each into the silos (4. Calibration Process report).
    const pool = siloPool([{ kg: 48_699.15 }, { kg: 48_699.15 }], [{ kg: 20_000 }, { kg: 5000.3 }]);
    expect(pool).toEqual({ inKg: 97_398.3, cookedKg: 25_000.3, stockKg: 72_398, pendingGrossKg: 0 });
  });

  it("won't let a Lot cook more than the silos hold in total, whatever sizes it names", () => {
    expect(cookRunError({ date: "2026-08-28", code: "ANG26H01", sizes: { A: "600", B: "400" } }, 1000)).toBeNull();
    expect(cookRunError({ date: "2026-08-28", code: "ANG26H01", sizes: { A: "600", B: "400.01" } }, 1000)).toMatch(/has 1,000 kg in the silos/);
    expect(cookRunError({ date: "2026-08-28", code: "ANG26H01", sizes: { A: "-1" } }, 1000)).toMatch(/0 or more/);
  });

  it("records a move by hand as typed: no silo's own kg is known to hold it to", () => {
    expect(manualCalibrationError({ date: "2026-08-28", fromSize: "Ap", toSize: "A", kg: "601" })).toBeNull();
    expect(manualCalibrationError({ date: "2026-08-28", fromSize: "Ap", toSize: "Ap", kg: "1" })).toMatch(/different silo/);
    expect(manualCalibrationError({ date: "2026-08-28", fromSize: "Ap", toSize: "A", kg: "0" })).toMatch(/above 0/);
  });
});

describe("the silos that still need someone", () => {
  const check = (over: object) => ({ id: 1, point: "A", status: "approved", decision: "fail", date: "2026-08-28", correctPct: 20, moves: 0, ...over });

  it("asks to fix a failed silo, then to check it again once its nuts are moved; never a silo nobody sampled", () => {
    expect(silosWaiting(100, siloChecks([check({})]))).toEqual({ toCheck: [], failed: ["A"], moved: [] });
    expect(silosWaiting(100, siloChecks([check({ moves: 1 })]))).toEqual({ toCheck: ["A"], failed: [], moved: ["A"] });
  });

  it("asks nothing while the silos are empty: nothing can be sampled or moved, so the screen would be stuck", () => {
    expect(silosWaiting(0, siloChecks([check({})]))).toEqual({ toCheck: [], failed: [], moved: [] });
  });

  it("names the deciding check, so a silo failed from another batch can still be fixed", () => {
    expect(siloChecks([check({ id: 3, decision: "ok" }), check({ id: 7 })]).A.checkId).toBe(7);
    expect(siloChecks([]).A.checkId).toBeNull();
  });
});

describe("the silo stock report, day by day (report 5)", () => {
  // The client's own first rows: 17,957.2 on 23/04, then 30,733.05 and 33,665.7 on 24/04 → closing 82,355.95.
  const loads = [
    { date: "2026-04-24", kg: 30_733.05 },
    { date: "2026-04-23", kg: 17_957.2 },
    { date: "2026-04-24", kg: 33_665.7 },
  ];

  const ins = loads.map((l) => ({ ...l, batchCode: "RUN-1", factoryBin: null }));
  const none = { App: 0, Ap: 0, A: 0, AB: 0, B: 0, BC: 0, C: 0, D: 0, E: 0 };

  it("writes a line per lot sized in, each carrying the stock on, as the client's report does (23-24 Apr)", () => {
    const lines = siloStockLines(ins, []);
    expect(lines.map((d) => [d.date, d.openingKg, d.inKg, d.closingKg])).toEqual([
      ["2026-04-23", 0, 17_957.2, 17_957.2],
      ["2026-04-24", 17_957.2, 30_733.05, 48_690.25],
      ["2026-04-24", 48_690.25, 33_665.7, 82_355.95],
    ]);
  });

  it("puts a day's RCN sized in before its Lots cooked, and takes the adjusted quantity out too", () => {
    const cook = { date: "2026-04-24", batchCode: "RUN-1", lotCode: "ANG26D01", factoryBin: "ANA-01", sizes: { ...none, A: 900 }, cookedKg: 900, adjustedKg: 100 };
    const lines = siloStockLines(ins, [cook]);
    expect(lines.map((d) => d.kind)).toEqual(["in", "in", "in", "cook"]);
    expect(lines[3]).toMatchObject({ lotCode: "ANG26D01", factoryBin: "ANA-01", openingKg: 82_355.95, closingKg: 81_355.95 });
  });

  it("always closes on the same total as the silo stock", () => {
    const cooks = [{ date: "2026-04-25", batchCode: "RUN-1", lotCode: "L", factoryBin: null, sizes: none, cookedKg: 1000.5, adjustedKg: 12.5 }];
    expect(siloStockLines(ins, cooks).at(-1)!.closingKg).toBeCloseTo(siloPool(loads, [{ kg: 1013 }]).stockKg, 2);
  });
});

describe("where a failed silo's nuts probably belong", () => {
  it("is the largest other size in the sample: the client's silo A+ of 28/08 is mostly A", () => {
    expect(largestOtherGrade("Ap", { Ap: "162", A: "792", AB: "46" })).toBe("A");
    expect(largestOtherGrade("A", { A: "1000" })).toBeNull();
  });
});

describe("a silo as a workbook writes it", () => {
  it("reads the report's words and the QC-2 sheet's", () => {
    expect([siloFromWord("A++"), siloFromWord(" a+ "), siloFromWord("DE"), siloFromWord("E"), siloFromWord("Z")]).toEqual(["App", "Ap", "E", "E", null]);
    expect([samplingPointFromWord("Received RCN"), samplingPointFromWord("Before Calibration"), samplingPointFromWord("AB"), samplingPointFromWord("")]).toEqual(["received", "received", "AB", null]);
  });
});

describe("the Check a silo form, field by field (4 Dec 2026)", () => {
  const ok = { date: "2026-08-28", point: "App", sampleG: "1000", nutCount: "115", grams: { App: "727", Ap: "224", A: "49" }, decision: "ok" };
  it("has no problem on a real row of the client's sheet", () => {
    expect(sizingCheckProblems(ok, "2026-12-04")).toEqual({});
  });
  it("holds back only what can't be saved, and says which field", () => {
    const p = sizingCheckProblems({ ...ok, point: "", sampleG: "", nutCount: "abc", grams: { App: "-5" }, decision: "" }, "2026-12-04");
    expect(p.point?.soft).toBe(false);
    expect(p.sampleG).toEqual({ message: "Enter the sample weight.", soft: false });
    expect(p.nutCount).toMatchObject({ soft: false, message: expect.stringMatching(/Nut count must be a number/) });
    expect(p.App).toMatchObject({ soft: false });
    expect(p.decision?.soft).toBe(false);
  });
  it("only warns on what is unusual: outside the sheet's range, a size over the sample, a total off, a date after today", () => {
    const p = sizingCheckProblems({ ...ok, date: "2026-12-05", nutCount: "500", grams: { App: "1200" } }, "2026-12-04");
    expect(Object.values(p).every((x) => x!.soft)).toBe(true);
    expect(p.nutCount!.message).toMatch(/above the usual range \(50–350 nuts per kg\)/);
    expect(p.App!.message).toMatch(/More than the whole 1,000 g sample/);
    expect(p.total!.message).toMatch(/add up to 1,200 g, not the 1,000 g sample/);
    expect(p.date!.message).toMatch(/after today/);
    expect(sizingCheckError({ ...ok, date: "2026-08-28", nutCount: "500" })).toBeNull();
  });
});
