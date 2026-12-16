import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import L from 'leaflet'
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { Circle, MapContainer, Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet'
import { api } from '../api'
import { cssVar } from '../css'
import {
  addDays,
  areaLabel,
  DEFAULT_MODULES,
  distanceModeLabel,
  fmtDate,
  fmtNumber,
  isDefaultStructure,
  MODULE_ORDER,
  moduleLabel,
  recurrenceLabel,
  structureLabel,
  today,
  visitStatusLabel,
  weekdayLabel,
} from '../format'
import {
  DAYS_INTERVAL,
  fallsOn,
  fmtShortDay,
  frequencyError,
  frequencyLabel,
  nextVisits,
  sameFrequency,
  upcomingWeekdays,
  WEEKLY,
  weekdayOf,
  weekOfMonthLabel,
  WEEKS_SKIPPED,
  withType,
} from '../routeFrequency'
import { Icon } from '../icons'
import { distanceMeters, pathMeters, suggestOrder } from '../routeOrder'
import type {
  Area,
  Client,
  DistanceMode,
  Frequency,
  FrequencyType,
  LocatedClient,
  Ref,
  RouteClient,
  RouteDay,
  RouteDayRules,
  RouteRulesContext,
  RouteSkip,
  ScheduledVisit,
  Task,
  TodayRouteUpdate,
  VisitModule,
} from '../types'
import { ClientPicker, Empty, ErrorBox, Field, Loading, Modal, PageHead, Switch, Tabs, useLookups } from '../ui'
import { TaskForm } from './Tasks'

const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]
const dayName = (d: number) => weekdayLabel[d]!.toLowerCase()
/** "da segunda", "do sábado" */
const ofDay = (d: number) => `${d === 0 || d === 6 ? 'do' : 'da'} ${dayName(d)}`
const listDays = (days: number[]) => new Intl.ListFormat('pt-BR').format(days.map(dayName))
type DayFrequencyMap = Partial<Record<number, Frequency>>
const fmtKm = (meters: number) => `${fmtNumber(meters / 1000, 1)} km`
const fmtMeters = (meters: number) => (meters < 1000 ? `${Math.round(meters)} m` : fmtKm(meters))
/** Abaixo disto o ponto não mudou de verdade (um clique no próprio marcador) */
const MIN_MOVE_METERS = 1
const sameRoute = (a: RouteClient[], b: RouteClient[]) =>
  a.length === b.length &&
  a.every(
    (c, i) =>
      c.id === b[i]!.id &&
      sameFrequency(c.frequency, b[i]!.frequency) &&
      c.modules.join() === b[i]!.modules.join() &&
      c.geofence === b[i]!.geofence &&
      c.routeOrder === b[i]!.routeOrder,
  )
/** "toda quarta", "todo sábado" */
const everyDay = (d: number) => `${d === 0 || d === 6 ? 'todo' : 'toda'} ${dayName(d)}`
/** Botões do dia sem nada gravado: tudo ligado (as regras valem) */
const ALL_ON: RouteDayRules = { geofence: true, routeOrder: true, autoLunch: true }
const sameRules = (a: RouteDayRules, b: RouteDayRules) => a.geofence === b.geofence && a.routeOrder === b.routeOrder && a.autoLunch === b.autoLunch
/** Cliente que entra num dia: cerca e ordem ligadas */
const RULES_ON = { geofence: true, routeOrder: true } as const
const onlyActivities = (modules: VisitModule[]) => modules.length === 1 && modules[0] === 'ATIVIDADES'
/** "qui 27/11 (hoje)" */
const fmtOnceDay = (date: string) => `${fmtShortDay(date)}${date === today() ? ' (hoje)' : ''}`
/** Visita pontual: os clientes marcados entram só numa data, fora do roteiro fixo. */
type OnceInput = { clients: LocatedClient[]; date: string; note?: string; activity?: { title: string; requiresPhoto: boolean } }

/** Zoom ao ajustar a geolocalização: nível de rua, para marcar a porta da loja e ver a cerca. */
const FOCUS_ZOOM = 17

/**
 * Enquadra os clientes do dia. Com `focus` (cliente com a geolocalização em ajuste), aproxima nele; ao terminar o
 * ajuste, volta a enquadrar o dia. Arrastar o ponto não reenquadra (a chave muda só com os clientes e o foco).
 */
