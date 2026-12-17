import { useLocalSearchParams, useRouter } from 'expo-router'
import { useRef, useState, type ReactNode } from 'react'
import { Alert, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { LayoutAnimationConfig, useAnimatedRef } from 'react-native-reanimated'
import Ionicons from '@expo/vector-icons/Ionicons'
import {
  Banner,
  Button,
  CabecalhoSecao,
  Carregando,
  CartaoItem,
  CheckOption,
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
  Segmented,
  Sheet,
  styles,
  TopoMarca,
} from '@/components/ui'
import { ClientSearch } from '@/features/ClientSearch'
import { ReorderList } from '@/features/ReorderList'
import { LinhaVisita, type BotaoDoCliente } from '@/features/supervisor/LinhaVisita'
import { RoteiroSemana, SeletorDia } from '@/features/supervisor/RoteiroSemana'
import { DateChip, todo } from '@/features/supervisor/roteiro/campos'
import { MiniMapa } from '@/features/supervisor/RouteMap'
import { api, errorMessage } from '@/lib/api'
import { emitBadgesChanged } from '@/lib/events'
import { QUEUED_NOTICE, sendDecision } from '@/lib/offline/decisions'
import {
  addDays,
  DEFAULT_MODULES,
  formatDiaExtenso,
  formatLongDate,
  formatShortDay,
  formatTime,
  isDefaultStructure,
  MODULE_ORDER,
  moduleLabels,
  placeOf,
  structureLabel,
  todayLocal,
} from '@/lib/format'
import { cascata, entradaFade, entradaNumero, saidaFade, saidaNumero, transicaoPasso, useCascataLista, useMovimento } from '@/lib/motion'
import {
  DAYS_INTERVAL,
  frequencyLabel,
  intervalError,
  nextVisits,
  upcomingWeekdays,
  WEEK_ORDER,
  weekdayName,
  weekdayOf,
  weekdayShort,
  weekOfMonthLabel,
  WEEKS_SKIPPED,
} from '@/lib/routeFrequency'
import { borders, colors, motion, radius, sizes, space, tabular, type as typeScale } from '@/lib/theme'
import type { Client, Coord, Frequency, FrequencyType, PermissionTypeDef, ScheduledVisit, SupervisorDay, Visit, VisitModule } from '@/lib/types'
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

const moduleHelp: Record<VisitModule, string> = {
  FOTOS: 'Fotos de antes e depois e confirmação de ruptura',
  ATIVIDADES: 'Atividade extra que você escreve abaixo (e as já cadastradas para o cliente)',
  ESTOQUE: 'Contagem feita fora do app: o promotor só confirma que fez',
}
const onlyActivities = (modules: VisitModule[]) => modules.length === 1 && modules[0] === 'ATIVIDADES'
/** No roteiro fixo não há atividade escrita na hora: valem as cadastradas para o cliente. */
const recurringModuleHelp: Record<VisitModule, string> = { ...moduleHelp, ATIVIDADES: 'Atividades extras cadastradas para o cliente (no painel, em Atividades)' }

/** Só em um dia (visita pontual) ou com recorrência (entra no roteiro fixo). */
type AddMode = 'pontual' | 'recorrente'
/** "Outra" abre a frequência personalizada: de X em X dias ou pulando X semanas. */
type FrequencyChoice = 'SEMANAL' | 'QUINZENAL' | 'MENSAL' | 'OUTRA'
type CustomType = 'DIAS' | 'SEMANAS'
const WEEKLY: Frequency = { type: 'SEMANAL', interval: null, startDate: null }
const initialInterval = (t: CustomType) => String(t === 'DIAS' ? DAYS_INTERVAL.initial : WEEKS_SKIPPED.initial)
const listNames = (names: string[]) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`)

/** Resposta da inclusão no roteiro fixo: o que a mudança fez no dia de hoje do promotor (null: dia ainda não gerado). */
type RouteAddResult = { client: { id: string; name: string }; weekdays: number[]; today: { closed: boolean; added: { id: string; name: string }[] } | null }

/** Cliente que já está no dia de hoje (a API recusa incluí-lo de novo como visita pontual). */
const busyToday = (visits: Visit[], clientId: string) =>
  visits.some((v) => v.client.id === clientId && (v.status === 'PENDENTE' || v.status === 'EM_ATENDIMENTO' || v.status === 'CONCLUIDA'))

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
  /** Cliente da visita pontual ou com recorrência. Separado do substituto: um não pode montar o conteúdo da folha do outro */
  const [client, setClient] = useState<Client | null>(null)
  const [note, setNote] = useState('')
  const [reordering, setReordering] = useState(false)
  const [freeDay, setFreeDay] = useState(false)
  const [freeGeofence, setFreeGeofence] = useState(false)
  const [scheduling, setScheduling] = useState(false)
  const [addMode, setAddMode] = useState<AddMode>('pontual')
  const [scheduleDate, setScheduleDate] = useState('')
  const [routeDays, setRouteDays] = useState<number[]>([])
  const [frequencyChoice, setFrequencyChoice] = useState<FrequencyChoice>('SEMANAL')
  const [customType, setCustomType] = useState<CustomType>('SEMANAS')
  const [intervalText, setIntervalText] = useState('')
  const [firstVisits, setFirstVisits] = useState<Partial<Record<number, string>>>({})
  const [modules, setModules] = useState<VisitModule[]>(DEFAULT_MODULES)
  const [activityTitle, setActivityTitle] = useState('')
  const [activityPhoto, setActivityPhoto] = useState(true)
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

  const titulo = query.data?.day.promotor.name ?? nome ?? 'Dia do promotor'
  const voltar = router.canGoBack() ? () => router.back() : undefined
  const hojeData = query.data?.day.date ?? todayLocal()
  const diaDeHoje = weekdayOf(hojeData)
  const dia = diaEscolhido ?? diaDeHoje
  /** Voltando ao dia de hoje, busca o dia de novo: o roteiro fixo mudado pode ter mudado os clientes de hoje */
  function escolherDia(d: number) {
    setDiaEscolhido(d === diaDeHoje ? null : d)
    setFixoDeHoje(false)
    if (d === diaDeHoje) void query.reload()
  }
  if (dia !== diaDeHoje || fixoDeHoje) {
    return (
      <RoteiroSemana
        promotorId={id}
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
  // Hoje só entra enquanto o promotor não encerrou o roteiro
  const scheduleDates = Array.from({ length: (day.scheduleDaysAhead ?? 30) + 1 }, (_, i) => addDays(day.date, i)).filter((d) => d !== day.date || dayOpen)

  // Visita com recorrência: o cliente entra no roteiro fixo, nos dias da semana marcados, com a mesma frequência em todos
  const recurringFrom = dayOpen ? day.date : addDays(day.date, 1)
  const frequencyType: FrequencyType = frequencyChoice === 'OUTRA' ? customType : frequencyChoice
  const parsedInterval = /^\d+$/.test(intervalText.trim()) ? Number(intervalText.trim()) : null
  const frequencyProblem = frequencyChoice === 'OUTRA' ? intervalError(frequencyType, parsedInterval) : null
  /** Opções de primeira visita do dia da semana: hoje (com o roteiro aberto) e as próximas semanas */
  const firstVisitOptions = (d: number) => upcomingWeekdays(d, recurringFrom)
  const firstVisitOf = (d: number) => firstVisits[d] ?? firstVisitOptions(d)[0]!
  const frequencyFor = (d: number): Frequency =>
    frequencyType === 'SEMANAL'
      ? WEEKLY
      : { type: frequencyType, interval: frequencyType === 'DIAS' || frequencyType === 'SEMANAS' ? parsedInterval : null, startDate: firstVisitOf(d) }
  const selectedDays = WEEK_ORDER.filter((d) => routeDays.includes(d))
  /** Dias da semana em que o cliente já está no roteiro fixo deste promotor */
  const routeDaysOf = (clientId: string) => [...new Set((day.route ?? []).filter((r) => r.clientId === clientId).map((r) => r.weekday))]
  const takenDays = client ? routeDaysOf(client.id) : []
  const recurringReady = selectedDays.length > 0 && !frequencyProblem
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
    setVisit(v)
    setType(null)
    setSubstituto(null)
    setNote('')
    setError(null)
  }

  function openScheduling(mode: AddMode) {
    setAddMode(mode)
    setScheduleDate(scheduleDates[0] ?? '')
    setRouteDays([])
    setFrequencyChoice('SEMANAL')
    setCustomType('SEMANAS')
    setIntervalText('')
    setFirstVisits({})
    setModules(DEFAULT_MODULES)
    setActivityTitle('')
    setActivityPhoto(true)
    setClient(null)
    setNote('')
    setError(null)
    setScheduling(true)
  }

  function closeAll() {
    setVisit(null)
    setReordering(false)
    setFreeDay(false)
    setFreeGeofence(false)
    setScheduling(false)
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

  /** Liga ou desliga uma etapa; o atendimento precisa de pelo menos uma. */
  function toggleModule(m: VisitModule) {
    const next = MODULE_ORDER.filter((x) => (x === m ? !modules.includes(m) : modules.includes(x)))
    if (next.length > 0) setModules(next)
  }

  const activityReady = !onlyActivities(modules) || activityTitle.trim().length >= 3

  async function schedule() {
    if (!client) return
    setBusy(true)
    setError(null)
    try {
      const title = activityTitle.trim()
      const res = await sendDecision(
        `/supervisor/promotores/${day.promotor.id}/scheduled-visits`,
        {
          body: {
            clientId: client.id,
            date: scheduleDate,
            note: note.trim() || undefined,
            modules,
            activity: modules.includes('ATIVIDADES') && title ? { title, requiresPhoto: activityPhoto } : undefined,
          },
        },
        { label: `Visita pontual · ${client.name} · ${day.promotor.name}`, refs: [] },
      )
      closeAll()
      await query.reload()
      if (res.queued) Alert.alert('Visita pontual guardada', `${QUEUED_NOTICE} ${client.name} entra no roteiro do promotor depois disso.`)
      else
        Alert.alert(
          'Visita pontual incluída',
          scheduleDate === day.date
            ? `${client.name} entrou no fim do roteiro de hoje do promotor.`
            : `${client.name} vai aparecer no roteiro do promotor em ${formatLongDate(scheduleDate)}.`,
        )
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  function chooseFrequency(choice: FrequencyChoice) {
    setFrequencyChoice(choice)
    if (choice === 'OUTRA' && !intervalText) setIntervalText(initialInterval(customType))
  }

  function chooseCustomType(t: CustomType) {
    setCustomType(t)
    setIntervalText(initialInterval(t))
  }

  function toggleRouteDay(d: number) {
    setRouteDays((days) => (days.includes(d) ? days.filter((x) => x !== d) : [...days, d]))
  }

  function chooseClient(c: Client | null) {
    setClient(c)
    // Dia em que o cliente já está no roteiro fixo não pode ser marcado de novo
    if (c) setRouteDays((days) => days.filter((d) => !routeDaysOf(c.id).includes(d)))
  }

  async function addToRoute() {
    if (!client || !recurringReady) return
    setBusy(true)
    setError(null)
    try {
      const days = selectedDays.map((d) => ({ weekday: d, frequency: frequencyFor(d) }))
      const res = await sendDecision<RouteAddResult>(
        `/supervisor/promotores/${day.promotor.id}/route-items`,
        { body: { clientId: client.id, days, modules } },
        { label: `Roteiro fixo · ${client.name} · ${day.promotor.name}`, refs: [] },
      )
      const where = listNames(days.map((d) => `${weekdayName[d.weekday]} (${frequencyLabel(d.weekday, d.frequency).toLowerCase()})`))
      closeAll()
      await query.reload()
      if (res.queued) {
        Alert.alert('Inclusão guardada', `${QUEUED_NOTICE} ${client.name} entra no roteiro fixo do promotor depois disso.`)
        return
      }
      const today = res.data.today
      const enteredToday = !!today?.added.some((c) => c.id === client.id)
      const tomorrow = addDays(day.date, 1)
      const next = days
        .map((d) => nextVisits(d.weekday, d.frequency, tomorrow, 1)[0])
        .filter((d): d is string => !!d)
        .sort()[0]
      const lines = [`${client.name} entrou no roteiro fixo do promotor: ${where}.`]
      if (enteredToday) lines.push('Já entrou também no roteiro de hoje.')
      else if (today?.closed && days.some((d) => nextVisits(d.weekday, d.frequency, day.date, 1)[0] === day.date)) {
        lines.push('O promotor já encerrou o roteiro de hoje: começa na próxima visita.')
      }
      if (next) lines.push(`Próxima visita: ${formatShortDay(next, day.date).toLowerCase()}.`)
      lines.push('Para mudar ou tirar o cliente do roteiro fixo, escolha o dia da semana no topo da tela (o de hoje, em “Roteiro fixo”, no fim da tela).')
      Alert.alert('Cliente incluído no roteiro', lines.join(' '))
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

  /** Cliente que dá para tirar só de hoje: ainda por atender, com o roteiro aberto, do roteiro fixo ou visita pontual. */
  const podeTirar = (v: Visit) => dayOpen && v.status === 'PENDENTE' && (v.origin === 'ROTEIRO' || (v.origin === 'PONTUAL' && !!v.scheduled))

  /**
   * Tira o cliente só do roteiro de hoje (a data pulada do roteiro fixo, como "Só em um dia" no painel); nas outras
   * semanas ele continua. A visita pontual de hoje é removida.
   */
  function tirarHoje(v: Visit) {
    if (v.origin === 'PONTUAL' && v.scheduled) {
      cancelScheduled({ id: v.scheduled.id, clientName: v.client.name, date: v.date })
      return
    }
    Alert.alert(
      'Tirar do roteiro de hoje?',
      `${v.client.name} sai do roteiro de hoje do promotor e continua nas outras semanas. Para desfazer, use o roteiro fixo de ${todo(diaDeHoje)}.`,
      [
        { text: 'Voltar', style: 'cancel' },
        {
          text: 'Tirar só hoje',
          style: 'destructive',
          onPress: async () => {
            try {
              await api(`/admin/routes/${day.promotor.id}/skips`, { method: 'POST', body: { clientId: v.client.id, date: day.date } })
              await query.reload()
            } catch (e) {
              Alert.alert('Não foi possível tirar', errorMessage(e))
            }
          },
        },
      ],
    )
  }

  const original = pending.map((v) => v.id)
  const orderChanged = order.some((vid, i) => vid !== original[i])

  // Ações do dia (as raras): as mesmas regras de quando eram botões no topo da tela
  const acoes: Parameters<typeof ListaAcoes>[0]['acoes'] = []
  if (pending.length >= 2) {
    acoes.push({
      titulo: 'Alterar a ordem de hoje',
      icone: 'shuffle-outline',
      onPress: () => {
        setOrder(original)
        setNote('')
        setError(null)
        setReordering(true)
      },
    })
  }
  acoes.push({
    titulo: dayOpen ? 'Incluir cliente hoje' : 'Incluir visita pontual',
    detalhe: dayOpen ? 'Só hoje, no fim da lista (ou agende para outro dia)' : 'O promotor já encerrou hoje: agende para outro dia',
    icone: 'add',
    onPress: () => openScheduling('pontual'),
  })
  acoes.push({ titulo: 'Incluir visita com recorrência', detalhe: 'O cliente entra no roteiro fixo', icone: 'repeat-outline', onPress: () => openScheduling('recorrente') })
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
    <Screen padded={false} refreshing={query.refreshing} onRefresh={query.refresh}>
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
            title="Sem visitas programadas"
            text="Este promotor não tem clientes no roteiro deste dia."
            acao={<Button title="Incluir visita" icone="add" small onPress={() => openScheduling('pontual')} />}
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
                    onTirar={podeTirar(v) ? () => tirarHoje(v) : undefined}
                  />
                ))}
              </ListaAgrupada>
            </Animated.View>
            <Text style={typeScale.secundario}>
              Toque num cliente para conceder uma liberação{day.visits.some(podeTirar) ? '; o ✕ tira o cliente só do roteiro de hoje' : ''}.
            </Text>
          </>
        )}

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

      <Sheet visible={!!visit} title={visit ? `Liberar: ${visit.client.name}` : ''} onClose={closeAll}>
        {visit ? (
          <>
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

      <Sheet visible={reordering} title="Alterar ordem dos pendentes" onClose={closeAll} rolagemRef={rolagemOrdem}>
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

      <Sheet visible={scheduling} title={addMode === 'pontual' ? 'Visita pontual' : 'Visita com recorrência'} onClose={closeAll}>
        <Segmented
          options={[
            { value: 'pontual', label: 'Só em um dia' },
            { value: 'recorrente', label: 'Com recorrência' },
          ]}
          value={addMode}
          onChange={(m) => {
            setAddMode(m)
            setError(null)
          }}
        />
        {addMode === 'pontual' ? (
          <>
            <Muted>
              O cliente entra só no dia escolhido, fora do roteiro fixo: vai para o fim da lista do promotor e pode ser atendido a qualquer momento. Se não
              for atendido, o promotor precisa justificar.
            </Muted>
            <Text style={styles.label}>Dia</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
              {scheduleDates.map((d) => (
                <DateChip key={d} label={formatShortDay(d, day.date)} active={d === scheduleDate} onPress={() => setScheduleDate(d)} />
              ))}
            </ScrollView>
          </>
        ) : (
          <>
            <Muted>
              O cliente entra no roteiro fixo do promotor, no fim da ordem de cada dia marcado, e se repete na frequência escolhida até ser tirado do
              roteiro (no dia da semana, no topo desta tela).
            </Muted>
            <Text style={styles.label}>Dias da semana</Text>
            <View style={estilos.dias}>
              {WEEK_ORDER.map((d) => (
                <DateChip
                  key={d}
                  label={weekdayShort[d]!}
                  active={routeDays.includes(d)}
                  disabled={takenDays.includes(d)}
                  onPress={() => toggleRouteDay(d)}
                />
              ))}
            </View>
            {takenDays.length > 0 && client ? (
              <Muted>
                {client.name} já está no roteiro de {listNames(WEEK_ORDER.filter((d) => takenDays.includes(d)).map((d) => weekdayName[d]!))} deste promotor.
              </Muted>
            ) : null}
            <Text style={styles.label}>Frequência</Text>
            <Segmented
              options={[
                { value: 'SEMANAL', label: 'Semanal' },
                { value: 'QUINZENAL', label: 'Quinzenal' },
                { value: 'MENSAL', label: 'Mensal' },
                { value: 'OUTRA', label: 'Outra' },
              ]}
              value={frequencyChoice}
              onChange={chooseFrequency}
            />
            {frequencyChoice === 'OUTRA' ? (
              <>
                <Segmented
                  options={[
                    { value: 'SEMANAS', label: 'Pulando semanas' },
                    { value: 'DIAS', label: 'De X em X dias' },
                  ]}
                  value={customType}
                  onChange={chooseCustomType}
                />
                <Field
                  label={customType === 'DIAS' ? 'De quantos em quantos dias' : 'Quantas semanas pular entre as visitas'}
                  value={intervalText}
                  onChangeText={(t) => setIntervalText(t.replace(/\D/g, '').slice(0, 2))}
                  keyboardType="number-pad"
                  maxLength={2}
                  error={frequencyProblem}
                  hint={
                    customType === 'DIAS'
                      ? 'Quando cair em outro dia da semana, o cliente entra no fim da lista daquele dia; no domingo, passa para a segunda.'
                      : `Ex.: pulando ${WEEKS_SKIPPED.initial} semanas, o cliente é atendido uma semana sim e ${WEEKS_SKIPPED.initial} não.`
                  }
                />
              </>
            ) : null}
            {frequencyType === 'SEMANAL' && selectedDays.length > 0 ? (
              <Muted>Toda semana: {listNames(selectedDays.map((d) => weekdayName[d]!))}.</Muted>
            ) : null}
            {frequencyType !== 'SEMANAL'
              ? selectedDays.map((d) => {
                  const first = firstVisitOf(d)
                  return (
                    <View key={d} style={{ gap: space.xs }}>
                      <Text style={styles.label}>Primeira visita · {weekdayName[d]}</Text>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
                        {firstVisitOptions(d).map((date) => (
                          <DateChip
                            key={date}
                            label={formatShortDay(date, day.date)}
                            active={date === first}
                            onPress={() => setFirstVisits((f) => ({ ...f, [d]: date }))}
                          />
                        ))}
                      </ScrollView>
                      {frequencyProblem ? null : (
                        <Muted>
                          {frequencyType === 'MENSAL' ? `Toda ${weekOfMonthLabel(d, first)}. ` : ''}
                          Próximas visitas:{' '}
                          {nextVisits(d, frequencyFor(d), first)
                            .map((x) => formatShortDay(x, day.date).toLowerCase())
                            .join(', ')}
                          .
                        </Muted>
                      )}
                    </View>
                  )
                })
              : null}
            {!frequencyProblem && dayOpen && selectedDays.some((d) => weekdayOf(day.date) === d && nextVisits(d, frequencyFor(d), day.date, 1)[0] === day.date) ? (
              <Banner tone="info" text="Hoje está entre as visitas: o cliente entra também no roteiro de hoje do promotor." />
            ) : null}
          </>
        )}
        <Text style={styles.label}>Cliente</Text>
        {client ? (
          <CartaoItem
            icone="storefront-outline"
            tomIcone="azul"
            titulo={client.name}
            descricao={client.city ? placeOf(client) : null}
            acao={<LinkAcao titulo="Trocar cliente" onPress={() => chooseClient(null)} />}
          />
        ) : (
          <ClientSearch
            fetcher={searchClients}
            onSelect={chooseClient}
            note={(c) => {
              if (addMode === 'pontual') return scheduleDate === day.date && busyToday(day.visits, c.id) ? 'Já está no roteiro de hoje deste promotor' : null
              const taken = routeDaysOf(c.id)
              return taken.length ? `Já está no roteiro fixo: ${WEEK_ORDER.filter((d) => taken.includes(d)).map((d) => weekdayShort[d]!.toLowerCase()).join(', ')}` : null
            }}
          />
        )}
        {client && addMode === 'pontual' ? (
          <>
            <Text style={styles.label}>Estrutura do atendimento</Text>
            {MODULE_ORDER.map((m) => (
              <CheckOption key={m} label={moduleLabels[m]} detail={moduleHelp[m]} checked={modules.includes(m)} onPress={() => toggleModule(m)} />
            ))}
            {modules.includes('ATIVIDADES') ? (
              <>
                <Field
                  label={onlyActivities(modules) ? 'Atividade para o promotor' : 'Atividade para o promotor (opcional)'}
                  value={activityTitle}
                  onChangeText={setActivityTitle}
                  placeholder="Ex.: Colocar as placas de preço da campanha"
                  hint="Obrigatória para o check-out e feita uma vez, só nesta visita."
                />
                <Segmented
                  options={[
                    { value: 'foto', label: 'Exige foto' },
                    { value: 'sem', label: 'Sem foto' },
                  ]}
                  value={activityPhoto ? 'foto' : 'sem'}
                  onChange={(v) => setActivityPhoto(v === 'foto')}
                />
              </>
            ) : null}
            <Field label="Recado para o promotor" value={note} onChangeText={setNote} multiline placeholder="Opcional: o que fazer neste cliente" />
            {!activityReady ? <Muted>Só com atividade extra, escreva a atividade que o promotor vai fazer.</Muted> : null}
            {error ? <Banner tone="danger" text={error} /> : null}
            <Button
              title={
                // Sem dia para escolher (o botão fica desativado): o título não pode tentar formatar uma data vazia
                !scheduleDate
                  ? 'Agendar visita pontual'
                  : scheduleDate === day.date
                    ? 'Incluir no roteiro de hoje'
                    : `Agendar para ${formatShortDay(scheduleDate, day.date).toLowerCase()}`
              }
              loading={busy}
              disabled={!scheduleDate || !activityReady}
              onPress={schedule}
            />
          </>
        ) : null}
        {client && addMode === 'recorrente' ? (
          <>
            <Text style={styles.label}>Estrutura do atendimento</Text>
            {MODULE_ORDER.map((m) => (
              <CheckOption key={m} label={moduleLabels[m]} detail={recurringModuleHelp[m]} checked={modules.includes(m)} onPress={() => toggleModule(m)} />
            ))}
            {onlyActivities(modules) ? (
              <Muted>Só com atividade extra, o cliente entra no dia apenas quando houver atividade cadastrada para ele.</Muted>
            ) : null}
            {selectedDays.length === 0 ? <Muted>Marque ao menos um dia da semana.</Muted> : null}
            {error ? <Banner tone="danger" text={error} /> : null}
            <Button
              title={
                selectedDays.length === 1
                  ? `Incluir no roteiro de ${weekdayName[selectedDays[0]!]}`
                  : selectedDays.length > 1
                    ? `Incluir no roteiro de ${selectedDays.length} dias`
                    : 'Incluir no roteiro'
              }
              loading={busy}
              disabled={!recurringReady}
              onPress={addToRoute}
            />
          </>
        ) : null}
      </Sheet>
    </Screen>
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
  dias: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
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
