-- No gate pass on a dispatch truck (9 Dec 2026, user): no client file has one. A truck closes on both weights and its vendor.
DROP INDEX IF EXISTS "TruckMovement_warehouse_gatePassNo_key";
ALTER TABLE "TruckMovement" DROP COLUMN "gatePassNo";
