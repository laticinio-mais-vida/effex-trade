// Tipos das respostas da API (apps/api/src/services/serializers.ts e rotas)

export type Role = 'ADMIN' | 'SUPERVISOR' | 'VENDEDOR' | 'PROMOTOR'
export type VisitStatus = 'PENDENTE' | 'EM_ATENDIMENTO' | 'CONCLUIDA' | 'JUSTIFICADA' | 'CANCELADA'
export type VisitOrigin = 'ROTEIRO' | 'EXTRA' | 'SUBSTITUICAO' | 'PONTUAL' | 'ADIANTADA'
/** Etapas do atendimento: padrão (fotos antes, depois e ruptura), atividades extras e contagem de estoque. */
export type VisitModule = 'FOTOS' | 'ATIVIDADES' | 'ESTOQUE'
export type TaskRecurrence = 'TODA_VISITA' | 'PONTUAL' | 'SEMANAL' | 'QUINZENAL' | 'MENSAL'
/** Frequência do cliente no roteiro fixo. DIAS: de X em X dias; SEMANAS: pulando X semanas. */
export type FrequencyType = 'SEMANAL' | 'QUINZENAL' | 'MENSAL' | 'DIAS' | 'SEMANAS'
/** startDate: primeira visita (referência de quinzenal, mensal e personalizado); semanal não tem. */
export type Frequency = { type: FrequencyType; interval: number | null; startDate: string | null }
export type PhotoType = 'FACHADA' | 'ANTES' | 'DEPOIS' | 'RUPTURA' | 'VENCIMENTO' | 'ATIVIDADE_EXTRA'
export type AuditStatus = 'APROVADA' | 'REPROVADA'
export type ReviewVerdict = 'CORRETA' | 'INCORRETA'
export type RequestStatus = 'PENDENTE' | 'APROVADA' | 'NEGADA' | 'CANCELADA'

export interface User {
  id: string
  name: string
  login: string
  email: string | null
  phone: string | null
  role: Role
  active: boolean
  supervisorId: string | null
  supervisor?: { id: string; name: string } | null
}

/** Clientes que chegam ao app sempre têm localização (a API não deixa entrar em roteiro sem ela). */
export interface Client {
  id: string
  /** Nome fantasia */
  name: string
  /** Razão social */
  legalName: string | null
  city: string | null
  state: string | null
  latitude: number
  longitude: number
  /** Dispensado da cerca eletrônica (cadastro do cliente): check-in e check-out de qualquer lugar. Opcional: API antiga não manda. */
  geofenceExempt?: boolean
}

export interface Product {
  id: string
  code: string
  name: string
  brand: string | null
}

/** Produto na lista de identificação: só os do mix do cliente (todos inMix: o que ele comprou nos últimos 2 meses, pelo ERP); sem mix vem o catálogo inteiro. */
export interface ProductOption extends Product {
  category: string | null
  inMix: boolean
}

export interface Photo {
  id: string
  visitId: string
  type: PhotoType
  taskId: string | null
  url: string
  takenAt: string
  latitude: number | null
  longitude: number | null
  notes: string | null
  meta: Record<string, unknown> | null
  /** Produtos identificados (fotos de depois). */
  products?: Product[]
}

export type VisitStep = 'ANTES' | 'DEPOIS' | 'PRODUTOS' | 'RUPTURA' | 'ESTOQUE' | 'CHECKOUT'

/** Sequência obrigatória do atendimento: fachada -> antes -> depois com produtos -> ruptura -> check-out. */
export interface VisitProgress {
  /** A sequência de fotos vale nesta visita (estrutura com a etapa padrão, regra ligada e fotos não dispensadas). */
  enforced: boolean
  stockConfirmed?: boolean
  facade: boolean
  before: number
  after: number
  afterWithoutProducts: number
  ruptureConfirmed: boolean
  missing: VisitStep[]
  next: VisitStep
}

export interface RuptureInfo {
  mixSize: number
  hasMix: boolean
  identified: Product[]
  missing: Product[]
  confirmedAt: string | null
  confirmed: Product[]
}

/** Atividade extra. Ao reabrir o cliente, as atividades já feitas continuam feitas. */
export interface VisitTask {
  id: string
  title: string
  description: string | null
  recurrence?: TaskRecurrence
  requiresPhoto: boolean
  /** Obrigatória: o check-out só sai com ela concluída. */
  required: boolean
  done: boolean
  completedAt: string | null
  notes: string | null
}

