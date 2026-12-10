-- RCN sent to the silos before its day's net is known (8 Dec 2026): "gross", its net worked out at day end. Older rows were net.
ALTER TABLE "ProductionBinTakeOut" ADD COLUMN "basis" TEXT NOT NULL DEFAULT 'net';
