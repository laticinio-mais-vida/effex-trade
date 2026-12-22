import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Alert, AppState } from 'react-native'
import { useLateJustificationRequired } from '@/lib/events'
import { flushOutbox, onOutboxDrained } from '@/lib/offline/outbox'
import { loadDay } from '@/lib/offline/promotor'
import { cancelUploadReminder } from '@/lib/offline/reminder'
import { flushQueue, pingNow, startTracking, stopTracking, type TrackingMode } from '@/lib/tracking'
import type { Day, PermissionRequest } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'

type DayContextValue = {
  day: Day | null
  requests: PermissionRequest[]
  loading: boolean
  refreshing: boolean
  error: string | null
  refresh: () => Promise<void>
  reload: () => Promise<void>
  tracking: { mode: TrackingMode; reason?: string }
}

const DayContext = createContext<DayContextValue | null>(null)

/**
 * Estado do dia do promotor compartilhado entre as telas (roteiro, pedidos e rastreamento). O dia vem do servidor ou,
 * sem internet (ou com ações ainda na fila de envio), da cópia guardada no celular: lib/offline/promotor.ts.
 */
export function DayProvider({ children }: { children: ReactNode }) {
  const query = useQuery(loadDay)
  const day = query.data?.day ?? null
  const requests = query.data?.requests ?? []
  const [tracking, setTracking] = useState<DayContextValue['tracking']>({ mode: 'off' })

  // Rastreamento ligado entre o início e o encerramento do roteiro de hoje
  const active = !!day?.isToday && !!day.workDay?.startedAt && !dayClosed(day)
  const interval = day?.rules.trackingIntervalMinutes ?? 3
  // Fora da loja (nenhum atendimento aberto, almoço incluído) o envio é mais frequente, para o km percorrido (GPS) do
  // relatório (que serve para comparar com a rota, o que conta no km). O almoço em si não conta: a API tira esse intervalo (services/gps-km.ts)
  const moving = active && !day?.inProgressVisitId
  const movingSeconds = day?.rules.trackingMovingSeconds ?? 30
  const movingMeters = day?.rules.trackingMovingMeters ?? 200
  const [appActive, setAppActive] = useState(AppState.currentState === 'active')
  const applied = useRef<string | null>(null)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setAppActive(state === 'active'))
    return () => sub.remove()
  }, [])
  useEffect(() => {
    let cancelled = false
    if (!active) {
      applied.current = null
      void stopTracking()
      setTracking({ mode: 'off' })
      return
    }
    // O Android só liga (ou troca) o rastreamento com o app aberto: a troca que ficou para depois acontece na volta ao app
    const config = JSON.stringify([interval, moving, movingSeconds, movingMeters])
    if (!appActive || applied.current === config) return
    startTracking(interval, moving ? { seconds: movingSeconds, meters: movingMeters } : null).then((result) => {
      if (cancelled) return
      applied.current = config
      setTracking(result)
    })
    return () => {
      cancelled = true
    }
  }, [active, interval, moving, movingSeconds, movingMeters, appActive])

  // Modo primeiro plano (Expo Go / sem permissão "o tempo todo"): envia enquanto o app está aberto
  useEffect(() => {
    if (!active || tracking.mode !== 'foreground') return
    void pingNow(true)
    const timer = setInterval(
      () => {
        if (AppState.currentState === 'active') void pingNow()
      },
      moving ? movingSeconds * 1000 : interval * 60_000,
    )
    return () => clearInterval(timer)
  }, [active, tracking.mode, interval, moving, movingSeconds])

  // Ao voltar para o app: reenvia o que ficou guardado (posições e ações feitas sem internet) e atualiza o dia
  const reload = query.reload
  useEffect(() => {
    void flushOutbox()
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void flushQueue()
        void flushOutbox()
        void reload()
      }
    })
    return () => sub.remove()
  }, [reload])

  // A fila de envio esvaziou: o servidor já tem tudo, e o dia volta a vir dele
  useEffect(
    () =>
      onOutboxDrained(() => {
        void cancelUploadReminder()
        void reload()
      }),
    [reload],
  )

  // A API recusou uma ação por cliente de dia anterior sem justificativa: recarrega o dia para a trava aparecer
  useLateJustificationRequired(reload)

  // Enquanto houver pedido aguardando o supervisor, consulta a cada 20 s
  const hasPending = requests.some((r) => r.status === 'PENDENTE')
  useEffect(() => {
    if (!hasPending) return
    const timer = setInterval(() => void reload(), 20_000)
    return () => clearInterval(timer)
  }, [hasPending, reload])

  // Avisa quando um pedido pendente é decidido
  const previous = useRef<Map<string, string> | null>(null)
  useEffect(() => {
    if (!query.data) return
    const before = previous.current
    if (before) {
      for (const r of requests) {
        if (before.get(r.id) === 'PENDENTE' && r.status !== 'PENDENTE' && r.status !== 'CANCELADA') {
          const approved = r.status === 'APROVADA'
          Alert.alert(
            approved ? 'Liberação aprovada' : 'Liberação negada',
            `${r.typeLabel}${r.visit ? ` - ${r.visit.client.name}` : ''}${r.decisionNote ? `\n\n${r.decidedBy?.name ?? 'Supervisor'}: ${r.decisionNote}` : ''}`,
          )
        }
      }
    }
    previous.current = new Map(requests.map((r) => [r.id, r.status]))
  }, [query.data, requests])

  const value: DayContextValue = {
    day,
    requests,
    loading: query.loading,
    refreshing: query.refreshing,
    error: query.error,
    refresh: query.refresh,
    reload: useCallback(() => query.reload(), [query.reload]),
    tracking,
  }
  return <DayContext.Provider value={value}>{children}</DayContext.Provider>
}

