import { isUniqueViolation, prisma, Prisma, type RouteItem, type VisitModule, type VisitOrigin, type VisitStatus } from '../db'
import { fromDbDate, toDbDate, todayIn } from '../lib/dates'
import { opNow } from '../lib/moment'
import { fallsOn, routeRule } from './route-frequency'
import { dayRuleFor, visitRuleColumns, workDayRuleColumns, type DayRules } from './route-rules'
import { hasDueTask, loadTaskContext } from './tasks'
import { mergeModules, onlyActivities } from './visit-structure'

type Tx = Prisma.TransactionClient

/**
 * Cliente no plano do dia: a posição na lista é a ordem do roteiro. geofence e routeOrder: os botões do cliente no
 * roteiro (ligado = a regra vale).
 */
export type PlannedVisit = { clientId: string; modules: VisitModule[]; geofence: boolean; routeOrder: boolean }

/**
 * Clientes do roteiro fixo que caem na data, na ordem de atendimento (dia da semana, frequência e estrutura de cada
 * cliente). Os do próprio dia vêm na ordem do roteiro; os "de X em X dias" cadastrados em outro dia, no fim.
 * Cliente que cai mais de uma vez no dia vira uma visita só, com as etapas somadas e a cerca e a ordem do primeiro (o
 * do próprio dia da semana vem antes). Cliente tirado só desta data
 * (RouteSkip) ou adiantado para outro dia (RouteAdvance) fica de fora. Cliente inativo no ERP entra como qualquer outro: a loja pode ser atendida e comprar pelo
 * CNPJ de outra loja da mesma rede.
 */
export async function planRouteDay(db: Tx | typeof prisma, promotorId: string, date: string): Promise<PlannedVisit[]> {
  const day = toDbDate(date)
  const weekday = day.getUTCDay()
  // Em sequência: db pode ser a transação, que roda uma consulta por vez
  const items = await db.routeItem.findMany({
    where: { promotorId, OR: [{ weekday }, { frequency: 'DIAS' }] },
    orderBy: { position: 'asc' },
  })
  const skips = await db.routeSkip.findMany({ where: { promotorId, date: day }, select: { clientId: true } })
  // Adiantados para outro dia (e não abertos de novo nesta data) também ficam de fora (services/route-advances.ts)
  const advanced = await db.routeAdvance.findMany({ where: { promotorId, date: day, reopenedAt: null }, select: { clientId: true } })
  const skipped = new Set([...skips, ...advanced].map((s) => s.clientId))
  return dropIdleActivityOnly(promotorId, date, plannedFromItems(items, skipped, date))
}

/** O que planRouteDay usa de cada item do roteiro fixo. */
export type RoutePlanItem = Pick<RouteItem, 'clientId' | 'weekday' | 'position' | 'frequency' | 'interval' | 'startDate' | 'modules' | 'geofence' | 'routeOrder'>

/**
 * A parte de planRouteDay que não consulta o banco: dos itens do roteiro fixo de um promotor (de qualquer dia da
 * semana), os que caem na data, na ordem de atendimento, sem os clientes tirados só dela (skipped). A previsão de km do
 * mês (services/km-month.ts) carrega os itens uma vez e monta todos os dias por aqui.
 */
export function plannedFromItems(items: RoutePlanItem[], skipped: Set<string>, date: string): PlannedVisit[] {
  const weekday = toDbDate(date).getUTCDay()
  const due = items
    .filter((item) => (item.weekday === weekday || item.frequency === 'DIAS') && !skipped.has(item.clientId) && fallsOn(routeRule(item), date))
    .sort((a, b) => Number(a.weekday !== weekday) - Number(b.weekday !== weekday) || a.weekday - b.weekday || a.position - b.position)
  const planned = new Map<string, PlannedVisit>()
  for (const item of due) {
    const current = planned.get(item.clientId)
    planned.set(
      item.clientId,
      current
        ? { ...current, modules: mergeModules(current.modules, item.modules) }
        : { clientId: item.clientId, modules: item.modules, geofence: item.geofence, routeOrder: item.routeOrder },
    )
  }
  return [...planned.values()]
}

