-- The cooking report's own name for it (Dec 2026): "Adjusted Quantity". The values stay as they were.
ALTER TABLE "LotCookRun" RENAME COLUMN "damagedKg" TO "adjustedKg";
