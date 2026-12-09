import { z } from 'zod'
import type { AuthUser } from '../auth'
import { prisma, Prisma, type JustificationDecision } from '../db'
import { env } from '../env'
import { fromDbDate, toDbDate, todayIn } from '../lib/dates'
import { conflict, forbidden } from '../lib/errors'
import { zId, zQueryBool } from '../lib/validate'
import { promotorScope } from './scope'

/**
 * Avaliação das justificativas dos promotores (premiação). O supervisor avalia a equipe dele; o administrador avalia
 * qualquer uma e a decisão dele vale acima da do supervisor. Aceita não desconta da aderência; Recusada desconta.
 * Visita justificada sem avaliação está pendente. O promotor não vê a decisão.
 *
 * A decisão pode ser mudada até o mês ser fechado (aba Premiação, etapa seguinte): a lista de meses fechados fica na
 * configuração "premiacaoClosedMonths" (["2026-11", ...]) e começa vazia.
 */

export const CLOSED_MONTHS_KEY = 'premiacaoClosedMonths'
export const MAX_DECIDE_AT_ONCE = 200

/**
 * Primeiro dia que entra na avaliação ("2026-12-01", gravado pela migração). Justificativas de dias anteriores não
 * aparecem na lista nem no contador (os meses anteriores já foram fechados fora do sistema). Sem a chave, vale tudo.
 */
export const REVIEW_FROM_KEY = 'justificationReviewFrom'

/** Data de início da avaliação ("AAAA-MM-DD"), ou null quando não há corte. */
export async function reviewFromDate(): Promise<string | null> {
  const value = (await prisma.setting.findUnique({ where: { key: REVIEW_FROM_KEY } }))?.value
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null
}

async function reviewFrom(): Promise<Prisma.VisitWhereInput | null> {
  const from = await reviewFromDate()
  return from ? { date: { gte: toDbDate(from) } } : null
}

const zMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'use o formato AAAA-MM')

export const justificationListQuery = z.object({
  /** Mês da visita (AAAA-MM). Sem mês: todos. */
  month: zMonth.optional(),
  promotorId: zId.optional(),
  /** Só o administrador (o supervisor já vê só a equipe dele) */
  supervisorId: zId.optional(),
  state: z.enum(['pendentes', 'aceitas', 'recusadas', 'todas']).default('pendentes'),
  reasonId: zId.optional(),
  /** Parte do nome do cliente */
  q: z.string().trim().max(80).optional(),
  /** Justificadas depois do dia da visita */
  late: zQueryBool.optional(),
  /** Quem decidiu: supervisor ou administrador */
  decidedBy: z.enum(['SUPERVISOR', 'ADMIN']).optional(),
})
export type JustificationListQuery = z.infer<typeof justificationListQuery>

export const justificationDecideBody = z.object({
  visitIds: z.array(zId).min(1).max(MAX_DECIDE_AT_ONCE),
  decision: z.enum(['ACEITA', 'RECUSADA']),
  note: z.string().trim().max(500).optional(),
})

export function monthRange(month: string) {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  return { gte: toDbDate(`${month}-01`), lt: toDbDate(`${next}-01`) }
}

export async function closedMonths(): Promise<string[]> {
  const row = await prisma.setting.findUnique({ where: { key: CLOSED_MONTHS_KEY } })
  return Array.isArray(row?.value) ? (row.value as unknown[]).filter((v): v is string => typeof v === 'string') : []
}

/** Recusa a decisão se o mês da visita já foi fechado. */
export async function assertMonthsOpen(dates: Date[]) {
  const closed = new Set(await closedMonths())
  if (closed.size === 0) return
  const hit = dates.map((d) => fromDbDate(d).slice(0, 7)).find((m) => closed.has(m))
  if (hit) throw conflict(`O mês ${hit.slice(5)}/${hit.slice(0, 4)} já foi fechado: as decisões dele não podem mais ser mudadas.`, 'MES_FECHADO', { month: hit })
}

