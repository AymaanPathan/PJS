-- The issue's worked-out bag weight, pallet weight and net may be typed over (7 Dec 2026); null = worked out.
ALTER TABLE "RcnIssue" ADD COLUMN "bagsKgTyped" TEXT,
ADD COLUMN "palletKgTyped" TEXT,
ADD COLUMN "netKgTyped" TEXT;
