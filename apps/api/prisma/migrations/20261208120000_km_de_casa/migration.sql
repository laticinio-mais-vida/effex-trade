-- Casa do promotor no mapa (cadastro) e ida e volta de casa no km do dia
-- AlterTable
ALTER TABLE "User" ADD COLUMN     "addressLat" DOUBLE PRECISION,
ADD COLUMN     "addressLng" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "WorkDay" ADD COLUMN     "homeLat" DOUBLE PRECISION,
ADD COLUMN     "homeLng" DOUBLE PRECISION,
ADD COLUMN     "homeToFirstMeters" DOUBLE PRECISION,
ADD COLUMN     "lastToHomeMeters" DOUBLE PRECISION;