/** Uma abertura do atendimento. O cliente reaberto no dia tem mais de uma; o tempo no cliente é a soma. */
export interface VisitSession {
  checkinAt: string
  checkoutAt: string | null
  autoClosed: boolean
}

export interface Visit {
  id: string
  date: string
  position: number
  origin: VisitOrigin
  status: VisitStatus
  /** Estrutura do atendimento. */
  modules?: VisitModule[]
  /** Promotor confirmou a contagem de estoque (etapa feita fora do app). */
  stockConfirmedAt?: string | null
  client: Client
  checkinAt: string | null
  checkinDistance: number | null
  checkoutAt: string | null
  /** Cerca liberada pelo supervisor neste cliente: libera o check-out e a atualização da localização do cliente. */
  geofenceWaived: boolean
  /** Check-in fora do raio aceito porque o cliente está dispensado da cerca. */
  checkinWithoutGeofence?: boolean
  /** Check-in fora da cerca sem liberação: o check-out espera o supervisor liberar a cerca. */
  checkinOutsideGeofence?: boolean
  /** Localização do cliente atualizada pelo promotor neste atendimento. */
  clientLocationUpdatedAt?: string | null
  photosWaived: boolean
  /**
   * Fora da ordem do roteiro: liberado pelo supervisor ou com a ordem desligada no roteiro (routeOrderOff). Pode ser
   * atendido a qualquer momento.
   */
  routeOrderWaived?: boolean
  /** Cerca eletrônica desligada neste cliente (botão do cliente; a do dia vem no dia). Já vem também em client.geofenceExempt. */
  geofenceOff?: boolean
  /** Ordem do roteiro desligada neste cliente; já vem também em routeOrderWaived. */
  routeOrderOff?: boolean
  /** Cliente dispensado da cerca no cadastro (client.geofenceExempt junta este com os botões de cerca). */
  clientGeofenceExempt?: boolean
  /** Encerrado pelo sistema ao abrir o próximo atendimento (saída = última foto). */
  autoClosed?: boolean
  ruptureConfirmedAt?: string | null
  ruptures?: Product[]
  progress?: VisitProgress
  sessions?: VisitSession[]
  justification: { reasonId: string | null; reason: string | null; text: string | null; at: string } | null
  notes: string | null
  replacesVisitId: string | null
  photos?: Photo[]
  requests?: { id: string; type: string; status: RequestStatus; createdAt: string; decisionNote: string | null }[]
  tasks?: VisitTask[]
  /** Incluída pelo supervisor como visita pontual, com o recado dele. */
  scheduled?: { id: string; note: string | null; createdBy: string }
  /** Cliente adiantado de outro dia do roteiro (origem ADIANTADA): a data de onde ele veio. */
  advancedFrom?: string | null
}

/** Cliente deste dia que foi adiantado e atendido num dia anterior (aparece como feito; dá para abrir de novo). */
export interface AdvancedClient {
  id: string
  client: { id: string; name: string; city: string | null; state?: string | null }
  /** Dia em que foi atendido */
  doneOn: string
  /** Como ficou o atendimento lá */
  status: VisitStatus | null
}

/** Um dos próximos dias que o promotor pode adiantar. */
export interface AdvanceDay {
  date: string
  /** "quarta, 23/12" */
  label: string
  clients: { id: string; name: string; city: string | null; state?: string | null }[]
  /** Clientes do dia que já estão no roteiro de hoje (ficam no dia deles) */
  alreadyToday: number
  /** Já adiantado: quantos clientes e em que dia foram feitos */
  advanced: { count: number; doneOn: string[] } | null
  pendingRequestId: string | null
}

export interface AdvanceWindow {
  today: string
  daysAhead: number
  days: AdvanceDay[]
}

/** Resposta do check-in ou da reabertura: a visita aberta e os atendimentos esquecidos que foram encerrados. */
export interface CheckinResult extends Visit {
  /** true quando foi uma reabertura de cliente já atendido. */
  reopened?: boolean
  autoClosedVisits?: { visitId: string; clientName: string; checkoutAt: string }[]
  /** Preenchido quando esta abertura foi a volta do almoço. */
  lunchEndedAt?: string | null
  /** Abriu fora da cerca: o check-out espera a liberação do supervisor (o pedido vai sozinho). */
  outsideGeofence?: { distance: number; radius: number } | null
  /** Desvios de tempo do momento e limites para as notificações. */
  timing?: Timing
}

