/**
 * GPS da gravação: a posição vem de `window.__geo = { latitude, longitude, accuracy }`, que o roteiro de captura muda
 * conforme o promotor "anda" de um cliente para outro.
 */
const granted = { status: 'granted', granted: true, canAskAgain: true, expires: 'never', android: { accuracy: 'fine' } }

export const Accuracy = { Lowest: 1, Low: 2, Balanced: 3, High: 4, Highest: 5, BestForNavigation: 6 }
export const ActivityType = { Other: 1, AutomotiveNavigation: 2, Fitness: 3, OtherNavigation: 4, Airborne: 5 }

function current() {
  const geo = globalThis.__geo ?? { latitude: -12.9714, longitude: -38.5014, accuracy: 8 }
  return {
    coords: { latitude: geo.latitude, longitude: geo.longitude, accuracy: geo.accuracy ?? 8, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
    timestamp: Date.now(),
    mocked: false,
  }
}

export const getForegroundPermissionsAsync = async () => granted
export const requestForegroundPermissionsAsync = async () => granted
export const getBackgroundPermissionsAsync = async () => granted
export const requestBackgroundPermissionsAsync = async () => granted
export const hasServicesEnabledAsync = async () => true
export const getCurrentPositionAsync = async () => current()
export const getLastKnownPositionAsync = async () => current()

let started = false
export const hasStartedLocationUpdatesAsync = async () => started
export const startLocationUpdatesAsync = async () => {
  started = true
}
export const stopLocationUpdatesAsync = async () => {
  started = false
}
