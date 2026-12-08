import { prisma, type Prisma } from '../db'
import { fromDbDate, toDbDate, todayIn } from '../lib/dates'
import { badRequest, conflict, ruleViolation } from '../lib/errors'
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
  return { promotorId, status: 'PENDENTE', date: { gte: toDbDate(from), lt: toDbDate(today) } }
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

  const settings = await getSettings(promotorId)
  const min = settings.justificationMinLength
  const [visits, reasons] = await Promise.all([
    prisma.visit.findMany({ where: { ...where, id: { in: items.map((i) => i.visitId) } }, select: { id: true, client: { select: { name: true } } } }),
    prisma.justificationReason.findMany({ where: { id: { in: items.map((i) => i.reasonId) }, active: true }, select: { id: true } }),
  ])
  if (visits.length !== items.length) {
    throw conflict('Um dos clientes não está mais pendente. Atualize a lista.', 'ROTEIRO_MUDOU')
  }
  for (const item of items) {
    if (!reasons.some((r) => r.id === item.reasonId)) throw badRequest('Motivo de justificativa inválido.')
    if ((item.text?.trim().length ?? 0) < min) {
      const client = visits.find((v) => v.id === item.visitId)?.client.name ?? 'cliente'
      throw ruleViolation(`Descreva a justificativa de ${client} com pelo menos ${min} caracteres.`, 'JUSTIFICATIVA_CURTA', { visitId: item.visitId })
    }
  }

  const now = new Date()
  await prisma.$transaction(async (tx) => {
    for (const item of items) {
      const { count } = await tx.visit.updateMany({
        where: { id: item.visitId, promotorId, status: 'PENDENTE' },
        data: { status: 'JUSTIFICADA', justificationReasonId: item.reasonId, justificationText: item.text!.trim(), justifiedAt: now },
      })
      if (count === 0) throw conflict('Um dos clientes não está mais pendente. Atualize a lista.', 'ROTEIRO_MUDOU')
    }
  })
  return { justified: items.length, remaining: await countLateJustifications(promotorId) }
}
