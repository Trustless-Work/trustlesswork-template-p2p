-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "holdAt" TIMESTAMPTZ(3),
ADD COLUMN     "holdCode" VARCHAR(80);

-- AlterTable
ALTER TABLE "Escrow" ADD COLUMN     "reconciledAt" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "Escrow_reconciledAt_idx" ON "Escrow"("reconciledAt");

