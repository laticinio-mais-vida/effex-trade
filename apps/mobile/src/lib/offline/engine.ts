import { distanceMeters, formatMeters } from '../geo'
import type { Client, Day, DayRules, PermissionRequest, Photo, PhotoType, Product, RuptureInfo, Visit, VisitModule, VisitProgress, VisitStep } from '../types'

/**
 * Regras do atendimento no celular, para o promotor trabalhar sem internet. É o espelho de
 * apps/api/src/services/visits.ts: com o dia que o app baixou, cada ação é conferida e aplicada aqui do mesmo jeito que
 * o servidor faria, e fica na fila para ser enviada (lib/offline/outbox.ts). REGRA NOVA OU ALTERADA NO SERVIDOR PRECISA
 * SER REPETIDA AQUI: o teste `npm run smoke` da API roda o mesmo dia nos dois lados e compara ("Regras do app iguais às
 * do servidor").
 *
 * Sem dependência do aparelho (só tipos e contas), para rodar também nesse teste.
 */

export type Catalog = {
  generatedAt: string
  products: (Product & { category: string | null })[]
  /** Produtos que cada cliente compra (ids). Cliente fora da lista não tem mix: vale o catálogo inteiro */
  mix: Record<string, string[]>
  /** Clientes das cidades do promotor, para incluir como extra */
  clients: Client[]
}

export type LateList = {
  count: number
  days: { date: string; visits: { id: string; position: number; client: { id: string; name: string; city: string | null } }[] }[]
  reasons: { id: string; label: string }[]
  justificationMinLength: number
}

/** O que o app guarda do promotor para o dia. */
export type LocalState = { day: Day; requests: PermissionRequest[]; late: LateList | null; catalog: Catalog | null }

export type Loc = { latitude: number; longitude: number; accuracy?: number; mocked?: boolean }
type DayJustification = { visitId: string; reasonId: string; text?: string }

export type Action =
  | { type: 'checkin' | 'reopen'; visitId: string; loc: Loc; facade: { photoId: string; uri: string; takenAt: string } | null }
  | { type: 'checkout'; visitId: string; loc: Loc | null; notes?: string }
  | {
      type: 'photo'
      visitId: string
      photoId: string
      uri: string
      photoType: PhotoType
      takenAt: string
      taskId?: string
      notes?: string
      meta?: Record<string, unknown>
      latitude?: number
      longitude?: number
      productIds?: string[]
    }
  | { type: 'photoProducts'; photoId: string; productIds: string[] }
  | { type: 'deletePhoto'; photoId: string }
  | { type: 'completeTask'; visitId: string; taskId: string; notes?: string }
  | { type: 'confirmStock'; visitId: string }
  | { type: 'confirmRupture'; visitId: string; productIds: string[] }
  | { type: 'justify'; visitId: string; reasonId: string; text?: string; latitude?: number; longitude?: number }
  | { type: 'startLunch'; loc: Loc | null }
  | { type: 'addExtra'; visitId: string; clientId: string }
  | { type: 'removeExtra'; visitId: string }
  | { type: 'endDay'; latitude?: number; longitude?: number; justifications: DayJustification[] }
  | { type: 'justifyLate'; justifications: DayJustification[] }

export type ApplyOptions = {
  /**
   * Sem internet: o que depende do supervisor não pode ser feito (abrir atendimento fora da cerca, reabrir o roteiro
   * encerrado). Com false, as regras são só as do servidor (usado no teste que compara os dois).
   */
  offline?: boolean
  /** A ação já foi aceita pelo servidor: só aplica o efeito na cópia local, sem conferir as regras de novo. */
  trusted?: boolean
}

/** Recusa de regra, com o mesmo status e código que a API devolveria. */
export class RuleError extends Error {
  constructor(
    public status: number,
    message: string,
    public code: string,
    public details?: any,
  ) {
    super(message)
  }
}

const badRequest = (message: string, code = 'REQUISICAO_INVALIDA', details?: unknown) => new RuleError(400, message, code, details)
const forbidden = (message: string, code = 'SEM_PERMISSAO') => new RuleError(403, message, code)
const notFound = (what: string) => new RuleError(404, `${what} não encontrado.`, 'NAO_ENCONTRADO')
const conflict = (message: string, code = 'CONFLITO', details?: unknown) => new RuleError(409, message, code, details)
const ruleViolation = (message: string, code: string, details?: unknown) => new RuleError(422, message, code, details)
/** Só existe no app: a ação depende do supervisor ou do servidor, e o celular está sem internet. */
export const needsInternet = (message: string, code = 'PRECISA_INTERNET', details?: unknown) => new RuleError(0, message, code, details)

export const DEFAULT_MODULES: VisitModule[] = ['FOTOS', 'ATIVIDADES']
const OUTSIDE_ORDER = ['EXTRA', 'PONTUAL']

const modulesOf = (v: Visit) => v.modules ?? DEFAULT_MODULES
const inRouteOrder = (v: Visit) => !OUTSIDE_ORDER.includes(v.origin) && !v.routeOrderWaived
const dayClosed = (day: Day) => !!(day.workDay?.closedAt ?? day.workDay?.endedAt)
const onLunch = (day: Day) => !!day.workDay?.lunchStartedAt && !day.workDay.lunchEndedAt
const geofenceWaivedFor = (day: Day, v: Visit) => v.geofenceWaived || !!day.workDay?.geofenceWaived
/**
 * Sem cerca eletrônica: cliente dispensado no cadastro ou cerca desligada no roteiro. A API já manda a do cliente e a do
 * dia em client.geofenceExempt de cada visita; a do dia é conferida aqui também para o cliente extra incluído sem internet.
 */
const geofenceExemptFor = (day: Day, v: Visit) => !!v.client.geofenceExempt || !!day.workDay?.geofenceOff
const time = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : 0)
const minutesBetween = (from: string, to: Date) => Math.round(((to.getTime() - time(from)) / 60_000) * 10) / 10
const productRef = (p: Product): Product => ({ id: p.id, code: p.code, name: p.name, brand: p.brand })

