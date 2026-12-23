import Ionicons from '@expo/vector-icons/Ionicons'
import { useFocusEffect, useIsFocused, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Alert, StyleSheet, Text, View } from 'react-native'
import Animated, { type CSSAnimationProperties } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Badge, Banner, Button, Card, EmptyState, ErrorView, LoadingView, Muted, Pressavel, ProgressBar, Screen, SectionTitle, showToast, styles, ToastHost } from '@/components/ui'
import { CaixaFerramentas, type AcaoCaixa } from '@/features/promotor/CaixaFerramentas'
import { ClienteAdiantado, ClienteDoDia } from '@/features/promotor/ClienteDoDia'
import { dayClosed, lunchBackAt, onLunch, permissionLabels, useDay, useLunchLock } from '@/features/promotor/DayContext'
import { checkoutPendente, limparCheckout } from '@/features/promotor/momentoCheckout'
import { PremiacaoCards, type PremiacaoView } from '@/features/promotor/PremiacaoCards'
import { api, ApiError, errorMessage } from '@/lib/api'
import { formatDiaSemanaData, formatLongDate, formatMinutes, formatTime, minutesSince, placeOf, visitMinutes } from '@/lib/format'
import { getQuickLocation } from '@/lib/location'
import { cascata, entradaFade, entradaNumero, entradaTrocaSubindo, saidaFade, saidaNumero, saidaTroca, sentir, transicaoLugar, useMovimento } from '@/lib/motion'
import { papi } from '@/lib/offline/promotor'
import { colors, motion, radius, sizes, space, type } from '@/lib/theme'
import { cancelTravelAlert } from '@/lib/timing'
import { useQuery } from '@/lib/useQuery'
import type { Visit } from '@/lib/types'
import { stepLine, visitSteps } from '@/lib/visitSteps'

