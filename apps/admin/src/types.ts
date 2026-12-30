export type Role = 'ADMIN' | 'SUPERVISOR' | 'VENDEDOR' | 'PROMOTOR'
export type VisitStatus = 'PENDENTE' | 'EM_ATENDIMENTO' | 'CONCLUIDA' | 'JUSTIFICADA' | 'CANCELADA'
export type VisitOrigin = 'ROTEIRO' | 'EXTRA' | 'SUBSTITUICAO' | 'PONTUAL' | 'ADIANTADA'
/** Etapas do atendimento: padrão (fotos antes, depois e ruptura), atividades extras e contagem de estoque */
export type VisitModule = 'FOTOS' | 'ATIVIDADES' | 'ESTOQUE'
export type TaskRecurrence = 'TODA_VISITA' | 'PONTUAL' | 'SEMANAL' | 'QUINZENAL' | 'MENSAL'
export type PhotoType = 'FACHADA' | 'ANTES' | 'DEPOIS' | 'RUPTURA' | 'VENCIMENTO' | 'ATIVIDADE_EXTRA'
export type RequestStatus = 'PENDENTE' | 'APROVADA' | 'NEGADA' | 'CANCELADA'

export type Ref = { id: string; name: string }

export type ProductRef = { id: string; code: string; name: string; brand: string | null }
/** erpId: código interno no ERP (PRODUTOS.ID_PRODUTO); com ele, código e nome vêm do ERP. mixClients: clientes com o produto no mix */
export type Product = ProductRef & { category: string | null; active: boolean; erpId: number | null; mixClients: number }

/** Cidade atendida pelo usuário; sem cidade = a UF inteira. */
export type Area = { state: string; city: string | null }

/** Endereço do promotor (só o administrador recebe) */
export type Address = {
  /** CEP só com os 8 dígitos */
  zip: string | null
  street: string | null
  number: string | null
  complement: string | null
  district: string | null
  city: string | null
  state: string | null
  /** Onde fica a casa no mapa: com ela, o km do dia soma a ida e a volta de casa */
  latitude: number | null
  longitude: number | null
}

export type User = {
  id: string
  name: string
  login: string
  email: string | null
  phone: string | null
  role: Role
  active: boolean
  supervisorId: string | null
  supervisor?: Ref | null
  areas: Area[]
  /** Só do promotor; null sem endereço preenchido */
  address?: Address | null
  /** Só do vendedor: qual vendedor do ERP ele é (a carteira de clientes cujas fotos ele avalia) */
  erpSellerId: number | null
  /** Nome do vendedor do ERP; null sem vendedor ou com um código que saiu da lista do ERP */
  erpSeller: { erpId: number; name: string; active: boolean } | null
  createdAt: string
}

/** Vendedor do ERP (vem na sincronização), para ligar ao usuário vendedor */
export type ErpSeller = {
  erpId: number
  name: string
  fullName: string | null
  /** Situação no ERP */
  active: boolean
  /** Clientes ativos com este vendedor no ERP (a carteira) */
  clients: number
  /** Usuário vendedor ativo já ligado a ele */
  user: Ref | null
}

export type Client = {
  id: string
  /** Nome fantasia */
  name: string
  /** Razão social */
  legalName: string | null
  /** CPF/CNPJ, só dígitos */
  document: string | null
  city: string | null
  state: string | null
  /** Sem localização o cliente não entra em roteiro */
  latitude: number | null
  longitude: number | null
  /** ERP: veio da sincronização, que pode atualizar; PAINEL: editada no painel ou pela planilha, a sincronização não muda */
  locationSource: 'ERP' | 'PAINEL' | null
  active: boolean
  /** Código no ERP: com ele, nome, razão social, cidade, UF e situação vêm da sincronização (só leitura no painel) */
  erpId: number | null
  /** Dispensado da cerca eletrônica: check-in e check-out de qualquer lugar */
  geofenceExempt: boolean
  /** Quando a dispensa foi ligada ou desligada pela última vez, e por quem */
  geofenceExemptAt: string | null
  geofenceExemptBy: string | null
}
export type LocatedClient = Client & { latitude: number; longitude: number }

