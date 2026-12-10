import type { SiloSize, SizeValues } from "../domain/calibration.js";
import type { CoolingCheckState, CoolingSiloNow, CoolingStockLine, LotCoolingSilo, LotStatus } from "../domain/cooking.js";
import type { EntryKind } from "../domain/lotEntries.js";
import type { ShellingFigures, ShellingKgField } from "../domain/shelling.js";
import type { Stream, TruckStatus } from "../domain/byProducts.js";
import type { MoistureCheckStatus } from "../domain/rcnReceipt.js";
import type { SortCheckState, SorterStream } from "../domain/colourSort.js";
import type { BormaProcess } from "../domain/borma.js";
import type { PeelingDayView } from "../domain/peeling.js";

/**
 * One cooking row of a Lot: the Lot's start in the app (date, adjusted quantity), or a row of an uploaded cooking report,
 * which also has kg per size as typed.
 */
export interface LotCookRunView {
  id: number;
  date: string;
  sizes: SizeValues;
  /** The row's own kg per size and adjusted quantity; 0 for a Lot started in the app, whose kg are its cooker log. */
  totalKg: number;
  /** The cooking report's "Adjusted Quantity", as typed; blank when there was none. */
  adjustedKg: string | null;
  createdBy: string | null;
  createdAt: string;
}

/** One small record of a Lot (domain/lotEntries.ts says which fields each kind has). */
export interface LotEntryView {
  id: number;
  lotCode: string;
  kind: EntryKind;
  date: string;
  values: Record<string, string>;
  decision: string | null;
  status: MoistureCheckStatus;
  /** The alerts the doc lists for this kind. */
  notes: string[];
  submittedBy: string | null;
  submittedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectReason: string | null;
}

export interface ShellingDayView {
  id: number;
  lotCode: string;
  date: string;
  inputKg: string;
  kg: Partial<Record<ShellingKgField, string>>;
  figures: ShellingFigures;
  notes: string[];
  createdBy: string | null;
  createdAt: string;
}

/** A production Lot: born at cooking, and everything after it is tracked by it. */
export interface LotView {
  code: string;
  batchCode: string;
  /** The production bin it was cooked from (the cooking report's "BIN No"); null on a Lot from before it was asked. */
  factoryBin: string | null;
  status: LotStatus;
  /** The first cooking row's date. */
  date: string;
  runs: LotCookRunView[];
  /** Kg per size: the cooker log added up (domain/cooking.ts lotCookFigures). */
  sizes: Record<SiloSize, number>;
  /** Where `sizes` come from: the cooker log, or (a Lot from before it was kept) an uploaded cooking report. */
  sizesFrom: "cooker_log" | "cooking_report" | "none";
  /** The sizes it actually cooked, largest first. */
  cookedSizes: SiloSize[];
  /** Taken out of the silos: the sizes and the adjusted quantity. */
  totalKg: number;
  /** Of totalKg, the cooking report's "Adjusted Quantity": under no size, but cooled and shelled with the rest (domain/cooking.ts). */
  adjustedKg: number;
  /** Where an uploaded cooking report and the cooker log disagree. */
  cookNotes: string[];
  /** The sheet's "No of Bags": as typed, else total ÷ 80 (domain/cooking.ts lotBagsOf). */
  bags: number;
  /** Whether `bags` was typed. */
  bagsTyped: boolean;
  /** An old upload's one cooling silo for the whole Lot. Since Dec 2026 each cooker load names its own: `coolingSilos`. */
  coolingSilo: string | null;
  /** The cooling silos its cooker loads went into, with their kg (domain/cooking.ts lotCoolingSilos). */
  coolingSilos: LotCoolingSilo[];
  /** "Cooking finished": "YYYY-MM-DDTHH:MM", factory time as typed. Its 24 hours of rest start here. */
  coolingAt: string | null;
  /** QC-4. */
  coolingCheck: CoolingCheckState;
  entries: LotEntryView[];
  shellingDays: ShellingDayView[];
  shelledKg: number;
  leftToShellKg: number;
  /** Phase 5: each stream's kg out of shelling, the streams with kg, and where each stands on QC-7. */
  sorterKg: Record<SorterStream, number>;
  sorterStreams: SorterStream[];
  sortChecks: Record<string, SortCheckState>;
  /** Phase 6: the Lot's "8. Borma Process Report", from its trolley lines (domain/borma.ts bormaProcess). */
  borma: BormaProcess;
  /** QC-8, the newest approved sample after the Borma: "wait" here means back to the Borma. */
  bormaCheck: CoolingCheckState;
}

