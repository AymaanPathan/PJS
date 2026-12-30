/**
 * A Bin's summary (14 Dec 2026, client: "a bin summary showing quantity, suppliers, truck details"). Read from the Bin's own
 * history (warehouseBinStock), so it can never disagree with the Bin's stock or its history table: nothing here is stored.
 */
import { BIN_HISTORY_LABELS, type BinHistoryEntry, type BinHistoryKind, type BinTruckFacts, type LotBinState } from "./productionBatch.js";
import { normalizeSupplierName } from "./supplierCode.js";

/** What brings RCN into a Bin; every other kind takes it out. Needed for an entry with no kg, whose sign can't say. */
const IN_KINDS: ReadonlySet<BinHistoryKind> = new Set(["lot_in", "lot_arrived", "drying_back", "transfer_in", "lot_back", "bin_in", "year_in"]);

/** One kind of movement, added up. */
export interface BinFlow {
  kind: BinHistoryKind;
  label: string;
  direction: "in" | "out";
  /** How many entries of this kind. */
  entries: number;
  /** Their kg, positive. */
  kg: number;
  /** Entries with no weight recorded: counted, not guessed. */
  noWeight: number;
}

/** One truck (a Lot put in, or arrived on a BKT) that brought RCN into the Bin. */
export interface BinTruckRow extends Partial<Omit<BinTruckFacts, "supplierName">> {
  kind: "lot_in" | "lot_arrived";
  receiptId: string;
  lotNo: string;
  supplierName: string;
  date: string;
  /** The BKT, for a Lot that arrived on one. */
  ref?: string;
  kg?: number;
  state?: LotBinState;
  kgShared?: boolean;
  dried?: boolean;
}

export interface BinSupplierRow {
  supplierName: string;
  /** Distinct trucks (receipts). */
  trucks: number;
  /** Bags on the trucks that recorded them; null when none did. */
  bags: number | null;
  kg: number;
  /** Trucks whose kg isn't known (no GRN weight, split across Bins…). */
  noWeight: number;
  /** Share of the kg every supplier brought, in %; null when nothing was weighed. */
  sharePct: number | null;
  firstDate: string;
  lastDate: string;
}

export interface BinSummary {
  /** Everything put in, and everything taken out (positive), as the history records it. */
  inKg: number;
  outKg: number;
  flows: BinFlow[];
  suppliers: BinSupplierRow[];
  /** Newest first. */
  trucks: BinTruckRow[];
  /** The first and the last day anything happened; "" when nothing did. */
  firstDate: string;
  lastDate: string;
}

const round = (n: number) => Math.round(n * 100) / 100;

export function binSummary(history: readonly BinHistoryEntry[]): BinSummary {
  const flows = new Map<BinHistoryKind, BinFlow>();
  let inKg = 0;
  let outKg = 0;
  for (const e of history) {
    const direction = IN_KINDS.has(e.kind) ? "in" : "out";
    const f = flows.get(e.kind) ?? { kind: e.kind, label: BIN_HISTORY_LABELS[e.kind], direction, entries: 0, kg: 0, noWeight: 0 };
    f.entries += 1;
    if (e.kg === undefined) f.noWeight += 1;
    else {
      f.kg += Math.abs(e.kg);
      if (e.kg > 0) inKg += e.kg;
      else outKg -= e.kg;
    }
    flows.set(e.kind, f);
  }

  const trucks: BinTruckRow[] = history
    .filter((e): e is BinHistoryEntry & { kind: "lot_in" | "lot_arrived" } => e.kind === "lot_in" || e.kind === "lot_arrived")
    .map((e) => {
      const { supplierName = "", ...facts } = e.truck ?? {};
      return {
        kind: e.kind,
        receiptId: e.receiptId ?? "",
        lotNo: e.lotNo ?? "",
        supplierName: normalizeSupplierName(supplierName),
        date: e.date,
        ...facts,
        ...(e.kind === "lot_arrived" && e.ref ? { ref: e.ref } : {}),
        ...(e.kg !== undefined ? { kg: e.kg } : {}),
        ...(e.state ? { state: e.state } : {}),
        ...(e.kgShared ? { kgShared: true } : {}),
        ...(e.dried ? { dried: true } : {}),
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || a.lotNo.localeCompare(b.lotNo));

  const bySupplier = new Map<string, { receipts: Set<string>; bags: number | null; kg: number; noWeight: number; dates: string[] }>();
  for (const t of trucks) {
    const s = bySupplier.get(t.supplierName) ?? { receipts: new Set<string>(), bags: null, kg: 0, noWeight: 0, dates: [] };
    s.receipts.add(t.receiptId);
    if (t.bags !== undefined) s.bags = (s.bags ?? 0) + t.bags;
    if (t.kg === undefined) s.noWeight += 1;
    else s.kg += t.kg;
    if (t.date) s.dates.push(t.date);
    bySupplier.set(t.supplierName, s);
  }
  const weighed = [...bySupplier.values()].reduce((n, s) => n + s.kg, 0);
  const suppliers = [...bySupplier].map(([supplierName, s]): BinSupplierRow => {
    const dates = [...s.dates].sort();
    return {
      supplierName,
      trucks: s.receipts.size,
      bags: s.bags,
      kg: round(s.kg),
      noWeight: s.noWeight,
      sharePct: weighed > 0 ? round((s.kg / weighed) * 100) : null,
      firstDate: dates[0] ?? "",
      lastDate: dates.at(-1) ?? "",
    };
  }).sort((a, b) => b.kg - a.kg || a.supplierName.localeCompare(b.supplierName));

  const dates = history.map((e) => e.date).filter(Boolean).sort();
  return {
    inKg: round(inKg),
    outKg: round(outKg),
    // Ins first, then outs, each biggest first.
    flows: [...flows.values()].map((f) => ({ ...f, kg: round(f.kg) })).sort((a, b) => (a.direction === b.direction ? b.kg - a.kg : a.direction === "in" ? -1 : 1)),
    suppliers,
    trucks,
    firstDate: dates[0] ?? "",
    lastDate: dates.at(-1) ?? "",
  };
}
