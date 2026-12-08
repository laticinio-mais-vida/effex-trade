import { z } from 'zod'
import { prisma, Prisma } from '../db'
import { photoToEvaluate } from './photo-audits'
import { addDays, fromDbDate, toDbDate, todayIn } from '../lib/dates'
import { badRequest, conflict, notFound } from '../lib/errors'
import { CLOSED_MONTHS_KEY, closedMonths, monthRange, reviewFromDate } from './justification-reviews'

/**
 * Premiação mensal dos promotores (substitui a planilha PROMOTORIA.xlsm). Dois critérios, cada um com faixas editáveis:
 *  - Fotos: aprovadas ÷ fotos avaliadas do mês (foto sem avaliação ainda não pesa). Meses fechados antes de 07/12/2026
 *    usaram aprovadas ÷ todas; a foto gravada deles não muda.
 *  - Roteiro: (total − justificativas Recusadas − não feitos) ÷ total.
 * A premiação do supervisor, o tempo e os desvios ficam fora por enquanto.
 *
 * Mês aberto: calculado ao vivo (o mês corrente só até ontem). Mês fechado: lido da foto (snapshot) gravada no
 * fechamento, então o número nunca mais muda, mesmo que as faixas sejam editadas depois.
 */

const CONFIG_KEY = 'premiacaoConfig'

// ---------------------------------------------------------------- Faixas

const zTier = z.object({
  /** Percentual mínimo (de 0 a 100) para entrar na faixa */
  min: z.number().min(0).max(100),
  /** Valor da premiação nesta faixa, em reais */
  value: z.number().min(0).max(100_000),
})

const zTiers = z
  .array(zTier)
  .min(1, 'informe ao menos uma faixa')
  .max(12, 'no máximo 12 faixas')
  .refine((tiers) => new Set(tiers.map((t) => t.min)).size === tiers.length, 'duas faixas não podem ter o mesmo percentual mínimo')

export const premiacaoConfigSchema = z.object({ fotos: zTiers, roteiro: zTiers })
export type PremiacaoConfig = z.infer<typeof premiacaoConfigSchema>
export type Tier = z.infer<typeof zTier>

export const defaultPremiacaoConfig: PremiacaoConfig = {
  fotos: [
    { min: 80, value: 50 },
    { min: 90, value: 100 },
    { min: 100, value: 150 },
  ],
  roteiro: [
    { min: 90, value: 50 },
    { min: 95, value: 100 },
    { min: 100, value: 150 },
  ],
}

const cents = (n: number) => Math.round(n * 100) / 100
const normalize = (tiers: Tier[]) => tiers.map((t) => ({ min: cents(t.min), value: cents(t.value) })).sort((a, b) => a.min - b.min)

export async function getPremiacaoConfig(): Promise<PremiacaoConfig> {
  const row = await prisma.setting.findUnique({ where: { key: CONFIG_KEY } })
  const parsed = premiacaoConfigSchema.safeParse(row?.value)
  return parsed.success ? { fotos: normalize(parsed.data.fotos), roteiro: normalize(parsed.data.roteiro) } : defaultPremiacaoConfig
}

export async function savePremiacaoConfig(input: PremiacaoConfig): Promise<PremiacaoConfig> {
  const value: PremiacaoConfig = { fotos: normalize(input.fotos), roteiro: normalize(input.roteiro) }
  await prisma.setting.upsert({ where: { key: CONFIG_KEY }, create: { key: CONFIG_KEY, value }, update: { value } })
  return value
}

/** Faixa em que o percentual cai: a de maior mínimo que ele alcança. Abaixo da menor faixa, nenhuma (R$ 0). */
export function tierFor(pct: number | null, tiers: Tier[]): Tier | null {
  if (pct === null) return null
  return [...tiers].sort((a, b) => b.min - a.min).find((t) => pct + 1e-9 >= t.min) ?? null
}

const maxPrize = (tiers: Tier[]) => Math.max(0, ...tiers.map((t) => t.value))

// ---------------------------------------------------------------- Foto aprovada

const AUDITOR_RANK: Record<string, number> = { ADMIN: 3, SUPERVISOR: 2, VENDEDOR: 1 }

type PhotoAuditLite = { status: 'APROVADA' | 'REPROVADA'; auditor: { role: string }; review: { verdict: string } | null }

