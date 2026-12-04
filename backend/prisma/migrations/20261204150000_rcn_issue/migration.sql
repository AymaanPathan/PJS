-- The warehouse's issue of a load to production (4 Dec 2026): one row of the client's "Factory Warehouse RCN Transfer to
-- Production Report". Its net is worked out from gross and bags, so the typed net of the morning's migration goes.
ALTER TABLE "RcnReceipt" DROP COLUMN "netIssuedKg";

CREATE TABLE "RcnIssue" (
    "rcnReceiptId" TEXT NOT NULL,
    "rcnType" TEXT NOT NULL,
    "binStatus" TEXT NOT NULL,
    "dryBin" TEXT,
    "bagsInStock" TEXT,
    "bags" TEXT NOT NULL,
    "avgBagKg" TEXT NOT NULL,
    "pallets" TEXT,
    "avgPalletKg" TEXT,
    "grossKg" TEXT NOT NULL,
    "kor" TEXT,
    "moisture" TEXT,
    "nutCount" TEXT,
    "gkG" TEXT,
    "immatureG" TEXT,
    "spotG" TEXT,
    "rejectionG" TEXT,
    "oilG" TEXT,
    "voidsG" TEXT,
    "shellG" TEXT,
    "remarks" TEXT,
    "savedById" TEXT NOT NULL,
    "savedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RcnIssue_pkey" PRIMARY KEY ("rcnReceiptId")
);

ALTER TABLE "RcnIssue" ADD CONSTRAINT "RcnIssue_rcnReceiptId_fkey" FOREIGN KEY ("rcnReceiptId") REFERENCES "RcnReceipt"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RcnIssue" ADD CONSTRAINT "RcnIssue_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
