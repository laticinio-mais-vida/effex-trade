-- CreateTable
CREATE TABLE "PremiacaoClosing" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "closedById" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "snapshot" JSONB NOT NULL,
    "reopenedById" TEXT,
    "reopenedAt" TIMESTAMP(3),

    CONSTRAINT "PremiacaoClosing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PremiacaoClosing_month_idx" ON "PremiacaoClosing"("month");

-- AddForeignKey
ALTER TABLE "PremiacaoClosing" ADD CONSTRAINT "PremiacaoClosing_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PremiacaoClosing" ADD CONSTRAINT "PremiacaoClosing_reopenedById_fkey" FOREIGN KEY ("reopenedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
