import { prisma, Prisma } from '../db'
import { addDays, fromDbDate, toDbDate } from '../lib/dates'
import { conflict } from '../lib/errors'
import { opNow, opToday } from '../lib/moment'
import { visitRuleColumns } from './route-rules'
import { clientsInDay, ensureWorkDay, lockPromotorDay, nextPosition, planRouteDay, reopenDay, returnAdvanced, type PlannedVisit } from './workdays'

export { returnAdvanced, returnStaleAdvanced } from './workdays'

/**
 * Adiantar um dia do roteiro. O promotor pede (liberação ADIANTAR_DIA) para fazer hoje o roteiro de um dos próximos
 * ADVANCE_DAYS_AHEAD dias corridos; com a aprovação do supervisor, os clientes daquele dia entram no fim da lista de hoje
 * (origem ADIANTADA, uma lista só, na ordem do roteiro daquele dia) e cada um ganha um RouteAdvance.
 *
 * No dia de origem esses clientes não entram (planRouteDay): o dia mostra cada um como "adiantado, feito em X", e o
 * promotor pode abrir de novo um cliente ou o roteiro inteiro (reopenAdvanced). O adiantado que ficou sem atendimento
 * volta para o dia dele (returnAdvanced): no encerramento do roteiro, no encerramento automático do dia esquecido e,
 * em último caso, quando o dia seguinte é gerado.
 *
 * Os cálculos seguem os de sempre: o adiantado feito é uma visita normal do dia em que foi feito (tempos, km, relatórios);
 * o dia de origem fica sem visita dele. O roteiro fixo e a previsão de km do mês (services/km-month.ts) não mudam.
 */

/** Até quantos dias corridos à frente o promotor pode adiantar. */
export const ADVANCE_DAYS_AHEAD = 7

type Tx = Prisma.TransactionClient
type Db = Tx | typeof prisma

const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']

/** "quarta, 23/12" */
export function dayLabel(date: string) {
  const [, m, d] = date.split('-')
  return `${WEEKDAYS[toDbDate(date).getUTCDay()]}, ${d}/${m}`
}

const isClosed = (wd: { closedAt: Date | null; endedAt: Date | null }) => !!(wd.closedAt ?? wd.endedAt)

/** Clientes adiantados de uma data que ainda valem (não foram abertos de novo naquele dia): ficam fora do plano dela. */
export async function advancedClientIds(db: Db, promotorId: string, date: string) {
  const rows = await db.routeAdvance.findMany({ where: { promotorId, date: toDbDate(date), reopenedAt: null }, select: { clientId: true } })
  return rows.map((r) => r.clientId)
}

/**
 * O que adiantar a data `date` traria para hoje: os clientes do roteiro dela (já sem os adiantados antes), menos os que
 * já estão no dia de hoje (esses ficam no dia deles). Recusa a data fora da janela, o dia já gerado e o dia sem cliente.
 */
export async function planAdvance(db: Db, promotorId: string, today: string, date: string, taken: ReadonlySet<string> = new Set()) {
  if (date <= today || date > addDays(today, ADVANCE_DAYS_AHEAD)) {
    throw conflict(`Só dá para adiantar um dos próximos ${ADVANCE_DAYS_AHEAD} dias.`, 'FORA_DA_JANELA')
  }
  const target = await db.workDay.findUnique({ where: { promotorId_date: { promotorId, date: toDbDate(date) } }, select: { id: true } })
  if (target) throw conflict(`O roteiro de ${dayLabel(date)} já foi carregado e não pode mais ser adiantado.`, 'DIA_GERADO')
  const workDay = await db.workDay.findUnique({ where: { promotorId_date: { promotorId, date: toDbDate(today) } } })
  if (!workDay) throw conflict('O roteiro de hoje ainda não foi carregado. Abra o Meu dia e tente de novo.')
  const inToday = await clientsInDay(db, workDay.id)
  const plan = (await planRouteDay(db as Tx, promotorId, date)).filter((p) => !inToday.has(p.clientId) && !taken.has(p.clientId))
  if (plan.length === 0) {
    const advanced = await advancedClientIds(db, promotorId, date)
    throw advanced.length > 0
      ? conflict(`O roteiro de ${dayLabel(date)} já foi adiantado.`, 'JA_ADIANTADO')
      : conflict(`Não há clientes para adiantar em ${dayLabel(date)}.`, 'SEM_CLIENTES')
  }
  const names = await db.client.findMany({ where: { id: { in: plan.map((p) => p.clientId) } }, select: { id: true, name: true } })
  const nameOf = new Map(names.map((c) => [c.id, c.name]))
  return { workDay, plan, clients: plan.map((p) => ({ id: p.clientId, name: nameOf.get(p.clientId) ?? 'Cliente' })) }
}

