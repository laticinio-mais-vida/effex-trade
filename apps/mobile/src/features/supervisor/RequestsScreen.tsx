import { useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { Alert } from 'react-native'
import { Button, DecisionPair, EmptyState, ErrorView, LoadingView, Muted, PromptSheet, Screen, SectionTitle } from '@/components/ui'
import { RequestCard } from '@/features/RequestCard'
import { AlertCard, fetchOpenAlerts, notifyNewAlerts, useMinuteTick } from '@/features/supervisor/alerts'
import { api, errorMessage } from '@/lib/api'
import { emitBadgesChanged } from '@/lib/events'
import { sendDecision, usePendingRefs, useReloadWhenSent } from '@/lib/offline/decisions'
import type { PermissionRequest, SupervisorAlert } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'

/** Alertas da equipe (almoço acima do limite) e caixa de pedidos de liberação dos promotores (hoje). */
export function RequestsScreen() {
  const query = useQuery(() => api<PermissionRequest[]>('/supervisor/requests'))
  const alertsQuery = useQuery(async () => {
    const alerts = await fetchOpenAlerts()
    notifyNewAlerts(alerts)
    return alerts
  })
  // updateLocation: na liberação da cerca, a posição do promotor no pedido vira a localização do cliente
  const [deciding, setDeciding] = useState<{ request: PermissionRequest; approve: boolean; updateLocation?: boolean } | null>(null)
  const reload = query.reload
  const reloadAlerts = alertsQuery.reload
  useMinuteTick()
  // Decisões tomadas sem internet ficam guardadas no celular: o pedido aparece como "aguardando envio" até subir
  const waiting = usePendingRefs()
  useReloadWhenSent(
    useCallback(() => {
      void reload()
      void reloadAlerts()
    }, [reload, reloadAlerts]),
  )

  // Atualiza ao abrir a aba e a cada 30 s enquanto ela estiver visível
  useFocusEffect(
    useCallback(() => {
      void reload()
      void reloadAlerts()
      const timer = setInterval(() => {
        void reload()
        void reloadAlerts()
      }, 30_000)
      return () => clearInterval(timer)
    }, [reload, reloadAlerts]),
  )

  const alerts: SupervisorAlert[] = (alertsQuery.data ?? []).filter((a) => !waiting.has(`alert:${a.id}`))
  const refreshAll = () => {
    void alertsQuery.refresh()
    return query.refresh()
  }

  if (query.loading && !query.data) return <LoadingView />
  if (query.error && !query.data) return <ErrorView message={query.error} onRetry={query.refresh} />

  const all = query.data ?? []
  const pending = all.filter((r) => r.status === 'PENDENTE')
  const decided = all.filter((r) => r.status !== 'PENDENTE')

  async function decide(request: PermissionRequest, approve: boolean, note: string, updateLocation?: boolean) {
    try {
      await sendDecision(
        `/supervisor/requests/${request.id}/decide`,
        { body: { approve, note: note || undefined, updateClientLocation: updateLocation || undefined } },
        { label: `${approve ? 'Aprovação' : 'Negativa'} · ${request.typeLabel} · ${request.promotor.name}`, refs: [`request:${request.id}`] },
      )
      setDeciding(null)
      emitBadgesChanged()
      await reload()
    } catch (e) {
      setDeciding(null)
      Alert.alert('Não foi possível decidir', errorMessage(e))
      await reload()
    }
  }

  return (
    <Screen refreshing={query.refreshing} onRefresh={refreshAll}>
      {alerts.length > 0 ? (
        <>
          <SectionTitle>Alertas ({alerts.length})</SectionTitle>
          {alerts.map((a) => (
            <AlertCard
              key={a.id}
              alert={a}
              onAcknowledged={() => {
                alertsQuery.setData((list) => (list ?? []).filter((x) => x.id !== a.id))
                emitBadgesChanged()
                void reloadAlerts()
              }}
            />
          ))}
        </>
      ) : null}

      <SectionTitle>Aguardando você ({pending.length})</SectionTitle>
      {pending.length === 0 ? <EmptyState title="Nenhum pedido pendente" text="Os pedidos dos promotores aparecem aqui assim que forem enviados." /> : null}
      {pending.map((r) => (
        <RequestCard
          key={r.id}
          request={r}
          showPromotor
          actions={
            waiting.has(`request:${r.id}`) ? (
              <Muted>Sua decisão está guardada no celular e será enviada quando a internet voltar.</Muted>
            ) : (
            <>
              <DecisionPair
                negative={{ title: 'Negar', onPress: () => setDeciding({ request: r, approve: false }) }}
                positive={{ title: 'Aprovar', onPress: () => setDeciding({ request: r, approve: true }) }}
              />
              {r.type === 'CHECKIN_FORA_CERCA' && r.latitude != null && r.longitude != null ? (
                <Button
                  title="Aprovar e mudar a localização do cliente"
                  variant="secondary"
                  onPress={() => setDeciding({ request: r, approve: true, updateLocation: true })}
                />
              ) : null}
            </>
            )
          }
        />
      ))}

      {decided.length > 0 ? (
        <>
          <SectionTitle>Decididos hoje</SectionTitle>
          <Muted>Inclui liberações diretas feitas por você.</Muted>
          {decided.map((r) => (
            <RequestCard key={r.id} request={r} showPromotor />
          ))}
        </>
      ) : null}

      <PromptSheet
        visible={!!deciding}
        title={deciding?.updateLocation ? 'Aprovar e mudar a localização' : deciding?.approve ? 'Aprovar liberação' : 'Negar liberação'}
        message={
          deciding?.updateLocation
            ? `${deciding.request.typeLabel} - ${deciding.request.promotor.name}\n\nA localização de ${deciding.request.visit?.client.name ?? 'o cliente'} passa a ser a posição em que o promotor estava no pedido. Ela vale para a cerca das próximas visitas. Confira no mapa antes de aprovar.`
            : deciding
              ? `${deciding.request.typeLabel} - ${deciding.request.promotor.name}`
              : undefined
        }
        placeholder={deciding?.approve ? 'Observação para o promotor (opcional)' : 'Explique ao promotor o motivo'}
        minLength={deciding?.approve ? 0 : 3}
        confirmLabel={deciding?.updateLocation ? 'Aprovar e mudar' : deciding?.approve ? 'Aprovar' : 'Negar'}
        confirmVariant={deciding?.approve ? 'approve' : 'reject'}
        onClose={() => setDeciding(null)}
        onConfirm={(note) => (deciding ? decide(deciding.request, deciding.approve, note, deciding.updateLocation) : undefined)}
      />
    </Screen>
  )
}
