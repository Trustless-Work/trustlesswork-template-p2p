-- One transaction can pay into the escrows of two orders: key money rows by escrow too.
-- The new key is created before the old one is dropped. It starts with "escrowId", so the plain
-- "escrowId" index is redundant and is dropped as well. No data changes.
CREATE UNIQUE INDEX "MoneyMovement_escrowId_txHash_kind_key" ON "MoneyMovement"("escrowId", "txHash", "kind");

DROP INDEX "MoneyMovement_txHash_kind_key";

DROP INDEX "MoneyMovement_escrowId_idx";
