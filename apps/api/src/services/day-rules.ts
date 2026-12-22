import type { AuthUser } from '../auth'
import { prisma } from '../db'
import { fromDbDate, todayIn } from '../lib/dates'
import { badRequest, conflict, notFound } from '../lib/errors'
import type { DayRules, ItemRules } from './route-rules'
import { promotorScope } from './scope'
import { ensureWorkDay } from './workdays'

/**
 * Botões do Dia do promotor no app do supervisor: cerca, ordem e almoço automático do dia, e cerca e ordem de cada
 * cliente, só hoje, sem mexer no roteiro fixo (este fica no painel, em Roteiros). Gravam na cópia do dia (WorkDay e
 * Visit .geofenceOff, .routeOrderOff, WorkDay.autoLunchOff), a mesma que o dia gerado recebe do roteiro; salvar o roteiro
 * no painel só leva ao dia o botão que mudou lá (syncTodayWithRoute), e o que foi mudado aqui fica.
 */

const closed = (wd: { closedAt: Date | null; endedAt: Date | null }) => !!(wd.closedAt ?? wd.endedAt)

/** Liga ou desliga botões do dia de hoje do promotor (ligado = a regra vale). */
export async function setTodayRules(user: AuthUser, promotorId: string, patch: Partial<DayRules>) {
  const promotor = await prisma.user.findFirst({ where: { id: promotorId, ...promotorScope(user) }, select: { id: true } })
  if (!promotor) throw notFound('Promotor')
  const workDay = await ensureWorkDay(promotor.id, todayIn())
  if (closed(workDay)) throw conflict('O roteiro de hoje já foi encerrado.', 'ROTEIRO_ENCERRADO')
  const updated = await prisma.workDay.update({
    where: { id: workDay.id },
    data: {
      ...(patch.geofence !== undefined ? { geofenceOff: !patch.geofence } : {}),
      ...(patch.routeOrder !== undefined ? { routeOrderOff: !patch.routeOrder } : {}),
      ...(patch.autoLunch !== undefined ? { autoLunchOff: !patch.autoLunch } : {}),
    },
  })
  return { geofenceOff: updated.geofenceOff, routeOrderOff: updated.routeOrderOff, autoLunchOff: updated.autoLunchOff }
}

/**
 * Liga ou desliga a cerca ou a ordem de um cliente só hoje. A cerca vale para o pendente e para o que está em
 * atendimento (desligada, solta o check-out de quem entrou fora dela); a ordem, só para o cliente do roteiro ainda
 * pendente (extra e visita pontual já ficam fora da ordem).
 */
export async function setVisitRules(user: AuthUser, visitId: string, patch: Partial<ItemRules>) {
  const visit = await prisma.visit.findFirst({ where: { id: visitId, promotor: promotorScope(user) }, include: { workDay: true } })
  if (!visit) throw notFound('Visita')
  if (fromDbDate(visit.date) !== todayIn()) throw conflict('Esta visita não é do dia de hoje.', 'FORA_DO_DIA')
  if (closed(visit.workDay)) throw conflict('O roteiro de hoje já foi encerrado.', 'ROTEIRO_ENCERRADO')
  if (visit.status !== 'PENDENTE' && visit.status !== 'EM_ATENDIMENTO') throw conflict('O atendimento deste cliente já foi finalizado.', 'STATUS_INVALIDO')
  if (patch.routeOrder !== undefined) {
    if (visit.origin !== 'ROTEIRO' && visit.origin !== 'ADIANTADA') throw badRequest('Clientes extras e visitas pontuais já ficam fora da ordem do roteiro.')
    if (visit.status !== 'PENDENTE') throw conflict('A ordem só muda para o cliente que ainda não foi aberto.', 'STATUS_INVALIDO')
  }
  const { count } = await prisma.visit.updateMany({
    where: { id: visit.id, status: patch.routeOrder !== undefined ? 'PENDENTE' : { in: ['PENDENTE', 'EM_ATENDIMENTO'] } },
    data: {
      ...(patch.geofence !== undefined ? { geofenceOff: !patch.geofence } : {}),
      ...(patch.routeOrder !== undefined ? { routeOrderOff: !patch.routeOrder } : {}),
    },
  })
  if (count === 0) throw conflict('O atendimento deste cliente mudou. Atualize a tela.', 'STATUS_INVALIDO')
  const updated = await prisma.visit.findUniqueOrThrow({ where: { id: visit.id }, select: { id: true, geofenceOff: true, routeOrderOff: true } })
  return { visitId: updated.id, geofenceOff: updated.geofenceOff, routeOrderOff: updated.routeOrderOff }
}
