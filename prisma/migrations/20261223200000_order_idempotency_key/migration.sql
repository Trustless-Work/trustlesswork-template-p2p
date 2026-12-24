-- No version before this one could create orders, so the table is empty.
ALTER TABLE "Order" ADD COLUMN "idempotencyKey" UUID NOT NULL;

CREATE UNIQUE INDEX "Order_idempotencyKey_key" ON "Order"("idempotencyKey");