/** Última sincronização dos clientes com o ERP (pasta sync/ no computador da empresa). */
export type ErpSyncStatus = {
  /** Já existem clientes do ERP: o cadastro manual fica fechado */
  erpActive: boolean
  last: {
    at: string
    sourceModifiedAt: string | null
    total: number
    created: number
    updated: number
    inactivated: number
    reactivated: number
    linked: number
    /** Receberam a localização do ERP nesse envio */
    located: number
    unlocated: number
  } | null
  /** Vendas guardadas: as do último envio que trouxe vendas (null: nenhum trouxe ainda) */
  sales: SalesPeriod | null
}

/** Período das vendas do ERP guardadas no servidor (AAAA-MM-DD) */
export type SalesPeriod = { at: string; from: string; to: string; total: number }

/** Vendas de um cliente no período guardado, vindas do ERP */
export type ClientSales = {
  period: SalesPeriod | null
  /** Notas de venda do cliente no período */
  count: number
  total: number
  lastDate: string | null
  /** Do maior valor para o menor */
  /** code: o código do produto no catálogo (PRODUTOS.CODIGO), o mesmo do mix */
  products: { erpId: number; code: string | null; name: string; unit: string | null; quantity: number; value: number; purchases: number; lastDate: string }[]
  /** Da mais recente para a mais antiga */
  sales: { id: number; date: string; invoice: string | null; total: number; items: { erpId: number; name: string; unit: string | null; quantity: number; value: number }[] }[]
}

/** Cidade com clientes cadastrados */
export type ClientCity = { state: string; city: string; clients: number }

export type Paged<T> = { total: number; page: number; pageSize: number; items: T[] }

export type Lookups = {
  promotores: (Ref & { supervisorId: string | null })[]
  vendedores: (Ref & { supervisorId: string | null })[]
  supervisores: Ref[]
  reasons: { id: string; label: string; active: boolean; position: number }[]
  permissionTypes: { type: string; label: string; description: string; needsVisit: boolean }[]
  photoTypes: { value: PhotoType; label: string }[]
}

export type AlertItem = {
  id: string
  type: string
  message: string
  promotor: Ref & { phone: string | null }
  createdAt: string
  resolvedAt: string | null
  acknowledgedAt: string | null
  acknowledgedBy: Ref | null
  lunchStartedAt: string | null
  lunchEndedAt: string | null
}

export type Dashboard = {
  date: string
  promotores: number
  online: number
  visits: { total: number; done: number; justified: number; pending: number; inProgress: number }
  pendingRequests: number
  photosToday: number
  photosUnreviewed: number
  /** Contestações de fotos esperando decisão */
  pendingContests: number
  /** Justificativas dos promotores esperando avaliação */
  pendingJustifications: number
  alerts: AlertItem[]
}

export type Stats = { total: number; done: number; justified: number; pending: number; inProgress: number }

export type MapData = {
  date: string
  generatedAt: string
  refreshSeconds: number
  promotores: (Ref & {
    phone: string | null
    workStart: string | null
    workEnd: string | null
    lunch: { start: string; end: string | null; overdue: boolean } | null
    lastPing: { latitude: number; longitude: number; accuracy: number | null; battery: number | null; mocked: boolean; recordedAt: string } | null
    currentVisit: { id: string; clientName: string; since: string } | null
    stats: Stats
  })[]
  visits: {
    id: string
    promotorId: string
    position: number
    origin: VisitOrigin
    status: VisitStatus
    autoClosed: boolean
    checkinAt: string | null
    checkoutAt: string | null
    justification: { reason: string | null; text: string | null } | null
    client: { id: string; name: string; city: string | null; state: string | null; latitude: number | null; longitude: number | null }
  }[]
  trail: { latitude: number; longitude: number; recordedAt: string }[]
}

