-- A pallet's bags' weight is typed now (1 Dec 2026), no longer only the tally sheet's =J*0.65. Existing pallets stay NULL:
-- they keep counting the formula (contract palletBagsKg), so no weighed load's net, bin stock or silo stock moves.
ALTER TABLE "RcnPallet" ADD COLUMN "bagsKg" TEXT;
