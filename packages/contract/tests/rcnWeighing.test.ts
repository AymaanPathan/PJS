import { describe, it, expect } from "vitest";
import { rcnReceiptStatus } from "../src/domain/rcnReceipt";
import { JUTE_BAG_KG, emptyPalletCountNote, finalWeightError, finalWeightProblems, palletBagsKg, palletError, palletProblems, weighingTotals } from "../src/domain/rcnWeighing";

/**
 * BTM 130 exactly as in the client's "19. RCN Receipts Tally Sheet" (Online sheet, 17/08/2026, BIN-10 → ANA-10):
 * 45 pallets as [gross kg, bags], the ten empty-pallet weighings, dust 925.7 and voids 0.5. Their own pivot
 * (Sheet1) gives gross 102,017.8, bags weight 848.9, pallet weight 3,159.2 and net 98,009.7 for it.
 */
const BTM_130: [number, number][] = [[2308.9, 30], [2270.3, 31], [964.8, 12], [2429, 29], [2368.3, 30], [2049.2, 28], [2228.6, 30], [2418.5, 30], [2490.7, 30], [2333.2, 30], [2806.4, 35], [1852, 24], [2510.2, 30], [2259.3, 30], [2300.8, 30], [2490.9, 30], [2457.2, 32], [2255, 30], [2306.4, 29], [2318.7, 30], [2461.8, 30], [2372.7, 30], [2257, 29], [2388.1, 31], [2609.3, 34], [2047.9, 25], [2182.1, 30], [2495.2, 31], [2322.3, 30], [1844.9, 24], [1959.4, 24], [2297.8, 30], [2183.9, 31], [1205.2, 15], [2558.2, 31], [2380.3, 35], [2394, 30], [2456.4, 30], [2288.7, 30], [2406.8, 30], [2523.4, 30], [2296, 31], [2375.3, 30], [2246.7, 30], [2046, 25]];
const BTM_130_EMPTY = [374.3, 211.2, 219.9, 221.4, 394.9, 445.8, 214.2, 452.1, 300, 325.4];

const pallets = BTM_130.map(([g, b]) => ({ grossKg: String(g), bags: String(b) }));
const emptyPallets = BTM_130_EMPTY.map((w) => ({ weightKg: String(w), count: "" }));

describe("weighing totals, as the client's tally sheet", () => {
  it("reproduces their pivot for BTM 130 to the decimal", () => {
    expect(weighingTotals(pallets, { emptyPallets, dustKg: "925.7", voidsKg: "0.5" })).toEqual({
      pallets: 45,
      bags: 1306,
      grossKg: 102017.8,
      bagsKg: 848.9,
      palletKg: 3159.2,
      netKg: 98009.7,
      dustKg: 925.7,
      voidsKg: 0.5,
      toSilosKg: 97083.5,
    });
  });

  it("gives a running total while pallets are still being weighed", () => {
    const t = weighingTotals(pallets.slice(0, 2));
    expect(t).toMatchObject({ pallets: 2, bags: 61, grossKg: 4579.2, bagsKg: 39.65, palletKg: 0, netKg: 4539.55, toSilosKg: 4539.55 });
  });

  it("treats blank dust and voids as not recorded (BTM 131 onward has none)", () => {
    expect(weighingTotals(pallets, { emptyPallets }).toSilosKg).toBe(98009.7);
  });

  // User, 1 Dec 2026: "Bags Weight (kg) should be manual". The pallets above have none typed, as every pallet weighed before
  // that day: they keep the sheet's =J*0.65, which is why BTM 130 still matches the client's pivot to the decimal.
  it("takes each pallet's bags' weight as typed, and the sheet's bags × 0.65 only where none was typed", () => {
    expect(palletBagsKg({ bags: "30" })).toBeCloseTo(30 * JUTE_BAG_KG);
    expect(palletBagsKg({ bags: "30", bagsKg: "" })).toBeCloseTo(19.5);
    expect(palletBagsKg({ bags: "30", bagsKg: null })).toBeCloseTo(19.5);
    expect(palletBagsKg({ bags: "30", bagsKg: "21" })).toBe(21);
    // One typed (21 kg for 30 bags), one from before (31 × 0.65 = 20.15): 41.15 kg of bags, off 4,579.2 kg gross.
    const mixed = [{ grossKg: "2308.9", bags: "30", bagsKg: "21" }, { grossKg: "2270.3", bags: "31" }];
    expect(weighingTotals(mixed)).toMatchObject({ bags: 61, grossKg: 4579.2, bagsKg: 41.15, netKg: 4538.05 });
  });
});