/** Resposta do check-out. */
export interface CheckoutResult extends Visit {
  /** Preenchido quando o check-out abriu o almoço sozinho (depois do horário das regras, sem almoço no dia). */
  lunchStartedAt?: string | null
  timing?: Timing
}

export interface DayRules {
  geofenceRadiusMeters: number
  enforceRouteOrder: boolean
  requireFacadePhotoOnCheckin: boolean
  enforceVisitSequence: boolean
  /** Aviso se a foto de depois sair antes deste tempo desde a foto de antes (0 = desligado). */
  afterPhotoWarningMinutes: number
  lunchBreakEnabled: boolean
  /** A volta do almoço (abrir, reabrir ou justificar cliente) só depois deste tempo (min) desde o início (0 = desligado). */
  lunchMinMinutes?: number
  /** Almoço acima deste tempo (min) gera alerta ao supervisor (0 = desligado). */
  lunchAlertMinutes?: number
  /** A partir desta hora, o check-out de quem não abriu o almoço abre o almoço sozinho (0 = desligado). */
  autoLunchHour?: number
  requireCompleteRouteToEnd: boolean
  autoCloseForgottenVisit: boolean
  requireGeofenceOnCheckout: boolean
  blockMockedLocation: boolean
  maxLocationAccuracyMeters: number
  allowExtraVisits: boolean
  minVisitMinutes: number
  justificationMinLength: number
  /** Intervalo de envio da posição (min) dentro da loja e com o promotor parado. */
  trackingIntervalMinutes: number
  /** Fora da loja: guarda a posição a cada tantos segundos andando (API antiga não manda: 30). */
  trackingMovingSeconds?: number
  /** Fora da loja: guarda a posição a cada tantos metros andados (API antiga não manda: 200). */
  trackingMovingMeters?: number
}

export interface Day {
  date: string
  isToday: boolean
  /**
   * startedAt = ponto de início (abertura do primeiro atendimento); endedAt = ponto de fim (última atividade);
   * closedAt = quando o roteiro foi encerrado. Almoço: da abertura até a volta (abertura ou justificativa do próximo cliente).
   */
  workDay: {
    id: string
    startedAt: string | null
    endedAt: string | null
    closedAt?: string | null
    lunchStartedAt?: string | null
    lunchEndedAt?: string | null
    /** Última vez que o promotor reabriu o roteiro depois de encerrado (incluindo um cliente) */
    reopenedAt?: string | null
    /** Supervisor liberou o dia inteiro da ordem do roteiro (rules.enforceRouteOrder já vem desligado). */
    routeOrderWaived?: boolean
    /** Supervisor liberou a cerca eletrônica no dia inteiro. */
    geofenceWaived?: boolean
    /**
     * Botões do dia desligados (no roteiro fixo ou só hoje, pelo supervisor): cerca eletrônica (já vem em client.geofenceExempt de cada visita), ordem do
     * roteiro (rules.enforceRouteOrder já vem desligado) e almoço automático (rules.autoLunchHour já vem 0).
     */
    geofenceOff?: boolean
    routeOrderOff?: boolean
    autoLunchOff?: boolean
  } | null
  rules: DayRules
  nextVisitId: string | null
  inProgressVisitId: string | null
  visits: Visit[]
  /** Clientes deste dia adiantados e atendidos num dia anterior (API antiga não manda) */
  advanced?: AdvancedClient[]
  reasons: { id: string; label: string }[]
  /** Clientes de dias anteriores sem atendimento e sem justificativa: maior que zero, o app trava até justificar */
  lateJustifications?: number
}

export interface PermissionRequest {
  id: string
  type: string
  typeLabel: string
  status: RequestStatus
  date: string
  promotor: { id: string; name: string }
  visit: {
    id: string
    position: number
    status: VisitStatus
    client: { id: string; name: string; city: string | null; latitude?: number | null; longitude?: number | null }
  } | null
  payload: Record<string, any> | null
  reason: string | null
  /** Onde o promotor estava ao pedir (no pedido automático da cerca, a posição do check-in) */
  latitude?: number | null
  longitude?: number | null
  createdBy: { id: string; name: string; role: Role }
  createdAt: string
  decidedBy: { id: string; name: string } | null
  decidedAt: string | null
  decisionNote: string | null
}

