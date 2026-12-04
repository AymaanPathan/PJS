-- A load's quality is checked at two points (4 Dec 2026): at intake (production's, every check so far) and at issue, when the
-- warehouse gives the load. The issue check goes to the QFS Officer and the Warehouse Incharge approves it like any other, so
-- the quality the warehouse typed on the issue itself goes.
ALTER TABLE "RcnMoistureCheck" ADD COLUMN "point" TEXT NOT NULL DEFAULT 'intake';

ALTER TABLE "RcnIssue" DROP COLUMN "kor",
DROP COLUMN "moisture",
DROP COLUMN "nutCount",
DROP COLUMN "gkG",
DROP COLUMN "immatureG",
DROP COLUMN "spotG",
DROP COLUMN "rejectionG",
DROP COLUMN "oilG",
DROP COLUMN "voidsG",
DROP COLUMN "shellG";
