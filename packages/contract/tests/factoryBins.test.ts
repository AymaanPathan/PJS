import { describe, it, expect } from "vitest";
import { factoryBinCode, factoryBinKey, factoryBinProblem } from "../src/domain/factoryBins";

// 8 Dec 2026, user: the factory's list of production bins, one entry per bin. The client's own sheets write one bin two
// ways (ANA-3B / ANA-03B, ANA-2A / ANA-02A); the list must not let that happen again.
describe("a factory's production bins", () => {
  it("keeps a bin in one spelling: trimmed, capitals, no spaces", () => {
    expect(factoryBinCode(" ana-10 ")).toBe("ANA-10");
    expect(factoryBinCode("ana 10")).toBe("ANA10");
  });

  it("counts a number's leading zeros as the same bin", () => {
    expect(factoryBinKey("ANA-03B")).toBe(factoryBinKey("ana-3b"));
    expect(factoryBinKey("ANA-02A")).toBe(factoryBinKey("ANA-2A"));
    expect(factoryBinKey("ANA-10")).not.toBe(factoryBinKey("ANA-1"));
  });

  it("refuses a bin already in the list, or another spelling of it, and says which", () => {
    const list = ["ANA-03B", "ANA-10"];
    expect(factoryBinProblem("ANA-12", list)).toBeNull();
    expect(factoryBinProblem("ana-10", list)).toBe("ANA-10 is already in the list.");
    expect(factoryBinProblem("ANA-3B", list)).toBe("ANA-3B is the same bin as ANA-03B, already in the list.");
  });

  it("needs a name in letters, numbers, - and /", () => {
    expect(factoryBinProblem("  ", [])).toMatch(/Enter the production bin's name/);
    expect(factoryBinProblem("ANA_10", [])).toMatch(/letters, numbers, - and \//);
    expect(factoryBinProblem("ANA-03B/10/16", [])).toBeNull();
    expect(factoryBinProblem("A".repeat(21), [])).toMatch(/at most 20/);
  });
});