export interface PermissionTypeDef {
  type: string
  label: string
  description: string
  needsVisit: boolean
}

export interface Audit {
  id: string
  status: AuditStatus
  justification: string | null
  createdAt: string
  auditor: { id: string; name: string; role: Role }
  review: { verdict: ReviewVerdict; comment: string | null; supervisor: { id: string; name: string }; createdAt: string } | null
}

export interface AuditPhoto extends Photo {
  visit: { id: string; date: string; checkinAt: string | null; checkoutAt: string | null }
  client: { id: string; name: string; city: string | null }
  promotor: { id: string; name: string }
  myAudit: Audit | null
  otherAudits: Audit[]
}

export interface VendorAudit {
  id: string
  status: AuditStatus
  justification: string | null
  createdAt: string
  vendedor: { id: string; name: string }
  review: { verdict: ReviewVerdict; comment: string | null; supervisor: { id: string; name: string }; createdAt: string } | null
  photo: Photo
  visit: { id: string; date: string }
  client: { id: string; name: string; city: string | null }
  promotor: { id: string; name: string }
}

export interface Paged<T> {
  total: number
  page: number
  pageSize: number
  items: T[]
}

/** Alerta ao supervisor (ex.: ALMOCO_LONGO = almoço acima do limite). "Aberto" = ainda sem "ciente". */
export interface SupervisorAlert {
  id: string
  type: string
  message: string
  promotor: { id: string; name: string; phone: string | null }
  createdAt: string
  resolvedAt: string | null
  acknowledgedAt: string | null
  acknowledgedBy: { id: string; name: string } | null
  lunchStartedAt: string | null
  lunchEndedAt: string | null
}

export type ContestStatus = 'PENDENTE' | 'ACEITA' | 'NEGADA'

/** Contestação do promotor sobre uma foto reprovada. */
export interface ContestInfo {
  id: string
  status: ContestStatus
  /** Explicação do promotor */
  reason: string
  /** Resposta do supervisor (obrigatória quando nega) */
  response: string | null
  createdAt: string
  decidedAt: string | null
  decidedBy: { id: string; name: string } | null
}

/** Foto reprovada na aba Recusadas do promotor (GET /promotor/rejected). */
export interface RejectedPhoto extends Photo {
  visit: { id: string; date: string }
  client: { id: string; name: string; city: string | null }
  /** Reprovações que valem (sem as do vendedor que o supervisor conferiu como incorretas) */
  rejections: { id: string; auditor: { name: string; role: Role }; justification: string | null; at: string }[]
  contest: ContestInfo | null
  canContest: boolean
}

export interface RejectedList {
  windowDays: number
  limitPerDay: number
  usedToday: number
  remainingToday: number
  items: RejectedPhoto[]
}

/** Contestação em Fotos > Contestações do supervisor (GET /supervisor/contests). */
export interface SupervisorContest extends ContestInfo {
  promotor: { id: string; name: string }
  photo: Photo
  visit: { id: string; date: string }
  client: { id: string; name: string; city: string | null }
  /** Todas as auditorias da foto */
  audits: Audit[]
}

export interface SupervisorSummary {
  /** Desvios de tempo da equipe ainda sem ciente */
  pendingTimeFlags?: number
  pendingRequests: number
  pendingVendorAudits: number
  /** Contestações de fotos esperando decisão (API antiga não manda) */
  pendingContests?: number
  /** Alertas sem "ciente" */
  openAlerts?: number
  /** Justificativas dos promotores esperando avaliação (API antiga não manda) */
  pendingJustifications?: number
}

/** Justificativa de um promotor na lista de avaliação do supervisor (e do admin). */
export interface JustificationItem {
  /** Id da visita justificada */
  id: string
  date: string
  promotor: { id: string; name: string }
  client: { id: string; name: string; city: string | null }
  reason: { id: string; label: string } | null
  text: string | null
  justifiedAt: string | null
  /** Justificada depois do dia da visita */
  late: boolean
  review: { decision: 'ACEITA' | 'RECUSADA'; note: string | null; decidedBy: { id: string; name: string; role: Role }; decidedAt: string } | null
  /** Decisão do administrador: o supervisor não muda */
  locked: boolean
}