/**
 * Vários dias de uma vez, na ordem das datas. Um cliente que está em mais de um dos dias entra só no primeiro (os demais
 * dias não o contam). Recusa a lista vazia, repetida ou com algum dia que não dá para adiantar.
 */
export async function planAdvanceMany(db: Db, promotorId: string, today: string, dates: string[]) {
  const sorted = [...new Set(dates)].sort()
  if (sorted.length === 0) throw conflict('Escolha ao menos um dia para adiantar.', 'SEM_DIAS')
  const taken = new Set<string>()
  const days: { date: string; label: string; clients: { id: string; name: string }[] }[] = []
  for (const date of sorted) {
    const { clients } = await planAdvance(db, promotorId, today, date, taken)
    clients.forEach((c) => taken.add(c.id))
    days.push({ date, label: dayLabel(date), clients })
  }
  return days
}

/** Efeito da aprovação para vários dias: um depois do outro, na ordem das datas (hoje cresce a cada dia). */
export async function applyAdvanceMany(tx: Tx, promotorId: string, today: string, dates: string[], requestId?: string) {
  for (const date of [...new Set(dates)].sort()) await applyAdvance(tx, promotorId, today, date, requestId)
}

/**
 * Efeito da aprovação: os clientes de `date` entram no fim de hoje, na ordem do roteiro daquele dia. Com o roteiro de hoje
 * já encerrado (o promotor terminou cedo), ele é reaberto, como ao incluir um cliente extra.
 */
export async function applyAdvance(tx: Tx, promotorId: string, today: string, date: string, requestId?: string) {
  await lockPromotorDay(tx, promotorId)
  // De novo, com a trava: o roteiro pode ter mudado desde o pedido
  const { workDay, plan } = await planAdvance(tx, promotorId, today, date)
  let position = await nextPosition(tx, workDay.id)
  let first: string | null = null
  for (const p of plan) {
    const visit = await tx.visit.create({
      data: {
        workDayId: workDay.id,
        promotorId,
        clientId: p.clientId,
        date: workDay.date,
        position: position++,
        origin: 'ADIANTADA',
        advancedFrom: toDbDate(date),
        modules: p.modules,
        ...visitRuleColumns(p),
      },
    })
    first ??= visit.id
    await tx.routeAdvance.create({ data: { promotorId, clientId: p.clientId, date: toDbDate(date), doneOn: workDay.date, visitId: visit.id, requestId } })
  }
  if (isClosed(workDay)) await reopenDay(tx, workDay, first)
}

/** O promotor devolve agora um adiantado que não vai atender hoje. */
export async function returnAdvancedVisit(promotorId: string, visitId: string) {
  const visit = await prisma.visit.findUnique({ where: { id: visitId }, select: { promotorId: true, origin: true, status: true, date: true } })
  if (!visit || visit.promotorId !== promotorId) throw conflict('Este cliente não está mais no seu roteiro de hoje. Volte e atualize a tela.', 'NAO_ENCONTRADO')
  if (visit.origin !== 'ADIANTADA') throw conflict('Só clientes adiantados voltam para o dia deles.', 'NAO_ADIANTADO')
  if (visit.status !== 'PENDENTE') throw conflict('O atendimento deste cliente já foi aberto: ele não volta mais para o dia dele.', 'STATUS_INVALIDO')
  if (fromDbDate(visit.date) !== opToday()) throw conflict('Esta visita não é do dia de hoje.', 'FORA_DO_DIA')
  const returned = await prisma.$transaction(async (tx) => {
    await lockPromotorDay(tx, promotorId)
    return returnAdvanced(tx, { id: visitId, promotorId })
  })
  if (returned.length === 0) throw conflict('O atendimento deste cliente mudou. Atualize a tela.', 'STATUS_INVALIDO')
  return { returned }
}

/** Clientes adiantados de uma data (os que ainda valem), para o dia mostrar "adiantado, feito em X". */
export async function advancedForDay(promotorId: string, date: string) {
  const rows = await prisma.routeAdvance.findMany({
    where: { promotorId, date: toDbDate(date), reopenedAt: null },
    include: { client: { select: { id: true, name: true, city: true, state: true } }, visit: { select: { status: true } } },
    orderBy: { createdAt: 'asc' },
  })
  return rows.map((r) => ({
    id: r.id,
    client: r.client,
    /** Dia em que foi atendido */
    doneOn: fromDbDate(r.doneOn),
    /** Como ficou o atendimento lá (CONCLUIDA, JUSTIFICADA...) */
    status: r.visit?.status ?? null,
  }))
}

/**
 * Abre de novo, hoje, clientes que tinham sido adiantados para outro dia (sem `ids`: o roteiro inteiro). Eles voltam
 * para o dia de hoje como clientes do roteiro, no fim da lista e na ordem do roteiro; o atendimento feito antes continua
 * no dia em que foi feito. Com o roteiro de hoje encerrado, ele é reaberto.
 */
