-- CreateEnum
CREATE TYPE "JustificationDecision" AS ENUM ('ACEITA', 'RECUSADA');

-- CreateTable
CREATE TABLE "JustificationReview" (
    "id" TEXT NOT NULL,
    "visitId" TEXT NOT NULL,
    "decision" "JustificationDecision" NOT NULL,
    "note" TEXT,
    "decidedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JustificationReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JustificationDiscard" (
    "id" TEXT NOT NULL,
    "visitId" TEXT NOT NULL,
    "promotorId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "reasonId" TEXT,
    "reasonLabel" TEXT,
    "text" TEXT,
    "justifiedAt" TIMESTAMP(3),
    "justifyLat" DOUBLE PRECISION,
    "justifyLng" DOUBLE PRECISION,
    "decision" "JustificationDecision",
    "decisionNote" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "discardedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JustificationDiscard_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "JustificationReview_visitId_key" ON "JustificationReview"("visitId");

-- CreateIndex
CREATE INDEX "JustificationReview_decidedById_idx" ON "JustificationReview"("decidedById");

-- CreateIndex
CREATE INDEX "JustificationDiscard_visitId_idx" ON "JustificationDiscard"("visitId");

-- CreateIndex
CREATE INDEX "JustificationDiscard_promotorId_date_idx" ON "JustificationDiscard"("promotorId", "date");

-- AddForeignKey
ALTER TABLE "JustificationReview" ADD CONSTRAINT "JustificationReview_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "Visit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JustificationReview" ADD CONSTRAINT "JustificationReview_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
