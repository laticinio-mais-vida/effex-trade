import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Alert, StyleSheet, View } from 'react-native'
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated'
import { Button, CabecalhoSecao, CartaoItem, DecisionPair, EmptyState, ErrorView, Field, LinkAcao, LoadingView, Muted, PromptSheet, Screen, Sheet } from '@/components/ui'
import { RequestCard } from '@/features/RequestCard'
import { AlertCard, fetchOpenAlerts, notifyNewAlerts, useMinuteTick } from '@/features/supervisor/alerts'
import { api, errorMessage } from '@/lib/api'
import { emitBadgesChanged } from '@/lib/events'
import { formatDiaSemanaData } from '@/lib/format'
import { sentir, transicaoPasso, useCascataLista, useMovimento } from '@/lib/motion'
import { sendDecision, usePendingRefs, useReloadWhenSent } from '@/lib/offline/decisions'
import { space } from '@/lib/theme'
import type { PermissionRequest, SupervisorAlert } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'

/**
 * Cabeçalhos e avisos entre os cards: acompanham quando um card de cima muda de altura ou de lugar. Quando somem (o
 * último alerta teve ciente), somem secos, sem esperar a saída do contador.
 */
function Lugar({ children }: { children: ReactNode }) {
  const { reduzido } = useMovimento()
  return (
    <LayoutAnimationConfig skipExiting>
      <Animated.View layout={reduzido ? undefined : transicaoPasso}>{children}</Animated.View>
    </LayoutAnimationConfig>
  )
}

/**
 * Card que sai da lista (alerta com ciente, pedido que some ao recarregar): sai seco. Sem isto, a saída do rodapé
 * seguraria o card inteiro na tela por cima dos que sobem.
 */
function SaiSeco({ children }: { children: ReactNode }) {
  return <LayoutAnimationConfig skipExiting>{children}</LayoutAnimationConfig>
}

type DiaPedido = { date: string; label?: string; clients: { name: string }[] }
const diasDoPedido = (r: PermissionRequest) => (Array.isArray(r.payload?.days) ? (r.payload!.days as DiaPedido[]) : [])
const nomeDoDia = (d: DiaPedido) => (d.label ?? formatDiaSemanaData(d.date)).replace(/^./, (c) => c.toUpperCase())

/**
 * Aprovação parcial do pedido de adiantar o roteiro: o supervisor marca os dias do pedido que libera. Os dias que ele
 * não marcar ficam sem liberar, e o promotor os vê como não aprovados.
 */
function AprovarParcialSheet({ request, onClose, onConfirm }: { request: PermissionRequest | null; onClose: () => void; onConfirm: (dates: string[], note: string) => Promise<void> }) {
  const [escolhidos, setEscolhidos] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  // Quem chama zera o pedido ao fechar: a folha guarda o último para não esvaziar enquanto desce
  const [mostrado, setMostrado] = useState<PermissionRequest | null>(request)
  useEffect(() => {
    if (!request) return
    setMostrado(request)
    setEscolhidos([])
    setNote('')
  }, [request])
  const dias = mostrado ? diasDoPedido(mostrado) : []
  const alterna = (date: string) => setEscolhidos((atuais) => (atuais.includes(date) ? atuais.filter((d) => d !== date) : [...atuais, date]))
  return (
    <Sheet visible={!!request} title="Aprovar só alguns dias" onClose={onClose} flutuante>
      {mostrado ? <Muted>{`${mostrado.promotor.name}: marque os dias que você libera.`}</Muted> : null}
      {dias.map((d) => (
        <CartaoItem
          key={d.date}
          icone="calendar-outline"
          titulo={nomeDoDia(d)}
          valor={`${d.clients.length} ${d.clients.length === 1 ? 'cliente' : 'clientes'}`}
          descricao={d.clients.map((c) => c.name).join(', ')}
          selecionado={escolhidos.includes(d.date)}
          onPress={() => alterna(d.date)}
          rotulo={`${nomeDoDia(d)}, ${d.clients.length} clientes`}
        />
      ))}
      <Field value={note} onChangeText={setNote} placeholder="Observação para o promotor (opcional)" multiline hint="Opcional" />
      <Button
        title={escolhidos.length === 0 ? 'Aprovar' : `Aprovar ${escolhidos.length} de ${dias.length} ${dias.length === 1 ? 'dia' : 'dias'}`}
        disabled={escolhidos.length === 0}
        missing="Marque ao menos um dia"
        loading={busy}
        onPress={async () => {
          setBusy(true)
          try {
            await onConfirm(escolhidos, note.trim())
          } finally {
            setBusy(false)
          }
        }}
      />
    </Sheet>
  )
}

/**
 * Alertas da equipe (almoço acima do limite) e caixa de pedidos de liberação dos promotores (hoje).
 *
 * Os cards ficam numa lista só (alertas, aguardando, decididos), cada pedido com a mesma chave nas duas partes: quando
 * o supervisor decide, o card não pisca nem some e volta; o rodapé com os botões sai, entra o status ("✓ Aprovada às
 * 10:42") e o card desce para "Decididos hoje" junto com a lista. O retorno tátil sai quando a decisão aparece.
 */
