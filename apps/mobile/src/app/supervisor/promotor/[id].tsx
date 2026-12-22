import { useLocalSearchParams, useRouter } from 'expo-router'
import { useRef, useState, type ReactNode } from 'react'
import { Alert, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { LayoutAnimationConfig, useAnimatedRef } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Ionicons from '@expo/vector-icons/Ionicons'
import {
  Banner,
  Button,
  CabecalhoSecao,
  Carregando,
  CartaoItem,
  EmptyState,
  ErroCarregar,
  Field,
  Interruptor,
  LinkAcao,
  ListaAcoes,
  ListaAgrupada,
  Muted,
  Pressavel,
  ProgressBar,
  Screen,
  Sheet,
  showToast,
  styles,
  ToastHost,
  TopoMarca,
} from '@/components/ui'
import { ClientSearch } from '@/features/ClientSearch'
import { ClienteAdiantado } from '@/features/promotor/ClienteDoDia'
import { ReorderList } from '@/features/ReorderList'
import { LinhaVisita, type BotaoDoCliente } from '@/features/supervisor/LinhaVisita'
import { RoteiroSemana, SeletorDia } from '@/features/supervisor/RoteiroSemana'
import { todo } from '@/features/supervisor/roteiro/campos'
import { FolhaCliente, tituloFolha, type ModoFolha } from '@/features/supervisor/roteiro/FolhaCliente'
import { IncluirClientes } from '@/features/supervisor/roteiro/IncluirClientes'
import { useRoteiroFixo } from '@/features/supervisor/roteiro/useRoteiroFixo'
import { MiniMapa } from '@/features/supervisor/RouteMap'
import { api, errorMessage } from '@/lib/api'
import { emitBadgesChanged } from '@/lib/events'
import { QUEUED_NOTICE, sendDecision } from '@/lib/offline/decisions'
import { formatDiaExtenso, formatNumber, formatShortDay, formatTime, isDefaultStructure, placeOf, structureLabel, todayLocal } from '@/lib/format'
import { cascata, entradaFade, entradaNumero, saidaFade, saidaNumero, transicaoPasso, useCascataLista, useMovimento } from '@/lib/motion'
import { fallsOn, WEEK_ORDER, weekdayOf } from '@/lib/routeFrequency'
import { distanceMeters, pathMeters, suggestOrder } from '@/lib/routeOrder'
import { borders, colors, motion, radius, sizes, space, tabular, type as typeScale } from '@/lib/theme'
import type { Client, Coord, PermissionTypeDef, RouteClient, RouteDistances, ScheduledVisit, SupervisorDay, Visit } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'

/**
 * Tipos que fazem sentido para a visita no estado atual. orderApplies: a ordem do roteiro vale hoje e o dia não foi
 * liberado. dayGeofenceWaived: a cerca já está liberada no dia inteiro.
 */
function applicableTypes(visit: Visit, types: PermissionTypeDef[], orderApplies: boolean, dayGeofenceWaived: boolean) {
  return types.filter((t) => {
    if (!t.needsVisit) return false
    if (t.type === 'CHECKIN_FORA_CERCA') {
      return (visit.status === 'PENDENTE' || visit.status === 'EM_ATENDIMENTO') && !visit.geofenceWaived && !visit.client.geofenceExempt && !dayGeofenceWaived
    }
    if (t.type === 'DISPENSA_FOTOS') return (visit.status === 'PENDENTE' || visit.status === 'EM_ATENDIMENTO') && !visit.photosWaived
    if (t.type === 'LIVRE_ORDEM_CLIENTE') {
      return orderApplies && visit.status === 'PENDENTE' && visit.origin !== 'EXTRA' && visit.origin !== 'PONTUAL' && !visit.routeOrderWaived
    }
    if (t.type === 'SUBSTITUIR_CLIENTE') return visit.status === 'PENDENTE'
    return visit.status === 'PENDENTE'
  })
}

/**
 * O que muda de lugar quando um card de cima muda de altura (cabeçalhos e a lista de ações) acompanha em vez de pular.
 * Quando some, some seco, sem esperar a saída do contador do cabeçalho.
 */
function Lugar({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { reduzido } = useMovimento()
  return (
    <LayoutAnimationConfig skipExiting>
      <Animated.View layout={reduzido ? undefined : transicaoPasso} style={style}>
        {children}
      </Animated.View>
    </LayoutAnimationConfig>
  )
}

/** Card que sai da lista (visita pontual removida): sai seco, sem a saída do rodapé segurar o card na tela. */
function SaiSeco({ children }: { children: ReactNode }) {
  return <LayoutAnimationConfig skipExiting>{children}</LayoutAnimationConfig>
}

/**
 * Dia de um promotor da equipe, com liberação direta (sem pedido do promotor) e inclusão de visita pontual ou com
 * recorrência (o cliente entra no roteiro fixo). No alto do corpo, a escolha do dia, como as abas de Roteiros no painel:
 * segunda a domingo, com o dia de hoje destacado. Hoje abre esta tela, que também muda o roteiro só de hoje (o ✕ tira o
 * cliente ainda por atender, incluir cliente hoje, alterar a ordem de hoje) e leva ao roteiro fixo do dia da semana de
 * hoje; os outros dias abrem o roteiro fixo daquele dia para ver e editar (RoteiroSemana).
 *
 * Desenho do Codex: topo marinho com o nome, a data e o andamento do dia (o número grande, a barra e a legenda, como o
 * Meu dia do promotor); o atalho do trajeto com a miniatura do mapa; os clientes numa lista só (tocar abre as
 * liberações); as ações do dia numa lista no fim. Na primeira abertura da sessão, o resumo do topo entra em fade e a
 * lista sobe.
 */
export default function PromotorDia() {
  const router = useRouter()
  const { reduzido } = useMovimento()
  // nome: vem de Roteiros, para o topo já abrir com o nome enquanto o dia carrega
  const { id, nome } = useLocalSearchParams<{ id: string; nome?: string }>()
  const query = useQuery(async () => {
    const [day, types] = await Promise.all([api<SupervisorDay>(`/supervisor/promotores/${id}/day`), api<PermissionTypeDef[]>('/supervisor/permission-types')])
    return { day, types }
  }, [id])
  const entrada = useCascataLista('supervisor-dia', !!query.data)
  const [visit, setVisit] = useState<Visit | null>(null)
  const [type, setType] = useState<PermissionTypeDef | null>(null)
  /** Cliente que entra no lugar da visita (liberação "Substituir cliente do roteiro") */
  const [substituto, setSubstituto] = useState<Client | null>(null)
  const [note, setNote] = useState('')
  const [reordering, setReordering] = useState(false)
  const [freeDay, setFreeDay] = useState(false)
  const [freeGeofence, setFreeGeofence] = useState(false)
  const [order, setOrder] = useState<string[]>([])
  /** Rolagem da folha de alterar a ordem: a lista de arrastar rola sozinha quando o cartão chega perto da borda */
  const rolagemOrdem = useAnimatedRef<Animated.ScrollView>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Botões de hoje (cerca, ordem, almoço automático) gravando agora, e quantos ainda esperam a resposta */
  const [gravando, setGravando] = useState<string[]>([])
  const botoesNoAr = useRef(0)
  /** Dia da semana escolhido na fileira (null: o de hoje) e, no de hoje, se mostra o roteiro fixo no lugar do dia de hoje */
  const [diaEscolhido, setDiaEscolhido] = useState<number | null>(null)
  const [fixoDeHoje, setFixoDeHoje] = useState(false)
  /** Roteiro fixo do promotor e as gravações nele, as mesmas dos outros dias; gravou, o dia de hoje recarrega junto */
  const roteiro = useRoteiroFixo(id, () => void query.reload())
  /** Cliente de hoje com a folha do roteiro fixo aberta: dias, frequência, estrutura, atividades, localização ou tirar */
  const [folha, setFolha] = useState<{ cliente: RouteClient; weekday: number; modo: ModoFolha; semHoje: boolean } | null>(null)
  const [incluindo, setIncluindo] = useState(false)
  /** Sugestão de ordem dos clientes por atender (pelo menor deslocamento), na folha de alterar a ordem de hoje */
  const [sugestao, setSugestao] = useState<string | null>(null)
  const [sugerindo, setSugerindo] = useState(false)
  const insets = useSafeAreaInsets()

  const titulo = query.data?.day.promotor.name ?? nome ?? 'Dia do promotor'
  const voltar = router.canGoBack() ? () => router.back() : undefined
  const hojeData = query.data?.day.date ?? todayLocal()
  const diaDeHoje = weekdayOf(hojeData)
  const dia = diaEscolhido ?? diaDeHoje
  /**
   * Voltando ao dia de hoje, busca o dia de novo: o roteiro fixo mudado pode ter mudado os clientes de hoje. O aviso do
   * que foi salvo é do dia mostrado e sai, a não ser quando a própria mudança leva ao outro dia (`manterAviso`).
   */
  function escolherDia(d: number, manterAviso = false) {
    if (!manterAviso) roteiro.setAviso(null)
    setDiaEscolhido(d === diaDeHoje ? null : d)
    setFixoDeHoje(false)
    if (d === diaDeHoje) void query.reload()
  }
  if (dia !== diaDeHoje || fixoDeHoje) {
    return (
      <RoteiroSemana
        promotorId={id}
        roteiro={roteiro}
        nome={query.data?.day.promotor.name ?? nome}
        weekday={dia}
        onDia={escolherDia}
        onVerHoje={dia === diaDeHoje ? () => escolherDia(diaDeHoje) : undefined}
        totalHoje={query.data?.day.visits.length}
      />
    )
  }
  // Enquanto carrega (ou se falhar), o topo marinho já está lá, com o voltar e a escolha do dia
  const casca = (conteudo: ReactNode) => (
    <View style={estilos.casca}>
      <TopoMarca titulo={titulo} onVoltar={voltar} />
      <View style={estilos.corpo}>
        <SeletorDia valor={diaDeHoje} onChange={escolherDia} hoje={hojeData} />
        {conteudo}
      </View>
    </View>
  )
  if (query.loading && !query.data) return casca(<Carregando texto={`Buscando o roteiro de ${titulo.split(' ')[0]}…`} linhas={5} />)
  if (query.error && !query.data)
    return casca(
      <ErroCarregar title="Não foi possível abrir o roteiro" text="Confira sua conexão e tente carregar os clientes do dia novamente." onRetry={query.refresh} />,
    )
  const { day, types } = query.data!
  const pending = day.visits.filter((v) => v.status === 'PENDENTE')
  const done = day.visits.filter((v) => v.status === 'CONCLUIDA').length
  const justified = day.visits.filter((v) => v.status === 'JUSTIFICADA').length
  const inProgress = day.visits.filter((v) => v.status === 'EM_ATENDIMENTO').length
  const finished = done + justified
  const total = day.visits.length
  const dayOpen = !day.workDay?.closedAt && !day.workDay?.endedAt
  const wd = day.workDay
  // Ordem pelas Regras do promotor neste dia da semana (sem contar o botão do dia nem a liberação)
  const orderInRules = day.rulesContext ? day.rulesContext.orderWeekdays.includes(weekdayOf(day.date)) : !!day.routeOrderEnforced
  const dayOrderOn = orderInRules && !wd?.routeOrderOff
  const orderApplies = dayOrderOn && !wd?.routeOrderWaived && dayOpen
  const dayGeofenceWaived = !!wd?.geofenceWaived
  const autoLunchHour = day.rulesContext?.autoLunchHour ?? 0
  const visitTypes = visit ? applicableTypes(visit, types, orderApplies, dayGeofenceWaived) : []
  // Atendimentos abertos fora da cerca, com o check-out esperando a liberação
  const awaitingGeofence = dayGeofenceWaived
    ? 0
    : day.visits.filter((v) => v.status === 'EM_ATENDIMENTO' && v.checkinOutsideGeofence && !v.geofenceWaived && !v.client.geofenceExempt).length
  const upcoming = (day.scheduled ?? []).filter((s) => s.date > day.date)
  /** Só clientes das cidades do supervisor e deste promotor */
  const searchClients = (search: string) =>
    api<Client[]>(`/supervisor/clients?promotorId=${encodeURIComponent(id)}${search ? `&search=${encodeURIComponent(search)}` : ''}`)
  // Primeira abertura da sessão: o resumo do topo em fade (a tela já chega deslizando, então o fundo não anima)
  const entradaTopo = entrada(0) ? cascata(0, motion.cascata.topo, 0, reduzido) : null
  const jornada = [
    day.workDay?.startedAt ? `Jornada iniciada às ${formatTime(day.workDay.startedAt)}` : 'Jornada não iniciada',
    day.workDay?.endedAt ? `encerrada às ${formatTime(day.workDay.endedAt)}` : null,
  ]
    .filter(Boolean)
    .join(' · ')

  /**
   * Botões de hoje: o botão já aparece mudado enquanto grava. Recarrega quando o último gravou (no meio de outro, o outro
   * piscaria de volta); com erro, a recarga devolve o que está gravado.
   */
  async function gravarBotao(chave: string, caminho: string, corpo: object, aplicar: (d: SupervisorDay) => SupervisorDay) {
    query.setData((q) => (q ? { ...q, day: aplicar(q.day) } : q))
    setGravando((g) => [...g, chave])
    botoesNoAr.current += 1
    try {
      await api(caminho, { method: 'PUT', body: corpo })
    } catch (e) {
      Alert.alert('Não foi possível salvar', errorMessage(e))
    } finally {
      setGravando((g) => g.filter((x) => x !== chave))
      botoesNoAr.current -= 1
      if (botoesNoAr.current === 0) void query.reload()
    }
  }

  /** Cerca, ordem ou almoço automático do dia, só hoje (o roteiro fixo não muda). */
  const mudarDia = (mudanca: { geofence?: boolean; routeOrder?: boolean; autoLunch?: boolean }) =>
    gravarBotao(`dia-${Object.keys(mudanca)[0]}`, `/supervisor/promotores/${day.promotor.id}/today-rules`, mudanca, (d) => ({
      ...d,
      workDay: d.workDay && {
        ...d.workDay,
        ...(mudanca.geofence !== undefined ? { geofenceOff: !mudanca.geofence } : {}),
        ...(mudanca.routeOrder !== undefined ? { routeOrderOff: !mudanca.routeOrder } : {}),
        ...(mudanca.autoLunch !== undefined ? { autoLunchOff: !mudanca.autoLunch } : {}),
      },
    }))

  /** Cerca ou ordem de um cliente, só hoje. */
  const mudarCliente = (v: Visit, mudanca: { geofence?: boolean; routeOrder?: boolean }) =>
    gravarBotao(`${mudanca.geofence !== undefined ? 'cerca' : 'ordem'}-${v.id}`, `/supervisor/visits/${v.id}/rules`, mudanca, (d) => ({
      ...d,
      visits: d.visits.map((x) =>
        x.id !== v.id
          ? x
          : {
              ...x,
              ...(mudanca.geofence !== undefined
                ? { geofenceOff: !mudanca.geofence, client: { ...x.client, geofenceExempt: !!x.clientGeofenceExempt || !mudanca.geofence || !!d.workDay?.geofenceOff } }
                : {}),
              ...(mudanca.routeOrder !== undefined
                ? { routeOrderOff: !mudanca.routeOrder, routeOrderWaived: !mudanca.routeOrder || (!!x.routeOrderWaived && !x.routeOrderOff) }
                : {}),
            },
      ),
    }))

  /** Cliente que ainda dá para mudar hoje: por atender ou em atendimento, com o roteiro aberto. */
  const mudavel = (v: Visit) => dayOpen && (v.status === 'PENDENTE' || v.status === 'EM_ATENDIMENTO')

  /** Cerca do cliente: travada quando outra coisa já solta a cerca (cadastro, cerca do dia, liberação do supervisor). */
  function botaoCerca(v: Visit): BotaoDoCliente {
    if (!mudavel(v)) return null
    const solta = !!v.clientGeofenceExempt || !!wd?.geofenceOff || v.geofenceWaived || dayGeofenceWaived
    return {
      ligado: !v.geofenceOff && !solta,
      desabilitado: solta || gravando.includes(`cerca-${v.id}`),
      onChange: (ligado) => void mudarCliente(v, { geofence: ligado }),
    }
  }

  /** Ordem do cliente: só do cliente do roteiro ainda por atender; travada sem ordem no dia ou com a liberação do supervisor. */
  function botaoOrdem(v: Visit): BotaoDoCliente {
    if (!mudavel(v) || v.status !== 'PENDENTE' || v.origin === 'EXTRA' || v.origin === 'PONTUAL') return null
    const liberado = !!v.routeOrderWaived && !v.routeOrderOff
    return {
      ligado: orderApplies && !v.routeOrderWaived,
      desabilitado: !orderApplies || liberado || gravando.includes(`ordem-${v.id}`),
      onChange: (ligado) => void mudarCliente(v, { routeOrder: ligado }),
    }
  }

  function openVisit(v: Visit) {
    setFolha(null)
    setVisit(v)
    setType(null)
    setSubstituto(null)
    setNote('')
    setError(null)
  }

  function closeAll() {
    setVisit(null)
    setReordering(false)
    setFreeDay(false)
    setFreeGeofence(false)
    setFolha(null)
  }

  async function grant(payload: { type: string; visitId?: string; payload?: unknown }) {
    setBusy(true)
    setError(null)
    try {
      const res = await sendDecision(
        '/supervisor/permissions',
        { body: { promotorId: day.promotor.id, note: note.trim() || undefined, ...payload } },
        { label: `Liberação direta · ${day.promotor.name}`, refs: [] },
      )
      closeAll()
      emitBadgesChanged()
      await query.reload()
      if (res.queued) Alert.alert('Liberação guardada', `${QUEUED_NOTICE} O promotor só vê a liberação depois disso.`)
      else Alert.alert('Liberação concedida', 'O promotor já vê a mudança no app dele.')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  function cancelScheduled(s: { id: string; clientName: string; date: string }) {
    Alert.alert('Remover visita pontual?', `${s.clientName} sai do roteiro do promotor ${s.date === day.date ? 'de hoje' : `em ${formatShortDay(s.date, day.date)}`}.`, [
      { text: 'Voltar', style: 'cancel' },
      {
        text: 'Remover',
        style: 'destructive',
        onPress: async () => {
          try {
            const res = await sendDecision(`/supervisor/scheduled-visits/${s.id}`, { method: 'DELETE' }, { label: `Visita pontual removida · ${s.clientName}`, refs: [] })
            closeAll()
            await query.reload()
            if (res.queued) Alert.alert('Remoção guardada', QUEUED_NOTICE)
          } catch (e) {
            Alert.alert('Não foi possível remover', errorMessage(e))
          }
        },
      },
    ])
  }

  const dadosRoteiro = roteiro.query.data
  /**
   * Onde o cliente da visita de hoje está no roteiro fixo: no dia da semana de hoje ou, no "de X em X dias", no dia de
   * onde ele vem. A visita pontual e o cliente incluído pelo promotor não estão no roteiro fixo.
   */
  function noRoteiroFixo(v: Visit): { cliente: RouteClient; weekday: number } | null {
    if (!dadosRoteiro || v.origin === 'PONTUAL' || v.origin === 'EXTRA') return null
    for (const d of [diaDeHoje, ...WEEK_ORDER.filter((x) => x !== diaDeHoje)]) {
      const c = dadosRoteiro.weekdays.find((w) => w.weekday === d)?.clients.find((x) => x.id === v.client.id)
      if (c && (d === diaDeHoje || fallsOn(d, c.frequency, day.date))) return { cliente: c, weekday: d }
    }
    return null
  }
  /** Ainda dá para tirar o cliente só de hoje: está por atender e o promotor não encerrou o dia */
  const saiHoje = (v: Visit) => dayOpen && v.status === 'PENDENTE'
  /** ✕ do cliente: a visita pontual ainda por atender ou o cliente do roteiro fixo (em qualquer estado, como nos outros dias) */
  const temTirar = (v: Visit) => (v.origin === 'PONTUAL' && !!v.scheduled && saiHoje(v)) || !!noRoteiroFixo(v)

  /** Abre a folha do cliente no roteiro fixo, a mesma dos outros dias (no lugar da folha de liberações, se ela estiver aberta). */
  function abrirFolha(v: Visit, modo: ModoFolha) {
    const item = noRoteiroFixo(v)
    if (!item) return
    setVisit(null)
    setFolha({ ...item, modo, semHoje: !saiHoje(v) })
  }

  /** ✕: a visita pontual sai de hoje; o cliente do roteiro fixo abre as opções de tirar (só hoje ou noutra data, do dia ou de todos os dias). */
  function tirar(v: Visit) {
    if (v.origin === 'PONTUAL' && v.scheduled) {
      cancelScheduled({ id: v.scheduled.id, clientName: v.client.name, date: v.date })
      return
    }
    abrirFolha(v, 'tirar')
  }

  /** Ordem dos clientes por atender pelo menor deslocamento, como nos outros dias; a lista fica para ajustar e aplicar. */
  async function sugerirHoje() {
    const lista = order
      .map((vid) => pending.find((v) => v.id === vid))
      .filter((v): v is Visit => !!v)
      .map((v) => ({ id: v.id, clientId: v.client.id, latitude: v.client.latitude, longitude: v.client.longitude }))
    type Ponto = (typeof lista)[number]
    setSugerindo(true)
    let m: RouteDistances | null = null
    try {
      m = await api<RouteDistances>('/admin/route-distances', { method: 'POST', body: { clientIds: [...new Set(lista.map((x) => x.clientId))].sort() } })
    } catch {
      // Sem as distâncias pelas ruas, a sugestão sai em linha reta
    } finally {
      setSugerindo(false)
    }
    const indice = new Map(m?.clientIds.map((c, i) => [c, i]) ?? [])
    const dist = (a: Ponto, b: Ponto) => {
      const i = indice.get(a.clientId)
      const j = indice.get(b.clientId)
      return m && i != null && j != null ? m.meters[i]![j]! : distanceMeters(a, b)
    }
    const km = (x: number) => `${formatNumber(x / 1000, 1)} km`
    const antes = pathMeters(lista, dist)
    const nova = suggestOrder(lista, dist)
    const depois = pathMeters(nova, dist)
    if (depois < antes - 1) {
      setOrder(nova.map((x) => x.id))
      setSugestao(`Ordem sugerida: ${km(antes)} → ${km(depois)} (${km(antes - depois)} a menos). Ajuste se precisar e aplique.`)
    } else setSugestao('A ordem atual já é a de menor deslocamento.')
  }

  const original = pending.map((v) => v.id)
  const orderChanged = order.some((vid, i) => vid !== original[i])

  // Ações do dia (as raras): as mesmas regras de quando eram botões no topo da tela
  const acoes: Parameters<typeof ListaAcoes>[0]['acoes'] = []
  if (pending.length >= 2) {
    acoes.push({
      titulo: 'Alterar a ordem de hoje',
      detalhe: pending.length >= 3 ? 'Com a sugestão de menor deslocamento' : null,
      icone: 'shuffle-outline',
      onPress: () => {
        setOrder(original)
        setNote('')
        setError(null)
        setSugestao(null)
        setReordering(true)
      },
    })
  }
  acoes.push({
    titulo: 'Incluir cliente',
    detalhe: 'Só em um dia ou recorrente',
    icone: 'add',
    disabled: !dadosRoteiro,
    onPress: () => setIncluindo(true),
  })
  if (dayOpen && day.workDay && !dayGeofenceWaived && day.visits.length > 0) {
    acoes.push({
      titulo: 'Liberar a cerca eletrônica do dia',
      icone: 'location-outline',
      onPress: () => {
        setNote('')
        setError(null)
        setFreeGeofence(true)
      },
    })
  }
  if (orderApplies && pending.length >= 2) {
    acoes.push({
      titulo: 'Liberar o dia sem ordem do roteiro',
      icone: 'list-outline',
      onPress: () => {
        setNote('')
        setError(null)
        setFreeDay(true)
      },
    })
  }
  acoes.push({
    titulo: `Roteiro fixo de ${todo(diaDeHoje)}`,
    detalhe: 'Os clientes, os dias, a frequência e a ordem de todas as semanas',
    icone: 'calendar-outline',
    onPress: () => setFixoDeHoje(true),
  })

  return (
    <View style={estilos.casca}>
    <Screen
      padded={false}
      refreshing={query.refreshing}
      onRefresh={() => {
        void roteiro.query.reload()
        void query.refresh()
      }}
    >
      <TopoMarca titulo={titulo} subtitulo={formatDiaExtenso(day.date)} onVoltar={voltar}>
        <Animated.View style={[estilos.resumo, entradaTopo]}>
          <View style={estilos.contagem}>
            <Animated.Text key={finished} entering={reduzido ? entradaFade : entradaNumero} exiting={reduzido ? saidaFade : saidaNumero} style={typeScale.numeroTopo}>
              {finished}
            </Animated.Text>
            <Text style={[estilos.topoTexto, tabular]}>
              de {total} {total === 1 ? 'cliente concluído' : 'clientes concluídos'}
            </Text>
          </View>
          <ProgressBar sobreMarinho done={done} justified={justified} inProgress={inProgress} total={total} />
          <View style={estilos.legenda}>
            <ItemLegenda cor={colors.sobreMarinho.feito} texto={`${done} ${done === 1 ? 'feito' : 'feitos'}`} />
            {justified > 0 ? <ItemLegenda cor={colors.sobreMarinho.justificado} texto={`${justified} ${justified === 1 ? 'justificado' : 'justificados'}`} /> : null}
            {inProgress > 0 ? <ItemLegenda cor={colors.sobreMarinho.emAtendimento} texto={`${inProgress} em atendimento`} /> : null}
            <ItemLegenda cor={colors.sobreMarinho.aFazer} texto={`${pending.length} a fazer`} />
          </View>
          <Text style={[estilos.topoTexto, tabular]}>{jornada}</Text>
        </Animated.View>
      </TopoMarca>

      <View style={estilos.corpo}>
        <SeletorDia
          valor={diaDeHoje}
          onChange={escolherDia}
          hoje={day.date}
          totalHoje={total}
          porDia={day.route ? Object.fromEntries(WEEK_ORDER.map((d) => [d, day.route!.filter((r) => r.weekday === d).length])) : null}
        />
        {roteiro.aviso ? <Banner tone="success" text={roteiro.aviso} /> : null}
        {day.workDay?.routeOrderWaived ? <Banner tone="success" text="Ordem do roteiro liberada no dia inteiro." /> : null}
        {dayGeofenceWaived ? <Banner tone="success" text="Cerca eletrônica liberada no dia inteiro." /> : null}
        {awaitingGeofence > 0 ? (
          <Banner
            tone="danger"
            text={`${awaitingGeofence === 1 ? '1 atendimento aberto' : `${awaitingGeofence} atendimentos abertos`} fora da cerca, com o check-out esperando a sua liberação. Toque no cliente para liberar.`}
          />
        ) : null}

        {day.workDay?.startedAt ? (
          <Animated.View style={entrada(0)}>
            <AtalhoTrajeto
              pontos={day.visits.flatMap((v): Coord[] => (v.client.latitude != null && v.client.longitude != null ? [[v.client.latitude, v.client.longitude]] : []))}
              onPress={() => router.push(`/supervisor/trajeto/${day.promotor.id}?date=${day.date}&nome=${encodeURIComponent(day.promotor.name)}`)}
            />
          </Animated.View>
        ) : null}

        {wd && dayOpen ? (
          <View style={estilos.botoesDia}>
            <Text style={typeScale.rotulo}>Cerca, ordem e almoço de hoje</Text>
            <View style={estilos.botoesDiaLinha}>
              <BotaoDoDia
                icone="location-outline"
                rotulo="Cerca"
                leitor="Cerca eletrônica hoje"
                ligado={!wd.geofenceOff && !dayGeofenceWaived}
                desabilitado={dayGeofenceWaived || gravando.includes('dia-geofence')}
                onChange={(v) => void mudarDia({ geofence: v })}
              />
              <BotaoDoDia
                icone="list-outline"
                rotulo="Ordem"
                leitor="Ordem de atendimento hoje"
                ligado={dayOrderOn && !wd.routeOrderWaived}
                desabilitado={!orderInRules || !!wd.routeOrderWaived || gravando.includes('dia-routeOrder')}
                onChange={(v) => void mudarDia({ routeOrder: v })}
              />
              <BotaoDoDia
                icone="restaurant-outline"
                rotulo="Almoço automático"
                leitor={autoLunchHour > 0 ? `Almoço automático depois das ${autoLunchHour}h, hoje` : 'Almoço automático, desligado em Regras'}
                ligado={!wd.autoLunchOff && autoLunchHour > 0}
                desabilitado={autoLunchHour <= 0 || gravando.includes('dia-autoLunch')}
                onChange={(v) => void mudarDia({ autoLunch: v })}
              />
            </View>
            <Text style={typeScale.secundario}>Valem só hoje. Para todas as semanas, use o roteiro fixo de {todo(diaDeHoje)}, no fim da tela.</Text>
          </View>
        ) : null}

        {day.visits.length === 0 ? (
          <EmptyState
            icone="calendar-outline"
            tomIcone="verde"
            title={day.advanced?.length ? 'Roteiro adiantado' : 'Sem visitas programadas'}
            text={day.advanced?.length ? 'Os clientes deste dia foram adiantados e atendidos antes (lista abaixo).' : 'Este promotor não tem clientes no roteiro deste dia.'}
            acao={<Button title="Incluir cliente" icone="add" small disabled={!dadosRoteiro} onPress={() => setIncluindo(true)} />}
          />
        ) : (
          <>
            <CabecalhoSecao
              semLinha
              titulo="Clientes do dia"
              acao={<Text style={[typeScale.secundario, tabular]}>{total === 1 ? '1 cliente' : `${total} clientes`}</Text>}
            />
            <Animated.View style={entrada(1)}>
              <ListaAgrupada>
                {day.visits.map((v) => (
                  <LinhaVisita
                    key={v.id}
                    visit={v}
                    dayOpen={dayOpen}
                    dayGeofenceWaived={dayGeofenceWaived}
                    onPress={() => openVisit(v)}
                    cerca={botaoCerca(v)}
                    ordem={botaoOrdem(v)}
                    onTirar={temTirar(v) ? () => tirar(v) : undefined}
                  />
                ))}
              </ListaAgrupada>
            </Animated.View>
            <Text style={typeScale.secundario}>
              Toque num cliente para conceder uma liberação ou mudar os dias, a frequência e a estrutura dele no roteiro fixo
              {day.visits.some(temTirar) ? `; o ✕ tira do roteiro (só hoje ou noutra data, de ${todo(diaDeHoje)} ou de todos os dias)` : ''}.
            </Text>
          </>
        )}

        {/* Clientes deste dia que o promotor adiantou e já atendeu antes (com a liberação "Adiantar um dia do roteiro") */}
        {(day.advanced?.length ?? 0) > 0 ? (
          <Lugar style={estilos.adiantados}>
            <CabecalhoSecao titulo="Adiantados para outro dia" contador={String(day.advanced!.length)} tom="feito" />
            {day.advanced!.map((a) => (
              <ClienteAdiantado key={a.id} item={a} />
            ))}
          </Lugar>
        ) : null}

        <Lugar style={estilos.acoes}>
          <ListaAcoes acoes={acoes} />
        </Lugar>

        {upcoming.length > 0 ? (
          <Lugar>
            <CabecalhoSecao titulo="Visitas pontuais agendadas" contador={String(upcoming.length)} />
          </Lugar>
        ) : null}
        {upcoming.map((s) => (
          <SaiSeco key={s.id}>
            <UpcomingCard item={s} today={day.date} onRemove={() => cancelScheduled({ id: s.id, clientName: s.client.name, date: s.date })} />
          </SaiSeco>
        ))}
      </View>

      <Sheet visible={!!visit || !!folha} title={folha ? tituloFolha(folha.cliente, folha.modo) : visit ? `Liberar: ${visit.client.name}` : ''} onClose={closeAll}>
        {folha && dadosRoteiro ? (
          <FolhaCliente
            key={folha.cliente.id}
            cliente={folha.cliente}
            modo={folha.modo}
            onModo={(m) => setFolha((f) => f && { ...f, modo: m })}
            weekday={folha.weekday}
            hoje={day.date}
            dados={dadosRoteiro}
            promotor={dadosRoteiro.promotor}
            raio={dadosRoteiro.rulesContext.geofenceRadiusMeters}
            salvar={roteiro.salvar}
            pular={(date) => roteiro.pular(folha.cliente, date)}
            ajustarLocal={(p) => roteiro.ajustarLocal(folha.cliente, p)}
            onAviso={(t) => {
              roteiro.setAviso(t)
              showToast('Pronto', t)
            }}
            onFechar={closeAll}
            semHoje={folha.semHoje}
          />
        ) : visit ? (
          <>
            {noRoteiroFixo(visit) ? (
              <ListaAcoes
                acoes={[
                  {
                    titulo: 'Mudar no roteiro fixo',
                    detalhe: 'Dias da semana, frequência, estrutura, atividades, localização ou tirar do roteiro',
                    icone: 'create-outline',
                    onPress: () => abrirFolha(visit, 'editar'),
                  },
                ]}
              />
            ) : null}
            {visit.origin === 'PONTUAL' && visit.scheduled && visit.status === 'PENDENTE' ? (
              <ListaAcoes
                acoes={[
                  {
                    titulo: 'Remover esta visita pontual',
                    perigo: true,
                    onPress: () => cancelScheduled({ id: visit.scheduled!.id, clientName: visit.client.name, date: visit.date }),
                  },
                ]}
              />
            ) : null}
            {visitTypes.length === 0 ? <Banner tone="info" text="Nenhuma liberação disponível para esta visita no estado atual." /> : null}
            {visitTypes.map((t) => (
              <Pressavel
                key={t.type}
                accessibilityRole="button"
                accessibilityState={{ selected: type?.type === t.type }}
                escala={motion.escala.cartao}
                onPress={() => setType(t)}
                style={[styles.option, type?.type === t.type && styles.optionActive]}
              >
                <Text style={styles.optionText}>{t.label}</Text>
                <Muted>{t.description}</Muted>
              </Pressavel>
            ))}
            {type?.type === 'SUBSTITUIR_CLIENTE' ? (
              <>
                <Text style={styles.label}>Cliente substituto</Text>
                {substituto ? <Banner tone="success" text={`Selecionado: ${substituto.name}`} /> : null}
                <ClientSearch fetcher={searchClients} onSelect={setSubstituto} selectedId={substituto?.id} />
              </>
            ) : null}
            {type ? (
              <>
                <Field label="Observação para o promotor" value={note} onChangeText={setNote} multiline placeholder="Opcional" />
                {error ? <Banner tone="danger" text={error} /> : null}
                <Button
                  title="Conceder liberação"
                  loading={busy}
                  disabled={type.type === 'SUBSTITUIR_CLIENTE' && !substituto}
                  onPress={() =>
                    grant({
                      type: type.type,
                      visitId: visit.id,
                      payload: type.type === 'SUBSTITUIR_CLIENTE' && substituto ? { clientId: substituto.id } : undefined,
                    })
                  }
                />
              </>
            ) : null}
          </>
        ) : null}
      </Sheet>

      <Sheet visible={reordering} title="Alterar a ordem de hoje" onClose={closeAll} rolagemRef={rolagemOrdem}>
        <Muted>Só os clientes ainda por atender, só hoje. Para todas as semanas, use o roteiro fixo de {todo(diaDeHoje)}.</Muted>
        {pending.length >= 3 ? (
          <Button title="Usar sugestão de ordenação" variant="secondary" icone="git-network-outline" loading={sugerindo} onPress={() => void sugerirHoje()} />
        ) : null}
        {sugestao ? <Banner tone="success" text={sugestao} /> : null}
        <ReorderList
          items={pending.map((v) => ({ id: v.id, title: v.client.name, subtitle: placeOf(v.client) }))}
          order={order}
          onChange={setOrder}
          rolagem={rolagemOrdem}
        />
        <Field label="Observação para o promotor" value={note} onChangeText={setNote} multiline placeholder="Opcional" />
        {error ? <Banner tone="danger" text={error} /> : null}
        <Button title="Aplicar nova ordem" loading={busy} disabled={!orderChanged} onPress={() => grant({ type: 'ALTERAR_ORDEM', payload: { order } })} />
      </Sheet>

      <Sheet visible={freeDay} title="Dia sem ordem do roteiro" flutuante onClose={closeAll}>
        <Muted>{types.find((t) => t.type === 'LIVRE_ORDEM_DIA')?.description}</Muted>
        <Field label="Observação para o promotor" value={note} onChangeText={setNote} multiline placeholder="Opcional" />
        {error ? <Banner tone="danger" text={error} /> : null}
        <Button title="Conceder liberação" loading={busy} onPress={() => grant({ type: 'LIVRE_ORDEM_DIA' })} />
      </Sheet>

      <Sheet visible={freeGeofence} title="Liberar a cerca eletrônica do dia" flutuante onClose={closeAll}>
        <Muted>{types.find((t) => t.type === 'CERCA_LIVRE_DIA')?.description}</Muted>
        <Muted>Os pedidos de liberação de cerca deste promotor que estão aguardando ficam resolvidos junto.</Muted>
        <Field label="Observação para o promotor" value={note} onChangeText={setNote} multiline placeholder="Opcional" />
        {error ? <Banner tone="danger" text={error} /> : null}
        <Button title="Conceder liberação" loading={busy} onPress={() => grant({ type: 'CERCA_LIVRE_DIA' })} />
      </Sheet>

      <Sheet visible={incluindo} title="Incluir cliente" onClose={() => setIncluindo(false)}>
        {incluindo && dadosRoteiro ? (
          <IncluirClientes
            weekday={diaDeHoje}
            hoje={day.date}
            dados={dadosRoteiro}
            buscarClientes={searchClients}
            salvar={roteiro.salvar}
            agendar={roteiro.agendar}
            onAviso={(t) => {
              roteiro.setAviso(t)
              showToast('Visita pontual', t)
            }}
            // A visita pontual de outro dia aparece no roteiro daquele dia da semana (o aviso fica)
            onIrParaDia={(d) => escolherDia(d, true)}
            onFechar={() => setIncluindo(false)}
            semHoje={!dayOpen}
            modoInicial="data"
          />
        ) : null}
      </Sheet>
    </Screen>
    <ToastHost bottom={insets.bottom + space.lg} />
    </View>
  )
}

/** Item da legenda do topo: o ponto na cor clara do status e o texto. */
/** Atalho do trajeto (desenho do Codex): a miniatura do mapa com os clientes do dia, o título e a seta. */
/** Um botão do dia: ícone e nome em cima, o botão embaixo (três lado a lado). */
function BotaoDoDia({
  icone,
  rotulo,
  leitor,
  ligado,
  desabilitado,
  onChange,
}: {
  icone: keyof typeof Ionicons.glyphMap
  rotulo: string
  leitor: string
  ligado: boolean
  desabilitado?: boolean
  onChange: (ligado: boolean) => void
}) {
  return (
    <View style={estilos.botaoDia}>
      <View style={estilos.botaoDiaNome}>
        <Ionicons name={icone} size={16} color={colors.marinho} />
        <Text style={[typeScale.secundario, { color: colors.texto, textAlign: 'center', flexShrink: 1 }]}>{rotulo}</Text>
      </View>
      <Interruptor ligado={ligado} desabilitado={desabilitado} onChange={onChange} rotulo={leitor} />
    </View>
  )
}

function AtalhoTrajeto({ pontos, onPress }: { pontos: Coord[]; onPress: () => void }) {
  return (
    <Pressavel onPress={onPress} accessibilityRole="button" escala={motion.escala.cartao} cores style={estilos.atalho}>
      <MiniMapa pontos={pontos} />
      <View style={estilos.atalhoTextos}>
        <Text style={typeScale.tituloAtividade}>Ver trajeto e km do dia</Text>
        <Text style={typeScale.secundario}>Mapa e distâncias por trecho</Text>
      </View>
      <Ionicons name="arrow-forward" size={sizes.iconeComTexto} color={colors.marinho} />
    </Pressavel>
  )
}

function ItemLegenda({ cor, texto }: { cor: string; texto: string }) {
  return (
    <View style={estilos.legendaItem}>
      <View style={[estilos.legendaPonto, { backgroundColor: cor }]} />
      <Text style={[estilos.topoTexto, tabular]}>{texto}</Text>
    </View>
  )
}

/** Visita pontual de outro dia, no card padrão: o dia e quem incluiu em cima, o cliente, os detalhes e "Remover". */
function UpcomingCard({ item, today, onRemove }: { item: ScheduledVisit; today: string; onRemove: () => void }) {
  const temDetalhes = !isDefaultStructure(item.modules) || !!item.activity || !!item.note
  return (
    <CartaoItem
      icone="calendar-outline"
      tomIcone="azul"
      sobre={`${formatShortDay(item.date, today)} · por ${item.createdBy.name}`}
      titulo={item.client.name}
      descricao={item.client.city ? placeOf(item.client) : null}
      acao={<LinkAcao titulo="Remover" perigo onPress={onRemove} />}
    >
      {temDetalhes ? (
        <>
          {!isDefaultStructure(item.modules) ? <Text style={typeScale.secundario}>Estrutura: {structureLabel(item.modules)}</Text> : null}
          {item.activity ? <Text style={typeScale.secundario}>Atividade: {item.activity.title}</Text> : null}
          {item.note ? <Text style={typeScale.secundario}>Recado: {item.note}</Text> : null}
        </>
      ) : null}
    </CartaoItem>
  )
}

const estilos = StyleSheet.create({
  casca: { flex: 1, backgroundColor: colors.fundo },
  resumo: { gap: space.sm },
  topoTexto: { ...typeScale.secundario, color: colors.sobreMarinhoTexto },
  contagem: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: space.sm, marginTop: space.xs },
  legenda: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md, rowGap: space.xs },
  legendaItem: { flexDirection: 'row', alignItems: 'center', gap: space.xs + space.xs / 2 },
  legendaPonto: { width: space.sm, height: space.sm, borderRadius: space.xs },
  corpo: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.md },
  acoes: { marginTop: space.sm },
  adiantados: { gap: space.sm },
  atalho: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.sm + space.xs / 2,
    paddingRight: space.md + space.xs / 2,
    backgroundColor: colors.superficie,
    borderRadius: radius.cartaoAtividade,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
  },
  atalhoTextos: { flex: 1, gap: space.xs / 2 },
  botoesDia: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    backgroundColor: colors.listaAcoes,
  },
  botoesDiaLinha: { flexDirection: 'row', gap: space.sm },
  botaoDia: { flex: 1, alignItems: 'center', justifyContent: 'space-between', gap: space.xs },
  botaoDiaNome: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs, minHeight: 40 },
})
