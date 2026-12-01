-- AlterTable
ALTER TABLE "WorkDay" ADD COLUMN     "geofenceWaived" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Visit" ADD COLUMN     "checkinOutsideGeofence" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "clientLocationUpdatedAt" TIMESTAMP(3),
ADD COLUMN     "clientPreviousLat" DOUBLE PRECISION,
ADD COLUMN     "clientPreviousLng" DOUBLE PRECISION;
