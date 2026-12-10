/** Notificações locais: sem efeito no navegador. */
const granted = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' }
const subscription = { remove() {} }

export const AndroidImportance = { UNKNOWN: 0, UNSPECIFIED: 1, NONE: 2, MIN: 3, LOW: 4, DEFAULT: 5, HIGH: 6, MAX: 7 }
export const SchedulableTriggerInputTypes = {
  CALENDAR: 'calendar',
  DAILY: 'daily',
  WEEKLY: 'weekly',
  MONTHLY: 'monthly',
  YEARLY: 'yearly',
  DATE: 'date',
  TIME_INTERVAL: 'timeInterval',
}

export function setNotificationHandler() {}
export const setNotificationChannelAsync = async () => null
export const getPermissionsAsync = async () => granted
export const requestPermissionsAsync = async () => granted
export const scheduleNotificationAsync = async () => 'tutorial'
export const cancelScheduledNotificationAsync = async () => {}
export const getLastNotificationResponseAsync = async () => null
export const getDevicePushTokenAsync = async () => {
  throw new Error('Push indisponível no navegador')
}
export const addPushTokenListener = () => subscription
export const addNotificationResponseReceivedListener = () => subscription
