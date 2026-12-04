-- The net the warehouse weighed when it gave a load to production (the client's transfer-to-production report). Optional;
-- received (production's net) and the difference are worked out, never stored.
ALTER TABLE "RcnReceipt" ADD COLUMN "netIssuedKg" TEXT;
