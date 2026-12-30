-- The year the RCN belongs to (30 Dec 2026, user): stock of any earlier year can be moved, and 2026's that went through 2027
-- must still read as 2026's in 2028. "fromYear" stays the year whose Bin it left. Until now only the first move was possible.
ALTER TABLE "YearCarry" ADD COLUMN "stockYear" INTEGER;
UPDATE "YearCarry" SET "stockYear" = "fromYear";
ALTER TABLE "YearCarry" ALTER COLUMN "stockYear" SET NOT NULL;