export type ReportRow = {
  id: string
  date: string
  promotor: Ref
  position: number
  origin: VisitOrigin
  status: VisitStatus
  modules: VisitModule[]
  stockConfirmedAt: string | null
  client: { id: string; name: string; city: string | null }
  checkinAt: string | null
  checkoutAt: string | null
  durationMin: number | null
  travelMin: number | null
  /** Km pela rota do cliente anterior até este (o caminho mais curto: é o que conta no km do dia) */
  travelKm: number | null
  afterLunch: boolean
  /** Km percorrido (GPS) até esta visita, para comparar com a rota; vazio enquanto o dia não foi calculado */
  gpsKm: number | null
  /** Parte do km percorrido que é rota estimada (faltou GPS) */
  gpsEstimatedKm: number | null
  gpsCoverage: GpsCoverage | null
  /** Tem deslocamento, mas o km percorrido do dia ainda não foi calculado */
  gpsPending: boolean
  checkinDistance: number | null
  geofenceWaived: boolean
  /** Check-in fora do raio aceito porque o cliente está dispensado da cerca */
  checkinWithoutGeofence: boolean
  clientGeofenceExempt: boolean
  photosWaived: boolean
  autoClosed: boolean
  photoCount: number
  ruptures: { id: string; code: string; name: string }[]
  sessions: VisitSessionInfo[]
  justification: { reason: string | null; text: string | null; at: string } | null
  approvedRequests: string[]
}

export type ReportSummary = {
  promotor: Ref
  days: number
  total: number
  planned: number
  extras: number
  done: number
  justified: number
  notDone: number
  inProgress: number
  executionRate: number
  totalClientMin: number
  avgClientMin: number | null
  totalTravelMin: number
  avgTravelMin: number | null
  totalTravelKm: number | null
  totalGpsKm: number | null
  totalGpsEstimatedKm: number | null
  /** Dias com deslocamento ainda sem o km percorrido calculado */
  gpsPendingDays: number
  /** Ida e volta de casa no período (pela rota) */
  totalHomeKm: number | null
  /** Km pela rota entre clientes mais a ida e a volta de casa (só os dias calculados) */
  totalKm: number | null
  geofenceWaivers: number
  checkinsWithoutGeofence: number
  photoWaivers: number
  autoClosed: number
  ruptures: number
  justificationsByReason: Record<string, number>
}

export type ReportDay = {
  date: string
  promotor: Ref
  workStart: string | null
  workEnd: string | null
  closedAt: string | null
  lunchStart: string | null
  lunchEnd: string | null
  lunchMin: number | null
  lunchOverdue: boolean
  routeOrderWaived: boolean
  /** Reaberturas do roteiro pelo promotor depois de encerrado (do ponto de fim anterior até a reabertura é pausa) */
  reopens: { endedAt: string; reopenedAt: string }[]
  pausedMin: number
  workedMin: number | null
  total: number
  done: number
  justified: number
  notDone: number
  clientMin: number
  travelMin: number
  /** Km pela rota entre os clientes: o caminho mais curto de um cliente ao seguinte, em todos os trechos */
  travelKm: number | null
  /** Km percorrido (GPS), para comparar com a rota */
  gpsKm: number | null
  gpsEstimatedKm: number | null
  gpsCoverage: GpsCoverage | null
  gpsPending: boolean
  /** Ida da casa até o primeiro cliente e volta do último até a casa, pela rota; vazias sem casa marcada no cálculo */
  homeToFirstKm: number | null
  lastToHomeKm: number | null
  /** Ida + volta de casa */
  homeKm: number | null
  /** Km do dia: a rota entre os clientes mais a ida e a volta de casa; vazio enquanto o dia não foi calculado */
  totalKm: number | null
}

/** De onde vêm as distâncias: servidor de rotas (ruas), linha reta (sem servidor ou trecho sem rota) ou os dois. */
export type DistanceMode = 'ruas' | 'linha_reta' | 'misto'

/** Quanto do km percorrido veio do rastro de GPS: tudo, parte (o resto é rota estimada) ou nada. */
export type GpsCoverage = 'completo' | 'parcial' | 'estimado'

export type Report = {
  from: string
  to: string
  travelKmSource: DistanceMode | null
  /** Como os pontos de GPS foram ligados (ruas = encaixados pelo servidor de rotas) */
  gpsKmSource: DistanceMode | null
  summary: ReportSummary[]
  days: ReportDay[]
  rows: ReportRow[]
}

