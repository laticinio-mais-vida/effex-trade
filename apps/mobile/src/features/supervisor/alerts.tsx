import { useEffect, useState } from 'react'
import { Alert, Linking, StyleSheet, Vibration, View } from 'react-native'
import type { CSSAnimationProperties } from 'react-native-reanimated'
import { Button, CartaoItem, LinkAcao } from '@/components/ui'
import { api } from '@/lib/api'
import { formatMinutes, formatTime, minutesSince } from '@/lib/format'
import { sendDecision } from '@/lib/offline/decisions'
import { space } from '@/lib/theme'
import type { SupervisorAlert } from '@/lib/types'

/** Alertas já avisados nesta sessão do app (não repete o aviso do mesmo alerta). */
const seen = new Set<string>()

export function fetchOpenAlerts() {
  return api<SupervisorAlert[]>('/supervisor/alerts')
}

/** Avisa (diálogo + vibração) os alertas abertos ainda não vistos nesta sessão. */
export function notifyNewAlerts(alerts: SupervisorAlert[]) {
  const fresh = alerts.filter((a) => !a.acknowledgedAt && !seen.has(a.id))
  if (fresh.length === 0) return
  fresh.forEach((a) => seen.add(a.id))
  Vibration.vibrate([0, 400, 200, 400])
  Alert.alert(fresh.length === 1 ? 'Almoço acima do limite' : `${fresh.length} alertas de almoço acima do limite`, fresh.map((a) => a.message).join('\n\n'))
}

/** Relógio que muda a cada minuto (duração ao vivo do almoço). */
export function useMinuteTick() {
  const [, setTick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 60_000)
    return () => clearInterval(timer)
  }, [])
}

/**
 * Alerta de almoço acima do limite, no card padrão: ícone em vermelho enquanto o promotor ainda está no almoço e em
 * âmbar depois que ele voltou (falta só o "ciente"). A duração ao vivo fica na linha de cima, que muda a cada minuto
 * sem animar; o status do rodapé só muda quando ele volta. "Ciente" é a ação do card; "Ligar", o link ao lado.
 */
export function AlertCard({ alert, onAcknowledged, entrada }: { alert: SupervisorAlert; onAcknowledged: () => void; entrada?: CSSAnimationProperties | null }) {
  const [busy, setBusy] = useState(false)
  const ongoing = !alert.resolvedAt && !alert.lunchEndedAt
  const noAlmoco = ongoing && !!alert.lunchStartedAt
  const telefone = alert.promotor.phone

  async function acknowledge() {
    setBusy(true)
    try {
      await sendDecision(`/supervisor/alerts/${alert.id}/ack`, { body: {} }, { label: `Ciente · almoço de ${alert.promotor.name}`, refs: [`alert:${alert.id}`] })
      onAcknowledged()
    } catch (e) {
      Alert.alert('Não foi possível marcar ciente', e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <CartaoItem
      entrada={entrada}
      icone="restaurant-outline"
      tomIcone={ongoing ? 'vermelho' : 'ambar'}
      sobre={noAlmoco ? `Almoço acima do limite · há ${formatMinutes(minutesSince(alert.lunchStartedAt))}` : 'Almoço acima do limite'}
      titulo={alert.promotor.name}
      descricao={alert.message}
      status={
        noAlmoco
          ? { texto: `Em almoço desde ${formatTime(alert.lunchStartedAt)}`, tom: 'naoFeito' }
          : { texto: `Voltou às ${formatTime(alert.lunchEndedAt ?? alert.resolvedAt)}`, tom: 'neutro' }
      }
      acao={
        <View style={estilos.acoes}>
          {telefone ? <LinkAcao titulo="Ligar" onPress={() => void Linking.openURL(`tel:${telefone.replace(/[^\d+]/g, '')}`)} /> : null}
          <Button title="Ciente" small onPress={acknowledge} loading={busy} />
        </View>
      }
    />
  )
}

const estilos = StyleSheet.create({
  // Sempre à direita do rodapé, mesmo quando desce para a linha de baixo (letra grande)
  acoes: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginLeft: 'auto' },
})
