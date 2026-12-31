import { describe, expect, it } from "vitest";
import { issueDifference, newRcnIssue, withRcnType, rcnIssueError, rcnIssueFigures, rcnIssueProblems, rcnIssueWorkedOut, type RcnIssueValues } from "../src/domain/rcnIssue.js";

// The client's transfer-to-production report, first row: BTM 1001 from BIN-013, dried in ANA-01.
const btm1001: Partial<RcnIssueValues> = {
  rcnType: "Dry RCN", binStatus: "Running", dryBin: "ANA-01", bagsInStock: "644", bags: "644", avgBagKg: "0.69",
  pallets: "25", avgPalletKg: "71.32", grossKg: "48375",
};

describe("the warehouse's issue of a load (transfer-to-production report)", () => {
  it("works out the sheet's own columns: bag weight, pallet weight, and the net less the bags only", () => {
    expect(rcnIssueFigures(btm1001)).toEqual({ bagsKg: 444.36, palletKg: 1783, netKg: 47930.64 });
    // BTM 1004: 614 bags × 0.617 = 378.838; 44,380 − 378.838 = 44,001.162, as in the sheet.
    expect(rcnIssueFigures({ bags: "614", avgBagKg: "0.617", grossKg: "44380" })).toMatchObject({ bagsKg: 378.838, netKg: 44001.162 });
    expect(rcnIssueFigures({ grossKg: "44380" })).toEqual({ bagsKg: null, palletKg: null, netKg: null });
  });

  it("saves the real row with no problem at all", () => {
    expect(rcnIssueProblems(btm1001)).toEqual({});
  });

  // 7 Dec 2026, user: "all the fields are mandatory ... remark is optional".
  it("needs every typed value but the remarks; the worked-out figures fill themselves", () => {
    const p = rcnIssueProblems({});
    expect(Object.keys(p).sort()).toEqual(["avgBagKg", "avgPalletKg", "bags", "bagsInStock", "binStatus", "dryBin", "pallets", "rcnType"]);
    expect(Object.values(p).every((x) => x && !x.soft)).toBe(true);
    expect(rcnIssueError({ ...btm1001, rcnType: "" })).toMatch(/Choose the rcn/);
    // An undried load was never in a drying bin.
    expect(rcnIssueProblems({ ...btm1001, rcnType: "Undried RCN", dryBin: "" })).toEqual({});
  });

  // 29 Dec 2026, user: "warehouse dont know gross weight and net weight".
  it("saves without a gross weight, and then has no net of its own", () => {
    const { grossKg: _gross, ...typed } = btm1001;
    expect(rcnIssueProblems(typed)).toEqual({});
    expect(rcnIssueFigures(typed)).toEqual({ bagsKg: 444.36, palletKg: 1783, netKg: null });
  });

  it("a figure typed over the worked-out one wins, and the net comes off the bags weight in force", () => {
    expect(rcnIssueFigures({ ...btm1001, bagsKgTyped: "450" })).toEqual({ bagsKg: 450, palletKg: 1783, netKg: 47925 });
    expect(rcnIssueFigures({ ...btm1001, palletKgTyped: "1800", netKgTyped: "47900" })).toEqual({ bagsKg: 444.36, palletKg: 1800, netKg: 47900 });
    expect(rcnIssueWorkedOut({ ...btm1001, bagsKgTyped: "450" })).toEqual({ bagsKg: 444.36, palletKg: 1783, netKg: 47925 });
    expect(rcnIssueProblems({ ...btm1001, netKgTyped: "abc" }).netKgTyped).toMatchObject({ soft: false });
  });

  it("refuses what can't be: a choice off the list, not a number, part of a bag, a negative", () => {
    for (const [field, value] of [
      ["rcnType", "Wet"], ["binStatus", "Open"], ["grossKg", "abc"], ["bags", "644.5"], ["pallets", "-1"],
    ] as const) {
      expect(rcnIssueProblems({ ...btm1001, [field]: value })[field], `${field}=${value}`).toMatchObject({ soft: false });
    }
    expect(rcnIssueError({ ...btm1001, remarks: "x".repeat(501) })).toMatch(/too long/);
  });

  it("only warns on what is possible but unusual, and on values that don't agree", () => {
    expect(rcnIssueProblems({ ...btm1001, avgBagKg: "1" }).avgBagKg).toMatchObject({ soft: true });
    expect(rcnIssueProblems({ ...btm1001, bagsInStock: "600" }).bags).toMatchObject({ soft: true, message: expect.stringMatching(/than in stock/) });
    expect(rcnIssueProblems({ ...btm1001, grossKg: "400" }).grossKg).toMatchObject({ soft: true });
    expect(rcnIssueError({ ...btm1001, avgBagKg: "1", bagsInStock: "600" })).toBeNull();
  });

  it("issued vs received is received − issued, from the client's own rows, and waits for both", () => {
    // BTM 1005: issued 44,434.9 kg, received 44,720 kg, "Diff in Issue" 285.1.
    expect(issueDifference(44434.9, { closed: true, netKg: 44720 })).toBe(285.1);
    // BTM 1010: issued 41,013.83, received 40,690.13 — production weighed less.
    expect(issueDifference(41013.83, { closed: true, netKg: 40690.13 })).toBe(-323.7);
    expect(issueDifference(null, { closed: true, netKg: 44720 })).toBeNull();
    expect(issueDifference(44434.9, { closed: false, netKg: 0 })).toBeNull();
  });
});

// 31 Dec 2026, user: RCN, bin status and dry bin are filled in from the start, and can be changed.
describe("a new issue's defaults", () => {
  it("starts as dry RCN, running, dried in the source bin, with the rest blank", () => {
    const { rcnType, binStatus, dryBin, ...rest } = newRcnIssue("BIN-011");
    expect([rcnType, binStatus, dryBin]).toEqual(["Dry RCN", "Running", "BIN-011"]);
    expect(Object.values(rest).every((x) => x === "")).toBe(true);
  });

  it("never saves the filled-in dry bin on undried RCN, and puts it back on dry", () => {
    const undried = withRcnType(newRcnIssue("BIN-011"), "Undried RCN", "BIN-011");
    expect(undried).toMatchObject({ rcnType: "Undried RCN", dryBin: "" });
    expect(withRcnType(undried, "Dry RCN", "BIN-011").dryBin).toBe("BIN-011");
  });

  it("leaves a dry bin the user typed alone", () => {
    const typed = { ...newRcnIssue("BIN-011"), dryBin: "ANA-80" };
    expect(withRcnType(typed, "Undried RCN", "BIN-011").dryBin).toBe("ANA-80");
    expect(withRcnType(typed, "Dry RCN", "BIN-011").dryBin).toBe("ANA-80");
  });
});
