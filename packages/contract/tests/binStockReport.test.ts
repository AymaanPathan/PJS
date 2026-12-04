import { describe, it, expect } from "vitest";
import { dayEndGroups, productionBinStock, type LoadFacts } from "../src/domain/dayEndWeights";
import { binStockLedger, binStockNow, binStockTotals } from "../src/domain/binStockReport";

// The worked example agreed with the user (1 Dec 2026): three pallets of 2,300 kg (19.5 kg of bags each) into ANA-10 on
// 1 Dec; empty pallets 250 kg, dust 12 kg, voids 3 kg. Net 6,591.5 kg; 6,576.5 kg left once dust and voids are out.
const pallet = (factoryBin = "ANA-10") => ({ grossKg: "2300", bags: "30", bagsKg: "19.5", factoryBin });
const A: LoadFacts = { id: "RR-1", date: "2026-12-01", pallets: [pallet(), pallet()], finalWeight: null };
const B: LoadFacts = { id: "RR-2", date: "2026-12-01", pallets: [pallet("ana-10")], finalWeight: null };
const DAY = { date: "2026-12-01", factoryBin: "ANA-10", emptyPallets: [{ weightKg: "250" }], dustKg: "12", voidsKg: "3" };
const ref = (id: string) => ({ id, btmNo: id === "RR-1" ? "109" : "110", sourceBin: "BIN-03B", batchCode: "PR-1" });

describe("the production bin stock report (the client's 3. RCN Stock Report)", () => {
  it("reads like the Excel: opening, received gross, bags + pallets, net, dust and voids, sent to calibration, closing", () => {
    const lines = binStockLedger(dayEndGroups([A, B], [DAY]), [{ date: "2026-12-02", factoryBin: "ANA-10", kg: "6000" }], ref);
    expect(lines).toEqual([
      expect.objectContaining({ date: "2026-12-01", factoryBin: "ANA-10", openingKg: 0, grossKg: 6900, bagsPalletKg: 308.5, netKg: 6591.5, dustVoidsKg: 15, sentKg: 0, closingKg: 6576.5, pending: false }),
      expect.objectContaining({ date: "2026-12-02", factoryBin: "ANA-10", openingKg: 6576.5, grossKg: null, sentKg: 6000, closingKg: 576.5 }),
    ]);
    expect(lines[0]!.loads.map((l) => l.btmNo)).toEqual(["109", "110"]);
  });

  it("ends each bin where the run page's stock ends: one rule, two views", () => {
    const takeOuts = [{ date: "2026-12-02", factoryBin: "ANA-10", kg: "6000" }];
    const now = binStockNow(binStockLedger(dayEndGroups([A, B], [DAY]), takeOuts, ref));
    expect(now).toEqual([{ factoryBin: "ANA-10", stockKg: 576.5, pendingGrossKg: 0, lastDate: "2026-12-02" }]);
    expect(now[0]!.stockKg).toBe(productionBinStock([A, B], [DAY], takeOuts)[0]!.balanceKg);
  });

  it("shows a day without its day-end weights as gross in, net pending, and doesn't move the stock", () => {
    const [line] = binStockLedger(dayEndGroups([A, B], []), [], ref);
    expect(line).toMatchObject({ grossKg: 6900, netKg: null, bagsPalletKg: null, dustVoidsKg: null, pending: true, pendingGrossKg: 6900, closingKg: 0 });
    expect(binStockNow([line!])).toEqual([{ factoryBin: "ANA-10", stockKg: 0, pendingGrossKg: 6900, lastDate: "2026-12-01" }]);
  });

  it("keeps each bin's own ledger, and the factory total is the Excel's single running stock", () => {
    const C: LoadFacts = { id: "RR-3", date: "2026-12-02", pallets: [pallet("ANA-03B")], finalWeight: null };
    const DAY2 = { date: "2026-12-02", factoryBin: "ANA-03B", emptyPallets: [{ weightKg: "80" }], dustKg: "", voidsKg: "" };
    const lines = binStockLedger(dayEndGroups([A, B, C], [DAY, DAY2]), [{ date: "2026-12-02", factoryBin: "ANA-10", kg: "6000" }], ref);
    expect(lines.map((l) => [l.date, l.factoryBin, l.openingKg, l.closingKg])).toEqual([
      ["2026-12-01", "ANA-10", 0, 6576.5],
      ["2026-12-02", "ANA-03B", 0, 2200.5],
      ["2026-12-02", "ANA-10", 6576.5, 576.5],
    ]);
    expect(binStockTotals(lines).map((d) => [d.date, d.factoryBin, d.openingKg, d.netKg, d.sentKg, d.closingKg])).toEqual([
      ["2026-12-01", "ANA-10", 0, 6591.5, 0, 6576.5],
      ["2026-12-02", "ANA-03B, ANA-10", 6576.5, 2200.5, 6000, 2777],
    ]);
  });
});
