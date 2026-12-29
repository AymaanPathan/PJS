import { describe, it, expect } from "vitest";
import { formatRcnReceiptId, parseSiteId } from "../src/domain/ids";
import { batchStatus } from "../src/domain/productionBatch";
import {
  askQualityProblem, btmNoProblem, qualityAt, cropYearError, cropYearProblem, moistureCheckError, moistureCheckProblems, moistureCheckRefusal, moistureKor,
  cutTestSum, qualityFigures, rcnDateProblem, rcnFutureLimit, rcnQualityStatus, rcnReceiptStages, sameBtmAndBin,
} from "../src/domain/rcnReceipt";

describe("RCN Receipt IDs", () => {
  it("are issued in the Phase 1 doc's shape, RR-YAK-2026-0001, and parse back", () => {
    expect(formatRcnReceiptId("YAK", 2026, 1)).toBe("RR-YAK-2026-0001");
    expect(parseSiteId("RR-YAK-2026-0002")).toEqual({ kind: "RR", code: "YAK", year: 2026, seq: 2 });
  });
});

describe("batch status", () => {
  it("is Open until the first load arrives, then In process", () => {
    expect(batchStatus(0)).toBe("open");
    expect(batchStatus(1)).toBe("in_process");
  });
});

describe("same BTM from the same bin", () => {
  const existing = [
    { btmNo: "120", binCode: "BIN-03B" },
    { btmNo: "121", binCode: "BIN-03B" },
    { btmNo: "120", binCode: "BIN-10" },
  ];

  it("finds the earlier receipt of that BTM from that bin only", () => {
    expect(sameBtmAndBin(existing, " 120 ", "BIN-03B")).toEqual([existing[0]]);
    expect(sameBtmAndBin(existing, "122", "BIN-03B")).toEqual([]);
  });
});

