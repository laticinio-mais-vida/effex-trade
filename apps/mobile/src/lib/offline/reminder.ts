import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'
import { ensureNotifications } from '../timing'

/**
 * Lembrete de envio. Com o roteiro encerrado o serviço de localização para e, com o app fechado, nada mais é enviado. Se
 * ficaram registros só no celular, uma notificação local lembra o promotor de abrir o app com internet. É cancelada
 * quando a fila esvazia. Qualquer falha de notificação é ignorada: nada aqui pode travar o encerramento.
 */

const CHANNEL = 'envios'
const ID = 'envio-pendente'
const AFTER_SECONDS = 2 * 60 * 60

export async function scheduleUploadReminder(count: number) {
  try {
    if (!(await ensureNotifications())) return
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL, { name: 'Registros aguardando envio', importance: Notifications.AndroidImportance.DEFAULT })
    }
    await Notifications.cancelScheduledNotificationAsync(ID).catch(() => {})
    await Notifications.scheduleNotificationAsync({
      identifier: ID,
      content: {
        title: 'Registros ainda não enviados',
        body: `${count} ${count === 1 ? 'registro do seu dia ainda está' : 'registros do seu dia ainda estão'} só neste celular. Abra o EFFEX Trade com internet para enviar.`,
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: AFTER_SECONDS, channelId: CHANNEL },
    })
  } catch {}
}

export function cancelUploadReminder() {
  return Notifications.cancelScheduledNotificationAsync(ID).catch(() => {})
}