type Coord = [number, number]

/** Trecho de um dia na tela de quilometragem: da saída de um cliente até a chegada no seguinte. */
export type KmDayLeg = {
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

/** Ponta da ida (primeiro cliente) ou da volta (último cliente) de casa */
export type KmDayHomeEnd = { visitId: string; position: number; name: string; at: string; point: Coord | null }

export type KmDay = {
  date: string
  promotor: Ref
  /**
   * Ida da casa até o primeiro cliente e volta do último até a casa (pela rota). Antes do cálculo, os km vêm vazios.
   * Onde fica a casa (point) só vem para o administrador. null: sem casa marcada quando o dia foi calculado.
   */
  home: { point: Coord | null; toFirstKm: number | null; toHomeKm: number | null; first: KmDayHomeEnd; last: KmDayHomeEnd } | null
  calculatedAt: string | null
  mode: DistanceMode | null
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
  /** Todos os pontos que o celular mandou no dia, sem limpeza */
  pings: { latitude: number; longitude: number; accuracy: number | null; mocked: boolean; at: string }[]
}

/** Previsto x executado de um dia de um promotor, na quilometragem do mês. */
export type KmCompareDay = {
  date: string
  /** Km previsto do dia; vazio: o dia não estava na previsão */
  plannedKm: number | null
  /** Clientes previstos, na ordem do roteiro */
  plannedClients: string[]
  /** por_vir: hoje ou depois; a_calcular: trabalhou e o km do dia ainda não fechou; nao_trabalhou: dia passado sem atendimento */
  state: 'por_vir' | 'a_calcular' | 'nao_trabalhou' | 'feito'
  executedKm: number | null
  /** Clientes na ordem em que foram atendidos */
  executedClients: string[]
  /** Executado menos previsto */
  diffKm: number | null
  /** Os clientes previstos que foram atendidos saíram em outra ordem */
  reordered: boolean
  /** Previstos e não atendidos */
  missed: string[]
  /** Atendidos fora da previsão */
  added: string[]
  /** Voltou a um cliente que já tinha atendido no dia */
  returned: boolean
  /** A ida e a volta de casa entraram só no executado ou só no previsto (casa marcada ou apagada depois da previsão) */
  homeOnly: 'executado' | 'previsto' | null
  /** Mês (AAAA-MM) do pagamento em que a diferença entrou; vazio: ainda não entrou em acerto */
  settledIn: string | null
}

export type KmMonthRow = {
  promotor: { id: string; name: string; active: boolean }
  /** A previsão conta a ida e a volta de casa (casa marcada no cadastro) */
  home: boolean
  planned: { days: number; visits: number; km: number }
  /** Acerto de dias anteriores que entra neste pagamento; pendingDays: com o km a calcular, ficam para o seguinte */
  adjustment: { days: number; plannedKm: number; executedKm: number; diffKm: number; pendingDays: number }
  /** Previsto mais o acerto */
  payKm: number
  /** Os dias deste mês que já passaram: previsto x executado até ontem */
  check: { days: number; plannedKm: number; executedKm: number; diffKm: number; pendingDays: number; settledDays: number } | null
  /** Só quando o pedido é de um promotor: os dias do acerto e os dias do mês */
  details: { adjustment: KmCompareDay[]; days: KmCompareDay[] } | null
}

/** Quilometragem do mês: o previsto (pago antes) e o acerto dos dias já feitos. */
export type KmMonth = {
  month: string
  status: 'ABERTO' | 'FECHADO'
  /** closedBy vazio: fechou sozinho na virada do mês */
  closing: { closedAt: string; closedBy: Ref | null } | null
  /** Dia em que o mês em aberto fecha sozinho; vazio: só fecha pelo administrador */
  autoCloseOn: string | null
  reopened: { reopenedAt: string; reopenedBy: Ref | null } | null
  /** Último dia que entra no acerto: a véspera do fechamento (do mês em aberto, ontem) */
  through: string
  /** O mês já tem dias passados para conferir */
  started: boolean
  /** De onde saíram as distâncias do previsto calculado agora (vazio no mês fechado) */
  distanceSource: DistanceMode | null
  /** O mês anterior tem a previsão fechada? Sem ela, os dias dele não entram em acerto */
  previous: { month: string; closed: boolean }
  rows: KmMonthRow[]
  totals: { plannedKm: number; adjustmentKm: number; adjustmentDays: number; pendingDays: number; payKm: number }
}

export type AuditStatus = 'APROVADA' | 'REPROVADA'
export type ReviewVerdict = 'CORRETA' | 'INCORRETA'

/** Conferência do supervisor sobre a auditoria de um vendedor */
export type AuditReviewInfo = { verdict: ReviewVerdict; comment: string | null; supervisor: Ref; createdAt: string }

/** Aprovação ou reprovação de uma foto (vendedor, supervisor ou administrador; pelo app ou pelo painel) */
export type PhotoAuditInfo = {
  id: string
  status: AuditStatus
  justification: string | null
  auditor: Ref & { role: Role }
  createdAt: string
  updatedAt: string
  review: AuditReviewInfo | null
}

export type PhotoItem = {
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
  products?: ProductRef[]
  visit: { id: string; date: string; status: VisitStatus }
  client: { id: string; name: string; city: string | null }
  promotor: Ref
  task: { id: string; title: string } | null
  /** Aprovação ou reprovação de quem está no painel (a mesma do app) */
  myAudit: PhotoAuditInfo | null
  audits: PhotoAuditInfo[]
}

/** Auditoria de um vendedor para o supervisor conferir (GET /supervisor/vendor-audits) */
export type VendorAudit = {
  id: string
  status: AuditStatus
  justification: string | null
  createdAt: string
  vendedor: Ref
  review: AuditReviewInfo | null
  photo: {
    id: string
    type: PhotoType
    url: string
    takenAt: string
    notes: string | null
    meta: Record<string, unknown> | null
    products?: ProductRef[]
  }
  visit: { id: string; date: string }
  client: { id: string; name: string; city: string | null }
  promotor: Ref
}

export type ContestStatus = 'PENDENTE' | 'ACEITA' | 'NEGADA'

/** Contestação do promotor sobre uma foto reprovada (GET /supervisor/contests) */
export type Contest = {
  id: string
  status: ContestStatus
  reason: string
  response: string | null
  createdAt: string
  decidedAt: string | null
  decidedBy: Ref | null
  promotor: Ref
  photo: {
    id: string
    type: PhotoType
    url: string
    takenAt: string
    notes: string | null
    meta: Record<string, unknown> | null
    products?: ProductRef[]
  }
  visit: { id: string; date: string }
  client: { id: string; name: string; city: string | null }
  audits: PhotoAuditInfo[]
}

export type PermissionRequest = {
  id: string
  type: string
  typeLabel: string
  status: RequestStatus
  date: string
  promotor: Ref
  visit: { id: string; position: number; status: VisitStatus; client: { id: string; name: string; city: string | null } } | null
  payload: Record<string, unknown> | null
  reason: string | null
  createdBy: Ref & { role: Role }
  createdAt: string
  decidedBy: Ref | null
  decidedAt: string | null
  decisionNote: string | null
}

export type AuditErrors = {
  vendedor: { id: string; name: string; supervisor: string | null }
  from: string
  to: string
  stats: { audited: number; reviewed: number; incorrect: number; accuracy: number | null }
  items: {
    auditId: string
    vendedorStatus: AuditStatus
    vendedorJustification: string | null
    auditedAt: string
    correctStatus: AuditStatus
    supervisorComment: string | null
    supervisor: string
    reviewedAt: string
    photo: { id: string; type: PhotoType; url: string; takenAt: string; notes: string | null }
    visitDate: string
    client: { name: string; city: string | null }
    promotor: string
  }[]
}

export type Task = {
  id: string
  title: string
  description: string | null
  clientId: string | null
  promotorId: string | null
  startDate: string
  /** Sem data de fim: vale até ser desativada */
  endDate: string | null
  recurrence: TaskRecurrence
  requiresPhoto: boolean
  required: boolean
  active: boolean
  /** Escrita pelo supervisor numa visita pontual */
  scheduledVisitId: string | null
  client: { id: string; name: string; city: string | null } | null
  promotor: Ref | null
  createdBy: Ref
  photoCount: number
  completionCount: number
}

export type SettingMeta = {
  label: string
  help: string
  group: string
  unit?: string
  scope: 'promotor' | 'geral'
  options?: { value: string | number; label: string }[]
}
export type PromotorOverride = { promotor: Ref; values: Record<string, unknown> }
export type SettingsResponse = {
  values: Record<string, unknown>
  defaults: Record<string, unknown>
  meta: Record<string, SettingMeta>
  overrides: PromotorOverride[]
  /** vendedores atendidos por cada promotor (pelos clientes do roteiro fixo) */
  promotorSellers: Record<string, string[]>
}

export type VisitSessionInfo = { checkinAt: string; checkoutAt: string | null; autoClosed: boolean }

export type FrequencyType = 'SEMANAL' | 'QUINZENAL' | 'MENSAL' | 'DIAS' | 'SEMANAS'
/** Frequência do cliente no roteiro. interval: DIAS = de X em X dias; SEMANAS = semanas puladas. startDate = primeira visita. */
export type Frequency = { type: FrequencyType; interval: number | null; startDate: string | null }
/**
 * Cliente do roteiro (sempre com localização). outsideArea: fora das cidades do promotor (precisa sair do roteiro).
 * geofence e routeOrder: botões do cliente neste dia (cerca eletrônica e ordem do roteiro; ligado = a regra vale).
 */
export type RouteClient = LocatedClient & { frequency: Frequency; modules: VisitModule[]; outsideArea?: boolean; geofence: boolean; routeOrder: boolean }
/** Botões do dia da semana no roteiro fixo: cerca eletrônica, ordem do roteiro e almoço automático (ligado = a regra vale). */
export type RouteDayRules = { geofence: boolean; routeOrder: boolean; autoLunch: boolean }
export type RouteDay = { weekday: number; rules: RouteDayRules; clients: RouteClient[] }
/** O que as Regras do promotor dizem sobre os botões: raio da cerca, dias com ordem obrigatória, hora do almoço automático (0 = sem). */
export type RouteRulesContext = { geofenceRadiusMeters: number; orderWeekdays: number[]; autoLunchHour: number }
/** Data em que o cliente foi tirado do roteiro só naquele dia (nas outras semanas continua). */
export type RouteSkip = { id: string; clientId: string; date: string }
/** Visita pontual: o cliente entra só numa data no dia do promotor, fora do roteiro fixo (no fim da lista, sem ordem). */
export type ScheduledVisit = {
  id: string
  date: string
  note: string | null
  modules: VisitModule[]
  /** Atividade escrita para esta visita: feita uma vez e obrigatória para o check-out */
  activity: { id: string; title: string; requiresPhoto: boolean } | null
  client: Client
  createdBy: Ref
  createdAt: string
  /** A visita já gerada no dia do promotor (hoje, ou quando o dia for gerado) */
  visit: { id: string; status: VisitStatus } | null
}
/** O que salvar o roteiro mudou no dia de hoje do promotor (nulo quando o dia de hoje ainda não foi gerado). */
export type TodayRouteUpdate = {
  date: string
  /** O promotor já encerrou o roteiro de hoje: a mudança vale a partir do próximo dia */
  closed: boolean
  added: Ref[]
  removed: Ref[]
  /** Pendentes com outra estrutura de atendimento */
  changed: Ref[]
  /** Saíram do roteiro mas continuam no dia como estão (já atendidos, justificados, em atendimento ou visita pontual) */
  kept: Ref[]
  reordered: boolean
  /** Continuam no dia com a cerca ou a ordem mudada nos botões do cliente (pendentes e em atendimento) */
  rules: Ref[]
  /** Os botões do dia (cerca, ordem, almoço automático) mudaram */
  dayRules: boolean
}

// ---------- Relatório de tempos ----------
export type TimeRowState = 'FEITA' | 'EM_ATENDIMENTO' | 'JUSTIFICADA' | 'PENDENTE' | 'NAO_FEITA'

export type TimeOccurrence = {
  /** Dia (AAAA-MM-DD) em que aconteceu */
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
  /** Sem observações suficientes do próprio grupo: comparado com a mediana geral */
  fallback: boolean
  reliable: boolean
  veryShort: boolean
  /** Registro na hora do evento: justificativa do promotor e ciente do supervisor */
  flag: { id: string; justification: string | null; justifiedAt: string | null; acknowledgedAt: string | null } | null
}

export type TimeLiveAlert = {
  kind: 'ATENDIMENTO_LONGO' | 'DESLOCAMENTO_LONGO'
  clientName: string | null
  city: string | null
  since: string
  elapsedSeconds: number
  baseSeconds: number
  fallback: boolean
}

export type TimeNotVisited = { date: string; rowId: string; clientName: string; city: string | null; state: TimeRowState; reason: string | null; comment: string | null }

export type TimePromotorDay = {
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

export type TimeReport = {
  date: string
  /** Último dia (igual a `date` no relatório de um dia só) */
  dateTo: string
  source: 'EFFEX' | 'TRADEPRO' | 'MISTO' | null
  isToday: boolean
  generatedAt: string
  baseline: { from: string; to: string; observations: number } | null
  promotores: TimePromotorDay[]
  warnings: string[]
}

/** Justificativa de um promotor na lista de avaliação (supervisor e administrador). */
export interface JustificationItem {
  /** Id da visita justificada */
  id: string
  date: string
  promotor: { id: string; name: string }
  client: { id: string; name: string; city: string | null }
  reason: { id: string; label: string } | null
  text: string | null
  justifiedAt: string | null
  /** Administrador que justificou no lugar do promotor (null: o próprio promotor) */
  justifiedBy: { id: string; name: string } | null
  /** Justificada depois do dia da visita */
  late: boolean
  review: { decision: 'ACEITA' | 'RECUSADA'; note: string | null; decidedBy: { id: string; name: string; role: Role }; decidedAt: string } | null
  locked: boolean
}

export interface JustificationList extends Paged<JustificationItem> {
  reasons: { id: string; label: string }[]
  promotores: { id: string; name: string; supervisorId: string | null }[]
  supervisores: { id: string; name: string }[]
}

/** Promotores com o app travado por clientes de dias anteriores sem justificativa (só administrador). */
export interface LateJustificationsOverview {
  promotores: { promotor: { id: string; name: string }; count: number; from: string | null; to: string | null }[]
}

/** Clientes a justificar de um promotor, por dia (a mesma lista da trava do app). */
export interface LateJustificationsOf {
  promotor: { id: string; name: string }
  count: number
  days: { date: string; visits: { id: string; position: number; client: { id: string; name: string; city: string | null } }[] }[]
  reasons: { id: string; label: string }[]
  justificationMinLength: number
}

// ---------- Premiação (só administrador) ----------
export type PremiacaoTier = { min: number; value: number }
export type PremiacaoConfig = { fotos: PremiacaoTier[]; roteiro: PremiacaoTier[] }
export type PremiacaoRow = {
  promotor: { id: string; name: string; active: boolean }
  supervisor: { id: string; name: string } | null
  /** `evaluated` não existe nos meses fechados antes de 07/12/2026 (regra antiga: ÷ todas) */
  photos: { total: number; evaluated?: number; approved: number; notApproved: number; unevaluated: number; pct: number | null; tierMin: number | null; prize: number }
  route: { total: number; done: number; justified: number; accepted: number; refused: number; awaiting: number; notDone: number; pct: number | null; tierMin: number | null; prize: number }
  total: number
}
export type PremiacaoMonth = {
  month: string
  status: 'ABERTO' | 'FECHADO'
  through: string
  partial: boolean
  config: PremiacaoConfig
  pendingJustifications: number
  unevaluatedPhotos: number
  rows: PremiacaoRow[]
  totals: { fotos: number; roteiro: number; total: number; max: number }
  closing: { closedAt: string; closedBy: { id: string; name: string } } | null
  reopened?: { reopenedAt: string; reopenedBy: { id: string; name: string } | null } | null
}
