/**
 * How the Logs page names what changed: a person's word for each table, and for each column the label its screen uses.
 * Columns not named here read as their name in plain words ("driverPhone" → "Driver phone"), so a new column is never
 * shown as a bare code — but the ones people meet daily are named exactly as on their screen.
 */
import { stageById } from "@anagroci/contract/data/stages";
import { CUT_TEST_GRAMS } from "@anagroci/contract/domain/rcnReceipt";
import { TRANSFER_CUT_LABELS } from "@anagroci/contract/domain/transferLot";

/** The area of the app a table belongs to, for the Logs page's filter. */
export type LogArea =
  | "Transfers" | "Delivery plans" | "Procurement" | "Warehouse activities" | "Quality checks" | "Masters" | "Production" | "Drying"
  | "Jute bags" | "Users" | "Other";

/**
 * The intake: what the warehouse does in production — starts a run with its bins, records each load, has its quality checked
 * (user, 1 Dec 2026). These show on the warehouse's Logs page as well as production's.
 */
export const INTAKE_ENTITIES: readonly string[] = ["ProductionBatch", "ProductionBatchBin", "RcnReceipt", "RcnIssue", "RcnMoistureCheck"];

/**
 * A load's own columns that are production's weighing, not the warehouse's intake: kept off the warehouse's Logs page with
 * the rest of the factory's work ("the warehouse guy will not see the entire production process", 18 Nov 2026).
 */
export const LOAD_WEIGHING_FIELDS: readonly string[] = ["dustKg", "voidsKg", "finalisedById", "finalisedAt", "acceptedById", "acceptedAt"];

/** Production's own tables: the factory's work after the intake, and the older production workbook imports. */
const FACTORY_ENTITIES: Record<string, string> = {
  RcnPallet: "Pallet of a load",
  RcnEmptyPalletStack: "Empty pallets of a load",
  SizingCheck: "Silo check (QC-2)",
  ManualCalibration: "Move between silos",
  FactoryLot: "Lot",
  LotCookRun: "Cooking of a Lot",
  LotEntry: "Lot record or check",
  ShellingDay: "Shelling day",
  TruckMovement: "Waste or shell truck",
  BoilerReading: "Boiler reading",
  DayEndWeight: "Day-end weights of a production bin",
  DayEndPalletStack: "Empty pallets of a day",
  ProductionBinTakeOut: "Sent to the silos from a production bin",
  FactoryBin: "Production bin added to the list",
  PeelingDay: "Manual peeling day",
  MachinePeelingDay: "Machine peeling and grading day",
  PackedLine: "Pouches packed",
  PackedOut: "Pouches sent out",
  ...Object.fromEntries([
    "ProductionBin", "ProductionLot", "BtmIntake", "BtmReceipt", "BtmInputQuality", "BtmTallyRow", "CalibrationRun", "SilosStockRow",
    "WholesManualCalibration", "CookingRun", "ShellingRun", "ShellingMachineSample", "ShellingFrequencySample", "ShellingLineRun",
    "ShellWasteSample", "KernelQualitySample", "BormaRun", "BormaTrolleyRow", "BormaMachineCycle", "FinalOutputSample",
    "PeelingPerformance", "WasteDispatch", "ShellDispatch", "BoilerConsumption", "PackingRecord", "OffloadingBinReport", "WipStockRow",
  ].map((m) => [m, ""])),
};

/** Production's tables that are the factory's alone: on production's Logs page, never on the warehouse's. */
export const FACTORY_ONLY_ENTITIES: readonly string[] = Object.keys(FACTORY_ENTITIES);

/** Every table production's Logs page reads: the intake and the factory's work. */
export const PRODUCTION_ENTITIES: readonly string[] = [...INTAKE_ENTITIES, ...FACTORY_ONLY_ENTITIES];