export interface JustificationList extends Paged<JustificationItem> {
  reasons: { id: string; label: string }[]
  promotores: { id: string; name: string }[]
}

export interface Team {
  promotores: {
    id: string
    name: string
    today: { total: number; done: number; justified: number; pending: number; inProgress: number }
    /** Atendimento aberto agora */
    currentVisit?: { clientName: string; since: string | null } | null
    lunch?: { start: string; end: string | null; overdue: boolean } | null
    workStart?: string | null
    dayClosed?: boolean
    /** Última localização recebida hoje */
    lastPingAt?: string | null
  }[]
  vendedores: { id: string; name: string; pendingReviews: number }[]
}

export interface SupervisorDay {
  promotor: { id: string; name: string }
  date: string
  workDay: {
    startedAt: string | null
    endedAt: string | null
    closedAt?: string | null
    routeOrderWaived?: boolean
    geofenceWaived?: boolean
    /** Botões do dia desligados (vindos do roteiro fixo ou mudados só hoje pelo supervisor) */
    geofenceOff?: boolean
    routeOrderOff?: boolean
    autoLunchOff?: boolean
  } | null
  /** A ordem do roteiro é obrigatória neste dia pelas regras do promotor e pelo botão do dia (sem contar liberações). */
  routeOrderEnforced?: boolean
  /** O que as Regras do promotor dizem sobre os botões do dia: raio da cerca, dias com ordem, hora do almoço automático (0 = sem) */
  rulesContext?: { geofenceRadiusMeters: number; orderWeekdays: number[]; autoLunchHour: number }
  visits: Visit[]
  /** Clientes deste dia que o promotor adiantou e atendeu num dia anterior (API antiga não manda) */
  advanced?: AdvancedClient[]
  /** Visitas pontuais de hoje em diante (as de hoje também estão em visits). */
  scheduled?: ScheduledVisit[]
  /** Até quantos dias à frente dá para agendar uma visita pontual. */
  scheduleDaysAhead?: number
  /** Roteiro fixo: em que dias da semana cada cliente está e com que frequência. */
  route?: { clientId: string; weekday: number; frequency: Frequency; modules: VisitModule[] }[]
}

// ---------- Roteiro fixo (GET /admin/routes/:id, o mesmo do painel; aceita o supervisor nos promotores dele) ----------
/** Cliente num dia da semana do roteiro fixo, com a frequência, a estrutura e os botões de cerca e ordem (ligado = vale). */
export type RouteClient = Client & {
  frequency: Frequency
  modules: VisitModule[]
  geofence: boolean
  routeOrder: boolean
  outsideArea?: boolean
  /** Inativo no cadastro (ou no ERP, com erpId): continua podendo estar no roteiro */
  active?: boolean
  erpId?: number | null
  /** ERP: a sincronização atualiza a localização; PAINEL: corrigida à mão, a sincronização não muda mais */
  locationSource?: 'ERP' | 'PAINEL' | null
}
/** Botões do dia da semana: cerca eletrônica, ordem do roteiro e almoço automático (ligado = a regra vale). */
export type RouteDayRules = { geofence: boolean; routeOrder: boolean; autoLunch: boolean }
export type RouteDay = { weekday: number; rules: RouteDayRules; clients: RouteClient[] }
export interface RouteWeek {
  /** areas: cidades do promotor (city null = a UF inteira); só clientes delas entram no roteiro */
  promotor: { id: string; name: string; areas?: { state: string; city: string | null }[] }
  /** Os 7 dias, de domingo (0) a sábado (6) */
  weekdays: RouteDay[]
  /** O que as Regras do promotor dizem sobre os botões: raio da cerca, dias com ordem, hora do almoço automático (0 = sem) */
  rulesContext: { geofenceRadiusMeters: number; orderWeekdays: number[]; autoLunchHour: number }
  /** Datas de hoje em diante em que o cliente foi tirado do roteiro só naquele dia */
  skips: { id: string; clientId: string; date: string }[]
  /** Visitas pontuais de hoje em diante */
  scheduled: ScheduledVisit[]
  scheduleDaysAhead: number
}
/** Atividade extra cadastrada (GET /admin/tasks): clientId/promotorId null = vale para todos. */
export interface ClientTask {
  id: string
  title: string
  description: string | null
  clientId: string | null
  promotorId: string | null
  recurrence: TaskRecurrence
  requiresPhoto: boolean
  required: boolean
  active: boolean
  startDate: string
  endDate: string | null
  /** Atividade escrita numa visita pontual: só daquela visita */
  scheduledVisitId: string | null
}
/** Distâncias entre clientes (POST /admin/route-distances), em metros, na ordem de clientIds. */
export type RouteDistances = { clientIds: string[]; meters: number[][]; source: 'ruas' | 'linha_reta' | 'misto' }
type DayClientRef = { id: string; name: string }
/** O que salvar o roteiro fixo mudou no dia de hoje do promotor (null: o dia de hoje ainda não foi gerado). */
export interface TodayRouteUpdate {
  date: string
  /** O promotor já encerrou o roteiro de hoje: a mudança vale a partir do próximo dia */
  closed: boolean
  added: DayClientRef[]
  removed: DayClientRef[]
  changed: DayClientRef[]
  /** Saíram do roteiro, mas continuam no dia como estão (já atendidos, justificados, em atendimento ou visita pontual) */
  kept: DayClientRef[]
  reordered: boolean
  rules: DayClientRef[]
  dayRules: boolean
}

