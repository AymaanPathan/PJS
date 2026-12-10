-- A day of manual peeling (8 Dec 2026): kg per grade and each worker's kg, per production run.
CREATE TABLE "PeelingDay" (
    "id" SERIAL NOT NULL,
    "batchCode" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "grades" JSONB NOT NULL,
    "workers" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PeelingDay_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PeelingDay_batchCode_idx" ON "PeelingDay"("batchCode");
ALTER TABLE "PeelingDay" ADD CONSTRAINT "PeelingDay_batchCode_fkey" FOREIGN KEY ("batchCode") REFERENCES "ProductionBatch"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PeelingDay" ADD CONSTRAINT "PeelingDay_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
