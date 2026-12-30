import { isUniqueViolation, prisma, Prisma } from '../db'
import { addDays, fromDbDate, hourIn, localDayRange, toDbDate, todayIn } from '../lib/dates'
import { conflict, HttpError, notFound } from '../lib/errors'
import { monthRange } from './justification-reviews'
import { dayKm, legPoints, routeKmByVisit, travelLegs } from './reports'
import { combineSources, legDistances, routingEnabled, routingStatus, type DistanceMode, type DistanceSource, type LatLng } from './routing'
import { dropIdleActivityOnly, plannedFromItems } from './workdays'

/**
 * Quilometragem do mês. O km do promotor é pago antes, então a conta tem duas partes:
 *
 *  - Previsto: o km ideal do mês, para pagar adiantado. Em cada dia, os clientes do roteiro fixo que caem na data (com a
 *    frequência de cada um, sem os tirados só daquela data, mais as visitas pontuais já agendadas), na ordem cadastrada
 *    no roteiro, pelo caminho mais curto de um ao seguinte, mais a ida e a volta de casa.
 *  - Acerto: depois que os dias passam, o executado de cada um (o km do dia da tela de quilometragem: o caminho mais
 *    curto entre os clientes na ordem em que foram atendidos, mais a ida e a volta de casa; o GPS não entra) é
 *    comparado com o previsto que foi pago. A diferença, para mais ou para menos, entra no pagamento seguinte.
 *
 * Fechar o mês grava o previsto dele (o roteiro fixo muda, e a comparação tem de ser com o que foi pago) e o acerto dos
 * dias de meses fechados antes que já passaram e ainda não entraram em nenhum pagamento. O mês fecha sozinho no dia 1º
 * (closeDueKmMonth), e o administrador pode fechar antes: o acerto conta até a véspera, e os dias que faltam (e os que
 * ainda estão com o km a calcular) entram no fechamento seguinte. Cada dia entra em acerto uma vez só. Mês sem previsão
 * fechada não tem o que comparar e não entra em acerto.
 */

const round1 = (n: number) => Math.round(n * 10) / 10
const sum = (values: number[]) => round1(values.reduce((a, b) => a + b, 0))
const keyOf = (promotorId: string, date: string) => `${promotorId}|${date}`

type ClientRef = { id: string; name: string }

/** Um dia do previsto: os clientes na ordem do roteiro e o km (homeKm: a parte que é ida e volta de casa). */
type PlannedDay = { promotorId: string; date: string; km: number; homeKm: number | null; clients: ClientRef[] }

/**
 * Um dia como foi feito. km null: o promotor trabalhou e o km do dia ainda não foi calculado. homeKm: a parte do km que é
 * ida e volta de casa (vazia sem casa marcada quando o dia foi calculado). returned: voltou a um cliente já atendido.
 */
type ExecutedDay = { promotorId: string; date: string; worked: boolean; km: number | null; homeKm: number | null; returned: boolean; clients: ClientRef[] }

/** Um dia já acertado: os números gravados e o mês do pagamento em que a diferença entrou. */
type SettledDay = { promotorId: string; date: string; plannedKm: number; executedKm: number; month: string }

type Promotor = { id: string; name: string; active: boolean; addressLat: number | null; addressLng: number | null }

const clientSelect = { id: true, name: true, latitude: true, longitude: true } satisfies Prisma.ClientSelect

function datesOf(month: string) {
  const { gte, lt } = monthRange(month)
  const dates: string[] = []
  for (let d = fromDbDate(gte); d < fromDbDate(lt); d = addDays(d, 1)) dates.push(d)
  return dates
}

