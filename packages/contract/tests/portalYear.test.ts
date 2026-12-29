import { describe, expect, it } from "vitest";
import { currentPortalYear, nextYearToOpen, splitYear } from "../src/domain/portalYear";
import { carriedInMovements, carriedOutMovements, undoCarryProblem, yearCarryProblems } from "../src/domain/yearCarry";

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

describe("stock brought from last year", () => {
  const draft = { binCode: "BIN-007", kg: "1000", date: "2027-01-05" };
  it("may be all or part of what the Bin holds, never more, and never dated ahead", () => {
    expect(yearCarryProblems(2026, 1000, draft, "2027-01-05")).toEqual({});
    expect(yearCarryProblems(2026, 999, draft, "2027-01-05").kg).toContain("holds 999 kg in 2026");
    expect(yearCarryProblems(2026, 1000, { ...draft, kg: "0" }, "2027-01-05").kg).toBeTruthy();
    expect(yearCarryProblems(2026, 1000, { ...draft, kg: "abc" }, "2027-01-05").kg).toBeTruthy();
    expect(yearCarryProblems(2026, 1000, draft, "2027-01-04").date).toBeTruthy();
  });
  it("leaves the old year by exactly what enters the new one", () => {
    const c = [{ id: 1, fromYear: 2026, binCode: "BIN-007", kg: 1000, date: "2027-01-05" }];
    expect(carriedInMovements(c)[0]!.kg + carriedOutMovements(c)[0]!.kg).toBe(0);
    expect(carriedOutMovements(c)[0]!.ref).toBe("To 2027");
  });
  it("can't be put back once some was used", () => {
    expect(undoCarryProblem({ binCode: "BIN-007", kg: 1000 }, 1000)).toBeNull();
    expect(undoCarryProblem({ binCode: "BIN-007", kg: 1000 }, 400)).toContain("already used");
  });
});