// User, 30 Nov 2026: the warehouse asks, the QFS Officer checks, the Warehouse Incharge approves, and none of it holds the
// weighing back. The quality has its own status.
describe("a load's quality status, on its own", () => {
  const ok = { status: "approved", decision: "ok" } as const;
  const hold = { status: "approved", decision: "hold" } as const;
  const pending = { status: "submitted", decision: "ok" } as const;
  const rejected = { status: "rejected", decision: "ok" } as const;

  it("is not asked until the warehouse asks, then waits for QFS, then for approval, then is OK or failed", () => {
    expect(rcnQualityStatus([], false)).toBe("not_asked");
    expect(rcnQualityStatus([], true)).toBe("asked");
    expect(rcnQualityStatus([pending], true)).toBe("pending_approval");
    expect(rcnQualityStatus([ok], false)).toBe("ok");
    expect(rcnQualityStatus([hold], false)).toBe("on_hold");
  });

  it("a rejected check leaves it with the QFS Officer while asked; a new ask after a hold waits for QFS again", () => {
    expect(rcnQualityStatus([rejected], true)).toBe("asked");
    expect(rcnQualityStatus([rejected], false)).toBe("not_asked");
    expect(rcnQualityStatus([hold, rejected], false)).toBe("on_hold");
    expect(rcnQualityStatus([hold], true)).toBe("asked");
    expect(rcnQualityStatus([hold, ok], false)).toBe("ok");
  });

  it("the QFS Officer checks only what was asked; one check waits for approval at a time; an Admin enters one directly", () => {
    expect(moistureCheckRefusal("asked", true)).toBeNull();
    expect(moistureCheckRefusal("not_asked", true)).toMatch(/hasn't asked/);
    expect(moistureCheckRefusal("ok", true)).toMatch(/hasn't asked/);
    expect(moistureCheckRefusal("pending_approval", true)).toMatch(/already waiting/);
    expect(moistureCheckRefusal("not_asked", false)).toBeNull();
    expect(moistureCheckRefusal("pending_approval", false)).toMatch(/already waiting/);
  });

  it("is asked for once at a time, and again after a result", () => {
    expect(["not_asked", "asked", "pending_approval", "ok", "on_hold"].map((q) => askQualityProblem(q as never) === null)).toEqual([true, false, false, true, true]);
  });
});

describe("moisture check form", () => {
  // The client's "2. Input RCN Quality report", BTM 1001: their own KOR (lbs) is 42.769239999999996.
  const btm1001 = { moisture: "9.8", nutCount: "180", sampleG: "1000", gkG: "230", spotG: "12", immatureG: "13", oilG: "5", rejectionG: "32", voidsG: "25", shellG: "664", fruitWasteG: "19", decision: "ok" };

  it("calculates KOR exactly as the client's sheet, and only with all three kernel grams", () => {
    expect(moistureKor(btm1001)).toBeCloseTo(42.76924, 8);
    expect(moistureKor({ gkG: "230", spotG: "12" })).toBeNull();
  });

  it("accepts the real row, and a check without a cut test", () => {
    expect(moistureCheckError(btm1001)).toBeNull();
    expect(moistureCheckError({ moisture: "8.3", nutCount: "173", decision: "hold" })).toBeNull();
  });

  it("refuses only what can't be right, and says why", () => {
    expect(moistureCheckError({ ...btm1001, moisture: "101" })).toMatch(/Moisture is above 100 %/);
    expect(moistureCheckError({ ...btm1001, moisture: "-2" })).toMatch(/can't be negative/);
    expect(moistureCheckError({ ...btm1001, moisture: "9.8x" })).toMatch(/must be a number/);
    expect(moistureCheckError({ ...btm1001, moisture: "" })).toMatch(/moisture/);
    expect(moistureCheckError({ ...btm1001, nutCount: "" })).toMatch(/nut count/);
    expect(moistureCheckError({ ...btm1001, nutCount: "180.5" })).toMatch(/whole number/);
    expect(moistureCheckError({ ...btm1001, shellG: "1200" })).toMatch(/Shell is above 1,000 g/);
    expect(moistureCheckError({ ...btm1001, sampleG: "" })).toMatch(/sample weight/);
    expect(moistureCheckError({ ...btm1001, decision: "" })).toMatch(/OK or Fail/);
  });

  // Nov 2026, the team: "all values can be saved, just warn the user". 21 % used to be refused; it is possible, so it warns.
  it("warns, and still saves, a possible value outside the quality report's usual range", () => {
    const unusual = { ...btm1001, moisture: "21", nutCount: "250", shellG: "600" };
    expect(moistureCheckError(unusual)).toBeNull();
    const p = moistureCheckProblems(unusual);
    expect(p.moisture).toMatchObject({ soft: true, message: expect.stringMatching(/above the usual range \(6\.5–10\.5 %\)/) });
    expect(p.nutCount?.soft).toBe(true);
    expect(p.shellG?.soft).toBe(true);
  });

  // 29 Dec 2026, user: "make the sample weight configurable, not fixed at 1,000 g".
  it("follows the sample typed: the same nuts as a 500 g sample give the same figures and no warning", () => {
    const half = { ...btm1001, sampleG: "500", gkG: "115", spotG: "6", immatureG: "6.5", oilG: "2.5", rejectionG: "16", voidsG: "12.5", shellG: "332", fruitWasteG: "9.5" };
    expect(moistureCheckProblems(half)).toEqual({});
    expect(cutTestSum(half)).toEqual({ totalG: 500, sampleG: 500, complete: true, warning: null });
    expect(moistureKor(half)).toBeCloseTo(42.76924, 8);
    const [f, full] = [qualityFigures(half), qualityFigures(btm1001)];
    for (const k of ["kor", "shot", "fot", "fruitWastePct", "gkYieldPct", "totalYieldPct"] as const) expect(f[k], k).toBeCloseTo(full[k]!, 8);
    // No part is heavier than its sample; a bigger sample's part may pass 1,000 g.
    expect(moistureCheckError({ ...half, shellG: "501" })).toMatch(/Shell is above 500 g/);
    expect(moistureCheckError({ ...btm1001, sampleG: "2000", shellG: "1328" })).toBeNull();
    expect(moistureKor({ ...btm1001, sampleG: "0" })).toBeNull();
  });

  it("points out parts that don't add up to the sample, without refusing them", () => {
    expect(cutTestSum(btm1001)).toMatchObject({ totalG: 1000, warning: null });
    const off = { ...btm1001, shellG: "650" };
    expect(cutTestSum(off)!.warning).toBe("The parts add up to 986 g, 14 g less than the 1,000 g sample. Please check.");
    expect(cutTestSum({ ...btm1001, sampleG: "500" })!.warning).toMatch(/1,000 g, 500 g more than the 500 g sample/);
    expect(moistureCheckError(off)).toBeNull();
    // Still being typed: said, but not complete. Nothing typed, or a value that isn't a number: nothing to add up.
    expect(cutTestSum({ sampleG: "1000", gkG: "230" })).toMatchObject({ complete: false, totalG: 230 });
    expect(cutTestSum({ sampleG: "1000" })).toBeNull();
    expect(cutTestSum({ ...btm1001, gkG: "x" })).toBeNull();
    // Parts with a decimal add up without float noise.
    expect(cutTestSum({ ...btm1001, gkG: "230.1", shellG: "663.9" })!.warning).toBeNull();
  });

  it("finds nothing to say about a real row of the quality report", () => {
    expect(moistureCheckProblems(btm1001)).toEqual({});
  });

  // 4 Dec 2026: the check at issue is judged against its own sheet (the transfer-to-production report), not the intake one.
  it("at issue, takes the transfer report's usual ranges, and the real row of that sheet saves without a word", () => {
    // The transfer report's first row, BTM 1001 at issue: moisture 8.9, nut count 172, GK 230, immature 16, spotted 13…
    const issue1001 = { moisture: "8.9", nutCount: "172", sampleG: "1000", gkG: "230", immatureG: "16", spotG: "13", rejectionG: "20", oilG: "0", voidsG: "25", shellG: "690", decision: "ok" };
    expect(moistureCheckProblems(issue1001, "issue")).toEqual({});
    // 10.8 % is usual at issue (up to 11 %) but above the intake sheet's 10.5 %.
    expect(moistureCheckProblems({ ...issue1001, moisture: "10.8" }, "issue").moisture).toBeUndefined();
    expect(moistureCheckProblems({ ...issue1001, moisture: "10.8" }, "intake").moisture?.soft).toBe(true);
  });
});

describe("a load's slip", () => {
  it("takes the BTM number as the sheets have it, warns at anything but digits, refuses what can't be one", () => {
    expect(btmNoProblem("112")).toBeUndefined();
    expect(btmNoProblem("BTM-112")?.soft).toBe(true);
    expect(btmNoProblem("")).toMatchObject({ soft: false, message: expect.stringMatching(/BTM number/) });
    expect(btmNoProblem("11 2")?.soft).toBe(false);
    expect(btmNoProblem("112#")?.soft).toBe(false);
  });

  // User, 2 Dec 2026: "user can't select for future". The load's date decides its day-end weights.
  it("refuses a date in the future, and points out a crop year far from the date without refusing it", () => {
    expect(rcnDateProblem("2026-11-30", "2026-11-30")).toBeUndefined();
    expect(rcnDateProblem("2026-11-29", "2026-11-30")).toBeUndefined();
    expect(rcnDateProblem("2026-12-01", "2026-11-30")).toMatchObject({ soft: false, message: "A load can't be dated in the future." });
    expect(rcnFutureLimit("2026-11-30")).toBe("2026-12-01");
    expect(rcnFutureLimit("2026-12-31")).toBe("2027-01-01");
    expect(rcnDateProblem("", "2026-11-30")?.soft).toBe(false);
    expect(cropYearProblem("2026", "2026-07-20")).toBeUndefined();
    expect(cropYearProblem("2023", "2026-07-20")?.soft).toBe(true);
    expect(cropYearProblem("26", "2026-07-20")?.soft).toBe(false);
  });
});

describe("the quality report's own figures", () => {
  it("match the client's sheet to the last decimal (BTM 1001, row 3 of \"2. Input RCN Quality report\")", () => {
    const f = qualityFigures({ sampleG: "1000", gkG: "230", spotG: "12", immatureG: "13", oilG: "5", rejectionG: "32", voidsG: "25", shellG: "664", fruitWasteG: "19" });
    expect(f.kor).toBeCloseTo(42.76924, 8);
    expect(f.shot).toBeCloseTo(44.97384, 8);
    expect(f.fot).toBeCloseTo(51.499456, 8);
    expect(f.fruitWastePct).toBeCloseTo(1.9, 8);
    expect(f.gkYieldPct).toBeCloseTo(25.5, 8);
    expect(f.totalYieldPct).toBeCloseTo(29.2, 8);
  });

  it("leave a figure blank until every part it needs is there", () => {
    const f = qualityFigures({ sampleG: "1000", gkG: "230", spotG: "12", immatureG: "13" });
    expect(f.shot).toBeCloseTo(44.97384, 8);
    expect([f.fot, f.totalYieldPct, f.fruitWastePct]).toEqual([null, null, null]);
  });
});

describe("crop year", () => {
  it("is a four-digit year, or blank", () => {
    expect(cropYearError("2026")).toBeNull();
    expect(cropYearError("")).toBeNull();
    expect(cropYearError("26")).toMatch(/should be a year/);
    expect(cropYearError("2026/27")).toMatch(/should be a year/);
  });
});

describe("an RCN receipt's stages, each on its own (30 Nov 2026)", () => {
  type Q = "not_asked" | "asked" | "pending_approval" | "ok" | "on_hold";
  const r = (o: { quality?: Q; pallets?: number; closed?: boolean } = {}) =>
    rcnReceiptStages({ quality: o.quality ?? "not_asked", pallets: Array(o.pallets ?? 0).fill({}), closed: o.closed ?? false });

  it("a new load: recorded, nothing else done, no step ahead of another", () => {
    expect(r()).toEqual({ receipt: "done", moisture: "todo", pallets: "todo", final_weight: "todo" });
  });

  it("each step is done by what it holds, whatever the others hold: weighed and its day-end weights saved before any quality check", () => {
    expect(r({ pallets: 3, closed: true })).toEqual({ receipt: "done", moisture: "todo", pallets: "done", final_weight: "done" });
    expect(r({ quality: "ok" })).toMatchObject({ moisture: "done", pallets: "todo" });
  });

  it("a quality check asked for, or waiting for approval, is waiting; a failed one is still to do", () => {
    expect(r({ quality: "asked" }).moisture).toBe("waiting");
    expect(r({ quality: "pending_approval" }).moisture).toBe("waiting");
    expect(r({ quality: "on_hold", pallets: 1 }).moisture).toBe("todo");
  });
});

describe("a load's quality at intake and at issue (4 Dec 2026)", () => {
  it("reads each point's own checks, quality and ask", () => {
    const r = { moistureChecks: ["intake check"], quality: "ok" as const, qualityRequest: null, issueChecks: [], issueQuality: "asked" as const, issueQualityRequest: { id: 7 } };
    expect(qualityAt(r, "intake")).toEqual({ checks: ["intake check"], quality: "ok", request: null });
    expect(qualityAt(r, "issue")).toEqual({ checks: [], quality: "asked", request: { id: 7 } });
  });
});
