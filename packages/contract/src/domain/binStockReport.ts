/**
 * The production bin stock report (user, 4 Dec 2026): the client's "3. RCN Stock Report" — RCN received into the production
 * bins, sent on to calibration, and what is left — worked out from what the floor already records (pallets, day-end weights,
 * "Send to silos"). Nothing is typed for it and nothing is stored.
 *
 * Where it differs from the Excel, on purpose:
 * - Per production bin, with the factory total beside it. The Excel keeps one running total for all bins; in its 162 rows
 *   only one bin ever held stock at a time, so its total is the same figure as the one bin in use.
 * - Dust and voids come off in the bin at day end. The client confirmed only the net goes to calibration; the Excel has no
 *   column for them, so its closing reads higher by exactly that. They are shown in their own column, never hidden.
 * - A day whose day-end weights aren't saved shows its gross with the net pending, and doesn't move the stock yet (the same
 *   rule as the run page: domain/dayEndWeights.ts). Gross sent to the silos before then is shown as such, and counts as
 *   sent at its day's net once that is known (takeOutShares).
 */
import { takeOutShares, type DayEndFacts, type DayEndGroup, type TakeOutFacts } from "./dayEndWeights.js";

/** One load as the report names it. */
export interface StockLoadRef {
  id: string;
  btmNo: string;
  /** The warehouse bin it came from: the Excel's "Source Bin". */
  sourceBin: string;
  batchCode: string;
}

/** One day in one production bin: in on the left, out on the right, as the Excel reads. */
export interface BinStockLine {
  date: string;
  factoryBin: string;
  openingKg: number;
  /** The loads whose pallets went into the bin that day. */
  loads: StockLoadRef[];
  /** Received: the pallets' gross; null on a day with nothing received. */
  grossKg: number | null;
  /** Bags and empty pallets; null until the day-end weights are saved. */
  bagsPalletKg: number | null;
  /** Received net = gross − bags − empty pallets (the Excel's "Received Net weight"); null until saved. */
  netKg: number | null;
  /** Dust and voids taken out at day end; null until saved. */
  dustVoidsKg: number | null;
  /** Sent to calibration, into the size silos (the Excel's "Net Weight RCN Bags" issued), as net. */
  sentKg: number;
  /** Sent as gross whose day-end weights aren't saved yet: counted in `sentKg` at its net once they are. */
  sentPendingGrossKg: number;
  closingKg: number;
  /** Pallets came in, but the day-end weights aren't saved: the gross is here, the net isn't counted yet. */
  pending: boolean;
  /** The part of the gross still waiting for its day-end weights. */
  pendingGrossKg: number;
}

/** A production bin's stock now. */
export interface BinStockNow {
  factoryBin: string;
  stockKg: number;
  /** Gross of days still waiting for their day-end weights, less what of it was sent to the silos: in the bin, not yet counted. */
  pendingGrossKg: number;
  lastDate: string;
}

const kg2 = (n: number) => Math.round(n * 100) / 100;
const norm = (b: string) => b.trim().toUpperCase();

/**
 * Every day × production bin with a movement, from the day-end groups of every run and their take-outs, oldest first. A
 * production bin used by two runs keeps one ledger: the stock is the bin's, whichever run filled it.
 */
