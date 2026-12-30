-- RCN brought from the year before into this year's Bins, for production (28 Dec 2026, client). Each year is a schema of its
-- own with these same tables (src/years/schema.ts), so the row is saved in the new year and the old one reads it from there.
CREATE TABLE "YearCarry" (
    "id" SERIAL NOT NULL,
    "fromYear" INTEGER NOT NULL,
    "warehouse" TEXT NOT NULL,
    "binCode" TEXT NOT NULL,
    "kg" DECIMAL(14,2) NOT NULL,
    "moisture" DOUBLE PRECISION,
    "kor" DOUBLE PRECISION,
    "date" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "YearCarry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "YearCarry_warehouse_idx" ON "YearCarry"("warehouse");
ALTER TABLE "YearCarry" ADD CONSTRAINT "YearCarry_binCode_fkey" FOREIGN KEY ("binCode") REFERENCES "Bin"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "YearCarry" ADD CONSTRAINT "YearCarry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
