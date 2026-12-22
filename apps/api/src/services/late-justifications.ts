import { prisma, type Prisma } from '../db'
import { fromDbDate, toDbDate, todayIn } from '../lib/dates'
import { badRequest, conflict, notFound, ruleViolation } from '../lib/errors'
import { isOfflineOp, opNow } from '../lib/moment'
import { assertMonthsOpen, reviewFromDate } from './justification-reviews'
import { getSettings } from './settings'

/**
 * Trava da justificativa. Cliente de um dia anterior que ficou sem atendimento e sem justificativa (status PENDENTE)
 * trava o app do promotor: ele só volta a trabalhar depois de justificar. A API também recusa as ações do promotor
 * enquanto houver pendência (assertNoLateJustifications), para valer mesmo em versão antiga do app.
 *
 * Só conta a partir de "justificationLockFrom" (data gravada pela migração trava_justificativa, no dia em que a função
 * foi ao ar): os "não feitos" de antes dela não travam. Sem a chave, não há trava.
 *
 * A justificativa feita depois do dia é a mesma de sempre (motivo + texto, status JUSTIFICADA); justifiedAt num dia
 * posterior ao da visita mostra que ela foi feita depois.
 */

const LOCK_KEY = 'justificationLockFrom'

async function lockFrom(): Promise<string | null> {
  const row = await prisma.setting.findUnique({ where: { key: LOCK_KEY } })
  const value = row?.value
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null
}

/** Visitas que travam o promotor, ou null quando a trava não está ligada. */
async function lateWhere(promotorId: string): Promise<Prisma.VisitWhereInput | null> {
  const from = await lockFrom()
  const today = todayIn()
  if (!from || from >= today) return null
  // O adiantado sem atendimento não é "não feito": volta para o dia dele (services/route-advances.ts)
  return { promotorId, status: 'PENDENTE', origin: { not: 'ADIANTADA' }, date: { gte: toDbDate(from), lt: toDbDate(today) } }
}

export async function countLateJustifications(promotorId: string) {
  const where = await lateWhere(promotorId)
  return where ? prisma.visit.count({ where }) : 0
}

export async function assertNoLateJustifications(promotorId: string) {
  const count = await countLateJustifications(promotorId)
  if (count > 0) {
    throw conflict(
      `Você tem ${count} ${count === 1 ? 'cliente de dia anterior' : 'clientes de dias anteriores'} sem justificativa. Justifique antes de continuar.`,
      'JUSTIFICATIVA_PENDENTE',
      { count },
    )
  }
}

/** Clientes a justificar, agrupados por dia (do mais antigo ao mais recente), com os motivos e o tamanho mínimo do texto. */
export async function listLateJustifications(promotorId: string) {
  const where = await lateWhere(promotorId)
  const [visits, reasons, settings] = await Promise.all([
    where
      ? prisma.visit.findMany({
          where,
          select: { id: true, date: true, position: true, client: { select: { id: true, name: true, city: true } } },
          orderBy: [{ date: 'asc' }, { position: 'asc' }],
        })
      : [],
    prisma.justificationReason.findMany({ where: { active: true }, orderBy: [{ position: 'asc' }, { label: 'asc' }] }),
    getSettings(promotorId),
  ])
  const days = new Map<string, { date: string; visits: { id: string; position: number; client: { id: string; name: string; city: string | null } }[] }>()
  for (const v of visits) {
    const date = fromDbDate(v.date)
    const day = days.get(date) ?? { date, visits: [] }
    day.visits.push({ id: v.id, position: v.position, client: v.client })
    days.set(date, day)
  }
  return {
    count: visits.length,
    days: [...days.values()],
    reasons: reasons.map((r) => ({ id: r.id, label: r.label })),
    justificationMinLength: settings.justificationMinLength,
  }
}

export type LateJustification = { visitId: string; reasonId: string; text?: string }

