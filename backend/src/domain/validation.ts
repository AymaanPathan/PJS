// Server-side enforcement of the Sept 2026 clarification's binding rules. The frontend only ever
// showed these as notes — it never blocked a bad write, and localStorage never could.
//
// Note the split: these are HARD rules that reject a write (422). Data-quality findings are a
// different thing entirely — they are warnings attached to a successful write, because the real
// client data violates them and blocking would make it unimportable. See domain/dataQuality/.

/** A Bin no warehouse has claimed yet (imported that way): never offered or accepted until an admin sets where it is. */
export const binWithoutWarehouseMessage = (code: string) =>
  `Bin ${code} isn't assigned to a warehouse yet. An admin sets its warehouse in Masters › Bins, then it can be used.`;

export class ValidationError extends Error {
  /** Sent alongside the message (the 422's `detail`) when the page can do more than print it — e.g. link to a record. */
  detail?: unknown;
  constructor(message: string, detail?: unknown) {
    super(message);
    this.name = "ValidationError";
    this.detail = detail;
  }
}

/**
 * Confirmed rule: "after the Lot Number is assigned, the Warehouse Team decides the Bin Number."
 * A Bin can never be allocated before its Lot exists.
 */
export function assertLotBeforeBin(currentLotNo: string | null | undefined, incomingBinNo: string | null | undefined): void {
  if (incomingBinNo && incomingBinNo.trim() && !(currentLotNo && currentLotNo.trim())) {
    throw new ValidationError(
      "Cannot allocate a Bin before this receipt has a Lot Number — the Lot Number is assigned first, at truck-unload approval."
    );
  }
}

/**
 * Confirmed rule: "a rejected truck must stay visible in the system — Status = Rejected, with a
 * reason — not disappear." Enforced at the moment n-qfs is set to fail, rather than trusting a
 * later optional write to the reject stage.
 *
 * NOTE: the 50 seeded receipts include 6 that are already rejected with no reason recorded. The
 * seeder therefore goes through the service layer with bypassValidation, and those 6 are reported
 * as a `rejected_without_reason` finding rather than being silently given an invented reason.
 */
export function assertRejectionHasReason(branchId: string, reason: string | null | undefined): void {
  if (branchId === "fail" && (!reason || !reason.trim())) {
    throw new ValidationError('A rejected truck requires "Reason for rejection" — the record must persist with a reason, not vanish.');
  }
}

/**
 * Confirmed rule: drying is always issued and tracked at the specific Lot/quantity level, never at
 * the whole-Bin level — one Bin can mix several Lots, so "dry this Bin" is not a valid operation.
 */
export function assertDryingJobHasLot(job: { lotNo?: string | null; bin?: string | null }): void {
  if (!job.lotNo || !job.lotNo.trim()) {
    throw new ValidationError(
      "A drying job must identify the specific Lot/quantity being dried — never issue drying against a whole Bin, since one Bin can hold multiple Lots."
    );
  }
}

/**
 * Confirmed against the real data: a BTM lands in exactly one destination Bin (0/104 violations in
 * "1. RCN Receipts.xlsx", even the 7 BTMs that have more than one line because they drew RCN from
 * more than one source bin — the source bin varies per line, the destination bin never does).
 */
export function assertOneBinPerBtm(existingBinNo: string | null | undefined, incomingBinNo: string): void {
  if (existingBinNo && existingBinNo.trim() && incomingBinNo && incomingBinNo.trim() && existingBinNo !== incomingBinNo) {
    throw new ValidationError(
      `This BTM is already recorded against Bin "${existingBinNo}" — a BTM lands in exactly one Bin. ` +
      `Got "${incomingBinNo}" instead.`
    );
  }
}

/**
 * Same rule, Lot side: confirmed 0/107 violations in "6. Cooking Process Report.xlsx". A Lot is
 * created at Cooking and belongs to exactly one Bin from then on.
 */
export function assertOneBinPerLot(existingBinNo: string | null | undefined, incomingBinNo: string): void {
  if (existingBinNo && existingBinNo.trim() && incomingBinNo && incomingBinNo.trim() && existingBinNo !== incomingBinNo) {
    throw new ValidationError(
      `This Lot is already recorded against Bin "${existingBinNo}" — a Lot belongs to exactly one Bin. ` +
      `Got "${incomingBinNo}" instead.`
    );
  }
}

/** No valid session — the request never established who is asking (401). */
export class UnauthorizedError extends Error {
  constructor(message = "Sign in required.") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

/** The address names a year no Admin has opened (404). */
export class YearNotOpenError extends Error {
  constructor(year: number) {
    super(`${year} hasn't been opened yet.`);
    this.name = "YearNotOpenError";
  }
}

/** Signed in, but this role/warehouse may not do this (403). Distinct from ValidationError, which
 * is about the data being wrong, not the caller. */
export class ForbiddenError extends Error {
  constructor(message = "You don't have permission to do that.") {
    super(message);
    this.name = "ForbiddenError";
  }
}
