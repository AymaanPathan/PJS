/**
 * A production run's production bins on the wire (1 Dec 2026: production runs by production bin): each day's day-end weights
 * per production bin, each bin's stock, and what was taken out of the bins for calibration. Worked out by
 * domain/dayEndWeights.ts on both sides; only the day-end records and take-outs are stored.
 */
import type { BinStockLine, BinStockNow } from "../domain/binStockReport.js";
import type { DayEndGroup, ProductionBinStock, TakeOutBasis } from "../domain/dayEndWeights.js";

export interface DayEndRecord {
  batchCode: string;
  date: string;
  factoryBin: string;
  emptyPallets: { weightKg: string; count: string }[];
  /** "" when not recorded. */
  dustKg: string;
  voidsKg: string;
  /** The jute bags' weight typed at day end; "" = the pallets' own added up. */
  bagsKg: string;
  savedBy: string | null;
  savedAt: string;
}

export interface DayEndInput {
  date?: string;
  factoryBin?: string;
  emptyPallets?: { weightKg?: string; count?: string }[];
  dustKg?: string;
  voidsKg?: string;
  bagsKg?: string;
}

export interface ProductionBinTakeOut {
  id: number;
  batchCode: string;
  date: string;
  factoryBin: string;
  kg: string;
  /** "gross" when sent before its day's net was known (8 Dec 2026). */
  basis: TakeOutBasis;
  createdBy: string | null;
  createdAt: string;
}

export interface TakeOutInput {
  date?: string;
  factoryBin?: string;
  kg?: string;
  /** Several bins sent at once, on `date` (4 Dec 2026: "from all bins as well"); used instead of factoryBin and kg. */
  lines?: { factoryBin?: string; kg?: string }[];
}

export interface ProductionBinsView {
  /** Every day × production bin of the run's loads weighed since 1 Dec 2026, newest day first, with its day-end weights. */
  dayEnds: DayEndGroup<DayEndRecord>[];
  bins: ProductionBinStock[];
  /** Newest first. */
  takeOuts: ProductionBinTakeOut[];
}

/**
 * The day-end summary the warehouse team reads (user, 29 Dec 2026): what production weighed at day end, which is what left
 * their bins. The day-ends alone: a bin's stock and what went on to the silos stay production's (18 Nov 2026).
 */
export type DayEndSummary = Pick<ProductionBinsView, "dayEnds">;

/** The production bin stock report (domain/binStockReport.ts): every production bin's ledger at the factory, and its stock now. */
export interface BinStockReport {
  /** Oldest first, one line per day × production bin with a movement. */
  lines: BinStockLine[];
  bins: BinStockNow[];
}