export function RequestsScreen() {
  const query = useQuery(() => api<PermissionRequest[]>('/supervisor/requests'))
  const alertsQuery = useQuery(async () => {
    const alerts = await fetchOpenAlerts()
    notifyNewAlerts(alerts)
    return alerts
  })
  // updateLocation: na liberação da cerca, a posição do promotor no pedido vira a localização do cliente
  const [deciding, setDeciding] = useState<{ request: PermissionRequest; approve: boolean; updateLocation?: boolean } | null>(null)
  const [parcial, setParcial] = useState<PermissionRequest | null>(null)
  const reload = query.reload
  const reloadAlerts = alertsQuery.reload
  useMinuteTick()
  // Primeira abertura da sessão: os primeiros cards sobem um a um
  const entrada = useCascataLista('gestao-liberacoes', !!query.data)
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

  async function decide(request: PermissionRequest, approve: boolean, note: string, updateLocation?: boolean, dates?: string[]) {
    try {
      await sendDecision(
        `/supervisor/requests/${request.id}/decide`,
        { body: { approve, note: note || undefined, updateClientLocation: updateLocation || undefined, dates } },
        { label: `${approve ? (dates ? 'Aprovação parcial' : 'Aprovação') : 'Negativa'} · ${request.typeLabel} · ${request.promotor.name}`, refs: [`request:${request.id}`] },
      )
      setDeciding(null)
      setParcial(null)
      emitBadgesChanged()
      await reload()
      // Junto com a troca do rodapé do card, que acontece agora que os dados chegaram
      sentir.sucesso()
    } catch (e) {
      setDeciding(null)
      setParcial(null)
      sentir.erro()
      Alert.alert('Não foi possível decidir', errorMessage(e))
      await reload()
    }
  }

  // Uma lista só, com chaves estáveis: o card decidido continua o mesmo e só muda de lugar
  const linhas: ReactNode[] = []
  if (alerts.length > 0) {
    linhas.push(
      <Lugar key="cab-alertas">
        <CabecalhoSecao semLinha titulo="Alertas" contador={String(alerts.length)} tom="pendente" />
      </Lugar>,
    )
    alerts.forEach((a, i) =>
      linhas.push(
        <SaiSeco key={`alerta-${a.id}`}>
          <AlertCard
            alert={a}
            entrada={entrada(i)}
            onAcknowledged={() => {
              alertsQuery.setData((list) => (list ?? []).filter((x) => x.id !== a.id))
              emitBadgesChanged()
              void reloadAlerts()
            }}
          />
        </SaiSeco>,
      ),
    )
  }

  linhas.push(
    <Lugar key="cab-pendentes">
      <CabecalhoSecao semLinha={alerts.length === 0} titulo="Aguardando você" contador={pending.length > 0 ? String(pending.length) : null} tom="pendente" />
    </Lugar>,
  )
  if (pending.length === 0) {
    linhas.push(
      <Lugar key="vazio-pendentes">
        <EmptyState icone="checkmark-done-outline" title="Nenhum pedido pendente" text="Os pedidos dos promotores aparecem aqui assim que forem enviados." />
      </Lugar>,
    )
  }
  pending.forEach((r, i) =>
    linhas.push(
      <SaiSeco key={`pedido-${r.id}`}>
        <RequestCard
          request={r}
          showPromotor
          entrada={entrada(alerts.length + i)}
          actions={
            waiting.has(`request:${r.id}`) ? (
              <View style={estilos.decisao}>
                <Muted>Sua decisão está guardada no celular e será enviada quando a internet voltar.</Muted>
              </View>
            ) : (
            // A linha inteira do rodapé, embaixo do "Aguardando"
            <View style={estilos.decisao}>
              <DecisionPair
                negative={{ title: 'Negar', onPress: () => setDeciding({ request: r, approve: false }) }}
                positive={{ title: 'Aprovar', onPress: () => setDeciding({ request: r, approve: true }) }}
              />
              {r.type === 'ADIANTAR_DIA' && diasDoPedido(r).length > 1 ? (
                <View style={estilos.linkSolto}>
                  <LinkAcao titulo="Aprovar só alguns dias" onPress={() => setParcial(r)} />
                </View>
              ) : null}
              {r.type === 'CHECKIN_FORA_CERCA' && r.latitude != null && r.longitude != null ? (
                <View style={estilos.linkSolto}>
                  <LinkAcao titulo="Aprovar e mudar a localização do cliente" onPress={() => setDeciding({ request: r, approve: true, updateLocation: true })} />
                </View>
              ) : null}
            </View>
            )
          }
        />
      </SaiSeco>,
    ),
  )

  if (decided.length > 0) {
    linhas.push(
      <Lugar key="cab-decididos">
        <CabecalhoSecao titulo="Decididos hoje" contador={String(decided.length)} />
      </Lugar>,
    )
    decided.forEach((r, i) =>
      linhas.push(
        <SaiSeco key={`pedido-${r.id}`}>
          <RequestCard request={r} showPromotor entrada={entrada(alerts.length + pending.length + i)} />
        </SaiSeco>,
      ),
    )
  }

  return (
    <Screen refreshing={query.refreshing} onRefresh={refreshAll}>
      {linhas}

      <AprovarParcialSheet request={parcial} onClose={() => setParcial(null)} onConfirm={(dates, note) => (parcial ? decide(parcial, true, note, undefined, dates) : Promise.resolve())} />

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
        confirmVariant={deciding?.approve ? 'primary' : 'reject'}
        onClose={() => setDeciding(null)}
        onConfirm={(note) => (deciding ? decide(deciding.request, deciding.approve, note, deciding.updateLocation) : undefined)}
      />
    </Screen>
  )
}

const estilos = StyleSheet.create({
  decisao: { width: '100%', gap: space.sm },
  // O link tem 8 dp de respiro à esquerda (feito para a direita do rodapé): aqui, sozinho, alinha com os botões
  linkSolto: { alignSelf: 'flex-start', marginLeft: -space.sm },
})
