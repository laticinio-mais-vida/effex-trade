-- Botões de Roteiros: cerca eletrônica, ordem e tempo mínimo de almoço por dia da semana do roteiro fixo e por cliente
-- em cada dia, com a cópia no dia gerado (WorkDay) e nas visitas
-- AlterTable
ALTER TABLE "RouteItem" ADD COLUMN     "geofence" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "routeOrder" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "WorkDay" ADD COLUMN     "geofenceOff" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lunchMinimumOff" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "routeOrderOff" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Visit" ADD COLUMN     "geofenceOff" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "routeOrderOff" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "RouteDayRule" (
    "promotorId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "geofence" BOOLEAN NOT NULL DEFAULT true,
    "routeOrder" BOOLEAN NOT NULL DEFAULT true,
    "lunchMinimum" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RouteDayRule_pkey" PRIMARY KEY ("promotorId","weekday")
);

-- AddForeignKey
ALTER TABLE "RouteDayRule" ADD CONSTRAINT "RouteDayRule_promotorId_fkey" FOREIGN KEY ("promotorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