/** "2h", "1h30" ou "45 min" */
function formatLimit(min: number) {
  if (min < 60) return `${min} min`
  return min % 60 === 0 ? `${min / 60}h` : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`
}

/** Só aparece quando há problema no envio da localização. */
const trackingProblem = {
  foreground: 'Sua localização só vai para o supervisor com o app aberto.',
  off: 'O envio da sua localização está desligado.',
}

/** A cascata de entrada toca uma vez por sessão do app: voltar para a aba ou atualizar não repete. */
let cascataTocou = false
const cz = motion.cascata

/**
 * Meu dia (repaginada da 2A.2): (1) o topo marinho com o andamento; (2) o que fazer agora, no cartão "Agora", que
 * sobe por cima do topo; (3) a lista de clientes; (4) as ações raras na caixa de ferramentas, o botão do canto.
 *
 * Movimento: na primeira abertura da sessão, a cascata (topo, barra, "Agora" e as primeiras linhas). No check-out, o
 * atendimento volta na hora e tudo muda junto aqui: o número, a barra, a linha que vira "Feito", o próximo cliente, o
 * "Agora", o aviso e o retorno tátil. Com movimento reduzido, só opacidade e cor.
 */
export default function MeuDia() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const focado = useIsFocused()
  const { reduzido } = useMovimento()
  const { day, requests, loading, error, refreshing, refresh, reload, tracking } = useDay()
  const [startingLunch, setStartingLunch] = useState(false)
  // Abrindo de novo um cliente adiantado (o id do adiantamento) ou o roteiro inteiro ('todos')
  const [reopeningAdvanced, setReopeningAdvanced] = useState<string | null>(null)
  // Tempo mínimo de almoço: até esta hora a volta (abertura do próximo cliente) fica travada
  const lunchLock = useLunchLock(day)
  // Primeira abertura: liga a cascata até ela terminar; depois o que monta (um cliente novo, por exemplo) entra direto
  const [comCascata, setComCascata] = useState(() => !cascataTocou)
  const temDia = !!day
  useEffect(() => {
    if (!temDia || !comCascata) return
    cascataTocou = true
    const fim = setTimeout(() => setComCascata(false), cz.atraso * 2 + cz.tetoIntervalo + cz.linha + 200)
    return () => clearTimeout(fim)
  }, [temDia, comCascata])
  // Cards de premiação: se a rota falhar, ficam sem dado e não aparecem (a tela inicial segue normal)
  const premiacao = useQuery(() => api<PremiacaoView>('/promotor/premiacao'))
  const reloadPremiacao = premiacao.reload
  const refreshAll = useCallback(async () => {
    await Promise.all([refresh(), reloadPremiacao()])
  }, [refresh, reloadPremiacao])

  useFocusEffect(
    useCallback(() => {
      void reload()
      void reloadPremiacao()
    }, [reload, reloadPremiacao]),
  )

  // Momento do check-out: quando o dia chega com o cliente "Feito", o aviso e o retorno tátil saem junto com a troca
  // na lista, no número e no "Agora" (que acontecem sozinhas, porque os dados mudaram)
  useEffect(() => {
    if (!day || !focado) return
    const id = checkoutPendente()
    const v = id ? day.visits.find((x) => x.id === id) : undefined
    if (!v || v.status !== 'CONCLUIDA') return
    limparCheckout()
    sentir.sucesso()
    // Depois do horário das regras, o check-out de quem não almoçou abre o almoço (o dia já chega "em almoço")
    if (onLunch(day)) {
      const backAt = lunchBackAt(day)
      showToast(
        'Check-out feito: hora do almoço',
        backAt
          ? `Almoço desde ${formatTime(day.workDay?.lunchStartedAt)}. A volta (abertura do próximo cliente) fica liberada às ${formatTime(backAt.toISOString())}.`
          : `Almoço desde ${formatTime(day.workDay?.lunchStartedAt)}. A volta é a abertura do próximo cliente.`,
      )
    } else showToast('Check-out feito', `${v.client.name} · ${formatMinutes(visitMinutes(v))}`)
  }, [day, focado])

  if (loading && !day) return <LoadingView text="Carregando seu roteiro..." />
  if (error && !day) return <ErrorView message={error} onRetry={refresh} />
  if (!day) return null

  const visits = day.visits
  // Clientes deste dia adiantados e feitos antes: contam como feitos no topo (só na tela; os cálculos ficam no dia em que foram feitos)
  const advanced = day.advanced ?? []
  const done = visits.filter((v) => v.status === 'CONCLUIDA').length
  const justified = visits.filter((v) => v.status === 'JUSTIFICADA').length
  const pending = visits.filter((v) => v.status === 'PENDENTE')
  const finished = done + justified + advanced.length
  const total = visits.length + advanced.length
  const inProgress = visits.find((v) => v.id === day.inProgressVisitId)
  const nextVisit = visits.find((v) => v.id === day.nextVisitId)
  const wd = day.workDay
  const started = !!wd?.startedAt
  const ended = dayClosed(day)
  const lunch = onLunch(day)
  const canAct = day.isToday && !ended
  // No almoço não se inclui cliente, a não ser com o roteiro todo feito (só extras a fazer, ou nada): a volta do almoço é
  // a abertura do próximo cliente e, sem próximo, a caixa ficaria vazia e o promotor não teria como continuar o dia
  const routeDone = pending.every((v) => v.origin === 'EXTRA')
  const canAddClients = !lunch || routeDone
  const canStartLunch = canAct && day.rules.lunchBreakEnabled && started && !wd?.lunchStartedAt
  const lunchAlert = day.rules.lunchAlertMinutes ?? 0
  const lunchAlertText = lunchAlert > 0 ? `Se o almoço passar de ${formatLimit(lunchAlert)}, seu supervisor é avisado.` : null
  const lunchMin = day.rules.lunchMinMinutes ?? 0
  const lunchMinText = lunchMin > 0 ? `O almoço é de no mínimo ${formatLimit(lunchMin)}.` : null
  const dayOrderRequest = requests.find((r) => r.type === 'LIVRE_ORDEM_DIA' && r.status === 'PENDENTE')
  const advanceRequests = requests.filter((r) => r.type === 'ADIANTAR_DIA' && r.status === 'PENDENTE')
  const advancedDoneOn = [...new Set(advanced.map((a) => a.doneOn))].sort().map(formatDiaSemanaData).join(' e ')
  const openVisit = (v: Visit, open?: boolean) => router.push(open ? `/promotor/visita/${v.id}?abrir=1` : `/promotor/visita/${v.id}`)
  const trackingWarning = started && canAct ? (tracking.reason ?? (tracking.mode === 'background' ? null : trackingProblem[tracking.mode])) : null

  // Linha de horários do topo: "Início 08:06 · almoço 12:40–13:39 · fim 17:10"
  const horarios = started
    ? [
        `Início ${formatTime(wd?.startedAt)}`,
        wd?.lunchStartedAt ? `almoço ${formatTime(wd.lunchStartedAt)}–${wd.lunchEndedAt ? formatTime(wd.lunchEndedAt) : 'agora'}` : null,
        ended ? `fim ${formatTime(wd?.endedAt)}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : null
  const agora = agoraDe({ isToday: day.isToday, ended, inProgress, next: nextVisit, pendingCount: pending.length, lunch, started, advancedOnly: visits.length === 0 && advanced.length > 0 })
  // Cascata: o topo em fade, o "Agora" e a barra logo depois, e as primeiras linhas uma a uma
  const entrada = (atraso: number, duracao: number, subida: number): CSSAnimationProperties | null =>
    comCascata ? cascata(atraso, duracao, subida, reduzido) : null
  const entradaLinha = (i: number) => (i < cz.linhas ? entrada(cz.atraso * 2 + Math.min(i * cz.intervalo, cz.tetoIntervalo), cz.linha, cz.subidaLinha) : null)
  const lugar = reduzido ? undefined : transicaoLugar

  // Caixa de ferramentas: só as ações que valem agora (as mesmas regras de antes, quando ficavam no fim da tela)
  const acoes: AcaoCaixa[] = []
  if (canAct) {
    if (canStartLunch) {
      acoes.push(
        inProgress
          ? { chave: 'almoco', titulo: 'Iniciar almoço', texto: 'Encerre o atendimento antes de sair para o almoço', icone: 'restaurant-outline', tom: 'justificado', travada: true, onPress: () => {} }
          : { chave: 'almoco', titulo: 'Iniciar almoço', texto: 'A volta é a abertura do próximo cliente', icone: 'restaurant-outline', tom: 'justificado', onPress: () => !startingLunch && startLunch() },
      )
    }
    if (day.rules.allowExtraVisits && canAddClients) {
      acoes.push({ chave: 'extra', titulo: 'Incluir cliente extra', texto: 'Adicione uma visita ao roteiro', icone: 'add', tom: 'feito', onPress: () => router.push('/promotor/adicionar') })
    }
    if (!lunch && pending.length >= 2) {
      acoes.push({ chave: 'ordem', titulo: 'Alterar ordem', texto: 'Reorganize as próximas visitas', icone: 'swap-vertical', tom: 'marinho', onPress: () => router.push('/promotor/ordem') })
    }
    if (!lunch && day.rules.enforceRouteOrder && pending.length >= 2 && !dayOrderRequest && !wd?.routeOrderWaived) {
      acoes.push({
        chave: 'livre',
        titulo: 'Não seguir a ordem hoje',
        texto: 'Peça ao supervisor para escolher a sequência',
        icone: 'shuffle',
        tom: 'marinho',
        onPress: () => router.push({ pathname: '/promotor/pedido', params: { type: 'LIVRE_ORDEM_DIA' } }),
      })
    }
    if (canAddClients) {
      acoes.push({
        chave: 'adiantar',
        titulo: 'Adiantar um dia',
        texto: 'Peça para fazer hoje um dos próximos dias',
        icone: 'play-forward-outline',
        tom: 'marinho',
        onPress: () => router.push('/promotor/adiantar'),
      })
    }
    if (visits.length > 0 && (pending.length > 0 || inProgress)) {
      acoes.push({ chave: 'encerrar', titulo: 'Encerrar roteiro', texto: 'Finalize com visitas pendentes', icone: 'flag-outline', tom: 'naoFeito', onPress: () => router.push('/promotor/encerrar') })
    }
  }

  /** Abre de novo hoje um cliente adiantado (ou, sem id, todos os deste dia): ele volta para a lista como cliente do roteiro. */
  function reopenAdvanced(id?: string) {
    const item = id ? advanced.find((a) => a.id === id) : undefined
    const titulo = item ? `Abrir ${item.client.name} de novo?` : 'Abrir o roteiro de novo?'
    const texto = item
      ? `${item.client.name} volta para a sua lista de hoje. O atendimento feito em ${formatDiaSemanaData(item.doneOn)} continua valendo.`
      : `Os ${advanced.length} clientes adiantados voltam para a sua lista de hoje. Os atendimentos feitos antes continuam valendo.`
    Alert.alert(titulo, ended ? `${texto} O roteiro de hoje é reaberto.` : texto, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Abrir de novo',
        onPress: async () => {
          setReopeningAdvanced(id ?? 'todos')
          try {
            await papi('/promotor/advanced/reopen', { body: id ? { ids: [id] } : {} })
            await reload()
          } catch (e) {
            if (e instanceof ApiError && e.code === 'ROTEIRO_MUDOU') void reload()
            Alert.alert('Não foi possível abrir de novo', errorMessage(e))
          } finally {
            setReopeningAdvanced(null)
          }
        },
      },
    ])
  }

  function startLunch() {
    Alert.alert('Iniciar almoço?', ['Durante o almoço nenhuma atividade pode ser feita. A volta do almoço é a abertura do próximo cliente.', lunchMinText, lunchAlertText].filter(Boolean).join(' '), [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Iniciar almoço',
        onPress: async () => {
          setStartingLunch(true)
          try {
            const loc = await getQuickLocation()
            await papi('/promotor/lunch/start', { body: loc ? { latitude: loc.latitude, longitude: loc.longitude } : {} })
            // O almoço não conta no deslocamento: some o aviso de deslocamento acima do normal
            void cancelTravelAlert()
            await reload()
          } catch (e) {
            if (e instanceof ApiError && ['ROTEIRO_NAO_INICIADO', 'ALMOCO_JA_FEITO', 'ATENDIMENTO_EM_ANDAMENTO', 'ALMOCO_DESATIVADO', 'EM_ALMOCO', 'ROTEIRO_ENCERRADO'].includes(e.code ?? '')) {
              void reload()
            }
            Alert.alert('Almoço não iniciado', errorMessage(e))
          } finally {
            setStartingLunch(false)
          }
        },
      },
    ])
  }

  return (
    <Screen
      padded={false}
      refreshing={refreshing}
      onRefresh={refreshAll}
      footer={
        <>
          <CaixaFerramentas acoes={acoes} />
          {/* Com a caixa no canto, o aviso aparece acima dela */}
          <ToastHost bottom={acoes.length > 0 ? space.lg + sizes.botaoCaixa + space.sm : space.lg} />
        </>
      }
    >
      {focado ? <StatusBar style="light" /> : null}
      <Animated.View
        style={[
          estilos.topo,
          { paddingTop: insets.top + space.xs, paddingBottom: agora ? sizes.agoraSobreTopo + space.sm + space.xs / 2 : space.xl },
          entrada(0, cz.topo, 0),
        ]}
      >
        <View style={estilos.topoLinha}>
          <View style={{ flex: 1 }}>
            <Text style={estilos.topoTexto}>{formatLongDate(day.date)}</Text>
            <Text style={estilos.topoTitulo} accessibilityRole="header">
              Meu dia
            </Text>
          </View>
          {/* Atualizar: o mesmo de puxar a tela para baixo (o indicador aparece no alto) */}
          <Pressavel onPress={refreshAll} disabled={refreshing} accessibilityRole="button" accessibilityLabel="Atualizar" style={estilos.atualizar}>
            <View style={estilos.atualizarCirculo}>
              <Ionicons name="refresh" size={sizes.iconeComTexto} color={colors.branco} />
            </View>
          </Pressavel>
        </View>
        <View style={estilos.contagem}>
          <Animated.Text key={finished} entering={reduzido ? entradaFade : entradaNumero} exiting={reduzido ? saidaFade : saidaNumero} style={type.numeroTopo}>
            {finished}
          </Animated.Text>
          <Text style={estilos.topoTexto}>
            de {total} {total === 1 ? 'cliente concluído' : 'clientes concluídos'}
          </Text>
        </View>
        <ProgressBar sobreMarinho crescer={comCascata} done={done + advanced.length} justified={justified} inProgress={inProgress ? 1 : 0} total={total} />
        <View style={estilos.legenda}>
          <ItemLegenda cor={colors.sobreMarinho.feito} texto={`${done} ${done === 1 ? 'feito' : 'feitos'}`} />
          {advanced.length > 0 ? <ItemLegenda cor={colors.sobreMarinho.feito} texto={`${advanced.length} ${advanced.length === 1 ? 'adiantado' : 'adiantados'}`} /> : null}
          {justified > 0 ? <ItemLegenda cor={colors.sobreMarinho.justificado} texto={`${justified} ${justified === 1 ? 'justificado' : 'justificados'}`} /> : null}
          {inProgress ? <ItemLegenda cor={colors.sobreMarinho.emAtendimento} texto="1 em atendimento" /> : null}
          <ItemLegenda cor={colors.sobreMarinho.aFazer} texto={`${pending.length} a fazer`} />
        </View>
        {horarios ? <Text style={[estilos.topoTexto, styles.number]}>{horarios}</Text> : null}
        {wd?.reopenedAt && !ended ? <Text style={estilos.topoTexto}>Roteiro reaberto às {formatTime(wd.reopenedAt)}. No fim, encerre de novo.</Text> : null}
      </Animated.View>

      <View style={[estilos.corpo, { marginTop: agora ? -sizes.agoraSobreTopo : space.lg }]}>
        {agora ? (
          <Animated.View layout={lugar} style={estilos.lugarAgora}>
            <Animated.View style={entrada(cz.atraso, cz.agora, cz.subidaAgora)}>
              <Card>
                <Animated.View key={agora} entering={reduzido ? entradaFade : entradaTrocaSubindo} exiting={reduzido ? saidaFade : saidaTroca} style={{ gap: space.md }}>
                  <AgoraConteudo
                    day={{
                      ended,
                      lunch,
                      started,
                      allowExtra: day.rules.allowExtraVisits,
                      closedAt: wd?.closedAt ?? wd?.endedAt ?? null,
                      lunchStartedAt: wd?.lunchStartedAt ?? null,
                      lunchBackAt: lunchLock ? lunchLock.toISOString() : null,
                      lunchMin,
                    }}
                    rules={day.rules}
                    inProgress={inProgress}
                    next={nextVisit}
                    lunchAlertText={lunchAlertText}
                    advanced={{ only: visits.length === 0 && advanced.length > 0, doneOn: advancedDoneOn, count: advanced.length, reopening: reopeningAdvanced === 'todos' }}
                    onOpen={openVisit}
                    onFinish={() => router.push('/promotor/encerrar')}
                    onReopenDay={() => router.push('/promotor/adicionar')}
                    onAdvanceDay={() => router.push('/promotor/adiantar')}
                    onReopenAdvanced={() => reopenAdvanced()}
                  />
                </Animated.View>
              </Card>
            </Animated.View>
          </Animated.View>
        ) : null}

        {/* O resto acompanha quando o "Agora" muda de altura */}
        <Animated.View layout={lugar} style={estilos.resto}>
          {trackingWarning ? <Banner tone="warning" text={trackingWarning} /> : null}

          <PremiacaoCards data={premiacao.data} />

          <Animated.View style={entradaLinha(0)}>
            <SectionTitle right={visits.length > 0 ? <Badge label={String(visits.length)} tone="neutro" /> : undefined}>Clientes do dia</SectionTitle>
          </Animated.View>
          {canAct && !lunch && day.rules.enforceRouteOrder && pending.length > 0 && !wd?.routeOrderWaived ? (
            <Muted>Siga a ordem do roteiro. Clientes extras podem ser atendidos a qualquer momento.</Muted>
          ) : null}
          {canAct && dayOrderRequest ? <Banner tone="info" text={`Aguardando supervisor: ${permissionLabels.LIVRE_ORDEM_DIA}`} /> : null}
          {day.isToday
            ? advanceRequests.map((r) => (
                <Banner
                  key={r.id}
                  tone="info"
                  text={`Aguardando supervisor: adiantar o roteiro de ${typeof r.payload?.date === 'string' ? formatDiaSemanaData(r.payload.date) : 'outro dia'}.`}
                />
              ))
            : null}
          {canAct && wd?.routeOrderWaived ? <Banner tone="success" text="O supervisor liberou a ordem do roteiro hoje: atenda os clientes na sequência que preferir." /> : null}
          {canAct && !wd?.routeOrderWaived && wd?.routeOrderOff ? <Banner tone="info" text="Hoje o roteiro não tem ordem: atenda os clientes na sequência que preferir." /> : null}
          {canAct && !wd?.geofenceWaived && wd?.geofenceOff ? <Banner tone="info" text="Hoje o roteiro não tem cerca eletrônica: check-in e check-out de qualquer lugar." /> : null}
          {canAct && inProgress?.checkinOutsideGeofence && !inProgress.geofenceWaived && !wd?.geofenceWaived && !inProgress.client.geofenceExempt ? (
            <Banner
              tone="danger"
              text={`Atendimento em ${inProgress.client.name} aberto fora da cerca eletrônica: o check-out não será possível sem a liberação do supervisor.`}
            />
          ) : null}
          {canAct && !wd?.geofenceWaived
            ? requests
                .filter((r) => r.status === 'PENDENTE' && r.type === 'CHECKIN_FORA_CERCA' && visits.some((v) => v.id === r.visit?.id && v.status === 'PENDENTE'))
                .map((r) => (
                  <Banner
                    key={r.id}
                    tone="danger"
                    text={`Pedido de liberação da cerca em ${r.visit!.client.name} enviado: o check-out só poderá ser concluído com a liberação do supervisor.`}
                  />
                ))
            : null}
          {canAct && wd?.geofenceWaived ? (
            <Banner tone="success" text="O supervisor liberou a cerca eletrônica hoje: check-in e check-out de qualquer lugar. No atendimento, você pode atualizar a localização de cada cliente." />
          ) : null}

          {visits.length === 0 && advanced.length === 0 ? <EmptyState title="Nenhum cliente no roteiro de hoje" text={canAct && day.rules.allowExtraVisits ? 'Para incluir um cliente extra, toque no botão de outras ações, no canto da tela.' : undefined} /> : null}
          {visits.map((v, i) => (
            <ClienteDoDia
              key={v.id}
              visit={v}
              isNext={canAct && v.id === day.nextVisitId && v.status === 'PENDENTE'}
              dayOpen={!ended && day.isToday}
              dayGeofenceWaived={!!wd?.geofenceWaived}
              cascata={entradaLinha(i + 1)}
              onPress={() => openVisit(v)}
            />
          ))}

          {/* Adiantados e feitos num dia anterior: aparecem como feitos, e hoje dá para abrir de novo um a um */}
          {advanced.length > 0 ? (
            <>
              <SectionTitle right={<Badge label={String(advanced.length)} tone="feito" />}>{visits.length > 0 ? 'Adiantados para outro dia' : 'Clientes do dia'}</SectionTitle>
              <Muted>
                {advanced.length === 1 ? 'Este cliente foi adiantado e atendido' : 'Estes clientes foram adiantados e atendidos'} em {advancedDoneOn}.
                {day.isToday ? ' Se precisar, abra de novo.' : ''}
              </Muted>
              {advanced.map((a) => (
                <ClienteAdiantado
                  key={a.id}
                  item={a}
                  busy={reopeningAdvanced === a.id}
                  onReopen={day.isToday && !lunch && !reopeningAdvanced ? () => reopenAdvanced(a.id) : undefined}
                />
              ))}
            </>
          ) : null}

          {/* Espaço para o botão do canto não cobrir o último cliente */}
          {acoes.length > 0 ? <View style={{ height: sizes.botaoCaixa }} /> : null}
        </Animated.View>
      </View>
    </Screen>
  )
}

