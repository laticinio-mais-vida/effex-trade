import { useTabsOptions } from '@/components/navigation'
import { tabBadge, tabIcon } from '@/components/tabIcon'
import { Tabs } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Vibration } from 'react-native'
import { fetchOpenAlerts, notifyNewAlerts } from '@/features/supervisor/alerts'
import { PendentesGestaoContext } from '@/features/supervisor/pendentesGestao'
import { api } from '@/lib/api'
import { useBadgesChanged } from '@/lib/events'
import { useSupervisorPush } from '@/lib/push'
import type { SupervisorSummary } from '@/lib/types'

export default function SupervisorTabs() {
  const [counts, setCounts] = useState({ requests: 0, alerts: 0, vendorAudits: 0, photos: 0, contests: 0, justifications: 0, times: 0 })
  // Desvios de tempo sem ciente na última consulta (null: ainda não consultou), para avisar só os novos
  const lastTimes = useRef<number | null>(null)
  // Pedidos de liberação pendentes na última consulta (ex.: check-in fora da cerca), para avisar só os novos
  const lastRequests = useRef<number | null>(null)
  const tabsOptions = useTabsOptions()
  useSupervisorPush()

  const refresh = useCallback(() => {
    Promise.all([api<SupervisorSummary>('/supervisor/summary'), api<{ pending: number }>('/audit/summary')])
      .then(([s, a]) => {
        const alerts = s.openAlerts ?? 0
        const times = s.pendingTimeFlags ?? 0
        setCounts({ requests: s.pendingRequests, alerts, vendorAudits: s.pendingVendorAudits, photos: a.pending, contests: s.pendingContests ?? 0, justifications: s.pendingJustifications ?? 0, times })
        if (lastTimes.current != null && times > lastTimes.current) {
          Vibration.vibrate([0, 300, 150, 300])
          Alert.alert('Tempo fora da média', `${times - lastTimes.current} novo(s) desvio(s) de tempo na sua equipe. Veja em Gestão, na aba Tempos.`)
        }
        lastTimes.current = times
        if (lastRequests.current != null && s.pendingRequests > lastRequests.current) {
          const n = s.pendingRequests - lastRequests.current
          Vibration.vibrate([0, 300, 150, 300])
          Alert.alert(
            'Pedido de liberação',
            `${n === 1 ? 'Chegou 1 pedido novo' : `Chegaram ${n} pedidos novos`} de liberação (ex.: check-in fora da cerca, que trava o check-out até você liberar). Veja na aba Gestão.`,
          )
        }
        lastRequests.current = s.pendingRequests
        // Alerta novo (ex.: almoço acima do limite): avisa com diálogo e vibração, uma vez por alerta
        if (alerts > 0) fetchOpenAlerts().then(notifyNewAlerts).catch(() => {})
      })
      .catch(() => {})
  }, [])
  useBadgesChanged(refresh)
  useEffect(() => {
    refresh()
    const timer = setInterval(refresh, 45_000)
    return () => clearInterval(timer)
  }, [refresh])
  // Os mesmos números, parte a parte, para as abas do topo da Gestão
  const pendentesGestao = useMemo(
    () => ({ liberacoes: counts.requests + counts.alerts, justificativas: counts.justifications, contestacoes: counts.contests, tempos: counts.times }),
    [counts.requests, counts.alerts, counts.justifications, counts.contests, counts.times],
  )

  return (
    <PendentesGestaoContext.Provider value={pendentesGestao}>
      <Tabs screenOptions={tabsOptions}>
        {/* Gestão reúne Liberações (e alertas), Justificativas, Contestações e Tempos (abas no topo): o contador soma as quatro. Ela
            desenha o próprio topo (título grande e etiqueta da marca), então o cabeçalho padrão sai só dela */}
        <Tabs.Screen
          name="index"
          options={{
            title: 'Gestão',
            headerShown: false,
            tabBarBadge: tabBadge(counts.requests + counts.alerts + counts.justifications + counts.contests + counts.times),
            tabBarIcon: tabIcon('clipboard-outline'),
          }}
        />
        {/* Fotos reúne Avaliar e Vendedores (seletor no topo): o contador soma as duas */}
        <Tabs.Screen
          name="fotos"
          options={{
            title: 'Fotos',
            tabBarBadge: tabBadge(counts.photos + counts.vendorAudits),
            tabBarIcon: tabIcon('images-outline'),
          }}
        />
        {/* Roteiros: os promotores da equipe hoje; tocar num deles abre o dia, com visita pontual e com recorrência. Desenha o
            próprio topo marinho, com a marca (desenho do Codex) */}
        <Tabs.Screen name="roteiros" options={{ title: 'Roteiros', headerShown: false, tabBarIcon: tabIcon('map-outline') }} />
        {/* Quilometragem da equipe (a mesma tela do painel); "Km" na aba para caber com as outras. Desenha o próprio
            topo marinho, com o total e os filtros */}
        <Tabs.Screen name="km" options={{ title: 'Quilometragem', tabBarLabel: 'Km', headerShown: false, tabBarIcon: tabIcon('speedometer-outline') }} />
        <Tabs.Screen name="conta" options={{ title: 'Conta', tabBarIcon: tabIcon('person-circle-outline') }} />
      </Tabs>
    </PendentesGestaoContext.Provider>
  )
}