/** Visita pontual: cliente incluído pelo supervisor num único dia do promotor, fora do roteiro fixo. */
export interface ScheduledVisit {
  id: string
  date: string
  note: string | null
  modules: VisitModule[]
  /** Atividade escrita pelo supervisor para esta visita. */
  activity: { id: string; title: string; requiresPhoto: boolean } | null
  client: Client
  createdBy: { id: string; name: string }
  createdAt: string
  /** Visita do dia, quando o dia já foi gerado (hoje). */
  visit: { id: string; status: VisitStatus } | null
}

// ---------- Relatório de tempos (supervisor) ----------
export type TimeRowState = 'FEITA' | 'EM_ATENDIMENTO' | 'JUSTIFICADA' | 'PENDENTE' | 'NAO_FEITA'

export interface TimeOccurrence {
  date: string
  rowId: string
  /** ROTEIRO = tempo no cliente; DESLOCAMENTO = trajeto até o cliente */
  kind: 'ROTEIRO' | 'DESLOCAMENTO'
  direction: 'ACIMA' | 'ABAIXO'
  clientName: string
  city: string | null
  from: string | null
  to: string | null
  valueSeconds: number
  baseSeconds: number
  diffSeconds: number
  ratio: number
  /** Sem visitas suficientes do próprio grupo: comparado com a média geral */
  fallback: boolean
  reliable: boolean
  veryShort: boolean
  /** Registro na hora do evento: justificativa do promotor e ciente do supervisor */
  flag: { id: string; justification: string | null; justifiedAt: string | null; acknowledgedAt: string | null } | null
}

export interface TimeLiveAlert {
  kind: 'ATENDIMENTO_LONGO' | 'DESLOCAMENTO_LONGO'
  clientName: string | null
  city: string | null
  since: string
  elapsedSeconds: number
  baseSeconds: number
  fallback: boolean
}

export interface TimeNotVisited {
  date: string
  rowId: string
  clientName: string
  city: string | null
  state: TimeRowState
  reason: string | null
  comment: string | null
}

export interface TimePromotorDay {
  key: string
  id: string | null
  name: string
  supervisor: string | null
  total: number
  visited: number
  inProgress: number
  pending: number
  notVisited: number
  clientSeconds: number
  travelSeconds: number
  firstCheckin: string | null
  lastCheckout: string | null
  outsideDay: number
  occurrences: TimeOccurrence[]
  notVisitedList: TimeNotVisited[]
  live: TimeLiveAlert[]
}

export interface TimeReport {
  date: string
  dateTo: string
  source: 'EFFEX' | 'TRADEPRO' | 'MISTO' | null
  isToday: boolean
  generatedAt: string
  baseline: { from: string; to: string; observations: number } | null
  promotores: TimePromotorDay[]
  warnings: string[]
}

/** Desvio de tempo novo, devolvido no check-in e no check-out para avisar o promotor na hora. */
export interface TimingFlag {
  id: string
  kind: 'ROTEIRO' | 'DESLOCAMENTO'
  clientName: string
  city: string | null
  valueSeconds: number
  baseSeconds: number
  diffSeconds: number
}

