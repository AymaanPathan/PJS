/**
 * A production run's production bins on the wire (1 Dec 2026: production runs by production bin): each day's day-end weights
 * per production bin, each bin's stock, and what was taken out of the bins for calibration. Worked out by
 * domain/dayEndWeights.ts on both sides; only the day-end records and take-outs are stored.
 */
import type { DayEndGroup, ProductionBinStock } from "../domain/dayEndWeights.js";

export interface DayEndRecord {
  batchCode: string;
  date: string;
  factoryBin: string;
  emptyPallets: { weightKg: string; count: string }[];
  /** "" when not recorded. */
  dustKg: string;
  voidsKg: string;
  savedBy: string | null;
  savedAt: string;
}

export interface DayEndInput {
  date?: string;
  factoryBin?: string;
  emptyPallets?: { weightKg?: string; count?: string }[];
  dustKg?: string;
  voidsKg?: string;
}

export interface ProductionBinTakeOut {
  id: number;
  batchCode: string;
  date: string;
  factoryBin: string;
  kg: string;
  createdBy: string | null;
  createdAt: string;
}

export interface TakeOutInput {
  date?: string;
  factoryBin?: string;
  kg?: string;
}

export interface ProductionBinsView {
  /** Every day × production bin of the run's loads weighed since 1 Dec 2026, newest day first, with its day-end weights. */
  dayEnds: DayEndGroup<DayEndRecord>[];
  bins: ProductionBinStock[];
  /** Newest first. */
  takeOuts: ProductionBinTakeOut[];
}