function ItemLegenda({ cor, texto }: { cor: string; texto: string }) {
  return (
    <View style={estilos.legendaItem}>
      <View style={[estilos.legendaPonto, { backgroundColor: cor }]} />
      <Text style={[estilos.topoTexto, styles.number]}>{texto}</Text>
    </View>
  )
}

/**
 * Qual "Agora" mostrar (e a chave da troca: quando muda, o conteúdo antigo sai e o novo entra subindo). Sem nada para
 * fazer hoje (dia passado, ou sem clientes pendentes no meio do roteiro), não há "Agora".
 */
function agoraDe({
  isToday,
  ended,
  inProgress,
  next,
  pendingCount,
  lunch,
  started,
  advancedOnly,
}: {
  isToday: boolean
  ended: boolean
  inProgress?: Visit
  next?: Visit
  pendingCount: number
  lunch: boolean
  started: boolean
  /** Sem clientes hoje porque todos foram adiantados e feitos antes */
  advancedOnly: boolean
}) {
  if (!isToday) return null
  if (ended) return 'encerrado'
  if (advancedOnly) return 'adiantado'
  if (inProgress) return `atendimento:${inProgress.id}`
  if (next) return `proximo:${next.id}:${lunch ? 'almoco' : ''}:${started ? 'iniciado' : ''}`
  if (pendingCount === 0) return 'todos'
  return null
}

