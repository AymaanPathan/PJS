import { describe, expect, it } from "vitest";
import { issueDifference, rcnIssueError, rcnIssueFigures, rcnIssueProblems, type RcnIssueValues } from "../src/domain/rcnIssue.js";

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

  it("needs the two choices and what the net is made of; the rest is optional", () => {
    const p = rcnIssueProblems({});
    expect(Object.keys(p).sort()).toEqual(["avgBagKg", "bags", "binStatus", "grossKg", "rcnType"]);
    expect(Object.values(p).every((x) => x && !x.soft)).toBe(true);
    expect(rcnIssueError({ ...btm1001, rcnType: "" })).toMatch(/Choose the rcn/);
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
