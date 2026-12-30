import { describe, expect, it } from "vitest";
import { currentPortalYear, nextYearToOpen, splitYear } from "../src/domain/portalYear";
import { warehouseBinStock, type BinMovement } from "../src/domain/productionBatch";
import { carriedInMovements, carriedLeft, carriedOutMovements, notWeighedProblem, stockByYear, undoCarryProblem, yearCarryProblems, type YearCarry } from "../src/domain/yearCarry";

describe("the year in an address", () => {
  it("is taken off the front, and only when it is a whole part of the path", () => {
    expect(splitYear("/2027/api/receipts?page=2")).toEqual({ year: 2027, rest: "/api/receipts?page=2" });
    expect(splitYear("/2027")).toEqual({ year: 2027, rest: "/" });
    expect(splitYear("/bouake/receipts")).toEqual({ year: null, rest: "/bouake/receipts" });
    expect(splitYear("/20271/x").year).toBeNull();
    expect(splitYear("/bouake/2027").year).toBeNull();
  });
});

describe("which year the app opens on", () => {
  it("is the calendar year once it is open; one opened early waits for its January", () => {
    expect(currentPortalYear([2026, 2027], 2026)).toBe(2026);
    expect(currentPortalYear([2026, 2027], 2027)).toBe(2027);
    expect(currentPortalYear([2026], 2027)).toBe(2026);
  });
  it("years open one after another", () => {
    expect(nextYearToOpen([2026])).toBe(2027);
    expect(nextYearToOpen([2026, 2027, 2028])).toBe(2029);
  });
});

describe("stock moved from an earlier year", () => {
  const draft = { binCode: "BIN-007", kg: "1000", date: "2027-01-05" };
  it("may be all or part of what the Bin holds, never more, and never dated ahead", () => {
    expect(yearCarryProblems(2026, 1000, draft, "2027-01-05")).toEqual({});
    expect(yearCarryProblems(2026, 999, draft, "2027-01-05").kg).toContain("holds 999 kg from 2026");
    expect(yearCarryProblems(2026, 1000, { ...draft, kg: "0" }, "2027-01-05").kg).toBeTruthy();
    expect(yearCarryProblems(2026, 1000, { ...draft, kg: "abc" }, "2027-01-05").kg).toBeTruthy();
    expect(yearCarryProblems(2026, 1000, draft, "2027-01-04").date).toBeTruthy();
  });
  it("leaves the old year by exactly what enters the new one", () => {
    const c = [{ id: 1, fromYear: 2026, stockYear: 2026, toYear: 2028, binCode: "BIN-007", kg: 1000, date: "2027-01-05" }];
    expect(carriedInMovements(c)[0]!.kg + carriedOutMovements(c)[0]!.kg).toBe(0);
    expect(carriedOutMovements(c)[0]!.ref).toBe("To 2028");
    expect(carriedOutMovements([{ ...c[0]!, fromYear: 2027 }])[0]!.ref).toBe("To 2028 (2026 stock)");
  });
  it("waits for the loads production hasn't weighed", () => {
    expect(notWeighedProblem("BIN-007", [])).toBeNull();
    expect(notWeighedProblem("BIN-007", ["245"])).toMatch(/^A load from Bin BIN-007 went to production and is not weighed yet \(BTM 245\)\. Ask the Production Incharge/);
    expect(notWeighedProblem("BIN-007", ["245", "246"])).toMatch(/^2 loads .* are not weighed yet \(BTM 245, 246\)/);
  });
  it("can't be put back once some was used", () => {
    expect(undoCarryProblem({ binCode: "BIN-007", kg: 1000, stockYear: 2026 }, 1000)).toBeNull();
    expect(undoCarryProblem({ binCode: "BIN-007", kg: 1000, stockYear: 2026 }, 400)).toContain("already used");
  });
});

describe("whose RCN is left in a Bin of 2028 that holds several years'", () => {
  const BIN = "BIN-01B";
  const c = (stockYear: number, kg: number, date = "2028-01-05", over: Partial<YearCarry> = {}): YearCarry =>
    ({ id: stockYear, fromYear: stockYear, stockYear, toYear: 2028, binCode: BIN, kg, moisture: 10, kor: 44, date, carriedBy: null, ...over });
  const mv = (kind: BinMovement["kind"], kg: number, date: string): BinMovement => ({ binCode: BIN, kg, kind, ref: "x", date });
  /** [year, kg] for each year in the Bin, its own included, always adding up to the Bin. */
  const left = (into: YearCarry[], issued: [number, string][], moves: BinMovement[] = [], outOf: YearCarry[] = []) => {
    const bin = warehouseBinStock([], [], new Map(), issued.map(([netKg, date]) => ({ binCode: BIN, netKg, date })), [...moves, ...carriedInMovements(into), ...carriedOutMovements(outOf)]).get(BIN)!;
    bin.carried = carriedLeft(bin, into, outOf);
    const parts = stockByYear(2028, bin);
    expect(parts.reduce((a, p) => a + p.kg, 0)).toBeCloseTo(Math.max(0, bin.kg), 2);
    return parts.map((p) => [p.stockYear, p.kg]);
  };
  const both = [c(2027, 120000), c(2026, 40000)];
  const own = mv("bin_in", 10000, "2028-01-02");

  it("counts the oldest as used first", () => {
    expect(left(both, [])).toEqual([[2026, 40000], [2027, 120000]]);
    expect(left(both, [[30000, "2028-02-01"]])).toEqual([[2026, 10000], [2027, 120000]]);
    expect(left(both, [[50000, "2028-02-01"]])).toEqual([[2027, 110000]]);
    expect(left(both, [[165000, "2028-02-01"]], [own])).toEqual([[2028, 5000]]);
    expect(left(both, [[170000, "2028-02-01"]], [own])).toEqual([]);
  });
  it("never counts as used what was moved in after", () => {
    expect(left([c(2026, 40000, "2028-03-01")], [[8000, "2028-02-01"]], [own])).toEqual([[2026, 40000], [2028, 2000]]);
  });
  it("loses to sun drying only what didn't come back", () => {
    const out = mv("drying_out", -40000, "2028-02-01");
    expect(left(both, [], [out])).toEqual([[2027, 120000]]);
    expect(left(both, [], [out, mv("drying_back", 38000, "2028-02-05")])).toEqual([[2026, 38000], [2027, 120000]]);
  });
  it("takes from the year named when it is moved on again", () => {
    expect(left(both, [], [], [c(2027, 100000, "2029-01-05", { fromYear: 2028, toYear: 2029 })])).toEqual([[2026, 40000], [2027, 20000]]);
  });
  it("never says more than the Bin holds, below zero included", () => {
    expect(left([c(2026, 40000, "2028-03-01")], [[15000, "2028-02-01"]])).toEqual([[2026, 25000]]);
    expect(left(both, [[200000, "2028-02-01"]])).toEqual([]);
  });
});