/**
 * Status final da foto, pela hierarquia de quem avaliou: administrador acima de supervisor, acima de vendedor.
 * Vale a decisão do nível mais alto que avaliou. A auditoria do vendedor que o supervisor conferiu como incorreta
 * conta ao contrário. Dois avaliadores do mesmo nível: qualquer reprovação reprova. Sem avaliação: null.
 */
export function photoApproved(audits: PhotoAuditLite[]): boolean | null {
  const effective = audits.map((a) => ({
    rank: AUDITOR_RANK[a.auditor.role] ?? 0,
    approved: (a.status === 'APROVADA') !== (a.auditor.role === 'VENDEDOR' && a.review?.verdict === 'INCORRETA'),
  }))
  if (effective.length === 0) return null
  const top = Math.max(...effective.map((e) => e.rank))
  return effective.filter((e) => e.rank === top).every((e) => e.approved)
}

// ---------------------------------------------------------------- Cálculo do mês

export const zMonthParam = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'use o formato AAAA-MM')

export type PremiacaoRow = {
  promotor: { id: string; name: string; active: boolean }
  supervisor: { id: string; name: string } | null
  photos: { total: number; evaluated: number; approved: number; notApproved: number; unevaluated: number; pct: number | null; tierMin: number | null; prize: number }
  route: {
    total: number
    done: number
    justified: number
    accepted: number
    refused: number
    awaiting: number
    notDone: number
    pct: number | null
    tierMin: number | null
    prize: number
  }
  total: number
}

export type PremiacaoMonth = {
  month: string
  /** Último dia contado (o mês corrente só vai até ontem) */
  through: string
  /** O mês ainda não terminou: os números ainda vão mudar */
  partial: boolean
  config: PremiacaoConfig
  /** Justificativas do mês ainda sem avaliação (impedem o fechamento) */
  pendingJustifications: number
  /** Fotos do mês que ninguém avaliou (ainda não entram na conta) */
  unevaluatedPhotos: number
  rows: PremiacaoRow[]
  totals: { fotos: number; roteiro: number; total: number; max: number }
}

const currentMonth = () => todayIn().slice(0, 7)

function assertMonthNotFuture(month: string) {
  if (month > currentMonth()) throw badRequest('Esse mês ainda não começou.')
}