const ENTITIES: Record<string, { label: string; area: LogArea }> = {
  Receipt: { label: "Truck", area: "Procurement" },
  ReceiptBranch: { label: "Truck decision", area: "Procurement" },
  TransferRequest: { label: "Transfer (BKT)", area: "Transfers" },
  TransferRequestLine: { label: "Lot on a transfer", area: "Transfers" },
  DeliveryPlan: { label: "Delivery plan", area: "Delivery plans" },
  Supplier: { label: "Supplier", area: "Masters" },
  Warehouse: { label: "Warehouse", area: "Masters" },
  Bin: { label: "Bin", area: "Masters" },
  Origin: { label: "Origin", area: "Masters" },
  WarehouseAlias: { label: "Warehouse alias", area: "Masters" },
  DryingJob: { label: "Drying job", area: "Drying" },
  DryingBatch: { label: "Drying round", area: "Drying" },
  TransferLot: { label: "Transfer lot", area: "Transfers" },
  TransferLotReturn: { label: "Bags put back from a transfer lot", area: "Transfers" },
  TransferLotBin: { label: "Bin of a transfer lot", area: "Transfers" },
  IssuedToProduction: { label: "Issued to production", area: "Procurement" },
  FicheDocument: { label: "Fiche", area: "Procurement" },
  TransferDocument: { label: "Transfer fiche", area: "Transfers" },
  BinStageEntry: { label: "Bin step", area: "Warehouse activities" },
  BinActivityEntry: { label: "Bin activity", area: "Warehouse activities" },
  BinMove: { label: "RCN moved between Bins", area: "Warehouse activities" },
  YearCarry: { label: "RCN moved from an earlier year", area: "Warehouse activities" },
  QualityRequest: { label: "Quality check asked for", area: "Quality checks" },
  QualitySubmission: { label: "Quality check", area: "Quality checks" },
  ProductionBatch: { label: "Production run", area: "Production" },
  ProductionBatchBin: { label: "Bin in a production run", area: "Production" },
  RcnReceipt: { label: "Load (RCN receipt)", area: "Production" },
  RcnMoistureCheck: { label: "Quality check of a load", area: "Production" },
  RcnIssue: { label: "Issue of a load to production", area: "Production" },
  User: { label: "User", area: "Users" },
  BranchManagerSupplier: { label: "Branch Manager's supplier", area: "Users" },
  SupplierRequest: { label: "Supplier request", area: "Users" },
};

const FIELDS: Record<string, Record<string, string>> = {
  TransferRequest: {
    transferDate: "Date", fromWarehouse: "From", toWarehouse: "To", toStore: "To store", status: "Step", truckNo: "Truck number",
    dispatchedGrossKg: "Loaded weight (kg)", dispatchWhReceiptNo: "Warehouse receipt no. (dispatch)", receiveWhReceiptNo: "Warehouse receipt no. (arrival)",
    bagsReceived: "Bags received", receivedGrossKg: "Gross weight received (kg)", korReceived: "KOR received", moistureReceived: "Moisture received (%)",
    nutCountReceived: "Nut count received", receivedComment: "Comment on arrival", receivedLotNoRaw: "Their Lot number", dispatchedAt: "Dispatched at",
    receivedAt: "Received at", dispatchedBy: "Dispatched by", receivedBy: "Received by",
    sourceFicheNo: "Source / reference fiche number", transferFicheNo: "New transfer fiche number",
  },
  BinMove: { warehouse: "Warehouse", fromBin: "From Bin", toBin: "To Bin", kg: "Kg moved", bags: "Bags moved", date: "Date", createdById: "Recorded by" },
  YearCarry: { fromYear: "Left the Bin in", stockYear: "Stock of year", warehouse: "Warehouse", binCode: "Bin", kg: "Kg moved", moisture: "Moisture (%)", kor: "KOR", date: "Date", createdById: "Recorded by" },
  ProductionBatch: { name: "Name", startDate: "Start date", proposedBy: "Proposed by", warehouse: "Factory" },
  ProductionBatchBin: { binCode: "Source bin", plannedKg: "Planned (kg)" },
  FactoryLot: { factoryBin: "Production bin", coolingSilo: "Cooling silo", coolingAt: "Cooking finished at", bags: "No of bags" },
  LotCookRun: { date: "Date", adjustedKg: "Adjusted quantity (kg)" },
  RcnReceipt: {
    batchCode: "Production run", date: "Date", cropYear: "Crop year", btmNo: "BTM No", binCode: "Source bin", dustKg: "Dust (kg)",
    voidsKg: "Voids (kg)", finalisedAt: "Final weight saved at", finalisedById: "Final weight saved by",
    acceptedAt: "Accepted by production at", acceptedById: "Accepted by",
  },
  RcnIssue: {
    rcnType: "RCN", binStatus: "Bin status", dryBin: "Dry bin", bagsInStock: "Bags in stock after drying", bags: "Bags issued",
    avgBagKg: "Average empty bag weight (kg)", pallets: "Pallets", avgPalletKg: "Average pallet weight (kg)",
    grossKg: "Gross weight with jute bags (kg)", kor: "KOR at issue", moisture: "Moisture at issue (%)", nutCount: "Nut count at issue",
    gkG: "Good kernel at issue (g)", immatureG: "Immature at issue (g)", spotG: "Spotted at issue (g)", rejectionG: "Rejection at issue (g)",
    oilG: "Oil at issue (g)", voidsG: "Void at issue (g)", shellG: "Shell at issue (g)", remarks: "Remarks", savedById: "Saved by",
    bagsKgTyped: "Bags weight, typed (kg)", palletKgTyped: "Pallet weight, typed (kg)", netKgTyped: "Net issued, typed (kg)",
  },
  RcnPallet: { grossKg: "Gross weight (kg)", bags: "Bags", factoryBin: "Production bin", weighedById: "Weighed by", weighedAt: "Weighed at" },
  RcnEmptyPalletStack: { weightKg: "Empty pallets' weight (kg)", count: "Empty pallets weighed" },
  DayEndWeight: { date: "Day", factoryBin: "Production bin", dustKg: "Dust (kg)", voidsKg: "Voids (kg)", bagsKg: "Jute bags, typed at day end (kg)", savedById: "Saved by", savedAt: "Saved at" },
  DayEndPalletStack: { date: "Day", factoryBin: "Production bin", weightKg: "Empty pallets' weight (kg)", count: "Empty pallets weighed" },
  ProductionBinTakeOut: { date: "Date", factoryBin: "Production bin", kg: "Kg sent to silos", createdById: "Sent by" },
  FactoryBin: { code: "Production bin", warehouse: "Factory", createdById: "Added by" },
  MachinePeelingDay: { batchCode: "Production run", date: "Date", inputKg: "Peeling input (kg)", peeled: "Kg peeled", graded: "Kg per grade", createdById: "Recorded by" },
  PeelingDay: { batchCode: "Production run", date: "Date", grades: "Kg per grade", workers: "Workers", createdById: "Recorded by" },
  PackedLine: { batchCode: "Production run", date: "Date packed", productCode: "Material code", source: "From", factoryBin: "Production bin", lotCode: "Lot", pouches: "Pouches packed", createdById: "Recorded by" },
  PackedOut: { kind: "Where they went", contractNo: "Contract number", pouches: "Pouches", createdById: "Recorded by" },
  RcnMoistureCheck: {
    moisture: "Moisture (%)", nutCount: "Nut count", sampleG: "Sample (g)",
    ...Object.fromEntries(CUT_TEST_GRAMS.map(([key, label]) => [key, `${label} (g)`])),
    decision: "Result", status: "Approval", submittedById: "Taken by", submittedAt: "Taken at", reviewedById: "Reviewed by",
    reviewedAt: "Reviewed at", rejectReason: "Reason rejected",
  },
  // The cut test (14 Dec 2026) in the words its form uses, so Logs shows "Good kernel (g)", not "Good kernel g".
  TransferLot: { grossWeightKg: "Weight on the scale (kg)", moisture: "Moisture (%)", kor: "KOR", nutCount: "Nut count", ...TRANSFER_CUT_LABELS },
  TransferRequestLine: {
    bags: "Bags", netWeightKg: "Net weight (kg)", moisture: "Moisture (%)", kor: "KOR", nutCount: "Nut count", binCode: "Loaded from bin",
    receivedBinCode: "Unloaded into bin", bagsReceived: "Bags received",
  },
};