export function useDay() {
  const ctx = useContext(DayContext)
  if (!ctx) throw new Error('useDay fora do DayProvider')
  return ctx
}

/** Roteiro encerrado (pelo promotor ou pelo sistema). */
export function dayClosed(day: Day | null | undefined) {
  return !!(day?.workDay?.closedAt ?? day?.workDay?.endedAt)
}

/** Almoço aberto: nenhuma atividade até abrir (ou justificar) o próximo cliente. */
export function onLunch(day: Day | null | undefined) {
  return !!day?.workDay?.lunchStartedAt && !day.workDay.lunchEndedAt
}

/** Tempo mínimo de almoço: a hora em que a volta fica liberada (null sem almoço aberto ou com a regra desligada). */
export function lunchBackAt(day: Day | null | undefined) {
  const min = day?.rules.lunchMinMinutes ?? 0
  if (!onLunch(day) || min <= 0) return null
  return new Date(new Date(day!.workDay!.lunchStartedAt!).getTime() + min * 60_000)
}

/**
 * Volta do almoço ainda travada pelo tempo mínimo: devolve a hora da liberação, ou null quando já pode voltar. A tela
 * se atualiza sozinha nessa hora (abrir, reabrir e justificar cliente voltam a valer).
 */
export function useLunchLock(day: Day | null | undefined) {
  const backAt = lunchBackAt(day)
  const ms = backAt?.getTime() ?? 0
  const [, setTick] = useState(0)
  useEffect(() => {
    const wait = ms - Date.now()
    if (!ms || wait <= 0) return
    const timer = setTimeout(() => setTick((t) => t + 1), wait + 500)
    return () => clearTimeout(timer)
  }, [ms])
  return backAt && Date.now() < ms ? backAt : null
}

export const permissionLabels: Record<string, string> = {
  CHECKIN_FORA_CERCA: 'Liberar cerca eletrônica do cliente',
  CERCA_LIVRE_DIA: 'Liberar cerca eletrônica do dia',
  DISPENSA_FOTOS: 'Liberar sem fotos obrigatórias',
  ALTERAR_ORDEM: 'Alterar ordem de atendimento',
  LIVRE_ORDEM_CLIENTE: 'Atender cliente fora da ordem',
  LIVRE_ORDEM_DIA: 'Dia sem ordem do roteiro',
  SUBSTITUIR_CLIENTE: 'Substituir cliente do roteiro',
  ADIANTAR_DIA: 'Adiantar um dia do roteiro',
}