/** `onlyPromotorId` calcula só um promotor (usado pelos cards do app); sem ele, calcula todos. */
export async function computeMonth(month: string, configOverride?: PremiacaoConfig, onlyPromotorId?: string): Promise<PremiacaoMonth> {
  assertMonthNotFuture(month)
  const config = configOverride ?? (await getPremiacaoConfig())
  const range = monthRange(month)
  const today = todayIn()
  const partial = month === today.slice(0, 7)
  // Mês corrente: só até ontem (o dia de hoje ainda está acontecendo)
  const upper = partial ? toDbDate(today) : range.lt
  const through = partial ? addDays(today, -1) : addDays(fromDbDate(range.lt), -1)
  const dateWhere = { gte: range.gte, lt: upper }

  const who = onlyPromotorId ? { id: onlyPromotorId, role: 'PROMOTOR' as const } : { role: 'PROMOTOR' as const }
  const [visits, photos] = await Promise.all([
    prisma.visit.findMany({
      where: { date: dateWhere, status: { not: 'CANCELADA' }, promotor: who },
      select: { promotorId: true, date: true, status: true, justificationReview: { select: { decision: true } } },
    }),
    prisma.photo.findMany({
      where: { ...photoToEvaluate, visit: { date: dateWhere, status: { not: 'CANCELADA' }, promotor: who } },
      select: { visit: { select: { promotorId: true } }, audits: { select: { status: true, auditor: { select: { role: true } }, review: { select: { verdict: true } } } } },
    }),
  ])

  type Acc = { photos: { total: number; approved: number; unevaluated: number }; route: PremiacaoRow['route'] }
  const emptyRoute = (): PremiacaoRow['route'] => ({ total: 0, done: 0, justified: 0, accepted: 0, refused: 0, awaiting: 0, notDone: 0, pct: null, tierMin: null, prize: 0 })
  const acc = new Map<string, Acc>()
  const get = (id: string) => {
    let a = acc.get(id)
    if (!a) acc.set(id, (a = { photos: { total: 0, approved: 0, unevaluated: 0 }, route: emptyRoute() }))
    return a
  }

  // Justificativa anterior ao início da avaliação (corte) nem aparece na lista para ser avaliada: não pode bloquear o
  // fechamento do mês. Sem decisão, ela fica neutra (não desconta), como uma aceita.
  const evaluableFrom = await reviewFromDate()
  let pendingJustifications = 0
  for (const v of visits) {
    const r = get(v.promotorId).route
    r.total++
    if (v.status === 'CONCLUIDA') r.done++
    else if (v.status === 'JUSTIFICADA') {
      r.justified++
      const decision = v.justificationReview?.decision
      if (decision === 'ACEITA') r.accepted++
      else if (decision === 'RECUSADA') r.refused++
      else if (!evaluableFrom || fromDbDate(v.date) >= evaluableFrom) {
        r.awaiting++
        pendingJustifications++
      }
    } else r.notDone++ // PENDENTE ou EM_ATENDIMENTO num dia que já passou
  }

  let unevaluatedPhotos = 0
  for (const p of photos) {
    const a = get(p.visit.promotorId).photos
    a.total++
    const approved = photoApproved(p.audits)
    if (approved === null) {
      a.unevaluated++
      unevaluatedPhotos++
    } else if (approved) a.approved++
  }

  const users = await prisma.user.findMany({
    where: { id: { in: [...acc.keys()] } },
    select: { id: true, name: true, active: true, supervisor: { select: { id: true, name: true } } },
  })

  const rows: PremiacaoRow[] = users
    .map((u) => {
      const a = acc.get(u.id)!
      const evaluated = a.photos.total - a.photos.unevaluated
      const fPct = evaluated > 0 ? (a.photos.approved / evaluated) * 100 : null
      const fTier = tierFor(fPct, config.fotos)
      const rPct = a.route.total > 0 ? ((a.route.total - a.route.refused - a.route.notDone) / a.route.total) * 100 : null
      const rTier = tierFor(rPct, config.roteiro)
      const photosPrize = fTier?.value ?? 0
      const routePrize = rTier?.value ?? 0
      return {
        promotor: { id: u.id, name: u.name, active: u.active },
        supervisor: u.supervisor,
        photos: {
          total: a.photos.total,
          evaluated,
          approved: a.photos.approved,
          notApproved: evaluated - a.photos.approved,
          unevaluated: a.photos.unevaluated,
          pct: fPct,
          tierMin: fTier?.min ?? null,
          prize: photosPrize,
        },
        route: { ...a.route, pct: rPct, tierMin: rTier?.min ?? null, prize: routePrize },
        total: cents(photosPrize + routePrize),
      }
    })
    .sort((x, y) => x.promotor.name.localeCompare(y.promotor.name, 'pt-BR'))

  const sum = (f: (r: PremiacaoRow) => number) => cents(rows.reduce((s, r) => s + f(r), 0))
  return {
    month,
    through,
    partial,
    config,
    pendingJustifications,
    unevaluatedPhotos,
    rows,
    totals: { fotos: sum((r) => r.photos.prize), roteiro: sum((r) => r.route.prize), total: sum((r) => r.total), max: cents(rows.length * (maxPrize(config.fotos) + maxPrize(config.roteiro))) },
  }
}

// ---------------------------------------------------------------- Cards do promotor

const nextTierOf = (pct: number | null, tiers: Tier[]) => [...tiers].sort((a, b) => a.min - b.min).find((t) => pct === null || pct + 1e-9 < t.min) ?? null

/**
 * Os números do próprio promotor no mês corrente, até ontem (cards da tela inicial). Não revela decisões individuais:
 * recusadas e não feitos vêm somados em `outOfCount`, e justificativas pendentes não aparecem.
 */