/** Grava as justificativas dos dias anteriores. Todas na mesma transação: ou entram todas, ou nenhuma. */
export async function justifyLate(promotorId: string, items: LateJustification[]) {
  if (items.length === 0) throw badRequest('Nenhuma justificativa enviada.')
  if (new Set(items.map((i) => i.visitId)).size !== items.length) throw badRequest('Há um cliente repetido nas justificativas.')
  const where = await lateWhere(promotorId)
  if (!where) throw conflict('Não há clientes de dias anteriores para justificar.', 'ROTEIRO_MUDOU')
  const offline = isOfflineOp()

  const settings = await getSettings(promotorId)
  const min = settings.justificationMinLength
  const [visits, reasons] = await Promise.all([
    prisma.visit.findMany({ where: { ...where, id: { in: items.map((i) => i.visitId) } }, select: { id: true, client: { select: { name: true } } } }),
    prisma.justificationReason.findMany({ where: { id: { in: items.map((i) => i.reasonId) }, ...(offline ? {} : { active: true }) }, select: { id: true } }),
  ])
  // Justificado offline: cliente que deixou de estar pendente até o envio chegar (o administrador justificou pelo
  // promotor) fica de fora, e os demais entram
  if (offline) items = items.filter((i) => visits.some((v) => v.id === i.visitId))
  if (visits.length !== items.length) {
    throw conflict('Um dos clientes não está mais pendente. Atualize a lista.', 'ROTEIRO_MUDOU')
  }
  for (const item of items) {
    if (!reasons.some((r) => r.id === item.reasonId)) throw badRequest('Motivo de justificativa inválido.')
    if (!offline && (item.text?.trim().length ?? 0) < min) {
      const client = visits.find((v) => v.id === item.visitId)?.client.name ?? 'cliente'
      throw ruleViolation(`Descreva a justificativa de ${client} com pelo menos ${min} caracteres.`, 'JUSTIFICATIVA_CURTA', { visitId: item.visitId })
    }
  }

  const now = opNow()
  await prisma.$transaction(async (tx) => {
    for (const item of items) {
      const { count } = await tx.visit.updateMany({
        where: { id: item.visitId, promotorId, status: 'PENDENTE' },
        data: { status: 'JUSTIFICADA', justificationReasonId: item.reasonId, justificationText: (item.text ?? '').trim(), justifiedAt: now },
      })
      if (count === 0 && !offline) throw conflict('Um dos clientes não está mais pendente. Atualize a lista.', 'ROTEIRO_MUDOU')
    }
  })
  return { justified: items.length, remaining: await countLateJustifications(promotorId) }
}

// ---------------- Justificar pelo promotor (só administrador, pelo painel) ----------------

export const MAX_JUSTIFY_FOR_PROMOTOR = 500

/** Promotores com clientes de dias anteriores sem justificativa (que travam o app), com o total e o período. */
export async function lateJustificationsOverview() {
  const from = await lockFrom()
  const today = todayIn()
  if (!from || from >= today) return { promotores: [] }
  const rows = await prisma.visit.groupBy({
    by: ['promotorId'],
    where: { status: 'PENDENTE', origin: { not: 'ADIANTADA' }, date: { gte: toDbDate(from), lt: toDbDate(today) }, promotor: { role: 'PROMOTOR' } },
    _count: true,
    _min: { date: true },
    _max: { date: true },
  })
  const users = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.promotorId) } }, select: { id: true, name: true } })
  return {
    promotores: rows
      .map((r) => ({
        promotor: users.find((u) => u.id === r.promotorId) ?? { id: r.promotorId, name: '—' },
        count: r._count,
        from: r._min.date ? fromDbDate(r._min.date) : null,
        to: r._max.date ? fromDbDate(r._max.date) : null,
      }))
      .sort((a, b) => a.promotor.name.localeCompare(b.promotor.name, 'pt-BR')),
  }
}