function previousMonth(month: string) {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

function groupBy<T>(list: T[], keyFn: (item: T) => string) {
  const groups = new Map<string, T[]>()
  for (const item of list) {
    const k = keyFn(item)
    const group = groups.get(k)
    if (group) group.push(item)
    else groups.set(k, [item])
  }
  return groups
}

// ---------------------------------------------------------------- Previsto

/**
 * O previsto do mês pelo roteiro fixo de agora. A soma é a mesma do km do dia já feito (um trecho por vez, com uma casa
 * decimal, e a ida e a volta de casa à parte): o dia executado como previsto dá exatamente o mesmo número.
 */
async function forecastMonth(month: string, promotores: Promotor[]) {
  const { gte, lt } = monthRange(month)
  const ids = promotores.map((p) => p.id)
  const [items, skips, scheduled] = await Promise.all([
    prisma.routeItem.findMany({ where: { promotorId: { in: ids } }, orderBy: { position: 'asc' }, include: { client: { select: clientSelect } } }),
    prisma.routeSkip.findMany({ where: { promotorId: { in: ids }, date: { gte, lt } }, select: { promotorId: true, clientId: true, date: true } }),
    prisma.scheduledVisit.findMany({
      where: { promotorId: { in: ids }, date: { gte, lt } },
      orderBy: { createdAt: 'asc' },
      select: { promotorId: true, date: true, client: { select: clientSelect } },
    }),
  ])
  const itemsOf = groupBy(items, (i) => i.promotorId)
  const skipsOf = groupBy(skips, (s) => keyOf(s.promotorId, fromDbDate(s.date)))
  const scheduledOf = groupBy(scheduled, (s) => keyOf(s.promotorId, fromDbDate(s.date)))
  const dates = datesOf(month)

  const days: PlannedDay[] = []
  const sources: DistanceSource[] = []
  for (const p of promotores) {
    const own = itemsOf.get(p.id) ?? []
    const clientOf = new Map(own.map((i) => [i.clientId, i.client]))
    const home: LatLng | null = p.addressLat != null && p.addressLng != null ? { latitude: p.addressLat, longitude: p.addressLng } : null
    for (const date of dates) {
      const k = keyOf(p.id, date)
      const skipped = new Set((skipsOf.get(k) ?? []).map((s) => s.clientId))
      const plan = own.length ? await dropIdleActivityOnly(p.id, date, plannedFromItems(own, skipped, date)) : []
      const clients = plan.map((v) => clientOf.get(v.clientId)!)
      // Visitas pontuais já agendadas entram no fim, como no dia gerado; a do cliente que já está no roteiro não repete
      for (const s of scheduledOf.get(k) ?? []) if (!clients.some((c) => c.id === s.client.id)) clients.push(s.client)
      if (clients.length === 0) continue

      const points = clients.flatMap((c): LatLng[] => (c.latitude != null && c.longitude != null ? [{ latitude: c.latitude, longitude: c.longitude }] : []))
      const between = await routeKmByVisit(points.slice(1).map((to, i) => ({ visitId: String(i), from: points[i]!, to })))
      const homeLegs = home && points.length > 0 ? await legDistances([[home, points[0]!], [points.at(-1)!, home]]) : null
      sources.push(...between.sources, ...(homeLegs ?? []).map((d) => d.source))
      const totals = dayKm(
        { calculated: true, homeToFirstMeters: homeLegs?.[0]?.meters ?? null, lastToHomeMeters: homeLegs?.[1]?.meters ?? null },
        [...between.km.values()],
      )
      days.push({ promotorId: p.id, date, km: totals.totalKm ?? 0, homeKm: totals.homeKm, clients: clients.map((c) => ({ id: c.id, name: c.name })) })
    }
  }
  return { days, source: combineSources(sources) }
}

// ---------------------------------------------------------------- Executado

/**
 * O que foi feito nas jornadas pedidas (só as que tiveram atendimento aberto): o km do dia, com a mesma conta do
 * relatório de execução e da tela de quilometragem, e os clientes na ordem do primeiro check-in de cada um.
 */
async function executedDays(where: Prisma.WorkDayWhereInput) {
  const days = await prisma.workDay.findMany({
    where: { ...where, startedAt: { not: null } },
    select: {
      promotorId: true,
      date: true,
      gpsKmAt: true,
      homeToFirstMeters: true,
      lastToHomeMeters: true,
      visits: {
        where: { status: { not: 'CANCELADA' } },
        select: {
          id: true,
          client: { select: clientSelect },
          sessions: { select: { checkinAt: true, checkoutAt: true, checkinLat: true, checkinLng: true, checkoutLat: true, checkoutLng: true } },
        },
      },
    },
  })
  const out = new Map<string, ExecutedDay>()
  for (const d of days) {
    const date = fromDbDate(d.date)
    const sessions = d.visits.flatMap((v) => v.sessions.map((s) => ({ ...s, visit: v }))).sort((a, b) => a.checkinAt.getTime() - b.checkinAt.getTime())
    const legs = travelLegs(sessions).flatMap(({ from, to }) => {
      const ends = legPoints({ ...from, client: from.visit.client }, { ...to, client: to.visit.client })
      return ends ? [{ visitId: to.visit.id, from: ends[0], to: ends[1] }] : []
    })
    const { km } = await routeKmByVisit(legs)
    const totals = dayKm({ calculated: !!d.gpsKmAt, homeToFirstMeters: d.homeToFirstMeters, lastToHomeMeters: d.lastToHomeMeters }, [...km.values()])
    const clients: ClientRef[] = []
    for (const s of sessions) if (!clients.some((c) => c.id === s.visit.client.id)) clients.push({ id: s.visit.client.id, name: s.visit.client.name })
    const worked = sessions.length > 0
    out.set(keyOf(d.promotorId, date), {
      promotorId: d.promotorId,
      date,
      worked,
      km: !worked ? 0 : d.gpsKmAt ? (totals.totalKm ?? 0) : null,
      homeKm: totals.homeKm,
      // Duas aberturas do mesmo cliente com outro no meio (reabrir em seguida não é deslocamento)
      returned: sessions.filter((s, i) => s.visit.id !== sessions[i - 1]?.visit.id).length > clients.length,
      clients,
    })
  }
  return out
}

// ---------------------------------------------------------------- Acerto

const closingInclude = { closedBy: { select: { id: true, name: true } }, reopenedBy: { select: { id: true, name: true } } } satisfies Prisma.KmClosingInclude

function activeClosing(month: string) {
  return prisma.kmClosing.findFirst({ where: { month, reopenedAt: null }, orderBy: { closedAt: 'desc' }, include: closingInclude })
}

/**
 * Dias que o fechamento de `month` acertaria agora: os de meses anteriores com a previsão fechada, que já passaram e
 * ainda não entraram em nenhum pagamento. São os dias previstos e os que tiveram atendimento (dia fora da previsão
 * também conta: o previsto dele é zero).
 */
async function unsettledDays(month: string, today: string, promotorIds: string[]) {
  const closings = await prisma.kmClosing.findMany({ where: { reopenedAt: null, month: { lt: month } }, select: { id: true, month: true } })
  if (closings.length === 0 || promotorIds.length === 0) return []
  const months = closings.map((c) => c.month)
  const closingIds = closings.map((c) => c.id)
  const rows = await prisma.$queryRaw<{ promotorId: string; date: Date }[]>(Prisma.sql`
    SELECT d."promotorId", d."date" FROM (
      SELECT w."promotorId", w."date" FROM "WorkDay" w
      WHERE w."startedAt" IS NOT NULL AND w."date" < ${today}::date AND to_char(w."date", 'YYYY-MM') = ANY(${months}::text[])
      UNION
      SELECT p."promotorId", p."date" FROM "KmPlannedDay" p
      WHERE p."closingId" = ANY(${closingIds}::text[]) AND p."date" < ${today}::date
    ) d
    WHERE d."promotorId" = ANY(${promotorIds}::text[])
      AND NOT EXISTS (SELECT 1 FROM "KmSettledDay" s WHERE s."promotorId" = d."promotorId" AND s."date" = d."date")
    ORDER BY d."date"`)
  return rows.map((r) => ({ promotorId: r.promotorId, date: fromDbDate(r.date) }))
}

/** O previsto gravado (dos fechamentos que valem) dos promotores nas datas pedidas. */
async function plannedOn(promotorIds: string[], dates: string[]) {
  if (dates.length === 0) return new Map<string, PlannedDay>()
  const rows = await prisma.kmPlannedDay.findMany({
    where: { closing: { reopenedAt: null }, promotorId: { in: promotorIds }, date: { in: dates.map(toDbDate) } },
    select: { promotorId: true, date: true, km: true, homeKm: true, clients: true },
  })
  return new Map(rows.map((r) => [keyOf(r.promotorId, fromDbDate(r.date)), toPlanned(r)]))
}

function toPlanned(r: { promotorId: string; date: Date; km: number; homeKm: number | null; clients: Prisma.JsonValue }): PlannedDay {
  return { promotorId: r.promotorId, date: fromDbDate(r.date), km: r.km, homeKm: r.homeKm, clients: r.clients as ClientRef[] }
}

// ---------------------------------------------------------------- Comparação de um dia

type DayState = 'por_vir' | 'a_calcular' | 'nao_trabalhou' | 'feito'

/**
 * Previsto x executado de um dia. Vale o número gravado, se o dia já entrou em acerto. O dia de hoje e os próximos ainda
 * não têm executado; o dia passado sem atendimento conta zero.
 */
function compareDay(date: string, today: string, planned: PlannedDay | undefined, executed: ExecutedDay | undefined, settled: SettledDay | undefined) {
  const plannedKm = settled ? settled.plannedKm : (planned?.km ?? null)
  let state: DayState
  if (date >= today) state = 'por_vir'
  else if (settled) state = executed?.worked || settled.executedKm > 0 ? 'feito' : 'nao_trabalhou'
  else if (!executed?.worked) state = 'nao_trabalhou'
  else state = executed.km == null ? 'a_calcular' : 'feito'
  const executedKm = state === 'por_vir' || state === 'a_calcular' ? null : settled ? settled.executedKm : (executed?.km ?? 0)
  const plannedIds = planned?.clients.map((c) => c.id) ?? []
  const doneIds = executed?.clients.map((c) => c.id) ?? []
  const counted = state === 'feito' || state === 'nao_trabalhou'
  return {
    date,
    plannedKm,
    plannedClients: planned?.clients.map((c) => c.name) ?? [],
    state,
    executedKm,
    executedClients: executed?.clients.map((c) => c.name) ?? [],
    diffKm: executedKm != null ? round1(executedKm - (plannedKm ?? 0)) : null,
    /** Os clientes previstos que foram atendidos saíram em outra ordem */
    reordered: counted && doneIds.filter((id) => plannedIds.includes(id)).join() !== plannedIds.filter((id) => doneIds.includes(id)).join(),
    /** Previstos e não atendidos */
    missed: counted ? (planned?.clients.filter((c) => !doneIds.includes(c.id)).map((c) => c.name) ?? []) : [],
    /** Atendidos fora da previsão (cliente extra, visita pontual incluída depois, substituição) */
    added: counted ? (executed?.clients.filter((c) => !plannedIds.includes(c.id)).map((c) => c.name) ?? []) : [],
    /** Voltou a um cliente que já tinha atendido no dia (o caminho de volta conta) */
    returned: state === 'feito' && !!executed?.returned,
    /**
     * A ida e a volta de casa entraram só de um lado, porque a casa do promotor foi marcada (ou apagada) depois da
     * previsão: 'executado' = só no executado; 'previsto' = só no previsto
     */
    homeOnly:
      state !== 'feito' || !planned || !executed?.worked || (planned.homeKm == null) === (executed.homeKm == null)
        ? null
        : planned.homeKm == null
          ? ('executado' as const)
          : ('previsto' as const),
    /** Mês do pagamento em que a diferença entrou; vazio: ainda não entrou em acerto */
    settledIn: settled?.month ?? null,
  }
}

export type KmCompareDay = ReturnType<typeof compareDay>

// ---------------------------------------------------------------- Mês

/** O acerto que entra no pagamento de um mês em aberto, calculado agora (o fechamento grava estes mesmos números). */
async function adjustmentPreview(month: string, today: string, promotorIds: string[]) {
  const candidates = await unsettledDays(month, today, promotorIds)
  const dates = [...new Set(candidates.map((c) => c.date))]
  const planned = await plannedOn(promotorIds, dates)
  const executed = dates.length ? await executedDays({ promotorId: { in: promotorIds }, date: { in: dates.map(toDbDate) } }) : new Map<string, ExecutedDay>()
  return { candidates, planned, executed }
}

export type KmMonthOptions = {
  /** Promotores que quem pede pode ver */
  promotorIds: string[]
  /** Traz os dias de cada promotor (peça para um promotor só) */
  details?: boolean
}

/** A quilometragem do mês: do que foi gravado, se o mês está fechado; calculada agora, se está em aberto. */
export async function kmMonth(month: string, { promotorIds, details = false }: KmMonthOptions) {
  const today = todayIn()
  const { gte, lt } = monthRange(month)
  const monthDates = datesOf(month)
  const closing = await activeClosing(month)
  const promotores: Promotor[] = await prisma.user.findMany({
    where: { id: { in: promotorIds }, role: 'PROMOTOR' },
    select: { id: true, name: true, active: true, addressLat: true, addressLng: true },
  })
  const ids = promotores.map((p) => p.id)

  // Previsto do mês: o gravado, ou o roteiro fixo de agora
  let planned: PlannedDay[]
  let distanceSource: DistanceMode | null = null
  if (closing) {
    const rows = await prisma.kmPlannedDay.findMany({
      where: { closingId: closing.id, promotorId: { in: ids } },
      select: { promotorId: true, date: true, km: true, homeKm: true, clients: true },
    })
    planned = rows.map(toPlanned)
  } else {
    const forecast = await forecastMonth(month, promotores.filter((p) => p.active))
    planned = forecast.days
    distanceSource = forecast.source
  }
  const plannedByKey = new Map(planned.map((d) => [keyOf(d.promotorId, d.date), d]))

  // Acerto que entra neste pagamento: o gravado, ou o que seria gravado agora
  type Adjustment = { promotorId: string; date: string; planned: PlannedDay | undefined; executed: ExecutedDay | undefined; settled: SettledDay | undefined }
  let adjustment: Adjustment[]
  if (closing) {
    const rows = await prisma.kmSettledDay.findMany({ where: { closingId: closing.id, promotorId: { in: ids } }, orderBy: { date: 'asc' } })
    const dates = [...new Set(rows.map((r) => fromDbDate(r.date)))]
    // Os clientes de cada dia só interessam ao detalhe: os números já estão gravados
    const plannedThen = details ? await plannedOn(ids, dates) : new Map<string, PlannedDay>()
    const executedThen = details && dates.length ? await executedDays({ promotorId: { in: ids }, date: { in: dates.map(toDbDate) } }) : new Map<string, ExecutedDay>()
    adjustment = rows.map((r) => {
      const date = fromDbDate(r.date)
      const k = keyOf(r.promotorId, date)
      return {
        promotorId: r.promotorId,
        date,
        planned: plannedThen.get(k),
        executed: executedThen.get(k),
        settled: { promotorId: r.promotorId, date, plannedKm: r.plannedKm, executedKm: r.executedKm, month },
      }
    })
  } else {
    const preview = await adjustmentPreview(month, today, ids)
    adjustment = preview.candidates.map((c) => {
      const k = keyOf(c.promotorId, c.date)
      return { ...c, planned: preview.planned.get(k), executed: preview.executed.get(k), settled: undefined }
    })
  }

  // Conferência dos dias deste mês que já passaram: os já acertados (em pagamentos seguintes) e os outros, ao vivo
  const started = monthDates[0]! < today
  const settledOwn = new Map<string, SettledDay>()
  let executedOwn = new Map<string, ExecutedDay>()
  if (started) {
    const rows = await prisma.kmSettledDay.findMany({
      where: { promotorId: { in: ids }, date: { gte, lt } },
      select: { promotorId: true, date: true, plannedKm: true, executedKm: true, closing: { select: { month: true } } },
    })
    for (const r of rows) {
      const date = fromDbDate(r.date)
      settledOwn.set(keyOf(r.promotorId, date), { promotorId: r.promotorId, date, plannedKm: r.plannedKm, executedKm: r.executedKm, month: r.closing.month })
    }
    const until = fromDbDate(lt) < today ? lt : toDbDate(today)
    executedOwn = await executedDays({ promotorId: { in: ids }, date: { gte, lt: until } })
  }

  const adjustmentOf = groupBy(adjustment, (a) => a.promotorId)
  const plannedOf = groupBy(planned, (d) => d.promotorId)
  const executedOf = groupBy([...executedOwn.values()], (d) => d.promotorId)
  const settledOf = groupBy([...settledOwn.values()], (d) => d.promotorId)

  const rows = promotores
    .map((p) => {
      const own = plannedOf.get(p.id) ?? []
      const adjDays = (adjustmentOf.get(p.id) ?? []).map((a) => compareDay(a.date, today, a.planned, a.executed, a.settled))
      const adjCounted = adjDays.filter((d) => d.executedKm != null)
      // Dias do mês com previsão ou com atendimento, em ordem
      const ownDates = [...new Set([...own.map((d) => d.date), ...(executedOf.get(p.id) ?? []).map((d) => d.date), ...(settledOf.get(p.id) ?? []).map((d) => d.date)])].sort()
      const monthDays = ownDates.map((date) => {
        const k = keyOf(p.id, date)
        return compareDay(date, today, plannedByKey.get(k), executedOwn.get(k), settledOwn.get(k))
      })
      const past = monthDays.filter((d) => d.state !== 'por_vir')
      const pastCounted = past.filter((d) => d.executedKm != null)
      const plannedKm = sum(own.map((d) => d.km))
      const adjustmentKm = sum(adjCounted.map((d) => d.diffKm!))
      return {
        promotor: { id: p.id, name: p.name, active: p.active },
        /** A previsão conta a ida e a volta de casa (a casa está marcada no cadastro) */
        home: closing ? own.some((d) => d.homeKm != null) : p.addressLat != null && p.addressLng != null,
        planned: { days: own.length, visits: own.reduce((n, d) => n + d.clients.length, 0), km: plannedKm },
        /** Acerto de dias anteriores que entra neste pagamento */
        adjustment: {
          days: adjCounted.length,
          plannedKm: sum(adjCounted.map((d) => d.plannedKm ?? 0)),
          executedKm: sum(adjCounted.map((d) => d.executedKm!)),
          diffKm: adjustmentKm,
          /** Dias com o km ainda a calcular: ficam para o fechamento seguinte */
          pendingDays: adjDays.length - adjCounted.length,
        },
        payKm: round1(plannedKm + adjustmentKm),
        /** Os dias deste mês que já passaram: previsto x executado até ontem */
        check: started
          ? {
              days: pastCounted.length,
              plannedKm: sum(pastCounted.map((d) => d.plannedKm ?? 0)),
              executedKm: sum(pastCounted.map((d) => d.executedKm!)),
              diffKm: sum(pastCounted.map((d) => d.diffKm!)),
              pendingDays: past.length - pastCounted.length,
              settledDays: past.filter((d) => d.settledIn).length,
            }
          : null,
        details: details ? { adjustment: adjDays, days: monthDays } : null,
      }
    })
    .filter((r) => r.planned.days > 0 || r.adjustment.days > 0 || r.adjustment.pendingDays > 0 || (r.check && (r.check.days > 0 || r.check.pendingDays > 0)))
    .sort((a, b) => a.promotor.name.localeCompare(b.promotor.name, 'pt-BR'))

  const previous = previousMonth(month)
  const reopened = closing
    ? null
    : await prisma.kmClosing.findFirst({ where: { month, reopenedAt: { not: null } }, orderBy: { reopenedAt: 'desc' }, include: closingInclude })
  const total = (f: (r: (typeof rows)[number]) => number) => sum(rows.map(f))
  const autoClose = !closing && routingEnabled() && closesItself(month, today, reopened?.reopenedAt)
  return {
    month,
    status: closing ? ('FECHADO' as const) : ('ABERTO' as const),
    /** closedBy vazio: fechou sozinho na virada do mês */
    closing: closing ? { closedAt: closing.closedAt, closedBy: closing.closedBy } : null,
    /** Dia em que o mês em aberto fecha sozinho; vazio: só fecha pelo administrador */
    autoCloseOn: !autoClose ? null : monthDates[0]! > today ? monthDates[0]! : today,
    /** Última reabertura do mês, para saber que ele já foi fechado antes */
    reopened: reopened?.reopenedAt ? { reopenedAt: reopened.reopenedAt, reopenedBy: reopened.reopenedBy } : null,
    /** Último dia que entra no acerto: a véspera do fechamento (do mês em aberto, ontem) */
    through: closing ? fromDbDate(closing.through) : addDays(today, -1),
    /** O mês já tem dias passados para conferir */
    started,
    /** De onde saíram as distâncias do previsto calculado agora (vazio no mês fechado) */
    distanceSource,
    /** O mês anterior tem a previsão fechada? Sem ela, os dias dele não entram em acerto */
    previous: { month: previous, closed: !!(await activeClosing(previous)) },
    rows,
    totals: {
      plannedKm: total((r) => r.planned.km),
      adjustmentKm: total((r) => r.adjustment.diffKm),
      adjustmentDays: rows.reduce((n, r) => n + r.adjustment.days, 0),
      pendingDays: rows.reduce((n, r) => n + r.adjustment.pendingDays, 0),
      payKm: total((r) => r.payKm),
    },
  }
}

export type KmMonth = Awaited<ReturnType<typeof kmMonth>>

// ---------------------------------------------------------------- Fechamento

const lockClosings = (tx: Prisma.TransactionClient) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('km-fechamento'))`
const BATCH = 500

/**
 * Fecha o mês: grava o previsto de todos os promotores ativos e o acerto dos dias que já passaram. Pode ser fechado em
 * qualquer dia. Só não fecha com o servidor de rotas fora do ar: o previsto sairia em linha reta, menor que o real.
 * userId vazio: fechou sozinho (closeDueKmMonth).
 */
export async function closeKmMonth(month: string, userId: string | null, today = todayIn()) {
  const routing = routingStatus()
  const offline = () => conflict('O servidor de rotas está fora do ar, e a previsão sairia em linha reta. Tente de novo em alguns minutos.', 'ROTAS_FORA_DO_AR')
  if (routing.enabled ? routing.down : process.env.NODE_ENV === 'production') throw offline()
  if (await activeClosing(month)) throw conflict('Este mês já está fechado.', 'MES_FECHADO')

  const promotores: Promotor[] = await prisma.user.findMany({
    where: { role: 'PROMOTOR' },
    select: { id: true, name: true, active: true, addressLat: true, addressLng: true },
  })
  const forecast = await forecastMonth(month, promotores.filter((p) => p.active))
  const preview = await adjustmentPreview(month, today, promotores.map((p) => p.id))
  // O servidor de rotas caiu no meio da conta: parte teria saído em linha reta sem aviso
  if (routingStatus().failures !== routing.failures) throw offline()

  const settled = preview.candidates.flatMap((c) => {
    const k = keyOf(c.promotorId, c.date)
    const day = compareDay(c.date, today, preview.planned.get(k), preview.executed.get(k), undefined)
    // Dia com o km ainda a calcular fica para o próximo fechamento
    return day.executedKm != null ? [{ promotorId: c.promotorId, date: toDbDate(c.date), plannedKm: day.plannedKm ?? 0, executedKm: day.executedKm }] : []
  })

  try {
    await prisma.$transaction(async (tx) => {
      await lockClosings(tx)
      if (await tx.kmClosing.findFirst({ where: { month, reopenedAt: null }, select: { id: true } })) throw conflict('Este mês já está fechado.', 'MES_FECHADO')
      const closing = await tx.kmClosing.create({ data: { month, closedById: userId, through: toDbDate(addDays(today, -1)) } })
      for (let i = 0; i < forecast.days.length; i += BATCH) {
        await tx.kmPlannedDay.createMany({
          data: forecast.days.slice(i, i + BATCH).map((d) => ({ closingId: closing.id, promotorId: d.promotorId, date: toDbDate(d.date), km: d.km, homeKm: d.homeKm, clients: d.clients })),
        })
      }
      for (let i = 0; i < settled.length; i += BATCH) {
        await tx.kmSettledDay.createMany({ data: settled.slice(i, i + BATCH).map((s) => ({ ...s, closingId: closing.id })) })
      }
    })
  } catch (error) {
    // Outro fechamento acertou os mesmos dias enquanto este era calculado (cada dia entra num pagamento só)
    if (isUniqueViolation(error)) throw conflict('Outro mês acabou de ser fechado e mudou o acerto. Confira os números e feche de novo.', 'ACERTO_MUDOU')
    throw error
  }
}

/** Hora do dia 1º em que o mês fecha sozinho: o km do último dia do mês anterior já foi calculado de madrugada. */
const AUTO_CLOSE_HOUR = 6
/**
 * Até que dia o mês ainda fecha sozinho, se não deu no dia 1º (API parada, servidor de rotas fora do ar). Depois disso só
 * o administrador fecha: a previsão sairia do roteiro de agora, que pode já não ser o do pagamento.
 */
const AUTO_CLOSE_LAST_DAY = 5

/**
 * O mês em aberto ainda vai fechar sozinho? O que o administrador reabriu depois que o mês começou, não: ele reabriu para
 * mexer, e fecha quando terminar.
 */
function closesItself(month: string, today: string, reopenedAt: Date | null | undefined) {
  if (today > `${month}-${String(AUTO_CLOSE_LAST_DAY).padStart(2, '0')}`) return false
  return !reopenedAt || reopenedAt < localDayRange(`${month}-01`).start
}

/**
 * Fecha sozinho o mês que acabou de começar (o km dele é pago no início do mês), com o acerto do mês anterior inteiro.
 * Chamado de tempos em tempos pelo servidor; devolve o mês fechado, ou vazio se não havia o que fechar. Com o servidor de
 * rotas fora do ar dá erro, como no fechamento pelo painel, e a próxima chamada tenta de novo.
 */
export async function closeDueKmMonth(now = new Date()) {
  const today = todayIn(undefined, now)
  const month = today.slice(0, 7)
  if (today === `${month}-01` && hourIn(undefined, now) < AUTO_CLOSE_HOUR) return null
  if (!closesItself(month, today, null) || (await activeClosing(month))) return null
  const reopened = await prisma.kmClosing.findFirst({ where: { month, reopenedAt: { not: null } }, orderBy: { reopenedAt: 'desc' }, select: { reopenedAt: true } })
  if (!closesItself(month, today, reopened?.reopenedAt)) return null
  try {
    await closeKmMonth(month, null, today)
    return month
  } catch (error) {
    // O administrador fechou enquanto este era calculado
    if (error instanceof HttpError && error.code === 'MES_FECHADO') return null
    throw error
  }
}

/**
 * Reabre o mês: a previsão volta a ser calculada pelo roteiro de agora, e os dias que este fechamento tinha acertado
 * voltam a esperar o próximo. Não reabre enquanto outro pagamento tiver usado a previsão deste mês no acerto: aquele
 * precisa ser reaberto antes.
 */
export async function reopenKmMonth(month: string, userId: string) {
  await prisma.$transaction(async (tx) => {
    await lockClosings(tx)
    const closing = await tx.kmClosing.findFirst({ where: { month, reopenedAt: null }, select: { id: true } })
    if (!closing) throw notFound('Fechamento')
    const { gte, lt } = monthRange(month)
    const used = await tx.kmSettledDay.findMany({ where: { date: { gte, lt } }, distinct: ['closingId'], select: { closing: { select: { month: true } } } })
    if (used.length > 0) {
      const months = [...new Set(used.map((u) => u.closing.month))].sort()
      throw conflict(`A previsão deste mês já foi usada no acerto de ${months.join(', ')}. Reabra ${months.length > 1 ? 'esses meses' : 'esse mês'} antes.`, 'PREVISAO_USADA', { months })
    }
    await tx.kmSettledDay.deleteMany({ where: { closingId: closing.id } })
    await tx.kmClosing.update({ where: { id: closing.id }, data: { reopenedById: userId, reopenedAt: new Date() } })
  })
}