export async function promotorPremiacaoView(promotorId: string) {
  const month = currentMonth()
  const data = await computeMonth(month, undefined, promotorId)
  const row = data.rows.find((r) => r.promotor.id === promotorId)
  const { config } = data
  const maxTotal = cents(maxPrize(config.fotos) + maxPrize(config.roteiro))
  // Primeiro dia do mês: ainda não há dia contado
  const newMonth = todayIn().slice(8) === '01'
  const fPct = row?.photos.pct ?? null
  const rPct = row?.route.pct ?? null
  return {
    month,
    through: data.through,
    newMonth,
    tiers: config,
    max: { fotos: maxPrize(config.fotos), roteiro: maxPrize(config.roteiro), total: maxTotal },
    current: cents((row?.photos.prize ?? 0) + (row?.route.prize ?? 0)),
    photos: {
      total: row?.photos.total ?? 0,
      evaluated: row?.photos.evaluated ?? 0,
      approved: row?.photos.approved ?? 0,
      pct: fPct,
      tierMin: row?.photos.tierMin ?? null,
      prize: row?.photos.prize ?? 0,
      next: nextTierOf(fPct, config.fotos),
    },
    route: {
      total: row?.route.total ?? 0,
      done: row?.route.done ?? 0,
      outOfCount: (row?.route.refused ?? 0) + (row?.route.notDone ?? 0),
      pct: rPct,
      tierMin: row?.route.tierMin ?? null,
      prize: row?.route.prize ?? 0,
      next: nextTierOf(rPct, config.roteiro),
    },
  }
}

// ---------------------------------------------------------------- Fechamento

const closingInclude = { closedBy: { select: { id: true, name: true } }, reopenedBy: { select: { id: true, name: true } } } satisfies Prisma.PremiacaoClosingInclude

export type ClosingInfo = { closedAt: Date; closedBy: { id: string; name: string } }

async function openClosing(month: string) {
  return prisma.premiacaoClosing.findFirst({ where: { month, reopenedAt: null }, orderBy: { closedAt: 'desc' }, include: closingInclude })
}

/** Os números do mês: da foto gravada se estiver fechado, ao vivo se estiver aberto. */
export async function premiacaoOfMonth(month: string) {
  const closing = await openClosing(month)
  if (closing) {
    const snap = closing.snapshot as unknown as PremiacaoMonth
    return {
      ...snap,
      status: 'FECHADO' as const,
      partial: false,
      pendingJustifications: 0,
      closing: { closedAt: closing.closedAt, closedBy: closing.closedBy } satisfies ClosingInfo,
    }
  }
  const live = await computeMonth(month)
  const history = await prisma.premiacaoClosing.findFirst({ where: { month, reopenedAt: { not: null } }, orderBy: { reopenedAt: 'desc' }, include: closingInclude })
  return {
    ...live,
    status: 'ABERTO' as const,
    closing: null,
    /** Última reabertura do mês, para o administrador saber que ele já foi fechado antes */
    reopened: history?.reopenedAt ? { reopenedAt: history.reopenedAt, reopenedBy: history.reopenedBy } : null,
  }
}

export async function closeMonth(month: string, userId: string) {
  if (month >= currentMonth()) throw badRequest('Só dá para fechar um mês que já terminou.', 'MES_NAO_TERMINOU')
  if (await openClosing(month)) throw conflict('Este mês já está fechado.', 'MES_FECHADO')
  const data = await computeMonth(month)
  if (data.pendingJustifications > 0) {
    throw conflict(`Ainda há ${data.pendingJustifications} justificativa(s) sem avaliação neste mês. Avalie todas antes de fechar.`, 'JUSTIFICATIVAS_PENDENTES', { pending: data.pendingJustifications })
  }
  await prisma.$transaction(async (tx) => {
    await tx.premiacaoClosing.create({ data: { month, closedById: userId, snapshot: data as unknown as Prisma.InputJsonValue } })
    const closed = await closedMonths()
    const value = [...new Set([...closed, month])].sort()
    await tx.setting.upsert({ where: { key: CLOSED_MONTHS_KEY }, create: { key: CLOSED_MONTHS_KEY, value }, update: { value } })
  })
}

export async function reopenMonth(month: string, userId: string) {
  const closing = await openClosing(month)
  if (!closing) throw notFound('Fechamento')
  await prisma.$transaction(async (tx) => {
    await tx.premiacaoClosing.update({ where: { id: closing.id }, data: { reopenedById: userId, reopenedAt: new Date() } })
    const value = (await closedMonths()).filter((m) => m !== month)
    await tx.setting.upsert({ where: { key: CLOSED_MONTHS_KEY }, create: { key: CLOSED_MONTHS_KEY, value }, update: { value } })
  })
}
