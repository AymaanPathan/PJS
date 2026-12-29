import { describe, it, expect } from "vitest";
import { dayEndGroups, loadWeighings, productionBinDays, productionBinStock, shareOut, splitTakeOut, takeOutError, takeOutShares, takeOutsError, type LoadFacts } from "../src/domain/dayEndWeights";
import { binStockLedger, binStockNow } from "../src/domain/binStockReport";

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

  // 29 Dec 2026, user: a jute bag weight field on the day-end weights.
  it("takes the bags' weight typed at day end over the pallets' own, shared between the loads so they still add up to it", () => {
    const day = { ...DAY, bagsKg: "60" };
    expect(dayEndGroups([A, B], [day])[0]!.totals).toMatchObject({ bagsKg: 60, netKg: 6590 });
    const w = loadWeighings([A, B], [day]);
    expect([w.get("RR-1")!.bagsKg, w.get("RR-2")!.bagsKg]).toEqual([40, 20]);
    expect(w.get("RR-1")!.netKg + w.get("RR-2")!.netKg).toBeCloseTo(6590, 2);
    expect(productionBinStock([A, B], [day], [])[0]).toMatchObject({ inKg: 6590, balanceKg: 6575 });
    // Blank, or not recorded: the pallets' own, as before.
    for (const bagsKg of ["", null]) expect(dayEndGroups([A, B], [{ ...DAY, bagsKg }])[0]!.totals.bagsKg).toBe(58.5);
    // Only this bin's pallets move: the load's other bin keeps its own bags.
    const split: LoadFacts = { id: "RR-3", date: "2026-12-01", pallets: [pallet(), pallet("ANA-03B")], finalWeight: null };
    expect(loadWeighings([split], [{ ...DAY, bagsKg: "25" }]).get("RR-3")!.bagsKg).toBe(44.5);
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
    expect(bin).toMatchObject({ factoryBin: "ANA-10", inKg: 6591.5, dustKg: 12, voidsKg: 3, outKg: 6000, balanceKg: 576.5, pendingGrossKg: 0 });
    expect(bin!.movements.map((m) => [m.date, m.kind, m.kg])).toEqual([
      ["2026-12-01", "in", 6591.5], ["2026-12-01", "dust_voids", -15], ["2026-12-02", "out", -6000],
    ]);
  });

  it("tracks only the gross while the day-end weights are missing: in the bin, its net pending", () => {
    const [bin] = productionBinStock([A, B], [], []);
    expect(bin).toMatchObject({ inKg: 0, balanceKg: 0, pendingGrossKg: 6900 });
  });

  it("moves a day out of the pending gross once its day-end weights are saved, leaving the other days pending", () => {
    const next: LoadFacts = { id: "RR-4", date: "2026-12-02", pallets: [pallet()], finalWeight: null };
    const [bin] = productionBinStock([A, B, next], [DAY], []);
    expect(bin).toMatchObject({ inKg: 6591.5, balanceKg: 6576.5, pendingGrossKg: 2300 });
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
    expect(takeOutError({ ...ok, date: "2999-01-01" }, 6576.5)).toMatch(/can't be in the future/);
    expect(takeOutError({ ...ok, factoryBin: " " }, 6576.5)).toMatch(/production bin/);
    expect(takeOutError({ ...ok, kg: "" }, 6576.5)).toMatch(/Enter the kg/);
    expect(takeOutError({ ...ok, kg: "-5" }, 6576.5)).toMatch(/negative/);
    expect(takeOutError({ ...ok, kg: "0" }, 6576.5)).toMatch(/more than 0/);
  });

  // 25 Nov 2026 (team), for any bin: not more than it holds, not even by a kilo.
  it("refuses more than the production bin holds, naming the bin and both weights", () => {
    expect(takeOutError({ ...ok, kg: "6576.5" }, 6576.5)).toBeNull();
    expect(takeOutError({ ...ok, kg: "6577" }, 6576.5)).toMatch(/^Production bin ANA-10 holds 6,576.5 kg, less than the 6,577 kg sent to the silos/);
    expect(takeOutError(ok, null)).toMatch(/holds 0 kg/);
  });
});

describe("the production bins table, one line per day and bin", () => {
  it("runs each bin's stock day by day, ending on the bin's stock now, with a send-only day as its own line", () => {
    const next: LoadFacts = { id: "RR-4", date: "2026-12-02", pallets: [pallet()], finalWeight: null };
    const takeOuts = [{ date: "2026-12-01", factoryBin: "ANA-10", kg: "1000" }, { date: "2026-12-03", factoryBin: "ana-10", kg: "500" }];
    const lines = productionBinDays(dayEndGroups([A, B, next], [DAY]), takeOuts);
    expect(lines.map((l) => [l.date, l.factoryBin, l.group ? "pallets" : "-", l.sentKg, l.leftKg])).toEqual([
      ["2026-12-03", "ANA-10", "-", 500, 5076.5],
      // 2 Dec: weighed, its day-end not saved: nothing in yet.
      ["2026-12-02", "ANA-10", "pallets", 0, 5576.5],
      // 1 Dec: 6,591.5 net − 15 dust and voids − 1,000 sent.
      ["2026-12-01", "ANA-10", "pallets", 1000, 5576.5],
    ]);
    expect(productionBinStock([A, B, next], [DAY], takeOuts)[0]!.balanceKg).toBe(5076.5);
  });
});

