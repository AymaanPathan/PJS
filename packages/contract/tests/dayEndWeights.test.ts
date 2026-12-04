import { describe, it, expect } from "vitest";
import { dayEndGroups, loadWeighings, productionBinStock, shareOut, takeOutError, type LoadFacts } from "../src/domain/dayEndWeights";

// The worked example agreed with the user (1 Dec 2026): on 1 Dec three pallets of 2,300 kg (19.5 kg of bags each) go into
// production bin ANA-10; at day end the empty pallets weigh 250 kg, dust 12 kg, voids 3 kg.
const pallet = (factoryBin = "ANA-10") => ({ grossKg: "2300", bags: "30", bagsKg: "19.5", factoryBin });
const A: LoadFacts = { id: "RR-1", date: "2026-12-01", pallets: [pallet(), pallet()], finalWeight: null };
const B: LoadFacts = { id: "RR-2", date: "2026-12-01", pallets: [pallet("ana-10")], finalWeight: null };
const DAY = { date: "2026-12-01", factoryBin: "ANA-10", emptyPallets: [{ weightKg: "250" }], dustKg: "12", voidsKg: "3" };

describe("a day's empty pallets, shared between the day's loads", () => {
  it("adds up to the total exactly, the last part taking what rounding left", () => {
    expect(shareOut(250, [4600, 2300])).toEqual([166.67, 83.33]);
    expect(shareOut(100, [1, 1, 1])).toEqual([33.33, 33.33, 33.34]);
    expect(shareOut(5, [])).toEqual([]);
  });

  it("groups pallets by day and production bin, whatever the spelling of the bin", () => {
    const [g] = dayEndGroups([A, B], [DAY]);
    expect(g).toMatchObject({ date: "2026-12-01", factoryBin: "ANA-10", loadIds: ["RR-1", "RR-2"] });
    // 6,900 − 58.5 − 250 = 6,591.5 net; dust and voids don't come off the warehouse's figure.
    expect(g!.totals).toMatchObject({ pallets: 3, grossKg: 6900, bagsKg: 58.5, palletKg: 250, netKg: 6591.5, dustKg: 12, voidsKg: 3 });
  });

  it("gives each load its share of the empty pallets by its gross, never its dust or voids, and the nets add up to the day's", () => {
    const w = loadWeighings([A, B], [DAY]);
    expect(w.get("RR-1")).toMatchObject({ closed: true, source: "day_end", palletKg: 166.67, netKg: 4394.33, dustKg: 0, voidsKg: 0, toSilosKg: 0, waitingFor: [] });
    expect(w.get("RR-2")).toMatchObject({ closed: true, netKg: 2197.17 });
    expect(w.get("RR-1")!.netKg + w.get("RR-2")!.netKg).toBeCloseTo(6591.5, 2);
  });

  it("moves nothing until the day-end weights are saved: the load waits for them, naming the day and bin", () => {
    const w = loadWeighings([A, B], []);
    expect(w.get("RR-1")).toMatchObject({ closed: false, palletKg: 0, waitingFor: [{ date: "2026-12-01", factoryBin: "ANA-10" }] });
    // A load into two production bins waits until both have theirs.
    const split: LoadFacts = { id: "RR-3", date: "2026-12-01", pallets: [pallet(), pallet("ANA-03B")], finalWeight: null };
    expect(loadWeighings([split], [DAY]).get("RR-3")).toMatchObject({ closed: false, waitingFor: [{ factoryBin: "ANA-03B" }] });
  });

  it("keeps a load's own final weight (before 1 Dec, or the tally sheet): straight into the silos, never shared out again", () => {
    const own: LoadFacts = { ...A, id: "RR-0", finalWeight: { emptyPallets: [{ weightKg: "100" }], dustKg: "10", voidsKg: "" } };
    expect(dayEndGroups([own], [DAY])).toEqual([]);
    expect(loadWeighings([own, B], [DAY]).get("RR-0")).toMatchObject({ closed: true, source: "load", netKg: 4461, toSilosKg: 4451 });
    // B is then alone in the day's group and takes all 250 kg of empty pallets.
    expect(loadWeighings([own, B], [DAY]).get("RR-2")).toMatchObject({ palletKg: 250, netKg: 2030.5 });
  });

  it("has no kg before a pallet is weighed", () => {
    expect(loadWeighings([{ id: "RR-9", date: "2026-12-01", pallets: [], finalWeight: null }], []).get("RR-9")).toMatchObject({ closed: false, source: "none", netKg: 0 });
  });
});

describe("a production bin's stock", () => {
  it("is the day's nets in, less that day's dust and voids, less what is taken out for calibration", () => {
    const [bin] = productionBinStock([A, B], [DAY], [{ id: 1, date: "2026-12-02", factoryBin: "ana-10", kg: "6000" }]);
    expect(bin).toMatchObject({ factoryBin: "ANA-10", inKg: 6591.5, dustKg: 12, voidsKg: 3, outKg: 6000, balanceKg: 576.5, waitingKg: 0 });
    expect(bin!.movements.map((m) => [m.date, m.kind, m.kg])).toEqual([
      ["2026-12-01", "in", 6591.5], ["2026-12-01", "dust_voids", -15], ["2026-12-02", "out", -6000],
    ]);
  });

  it("counts nothing in while the day-end weights are missing, and says how much is waiting for them", () => {
    const [bin] = productionBinStock([A, B], [], []);
    expect(bin).toMatchObject({ inKg: 0, balanceKg: 0, waitingKg: 6841.5 });
  });

  it("is never clamped: more taken out than came in shows below zero", () => {
    expect(productionBinStock([], [], [{ date: "2026-12-02", factoryBin: "ANA-10", kg: "50" }])[0]).toMatchObject({ balanceKg: -50 });
  });
});

describe("taking RCN out of a production bin", () => {
  const ok = { date: "2026-12-02", factoryBin: "ANA-10", kg: "6000" };
  it("needs a date, a bin and kg above 0", () => {
    expect(takeOutError(ok, 6576.5)).toBeNull();
    expect(takeOutError({ ...ok, date: "" }, 6576.5)).toMatch(/date/);
    expect(takeOutError({ ...ok, factoryBin: " " }, 6576.5)).toMatch(/production bin/);
    expect(takeOutError({ ...ok, kg: "" }, 6576.5)).toMatch(/Enter the kg/);
    expect(takeOutError({ ...ok, kg: "-5" }, 6576.5)).toMatch(/negative/);
    expect(takeOutError({ ...ok, kg: "0" }, 6576.5)).toMatch(/more than 0/);
  });

  // 25 Nov 2026 (team), for any bin: not more than it holds, not even by a kilo.
  it("refuses more than the production bin holds, naming the bin and both weights", () => {
    expect(takeOutError({ ...ok, kg: "6576.5" }, 6576.5)).toBeNull();
    expect(takeOutError({ ...ok, kg: "6577" }, 6576.5)).toMatch(/^Production bin ANA-10 holds 6,576.5 kg, less than the 6,577 kg taken out/);
    expect(takeOutError(ok, null)).toMatch(/holds 0 kg/);
  });
});