describe("pallet form", () => {
  const ok = { grossKg: "2308.9", bags: "30", bagsKg: "19.5", factoryBin: "ANA-10" };

  it("finds nothing to say about a real row", () => expect(palletProblems(ok)).toEqual({}));

  it("never refuses a real pallet of BTM 130, the light part-pallets included", () => {
    for (const [g, b] of BTM_130) expect(palletError({ grossKg: String(g), bags: String(b), bagsKg: String(b * JUTE_BAG_KG), factoryBin: "ANA-10" })).toBeNull();
  });

  it("refuses what can't be a pallet, and says why", () => {
    expect(palletError({ ...ok, grossKg: "" })).toMatch(/gross weight/);
    expect(palletError({ ...ok, grossKg: "0" })).toMatch(/more than 0/);
    expect(palletError({ ...ok, grossKg: "-5" })).toMatch(/can't be negative/);
    expect(palletError({ ...ok, grossKg: "23o8" })).toMatch(/must be a number/);
    expect(palletError({ ...ok, bags: "30.5" })).toMatch(/whole number/);
    expect(palletError({ ...ok, factoryBin: " " })).toMatch(/production bin/);
    expect(palletError({ ...ok, factoryBin: "ANA 10" })).toMatch(/Letters, numbers/);
    // Not asked per pallet: the day's total is typed at day end (user, 29 Dec 2026). One given must still be a weight.
    for (const bagsKg of ["", undefined]) expect(palletProblems({ ...ok, bagsKg })).toEqual({});
    expect(palletError({ ...ok, bagsKg: "-2" })).toMatch(/can't be negative/);
    expect(palletError({ ...ok, bagsKg: "0" })).toMatch(/more than 0/);
  });

  it("warns, and still saves, bags that weigh as much as the whole pallet", () => {
    expect(palletProblems({ ...ok, bagsKg: "2308.9" }).bagsKg).toMatchObject({ soft: true, message: expect.stringMatching(/as much as the whole pallet/) });
    expect(palletError({ ...ok, bagsKg: "2308.9" })).toBeNull();
  });

  it("warns, and still saves, a weight or bag count outside the tally sheet's usual, or one that doesn't fit the bags", () => {
    expect(palletProblems({ ...ok, grossKg: "3500" }).grossKg).toMatchObject({ soft: true, message: expect.stringMatching(/usual range \(1,700–2,900 kg\)/) });
    expect(palletProblems({ ...ok, bags: "45" }).bags?.soft).toBe(true);
    // 2,000 kg on 20 bags is 100 kg a bag: a slip in one of the two.
    expect(palletProblems({ ...ok, grossKg: "2000", bags: "20" }).grossKg).toMatchObject({ soft: true, message: expect.stringMatching(/100 kg in each bag/) });
    expect(palletError({ ...ok, grossKg: "3500", bags: "45" })).toBeNull();
  });
});

describe("final weight form", () => {
  it("needs a weighed pallet and the empty pallets' weight; dust and voids are optional", () => {
    expect(finalWeightError({ emptyPallets }, [])).toMatch(/at least one pallet/);
    expect(finalWeightError({ emptyPallets: [] }, pallets)).toMatch(/empty pallets' weight/);
    expect(finalWeightError({ emptyPallets: [{ weightKg: "", count: "" }] }, pallets)).toMatch(/empty pallets' weight/);
    expect(finalWeightError({ emptyPallets }, pallets)).toBeNull();
    expect(finalWeightError({ emptyPallets, dustKg: "925.7", voidsKg: "0.5" }, pallets)).toBeNull();
  });

  // 29 Dec 2026, user: "production team will add total jute bags weight on the day end".
  it("needs the total jute bags' weight at day end, and points out one that isn't usual for that many bags", () => {
    const day = (bagsKg?: string) => finalWeightProblems({ emptyPallets, bagsKg }, [{ grossKg: "2300", bags: "30" }, { grossKg: "2310", bags: "70" }], { dayEnd: true }).bagsKg;
    expect(day("65")).toBeUndefined();
    for (const blank of [undefined, " "]) expect(day(blank)).toMatchObject({ soft: false, message: "Enter the total jute bags weight." });
    // One bag's weight typed for all of them.
    expect(day("0.65")).toMatchObject({ soft: true, message: "100 empty bags usually weigh 62–73 kg together. Please check." });
    expect(finalWeightError({ emptyPallets, bagsKg: "0.65" }, pallets, { dayEnd: true })).toBeNull();
    expect(finalWeightError({ emptyPallets }, pallets, { dayEnd: true })).toMatch(/total jute bags weight/);
    // An uploaded load's are its pallets' own.
    expect(finalWeightError({ emptyPallets }, pallets)).toBeNull();
  });

  // BTM 109 typed its 75 pallets as one 5,305.6 kg; BTM 130 weighed its 45 in ten groups. Both are right.
  it("judges the empty pallets' total at day end, typed as one figure or in groups", () => {
    const of = (n: number) => Array.from({ length: n }, () => ({ grossKg: "2300", bags: "30" }));
    const day = (weights: string[], n: number) => finalWeightProblems({ emptyPallets: weights.map((weightKg) => ({ weightKg })), bagsKg: "1" }, of(n), { dayEnd: true });
    const groups = ["374.3", "211.2", "219.9", "221.4", "394.9", "445.8", "214.2", "452.1", "300", "325.4"];
    for (const p of [day(["5305.6"], 75), day(groups, 45), day([...groups, ""], 45)]) {
      expect(p.palletsKg).toBeUndefined();
      expect(p.stacks.every((s) => !s.weightKg)).toBe(true);
    }
    expect(day(["300"], 1).palletsKg).toMatchObject({ soft: true, message: "1 empty pallet usually weighs 66–80 kg. Please check." });
  });

  it("refuses bad numbers", () => {
    expect(finalWeightError({ emptyPallets: [{ weightKg: "-3" }] }, pallets)).toMatch(/can't be negative/);
    expect(finalWeightError({ emptyPallets: [{ weightKg: "0" }] }, pallets)).toMatch(/more than 0/);
    expect(finalWeightError({ emptyPallets: [{ weightKg: "300", count: "4.5" }] }, pallets)).toMatch(/whole number/);
    expect(finalWeightError({ emptyPallets, dustKg: "-1" }, pallets)).toMatch(/Dust/);
  });

  it("warns, and still saves, an unusual weighing and figures that can't add up", () => {
    expect(finalWeightProblems({ emptyPallets: [{ weightKg: "1500" }] }, pallets).stacks[0]?.weightKg?.soft).toBe(true);
    const heavyDust = finalWeightProblems({ emptyPallets, dustKg: "99000" }, pallets);
    expect(heavyDust.form).toMatchObject({ soft: true, message: expect.stringMatching(/more than the net weight/) });
    expect(finalWeightError({ emptyPallets, dustKg: "99000" }, pallets)).toBeNull();
    expect(finalWeightProblems({ emptyPallets: [{ weightKg: "200000" }] }, pallets).form?.message).toMatch(/as much as the whole gross weight/);
  });

  it("notes, without refusing, empty-pallet counts that don't match the pallets weighed", () => {
    expect(emptyPalletCountNote([{ weightKg: "300", count: "20" }, { weightKg: "400", count: "25" }], 45)).toBeNull();
    expect(emptyPalletCountNote([{ weightKg: "300", count: "20" }], 45)).toMatch(/add up to 20, but 45 pallets were weighed/);
    expect(emptyPalletCountNote(emptyPallets, 45)).toBeNull(); // no counts typed, as in the Online sheet
  });
});

describe("receipt status through weighing", () => {
  // 1 Dec 2026: no acceptance after the weighing; the saved final weight is what puts the load in the silos.
  it("waits for weighing, is weighing once a pallet is on, and is Calibrated (in the silos) once the final weight is saved", () => {
    expect(rcnReceiptStatus({ pallets: 0, finalised: false })).toBe("waiting_for_weighing");
    expect(rcnReceiptStatus({ pallets: 3, finalised: false })).toBe("weighing");
    expect(rcnReceiptStatus({ pallets: 3, finalised: true })).toBe("calibrated");
  });
});
