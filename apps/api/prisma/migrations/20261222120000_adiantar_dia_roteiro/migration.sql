-- AlterEnum
ALTER TYPE "VisitOrigin" ADD VALUE 'ADIANTADA';

-- AlterTable
ALTER TABLE "Visit" ADD COLUMN "advancedFrom" DATE;

-- CreateTable
CREATE TABLE "RouteAdvance" (
    "id" TEXT NOT NULL,
    "promotorId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "doneOn" DATE NOT NULL,
    "visitId" TEXT,
    "requestId" TEXT,
    "reopenedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RouteAdvance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RouteAdvance_visitId_key" ON "RouteAdvance"("visitId");

-- CreateIndex
CREATE INDEX "RouteAdvance_promotorId_date_idx" ON "RouteAdvance"("promotorId", "date");

-- CreateIndex
CREATE INDEX "RouteAdvance_promotorId_doneOn_idx" ON "RouteAdvance"("promotorId", "doneOn");

-- CreateIndex
CREATE UNIQUE INDEX "RouteAdvance_promotorId_clientId_date_key" ON "RouteAdvance"("promotorId", "clientId", "date");

-- AddForeignKey
ALTER TABLE "RouteAdvance" ADD CONSTRAINT "RouteAdvance_promotorId_fkey" FOREIGN KEY ("promotorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RouteAdvance" ADD CONSTRAINT "RouteAdvance_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RouteAdvance" ADD CONSTRAINT "RouteAdvance_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "Visit"("id") ON DELETE SET NULL ON UPDATE CASCADE;
