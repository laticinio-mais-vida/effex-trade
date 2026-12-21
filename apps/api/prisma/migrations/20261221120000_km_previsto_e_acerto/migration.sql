-- CreateTable
CREATE TABLE "KmClosing" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "closedById" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "through" DATE NOT NULL,
    "reopenedById" TEXT,
    "reopenedAt" TIMESTAMP(3),

    CONSTRAINT "KmClosing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KmPlannedDay" (
    "id" TEXT NOT NULL,
    "closingId" TEXT NOT NULL,
    "promotorId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "km" DOUBLE PRECISION NOT NULL,
    "homeKm" DOUBLE PRECISION,
    "clients" JSONB NOT NULL,

    CONSTRAINT "KmPlannedDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KmSettledDay" (
    "id" TEXT NOT NULL,
    "closingId" TEXT NOT NULL,
    "promotorId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "plannedKm" DOUBLE PRECISION NOT NULL,
    "executedKm" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "KmSettledDay_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KmClosing_month_idx" ON "KmClosing"("month");

-- CreateIndex
CREATE INDEX "KmPlannedDay_promotorId_date_idx" ON "KmPlannedDay"("promotorId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "KmPlannedDay_closingId_promotorId_date_key" ON "KmPlannedDay"("closingId", "promotorId", "date");

-- CreateIndex
CREATE INDEX "KmSettledDay_closingId_idx" ON "KmSettledDay"("closingId");

-- CreateIndex
CREATE UNIQUE INDEX "KmSettledDay_promotorId_date_key" ON "KmSettledDay"("promotorId", "date");

-- AddForeignKey
ALTER TABLE "KmClosing" ADD CONSTRAINT "KmClosing_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KmClosing" ADD CONSTRAINT "KmClosing_reopenedById_fkey" FOREIGN KEY ("reopenedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KmPlannedDay" ADD CONSTRAINT "KmPlannedDay_closingId_fkey" FOREIGN KEY ("closingId") REFERENCES "KmClosing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KmPlannedDay" ADD CONSTRAINT "KmPlannedDay_promotorId_fkey" FOREIGN KEY ("promotorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KmSettledDay" ADD CONSTRAINT "KmSettledDay_closingId_fkey" FOREIGN KEY ("closingId") REFERENCES "KmClosing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KmSettledDay" ADD CONSTRAINT "KmSettledDay_promotorId_fkey" FOREIGN KEY ("promotorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