/** Tira do plano o cliente só de atividade extra que não tem atividade para fazer na data. */
export async function dropIdleActivityOnly(promotorId: string, date: string, planned: PlannedVisit[]): Promise<PlannedVisit[]> {
  const activityOnly = planned.filter((p) => onlyActivities(p.modules)).map((p) => p.clientId)
  if (activityOnly.length === 0) return planned
  const ctx = await loadTaskContext(promotorId, date, activityOnly)
  return planned.filter((p) => !activityOnly.includes(p.clientId) || hasDueTask(ctx, p.clientId, date))
}

/**
 * Trava, até o fim da transação, a geração do dia e a alteração do roteiro do promotor, para não rodarem ao mesmo
 * tempo: o dia gerado durante uma alteração sairia com o roteiro antigo.
 */
export async function lockPromotorDay(tx: Tx, promotorId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`jornada:${promotorId}`}))`
}

/**
 * Garante a jornada do promotor na data, gerando as visitas a partir do roteiro fixo e das visitas pontuais
 * agendadas pelo supervisor. Depois de gerado, o dia só muda pelas alterações do roteiro salvas no painel
 * (syncTodayWithRoute, que não mexe no que o promotor já fez), por visitas pontuais, extras e substituições.
 */
export async function ensureWorkDay(promotorId: string, date: string) {
  const day = toDbDate(date)
  const existing = await prisma.workDay.findUnique({ where: { promotorId_date: { promotorId, date: day } } })
  if (existing) return existing

  try {
    return await prisma.$transaction(async (tx) => {
      await lockPromotorDay(tx, promotorId)
      // Outra requisição pode ter gerado o dia enquanto esta esperava a trava
      const generated = await tx.workDay.findUnique({ where: { promotorId_date: { promotorId, date: day } } })
      if (generated) return generated
      // Adiantados de dias anteriores que ficaram sem atendimento voltam para o dia deles antes de montar este
      await returnStaleAdvanced(tx, promotorId, date)
      const routeClients = await planRouteDay(tx, promotorId, date)
      const scheduled = await tx.scheduledVisit.findMany({ where: { promotorId, date: day }, orderBy: { createdAt: 'asc' } })
      // Os botões de Roteiros (cerca, ordem e almoço do dia da semana; cerca e ordem de cada cliente) ficam copiados no dia
      const rules = await dayRuleFor(tx, promotorId, day.getUTCDay())
      const workDay = await tx.workDay.create({
        data: {
          promotorId,
          date: day,
          ...workDayRuleColumns(rules),
          visits: {
            create: routeClients.map((p, i) => ({ promotorId, clientId: p.clientId, date: day, position: i + 1, modules: p.modules, ...visitRuleColumns(p) })),
          },
        },
      })
      // Visitas pontuais entram no fim; se o cliente já caiu no roteiro do dia, a pontual fica ligada a essa visita
      // e as etapas pedidas pelo supervisor se somam às do roteiro
      const routeVisits = scheduled.length ? await tx.visit.findMany({ where: { workDayId: workDay.id }, select: { id: true, clientId: true, modules: true } }) : []
      let position = routeClients.length
      for (const s of scheduled) {
        const routeVisit = routeVisits.find((v) => v.clientId === s.clientId)
        if (routeVisit) await tx.visit.update({ where: { id: routeVisit.id }, data: { modules: mergeModules(routeVisit.modules, s.modules) } })
        const visitId =
          routeVisit?.id ??
          (await tx.visit.create({
            data: { workDayId: workDay.id, promotorId, clientId: s.clientId, date: day, position: ++position, origin: 'PONTUAL', modules: s.modules },
          })).id
        await tx.scheduledVisit.update({ where: { id: s.id }, data: { visitId } })
      }
      return workDay
    })
  } catch (error) {
    // Duas requisições simultâneas tentando gerar o mesmo dia
    if (isUniqueViolation(error)) return prisma.workDay.findUniqueOrThrow({ where: { promotorId_date: { promotorId, date: day } } })
    throw error
  }
}

/**
 * Apaga o km percorrido (GPS) já calculado das jornadas informadas, para ser calculado de novo na próxima rodada
 * (services/gps-km.ts). Usado quando chegam, depois da conta, dados de um dia feito sem internet: atendimentos
 * (services/visits.ts) ou pontos de GPS (routes/tracking.ts).
 */
export async function resetGpsKm(db: Tx | typeof prisma, workDayIds: string[]) {
  const days = await db.workDay.findMany({ where: { id: { in: workDayIds }, gpsKmAt: { not: null } }, select: { id: true } })
  if (days.length === 0) return
  const ids = days.map((d) => d.id)
  await db.visitSession.updateMany({ where: { visit: { workDayId: { in: ids } } }, data: { gpsMeters: null, gpsEstimatedMeters: null } })
  await db.workDay.updateMany({
    where: { id: { in: ids } },
    data: { gpsKmAt: null, gpsKmMode: null, homeLat: null, homeLng: null, homeToFirstMeters: null, lastToHomeMeters: null },
  })
}

/**
 * Reabre o roteiro encerrado de hoje (o promotor volta às atividades): o ponto de fim e o encerramento são apagados e
 * ficam guardados na reabertura; o intervalo até aqui é pausa no relatório. O km percorrido (GPS) volta a ser calculado
 * no novo encerramento.
 */
export async function reopenDay(tx: Tx, workDay: { id: string; endedAt: Date | null; closedAt: Date | null }, visitId: string | null) {
  const { count } = await tx.workDay.updateMany({
    where: { id: workDay.id, OR: [{ closedAt: { not: null } }, { endedAt: { not: null } }] },
    // O km (e a ida e volta de casa) é calculado de novo no novo encerramento
    data: {
      endedAt: null,
      closedAt: null,
      endLat: null,
      endLng: null,
      gpsKmAt: null,
      gpsKmMode: null,
      homeLat: null,
      homeLng: null,
      homeToFirstMeters: null,
      lastToHomeMeters: null,
    },
  })
  if (count === 0) return
  await tx.workDayReopen.create({
    data: { workDayId: workDay.id, endedAt: workDay.endedAt, closedAt: workDay.closedAt ?? workDay.endedAt ?? opNow(), visitId },
  })
}

/** Gera a jornada do dia para todos os promotores ativos (roda no início do dia e ao abrir o mapa). */
export async function ensureWorkDaysForAll(date: string) {
  const promotores = await prisma.user.findMany({ where: { role: 'PROMOTOR', active: true }, select: { id: true } })
  for (const p of promotores) await ensureWorkDay(p.id, date)
}

type DayClient = { id: string; name: string }

/** O que uma alteração do roteiro fixo mudou no dia de hoje do promotor (para o painel mostrar). */
export type TodayRouteUpdate = {
  date: string
  /** O promotor já encerrou o roteiro de hoje: a alteração vale a partir do próximo dia */
  closed: boolean
  added: DayClient[]
  removed: DayClient[]
  /** Pendentes que continuam no dia com outra estrutura de atendimento */
  changed: DayClient[]
  /** Saíram do roteiro, mas continuam no dia como estão: já atendidos, justificados, em atendimento ou visita pontual */
  kept: DayClient[]
  /** A ordem dos pendentes mudou */
  reordered: boolean
  /** Continuam no dia com a cerca ou a ordem mudada nos botões do cliente (pendentes e em atendimento) */
  rules: DayClient[]
  /** Os botões do dia (cerca, ordem, almoço automático) mudaram */
  dayRules: boolean
}

const ROUTE_CHANGED_NOTE = 'O roteiro de hoje foi alterado pelo administrador.'

/**
 * Botões que mudaram no roteiro agora (antes -> depois) e ainda não estão assim no dia de hoje. Só o que mudou vai para
 * hoje: o que o supervisor ligou ou desligou só no dia, pelo app, fica como está. Sem o antes, vale tudo do roteiro.
 */
function ruleChanges<T extends Record<string, boolean>>(before: T | undefined, after: T, today: T): Partial<T> {
  const changes: Partial<T> = {}
  for (const key of Object.keys(after) as (keyof T)[]) {
    if ((!before || before[key] !== after[key]) && today[key] !== after[key]) changes[key] = after[key]
  }
  return changes
}

/**
 * Leva ao dia de hoje do promotor a alteração do roteiro fixo que acabou de ser gravada (na mesma transação, com
 * lockPromotorDay). Só os clientes do roteiro ainda pendentes (nem abertos nem justificados) mudam:
 *  - quem saiu do roteiro sai do dia; quem já foi atendido, justificado ou está em atendimento fica como está;
 *  - quem entrou ganha a visita no lugar dele na ordem do roteiro;
 *  - nova estrutura de atendimento vale para os pendentes;
 *  - se a ordem do roteiro mudou, os pendentes seguem a ordem nova nos lugares que já ocupavam na lista;
 *  - o botão que mudou no roteiro vale na hora: o do dia (cerca, ordem, almoço automático) e o de cada cliente, este
 *    para o pendente e para o que está em atendimento (a cerca desligada solta o check-out de quem entrou fora dela).
 *    Botão que não mudou no roteiro não mexe no dia: fica o que o supervisor mudou só hoje, pelo app.
 * Extras, substituições e visitas pontuais ficam como estão (a pontual pendente vira visita do roteiro se o cliente
 * entrar nele, e volta a pontual se ele sair). `before` é o plano de hoje pelo roteiro de antes da alteração;
 * `beforeDay`, os botões do dia da semana de hoje antes dela (sem ele, os botões do dia não mudaram).
 */
export async function syncTodayWithRoute(tx: Tx, promotorId: string, before: PlannedVisit[], beforeDay?: DayRules): Promise<TodayRouteUpdate | null> {
  const date = todayIn()
  const workDay = await tx.workDay.findUnique({ where: { promotorId_date: { promotorId, date: toDbDate(date) } } })
  // Dia ainda não gerado: quando for, já sai com o roteiro novo
  if (!workDay) return null
  const result: TodayRouteUpdate = { date, closed: false, added: [], removed: [], changed: [], kept: [], reordered: false, rules: [], dayRules: false }
  if (workDay.closedAt || workDay.endedAt) return { ...result, closed: true }

  if (beforeDay) {
    const dayChanges = ruleChanges(workDayRuleColumns(beforeDay), workDayRuleColumns(await dayRuleFor(tx, promotorId, workDay.date.getUTCDay())), {
      geofenceOff: workDay.geofenceOff,
      routeOrderOff: workDay.routeOrderOff,
      autoLunchOff: workDay.autoLunchOff,
    })
    if (Object.keys(dayChanges).length > 0) {
      await tx.workDay.update({ where: { id: workDay.id }, data: dayChanges })
      result.dayRules = true
    }
  }

  const plan = await planRouteDay(tx, promotorId, date)
  const planOrder = new Map(plan.map((p, i) => [p.clientId, i]))
  const visits = await tx.visit.findMany({
    where: { workDayId: workDay.id },
    include: {
      client: { select: { id: true, name: true } },
      scheduledVisit: { select: { modules: true } },
      replacedBy: { select: { id: true } },
      requests: { where: { status: 'PENDENTE' }, select: { id: true } },
    },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
  })

  // Lista do dia como vai ficar; id vazio = visita nova (rules: a cerca e a ordem do cliente no roteiro)
  type Entry = {
    id: string | null
    clientId: string
    origin: VisitOrigin
    status: VisitStatus
    position: number
    modules: VisitModule[]
    rules?: ReturnType<typeof visitRuleColumns>
  }
  const entry = (v: (typeof visits)[number], changes: Partial<Entry> = {}): Entry => ({
    id: v.id,
    clientId: v.clientId,
    origin: v.origin,
    status: v.status,
    position: v.position,
    modules: v.modules,
    ...changes,
  })
  let list: Entry[] = visits.filter((v) => v.status !== 'CANCELADA').map((v) => entry(v))
  const toPlace: Entry[] = []
  const requestsToCancel: string[] = []
  let pendingChanged = false

  // Saíram do roteiro de hoje (o promotor pode ter aberto o atendimento agora: as mudanças conferem o status de novo)
  for (const v of visits) {
    if (v.origin !== 'ROTEIRO' || v.status === 'CANCELADA' || planOrder.has(v.clientId)) continue
    if (v.status !== 'PENDENTE') {
      result.kept.push(v.client)
      continue
    }
    if (v.scheduledVisit) {
      // Também era visita pontual do supervisor: continua no dia como pontual, no fim da lista
      const modules = v.scheduledVisit.modules
      const { count } = await tx.visit.updateMany({
        where: { id: v.id, status: 'PENDENTE' },
        data: { origin: 'PONTUAL', modules, geofenceOff: false, routeOrderOff: false },
      })
      if (count > 0) {
        list = [...list.filter((e) => e.id !== v.id), entry(v, { origin: 'PONTUAL', modules })]
        pendingChanged = true
      }
      result.kept.push(v.client)
      continue
    }
    const { count } = await tx.visit.deleteMany({ where: { id: v.id, status: 'PENDENTE' } })
    if (count === 0) {
      result.kept.push(v.client)
      continue
    }
    list = list.filter((e) => e.id !== v.id)
    requestsToCancel.push(...v.requests.map((r) => r.id))
    result.removed.push(v.client)
    pendingChanged = true
  }

  // Entraram no roteiro de hoje, mudaram de estrutura ou de cerca e ordem
  const newClients: string[] = []
  for (const p of plan) {
    const ofClient = visits.filter((v) => v.clientId === p.clientId)
    const rules = visitRuleColumns(p)
    if (ofClient.length === 0) {
      toPlace.push({ id: null, clientId: p.clientId, origin: 'ROTEIRO', status: 'PENDENTE', position: 0, modules: p.modules, rules })
      newClients.push(p.clientId)
      continue
    }
    const own = ofClient.find((v) => v.origin === 'ROTEIRO' && v.status !== 'CANCELADA')
    if (own) {
      if (own.status !== 'PENDENTE' && own.status !== 'EM_ATENDIMENTO') continue
      const previous = before.find((b) => b.clientId === p.clientId)
      const ruleData = ruleChanges(previous && visitRuleColumns(previous), rules, { geofenceOff: own.geofenceOff, routeOrderOff: own.routeOrderOff })
      if (Object.keys(ruleData).length > 0) {
        const { count } = await tx.visit.updateMany({ where: { id: own.id, status: { in: ['PENDENTE', 'EM_ATENDIMENTO'] } }, data: ruleData })
        if (count > 0) result.rules.push(own.client)
      }
      if (own.status !== 'PENDENTE') continue
      const modules = mergeModules(p.modules, own.scheduledVisit?.modules ?? [])
      if (modules.join() === own.modules.join()) continue
      const { count } = await tx.visit.updateMany({ where: { id: own.id, status: 'PENDENTE' }, data: { modules } })
      if (count > 0) result.changed.push(own.client)
      continue
    }
    // Trocado por outro cliente hoje (substituição aprovada): não volta
    if (ofClient.some((v) => v.origin === 'ROTEIRO')) continue
    // Visita pontual ainda pendente: vira visita do roteiro, como na geração do dia, com as etapas somadas
    const pontual = ofClient.find((v) => v.origin === 'PONTUAL' && v.status === 'PENDENTE')
    if (pontual) {
      const modules = mergeModules(p.modules, pontual.modules)
      const { count } = await tx.visit.updateMany({ where: { id: pontual.id, status: 'PENDENTE' }, data: { origin: 'ROTEIRO', modules, ...rules } })
      if (count > 0) {
        list = list.filter((e) => e.id !== pontual.id)
        toPlace.push(entry(pontual, { origin: 'ROTEIRO', modules }))
        result.added.push(pontual.client)
      }
    }
    // Já está no dia de outro jeito (extra, substituto ou pontual iniciada): fica como está
  }

  // Quem entrou vai logo depois do cliente que vem antes dele no roteiro (ou no lugar de quem foi trocado por
  // substituição); sem nenhum antes dele no dia, vai para o começo da lista
  const placeOf = (clientId: string) => {
    const i = list.findIndex((e) => e.clientId === clientId && e.origin === 'ROTEIRO')
    if (i >= 0) return i
    const swapped = visits.find((v) => v.clientId === clientId && v.origin === 'ROTEIRO' && v.status === 'CANCELADA' && v.replacedBy)
    return swapped ? list.findIndex((e) => e.id === swapped.replacedBy!.id) : -1
  }
  for (const e of toPlace.sort((a, b) => planOrder.get(a.clientId)! - planOrder.get(b.clientId)!)) {
    let after = -1
    for (let j = planOrder.get(e.clientId)! - 1; j >= 0 && after < 0; j--) after = placeOf(plan[j]!.clientId)
    list.splice(after + 1, 0, e)
  }
  if (toPlace.length > 0) pendingChanged = true

  // Ordem mudada no roteiro: os pendentes do roteiro trocam de lugar entre si; atendidos, extras e pontuais ficam onde estão
  const planned = new Set(plan.map((p) => p.clientId))
  const previous = new Set(before.map((p) => p.clientId))
  const orderChanged =
    before.filter((p) => planned.has(p.clientId)).map((p) => p.clientId).join() !== plan.filter((p) => previous.has(p.clientId)).map((p) => p.clientId).join()
  if (orderChanged) {
    const isPendingRoute = (e: Entry) => e.origin === 'ROTEIRO' && e.status === 'PENDENTE' && planOrder.has(e.clientId)
    const pendingOrder = () => list.filter(isPendingRoute).map((e) => e.clientId).join()
    const was = pendingOrder()
    const slots = list.flatMap((e, i) => (isPendingRoute(e) ? [i] : []))
    const ordered = slots.map((i) => list[i]!).sort((a, b) => planOrder.get(a.clientId)! - planOrder.get(b.clientId)!)
    slots.forEach((slot, k) => (list[slot] = ordered[k]!))
    result.reordered = pendingOrder() !== was
    if (result.reordered) pendingChanged = true
  }

  for (const [i, e] of list.entries()) {
    const position = i + 1
    if (!e.id) {
      await tx.visit.create({
        data: { workDayId: workDay.id, promotorId, clientId: e.clientId, date: workDay.date, position, origin: 'ROTEIRO', modules: e.modules, ...e.rules },
      })
    } else if (e.position !== position) {
      await tx.visit.update({ where: { id: e.id }, data: { position } })
    }
  }
  if (newClients.length > 0) {
    const names = await tx.client.findMany({ where: { id: { in: newClients } }, select: { id: true, name: true } })
    result.added.push(...newClients.map((id) => names.find((c) => c.id === id)!))
  }

  // Pedidos que perderam o sentido: os de clientes que saíram do dia e a troca de ordem pedida para a lista antiga
  if (requestsToCancel.length > 0) {
    await tx.permissionRequest.updateMany({
      where: { id: { in: requestsToCancel }, status: 'PENDENTE' },
      data: { status: 'CANCELADA', decisionNote: `${ROUTE_CHANGED_NOTE} O cliente saiu do roteiro.` },
    })
  }
  if (pendingChanged) {
    await tx.permissionRequest.updateMany({
      where: { promotorId, date: workDay.date, type: 'ALTERAR_ORDEM', status: 'PENDENTE' },
      data: { status: 'CANCELADA', decisionNote: `${ROUTE_CHANGED_NOTE} Peça a troca de ordem de novo, se precisar.` },
    })
  }
  return result
}

// ---------------------------------------------------------------------------
// Dia adiantado (services/route-advances.ts): o que a geração do dia e o encerramento precisam
// ---------------------------------------------------------------------------

const closedDay = (wd: { closedAt: Date | null; endedAt: Date | null }) => !!(wd.closedAt ?? wd.endedAt)

/** Clientes que já estão no dia de hoje (qualquer situação, menos trocados por substituição). */
export async function clientsInDay(db: Tx | typeof prisma, workDayId: string) {
  const visits = await db.visit.findMany({ where: { workDayId, status: { not: 'CANCELADA' } }, select: { clientId: true } })
  return new Set(visits.map((v) => v.clientId))
}

/** Próximo lugar livre no fim da lista do dia. */
export async function nextPosition(tx: Tx, workDayId: string) {
  const last = await tx.visit.aggregate({ where: { workDayId }, _max: { position: true } })
  return (last._max.position ?? 0) + 1
}

/**
 * Adiantados ainda sem atendimento voltam para o dia deles: a visita sai de hoje e o RouteAdvance é apagado, então o
 * cliente entra no dia de origem quando ele for gerado (se já foi e está aberto, entra no fim dele agora). Pedidos ainda
 * pendentes da visita são cancelados. Devolve quem voltou.
 */
export async function returnAdvanced(tx: Tx, where: Prisma.VisitWhereInput) {
  const visits = await tx.visit.findMany({
    where: { ...where, origin: 'ADIANTADA', status: 'PENDENTE' },
    include: { client: { select: { id: true, name: true } } },
    orderBy: { position: 'asc' },
  })
  const returned: { visitId: string; client: { id: string; name: string }; date: string | null }[] = []
  for (const v of visits) {
    await tx.routeAdvance.deleteMany({ where: { visitId: v.id } })
    await tx.permissionRequest.updateMany({
      where: { visitId: v.id, status: 'PENDENTE' },
      data: { status: 'CANCELADA', decisionNote: 'O cliente adiantado voltou para o dia dele no roteiro.' },
    })
    const { count } = await tx.visit.deleteMany({ where: { id: v.id, status: 'PENDENTE' } })
    if (count === 0) continue
    const date = v.advancedFrom ? fromDbDate(v.advancedFrom) : null
    returned.push({ visitId: v.id, client: v.client, date })
    if (!v.advancedFrom) continue
    // O dia de origem já foi gerado e está aberto (caso raro: o dia esquecido é encerrado depois): entra no fim dele
    const origin = await tx.workDay.findUnique({ where: { promotorId_date: { promotorId: v.promotorId, date: v.advancedFrom } } })
    if (!origin || closedDay(origin) || (await clientsInDay(tx, origin.id)).has(v.clientId)) continue
    await tx.visit.create({
      data: {
        workDayId: origin.id,
        promotorId: v.promotorId,
        clientId: v.clientId,
        date: origin.date,
        position: await nextPosition(tx, origin.id),
        modules: v.modules,
        geofenceOff: v.geofenceOff,
        routeOrderOff: v.routeOrderOff,
      },
    })
  }
  return returned
}

/** Adiantados de dias que já passaram e ficaram sem atendimento (o dia nem foi encerrado): voltam para o dia deles. */
export function returnStaleAdvanced(tx: Tx, promotorId: string, today: string) {
  return returnAdvanced(tx, { promotorId, date: { lt: toDbDate(today) } })
}

