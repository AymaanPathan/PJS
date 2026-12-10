-- A factory's list of production bins (8 Dec 2026): picked from a dropdown, added to by the Production Incharge.
CREATE TABLE "FactoryBin" (
    "id" SERIAL NOT NULL,
    "warehouse" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FactoryBin_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FactoryBin_warehouse_code_key" ON "FactoryBin"("warehouse", "code");
ALTER TABLE "FactoryBin" ADD CONSTRAINT "FactoryBin_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The list starts with the production bins pallets already went into at each factory: real, typed by production. Nothing
-- is taken from the old ProductionBin import, which mixes Lot numbers in with bins.
INSERT INTO "FactoryBin" ("warehouse", "code")
SELECT DISTINCT b."warehouse", upper(trim(p."factoryBin"))
FROM "RcnPallet" p
JOIN "RcnReceipt" r ON r."id" = p."rcnReceiptId"
JOIN "ProductionBatch" b ON b."code" = r."batchCode"
WHERE trim(coalesce(p."factoryBin", '')) <> ''
ON CONFLICT DO NOTHING;