type AgoraDay = {
  ended: boolean
  lunch: boolean
  started: boolean
  allowExtra: boolean
  closedAt: string | null
  lunchStartedAt: string | null
  /** Tempo mínimo de almoço ainda correndo: hora em que a volta fica liberada */
  lunchBackAt: string | null
  lunchMin: number
}

/** Ícone e texto em cinza, lado a lado (lugar, passos, tempo). */
function Info({ icone, children }: { icone: keyof typeof Ionicons.glyphMap; children: ReactNode }) {
  return (
    <View style={estilos.info}>
      <Ionicons name={icone} size={16} color={colors.textoSecundario} />
      <Text style={[styles.muted, styles.number, { flexShrink: 1 }]}>{children}</Text>
    </View>
  )
}

/** O que fazer agora: o atendimento aberto, o próximo cliente, o fim do roteiro ou o roteiro encerrado. */
function AgoraConteudo({
  day,
  rules,
  inProgress,
  next,
  lunchAlertText,
  advanced,
  onOpen,
  onFinish,
  onReopenDay,
  onAdvanceDay,
  onReopenAdvanced,
}: {
  day: AgoraDay
  rules: Parameters<typeof visitSteps>[1]
  inProgress?: Visit
  next?: Visit
  lunchAlertText: string | null
  /** Clientes deste dia já adiantados e feitos antes: em que dia(s) e quantos */
  advanced: { only: boolean; doneOn: string; count: number; reopening: boolean }
  onOpen: (v: Visit, open?: boolean) => void
  onFinish: () => void
  onReopenDay: () => void
  onAdvanceDay: () => void
  onReopenAdvanced: () => void
}) {
  if (day.ended) {
    return (
      <>
        <Badge label="Roteiro encerrado" tone="neutro" />
        <Text style={type.nomeAgora}>Encerrado às {formatTime(day.closedAt)}</Text>
        {day.allowExtra ? (
          <>
            <Muted>Precisa atender mais um cliente hoje? Incluir um cliente reabre o roteiro: o envio de localização volta a ligar e, no fim, você encerra de novo.</Muted>
            <Button title="+ Incluir cliente e reabrir o roteiro" variant="secondary" onPress={onReopenDay} />
          </>
        ) : null}
        <Muted>Terminou cedo? Peça ao supervisor para adiantar um dos próximos dias: aprovado, o roteiro de hoje é reaberto com os clientes daquele dia.</Muted>
        <Button title="Adiantar um dia do roteiro" icone="play-forward-outline" variant="secondary" onPress={onAdvanceDay} />
      </>
    )
  }

  // Todos os clientes de hoje foram adiantados e feitos antes: o dia já está feito, e dá para abrir o roteiro de novo
  if (advanced.only) {
    return (
      <>
        <Badge label="Roteiro adiantado" tone="feito" ponto />
        <Text style={type.nomeAgora}>Feito em {advanced.doneOn}</Text>
        <Muted>
          {advanced.count === 1 ? 'O cliente de hoje foi adiantado e atendido antes.' : `Os ${advanced.count} clientes de hoje foram adiantados e atendidos antes.`} Se precisar,
          abra de novo um cliente na lista ou o roteiro inteiro.
        </Muted>
        <Button title="Abrir o roteiro de novo" icone="refresh" variant="secondary" loading={advanced.reopening} onPress={onReopenAdvanced} />
      </>
    )
  }

  if (inProgress) {
    const info = visitSteps(inProgress, rules)
    return (
      <>
        <View style={estilos.agoraTopo}>
          <Badge label="Em atendimento" tone="emAtendimento" ponto />
          <Info icone="time-outline">{formatMinutes(minutesSince(inProgress.checkinAt))}</Info>
        </View>
        <Text style={type.nomeAgora}>{inProgress.client.name}</Text>
        <View style={estilos.infos}>
          {inProgress.client.city ? <Info icone="location-outline">{placeOf(inProgress.client)}</Info> : null}
          <Info icone="list-outline">{stepLine(info)}</Info>
        </View>
        <Button title="Continuar atendimento →" onPress={() => onOpen(inProgress)} />
      </>
    )
  }

  if (next) {
    const tasksOpen = next.tasks?.filter((t) => !t.done).length ?? 0
    return (
      <>
        <View style={estilos.agoraTopo}>
          {day.lunch ? <Badge label={`Em almoço desde ${formatTime(day.lunchStartedAt)}`} tone="justificado" ponto /> : <Badge label="Próximo cliente" marinho />}
          <Text style={[styles.muted, styles.number]}>{next.position}º do roteiro</Text>
        </View>
        <Text style={type.nomeAgora}>{next.client.name}</Text>
        {next.client.city || tasksOpen > 0 ? (
          <View style={estilos.infos}>
            {next.client.city ? <Info icone="location-outline">{placeOf(next.client)}</Info> : null}
            {tasksOpen > 0 ? <Info icone="list-outline">{`${tasksOpen} ${tasksOpen === 1 ? 'atividade' : 'atividades'}`}</Info> : null}
          </View>
        ) : null}
        {day.lunch && day.lunchBackAt ? (
          <Muted>
            O almoço é de no mínimo {formatLimit(day.lunchMin)}: a volta (abertura deste cliente) fica liberada às {formatTime(day.lunchBackAt)}.
            {lunchAlertText ? ` ${lunchAlertText}` : ''}
          </Muted>
        ) : day.lunch ? (
          <Muted>A volta do almoço é a abertura deste cliente.{lunchAlertText ? ` ${lunchAlertText}` : ''}</Muted>
        ) : !day.started ? (
          <Muted>O roteiro e o horário de início do trabalho começam quando você abrir este atendimento.</Muted>
        ) : null}
        <Button
          title={day.lunchBackAt ? `Volta do almoço às ${formatTime(day.lunchBackAt)}` : day.lunch ? 'Abrir atendimento (volta do almoço) →' : 'Abrir atendimento →'}
          disabled={!!day.lunchBackAt}
          onPress={() => onOpen(next, true)}
        />
      </>
    )
  }

  return (
    <>
      <Badge label="Tudo feito" tone="feito" ponto />
      <Text style={type.nomeAgora}>Todos os clientes foram atendidos ou justificados</Text>
      <Button title="Encerrar roteiro" onPress={onFinish} />
    </>
  )
}

