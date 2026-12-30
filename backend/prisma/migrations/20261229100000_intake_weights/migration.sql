-- 29 Dec 2026: the day's jute bags may be weighed and typed at day end (null: the pallets' own bags weights added up), and the
-- warehouse no longer types a gross weight on its issue: production weighs the load.
ALTER TABLE "DayEndWeight" ADD COLUMN "bagsKg" TEXT;
ALTER TABLE "RcnIssue" ALTER COLUMN "grossKg" DROP NOT NULL;