describe("sending several production bins to the silos at once", () => {
  const held = (bin: string) => ({ "ANA-10": 5000, "ANA-03B": 2000 } as Record<string, number>)[bin] ?? null;
  it("sends the bins with kg, judges each against its own stock, and needs at least one", () => {
    expect(takeOutsError("2026-12-04", [{ factoryBin: "ANA-10", kg: "5000" }, { factoryBin: "ANA-03B", kg: "" }], held)).toBeNull();
    expect(takeOutsError("2026-12-04", [{ factoryBin: "ANA-10", kg: "" }], held)).toMatch(/at least one production bin/);
    expect(takeOutsError("2026-12-04", [{ factoryBin: "ANA-10", kg: "1" }, { factoryBin: "ANA-03B", kg: "2001" }], held)).toMatch(/^Production bin ANA-03B holds 2,000 kg/);
    expect(takeOutsError("2026-12-04", [{ factoryBin: "ANA-10", kg: "1" }, { factoryBin: "ana-10", kg: "1" }], held)).toMatch(/ANA-10 is on two lines/);
  });
});

// 8 Dec 2026, user: the floor sends RCN to the silos through the day, before its net is known; at day end the day's bags,
// empty pallets, dust and voids come off what was sent and what is left alike ("share it out"). The bug this guards against:
// a send of gross counted as net, which would put the dust, voids and pallet wood into the silos and the bin below zero.
describe("sending gross to the silos before the day-end weights", () => {
  // 1 Dec: 6,900 kg gross into ANA-10; at day end 6,591.5 net − 15 dust and voids = 6,576.5 into the bin.
  const sent = [{ id: 1, date: "2026-12-01", factoryBin: "ANA-10", kg: "4000", basis: "gross" }];

  it("puts the gross into the silos with its net pending, and takes it off the bin's gross", () => {
    const groups = dayEndGroups([A, B], []);
    expect(takeOutShares(groups, sent)).toEqual([{ netKg: 0, pendingGrossKg: 4000 }]);
    expect(productionBinStock([A, B], [], sent)[0]).toMatchObject({ balanceKg: 0, outKg: 0, pendingGrossKg: 2900 });
    expect(productionBinDays(groups, sent)[0]).toMatchObject({ sentKg: 0, sentPendingGrossKg: 4000, leftKg: 0 });
  });

  it("at day end, shares the day's losses between the silos and the bin: nothing lost, nothing below zero", () => {
    const [share] = takeOutShares(dayEndGroups([A, B], [DAY]), sent);
    // 4,000 of 6,900 gross is 4,000 × 6,576.5 / 6,900 net.
    expect(share).toEqual({ netKg: 3812.46, pendingGrossKg: 0 });
    const [bin] = productionBinStock([A, B], [DAY], sent);
    expect(bin).toMatchObject({ outKg: 3812.46, balanceKg: 2764.04, pendingGrossKg: 0 });
    expect(share!.netKg + bin!.balanceKg).toBeCloseTo(6576.5, 2);
  });

  it("draws a net send on the bin's net first, and only the rest as gross", () => {
    expect(splitTakeOut(5000, 3000, 4000)).toEqual([{ basis: "net", kg: 3000 }, { basis: "gross", kg: 2000 }]);
    expect(splitTakeOut(2000, 3000, 4000)).toEqual([{ basis: "net", kg: 2000 }]);
    expect(splitTakeOut(500, 0, 1000)).toEqual([{ basis: "gross", kg: 500 }]);
    // Nothing waiting as gross: all of it is net, and the limit check says if that's too much.
    expect(splitTakeOut(500, 100, 0)).toEqual([{ basis: "net", kg: 500 }]);
  });

  it("lets a send use the bin's net and its gross waiting for day end, not more", () => {
    const ok = { date: "2026-12-01", factoryBin: "ANA-10", kg: "3900" };
    expect(takeOutError(ok, 1000, 2900)).toBeNull();
    expect(takeOutError({ ...ok, kg: "3901" }, 1000, 2900)).toMatch(/^Production bin ANA-10 holds 3,900 kg \(1,000 kg net, 2,900 kg gross waiting/);
    expect(takeOutsError("2026-12-01", [{ factoryBin: "ANA-10", kg: "3900" }], () => 1000, () => 2900)).toBeNull();
  });

  it("reads the same on the bin stock report", () => {
    const lines = binStockLedger(dayEndGroups([A, B], []), sent, () => undefined);
    expect(lines[0]).toMatchObject({ sentKg: 0, sentPendingGrossKg: 4000, closingKg: 0 });
    expect(binStockNow(lines)[0]).toMatchObject({ stockKg: 0, pendingGrossKg: 2900 });
    const saved = binStockLedger(dayEndGroups([A, B], [DAY]), sent, () => undefined);
    expect(saved[0]).toMatchObject({ sentKg: 3812.46, sentPendingGrossKg: 0, closingKg: 2764.04 });
  });
});