/** Sem acento, minúsculas, só letras e números (igual à busca da API). */
export function nameKey(text: string) {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Situação das etapas obrigatórias e o próximo passo (visitProgress da API). */
export function visitProgress(visit: Visit, rules: DayRules): VisitProgress {
  const photos = visit.photos ?? []
  const modules = modulesOf(visit)
  const before = photos.filter((p) => p.type === 'ANTES').length
  const after = photos.filter((p) => p.type === 'DEPOIS')
  const afterWithoutProducts = after.filter((p) => (p.products?.length ?? 0) === 0).length
  const enforced = modules.includes('FOTOS') && rules.enforceVisitSequence && !visit.photosWaived
  const missing: VisitStep[] = []
  if (enforced) {
    if (before === 0) missing.push('ANTES')
    if (after.length === 0) missing.push('DEPOIS')
    else if (afterWithoutProducts > 0) missing.push('PRODUTOS')
    if (!visit.ruptureConfirmedAt) missing.push('RUPTURA')
  }
  if (modules.includes('ESTOQUE') && !visit.stockConfirmedAt) missing.push('ESTOQUE')
  return {
    enforced,
    facade: photos.some((p) => p.type === 'FACHADA'),
    before,
    after: after.length,
    afterWithoutProducts,
    ruptureConfirmed: !!visit.ruptureConfirmedAt,
    stockConfirmed: !!visit.stockConfirmedAt,
    missing,
    next: missing[0] === 'PRODUTOS' ? 'DEPOIS' : (missing[0] ?? 'CHECKOUT'),
  }
}

const stepMessages: Record<VisitStep, string> = {
  ANTES: 'tire a foto de antes',
  DEPOIS: 'tire as fotos de depois',
  PRODUTOS: 'identifique os produtos em todas as fotos de depois',
  RUPTURA: 'confirme as rupturas',
  ESTOQUE: 'confirme a contagem de estoque',
  CHECKOUT: '',
}

/** Refaz o que a API calcula ao montar o dia: o andamento de cada visita, o próximo da ordem e o atendimento aberto. */
export function derive(day: Day) {
  day.visits.sort((a, b) => a.position - b.position)
  for (const v of day.visits) v.progress = visitProgress(v, day.rules)
  const next = day.visits.find((v) => v.status === 'PENDENTE' && inRouteOrder(v))
  day.nextVisitId = day.rules.enforceRouteOrder ? (next?.id ?? null) : null
  day.inProgressVisitId = day.visits.find((v) => v.status === 'EM_ATENDIMENTO')?.id ?? null
  return day
}

function findVisit(day: Day, visitId: string) {
  const visit = day.visits.find((v) => v.id === visitId)
  if (!visit) throw new RuleError(404, 'Este cliente não está mais no seu roteiro de hoje. Volte e atualize a tela.', 'NAO_ENCONTRADO')
  return visit
}

function findPhoto(day: Day, photoId: string) {
  for (const visit of day.visits) {
    const photo = visit.photos?.find((p) => p.id === photoId)
    if (photo) return { visit, photo }
  }
  throw notFound('Foto')
}

function assertInProgress(visit: Visit) {
  if (visit.status !== 'EM_ATENDIMENTO') throw conflict('Abra o atendimento (check-in) antes de continuar.', 'STATUS_INVALIDO')
}

function assertNotOnLunch(day: Day) {
  if (onLunch(day)) {
    throw ruleViolation('Você está no horário de almoço. Nenhuma atividade pode ser feita agora; a volta do almoço é a abertura do próximo cliente.', 'EM_ALMOCO')
  }
}

/** HH:MM no relógio do celular. */
const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`

/**
 * Tempo mínimo de almoço: a volta (abrir, reabrir ou justificar um cliente) só depois dele, contado do início do almoço.
 * Encerrar o roteiro não espera.
 */
function assertLunchMinimum(day: Day, at: Date) {
  const min = day.rules.lunchMinMinutes ?? 0
  if (!onLunch(day) || min <= 0) return
  const startedAt = new Date(day.workDay!.lunchStartedAt!)
  const backAt = new Date(startedAt.getTime() + min * 60_000)
  if (at < backAt) {
    throw ruleViolation(`O almoço é de no mínimo ${min} min (desde ${hhmm(startedAt)}). A volta fica liberada às ${hhmm(backAt)}.`, 'ALMOCO_MINIMO', {
      lunchStartedAt: startedAt.toISOString(),
      backAt: backAt.toISOString(),
      min,
    })
  }
}

function assertPhotoStep(visit: Visit) {
  if (!modulesOf(visit).includes('FOTOS')) throw ruleViolation('Este atendimento não tem a etapa de fotos de antes, depois e ruptura.', 'ETAPA_INEXISTENTE')
}

function clientPoint(client: Client) {
  if (client.latitude == null || client.longitude == null) {
    throw conflict(`${client.name} está sem localização: cadastre a latitude e a longitude no painel, em Clientes.`, 'CLIENTE_SEM_LOCALIZACAO')
  }
  return { latitude: client.latitude, longitude: client.longitude }
}

function resetRupture(visit: Visit) {
  visit.ruptures = []
  visit.ruptureConfirmedAt = null
}

function pendingRequiredTasks(visit: Visit) {
  return (visit.tasks ?? []).filter((t) => t.required && !t.done && !(t.requiresPhoto && visit.photosWaived))
}

function productsById(catalog: Catalog | null) {
  return new Map((catalog?.products ?? []).map((p) => [p.id, p]))
}

/** Produtos do mix do cliente que estão no catálogo (ativos). */
function clientMix(catalog: Catalog | null, clientId: string) {
  const byId = productsById(catalog)
  return (catalog?.mix[clientId] ?? []).flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
}

/** Produtos para identificar na foto: só o mix do cliente; sem mix, o catálogo inteiro (listProductsForVisit da API). */
export function productsForVisit(state: LocalState, visitId: string | undefined, search: string | undefined) {
  const catalog = state.catalog
  if (!catalog) throw needsInternet('A lista de produtos ainda não foi baixada para este celular. Conecte à internet uma vez para baixar.')
  const mixIds = new Set(visitId ? clientMix(catalog, findVisit(state.day, visitId).client.id).map((p) => p.id) : [])
  const products = mixIds.size > 0 ? catalog.products.filter((p) => mixIds.has(p.id)) : catalog.products
  const words = nameKey(search ?? '').split(' ').filter(Boolean)
  const found = words.length
    ? products.filter((p) => {
        const text = nameKey(`${p.name} ${p.code} ${p.brand ?? ''}`)
        return words.every((w) => text.includes(w))
      })
    : products
  return found
    .slice(0, 300)
    .map((p) => ({ ...productRef(p), category: p.category, inMix: mixIds.has(p.id) }))
    .sort((a, b) => Number(b.inMix) - Number(a.inMix) || a.name.localeCompare(b.name))
}

/** Clientes da área para incluir como extra (busca por nome, razão social ou cidade). */
export function searchClients(state: LocalState, search: string | undefined) {
  if (!state.catalog) throw needsInternet('A lista de clientes ainda não foi baixada para este celular. Conecte à internet uma vez para baixar.')
  const words = nameKey(search ?? '').split(' ').filter(Boolean)
  const found = words.length
    ? state.catalog.clients.filter((c) => {
        const text = nameKey(`${c.name} ${c.legalName ?? ''} ${c.city ?? ''}`)
        return words.every((w) => text.includes(w))
      })
    : state.catalog.clients
  return found.slice(0, 50)
}

/** Contraste da ruptura: produtos do mix do cliente que não foram marcados em nenhuma foto de depois. */
export function ruptureInfo(state: LocalState, visitId: string): RuptureInfo {
  const visit = findVisit(state.day, visitId)
  const identified = new Map((visit.photos ?? []).filter((p) => p.type === 'DEPOIS').flatMap((p) => (p.products ?? []).map((pr) => [pr.id, pr] as const)))
  const mix = clientMix(state.catalog, visit.client.id)
  const missing = mix.filter((p) => !identified.has(p.id)).sort((a, b) => a.name.localeCompare(b.name))
  return {
    mixSize: mix.length,
    hasMix: mix.length > 0,
    identified: [...identified.values()].map(productRef),
    missing: missing.map(productRef),
    confirmedAt: visit.ruptureConfirmedAt ?? null,
    confirmed: visit.ruptures ?? [],
  }
}

/** Horário da última atividade em campo (ponto de fim do trabalho). */
function lastActivityAt(day: Day) {
  const times = day.visits.flatMap((v) => [time(v.checkoutAt), time(v.justification?.at), ...(v.photos ?? []).map((p) => time(p.takenAt))])
  const last = Math.max(0, ...times)
  return last > 0 ? new Date(last).toISOString() : null
}

/** Encerra um atendimento esquecido aberto: a saída vira o horário da última foto tirada nele (nunca antes da entrada). */
function autoCloseVisit(visit: Visit, now: string) {
  const session = [...(visit.sessions ?? [])].reverse().find((x) => !x.checkoutAt)
  const checkin = session?.checkinAt ?? visit.checkinAt ?? now
  const lastPhoto = Math.max(0, ...(visit.photos ?? []).filter((p) => time(p.takenAt) >= time(checkin)).map((p) => time(p.takenAt)))
  const checkoutAt = new Date(Math.max(lastPhoto, time(checkin))).toISOString()
  if (session) {
    session.checkoutAt = checkoutAt
    session.autoClosed = true
  }
  visit.status = 'CONCLUIDA'
  visit.autoClosed = true
  visit.checkoutAt = checkoutAt
  return checkoutAt
}

function newExtraVisit(day: Day, visitId: string, client: Client): Visit {
  return {
    id: visitId,
    date: day.date,
    position: Math.max(0, ...day.visits.map((v) => v.position)) + 1,
    origin: 'EXTRA',
    status: 'PENDENTE',
    modules: [...DEFAULT_MODULES],
    stockConfirmedAt: null,
    client,
    checkinAt: null,
    checkinDistance: null,
    checkoutAt: null,
    geofenceWaived: false,
    checkinWithoutGeofence: false,
    checkinOutsideGeofence: false,
    clientLocationUpdatedAt: null,
    photosWaived: false,
    routeOrderWaived: false,
    autoClosed: false,
    ruptureConfirmedAt: null,
    ruptures: [],
    sessions: [],
    justification: null,
    notes: null,
    replacesVisitId: null,
    photos: [],
    requests: [],
    // As atividades extras deste cliente só chegam do servidor, depois do envio
    tasks: [],
  }
}

export type ApplyResult = {
  state: LocalState
  /** A mesma resposta que a API daria */
  response: any
}

/**
 * Confere e aplica uma ação do promotor na cópia local do dia, no horário `at`. Devolve o estado novo e a resposta que a
 * API daria; recusa com RuleError (mesmos códigos da API).
 */
export function apply(current: LocalState, action: Action, at: Date, opts: ApplyOptions = {}): ApplyResult {
  const state: LocalState = JSON.parse(JSON.stringify(current))
  const day = state.day
  const rules = day.rules
  const now = at.toISOString()
  const check = !opts.trusted
  const response = run()
  derive(day)
  return { state, response: finish(response) }

  /** A visita devolvida pela API vem com o andamento calculado. */
  function finish(value: any) {
    if (value && typeof value === 'object' && typeof value.id === 'string' && 'status' in value && 'client' in value) {
      const visit = day.visits.find((v) => v.id === value.id)
      if (visit) return { ...value, ...visit }
    }
    return value
  }

  function assertToday() {
    if (check && !day.isToday) throw conflict('Esta visita não é do dia de hoje.', 'FORA_DO_DIA')
  }

  function run(): any {
    switch (action.type) {
      case 'checkin':
      case 'reopen':
        return openVisit(action.visitId, action.loc, action.facade, action.type)
      case 'checkout':
        return checkout(action.visitId, action.loc, action.notes)
      case 'photo':
        return addPhoto(action)
      case 'photoProducts':
        return setPhotoProducts(action.photoId, action.productIds)
      case 'deletePhoto':
        return deletePhoto(action.photoId)
      case 'completeTask':
        return completeTask(action.visitId, action.taskId, action.notes)
      case 'confirmStock':
        return confirmStock(action.visitId)
      case 'confirmRupture':
        return confirmRupture(action.visitId, action.productIds)
      case 'justify':
        return justify(action.visitId, action)
      case 'startLunch':
        return startLunch()
      case 'addExtra':
        return addExtra(action.visitId, action.clientId)
      case 'removeExtra':
        return removeExtra(action.visitId)
      case 'endDay':
        return endDay(action.justifications)
      case 'justifyLate':
        return justifyLate(action.justifications)
    }
  }

  function openVisit(visitId: string, loc: Loc, facade: { photoId: string; uri: string; takenAt: string } | null, mode: 'checkin' | 'reopen') {
    const visit = findVisit(day, visitId)
    assertToday()
    const expected = mode === 'checkin' ? 'PENDENTE' : 'CONCLUIDA'
    if (check && visit.status !== expected) {
      throw conflict(mode === 'checkin' ? 'Esta visita não está pendente.' : 'Só é possível reabrir um atendimento concluído hoje.', 'STATUS_INVALIDO')
    }
    if (check && dayClosed(day)) throw conflict('O roteiro de hoje já foi encerrado.', 'ROTEIRO_ENCERRADO')
    // Abrir (ou reabrir) durante o almoço é a volta do almoço: só depois do tempo mínimo
    if (check) assertLunchMinimum(day, at)
    if (check && loc.mocked && rules.blockMockedLocation) {
      throw ruleViolation('Localização simulada detectada. Desative apps de GPS falso para continuar.', 'GPS_SIMULADO')
    }
    if (check && rules.maxLocationAccuracyMeters > 0 && loc.accuracy != null && loc.accuracy > rules.maxLocationAccuracyMeters) {
      throw ruleViolation(`Sinal de GPS impreciso (${Math.round(loc.accuracy)} m). Vá para um local aberto e tente de novo.`, 'GPS_IMPRECISO', {
        accuracy: Math.round(loc.accuracy),
        max: rules.maxLocationAccuracyMeters,
      })
    }

    const open = day.visits.filter((v) => v.status === 'EM_ATENDIMENTO' && v.id !== visit.id)
    if (check && open.length > 0 && !rules.autoCloseForgottenVisit) {
      throw conflict(`Finalize o atendimento em ${open[0]!.client.name} antes de iniciar outro.`, 'ATENDIMENTO_EM_ANDAMENTO', { visitId: open[0]!.id })
    }

    // rules.enforceRouteOrder já vem desligado quando o supervisor liberou a ordem no dia inteiro
    if (check && mode === 'checkin' && rules.enforceRouteOrder && inRouteOrder(visit)) {
      const next = [...day.visits].sort((a, b) => a.position - b.position).find((v) => v.status === 'PENDENTE' && inRouteOrder(v))
      if (next && next.id !== visit.id) {
        throw conflict(`Siga a ordem do roteiro: o próximo cliente é ${next.client.name}. Para mudar a ordem, peça liberação ao supervisor.`, 'FORA_DA_ORDEM', {
          nextVisitId: next.id,
        })
      }
    }

    const radius = rules.geofenceRadiusMeters
    const point = clientPoint(visit.client)
    const distance = distanceMeters(loc.latitude, loc.longitude, point.latitude, point.longitude)
    const outside = distance > radius
    const waived = geofenceWaivedFor(day, visit)
    const exempt = geofenceExemptFor(day, visit)
    const withoutGeofence = outside && !waived && exempt
    const outsideGeofence = outside && !waived && !exempt
    // Fora da cerca, o atendimento só abre com o pedido de liberação indo ao supervisor: sem internet, não abre
    if (check && opts.offline && outsideGeofence) {
      throw needsInternet(
        `Você está a ${formatMeters(distance)} do cliente (a cerca é de ${radius} m). Sem internet não dá para pedir a liberação da cerca ao supervisor: vá até a loja, ou procure sinal e tente de novo.`,
        'CERCA_SEM_INTERNET',
        { distance: Math.round(distance), radius },
      )
    }
    if (check && rules.requireFacadePhotoOnCheckin && !visit.photosWaived && !facade) {
      throw ruleViolation(`Tire a foto da fachada da loja para ${mode === 'checkin' ? 'abrir' : 'reabrir'} o atendimento.`, 'FOTO_FACHADA')
    }

    visit.status = 'EM_ATENDIMENTO'
    if (mode === 'checkin') {
      visit.checkinAt = now
      visit.checkinDistance = Math.round(distance)
      visit.checkinWithoutGeofence = withoutGeofence
      visit.checkinOutsideGeofence = outsideGeofence
    } else {
      visit.checkoutAt = null
      if (withoutGeofence) visit.checkinWithoutGeofence = true
      if (outsideGeofence) visit.checkinOutsideGeofence = true
    }
    visit.sessions = [...(visit.sessions ?? []), { checkinAt: now, checkoutAt: null, autoClosed: false }]

    const autoClosedVisits = open.map((o) => ({ visitId: o.id, clientName: o.client.name, checkoutAt: autoCloseVisit(o, now) }))
    const workDay = day.workDay!
    // O roteiro (ponto de início) só começa na abertura do primeiro atendimento
    workDay.startedAt ??= now
    // A abertura do próximo cliente é a volta do almoço
    const lunchEnded = onLunch(day)
    if (lunchEnded) workDay.lunchEndedAt = now
    if (facade) {
      const takenAt = time(facade.takenAt) <= at.getTime() ? facade.takenAt : now
      const photo: Photo = { id: facade.photoId, visitId: visit.id, type: 'FACHADA', taskId: null, url: facade.uri, takenAt, latitude: loc.latitude, longitude: loc.longitude, notes: null, meta: null, products: [] }
      visit.photos = [...(visit.photos ?? []), photo].sort((a, b) => time(a.takenAt) - time(b.takenAt))
    }
    return {
      ...visit,
      autoClosedVisits,
      lunchEndedAt: lunchEnded ? now : null,
      reopened: mode === 'reopen',
      outsideGeofence: outsideGeofence ? { distance: Math.round(distance), radius } : null,
    }
  }

  function checkout(visitId: string, loc: Loc | null, notes?: string) {
    const visit = findVisit(day, visitId)
    if (check && (visit.status !== 'EM_ATENDIMENTO' || !visit.checkinAt)) throw conflict('Não há atendimento em andamento nesta visita.', 'STATUS_INVALIDO')
    if (check) assertNotOnLunch(day)
    const progress = visitProgress(visit, rules)
    if (check && progress.missing.length > 0) {
      throw ruleViolation(`Antes do check-out, ${progress.missing.map((m) => stepMessages[m]).join(', ')}.`, 'SEQUENCIA_INCOMPLETA', { missing: progress.missing })
    }
    const pendingTasks = pendingRequiredTasks(visit)
    if (check && pendingTasks.length > 0) {
      throw ruleViolation(
        `Conclua ${pendingTasks.length === 1 ? 'a atividade obrigatória' : 'as atividades obrigatórias'} antes do check-out: ${pendingTasks.map((t) => t.title).join('; ')}.`,
        'ATIVIDADE_PENDENTE',
        { tasks: pendingTasks.map((t) => ({ id: t.id, title: t.title, requiresPhoto: t.requiresPhoto })) },
      )
    }

    const session = (visit.sessions ?? []).find((x) => !x.checkoutAt)
    // Tempo mínimo vale para a abertura atual (numa reabertura, conta desde a reabertura)
    const minutes = minutesBetween(session?.checkinAt ?? visit.checkinAt ?? now, at)
    if (check && rules.minVisitMinutes > 0 && minutes < rules.minVisitMinutes) {
      throw ruleViolation(`O tempo mínimo no cliente é de ${rules.minVisitMinutes} min (agora: ${Math.floor(minutes)} min).`, 'TEMPO_MINIMO', {
        minutes,
        min: rules.minVisitMinutes,
      })
    }

    const radius = rules.geofenceRadiusMeters
    const point = clientPoint(visit.client)
    const distance = loc ? distanceMeters(loc.latitude, loc.longitude, point.latitude, point.longitude) : null
    const geofenceOpen = geofenceWaivedFor(day, visit) || geofenceExemptFor(day, visit)
    // Entrou fora da cerca: o check-out só sai com a cerca liberada pelo supervisor, mesmo que agora esteja na loja
    if (check && visit.checkinOutsideGeofence && !geofenceOpen) {
      const pending = (visit.requests ?? []).some((r) => r.type === 'CHECKIN_FORA_CERCA' && r.status === 'PENDENTE')
      throw ruleViolation(
        pending
          ? 'O check-in deste atendimento foi feito fora da cerca eletrônica. O check-out fica liberado quando o supervisor aprovar o pedido de liberação da cerca (já enviado a ele).'
          : 'O check-in deste atendimento foi feito fora da cerca eletrônica. O check-out depende da liberação da cerca pelo supervisor: envie um novo pedido.',
        'CERCA_PENDENTE',
        { requestPending: pending },
      )
    }
    if (check && rules.requireGeofenceOnCheckout && !geofenceOpen) {
      if (distance == null) throw ruleViolation('Ative o GPS: o check-out precisa confirmar que você está no cliente.', 'LOCALIZACAO_OBRIGATORIA')
      if (distance > radius) {
        throw ruleViolation(`Você está a ${formatMeters(distance)} do cliente. O check-out precisa ser feito no local.`, 'FORA_DA_CERCA', {
          distance: Math.round(distance),
          radius,
        })
      }
    }

    if (session) session.checkoutAt = now
    visit.status = 'CONCLUIDA'
    visit.checkoutAt = now
    if (notes !== undefined) visit.notes = notes

    // Almoço automático: depois do horário das regras, o check-out de quem ainda não abriu o almoço abre o almoço
    const workDay = day.workDay!
    const autoLunchHour = rules.autoLunchHour ?? 0
    const pending = day.visits.filter((v) => v.status === 'PENDENTE').length
    const lunchStarts = rules.lunchBreakEnabled && autoLunchHour > 0 && !workDay.lunchStartedAt && day.isToday && at.getHours() >= autoLunchHour && pending > 0
    if (lunchStarts) workDay.lunchStartedAt = now
    return { ...visit, lunchStartedAt: lunchStarts ? now : null }
  }

  function addPhoto(input: Extract<Action, { type: 'photo' }>) {
    const visit = findVisit(day, input.visitId)
    const same = visit.photos?.find((p) => p.id === input.photoId)
    if (same) return same
    if (check) assertInProgress(visit)
    if (check) assertNotOnLunch(day)
    if (input.photoType === 'FACHADA') throw badRequest('A foto da fachada é tirada na abertura do atendimento.')
    if (check && (input.photoType === 'ANTES' || input.photoType === 'DEPOIS')) assertPhotoStep(visit)
    if (check && input.productIds?.length && input.photoType !== 'DEPOIS') throw badRequest('Produtos só são identificados nas fotos de depois.')

    const photos = visit.photos ?? []
    const enforced = check && rules.enforceVisitSequence && !visit.photosWaived
    if (enforced && input.photoType === 'ANTES' && photos.some((p) => p.type === 'DEPOIS')) {
      throw ruleViolation('A foto de antes vem antes das fotos de depois. Siga a ordem do atendimento.', 'SEQUENCIA')
    }
    if (enforced && input.photoType === 'DEPOIS' && !photos.some((p) => p.type === 'ANTES')) {
      throw ruleViolation('Tire a foto de antes primeiro.', 'SEQUENCIA')
    }
    if (enforced && input.photoType === 'DEPOIS' && !input.productIds?.length) {
      throw ruleViolation('Identifique os produtos que aparecem na foto de depois.', 'PRODUTOS_NAO_IDENTIFICADOS')
    }
    const byId = productsById(state.catalog)
    const productIds = [...new Set(input.productIds ?? [])]
    if (check && productIds.some((id) => !byId.has(id))) throw badRequest('Um ou mais produtos não existem ou estão inativos.')
    const mix = new Set(clientMix(state.catalog, visit.client.id).map((p) => p.id))
    if (check && mix.size > 0 && productIds.some((id) => !mix.has(id))) {
      throw badRequest('Só é possível marcar produtos que este cliente compra.', 'PRODUTO_FORA_DO_MIX')
    }
    const task = input.taskId ? (visit.tasks ?? []).find((t) => t.id === input.taskId) : undefined
    if (check && input.taskId && !task) throw badRequest('Atividade extra não encontrada para este cliente.')

    const takenAt = time(input.takenAt) <= at.getTime() ? input.takenAt : now
    const photo: Photo = {
      id: input.photoId,
      visitId: visit.id,
      type: input.photoType,
      taskId: input.taskId ?? null,
      url: input.uri,
      takenAt,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      notes: input.notes ?? null,
      meta: input.meta ?? null,
      products: productIds.flatMap((id) => (byId.has(id) ? [productRef(byId.get(id)!)] : [])),
    }
    visit.photos = [...photos, photo].sort((a, b) => time(a.takenAt) - time(b.takenAt))
    if (input.photoType === 'DEPOIS') resetRupture(visit)
    // A foto da atividade extra conclui a atividade
    if (task && !task.done) {
      task.done = true
      task.completedAt = now
      task.notes = input.notes ?? null
    }
    return photo
  }

  function setPhotoProducts(photoId: string, productIds: string[]) {
    const { visit, photo } = findPhoto(day, photoId)
    if (check) assertInProgress(visit)
    if (check) assertNotOnLunch(day)
    if (photo.type !== 'DEPOIS') throw badRequest('Produtos só são identificados nas fotos de depois.')
    if (check && rules.enforceVisitSequence && !visit.photosWaived && productIds.length === 0) {
      throw ruleViolation('Marque ao menos um produto que aparece na foto.', 'PRODUTOS_NAO_IDENTIFICADOS')
    }
    const byId = productsById(state.catalog)
    const marked = new Map((photo.products ?? []).map((p) => [p.id, p]))
    const ids = [...new Set(productIds)]
    const added = ids.filter((id) => !marked.has(id))
    if (check && added.some((id) => !byId.has(id))) throw badRequest('Um ou mais produtos não existem ou estão inativos.')
    const mix = new Set(clientMix(state.catalog, visit.client.id).map((p) => p.id))
    if (check && mix.size > 0 && added.some((id) => !mix.has(id))) throw badRequest('Só é possível marcar produtos que este cliente compra.', 'PRODUTO_FORA_DO_MIX')
    photo.products = ids.flatMap((id) => (marked.has(id) ? [marked.get(id)!] : byId.has(id) ? [productRef(byId.get(id)!)] : []))
    resetRupture(visit)
    return photo
  }

  function deletePhoto(photoId: string) {
    const { visit, photo } = findPhoto(day, photoId)
    if (check && visit.status !== 'EM_ATENDIMENTO') throw conflict('Só é possível apagar fotos durante o atendimento.', 'STATUS_INVALIDO')
    if (check && photo.type === 'FACHADA') throw conflict('A foto da fachada registra a abertura do atendimento e não pode ser apagada.', 'FOTO_FACHADA')
    const photos = visit.photos ?? []
    if (check && photo.type === 'ANTES' && rules.enforceVisitSequence && !visit.photosWaived) {
      const before = photos.filter((p) => p.type === 'ANTES').length
      const after = photos.filter((p) => p.type === 'DEPOIS').length
      if (before === 1 && after > 0) throw ruleViolation('Apague as fotos de depois antes de apagar a única foto de antes.', 'SEQUENCIA')
    }
    visit.photos = photos.filter((p) => p.id !== photoId)
    if (photo.type === 'DEPOIS') resetRupture(visit)
    // Sem foto, a atividade que exige foto volta a ficar pendente
    if (photo.taskId) {
      const task = (visit.tasks ?? []).find((t) => t.id === photo.taskId)
      if (task?.requiresPhoto && !visit.photos.some((p) => p.taskId === photo.taskId)) {
        task.done = false
        task.completedAt = null
        task.notes = null
      }
    }
    return { ok: true }
  }

  function completeTask(visitId: string, taskId: string, notes?: string) {
    const visit = findVisit(day, visitId)
    if (check) assertInProgress(visit)
    if (check) assertNotOnLunch(day)
    const task = (visit.tasks ?? []).find((t) => t.id === taskId)
    if (!task) throw notFound('Atividade extra')
    if (check && task.requiresPhoto && !visit.photosWaived) throw ruleViolation('Esta atividade exige foto: conclua tirando a foto da atividade.', 'FOTO_OBRIGATORIA')
    task.done = true
    task.completedAt = now
    task.notes = notes?.trim() || null
    return visit
  }

  function confirmStock(visitId: string) {
    const visit = findVisit(day, visitId)
    if (check) assertInProgress(visit)
    if (check) assertNotOnLunch(day)
    if (!modulesOf(visit).includes('ESTOQUE')) throw ruleViolation('Este atendimento não tem a etapa de contagem de estoque.', 'ETAPA_INEXISTENTE')
    visit.stockConfirmedAt ??= now
    return visit
  }

  function confirmRupture(visitId: string, productIds: string[]) {
    const visit = findVisit(day, visitId)
    if (check) assertInProgress(visit)
    if (check) assertNotOnLunch(day)
    if (check) assertPhotoStep(visit)
    const progress = visitProgress({ ...visit, ruptureConfirmedAt: null }, rules)
    const before = progress.missing.filter((m) => m !== 'RUPTURA' && m !== 'ESTOQUE')
    if (check && progress.enforced && before.length > 0) {
      throw ruleViolation(`Antes de confirmar a ruptura, ${before.map((m) => stepMessages[m]).join(', ')}.`, 'SEQUENCIA', { missing: before })
    }
    const { missing } = ruptureInfo(state, visitId)
    const expected = new Set(missing.map((p) => p.id))
    if (check && (productIds.length !== expected.size || productIds.some((id) => !expected.has(id)))) {
      throw conflict('A lista de produtos mudou. Atualize a tela e confirme de novo.', 'LISTA_MUDOU', { missing })
    }
    const byId = productsById(state.catalog)
    visit.ruptures = check ? missing : productIds.flatMap((id) => (byId.has(id) ? [productRef(byId.get(id)!)] : []))
    visit.ruptureConfirmedAt = now
    return visit
  }

  function justify(visitId: string, input: { reasonId: string; text?: string; latitude?: number; longitude?: number }) {
    const visit = findVisit(day, visitId)
    assertToday()
    if (check && visit.status !== 'PENDENTE' && visit.status !== 'EM_ATENDIMENTO') throw conflict('Esta visita já foi finalizada.', 'STATUS_INVALIDO')
    if (check && visit.origin === 'ADIANTADA' && visit.status === 'PENDENTE') {
      throw conflict('Este cliente foi adiantado de outro dia: se não for atendê-lo hoje, devolva-o para o dia dele, sem justificativa.', 'CLIENTE_ADIANTADO')
    }
    const reason = day.reasons.find((r) => r.id === input.reasonId)
    if (!reason) throw badRequest('Motivo de justificativa inválido.')
    const text = input.text?.trim() ?? ''
    if (check && text.length < rules.justificationMinLength) {
      throw ruleViolation(`Descreva a justificativa com pelo menos ${rules.justificationMinLength} caracteres.`, 'JUSTIFICATIVA_CURTA')
    }

    // Cliente fechado depois do almoço: a justificativa é a volta do almoço e precisa ser feita na cerca deste cliente ou
    // na do próximo cliente do roteiro
    const lunch = onLunch(day)
    if (check && lunch) {
      assertLunchMinimum(day, at)
      if (input.latitude == null || input.longitude == null) {
        throw ruleViolation('Ative o GPS: a volta do almoço precisa confirmar que você está no cliente.', 'LOCALIZACAO_OBRIGATORIA')
      }
      const here = { latitude: input.latitude, longitude: input.longitude }
      const distanceTo = (c: Client) => {
        const point = clientPoint(c)
        return distanceMeters(here.latitude, here.longitude, point.latitude, point.longitude)
      }
      const inside = (v: Visit) => geofenceExemptFor(day, v) || distanceTo(v.client) <= rules.geofenceRadiusMeters
      let allowed = geofenceWaivedFor(day, visit) || inside(visit)
      if (!allowed) {
        const others = day.visits.filter((v) => v.status === 'PENDENTE' && v.id !== visit.id).sort((a, b) => a.position - b.position)
        const next = others.find((o) => o.position > visit.position) ?? others[0]
        allowed = !!next && inside(next)
      }
      if (!allowed) {
        const distance = distanceTo(visit.client)
        throw ruleViolation(
          `Você está a ${formatMeters(distance)} do cliente. Durante o almoço, a justificativa (volta do almoço) precisa ser feita na cerca deste cliente ou do próximo cliente do roteiro.`,
          'FORA_DA_CERCA',
          { distance: Math.round(distance), radius: rules.geofenceRadiusMeters },
        )
      }
    }

    // A justificativa durante o almoço encerra o almoço
    if (lunch) day.workDay!.lunchEndedAt = now
    visit.status = 'JUSTIFICADA'
    visit.justification = { reasonId: reason.id, reason: reason.label, text, at: now }
    return visit
  }

  function startLunch() {
    if (check && !rules.lunchBreakEnabled) throw forbidden('O bloqueio de almoço está desativado nas regras.', 'ALMOCO_DESATIVADO')
    const workDay = day.workDay
    if (!workDay) throw conflict('O roteiro de hoje ainda não foi carregado.')
    assertToday()
    if (check && dayClosed(day)) throw conflict('O roteiro de hoje já foi encerrado.', 'ROTEIRO_ENCERRADO')
    if (check && !workDay.startedAt) throw conflict('O almoço só pode ser aberto depois do primeiro atendimento do dia.', 'ROTEIRO_NAO_INICIADO')
    if (check && workDay.lunchStartedAt) throw conflict('O almoço de hoje já foi registrado.', 'ALMOCO_JA_FEITO')
    const open = day.visits.find((v) => v.status === 'EM_ATENDIMENTO')
    if (check && open) throw conflict(`Encerre o atendimento em ${open.client.name} antes de sair para o almoço.`, 'ATENDIMENTO_EM_ANDAMENTO', { visitId: open.id })
    workDay.lunchStartedAt = now
    return { ...workDay }
  }

  function addExtra(visitId: string, clientId: string) {
    const same = day.visits.find((v) => v.id === visitId)
    if (same) return { ...same, reopened: false }
    assertToday()
    if (check && !rules.allowExtraVisits) throw forbidden('A inclusão de clientes extras está desativada nas regras.', 'EXTRA_DESATIVADO')
    const client = state.catalog?.clients.find((c) => c.id === clientId) ?? day.visits.find((v) => v.client.id === clientId)?.client
    if (!client) throw notFound('Cliente')
    clientPoint(client)
    const closed = dayClosed(day)
    // Incluir um cliente com o roteiro encerrado reabre o roteiro: isso o servidor faz, com internet
    if (check && opts.offline && closed) {
      throw needsInternet('O roteiro de hoje já foi encerrado. Para incluir um cliente e reabrir o roteiro é preciso internet.')
    }
    const existing = day.visits.find((v) => v.client.id === clientId && ['PENDENTE', 'EM_ATENDIMENTO', 'CONCLUIDA'].includes(v.status))
    if (check && existing) {
      throw conflict(
        existing.status === 'CONCLUIDA'
          ? `Você já atendeu ${client.name} hoje. Para voltar a ele, reabra o atendimento e continue de onde parou.`
          : `${client.name} já está no seu roteiro de hoje.`,
        'CLIENTE_NO_ROTEIRO',
        { visitId: existing.id, status: existing.status },
      )
    }
    // Cliente justificado hoje e agora refeito: a visita justificada volta a ser pendente, e isso também é do servidor
    if (check && opts.offline && day.visits.some((v) => v.client.id === clientId && v.status === 'JUSTIFICADA')) {
      throw needsInternet(`${client.name} foi justificado hoje. Para incluir de novo um cliente justificado é preciso internet.`)
    }
    const visit = newExtraVisit(day, visitId, client)
    day.visits.push(visit)
    return { ...visit, reopened: false }
  }

  function removeExtra(visitId: string) {
    const visit = findVisit(day, visitId)
    if (check && visit.origin !== 'EXTRA') {
      throw forbidden('Somente clientes extras podem ser removidos. Para tirar um cliente do roteiro, justifique ou peça substituição.', 'NAO_EXTRA')
    }
    if (check && visit.status !== 'PENDENTE') throw conflict('Este atendimento já foi iniciado e não pode ser removido.', 'STATUS_INVALIDO')
    day.visits = day.visits.filter((v) => v.id !== visitId)
    return { ok: true }
  }

  function endDay(justifications: DayJustification[]) {
    const workDay = day.workDay
    if (!workDay) throw conflict('O roteiro de hoje ainda não foi carregado.')
    assertToday()
    if (check && dayClosed(day)) throw conflict('O roteiro de hoje já foi encerrado.', 'ROTEIRO_ENCERRADO')
    if (check && day.visits.some((v) => v.status === 'EM_ATENDIMENTO')) {
      throw conflict('Finalize o atendimento em andamento antes de encerrar o roteiro.', 'ATENDIMENTO_EM_ANDAMENTO')
    }
    // Adiantados sem atendimento voltam para o dia deles (o servidor faz o mesmo): não entram nas justificativas
    const advancedBack = new Set(day.visits.filter((v) => v.status === 'PENDENTE' && v.origin === 'ADIANTADA').map((v) => v.id))
    justifications = justifications.filter((j) => !advancedBack.has(j.visitId))
    const pending = day.visits.filter((v) => v.status === 'PENDENTE' && !advancedBack.has(v.id))
    const byVisit = new Map(justifications.map((j) => [j.visitId, j]))
    if (check && justifications.some((j) => !pending.some((v) => v.id === j.visitId))) {
      throw conflict('Uma das visitas justificadas não está mais pendente. Atualize o roteiro.', 'ROTEIRO_MUDOU')
    }
    const missing = pending.filter((v) => !byVisit.has(v.id))
    if (check && rules.requireCompleteRouteToEnd && missing.length > 0) {
      throw ruleViolation(
        `O roteiro ainda tem ${missing.length} ${missing.length === 1 ? 'cliente sem atendimento' : 'clientes sem atendimento'}. Para encerrar agora, justifique cada um.`,
        'ROTEIRO_INCOMPLETO',
        { pending: missing.map((v) => ({ visitId: v.id, position: v.position, clientName: v.client.name })) },
      )
    }
    for (const j of justifications) {
      if (!day.reasons.some((r) => r.id === j.reasonId)) throw badRequest('Motivo de justificativa inválido.')
      if (check && (j.text?.trim().length ?? 0) < rules.justificationMinLength) {
        const client = pending.find((v) => v.id === j.visitId)?.client.name
        throw ruleViolation(`Descreva a justificativa de ${client} com pelo menos ${rules.justificationMinLength} caracteres.`, 'JUSTIFICATIVA_CURTA', { visitId: j.visitId })
      }
    }

    // Ponto de fim = última atividade em campo, calculada antes das justificativas feitas no encerramento
    const lastActivity = lastActivityAt(day)
    for (const j of justifications) {
      const visit = pending.find((v) => v.id === j.visitId)
      if (!visit) continue
      visit.status = 'JUSTIFICADA'
      visit.justification = { reasonId: j.reasonId, reason: day.reasons.find((r) => r.id === j.reasonId)?.label ?? null, text: (j.text ?? '').trim(), at: now }
    }
    day.visits = day.visits.filter((v) => !advancedBack.has(v.id))
    workDay.endedAt = lastActivity ?? now
    workDay.closedAt = now
    if (onLunch(day)) workDay.lunchEndedAt = now
    return { ...workDay }
  }

  function justifyLate(items: DayJustification[]) {
    const late = state.late
    if (!late) throw needsInternet('A lista dos clientes de dias anteriores ainda não foi baixada. Conecte à internet para justificar.')
    if (items.length === 0) throw badRequest('Nenhuma justificativa enviada.')
    const min = late.justificationMinLength
    const listed = new Map(late.days.flatMap((d) => d.visits.map((v) => [v.id, v] as const)))
    if (check && items.some((i) => !listed.has(i.visitId))) throw conflict('Um dos clientes não está mais pendente. Atualize a lista.', 'ROTEIRO_MUDOU')
    for (const item of items) {
      if (!late.reasons.some((r) => r.id === item.reasonId)) throw badRequest('Motivo de justificativa inválido.')
      if (check && (item.text?.trim().length ?? 0) < min) {
        const client = listed.get(item.visitId)?.client.name ?? 'cliente'
        throw ruleViolation(`Descreva a justificativa de ${client} com pelo menos ${min} caracteres.`, 'JUSTIFICATIVA_CURTA', { visitId: item.visitId })
      }
    }
    const done = new Set(items.map((i) => i.visitId))
    late.days = late.days.map((d) => ({ ...d, visits: d.visits.filter((v) => !done.has(v.id)) })).filter((d) => d.visits.length > 0)
    late.count = late.days.reduce((sum, d) => sum + d.visits.length, 0)
    day.lateJustifications = late.count
    return { justified: items.length, remaining: late.count }
  }
}
