import { isRunningInExpoGo } from 'expo'
import * as Notifications from 'expo-notifications'
import { router } from 'expo-router'
import { useEffect } from 'react'
import { Platform } from 'react-native'
import { api } from './api'

/**
 * Notificação push do supervisor (Firebase), para os avisos chegarem com o app fechado: tempo acima da média,
 * atendimento ou deslocamento passando do limite, almoço longo. O app entrega ao servidor o "endereço" do celular
 * (token FCM) a cada abertura; o servidor (api/src/services/push.ts) é quem envia. Sem o google-services.json no
 * build, não há token e nada disso acontece: o app segue com os avisos de dentro dele. Nenhuma falha daqui trava o app.
 */

const CHANNEL = 'supervisor'
let current: string | null = null
/** Conta logada recebe push (layout do supervisor montado). Falso depois de sair da conta: nada mais é registrado. */
let active = false
/** Registro a caminho do servidor: o "Sair" espera por ele, para a remoção não chegar antes e o registro reviver. */
let pending: Promise<unknown> = Promise.resolve()
// O Expo Go (SDK 53+) não tem push no Android e o expo-notifications dá erro ao tentar: lá, o supervisor fica só com
// os avisos de dentro do app. É o mesmo teste que o expo-notifications usa para dar o erro
const pushIndisponivel = Platform.OS === 'android' && isRunningInExpoGo()

/** Entrega o token ao servidor, uma vez por token (o mesmo token de novo não gera outra chamada). */
async function sendToken(token: unknown) {
  if (!active || typeof token !== 'string' || !token || token === current) return
  current = token
  const request = api('/auth/push-token', { body: { token } })
  pending = request.catch(() => {})
  try {
    await request
  } catch {
    // sem internet ou servidor antigo: tenta de novo na próxima abertura
    if (current === token) current = null
  }
}

async function register() {
  if (Platform.OS !== 'android') return
  try {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Avisos da equipe',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 300, 200, 300],
    })
    const perm = await Notifications.getPermissionsAsync()
    const granted = perm.granted || (perm.canAskAgain && (await Notifications.requestPermissionsAsync()).granted)
    if (!granted) return
    // No Android, este pedido também dispara o evento de token novo (addPushTokenListener abaixo): o sendToken ignora o
    // token repetido. Antes o evento chamava o register de novo e virava um laço de milhares de chamadas por minuto
    const { data } = await Notifications.getDevicePushTokenAsync()
    await sendToken(data)
  } catch {
    // sem Firebase no build, sem internet ou servidor antigo: segue sem push
  }
}

/** Registra o celular e abre a aba certa quando o supervisor toca no aviso. Usar no layout do supervisor. */
export function useSupervisorPush() {
  useEffect(() => {
    if (pushIndisponivel) return
    active = true
    void register()
    // Token trocado pelo Firebase (raro): o evento já traz o token novo, sem pedir outro
    const tokenSub = Notifications.addPushTokenListener((t) => void sendToken(t.data))
    const openScreen = (data: unknown) => {
      const screen = (data as { screen?: string } | null)?.screen
      // Tempos fica dentro da Gestão (a quarta aba do topo)
      if (screen === 'tempos') router.navigate('/supervisor?secao=tempos')
      else if (screen === 'index') router.navigate('/supervisor')
    }
    const tapSub = Notifications.addNotificationResponseReceivedListener((r) => openScreen(r.notification.request.content.data))
    // App aberto pelo toque no aviso (estava fechado)
    void Notifications.getLastNotificationResponseAsync().then((r) => r && openScreen(r.notification.request.content.data))
    return () => {
      active = false
      tokenSub.remove()
      tapSub.remove()
    }
  }, [])
}

/** Ao sair da conta, o celular deixa de receber os avisos dela. Chamar antes de apagar o token de login. */
export async function unregisterPush() {
  // Primeiro desliga: um registro ainda em andamento não pode recriar o celular na conta que está saindo
  active = false
  const token = current
  current = null
  await pending
  if (!token) return
  try {
    await api('/auth/push-token/remove', { body: { token } })
  } catch {}
}