export function binStockLedger<R extends DayEndFacts>(groups: DayEndGroup<R>[], takeOuts: TakeOutFacts[], loadOf: (id: string) => StockLoadRef | undefined): BinStockLine[] {
  const lines = new Map<string, BinStockLine>();
  const line = (date: string, bin: string) => {
    const key = `${date}|${norm(bin)}`;
    let l = lines.get(key);
    if (!l) {
      l = { date, factoryBin: norm(bin), openingKg: 0, loads: [], grossKg: null, bagsPalletKg: null, netKg: null, dustVoidsKg: null, sentKg: 0, sentPendingGrossKg: 0, closingKg: 0, pending: false, pendingGrossKg: 0 };
      lines.set(key, l);
    }
    return l;
  };
  const add = (a: number | null, b: number) => kg2((a ?? 0) + b);
  for (const g of groups) {
    const l = line(g.date, g.factoryBin);
    for (const id of g.loadIds) { const ref = loadOf(id); if (ref && !l.loads.some((x) => x.id === id)) l.loads.push(ref); }
    l.grossKg = add(l.grossKg, g.totals.grossKg);
    if (!g.record) { l.pending = true; l.pendingGrossKg = kg2(l.pendingGrossKg + g.totals.grossKg); continue; }
    l.bagsPalletKg = add(l.bagsPalletKg, g.totals.bagsKg + g.totals.palletKg);
    l.netKg = add(l.netKg, g.totals.netKg);
    l.dustVoidsKg = add(l.dustVoidsKg, g.totals.dustKg + g.totals.voidsKg);
  }
  takeOutShares(groups, takeOuts).forEach((share, i) => {
    const l = line(takeOuts[i]!.date, takeOuts[i]!.factoryBin);
    l.sentKg = kg2(l.sentKg + share.netKg);
    l.sentPendingGrossKg = kg2(l.sentPendingGrossKg + share.pendingGrossKg);
  });

  const sorted = [...lines.values()].sort((a, b) => (a.date === b.date ? a.factoryBin.localeCompare(b.factoryBin) : a.date.localeCompare(b.date)));
  const stock = new Map<string, number>();
  for (const l of sorted) {
    l.openingKg = stock.get(l.factoryBin) ?? 0;
    l.closingKg = kg2(l.openingKg + (l.netKg ?? 0) - (l.dustVoidsKg ?? 0) - l.sentKg);
    stock.set(l.factoryBin, l.closingKg);
  }
  return sorted;
}

/**
 * The factory total, one line per day: every bin's movements of the day added up, opening on the day before's closing — the
 * Excel's own single running total.
 */
export function binStockTotals(lines: readonly BinStockLine[]): BinStockLine[] {
  const days = new Map<string, BinStockLine>();
  for (const l of lines) {
    const d = days.get(l.date) ?? { date: l.date, factoryBin: "", openingKg: 0, loads: [], grossKg: null, bagsPalletKg: null, netKg: null, dustVoidsKg: null, sentKg: 0, sentPendingGrossKg: 0, closingKg: 0, pending: false, pendingGrossKg: 0 };
    const sum = (a: number | null, b: number | null) => (a === null && b === null ? null : kg2((a ?? 0) + (b ?? 0)));
    d.factoryBin = d.factoryBin ? (d.factoryBin.split(", ").includes(l.factoryBin) ? d.factoryBin : `${d.factoryBin}, ${l.factoryBin}`) : l.factoryBin;
    d.loads = [...d.loads, ...l.loads];
    d.grossKg = sum(d.grossKg, l.grossKg);
    d.bagsPalletKg = sum(d.bagsPalletKg, l.bagsPalletKg);
    d.netKg = sum(d.netKg, l.netKg);
    d.dustVoidsKg = sum(d.dustVoidsKg, l.dustVoidsKg);
    d.sentKg = kg2(d.sentKg + l.sentKg);
    d.sentPendingGrossKg = kg2(d.sentPendingGrossKg + l.sentPendingGrossKg);
    d.pending = d.pending || l.pending;
    d.pendingGrossKg = kg2(d.pendingGrossKg + l.pendingGrossKg);
    days.set(l.date, d);
  }
  let stock = 0;
  const out = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
  for (const d of out) {
    d.openingKg = stock;
    d.closingKg = kg2(stock + (d.netKg ?? 0) - (d.dustVoidsKg ?? 0) - d.sentKg);
    stock = d.closingKg;
  }
  return out;
}

/** Each production bin's stock now, from its ledger, in the order of the bin's name. */
export function binStockNow(lines: readonly BinStockLine[]): BinStockNow[] {
  const bins = new Map<string, BinStockNow>();
  for (const l of lines) {
    const b = bins.get(l.factoryBin) ?? { factoryBin: l.factoryBin, stockKg: 0, pendingGrossKg: 0, lastDate: l.date };
    b.stockKg = l.closingKg;
    b.lastDate = l.date;
    // What waits for its day-end weights and is still in the bin: gross sent to the silos has left it.
    b.pendingGrossKg = kg2(b.pendingGrossKg + l.pendingGrossKg - l.sentPendingGrossKg);
    bins.set(l.factoryBin, b);
  }
  return [...bins.values()].sort((a, b) => a.factoryBin.localeCompare(b.factoryBin));
}