/** Desvios novos e os limites para agendar a notificação com o app minimizado. */
export interface Timing {
  flags: TimingFlag[]
  /** Atendimento aberto: daqui a quantos segundos ele passa do tempo normal no cliente */
  stayLimit: { visitId: string; clientName: string; afterSeconds: number; baseSeconds: number } | null
  /** Depois da saída: daqui a quantos segundos o deslocamento passa do normal */
  travelLimit: { afterSeconds: number; baseSeconds: number } | null
}

/** O dia do próprio promotor no relatório de tempos. */
export interface PromotorTimeView {
  date: string
  isToday: boolean
  source: 'EFFEX' | 'TRADEPRO' | null
  generatedAt: string
  warnings: string[]
  day: TimePromotorDay | null
}

/** Quanto do km percorrido veio do rastro de GPS: tudo, parte (o resto é rota estimada) ou nada. */
export type GpsCoverage = 'completo' | 'parcial' | 'estimado'

/** Quilometragem do supervisor: um dia de um promotor com deslocamento (GET /supervisor/km). */
export interface KmSummaryDay {
  date: string
  promotor: { id: string; name: string }
  /** Trechos de deslocamento (da saída de um cliente até a chegada no seguinte) */
  legs: number
  /** Km do dia: rota entre clientes + ida e volta de casa; vazio enquanto o dia não foi calculado */
  totalKm: number | null
  /** Km pela rota entre clientes: o caminho mais curto de um cliente ao seguinte, em todos os trechos */
  routeKm: number | null
  /** Ida da casa até o primeiro cliente e volta do último até a casa, pela rota */
  homeKm: number | null
  /** Km percorrido entre clientes (GPS), para comparar; vazio enquanto o dia não foi calculado */
  gpsKm: number | null
  /** Parte do km percorrido que é rota estimada (faltou GPS) */
  gpsEstimatedKm: number | null
  gpsCoverage: GpsCoverage | null
  /** O dia ainda não teve o km calculado (fica fora dos totais) */
  gpsPending: boolean
  /** GPS e rota só dos trechos sem almoço, para a diferença entre os dois (o almoço não conta no GPS) */
  compareGpsKm: number | null
  compareRouteKm: number | null
}

export interface KmSummary {
  from: string
  to: string
  days: KmSummaryDay[]
}

/** [latitude, longitude] */
export type Coord = [number, number]

/** Trecho do trajeto: da saída de um cliente até a chegada no seguinte. */
export interface KmDayLeg {
  /** Abertura que fecha o trecho (onde o km fica gravado) */
  id: string
  from: { visitId: string; position: number; name: string }
  to: { visitId: string; position: number; name: string }
  start: string
  end: string
  /** O almoço caiu no trecho: o tempo de almoço não conta no km percorrido (a rota conta o trecho inteiro) */
  crossesLunch: boolean
  /** Caminho mais curto entre os dois clientes: é o que conta no km do dia */
  routeKm: number | null
  routeSource: 'ruas' | 'linha_reta' | null
  /** Km percorrido (GPS) gravado; vazio enquanto o dia não foi calculado */
  gpsKm: number | null
  gpsEstimatedKm: number | null
  /** Pedaços com pontos do caminho registrado (já sem GPS falso, impreciso, saltos e paradas) */
  runs: Coord[][]
  /** Pedaços sem GPS, completados pela rota estimada */
  gaps: [Coord, Coord][]
}

export interface KmDayHomeEnd {
  visitId: string
  position: number
  name: string
  at: string
  /** Onde fica: só para o administrador */
  point: Coord | null
}

/** Trajeto de um dia de um promotor da equipe (GET /supervisor/km/day). */
export interface KmDay {
  date: string
  promotor: { id: string; name: string }
  /** Ida e volta de casa (pela rota). null: sem casa marcada quando o dia foi calculado */
  home: { point: Coord | null; toFirstKm: number | null; toHomeKm: number | null; first: KmDayHomeEnd; last: KmDayHomeEnd } | null
  /** Quando o km do dia foi gravado (vazio: ainda a calcular) */
  calculatedAt: string | null
  closedAt: string | null
  lunch: { start: string; end: string | null; latitude: number | null; longitude: number | null } | null
  visits: {
    id: string
    position: number
    status: VisitStatus
    checkinAt: string | null
    checkoutAt: string | null
    client: { name: string; latitude: number | null; longitude: number | null }
  }[]
  legs: KmDayLeg[]
  /** Pontos do dia com GPS falso (não contam) */
  fakePings: number
}
