-- Production run by production bin (1 Dec 2026): each day's empty pallets, dust and voids per production bin, and the RCN
-- taken out of a production bin for calibration. A production bin's stock is worked out from these and the loads' pallets.
CREATE TABLE "DayEndWeight" (
    "batchCode" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "factoryBin" TEXT NOT NULL,
    "dustKg" TEXT,
    "voidsKg" TEXT,
    "savedById" TEXT NOT NULL,
    "savedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DayEndWeight_pkey" PRIMARY KEY ("batchCode","date","factoryBin")
);

CREATE TABLE "DayEndPalletStack" (
    "id" SERIAL NOT NULL,
    "batchCode" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "factoryBin" TEXT NOT NULL,
    "weightKg" TEXT NOT NULL,
    "count" TEXT,
    CONSTRAINT "DayEndPalletStack_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProductionBinTakeOut" (
    "id" SERIAL NOT NULL,
    "batchCode" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "factoryBin" TEXT NOT NULL,
    "kg" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProductionBinTakeOut_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DayEndPalletStack_batchCode_date_factoryBin_idx" ON "DayEndPalletStack"("batchCode", "date", "factoryBin");
CREATE INDEX "ProductionBinTakeOut_batchCode_factoryBin_idx" ON "ProductionBinTakeOut"("batchCode", "factoryBin");

ALTER TABLE "DayEndWeight" ADD CONSTRAINT "DayEndWeight_batchCode_fkey" FOREIGN KEY ("batchCode") REFERENCES "ProductionBatch"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DayEndWeight" ADD CONSTRAINT "DayEndWeight_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DayEndPalletStack" ADD CONSTRAINT "DayEndPalletStack_batchCode_date_factoryBin_fkey" FOREIGN KEY ("batchCode", "date", "factoryBin") REFERENCES "DayEndWeight"("batchCode", "date", "factoryBin") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductionBinTakeOut" ADD CONSTRAINT "ProductionBinTakeOut_batchCode_fkey" FOREIGN KEY ("batchCode") REFERENCES "ProductionBatch"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProductionBinTakeOut" ADD CONSTRAINT "ProductionBinTakeOut_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
