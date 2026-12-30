/** Read hook for RCN Receipts, plain fetch-and-hold like productionBatches.ts. */
import { api } from "../repository/api";
import type { RcnReceipt } from "@anagroci/contract/types/rcnReceipt";
import type { ChangeLogRecord } from "@anagroci/contract/types/changeLog";
import type { ByProductsView } from "@anagroci/contract/types/lots";
import type { BinStockReport, DayEndSummary, ProductionBinsView } from "@anagroci/contract/types/productionBins";
import { useLoaded, type Loaded, type LoadOptions } from "./useLoaded";
import { useProductionFactory } from "./productionFactory";
import { useLiveVersion } from "./LiveUpdates";

/**
 * Every receipt at the factory, or one batch's when `batchCode` is given. Read again on every live update: three teams work
 * on a load side by side (30 Nov 2026), so each sees the others' steps move without reloading.
 */
export const useRcnReceipts = (batchCode?: string, options?: LoadOptions): Loaded<RcnReceipt> => {
  const live = useLiveVersion();
  return useLoaded(() => api.listRcnReceipts(batchCode), [batchCode, useProductionFactory().factory], { ...options, reloadOn: `${options?.reloadOn ?? ""}:${live}` });
};

/**
 * Production's log, as the warehouse's Logs page reads its own: every saved change at the factory's production between two
 * dates, or one load's history (`load`). Read again on every live update, so a save by another team shows without a reload.
 */
export const useProductionLogs = (from: string, to: string, load?: string, options?: LoadOptions): Loaded<ChangeLogRecord> => {
  const live = useLiveVersion();
  return useLoaded(() => api.listProductionLogs(from || undefined, to || undefined, load), [from, to, load, useProductionFactory().factory], { ...options, reloadOn: `${options?.reloadOn ?? ""}:${live}` });
};

/**
 * A run's production bins: day-end weights, stock and take-outs. One record, read again on every live update (the floor and
 * the office work on the same bins); `enabled: false` for a role the API would refuse.
 */
export function useProductionBins(batchCode: string, options?: LoadOptions): { view: ProductionBinsView | null; loading: boolean; error: string | null; refetch: () => Promise<void> } {
  const live = useLiveVersion();
  const loaded = useLoaded(async () => [await api.getProductionBins(batchCode)], [batchCode, useProductionFactory().factory], { ...options, reloadOn: `${options?.reloadOn ?? ""}:${live}` });
  return { view: loaded.rows[0] ?? null, loading: loaded.loading, error: loaded.error, refetch: loaded.refetch };
}

/** A run's day-end weights as the warehouse team reads them, read again on every live update. */
export function useDayEndSummary(batchCode: string): { summary: DayEndSummary | null; loading: boolean; error: string | null } {
  const live = useLiveVersion();
  const loaded = useLoaded(async () => [await api.getDayEndSummary(batchCode)], [batchCode, useProductionFactory().factory], { reloadOn: String(live) });
  return { summary: loaded.rows[0] ?? null, loading: loaded.loading, error: loaded.error };
}

/** The factory's list of production bins (8 Dec 2026), read again on every live update so a bin added on another screen shows. */
export function useFactoryBins(): { bins: string[]; loading: boolean; error: string | null; refetch: () => Promise<void> } {
  const live = useLiveVersion();
  const loaded = useLoaded(async () => [await api.listFactoryBins()], [useProductionFactory().factory], { reloadOn: String(live) });
  return { bins: loaded.rows[0] ?? [], loading: loaded.loading, error: loaded.error, refetch: loaded.refetch };
}

/** The production bin stock report: every production bin at the factory, read again on every live update. */
/** The factory's by-products: stores, trucks and boiler, for the By-products page. */
export function useByProducts(): { data: ByProductsView | null; error: string | null; reload: () => Promise<void> } {
  const live = useLiveVersion();
  const loaded = useLoaded(async () => [await api.getByProducts()], [useProductionFactory().factory], { reloadOn: String(live) });
  return { data: loaded.rows[0] ?? null, error: loaded.error, reload: loaded.refetch };
}

export function useBinStockReport(): { report: BinStockReport | null; loading: boolean; error: string | null } {
  const live = useLiveVersion();
  const loaded = useLoaded(async () => [await api.getBinStockReport()], [useProductionFactory().factory], { reloadOn: String(live) });
  return { report: loaded.rows[0] ?? null, loading: loaded.loading, error: loaded.error };
}