const estilos = StyleSheet.create({
  topo: {
    backgroundColor: colors.marinho,
    paddingHorizontal: space.lg,
    gap: space.sm,
    borderBottomLeftRadius: radius.topo,
    borderBottomRightRadius: radius.topo,
  },
  topoLinha: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  topoTitulo: { ...type.titulo, color: colors.branco },
  topoTexto: { ...type.secundario, color: colors.sobreMarinhoTexto },
  // 48 dp de toque com um círculo menor desenhado no meio
  atualizar: { width: sizes.toque, height: sizes.toque, alignItems: 'center', justifyContent: 'center', marginRight: -space.sm },
  atualizarCirculo: {
    width: sizes.botaoTopo,
    height: sizes.botaoTopo,
    borderRadius: sizes.botaoTopo / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.sobreMarinho.botao,
  },
  contagem: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: space.sm, marginTop: space.xs },
  legenda: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md, rowGap: space.xs },
  legendaItem: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2 },
  legendaPonto: { width: space.sm, height: space.sm, borderRadius: space.xs },
  corpo: { paddingHorizontal: space.lg, gap: space.sm },
  lugarAgora: { overflow: 'hidden', borderRadius: radius.md },
  resto: { gap: space.sm },
  agoraTopo: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, flexWrap: 'wrap' },
  infos: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md, rowGap: space.xs },
  info: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexShrink: 1 },
})