/** Ids das visitas justificadas depois do dia da visita (o Prisma não compara duas colunas). */
async function lateVisitIds(month: string | undefined) {
  const range = month ? monthRange(month) : null
  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT "id" FROM "Visit"
    WHERE "status" = 'JUSTIFICADA' AND "justifiedAt" IS NOT NULL
      AND (("justifiedAt" AT TIME ZONE ${env.timezone})::date) > "date"
      ${range ? Prisma.sql`AND "date" >= ${range.gte} AND "date" < ${range.lt}` : Prisma.empty}
  `)
  return rows.map((r) => r.id)
}

async function whereFor(user: AuthUser, q: JustificationListQuery): Promise<Prisma.VisitWhereInput> {
  const promotor: Prisma.UserWhereInput = { ...promotorScope(user) }
  if (q.promotorId) promotor.id = q.promotorId
  if (q.supervisorId && user.role === 'ADMIN') promotor.supervisorId = q.supervisorId

  const and: Prisma.VisitWhereInput[] = []
  const from = await reviewFrom()
  if (from) and.push(from)
  if (q.late !== undefined) {
    const ids = await lateVisitIds(q.month)
    and.push(q.late ? { id: { in: ids } } : { id: { notIn: ids } })
  }
  if (q.q) and.push({ client: { name: { contains: q.q, mode: 'insensitive' } } })

  const review: Prisma.JustificationReviewWhereInput | null =
    q.state === 'aceitas' ? { decision: 'ACEITA' } : q.state === 'recusadas' ? { decision: 'RECUSADA' } : null
  const decidedBy = q.decidedBy ? { decidedBy: { role: q.decidedBy } } : null
  return {
    status: 'JUSTIFICADA',
    promotor,
    ...(q.month ? { date: monthRange(q.month) } : {}),
    ...(q.reasonId ? { justificationReasonId: q.reasonId } : {}),
    ...(q.state === 'pendentes' ? { justificationReview: null } : review || decidedBy ? { justificationReview: { is: { ...review, ...decidedBy } } } : {}),
    ...(and.length ? { AND: and } : {}),
  }
}

const itemInclude = {
  promotor: { select: { id: true, name: true } },
  client: { select: { id: true, name: true, city: true } },
  justificationReason: { select: { id: true, label: true } },
  justifiedBy: { select: { id: true, name: true } },
  justificationReview: { include: { decidedBy: { select: { id: true, name: true, role: true } } } },
} satisfies Prisma.VisitInclude

type Item = Prisma.VisitGetPayload<{ include: typeof itemInclude }>

function serializeItem(v: Item, user: AuthUser) {
  const r = v.justificationReview
  const date = fromDbDate(v.date)
  return {
    id: v.id,
    date,
    promotor: v.promotor,
    client: v.client,
    reason: v.justificationReason,
    text: v.justificationText,
    justifiedAt: v.justifiedAt,
    /** Administrador que justificou no lugar do promotor (null: o próprio promotor) */
    justifiedBy: v.justifiedBy,
    /** Justificada depois do dia da visita (trava da justificativa) */
    late: !!v.justifiedAt && todayIn(env.timezone, v.justifiedAt) > date,
    review: r
      ? { decision: r.decision, note: r.note, decidedBy: r.decidedBy, decidedAt: r.updatedAt }
      : null,
    /** O supervisor não muda uma decisão do administrador */
    locked: !!r && r.decidedBy.role === 'ADMIN' && user.role !== 'ADMIN',
  }
}

export async function listJustifications(user: AuthUser, q: JustificationListQuery, page: number, pageSize: number) {
  const where = await whereFor(user, q)
  const [total, visits, reasons, promotores, supervisores] = await Promise.all([
    prisma.visit.count({ where }),
    prisma.visit.findMany({
      where,
      include: itemInclude,
      orderBy: q.state === 'pendentes' ? [{ date: 'asc' }, { promotor: { name: 'asc' } }, { position: 'asc' }] : [{ date: 'desc' }, { promotor: { name: 'asc' } }, { position: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.justificationReason.findMany({ orderBy: [{ position: 'asc' }, { label: 'asc' }], select: { id: true, label: true } }),
    prisma.user.findMany({ where: promotorScope(user), orderBy: { name: 'asc' }, select: { id: true, name: true, supervisorId: true } }),
    user.role === 'ADMIN' ? prisma.user.findMany({ where: { role: 'SUPERVISOR' }, orderBy: { name: 'asc' }, select: { id: true, name: true } }) : [],
  ])
  return { total, page, pageSize, items: visits.map((v) => serializeItem(v, user)), reasons, promotores, supervisores }
}

/** Justificativas ainda sem avaliação (de todos os meses) das equipes que o usuário enxerga. */
export async function pendingJustificationsCount(user: AuthUser) {
  const from = await reviewFrom()
  return prisma.visit.count({ where: { status: 'JUSTIFICADA', promotor: promotorScope(user), justificationReview: null, ...from } })
}

/**
 * Aceita ou recusa várias justificativas de uma vez: ou entram todas, ou nenhuma. O supervisor só decide as da equipe
 * dele e não muda uma decisão do administrador. Decidir de novo substitui a decisão anterior.
 */
export async function decideJustifications(user: AuthUser, body: z.infer<typeof justificationDecideBody>) {
  const ids = [...new Set(body.visitIds)]
  const visits = await prisma.visit.findMany({
    where: { id: { in: ids }, status: 'JUSTIFICADA', promotor: promotorScope(user), ...(await reviewFrom()) },
    select: { id: true, date: true, justificationReview: { select: { decidedBy: { select: { role: true } } } } },
  })
  if (visits.length !== ids.length) {
    throw forbidden('Há justificativas que não são da sua equipe ou que não existem mais. Atualize a lista.', 'JUSTIFICATIVA_FORA_DO_ESCOPO')
  }
  if (user.role !== 'ADMIN' && visits.some((v) => v.justificationReview?.decidedBy.role === 'ADMIN')) {
    throw conflict('Há justificativas já decididas pelo administrador. A decisão dele não pode ser mudada.', 'DECISAO_DO_ADMIN')
  }
  await assertMonthsOpen(visits.map((v) => v.date))

  const note = body.note || null
  const decision: JustificationDecision = body.decision
  await prisma.$transaction(async (tx) => {
    for (const id of ids) {
      await tx.justificationReview.upsert({
        where: { visitId: id },
        create: { visitId: id, decision, note, decidedById: user.sub },
        update: { decision, note, decidedById: user.sub },
      })
    }
  })
  return { decided: ids.length, pending: await pendingJustificationsCount(user) }
}

/**
 * O promotor refez o cliente no mesmo dia: a visita justificada volta a ser pendente. O motivo, o texto e a decisão
 * de quem avaliou são apagados da visita e guardados em JustificationDiscard (registro interno, sem tela).
 */
export async function discardJustification(tx: Prisma.TransactionClient, visitId: string) {
  const v = await tx.visit.findUniqueOrThrow({ where: { id: visitId }, include: { justificationReason: true, justificationReview: true } })
  const r = v.justificationReview
  await tx.justificationDiscard.create({
    data: {
      visitId: v.id,
      promotorId: v.promotorId,
      clientId: v.clientId,
      date: v.date,
      reasonId: v.justificationReasonId,
      reasonLabel: v.justificationReason?.label ?? null,
      text: v.justificationText,
      justifiedAt: v.justifiedAt,
      justifiedById: v.justifiedById,
      justifyLat: v.justifyLat,
      justifyLng: v.justifyLng,
      decision: r?.decision ?? null,
      decisionNote: r?.note ?? null,
      decidedById: r?.decidedById ?? null,
      decidedAt: r?.updatedAt ?? null,
    },
  })
  await tx.justificationReview.deleteMany({ where: { visitId } })
  await tx.visit.update({
    where: { id: visitId },
    data: { status: 'PENDENTE', justificationReasonId: null, justificationText: null, justifiedAt: null, justifiedById: null, justifyLat: null, justifyLng: null },
  })
}