export interface TruckView {
  id: number;
  stream: Stream;
  date: string;
  truckNo: string;
  driver: string;
  documentsChecked: boolean;
  tareKg: string;
  grossKg: string;
  netKg: number | null;
  slipNo: string;
  buyer: string;
  category: string;
  price: string;
  status: TruckStatus;
  createdBy: string | null;
  createdAt: string;
}

export interface BoilerReadingView {
  id: number;
  date: string;
  shellKg: string;
  runningHours: string;
  createdBy: string | null;
}

/** The factory's by-product trucks and boiler: one set for the whole factory, not a run's. No stores are kept (9 Dec 2026). */
export interface ByProductsView {
  /** Newest first. */
  trucks: TruckView[];
  /** Newest first. */
  boiler: BoilerReadingView[];
}

/** Phases 3–4 for one batch: its Lots, plus the factory's by-product trucks and boiler (they are shared). */
export interface BatchLots extends ByProductsView {
  lots: LotView[];
  /** Every Lot number at the factory, for suggesting the next one. */
  allLotCodes: string[];
  /** This run's production bins: where its loads' pallets went. A Lot is cooked from one of them. */
  factoryBins: string[];
  /** The bin to suggest for the next Lot: the last Lot's (the factory empties one bin at a time), else the last sent to the silos. */
  suggestedBin: string | null;
  /** This run's "Cooling Silos Stock Report", oldest line first. */
  coolingLines: CoolingStockLine[];
  /** Phase 7: the run's manual peeling days, oldest first. */
  peelingDays: PeelingDayView[];
}

/** The cooling silos for the whole factory: the report on one running total, and what each silo holds now. */
export interface CoolingStockReport {
  lines: CoolingStockLine[];
  silos: CoolingSiloNow[];
  beingShelled: { lotCode: string; leftKg: number }[];
}

export interface CookRunInput {
  batchCode?: string;
  code?: string;
  date?: string;
  sizes?: SizeValues;
  adjustedKg?: string;
  factoryBin?: string;
  /** The cooking report's "No of Bags": kept from an upload; not asked for when a person starts a Lot (8 Dec 2026). */
  bags?: string;
}

/** The Lot's own typed values, corrected at any time. No of Bags is required: it can be changed, never cleared. */
export interface LotPatch {
  bags?: string;
}

/** A Lot's start, corrected: until it goes to its cooling silo. */
export interface CookRunPatch {
  date?: string;
  adjustedKg?: string;
  /** The Lot's production bin. */
  factoryBin?: string;
}

export interface CoolingInput {
  silo?: string;
  date?: string;
  time?: string;
}

export interface LotEntryInput {
  kind?: string;
  date?: string;
  values?: Record<string, string | undefined>;
  decision?: string;
}

export type ShellingDayInput = Partial<Record<ShellingKgField | "inputKg" | "date", string>>;

export interface TruckInput {
  stream?: string;
  date?: string;
  truckNo?: string;
  driver?: string;
  documentsChecked?: boolean;
  tareKg?: string;
  grossKg?: string;
  slipNo?: string;
  buyer?: string;
  category?: string;
  price?: string;
}

export interface BoilerInput {
  date?: string;
  shellKg?: string;
  runningHours?: string;
}