/** Clientes a justificar de um promotor (a mesma lista que aparece na trava do app dele). */
export async function lateJustificationsOf(promotorId: string) {
  const promotor = await prisma.user.findFirst({ where: { id: promotorId, role: 'PROMOTOR' }, select: { id: true, name: true } })
  if (!promotor) throw notFound('Promotor')
  return { promotor, ...(await listLateJustifications(promotorId)) }
}

/**
 * O administrador justifica, de uma vez, clientes de dias anteriores de um promotor (o mesmo motivo e texto para
 * todos) e a justificativa já entra como Aceita, decidida por ele (não desconta da aderência e o supervisor não muda).
 * Fica registrado quem justificou (justifiedById). Tudo na mesma transação: ou entram todas, ou nenhuma. Só valem
 * clientes que travam o app (dias anteriores, a partir da data da trava, ainda pendentes). O app do promotor destrava
 * quando não sobra nenhum.
 */
export async function justifyLateForPromotor(
  adminId: string,
  body: { promotorId: string; visitIds: string[]; reasonId: string; text: string },
) {
  const ids = [...new Set(body.visitIds)]
  if (ids.length === 0) throw badRequest('Nenhum cliente selecionado.')
  if (ids.length > MAX_JUSTIFY_FOR_PROMOTOR) throw badRequest(`Selecione no máximo ${MAX_JUSTIFY_FOR_PROMOTOR} clientes de uma vez.`)
  const promotor = await prisma.user.findFirst({ where: { id: body.promotorId, role: 'PROMOTOR' }, select: { id: true } })
  if (!promotor) throw notFound('Promotor')
  const where = await lateWhere(body.promotorId)
  if (!where) throw conflict('Este promotor não tem clientes de dias anteriores para justificar.', 'ROTEIRO_MUDOU')

  const [visits, reason, settings, reviewFrom] = await Promise.all([
    prisma.visit.findMany({ where: { ...where, id: { in: ids } }, select: { id: true, date: true } }),
    prisma.justificationReason.findFirst({ where: { id: body.reasonId, active: true }, select: { id: true } }),
    getSettings(body.promotorId),
    reviewFromDate(),
  ])
  if (visits.length !== ids.length) {
    throw conflict('Algum cliente não está mais pendente (o promotor pode ter justificado agora). Atualize a lista.', 'ROTEIRO_MUDOU')
  }
  if (!reason) throw badRequest('Motivo de justificativa inválido.')
  const text = body.text.trim()
  if (!text) throw badRequest('Escreva a justificativa.')
  const min = settings.justificationMinLength
  if (text.length < min) throw ruleViolation(`Descreva a justificativa com pelo menos ${min} caracteres.`, 'JUSTIFICATIVA_CURTA')
  await assertMonthsOpen(visits.map((v) => v.date))

  const now = new Date()
  // Sem avaliação para dias anteriores ao início da avaliação (eles não aparecem na lista; não acontece com as datas atuais)
  const reviewed = visits.filter((v) => !reviewFrom || fromDbDate(v.date) >= reviewFrom).map((v) => v.id)
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.visit.updateMany({
      where: { id: { in: ids }, promotorId: body.promotorId, status: 'PENDENTE' },
      data: { status: 'JUSTIFICADA', justificationReasonId: reason.id, justificationText: text, justifiedAt: now, justifiedById: adminId },
    })
    if (count !== ids.length) throw conflict('Algum cliente não está mais pendente (o promotor pode ter justificado agora). Atualize a lista.', 'ROTEIRO_MUDOU')
    for (const visitId of reviewed) {
      await tx.justificationReview.upsert({
        where: { visitId },
        create: { visitId, decision: 'ACEITA', note: null, decidedById: adminId },
        update: { decision: 'ACEITA', note: null, decidedById: adminId },
      })
    }
  })
  return { justified: ids.length, accepted: reviewed.length, remaining: await countLateJustifications(body.promotorId) }
}