function Fit({ clients, focus }: { clients: LocatedClient[]; focus: LocatedClient | null }) {
  const map = useMap()
  const key = `${clients.map((c) => c.id).join()}|${focus?.id ?? ''}`
  useEffect(() => {
    if (focus) map.setView([focus.latitude, focus.longitude], Math.max(map.getZoom(), FOCUS_ZOOM))
    else if (clients.length) map.fitBounds(L.latLngBounds(clients.map((c) => [c.latitude, c.longitude])), { padding: [30, 30], maxZoom: 15 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map])
  return null
}

/**
 * Distâncias entre os clientes do dia vindas da API: pelas ruas quando há servidor de rotas, senão em linha reta.
 * Só busca de novo quando muda o conjunto de clientes (reordenar não muda); enquanto isso, o par que falta vai em linha reta.
 */
function useDistances(list: LocatedClient[]) {
  const ids = [...new Set(list.map((c) => c.id))].sort()
  const query = useQuery({
    queryKey: ['route-distances', ids.join()],
    queryFn: () => api<{ clientIds: string[]; meters: number[][]; source: DistanceMode }>('/admin/route-distances', { method: 'POST', body: { clientIds: ids } }),
    enabled: ids.length > 1,
    staleTime: 10 * 60_000,
    placeholderData: keepPreviousData,
  })
  const index = new Map(query.data?.clientIds.map((id, i) => [id, i]))
  const dist = (a: LocatedClient, b: LocatedClient) => {
    const i = index.get(a.id)
    const j = index.get(b.id)
    return i != null && j != null ? query.data!.meters[i]![j]! : distanceMeters(a, b)
  }
  return { dist, source: query.data?.source ?? 'linha_reta', loading: query.isFetching }
}

/** Clique no mapa leva para lá o ponto do cliente em ajuste. */
function PickPoint({ onPick }: { onPick: (latitude: number, longitude: number) => void }) {
  useMapEvents({ click: (e) => onPick(e.latlng.lat, e.latlng.lng) })
  return null
}

/** Botão do balão do pino: fecha o balão e começa o ajuste da localização. */
function AdjustLocationButton({ onClick }: { onClick: () => void }) {
  const map = useMap()
  return (
    <button
      type="button"
      className="btn small"
      onClick={() => {
        map.closePopup()
        onClick()
      }}
    >
      Ajustar geolocalização
    </button>
  )
}

export function RoutesPage() {
  const lookups = useLookups()
  const [promotorId, setPromotorId] = useState('')
  useEffect(() => {
    if (!promotorId && lookups.data?.promotores[0]) setPromotorId(lookups.data.promotores[0].id)
  }, [lookups.data, promotorId])

  return (
    <div>
      <PageHead
        title="Roteiros"
        description="Clientes que cada promotor atende em cada dia da semana, na ordem de atendimento. Ao salvar, o roteiro de hoje do promotor também muda, mas só nos clientes ainda pendentes: os já atendidos, justificados ou em atendimento ficam como estão."
      />
      {lookups.isLoading && <Loading />}
      {lookups.data?.promotores.length === 0 && <Empty>Cadastre um usuário com perfil de promotor para montar o roteiro.</Empty>}
      {promotorId && <RouteEditor key={promotorId} promotorId={promotorId} onPromotorChange={setPromotorId} />}
    </div>
  )
}

function RouteEditor({ promotorId, onPromotorChange }: { promotorId: string; onPromotorChange: (id: string) => void }) {
  const qc = useQueryClient()
  const lookups = useLookups()
  const [weekday, setWeekday] = useState(1)
  const query = useQuery({
    queryKey: ['route', promotorId],
    queryFn: () =>
      api<{
        promotor: Ref & { areas: Area[] }
        weekdays: RouteDay[]
        skips: RouteSkip[]
        scheduled: ScheduledVisit[]
        scheduleDaysAhead: number
        rulesContext: RouteRulesContext
      }>(`/admin/routes/${promotorId}`),
  })
  /** Alterações ainda não salvas, por dia da semana; salvar grava todos os dias alterados de uma vez. */
  const [drafts, setDrafts] = useState<Partial<Record<number, RouteClient[]>>>({})
  /** Botões do dia (cerca, ordem, almoço) ainda não salvos; vão junto com o roteiro em "Salvar roteiro". */
  const [ruleDrafts, setRuleDrafts] = useState<Partial<Record<number, RouteDayRules>>>({})
  /** Clientes marcados para entrar no roteiro e a frequência escolhida em cada dia marcado. */
  const [adding, setAdding] = useState<{ clients: LocatedClient[]; days: DayFrequencyMap; modules: VisitModule[] } | null>(null)
  /** Cliente com a janela de tirar do roteiro aberta (só numa data, do dia da semana ou de todos os dias). */
  const [removing, setRemoving] = useState<RouteClient | null>(null)
  /** Cliente com a janela de mudar os dias da semana aberta. */
  const [editingDays, setEditingDays] = useState<RouteClient | null>(null)
  /** Cliente da lista do dia com a frequência e a estrutura abertas para edição. */
  const [editingFreq, setEditingFreq] = useState<string | null>(null)
  /** Atalho para cadastrar atividade extra para um cliente deste promotor. */
  const [newTaskFor, setNewTaskFor] = useState<Pick<Client, 'id' | 'name'> | null>(null)
  const [suggested, setSuggested] = useState<{ weekday: number; before: number; after: number } | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  /** Cliente com a localização em ajuste no mapa: o ponto novo só é gravado depois de confirmado. */
  const [adjusting, setAdjusting] = useState<{ client: RouteClient; latitude: number; longitude: number } | null>(null)
  const [confirmingLocation, setConfirmingLocation] = useState(false)
  const listRef = useRef<HTMLOListElement>(null)
  const focusAfterMove = useRef<string | null>(null)

  const savedOf = (d: number) => query.data?.weekdays.find((w) => w.weekday === d)?.clients ?? []
  const listOf = (d: number) => drafts[d] ?? savedOf(d)
  const list = listOf(weekday)
  const savedRulesOf = (d: number) => query.data?.weekdays.find((w) => w.weekday === d)?.rules ?? ALL_ON
  const rulesOf = (d: number) => ruleDrafts[d] ?? savedRulesOf(d)
  const distances = useDistances(list)
  const km = pathMeters(list, distances.dist)
  const dirtyDays = WEEK_ORDER.filter((d) => drafts[d] || ruleDrafts[d])
  const dirty = dirtyDays.length > 0
  const incomplete = dirtyDays.flatMap((d) => listOf(d).filter((c) => frequencyError(c.frequency)).map((c) => `${c.name} (${dayName(d)})`))
  const outsideCount = new Set(WEEK_ORDER.flatMap((d) => listOf(d).filter((c) => c.outsideArea).map((c) => c.id))).size
  const suggestion = suggested?.weekday === weekday && Math.abs(suggested.after - km) < 1 ? suggested : null
  // Botões do dia mostrado e o que as Regras do promotor dizem sobre eles
  const dayRules = rulesOf(weekday)
  const orderInRules = !!query.data?.rulesContext.orderWeekdays.includes(weekday)
  const autoLunchHour = query.data?.rulesContext.autoLunchHour ?? 0
  const dayOrderOn = dayRules.routeOrder && orderInRules
  // Ajuste só vale enquanto o cliente está no dia mostrado
  const adjust = adjusting && list.some((c) => c.id === adjusting.client.id) ? adjusting : null
  const moved = adjust ? distanceMeters(adjust.client, adjust) : 0
  // Raio da cerca deste promotor (exceção dele em Regras ou a regra geral)
  const radius = query.data?.rulesContext.geofenceRadiusMeters ?? 150
  const pointOf = (c: RouteClient): [number, number] => (adjust?.client.id === c.id ? [adjust.latitude, adjust.longitude] : [c.latitude, c.longitude])
  const stopAdjusting = () => {
    setAdjusting(null)
    setConfirmingLocation(false)
    saveLocation.reset()
  }
  /** Grava só a localização do cliente (a mesma alteração do cadastro em Clientes), separada do roteiro. */
  const saveLocation = useMutation({
    mutationFn: (p: { id: string; latitude: number; longitude: number }) =>
      api<Client>(`/admin/clients/${p.id}`, { method: 'PATCH', body: { latitude: p.latitude, longitude: p.longitude } }),
    onSuccess: (client) => {
      // O roteiro ainda não salvo guarda uma cópia do cliente: leva o ponto novo para ela também
      setDrafts((prev) => {
        const next: typeof prev = {}
        for (const [d, l] of Object.entries(prev)) {
          next[Number(d)] = l?.map((c) => (c.id === client.id ? { ...c, latitude: client.latitude!, longitude: client.longitude!, locationSource: client.locationSource } : c))
        }
        return next
      })
      setAdjusting(null)
      setConfirmingLocation(false)
      for (const key of ['route', 'route-distances', 'clients', 'client-search', 'map']) qc.invalidateQueries({ queryKey: [key] })
    },
  })

  /** Troca a lista de um ou mais dias; o dia que volta a ficar igual ao salvo deixa de contar como alteração. */
  const setDays = (changes: [number, RouteClient[]][]) =>
    setDrafts((prev) => {
      const next = { ...prev }
      for (const [d, clients] of changes) {
        if (sameRoute(clients, savedOf(d))) delete next[d]
        else next[d] = clients
      }
      return next
    })

  /** Liga ou desliga um botão do dia; voltando ao que está gravado, o dia deixa de contar como alteração. */
  const setDayRule = (d: number, change: Partial<RouteDayRules>) =>
    setRuleDrafts((prev) => {
      const next = { ...prev }
      const rules = { ...rulesOf(d), ...change }
      if (sameRules(rules, savedRulesOf(d))) delete next[d]
      else next[d] = rules
      return next
    })

  /** O que o último salvamento mudou no dia de hoje do promotor. */
  const [todayUpdate, setTodayUpdate] = useState<TodayRouteUpdate | null>(null)
  const save = useMutation({
    mutationFn: () =>
      api<{ today: TodayRouteUpdate | null }>(`/admin/routes/${promotorId}`, {
        method: 'PUT',
        body: {
          days: dirtyDays.map((d) => ({
            weekday: d,
            items: listOf(d).map((c) => ({ clientId: c.id, frequency: c.frequency, modules: c.modules, geofence: c.geofence, routeOrder: c.routeOrder })),
            rules: rulesOf(d),
          })),
        },
      }),
    onSuccess: async (data) => {
      await qc.invalidateQueries({ queryKey: ['route', promotorId] })
      setDrafts({})
      setRuleDrafts({})
      setTodayUpdate(data.today)
    },
  })

  /** Datas puladas (cliente fora do roteiro só naquele dia): gravam na hora, fora do rascunho. */
  const skips = query.data?.skips ?? []
  const skipDatesOf = (clientId: string) => new Set(skips.filter((s) => s.clientId === clientId).map((s) => s.date))
  const afterSkipChange = async (data: { today: TodayRouteUpdate | null }) => {
    await qc.invalidateQueries({ queryKey: ['route', promotorId] })
    if (data.today) setTodayUpdate(data.today)
  }
  const skip = useMutation({
    mutationFn: (input: { clientId: string; date: string }) =>
      api<{ today: TodayRouteUpdate | null }>(`/admin/routes/${promotorId}/skips`, { method: 'POST', body: input }),
    onSuccess: async (data) => {
      await afterSkipChange(data)
      setRemoving(null)
    },
  })
  const unskip = useMutation({
    mutationFn: (skipId: string) => api<{ today: TodayRouteUpdate | null }>(`/admin/routes/${promotorId}/skips/${skipId}`, { method: 'DELETE' }),
    onSuccess: afterSkipChange,
  })

  /** Visitas pontuais (cliente só numa data, fora do roteiro fixo): gravam na hora, fora do rascunho. */
  const scheduled = query.data?.scheduled ?? []
  const scheduleDates = Array.from({ length: (query.data?.scheduleDaysAhead ?? 30) + 1 }, (_, i) => addDays(today(), i))
  /** Pela regra da API: na data, o cliente já cai no roteiro gravado (e não foi tirado só dela) ou já tem visita pontual. */
  const onceConflicts = (date: string) => ({
    inRoute: new Set(
      WEEK_ORDER.flatMap((d) => savedOf(d).filter((c) => fallsOn(d, c.frequency, date) && !skipDatesOf(c.id).has(date)).map((c) => c.id)),
    ),
    scheduled: new Set(scheduled.filter((s) => s.date === date).map((s) => s.client.id)),
  })
  const [scheduledNotice, setScheduledNotice] = useState<{ date: string; names: string[] } | null>(null)
  const schedule = useMutation({
    mutationFn: async (input: OnceInput & { modules: VisitModule[] }) => {
      const done: LocatedClient[] = []
      const failed: { client: LocatedClient; message: string }[] = []
      // Um de cada vez: na data de hoje, cada um entra no fim da lista do promotor, na ordem em que foi marcado
      for (const client of input.clients) {
        try {
          await api(`/supervisor/promotores/${promotorId}/scheduled-visits`, {
            method: 'POST',
            body: { clientId: client.id, date: input.date, note: input.note, modules: input.modules, activity: input.activity },
          })
          done.push(client)
        } catch (e) {
          failed.push({ client, message: e instanceof Error ? e.message : String(e) })
        }
      }
      return { date: input.date, done, failed }
    },
    onSuccess: async (r) => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['route', promotorId] }), qc.invalidateQueries({ queryKey: ['tasks'] })])
      if (r.done.length > 0) {
        setScheduledNotice({ date: r.date, names: r.done.map((c) => c.name) })
        // Mostra o dia da semana da data, onde a visita pontual aparece
        setWeekday(weekdayOf(r.date))
        stopAdjusting()
      }
      // Quem não entrou continua marcado, com o motivo
      if (r.failed.length === 0) setAdding(null)
      else setAdding((a) => a && { ...a, clients: a.clients.filter((c) => r.failed.some((f) => f.client.id === c.id)) })
    },
  })
  const unschedule = useMutation({
    mutationFn: (id: string) => api(`/supervisor/scheduled-visits/${id}`, { method: 'DELETE' }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['route', promotorId] }), qc.invalidateQueries({ queryKey: ['tasks'] })]),
  })
  const removeScheduled = (s: ScheduledVisit) => {
    if (!confirm(`Tirar ${s.client.name} do dia ${fmtOnceDay(s.date)} do promotor?`)) return
    unschedule.mutate(s.id)
  }

  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  // Ao mover pelo teclado o item muda de lugar na lista; devolve o foco à alça dele.
  useEffect(() => {
    if (!focusAfterMove.current) return
    listRef.current?.querySelector<HTMLButtonElement>(`[data-handle="${focusAfterMove.current}"]`)?.focus()
    focusAfterMove.current = null
  })

  const changePromotor = (id: string) => {
    if (dirty && !confirm('Descartar as alterações não salvas deste promotor?')) return
    onPromotorChange(id)
  }
  const discard = () => {
    if (!confirm(`Descartar as alterações de ${listDays(dirtyDays)}?`)) return
    setDrafts({})
    setRuleDrafts({})
    save.reset()
  }

  const inDay = (d: number, clientId: string) => listOf(d).some((c) => c.id === clientId)
  /** Dias da semana em que o cliente está (com as alterações não salvas). */
  const daysOf = (clientId: string) => WEEK_ORDER.filter((d) => inDay(d, clientId))
  const frequenciesOf = (clientId: string): DayFrequencyMap =>
    Object.fromEntries(daysOf(clientId).map((d) => [d, listOf(d).find((c) => c.id === clientId)!.frequency]))
  /** Tira o cliente dos dias desmarcados, põe no fim dos marcados e troca a frequência dos que mudaram. */
  const applyDays = (client: RouteClient, next: DayFrequencyMap) => {
    setDays(
      WEEK_ORDER.flatMap((d): [number, RouteClient[]][] => {
        const day = listOf(d)
        const current = day.find((c) => c.id === client.id)
        const f = next[d]
        if (current && !f) return [[d, day.filter((c) => c.id !== client.id)]]
        if (!current && f) return [[d, [...day, { ...client, frequency: f, ...RULES_ON }]]]
        if (current && f && !sameFrequency(current.frequency, f)) return [[d, day.map((c) => (c.id === client.id ? { ...c, frequency: f } : c))]]
        return []
      }),
    )
    setEditingDays(null)
  }
  const removeFrom = (clientId: string, days: number[]) => {
    setDays(days.map((d) => [d, listOf(d).filter((c) => c.id !== clientId)]))
    setRemoving(null)
  }
  /** Seleção de vários clientes: cada clique na busca marca ou desmarca. O dia aberto já vem marcado como semanal. */
  const pick = (found: Client[]) => {
    // A busca já traz só clientes com localização; o filtro garante o tipo
    const picked = found.filter((c): c is LocatedClient => c.latitude != null && c.longitude != null)
    schedule.reset()
    setAdding((a) => {
      const current = a?.clients ?? []
      const has = (id: string) => current.some((c) => c.id === id)
      const clients = picked.every((p) => has(p.id))
        ? current.filter((c) => !picked.some((p) => p.id === c.id))
        : [...current, ...picked.filter((p) => !has(p.id))]
      if (clients.length === 0) return null
      if (a) return { ...a, clients }
      return { clients, days: clients.every((c) => inDay(weekday, c.id)) ? {} : { [weekday]: WEEKLY }, modules: DEFAULT_MODULES }
    })
  }
  const removeFromSelection = (clientId: string) =>
    setAdding((a) => (a && a.clients.length > 1 ? { ...a, clients: a.clients.filter((c) => c.id !== clientId) } : null))
  const toggleAddDay = (d: number) =>
    setAdding((a) => {
      if (!a) return a
      const { [d]: current, ...rest } = a.days
      return { ...a, days: current ? rest : { ...a.days, [d]: WEEKLY } }
    })
  const setAddFrequency = (d: number, f: Frequency) => setAdding((a) => a && { ...a, days: { ...a.days, [d]: f } })
  const setAddModules = (modules: VisitModule[]) => setAdding((a) => a && { ...a, modules })
  const confirmAdd = () => {
    if (!adding) return
    setDays(
      WEEK_ORDER.filter((d) => adding.days[d]).map((d) => [
        d,
        [...listOf(d), ...adding.clients.filter((c) => !inDay(d, c.id)).map((c) => ({ ...c, frequency: adding.days[d]!, modules: adding.modules, ...RULES_ON }))],
      ]),
    )
    setAdding(null)
  }
  const setFrequency = (clientId: string, f: Frequency) => setDays([[weekday, list.map((c) => (c.id === clientId ? { ...c, frequency: f } : c))]])
  const setModules = (clientId: string, modules: VisitModule[]) => setDays([[weekday, list.map((c) => (c.id === clientId ? { ...c, modules } : c))]])
  const setItemRule = (clientId: string, change: Partial<Pick<RouteClient, 'geofence' | 'routeOrder'>>) =>
    setDays([[weekday, list.map((c) => (c.id === clientId ? { ...c, ...change } : c))]])

  const move = (from: number, to: number) => {
    const next = [...list]
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item!)
    setDays([[weekday, next]])
  }
  /** Arrastando: o cliente troca de lugar quando o cursor passa do meio da linha vizinha. */
  const dragOver = (e: DragEvent<HTMLLIElement>, i: number) => {
    if (!dragId) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const from = list.findIndex((c) => c.id === dragId)
    if (from === i) return
    const box = e.currentTarget.getBoundingClientRect()
    const below = e.clientY > box.top + box.height / 2
    if ((from < i && below) || (from > i && !below)) move(from, i)
  }
  const handleKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const to = ({ ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: list.length - 1 } as Record<string, number | undefined>)[e.key]
    if (to === undefined) return
    e.preventDefault()
    if (to < 0 || to >= list.length || to === i) return
    focusAfterMove.current = list[i]!.id
    move(i, to)
  }
  const suggest = () => {
    const next = suggestOrder(list, distances.dist)
    const after = pathMeters(next, distances.dist)
    // Empate ou ganho desprezível: mantém a ordem atual em vez de embaralhar à toa.
    if (after < km - 1) setDays([[weekday, next]])
    setSuggested({ weekday, before: km, after: Math.min(after, km) })
  }

  return (
    <>
      <div className="toolbar">
        <Field label="Promotor">
          <select className="input" value={promotorId} onChange={(e) => changePromotor(e.target.value)}>
            {lookups.data?.promotores.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        {query.data && (
          <Field label="Adicionar clientes" className="grow">
            <ClientPicker
              onPick={(c) => pick([c])}
              onPickMany={pick}
              selectedIds={adding?.clients.map((c) => c.id) ?? []}
              forPromotorId={promotorId}
              placeholder="Buscar e marcar clientes das cidades do promotor"
            />
          </Field>
        )}
      </div>
      {query.data && (
        <p className="small muted" style={{ margin: 'calc(var(--esp-1) * -1) 0 var(--esp-3)' }}>
          {query.data.promotor.areas.length > 0 ? (
            <>
              Cidades do promotor: {query.data.promotor.areas.map(areaLabel).join(', ')}. Só aparecem clientes dessas cidades e com localização cadastrada.
            </>
          ) : (
            <span style={{ color: 'var(--nao-feito)' }}>Este promotor não tem cidades cadastradas: inclua as cidades dele em Usuários para montar o roteiro.</span>
          )}
        </p>
      )}
      {outsideCount > 0 && (
        <div className="alert">
          {outsideCount === 1 ? '1 cliente do roteiro fica' : `${outsideCount} clientes do roteiro ficam`} fora das cidades do promotor (marcados em vermelho). Tire-os do
          roteiro ou inclua a cidade no cadastro do promotor; enquanto isso, o dia com eles não pode ser salvo.
        </div>
      )}
      {todayUpdate && <TodayUpdateNotice update={todayUpdate} onClose={() => setTodayUpdate(null)} />}
      {scheduledNotice && <ScheduledNotice notice={scheduledNotice} onClose={() => setScheduledNotice(null)} />}

      {adding && (
        <AddClients
          clients={adding.clients}
          days={adding.days}
          modules={adding.modules}
          onModules={setAddModules}
          alreadyIn={(d) => adding.clients.filter((c) => inDay(d, c.id)).length}
          onRemoveClient={removeFromSelection}
          onToggleDay={toggleAddDay}
          onFrequency={setAddFrequency}
          onCancel={() => {
            setAdding(null)
            schedule.reset()
          }}
          onConfirm={confirmAdd}
          weekday={weekday}
          onceDates={scheduleDates}
          onceConflicts={onceConflicts}
          scheduling={schedule.isPending}
          scheduleFailures={schedule.data?.failed ?? []}
          onSchedule={(input) => schedule.mutate({ ...input, modules: adding.modules })}
        />
      )}

      {query.isLoading && <Loading />}
      <ErrorBox error={query.error} />
      {query.data && (
        <>
          {scheduled.length > 0 && (
            <div className="skip-list small once-summary">
              <span className="muted">Visitas pontuais agendadas:</span>
              {[...new Set(scheduled.map((s) => s.date))].map((date) => {
                const n = scheduled.filter((s) => s.date === date).length
                return (
                  <button
                    key={date}
                    type="button"
                    className="freq-chip custom"
                    title={`Ver ${ofDay(weekdayOf(date))}, onde aparece a visita pontual`}
                    onClick={() => {
                      setWeekday(weekdayOf(date))
                      stopAdjusting()
                    }}
                  >
                    {fmtOnceDay(date)} · {n === 1 ? '1 cliente' : `${n} clientes`}
                  </button>
                )
              })}
            </div>
          )}
          <Tabs
            value={String(weekday)}
            onChange={(v) => {
              setWeekday(Number(v))
              stopAdjusting()
            }}
            options={WEEK_ORDER.map((d) => ({ value: String(d), label: `${weekdayLabel[d]} (${listOf(d).length})${drafts[d] ? ' •' : ''}` }))}
          />
          <div className="cols-2">
            <section className="panel">
              <div className="panel-head">
                <div>
                  <h2>
                    {weekdayLabel[weekday]}: {list.length} clientes
                  </h2>
                  {list.length > 1 && (
                    <div className="small muted">
                      Deslocamento estimado: {fmtKm(km)} {distances.loading ? '…' : distanceModeLabel[distances.source]}
                    </div>
                  )}
                </div>
                <button
                  className="btn"
                  disabled={list.length < 3 || distances.loading}
                  title={list.length < 3 ? 'A sugestão precisa de pelo menos 3 clientes no dia.' : `Reordena os clientes pelo menor deslocamento ${distanceModeLabel[distances.source]}.`}
                  onClick={suggest}
                >
                  Usar sugestão de ordenação
                </button>
              </div>
              <div className="panel-body stack">
                <ErrorBox error={unskip.error} />
                {suggestion && (
                  <div className="alert ok">
                    {suggestion.before - suggestion.after < 1
                      ? 'A ordem atual já é a de menor deslocamento.'
                      : `Ordem sugerida aplicada: ${fmtKm(suggestion.before)} → ${fmtKm(suggestion.after)} (${fmtKm(suggestion.before - suggestion.after)} a menos). Ajuste se precisar e salve.`}
                  </div>
                )}
                {(list.length > 0 || !sameRules(dayRules, ALL_ON)) && (
                  <div className="route-rules" role="group" aria-label={`Cerca eletrônica, ordem e almoço: ${everyDay(weekday)}`}>
                    <h3>Cerca eletrônica, ordem e almoço: {everyDay(weekday)}</h3>
                    <DayRule
                      icon="location-outline"
                      name="Cerca eletrônica"
                      checked={dayRules.geofence}
                      onChange={(v) => setDayRule(weekday, { geofence: v })}
                      help={
                        dayRules.geofence
                          ? `O promotor só faz o check-in e o check-out a até ${radius} m do cliente.`
                          : 'Check-in e check-out de qualquer lugar, em todos os clientes do dia.'
                      }
                    />
                    <DayRule
                      icon="list-outline"
                      name="Ordem de atendimento"
                      checked={dayOrderOn}
                      disabled={!orderInRules}
                      onChange={(v) => setDayRule(weekday, { routeOrder: v })}
                      help={
                        !orderInRules
                          ? 'Desligada em Regras neste dia da semana: o promotor atende na sequência que preferir.'
                          : dayOrderOn
                            ? 'O promotor atende os clientes na ordem desta lista.'
                            : 'O promotor atende os clientes na sequência que preferir.'
                      }
                    />
                    <DayRule
                      icon="restaurant-outline"
                      name="Almoço automático"
                      checked={dayRules.autoLunch && autoLunchHour > 0}
                      disabled={autoLunchHour <= 0}
                      onChange={(v) => setDayRule(weekday, { autoLunch: v })}
                      help={
                        autoLunchHour <= 0
                          ? 'Sem almoço automático em Regras.'
                          : dayRules.autoLunch
                            ? `Depois das ${autoLunchHour}h, o almoço começa sozinho no check-out de quem ainda não fez a pausa.`
                            : 'O almoço não começa sozinho: o promotor inicia a pausa.'
                      }
                    />
                  </div>
                )}
                {list.length === 0 ? (
                  <Empty>Nenhum cliente fixo neste dia. Use “Adicionar clientes”, acima, para incluir toda semana ou só em uma data.</Empty>
                ) : (
                  <div>
                    <p className="small muted" style={{ margin: '0 0 var(--esp-2)' }}>
                      Arraste os clientes para cima ou para baixo para mudar a ordem de atendimento.
                    </p>
                    <ol className="route-list sortable" ref={listRef}>
                      {list.map((c, i) => {
                        const skipped = skipDatesOf(c.id)
                        // Datas puladas que aparecem neste dia: as que caem nele ou, no "de X em X dias", todas
                        const skipsHere = skips.filter((s) => s.clientId === c.id && (c.frequency.type === 'DIAS' || weekdayOf(s.date) === weekday))
                        const next = c.frequency.type !== 'SEMANAL' && !frequencyError(c.frequency) ? nextVisits(weekday, c.frequency, skipped.size + 1).find((d) => !skipped.has(d)) : undefined
                        return (
                          <li
                            key={c.id}
                            draggable={editingFreq !== c.id}
                            className={dragId === c.id ? 'dragging' : undefined}
                            onDragStart={(e) => {
                              setDragId(c.id)
                              e.dataTransfer.effectAllowed = 'move'
                              e.dataTransfer.setData('text/plain', c.name)
                            }}
                            onDragOver={(e) => dragOver(e, i)}
                            onDrop={(e) => e.preventDefault()}
                            onDragEnd={() => setDragId(null)}
                          >
                            <button
                              type="button"
                              className="drag-handle"
                              data-handle={c.id}
                              aria-label={`${c.name}, posição ${i + 1} de ${list.length}. Arraste ou use as setas para mudar a posição.`}
                              onKeyDown={(e) => handleKey(e, i)}
                            >
                              <svg width="10" height="16" viewBox="0 0 10 16" aria-hidden="true">
                                {[2, 8].flatMap((x) => [3, 8, 13].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" fill="currentColor" />))}
                              </svg>
                            </button>
                            <span className="route-num">{i + 1}</span>
                            <span>
                              {c.name}
                              <div className="small muted">{[c.city, c.state].filter(Boolean).join(' - ')}</div>
                              {c.outsideArea && <div className="small" style={{ color: 'var(--nao-feito)' }}>Fora das cidades do promotor</div>}
                              {!c.active && <div className="small muted">{c.erpId != null ? 'Inativo no ERP' : 'Cliente inativo'}</div>}
                              <button
                                type="button"
                                className={`freq-chip${c.frequency.type === 'SEMANAL' && isDefaultStructure(c.modules) ? '' : ' custom'}${frequencyError(c.frequency) ? ' bad' : ''}`}
                                aria-expanded={editingFreq === c.id}
                                title="Alterar a frequência e a estrutura do atendimento"
                                onClick={() => setEditingFreq(editingFreq === c.id ? null : c.id)}
                              >
                                {frequencyLabel(weekday, c.frequency)}
                                {next && ` · próxima ${fmtShortDay(next)}`}
                                {!isDefaultStructure(c.modules) && ` · ${structureLabel(c.modules)}`}
                              </button>
                              {skipsHere.length > 0 && (
                                <div className="skip-list small">
                                  <span className="muted">Não vai em:</span>
                                  {skipsHere.map((s) => (
                                    <span key={s.id} className="skip-chip">
                                      {fmtShortDay(s.date)}
                                      {s.date === today() && ' (hoje)'}
                                      <button
                                        type="button"
                                        title="Desfazer: o cliente volta ao roteiro nesta data"
                                        aria-label={`Desfazer: ${c.name} volta ao roteiro em ${fmtShortDay(s.date)}`}
                                        disabled={unskip.isPending}
                                        onClick={() => unskip.mutate(s.id)}
                                      >
                                        ✕
                                      </button>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </span>
                            <span className="item-rules">
                              <span>
                                <Icon name="location-outline" />
                                Cerca
                              </span>
                              <Switch
                                small
                                checked={c.geofence && dayRules.geofence && !c.geofenceExempt}
                                disabled={!dayRules.geofence || c.geofenceExempt}
                                onChange={(v) => setItemRule(c.id, { geofence: v })}
                                label={`Cerca eletrônica em ${c.name}`}
                                title={
                                  c.geofenceExempt
                                    ? 'Cliente dispensado da cerca no cadastro (Clientes): a cerca não vale em nenhum dia.'
                                    : !dayRules.geofence
                                      ? 'Cerca desligada no dia inteiro.'
                                      : c.geofence
                                        ? `Check-in e check-out a até ${radius} m do cliente.`
                                        : 'Check-in e check-out de qualquer lugar neste cliente.'
                                }
                              />
                              <span>
                                <Icon name="list-outline" />
                                Ordem
                              </span>
                              <Switch
                                small
                                checked={c.routeOrder && dayOrderOn}
                                disabled={!dayOrderOn}
                                onChange={(v) => setItemRule(c.id, { routeOrder: v })}
                                label={`Ordem de atendimento em ${c.name}`}
                                title={
                                  !dayOrderOn
                                    ? 'Ordem desligada no dia inteiro.'
                                    : c.routeOrder
                                      ? 'Atendido na ordem desta lista.'
                                      : 'Atendido a qualquer momento, sem travar os demais.'
                                }
                              />
                            </span>
                            <button className="btn icon danger" aria-label={`Tirar ${c.name} do roteiro`} title="Tirar do roteiro" onClick={() => setRemoving(c)}>
                              ✕
                            </button>
                            {editingFreq === c.id && (
                              <div className="freq-edit">
                                <div className="freq-edit-section">
                                  <h4>Dias da semana</h4>
                                  <div className="skip-list">
                                    <span>{listDays(daysOf(c.id))}</span>
                                    <button type="button" className="btn small" onClick={() => setEditingDays(c)}>
                                      Mudar dias
                                    </button>
                                  </div>
                                </div>
                                <div className="freq-edit-section">
                                  <h4>Frequência</h4>
                                  <FrequencyPicker weekday={weekday} value={c.frequency} onChange={(f) => setFrequency(c.id, f)} name={`edit-${c.id}`} />
                                </div>
                                <div className="freq-edit-section">
                                  <h4>Estrutura do atendimento</h4>
                                  <StructurePicker value={c.modules} onChange={(m) => setModules(c.id, m)} />
                                </div>
                                {c.modules.includes('ATIVIDADES') && (
                                  <div className="freq-edit-section">
                                    <h4>Atividades extras deste cliente</h4>
                                    <ClientTasks clientId={c.id} promotorId={promotorId} onNew={() => setNewTaskFor(c)} />
                                  </div>
                                )}
                                <div className="btn-row">
                                  <button type="button" className="btn small" onClick={() => setEditingFreq(null)}>
                                    Fechar
                                  </button>
                                </div>
                              </div>
                            )}
                          </li>
                        )
                      })}
                    </ol>
                  </div>
                )}
                <OnceList
                  items={scheduled.filter((s) => weekdayOf(s.date) === weekday)}
                  removing={unschedule.isPending}
                  error={unschedule.error}
                  onRemove={removeScheduled}
                />
              </div>
            </section>
            <section className="panel route-map" style={{ height: 460, overflow: 'hidden' }}>
              {adjust ? (
                <div className="map-overlay map-adjust" role="region" aria-label={`Ajustar geolocalização de ${adjust.client.name}`}>
                  <strong>Ajustar geolocalização: {adjust.client.name}</strong>
                  <span className="muted">Arraste o pino ou clique no mapa na porta da loja. O círculo é a cerca do check-in ({radius} m).</span>
                  {moved >= MIN_MOVE_METERS && <span>Novo ponto a {fmtMeters(moved)} do atual (o círculo tracejado).</span>}
                  <div className="btn-row">
                    <button type="button" className="btn small" onClick={stopAdjusting}>
                      Cancelar
                    </button>
                    <button type="button" className="btn small primary" disabled={moved < MIN_MOVE_METERS} onClick={() => setConfirmingLocation(true)}>
                      Salvar localização
                    </button>
                  </div>
                </div>
              ) : (
                list.length > 0 && (
                  <div className="map-overlay map-hint">
                    <span className="muted">Clique num pino para ajustar a geolocalização.</span>
                  </div>
                )
              )}
              <MapContainer center={[-12.97, -38.48]} zoom={12} style={{ height: '100%' }}>
                <TileLayer attribution="&copy; OpenStreetMap" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
                <Fit clients={list} focus={adjust?.client ?? null} />
                {list.length > 1 && <Polyline positions={list.map(pointOf)} pathOptions={{ color: cssVar('--marinho'), weight: 2, opacity: 0.5 }} />}
                {adjust && (
                  <>
                    <PickPoint onPick={(latitude, longitude) => setAdjusting({ ...adjust, latitude, longitude })} />
                    <Circle
                      center={[adjust.latitude, adjust.longitude]}
                      radius={radius}
                      pathOptions={{ color: cssVar('--marinho'), weight: 1, fillColor: cssVar('--marinho'), fillOpacity: 0.12 }}
                    />
                    {moved >= MIN_MOVE_METERS && (
                      <Marker
                        position={[adjust.client.latitude, adjust.client.longitude]}
                        interactive={false}
                        icon={L.divIcon({ className: '', html: '<div class="pin antigo"></div>', iconSize: [26, 26], iconAnchor: [13, 13] })}
                      />
                    )}
                  </>
                )}
                {list.map((c, i) => {
                  const moving = adjust?.client.id === c.id
                  return (
                    <Marker
                      key={c.id}
                      position={pointOf(c)}
                      draggable={moving}
                      zIndexOffset={moving ? 1000 : 0}
                      icon={L.divIcon({ className: '', html: `<div class="pin ${moving ? 'marinho' : 'EM_ATENDIMENTO'}">${i + 1}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] })}
                      title={c.name}
                      eventHandlers={
                        moving
                          ? {
                              dragend: (e) => {
                                const p = (e.target as L.Marker).getLatLng()
                                setAdjusting({ ...adjust!, latitude: p.lat, longitude: p.lng })
                              },
                            }
                          : {}
                      }
                    >
                      {!adjust && (
                        <Popup>
                          <div className="stack" style={{ gap: 'var(--esp-2)' }}>
                            <span>
                              <strong>
                                {i + 1}. {c.name}
                              </strong>
                              <br />
                              {[c.city, c.state].filter(Boolean).join(' - ')}
                            </span>
                            <AdjustLocationButton onClick={() => setAdjusting({ client: c, latitude: c.latitude, longitude: c.longitude })} />
                          </div>
                        </Popup>
                      )}
                    </Marker>
                  )
                })}
              </MapContainer>
            </section>
          </div>
        </>
      )}

      {newTaskFor && <TaskForm task={null} preset={{ client: newTaskFor, promotorId }} onClose={() => setNewTaskFor(null)} />}

      {removing && (
        <RemoveClientModal
          client={removing}
          weekday={weekday}
          days={daysOf(removing.id)}
          saved={savedOf(weekday).find((c) => c.id === removing.id)}
          skipped={skipDatesOf(removing.id)}
          skipping={skip.isPending}
          error={skip.error}
          onSkip={(date) => skip.mutate({ clientId: removing.id, date })}
          onRemoveDay={() => removeFrom(removing.id, [weekday])}
          onRemoveAll={() => removeFrom(removing.id, daysOf(removing.id))}
          onChangeDays={() => {
            setEditingDays(removing)
            setRemoving(null)
            skip.reset()
          }}
          onClose={() => {
            setRemoving(null)
            skip.reset()
          }}
        />
      )}
      {confirmingLocation && adjust && (
        <ConfirmLocationModal
          client={adjust.client}
          point={adjust}
          moved={moved}
          radius={radius}
          routeDirty={dirty}
          saving={saveLocation.isPending}
          error={saveLocation.error}
          onConfirm={() => saveLocation.mutate({ id: adjust.client.id, latitude: adjust.latitude, longitude: adjust.longitude })}
          onBack={() => {
            setConfirmingLocation(false)
            saveLocation.reset()
          }}
        />
      )}
      {editingDays && (
        <ClientDaysModal client={editingDays} initial={frequenciesOf(editingDays.id)} onApply={(days) => applyDays(editingDays, days)} onClose={() => setEditingDays(null)} />
      )}

      {dirty && (
        <div className="savebar" role="region" aria-label="Alterações não salvas">
          <span>Alterações não salvas em {listDays(dirtyDays)}.</span>
          <div className="btn-row">
            <button className="btn" disabled={save.isPending} onClick={discard}>
              Descartar
            </button>
            <button className="btn accent" disabled={save.isPending || incomplete.length > 0} onClick={() => save.mutate()}>
              {save.isPending ? 'Salvando…' : 'Salvar roteiro'}
            </button>
          </div>
          {incomplete.length > 0 && (
            <div className="savebar-error small">Complete a frequência de {new Intl.ListFormat('pt-BR').format(incomplete)} para salvar.</div>
          )}
          {save.error && (
            <div className="savebar-error">
              <ErrorBox error={save.error} />
            </div>
          )}
        </div>
      )}
    </>
  )
}

/** Um botão do dia da semana (cerca, ordem ou almoço): nome com ícone, o botão e o que ele faz no estado atual. */
function DayRule({
  icon,
  name,
  checked,
  disabled,
  onChange,
  help,
}: {
  icon: 'location-outline' | 'list-outline' | 'restaurant-outline'
  name: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
  help: string
}) {
  return (
    <div className="route-rule">
      <span className="route-rule-name">
        <Icon name={icon} />
        {name}
      </span>
      <Switch checked={checked} disabled={disabled} onChange={onChange} label={name} title={help} />
      <span className="route-rule-help">{help}</span>
    </div>
  )
}

/** Confirmação da localização ajustada no mapa do roteiro, com o que muda ao gravar. */
function ConfirmLocationModal({
  client,
  point,
  moved,
  radius,
  routeDirty,
  saving,
  error,
  onConfirm,
  onBack,
}: {
  client: RouteClient
  point: { latitude: number; longitude: number }
  moved: number
  radius: number
  routeDirty: boolean
  saving: boolean
  error: unknown
  onConfirm: () => void
  onBack: () => void
}) {
  const fromErp = client.erpId != null && client.locationSource !== 'PAINEL'
  return (
    <Modal
      title="Confirmar nova localização"
      onClose={onBack}
      footer={
        <>
          <button className="btn" disabled={saving} onClick={onBack}>
            Voltar ao mapa
          </button>
          <button className="btn primary" disabled={saving} onClick={onConfirm}>
            {saving ? 'Salvando…' : 'Confirmar localização'}
          </button>
        </>
      }
    >
      <div className="stack">
        <span>
          <strong>{client.name}</strong> passa para{' '}
          <span className="num">
            {point.latitude.toFixed(6)}, {point.longitude.toFixed(6)}
          </span>
          , a {fmtMeters(moved)} de onde estava.
        </span>
        <span>
          A cerca do check-in ({radius} m) passa a valer no ponto novo na hora, também nos atendimentos de hoje e para todos os promotores que atendem este
          cliente.
        </span>
        {fromErp && (
          <span>A localização deste cliente veio do ERP. Corrigida aqui, passa a valer a sua, e a sincronização com o ERP não a muda mais.</span>
        )}
        {routeDirty && <span className="muted">A localização é gravada sozinha: as alterações do roteiro continuam esperando “Salvar roteiro”.</span>}
        <ErrorBox error={error} />
      </div>
    </Modal>
  )
}

/** O que salvar o roteiro mudou no dia de hoje do promotor. */
function TodayUpdateNotice({ update, onClose }: { update: TodayRouteUpdate; onClose: () => void }) {
  const names = (list: Ref[]) => new Intl.ListFormat('pt-BR').format(list.map((c) => c.name))
  const changed = update.added.length + update.removed.length + update.changed.length + update.rules.length > 0 || update.reordered || update.dayRules
  if (!update.closed && !changed && update.kept.length === 0) return null
  return (
    <div className="alert ok" role="status" style={{ marginBottom: 'var(--esp-4)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 'var(--esp-3)' }}>
        <strong>
          {update.closed
            ? `O promotor já encerrou o roteiro de hoje (${fmtDate(update.date)}): as mudanças valem a partir do próximo dia.`
            : changed
              ? `Roteiro de hoje (${fmtDate(update.date)}) atualizado no app do promotor.`
              : `O roteiro de hoje (${fmtDate(update.date)}) do promotor não mudou.`}
        </strong>
        <button className="btn small" onClick={onClose}>
          Fechar
        </button>
      </div>
      {!update.closed && (
        <>
          <ul style={{ margin: 'var(--esp-2) 0', paddingLeft: 'var(--esp-5)' }}>
            {update.added.length > 0 && <li>Incluídos: {names(update.added)}.</li>}
            {update.removed.length > 0 && <li>Retirados: {names(update.removed)}.</li>}
            {update.changed.length > 0 && <li>Nova estrutura de atendimento: {names(update.changed)}.</li>}
            {update.reordered && <li>Os clientes pendentes seguem a nova ordem.</li>}
            {update.dayRules && <li>Cerca eletrônica, ordem e almoço automático do dia atualizados.</li>}
            {update.rules.length > 0 && <li>Cerca ou ordem mudada: {names(update.rules)}.</li>}
            {update.kept.length > 0 && (
              <li>
                Continuam no dia como estão (já atendidos, justificados, em atendimento ou visita pontual): {names(update.kept)}.
              </li>
            )}
          </ul>
          {changed && <div className="small">O promotor vê a mudança ao atualizar a tela do app ou ao voltar para ele.</div>}
        </>
      )}
    </div>
  )
}

const FREQUENCY_OPTIONS: { value: FrequencyType | 'PERSONALIZADO'; label: string }[] = [
  { value: 'SEMANAL', label: 'Semanal' },
  { value: 'QUINZENAL', label: 'Quinzenal' },
  { value: 'MENSAL', label: 'Mensal' },
  { value: 'PERSONALIZADO', label: 'Personalizado' },
]

/** Frequência de um cliente num dia da semana: semanal, quinzenal, mensal ou personalizada (de X em X dias ou pulando X semanas). */
function FrequencyPicker({ weekday, value, onChange, name }: { weekday: number; value: Frequency; onChange: (f: Frequency) => void; name: string }) {
  const custom = value.type === 'DIAS' || value.type === 'SEMANAS'
  const error = frequencyError(value)
  const starts = upcomingWeekdays(weekday)
  if (value.startDate && !starts.includes(value.startDate)) starts.unshift(value.startDate)
  const setInterval = (raw: string) => onChange({ ...value, interval: raw === '' ? null : Math.trunc(Number(raw)) })
  return (
    <div className="freq">
      <div className="segmented small" role="group" aria-label={`Frequência em ${dayName(weekday)}`}>
        {FREQUENCY_OPTIONS.map((o) => {
          const on = o.value === 'PERSONALIZADO' ? custom : value.type === o.value
          return (
            <button
              key={o.value}
              type="button"
              className={on ? 'on' : ''}
              aria-pressed={on}
              onClick={() => onChange(withType(weekday, value, o.value === 'PERSONALIZADO' ? (custom ? value.type : 'SEMANAS') : o.value))}
            >
              {o.label}
            </button>
          )
        })}
      </div>
      {custom && (
        <div className="freq-custom" role="radiogroup" aria-label="Frequência personalizada">
          <label>
            <input type="radio" name={name} checked={value.type === 'DIAS'} onChange={() => onChange(withType(weekday, value, 'DIAS'))} />
            De
            <input
              type="number"
              className="input num"
              aria-label="Intervalo em dias"
              min={DAYS_INTERVAL.min}
              max={DAYS_INTERVAL.max}
              disabled={value.type !== 'DIAS'}
              value={value.type === 'DIAS' ? (value.interval ?? '') : ''}
              onChange={(e) => setInterval(e.target.value)}
            />
            em {value.type === 'DIAS' && value.interval ? value.interval : 'X'} dias
          </label>
          <label>
            <input type="radio" name={name} checked={value.type === 'SEMANAS'} onChange={() => onChange(withType(weekday, value, 'SEMANAS'))} />
            Pulando
            <input
              type="number"
              className="input num"
              aria-label="Semanas puladas"
              min={WEEKS_SKIPPED.min}
              max={WEEKS_SKIPPED.max}
              disabled={value.type !== 'SEMANAS'}
              value={value.type === 'SEMANAS' ? (value.interval ?? '') : ''}
              onChange={(e) => setInterval(e.target.value)}
            />
            {value.type === 'SEMANAS' && value.interval === 1 ? 'semana' : 'semanas'}
          </label>
        </div>
      )}
      {value.type !== 'SEMANAL' && (
        <label className="freq-start">
          Primeira visita
          <select className="input" value={value.startDate ?? ''} onChange={(e) => onChange({ ...value, startDate: e.target.value })}>
            {starts.map((d) => (
              <option key={d} value={d}>
                {fmtShortDay(d)}
                {value.type === 'MENSAL' ? ` (${weekOfMonthLabel(weekday, d)})` : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      {error ? (
        <div className="small freq-error">Falta completar: {error}.</div>
      ) : (
        value.type !== 'SEMANAL' && (
          <div className="small muted">
            Próximas visitas: {nextVisits(weekday, value).map(fmtShortDay).join(', ')}
            {value.type === 'DIAS' &&
              value.interval! % 7 !== 0 &&
              '. Quando cair em outro dia da semana, o cliente entra no fim da ordem daquele dia; quando cair no domingo, passa para a segunda.'}
          </div>
        )
      )}
    </div>
  )
}

type AddMode = 'semana' | 'data'

/**
 * Clientes marcados na busca e onde entram: nos dias da semana do roteiro fixo, cada dia com a frequência (semanal já
 * vem escolhida), ou só em uma data, como visita pontual, que grava na hora, sem esperar o “Salvar roteiro”.
 */
function AddClients({
  clients,
  days,
  modules,
  onModules,
  alreadyIn,
  onRemoveClient,
  onToggleDay,
  onFrequency,
  onCancel,
  onConfirm,
  weekday,
  onceDates,
  onceConflicts,
  scheduling,
  scheduleFailures,
  onSchedule,
}: {
  clients: LocatedClient[]
  days: DayFrequencyMap
  modules: VisitModule[]
  onModules: (modules: VisitModule[]) => void
  alreadyIn: (d: number) => number
  onRemoveClient: (clientId: string) => void
  onToggleDay: (d: number) => void
  onFrequency: (d: number, f: Frequency) => void
  onCancel: () => void
  onConfirm: () => void
  /** Dia da semana aberto: a data sugerida para a visita pontual é a próxima dele */
  weekday: number
  /** Datas aceitas para a visita pontual: de hoje até o limite da API */
  onceDates: string[]
  onceConflicts: (date: string) => { inRoute: Set<string>; scheduled: Set<string> }
  scheduling: boolean
  /** Clientes que a API recusou na última gravação da visita pontual, com o motivo */
  scheduleFailures: { client: LocatedClient; message: string }[]
  onSchedule: (input: OnceInput) => void
}) {
  const [mode, setMode] = useState<AddMode>('semana')
  const [date, setDate] = useState(() => onceDates.find((d) => weekdayOf(d) === weekday) ?? onceDates[0] ?? '')
  const [note, setNote] = useState('')
  const [activityTitle, setActivityTitle] = useState('')
  const [activityPhoto, setActivityPhoto] = useState(true)
  const n = clients.length
  const once = mode === 'data'
  const selected = WEEK_ORDER.filter((d) => days[d])
  const incomplete = selected.some((d) => frequencyError(days[d]!))

  const conflicts = onceConflicts(date)
  const inRoute = clients.filter((c) => conflicts.inRoute.has(c.id))
  const alreadyScheduled = clients.filter((c) => conflicts.scheduled.has(c.id))
  const eligible = clients.filter((c) => !conflicts.inRoute.has(c.id) && !conflicts.scheduled.has(c.id))
  const withActivity = modules.includes('ATIVIDADES')
  const title = activityTitle.trim()
  // Só com atividade extra, a visita precisa de uma: sem ela o promotor iria ao cliente sem nada para fazer
  const activityError =
    withActivity && onlyActivities(modules) && !title
      ? 'Só com atividade extra, escreva a atividade que o promotor vai fazer.'
      : withActivity && title && title.length < 3
        ? 'Descreva a atividade com pelo menos 3 caracteres.'
        : null
  const failures = scheduleFailures.filter((f) => clients.some((c) => c.id === f.client.id))
  const names = (list: Client[]) => new Intl.ListFormat('pt-BR').format(list.map((c) => c.name))
  const submitOnce = () =>
    onSchedule({
      clients: eligible,
      date,
      note: note.trim() || undefined,
      activity: withActivity && title ? { title, requiresPhoto: activityPhoto } : undefined,
    })
  const onceLabel = () => {
    const who = eligible.length > 1 ? `${eligible.length} clientes ` : ''
    return date === today() ? `Incluir ${who}hoje` : `Agendar ${who}para ${fmtShortDay(date)}`
  }

  return (
    <section className="panel add-client" aria-label="Adicionar clientes ao roteiro">
      <div className="add-client-who">
        <strong>{n === 1 ? '1 cliente selecionado' : `${n} clientes selecionados`}</strong>
        <div className="small muted">Continue buscando acima para marcar mais clientes.</div>
        <ul className="client-chips">
          {clients.map((c) => (
            <li key={c.id} className="client-chip" title={[c.legalName, c.city, c.state].filter(Boolean).join(' · ')}>
              <span>
                {c.name}
              </span>
              <button type="button" aria-label={`Tirar ${c.name} da seleção`} onClick={() => onRemoveClient(c.id)}>
                ✕
              </button>
            </li>
          ))}
        </ul>
        <div className="add-client-structure">
          <strong className="small">Estrutura do atendimento</strong>
          <div className="small muted">
            {once ? 'Vale só para a visita desta data.' : 'Vale para todos os dias marcados; depois dá para mudar cliente a cliente.'}
          </div>
          <StructurePicker value={modules} onChange={onModules} once={once} />
        </div>
      </div>
      <div className="add-client-where">
        <div className="segmented small" role="group" aria-label="Quando o promotor atende">
          {(
            [
              ['semana', 'Repetir nos dias da semana'],
              ['data', 'Só em uma data'],
            ] as const
          ).map(([value, label]) => (
            <button key={value} type="button" className={mode === value ? 'on' : ''} aria-pressed={mode === value} onClick={() => setMode(value)}>
              {label}
            </button>
          ))}
        </div>
        {once ? (
          <div className="once-fields">
            <p className="small muted">
              {n === 1 ? 'O cliente entra' : 'Os clientes entram'} só nesta data, fora do roteiro fixo: no fim da lista do promotor, sem ordem de
              atendimento. Se não for atendido, o promotor precisa justificar. Grava na hora, sem precisar salvar o roteiro.
            </p>
            <label className="freq-start">
              Data
              <select className="input" value={date} onChange={(e) => setDate(e.target.value)}>
                {onceDates.map((d) => (
                  <option key={d} value={d}>
                    {fmtOnceDay(d)}
                  </option>
                ))}
              </select>
            </label>
            {date === today() && <div className="small muted">Hoje: entra na hora no app do promotor, se ele ainda não encerrou o roteiro.</div>}
            {inRoute.length > 0 && (
              <div className="small muted">
                Já {inRoute.length === 1 ? 'está' : 'estão'} no roteiro fixo nesta data e não {inRoute.length === 1 ? 'entra' : 'entram'} de novo:{' '}
                {names(inRoute)}.
              </div>
            )}
            {alreadyScheduled.length > 0 && (
              <div className="small muted">
                Já {alreadyScheduled.length === 1 ? 'tem' : 'têm'} visita pontual nesta data: {names(alreadyScheduled)}.
              </div>
            )}
            {withActivity && (
              <div className="once-activity">
                <Field label={onlyActivities(modules) ? 'Atividade para o promotor' : 'Atividade para o promotor (opcional)'}>
                  <input
                    className="input"
                    value={activityTitle}
                    maxLength={200}
                    placeholder="Ex.: Colocar as placas de preço da campanha"
                    onChange={(e) => setActivityTitle(e.target.value)}
                  />
                </Field>
                <label className="day-check">
                  <input type="checkbox" checked={activityPhoto} disabled={!title} onChange={(e) => setActivityPhoto(e.target.checked)} />
                  <span>Exige foto</span>
                </label>
                <div className="small muted">
                  Feita uma vez, só nesta visita, e obrigatória para o check-out{n > 1 ? '; vale para cada cliente marcado' : ''}. As atividades
                  extras do cliente cadastradas em Atividades também entram.
                </div>
                {activityError && <div className="small freq-error">{activityError}</div>}
              </div>
            )}
            <Field label="Recado para o promotor (opcional)">
              <textarea className="input" value={note} maxLength={500} placeholder="O que fazer neste cliente" onChange={(e) => setNote(e.target.value)} />
            </Field>
            {failures.length > 0 && (
              <div className="alert">
                {failures.length === 1 ? 'Não entrou:' : 'Não entraram:'}
                <ul style={{ margin: 'var(--esp-1) 0 0', paddingLeft: 'var(--esp-5)' }}>
                  {failures.map((f) => (
                    <li key={f.client.id}>{f.message.includes(f.client.name) ? f.message : `${f.client.name}: ${f.message}`}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <DayFrequencies
            legend="Em quais dias? Os clientes entram no final da ordem de cada dia."
            days={days}
            name="add"
            disabled={(d) => alreadyIn(d) === n}
            note={(d) => {
              const has = alreadyIn(d)
              if (has === 0) return null
              return (
                <span className="small muted">
                  {has === n
                    ? n === 1
                      ? 'já está neste dia'
                      : 'todos já estão neste dia'
                    : `${has} de ${n} já ${has === 1 ? 'está' : 'estão'} neste dia e não se repete${has === 1 ? '' : 'm'}`}
                </span>
              )
            }}
            onToggle={onToggleDay}
            onFrequency={onFrequency}
          />
        )}
      </div>
      <div className="btn-row add-client-actions">
        <button className="btn" disabled={scheduling} onClick={onCancel}>
          Cancelar
        </button>
        {once ? (
          <button className="btn primary" disabled={scheduling || !date || eligible.length === 0 || !!activityError} onClick={submitOnce}>
            {scheduling ? 'Gravando…' : eligible.length === 0 ? 'Agendar' : onceLabel()}
          </button>
        ) : (
          <button className="btn primary" disabled={selected.length === 0 || incomplete} onClick={onConfirm}>
            {selected.length === 0
              ? 'Adicionar'
              : `Adicionar ${n === 1 ? '' : `${n} clientes `}em ${selected.length} ${selected.length === 1 ? 'dia' : 'dias'}`}
          </button>
        )}
      </div>
    </section>
  )
}

/** Visitas pontuais que acabaram de ser gravadas. */
function ScheduledNotice({ notice, onClose }: { notice: { date: string; names: string[] }; onClose: () => void }) {
  const names = new Intl.ListFormat('pt-BR').format(notice.names)
  const one = notice.names.length === 1
  const isToday = notice.date === today()
  return (
    <div className="alert ok" role="status" style={{ marginBottom: 'var(--esp-4)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 'var(--esp-3)' }}>
        <strong>
          {isToday
            ? `${names} ${one ? 'entrou' : 'entraram'} no fim do roteiro de hoje do promotor.`
            : `Visita pontual agendada para ${fmtShortDay(notice.date)}: ${names}.`}
        </strong>
        <button className="btn small" onClick={onClose}>
          Fechar
        </button>
      </div>
      <div className="small">
        {isToday
          ? 'O promotor vê a mudança ao atualizar a tela do app ou ao voltar para ele.'
          : `${one ? 'Entra' : 'Entram'} no roteiro do promotor só nesse dia, no fim da lista. Nas outras semanas, nada muda.`}
      </div>
    </div>
  )
}

/** Visitas pontuais das próximas datas que caem no dia da semana aberto, com a opção de tirar enquanto não começou. */
function OnceList({
  items,
  removing,
  error,
  onRemove,
}: {
  items: ScheduledVisit[]
  removing: boolean
  error: unknown
  onRemove: (s: ScheduledVisit) => void
}) {
  if (items.length === 0) return null
  return (
    <div className="once-list">
      <h3>Só em uma data ({items.length})</h3>
      <p className="small muted">Visitas pontuais: entram só na data, no fim da lista do promotor e fora da ordem do roteiro.</p>
      <ul className="route-list">
        {items.map((s) => {
          // Atendimento já começou ou terminou: a API não deixa mais tirar
          const locked = !!s.visit && s.visit.status !== 'PENDENTE'
          return (
            <li key={s.id}>
              <span className="once-date">{fmtOnceDay(s.date)}</span>
              <span>
                {s.client.name}
                <div className="small muted">
                  {[[s.client.city, s.client.state].filter(Boolean).join(' - '), `por ${s.createdBy.name}`].filter(Boolean).join(' · ')}
                </div>
                {!isDefaultStructure(s.modules) && <div className="small muted">Estrutura: {structureLabel(s.modules)}</div>}
                {s.activity && (
                  <div className="small muted">
                    Atividade: {s.activity.title}
                    {s.activity.requiresPhoto ? ' (com foto)' : ''}
                  </div>
                )}
                {s.note && <div className="small muted">Recado: {s.note}</div>}
              </span>
              {locked ? (
                <span className="small muted">{visitStatusLabel[s.visit!.status]}</span>
              ) : (
                <button
                  className="btn icon danger"
                  aria-label={`Tirar ${s.client.name} de ${fmtOnceDay(s.date)}`}
                  title="Tirar desta data"
                  disabled={removing}
                  onClick={() => onRemove(s)}
                >
                  ✕
                </button>
              )}
            </li>
          )
        })}
      </ul>
      <ErrorBox error={error} />
    </div>
  )
}

/** Dias da semana com caixa de marcar e, em cada dia marcado, a frequência. */
function DayFrequencies({
  legend,
  days,
  name,
  disabled,
  note,
  onToggle,
  onFrequency,
}: {
  legend: string
  days: DayFrequencyMap
  /** Prefixo dos grupos de rádio da frequência personalizada (únicos na página) */
  name: string
  disabled?: (d: number) => boolean
  note?: (d: number) => ReactNode
  onToggle: (d: number) => void
  onFrequency: (d: number, f: Frequency) => void
}) {
  return (
    <fieldset className="add-client-days">
      <legend className="small muted">{legend}</legend>
      {WEEK_ORDER.map((d) => {
        const f = days[d]
        return (
          <div key={d} className={`day-freq${f ? ' on' : ''}`}>
            <label className="day-check">
              <input type="checkbox" checked={!!f} disabled={disabled?.(d)} onChange={() => onToggle(d)} />
              <span className="day-name">{weekdayLabel[d]}</span>
              {note?.(d)}
            </label>
            {f && <FrequencyPicker weekday={d} value={f} onChange={(v) => onFrequency(d, v)} name={`${name}-${d}`} />}
          </div>
        )
      })}
    </fieldset>
  )
}

type RemoveChoice = 'date' | 'day' | 'all'

/**
 * Tirar o cliente do roteiro: só numa data (grava na hora; nas outras semanas continua), do dia da semana aberto
 * ou de todos os dias em que ele está (essas duas entram nas alterações não salvas).
 */
function RemoveClientModal({
  client,
  weekday,
  days,
  saved,
  skipped,
  skipping,
  error,
  onSkip,
  onRemoveDay,
  onRemoveAll,
  onChangeDays,
  onClose,
}: {
  client: RouteClient
  weekday: number
  /** Dias da semana em que o cliente está */
  days: number[]
  /** O cliente como está gravado neste dia (sem ele, ainda não foi salvo aqui) */
  saved: RouteClient | undefined
  /** Datas já puladas deste cliente */
  skipped: Set<string>
  skipping: boolean
  error: unknown
  onSkip: (date: string) => void
  onRemoveDay: () => void
  onRemoveAll: () => void
  onChangeDays: () => void
  onClose: () => void
}) {
  const t0 = today()
  // Próximas datas pela frequência gravada: hoje, se cair hoje, e as seguintes
  const dates = saved
    ? [...(fallsOn(weekday, saved.frequency, t0) ? [t0] : []), ...nextVisits(weekday, saved.frequency, 8 + skipped.size)].filter((d) => !skipped.has(d)).slice(0, 8)
    : []
  const others = days.filter((d) => d !== weekday)
  const [choice, setChoice] = useState<RemoveChoice>(dates.length > 0 ? 'date' : 'day')
  const [date, setDate] = useState(dates[0] ?? '')
  const submit = () => {
    if (choice === 'date') onSkip(date)
    else if (choice === 'day') onRemoveDay()
    else onRemoveAll()
  }
  const label =
    choice === 'date' ? (date === t0 ? 'Tirar só hoje' : `Tirar só em ${fmtShortDay(date)}`) : choice === 'day' ? `Tirar ${ofDay(weekday)}` : 'Tirar de todos os dias'
  return (
    <Modal
      title={`Tirar ${client.name} do roteiro`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Voltar
          </button>
          <button className="btn danger" disabled={skipping || (choice === 'date' && !date)} onClick={submit}>
            {skipping ? 'Gravando…' : label}
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="structure" role="radiogroup" aria-label="De onde tirar o cliente">
          <label className={`structure-opt${choice === 'date' ? ' on' : ''}`}>
            <input type="radio" name="remove-choice" checked={choice === 'date'} disabled={dates.length === 0} onChange={() => setChoice('date')} />
            <span>
              <strong>Só em um dia</strong>
              <span className="small muted">Nas outras semanas ele continua no roteiro. Grava na hora, sem precisar salvar o roteiro.</span>
              {dates.length > 0 ? (
                <select className="input remove-date" aria-label="Data" value={date} onChange={(e) => {
                    setDate(e.target.value)
                    setChoice('date')
                  }}>
                  {dates.map((d) => (
                    <option key={d} value={d}>
                      {fmtShortDay(d)}
                      {d === t0 ? ' (hoje)' : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="small freq-error">
                  {saved ? 'Não há próximas datas dele neste dia.' : 'Salve o roteiro antes: este cliente ainda não foi gravado neste dia.'}
                </span>
              )}
            </span>
          </label>
          <label className={`structure-opt${choice === 'day' ? ' on' : ''}`}>
            <input type="radio" name="remove-choice" checked={choice === 'day'} onChange={() => setChoice('day')} />
            <span>
              <strong>{ofDay(weekday)[0]!.toUpperCase() + ofDay(weekday).slice(1)}, em todas as semanas</strong>
              <span className="small muted">
                {others.length > 0 ? `Continua em ${listDays(others)}.` : `É o único dia dele no roteiro: ele sai do roteiro do promotor.`}
              </span>
            </span>
          </label>
          {others.length > 0 && (
            <label className={`structure-opt${choice === 'all' ? ' on' : ''}`}>
              <input type="radio" name="remove-choice" checked={choice === 'all'} onChange={() => setChoice('all')} />
              <span>
                <strong>De todos os dias</strong>
                <span className="small muted">Sai do roteiro do promotor: {listDays(days)}.</span>
              </span>
            </label>
          )}
        </div>
        {choice !== 'date' && <div className="small muted">A mudança entra nas alterações não salvas: depois, clique em Salvar roteiro.</div>}
        {choice === 'date' && date === t0 && (
          <div className="small muted">Se o promotor ainda não atendeu nem justificou este cliente hoje, ele sai do app na hora.</div>
        )}
        <div className="skip-list small">
          <span className="muted">Quer só trocar os dias ou a frequência?</span>
          <button type="button" className="btn small" onClick={onChangeDays}>
            Mudar os dias da semana
          </button>
        </div>
        <ErrorBox error={error} />
      </div>
    </Modal>
  )
}

/** Dias da semana do cliente no roteiro, com a frequência em cada um; dia novo entra no fim da ordem daquele dia. */
function ClientDaysModal({
  client,
  initial,
  onApply,
  onClose,
}: {
  client: RouteClient
  initial: DayFrequencyMap
  onApply: (days: DayFrequencyMap) => void
  onClose: () => void
}) {
  const [days, setDays] = useState<DayFrequencyMap>(initial)
  const selected = WEEK_ORDER.filter((d) => days[d])
  const incomplete = selected.some((d) => frequencyError(days[d]!))
  const changed = WEEK_ORDER.some((d) => {
    const a = initial[d]
    const b = days[d]
    return !a || !b ? a !== b : !sameFrequency(a, b)
  })
  const toggle = (d: number) =>
    setDays(({ [d]: current, ...rest }) => (current ? rest : { ...rest, [d]: initial[d] ?? WEEKLY }))
  return (
    <Modal
      title={`Dias de ${client.name} no roteiro`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Voltar
          </button>
          <button className="btn primary" disabled={selected.length === 0 || incomplete || !changed} onClick={() => onApply(days)}>
            Aplicar
          </button>
        </>
      }
    >
      <div className="stack">
        <DayFrequencies
          legend="Em quais dias o promotor atende este cliente? Em dia novo, ele entra no final da ordem, com a mesma estrutura de atendimento."
          days={days}
          name={`days-${client.id}`}
          note={(d) => (initial[d] ? null : days[d] ? <span className="small muted">novo</span> : null)}
          onToggle={toggle}
          onFrequency={(d, f) => setDays((prev) => ({ ...prev, [d]: f }))}
        />
        {selected.length === 0 ? (
          <div className="small freq-error">Marque pelo menos um dia. Para tirar o cliente de todos os dias, use o ✕ dele na lista.</div>
        ) : (
          <div className="small muted">Ao aplicar, a mudança entra nas alterações não salvas: depois, clique em Salvar roteiro.</div>
        )}
      </div>
    </Modal>
  )
}

const MODULE_HELP: Record<VisitModule, string> = {
  FOTOS: 'Fotos de antes e depois e confirmação de ruptura',
  ATIVIDADES: 'As atividades extras do cliente, na recorrência de cada uma',
  ESTOQUE: 'Contagem feita fora do app: o promotor só confirma',
}

/**
 * Etapas do atendimento em qualquer combinação (pelo menos uma). Padrão de todo cliente novo: padrão + atividade extra.
 * `once`: visita pontual, em que a atividade extra é escrita na hora.
 */
function StructurePicker({ value, onChange, once }: { value: VisitModule[]; onChange: (modules: VisitModule[]) => void; once?: boolean }) {
  const toggle = (m: VisitModule) => {
    const next = MODULE_ORDER.filter((x) => (x === m ? !value.includes(m) : value.includes(x)))
    if (next.length > 0) onChange(next)
  }
  return (
    <div className="structure" role="group" aria-label="Estrutura do atendimento">
      {MODULE_ORDER.map((m) => {
        const on = value.includes(m)
        return (
          <label key={m} className={`structure-opt${on ? ' on' : ''}`} title={on && value.length === 1 ? 'O atendimento precisa de pelo menos uma etapa' : undefined}>
            <input type="checkbox" checked={on} disabled={on && value.length === 1} onChange={() => toggle(m)} />
            <span>
              <strong>{moduleLabel[m]}</strong>
              <span className="small muted">{MODULE_HELP[m]}</span>
            </span>
          </label>
        )
      })}
      {onlyActivities(value) && (
        <div className="small structure-note">
          {once
            ? 'Só com atividade extra: escreva ao lado a atividade que o promotor vai fazer.'
            : 'Só com atividade extra: o cliente entra no roteiro apenas nos dias em que houver atividade para fazer.'}
        </div>
      )}
    </div>
  )
}

/** Atividades extras ativas que valem para o cliente com este promotor, com atalho para cadastrar outra. */
function ClientTasks({ clientId, promotorId, onNew }: { clientId: string; promotorId: string; onNew: () => void }) {
  const query = useQuery({ queryKey: ['tasks'], queryFn: () => api<Task[]>('/admin/tasks') })
  const t0 = today()
  const tasks = (query.data ?? []).filter(
    (t) =>
      t.active &&
      !t.scheduledVisitId &&
      (!t.endDate || t.endDate >= t0) &&
      (t.clientId === null || t.clientId === clientId) &&
      (t.promotorId === null || t.promotorId === promotorId),
  )
  return (
    <div className="client-tasks">
      {query.isLoading ? (
        <span className="small muted">Carregando…</span>
      ) : tasks.length === 0 ? (
        <span className="small muted">Nenhuma atividade ativa para este cliente.</span>
      ) : (
        // Sem ul/li: dentro da lista do roteiro, os li herdariam o layout das linhas de cliente
        <div className="client-tasks-list">
          {tasks.map((t) => (
            <div key={t.id}>
              {t.title}{' '}
              <span className="small muted">
                · {recurrenceLabel[t.recurrence]}
                {t.clientId === null ? ' · todos os clientes' : ''}
                {t.requiresPhoto ? ' · com foto' : ''}
              </span>
            </div>
          ))}
        </div>
      )}
      <button type="button" className="btn small" onClick={onNew}>
        Nova atividade para este cliente
      </button>
    </div>
  )
}