const humanize = (s: string) => {
  const words = s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase()
    .replace(/\bkg\b/g, "(kg)").replace(/\bno\b/g, "no.").replace(/\bkor\b/g, "KOR").replace(/\brcn\b/g, "RCN").replace(/\bgrn\b/g, "GRN")
    .replace(/\bbtm\b/g, "BTM").replace(/\bbkt\b/g, "BKT").replace(/\blot\b/g, "Lot").replace(/\bbin\b/g, "Bin");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * Every table is named here on purpose: one not named reads as "Other", never as Production (it used to, and quality
 * requests, transfer lots and fiches showed up as Production). tests/changeLog.test.ts checks no logged table is left out.
 */
export function entityLabel(entity: string): { label: string; area: LogArea } {
  if (ENTITIES[entity]) return ENTITIES[entity]!;
  if (entity in FACTORY_ENTITIES) return { label: FACTORY_ENTITIES[entity] || humanize(entity), area: "Production" };
  if (/^(Jute)/.test(entity)) return { label: humanize(entity), area: "Jute bags" };
  if (/^(Drying)/.test(entity)) return { label: humanize(entity), area: "Drying" };
  if (/^(Warehouse(Discharge|DispatchLine|ActivityLedgerEntry)|ActivityLedgerEntry|OtherActivity)$/.test(entity)) return { label: humanize(entity), area: "Procurement" };
  return { label: humanize(entity), area: "Other" };
}

/** A truck decision's column is the decision itself: "Decision: Quality check (QFS)". */
export function fieldLabel(entity: string, field: string | null, recordId: string | null): string | null {
  if (field === null) return null;
  if (entity === "ReceiptBranch" && field === "branchId") {
    const stageId = recordId?.split(" · ")[1];
    return `Decision: ${(stageId && stageById[stageId]?.title) || stageId || "step"}`;
  }
  return FIELDS[entity]?.[field] ?? field.split(", ").map(humanize).join(", ");
}