export async function reopenAdvanced(promotorId: string, ids?: string[]) {
  const today = opToday()
  const workDay = await ensureWorkDay(promotorId, today)
  return prisma.$transaction(async (tx) => {
    await lockPromotorDay(tx, promotorId)
    const rows = await tx.routeAdvance.findMany({
      where: { promotorId, date: toDbDate(today), reopenedAt: null, ...(ids ? { id: { in: ids } } : {}) },
      include: { client: { select: { id: true, name: true } } },
    })
    if (rows.length === 0 || (ids && rows.length !== new Set(ids).size)) {
      throw conflict('Estes clientes não estão mais adiantados. Atualize a tela.', 'ROTEIRO_MUDOU')
    }
    await tx.routeAdvance.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { reopenedAt: opNow() } })
    // Já sem a marca de adiantado, eles voltam ao plano de hoje: entram com a estrutura e os botões do roteiro
    const plan = await planRouteDay(tx, promotorId, today)
    const reopened = new Set(rows.map((r) => r.clientId))
    const inDay = await clientsInDay(tx, workDay.id)
    let position = await nextPosition(tx, workDay.id)
    let first: string | null = null
    const add = async (p: Pick<PlannedVisit, 'clientId' | 'modules'> & Partial<PlannedVisit>) => {
      const visit = await tx.visit.create({
        data: {
          workDayId: workDay.id,
          promotorId,
          clientId: p.clientId,
          date: workDay.date,
          position: position++,
          modules: p.modules,
          ...(p.geofence !== undefined && p.routeOrder !== undefined ? visitRuleColumns({ geofence: p.geofence, routeOrder: p.routeOrder }) : {}),
        },
      })
      first ??= visit.id
      inDay.add(p.clientId)
    }
    for (const p of plan) if (reopened.has(p.clientId) && !inDay.has(p.clientId)) await add(p)
    // Saiu do roteiro fixo depois do adiantamento: volta com a estrutura que tinha quando foi adiantado
    for (const r of rows) {
      if (inDay.has(r.clientId) || !r.visitId) continue
      const before = await tx.visit.findUnique({ where: { id: r.visitId }, select: { modules: true } })
      await add({ clientId: r.clientId, modules: before?.modules ?? ['FOTOS', 'ATIVIDADES'] })
    }
    const current = await tx.workDay.findUniqueOrThrow({ where: { id: workDay.id } })
    if (first && isClosed(current)) await reopenDay(tx, current, first)
    return { reopened: rows.map((r) => r.client) }
  })
}

/** Os próximos dias que dá para adiantar: os clientes de cada um, o que já foi adiantado e o pedido aguardando. */
export async function advanceWindow(promotorId: string) {
  const today = opToday()
  const workDay = await ensureWorkDay(promotorId, today)
  const inToday = await clientsInDay(prisma, workDay.id)
  const end = addDays(today, ADVANCE_DAYS_AHEAD)
  const [advances, pending, generated] = await Promise.all([
    prisma.routeAdvance.findMany({
      where: { promotorId, date: { gt: toDbDate(today), lte: toDbDate(end) }, reopenedAt: null },
      select: { date: true, doneOn: true },
    }),
    prisma.permissionRequest.findMany({ where: { promotorId, type: 'ADIANTAR_DIA', status: 'PENDENTE', date: toDbDate(today) }, select: { id: true, payload: true } }),
    prisma.workDay.findMany({ where: { promotorId, date: { gt: toDbDate(today), lte: toDbDate(end) } }, select: { date: true } }),
  ])
  const generatedDates = new Set(generated.map((g) => fromDbDate(g.date)))
  const days = []
  for (let i = 1; i <= ADVANCE_DAYS_AHEAD; i++) {
    const date = addDays(today, i)
    const plan = generatedDates.has(date) ? [] : await planRouteDay(prisma, promotorId, date)
    const ids = plan.map((p) => p.clientId).filter((id) => !inToday.has(id))
    const clients = ids.length ? await prisma.client.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, city: true, state: true } }) : []
    const byId = new Map(clients.map((c) => [c.id, c]))
    const advanced = advances.filter((a) => fromDbDate(a.date) === date)
    const request = pending.find((r) => ((r.payload as { dates?: string[] } | null)?.dates ?? []).includes(date))
    days.push({
      date,
      label: dayLabel(date),
      clients: ids.map((id) => byId.get(id)!).filter(Boolean),
      /** Clientes do dia que já estão hoje (ficam no dia deles) */
      alreadyToday: plan.length - ids.length,
      /** Já adiantado: quantos clientes e em que dia foram feitos */
      advanced: advanced.length > 0 ? { count: advanced.length, doneOn: [...new Set(advanced.map((a) => fromDbDate(a.doneOn)))].sort() } : null,
      pendingRequestId: request?.id ?? null,
    })
  }
  return { today, daysAhead: ADVANCE_DAYS_AHEAD, days }
}
