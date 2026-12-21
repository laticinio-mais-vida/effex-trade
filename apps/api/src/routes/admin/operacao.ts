import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { requireRole, type AuthUser } from '../../auth'
import { PhotoType, prisma, Prisma, RequestStatus } from '../../db'
import { addDays, fromDbDate, localDayRange, toDbDate, todayIn } from '../../lib/dates'
import { badRequest, forbidden, notFound } from '../../lib/errors'
import { parse, zDate, zId, zIdParam, zPage } from '../../lib/validate'
import { ALERT_LUNCH, alertInclude, checkLunchAlerts, serializeAlert } from '../../services/alerts'
import { auditErrorsData, auditErrorsPdf } from '../../services/audit-errors'
import { requestInclude, serializeRequest } from '../../services/permissions'
import { pendingContestsCount } from '../../services/contests'
import { pendingJustificationsCount } from '../../services/justification-reviews'
import { kmDay } from '../../services/km-day'
import { closeKmMonth, kmMonth, reopenKmMonth } from '../../services/km-month'
import { auditBodySchema, photoToEvaluate, saveAudit } from '../../services/photo-audits'
import { zMonthParam } from '../../services/premiacao'
import { visitReport } from '../../services/reports'
import { rangeFromQuery, timeReportRange, timeScopeFor } from '../../services/time-report'
import { acknowledgeFlag } from '../../services/time-flags'
import { timeReportFile } from '../../services/time-report-file'
import { assertAdmin, promotorScope } from '../../services/scope'
import { serializePhoto } from '../../services/serializers'
import {
  clearPromotorSettings,
  defaultSettings,
  getSettings,
  listPromotorOverrides,
  settingsMeta,
  updatePromotorSettings,
  updateSettings,
} from '../../services/settings'
import { ensureWorkDaysForAll } from '../../services/workdays'

const panelPhotoInclude = {
  visit: { include: { client: { select: { id: true, name: true, city: true } }, promotor: { select: { id: true, name: true } } } },
  audits: {
    include: { auditor: { select: { id: true, name: true, role: true } }, review: { include: { supervisor: { select: { id: true, name: true } } } } },
    orderBy: { createdAt: 'asc' },
  },
  task: { select: { id: true, title: true } },
  products: { include: { product: true } },
} satisfies Prisma.PhotoInclude

type PanelPhoto = Prisma.PhotoGetPayload<{ include: typeof panelPhotoInclude }>

function serializePanelPhoto(p: PanelPhoto, userId: string) {
  const audits = p.audits.map((a) => ({
    id: a.id,
    status: a.status,
    justification: a.justification,
    auditor: a.auditor,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    review: a.review ? { verdict: a.review.verdict, comment: a.review.comment, supervisor: a.review.supervisor, createdAt: a.review.createdAt } : null,
  }))
  return {
    ...serializePhoto(p),
    visit: { id: p.visit.id, date: fromDbDate(p.visit.date), status: p.visit.status },
    client: p.visit.client,
    promotor: p.visit.promotor,
    task: p.task,
    /** Aprovação ou reprovação de quem está no painel (a mesma do app) */
    myAudit: audits.find((a) => a.auditor.id === userId) ?? null,
    audits,
  }
}

async function scopedPromotorIds(user: AuthUser, promotorId?: string) {
  const promotores = await prisma.user.findMany({ where: { ...promotorScope(user), ...(promotorId ? { id: promotorId } : {}) }, select: { id: true } })
  if (promotorId && promotores.length === 0) throw notFound('Promotor')
  return promotores.map((p) => p.id)
}

function rangeQuery(defaultDays: number) {
  return {
    from: zDate.optional(),
    to: zDate.optional(),
    resolve(q: { from?: string; to?: string }) {
      const to = q.to ?? todayIn()
      const from = q.from ?? addDays(to, -defaultDays)
      if (from > to) throw badRequest('A data inicial precisa ser anterior à final.')
      return { from, to }
    },
  }
}

export async function adminOperacaoRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireRole('ADMIN', 'SUPERVISOR'))

  // ---------------- Regras ----------------
  /**
   * Regras gerais, exceções por promotor e, para o atalho "promotores de um vendedor", quais vendedores
   * cada promotor atende (clientes do roteiro fixo na carteira do vendedor no ERP).
   */
  app.get('/settings', async () => {
    const [routes, sellers] = await Promise.all([
      prisma.routeItem.findMany({ where: { client: { erpSellerId: { not: null } } }, select: { promotorId: true, client: { select: { erpSellerId: true } } } }),
      prisma.user.findMany({ where: { role: 'VENDEDOR', erpSellerId: { not: null } }, select: { id: true, erpSellerId: true } }),
    ])
    const promotorSellers: Record<string, string[]> = {}
    for (const r of routes) {
      for (const seller of sellers) {
        if (r.client.erpSellerId !== seller.erpSellerId) continue
        const list = (promotorSellers[r.promotorId] ??= [])
        if (!list.includes(seller.id)) list.push(seller.id)
      }
    }
    return { values: await getSettings(), defaults: defaultSettings, meta: settingsMeta, overrides: await listPromotorOverrides(), promotorSellers }
  })

  /** Sem promotorIds altera a regra geral; com promotorIds grava exceção só para esses promotores. */
  app.put('/settings', async (req) => {
    assertAdmin(req.user)
    const body = req.body as Record<string, unknown> | null
    if (body && typeof body === 'object' && 'values' in body) {
      const q = parse(z.object({ values: z.record(z.string(), z.unknown()), promotorIds: z.array(zId).max(1000).default([]) }), body)
      if (q.promotorIds.length > 0) {
        await updatePromotorSettings(q.promotorIds, q.values)
        return { values: await getSettings(), overrides: await listPromotorOverrides() }
      }
      return { values: await updateSettings(q.values), overrides: await listPromotorOverrides() }
    }
    return { values: await updateSettings(body), overrides: await listPromotorOverrides() }
  })

  /** Remove exceções: o promotor volta à regra geral (todas as regras ou só as informadas). */
  app.post('/settings/overrides/clear', async (req) => {
    assertAdmin(req.user)
    const body = parse(z.object({ promotorIds: z.array(zId).min(1).max(1000), keys: z.array(z.string()).optional() }), req.body)
    await clearPromotorSettings(body.promotorIds, body.keys)
    return { overrides: await listPromotorOverrides() }
  })

  // ---------------- Painel inicial ----------------
  app.get('/dashboard', async (req) => {
    const today = todayIn()
    await ensureWorkDaysForAll(today)
    await checkLunchAlerts()
    const ids = await scopedPromotorIds(req.user)
    const alerts = await prisma.alert.findMany({ where: { acknowledgedAt: null, promotorId: { in: ids } }, include: alertInclude, orderBy: { createdAt: 'desc' } })
    const [byStatus, pendingRequests, photosToday, photosUnreviewed, onlineNow, pendingContests, pendingJustifications] = await Promise.all([
      prisma.visit.groupBy({ by: ['status'], where: { date: toDbDate(today), promotorId: { in: ids }, status: { not: 'CANCELADA' } }, _count: true }),
      prisma.permissionRequest.count({ where: { status: 'PENDENTE', date: toDbDate(today), promotorId: { in: ids } } }),
      prisma.photo.count({ where: { visit: { date: toDbDate(today), promotorId: { in: ids } } } }),
      // Fotos da semana que quem está no painel ainda não aprovou nem reprovou
      prisma.photo.count({ where: { ...photoToEvaluate, audits: { none: { auditorId: req.user.sub } }, visit: { date: { gte: toDbDate(addDays(today, -7)) }, promotorId: { in: ids } } } }),
      prisma.locationPing.groupBy({ by: ['promotorId'], where: { promotorId: { in: ids }, recordedAt: { gte: new Date(Date.now() - 15 * 60_000) } } }),
      pendingContestsCount(req.user),
      pendingJustificationsCount(req.user),
    ])
    const count = (s: string) => byStatus.find((b) => b.status === s)?._count ?? 0
    return {
      date: today,
      promotores: ids.length,
      online: onlineNow.length,
      visits: {
        total: byStatus.reduce((s, b) => s + b._count, 0),
        done: count('CONCLUIDA'),
        justified: count('JUSTIFICADA'),
        pending: count('PENDENTE'),
        inProgress: count('EM_ATENDIMENTO'),
      },
      pendingRequests,
      photosToday,
      photosUnreviewed,
      /** Contestações de fotos esperando decisão (promotores da equipe; administrador: todas) */
      pendingContests,
      /** Justificativas dos promotores esperando avaliação */
      pendingJustifications,
      alerts: alerts.map(serializeAlert),
    }
  })

  // ---------------- Mapa ----------------
  app.get('/map', async (req) => {
    const q = parse(z.object({ date: zDate.optional(), promotorId: zId.optional() }), req.query)
    const date = q.date ?? todayIn()
    if (date === todayIn()) await ensureWorkDaysForAll(date)
    const settings = await getSettings()

    const promotores = await prisma.user.findMany({
      where: { ...promotorScope(req.user), active: true, ...(q.promotorId ? { id: q.promotorId } : {}) },
      select: { id: true, name: true, phone: true },
      orderBy: { name: 'asc' },
    })
    const ids = promotores.map((p) => p.id)
    const visits = await prisma.visit.findMany({
      where: { date: toDbDate(date), promotorId: { in: ids }, status: { not: 'CANCELADA' } },
      include: { client: true, justificationReason: true },
      orderBy: [{ promotorId: 'asc' }, { position: 'asc' }],
    })
    const workDays = await prisma.workDay.findMany({ where: { date: toDbDate(date), promotorId: { in: ids } } })
    const lunchLimits = await Promise.all(ids.map(async (id) => (await getSettings(id)).lunchAlertMinutes))
    const { start, end } = localDayRange(date)
    const lastPings = await Promise.all(
      ids.map((id) => prisma.locationPing.findFirst({ where: { promotorId: id, recordedAt: { gte: start, lt: end } }, orderBy: { recordedAt: 'desc' } })),
    )
    const trail = q.promotorId
      ? await prisma.locationPing.findMany({
          where: { promotorId: q.promotorId, recordedAt: { gte: start, lt: end } },
          select: { latitude: true, longitude: true, recordedAt: true },
          orderBy: { recordedAt: 'asc' },
        })
      : []

    return {
      date,
      generatedAt: new Date(),
      refreshSeconds: settings.mapRefreshSeconds,
      promotores: promotores.map((p, i) => {
        const mine = visits.filter((v) => v.promotorId === p.id)
        const current = mine.find((v) => v.status === 'EM_ATENDIMENTO')
        const ping = lastPings[i]
        const wd = workDays.find((w) => w.promotorId === p.id)
        const lunchLimit = lunchLimits[i]!
        return {
          ...p,
          workStart: wd?.startedAt ?? null,
          workEnd: wd?.closedAt ? wd.endedAt : null,
          lunch: wd?.lunchStartedAt
            ? {
                start: wd.lunchStartedAt,
                end: wd.lunchEndedAt,
                // Passou do limite das regras: o supervisor foi alertado
                overdue: lunchLimit > 0 && ((wd.lunchEndedAt ?? new Date()).getTime() - wd.lunchStartedAt.getTime()) / 60_000 >= lunchLimit,
              }
            : null,
          lastPing: ping
            ? { latitude: ping.latitude, longitude: ping.longitude, accuracy: ping.accuracy, battery: ping.battery, mocked: ping.mocked, recordedAt: ping.recordedAt }
            : null,
          currentVisit: current ? { id: current.id, clientName: current.client.name, since: current.checkinAt } : null,
          stats: {
            total: mine.length,
            done: mine.filter((v) => v.status === 'CONCLUIDA').length,
            justified: mine.filter((v) => v.status === 'JUSTIFICADA').length,
            pending: mine.filter((v) => v.status === 'PENDENTE').length,
            inProgress: mine.filter((v) => v.status === 'EM_ATENDIMENTO').length,
          },
        }
      }),
      visits: visits.map((v) => ({
        id: v.id,
        promotorId: v.promotorId,
        position: v.position,
        origin: v.origin,
        status: v.status,
        autoClosed: v.autoClosed,
        checkinAt: v.checkinAt,
        checkoutAt: v.checkoutAt,
        justification: v.justifiedAt ? { reason: v.justificationReason?.label ?? null, text: v.justificationText } : null,
        client: { id: v.client.id, name: v.client.name, city: v.client.city, state: v.client.state, latitude: v.client.latitude, longitude: v.client.longitude },
      })),
      trail,
    }
  })

  // ---------------- Relatório de execução ----------------
  app.get('/reports/visits', async (req) => {
    const range = rangeQuery(6)
    const q = parse(z.object({ from: range.from, to: range.to, promotorId: zId.optional() }), req.query)
    const { from, to } = range.resolve(q)
    if (toDbDate(to).getTime() - toDbDate(from).getTime() > 92 * 86_400_000) throw badRequest('Período máximo de 92 dias.')
    return visitReport({ from, to, promotorIds: await scopedPromotorIds(req.user, q.promotorId) })
  })

  // ---------------- Quilometragem ----------------
  // Os totais por promotor e por dia vêm do relatório de execução; aqui, o trajeto de um dia (trechos, km e mapa)
  app.get('/km/day', async (req) => {
    const q = parse(z.object({ promotorId: zId, date: zDate }), req.query)
    await scopedPromotorIds(req.user, q.promotorId)
    // Onde fica a casa do promotor (dado pessoal) só para o administrador; o supervisor vê o km da ida e volta
    return kmDay(q.promotorId, q.date, { showHome: req.user.role === 'ADMIN' })
  })

  // O mês: o previsto (pago antes) e o acerto dos dias já feitos (services/km-month.ts). Com promotorId, vêm os dias dele.
  // O supervisor vê a equipe; fechar e reabrir, só o administrador
  app.get('/km/month', async (req) => {
    const q = parse(z.object({ month: zMonthParam, promotorId: zId.optional() }), req.query)
    return kmMonth(q.month, { promotorIds: await scopedPromotorIds(req.user, q.promotorId), details: !!q.promotorId })
  })

  app.post('/km/month/close', async (req) => {
    assertAdmin(req.user)
    const { month } = parse(z.object({ month: zMonthParam }), req.body)
    await closeKmMonth(month, req.user.sub)
    return kmMonth(month, { promotorIds: await scopedPromotorIds(req.user) })
  })

  app.post('/km/month/reopen', async (req) => {
    assertAdmin(req.user)
    const { month } = parse(z.object({ month: zMonthParam }), req.body)
    await reopenKmMonth(month, req.user.sub)
    return kmMonth(month, { promotorIds: await scopedPromotorIds(req.user) })
  })

  // ---------------- Avaliação de fotos ----------------
  // O painel aprova ou reprova como o app (PhotoAudit, uma por pessoa e foto): o que o supervisor decide no app
  // aparece aqui e vice-versa. "Pendentes" são as fotos que quem está no painel ainda não aprovou nem reprovou.
  app.get('/photos', async (req) => {
    const range = rangeQuery(6)
    const q = parse(
      z.object({
        from: range.from,
        to: range.to,
        promotorId: zId.optional(),
        clientId: zId.optional(),
        type: z.enum(PhotoType).optional(),
        status: z.enum(['pendentes', 'auditadas', 'todas']).default('todas'),
        ...zPage,
      }),
      req.query,
    )
    const { from, to } = range.resolve(q)
    const ids = await scopedPromotorIds(req.user, q.promotorId)
    const me = req.user.sub
    const where: Prisma.PhotoWhereInput = {
      visit: { date: { gte: toDbDate(from), lte: toDbDate(to) }, promotorId: { in: ids }, ...(q.clientId ? { clientId: q.clientId } : {}) },
      ...(q.type ? { type: q.type } : {}),
      ...(q.status === 'pendentes' ? { ...photoToEvaluate, audits: { none: { auditorId: me } } } : q.status === 'auditadas' ? { audits: { some: { auditorId: me } } } : {}),
    }
    const [total, photos] = await Promise.all([
      prisma.photo.count({ where }),
      prisma.photo.findMany({
        where,
        include: panelPhotoInclude,
        orderBy: [{ visit: { date: 'desc' } }, { takenAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ])
    return { total, page: q.page, pageSize: q.pageSize, items: photos.map((p) => serializePanelPhoto(p, me)) }
  })

  /** Aprovar ou reprovar a foto pelo painel (a reprovação exige justificativa). */
  app.post('/photos/:id/audit', async (req) => {
    const { id } = parse(zIdParam, req.params)
    const body = parse(auditBodySchema, req.body)
    const photo = await prisma.photo.findUnique({ where: { id }, include: { visit: { select: { promotorId: true } } } })
    if (!photo) throw notFound('Foto')
    const ids = await scopedPromotorIds(req.user)
    if (!ids.includes(photo.visit.promotorId)) throw forbidden('Esta foto não é de um promotor da sua equipe.')
    await saveAudit(id, req.user.sub, body)
    return serializePanelPhoto(await prisma.photo.findUniqueOrThrow({ where: { id }, include: panelPhotoInclude }), req.user.sub)
  })

  // ---------------- Liberações (histórico) ----------------
  app.get('/requests', async (req) => {
    const range = rangeQuery(6)
    const q = parse(z.object({ from: range.from, to: range.to, promotorId: zId.optional(), status: z.enum(RequestStatus).optional() }), req.query)
    const { from, to } = range.resolve(q)
    const ids = await scopedPromotorIds(req.user, q.promotorId)
    const requests = await prisma.permissionRequest.findMany({
      where: { promotorId: { in: ids }, date: { gte: toDbDate(from), lte: toDbDate(to) }, ...(q.status ? { status: q.status } : {}) },
      include: requestInclude,
      orderBy: { createdAt: 'desc' },
      take: 1000,
    })
    return requests.map(serializeRequest)
  })

  // ---------------- Correções de auditoria do vendedor ----------------
  const auditErrorsQuery = (() => {
    const range = rangeQuery(30)
    return { schema: z.object({ vendedorId: zId, from: range.from, to: range.to }), resolve: range.resolve }
  })()

  async function assertVendedorInScope(user: AuthUser, vendedorId: string) {
    if (user.role === 'ADMIN') return
    const v = await prisma.user.findUnique({ where: { id: vendedorId }, select: { supervisorId: true } })
    if (v?.supervisorId !== user.sub) throw forbidden('Este vendedor não pertence à sua equipe.')
  }

  app.get('/audit-errors', async (req) => {
    const q = parse(auditErrorsQuery.schema, req.query)
    await assertVendedorInScope(req.user, q.vendedorId)
    const { from, to } = auditErrorsQuery.resolve(q)
    return auditErrorsData(q.vendedorId, from, to)
  })

  app.get('/audit-errors/pdf', async (req, reply) => {
    const q = parse(auditErrorsQuery.schema, req.query)
    await assertVendedorInScope(req.user, q.vendedorId)
    const { from, to } = auditErrorsQuery.resolve(q)
    const pdf = await auditErrorsPdf(q.vendedorId, from, to)
    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `attachment; filename="correcoes-auditoria-${from}-a-${to}.pdf"`)
      .send(pdf)
  })
  // ---------------- Relatório de tempos ----------------
  const timeQuery = z.object({
    /** Um dia só; ou o período `from` a `to` (até 31 dias) */
    date: zDate.optional(),
    from: zDate.optional(),
    to: zDate.optional(),
    /** Promotor do relatório: o id do usuário ou, no histórico ainda sem usuário, "n:NOME" */
    promotor: z.string().trim().max(200).optional(),
  })

  async function loadTimeReport(user: AuthUser, query: unknown) {
    const q = parse(timeQuery, query)
    const { from, to } = rangeFromQuery(q)
    const report = await timeReportRange(from, to, await timeScopeFor(user))
    if (q.promotor) report.promotores = report.promotores.filter((p) => p.key === q.promotor || p.id === q.promotor)
    return { report, promotor: q.promotor }
  }

  app.get('/time-report', async (req) => (await loadTimeReport(req.user, req.query)).report)

  /** Ciente num desvio de tempo (supervisor: da equipe dele; administrador: qualquer um). */
  app.post('/time-flags/:id/ack', async (req) => acknowledgeFlag(req.user, parse(zIdParam, req.params).id))

  /** PDF ou JPEG do dia: individual com `promotor`, consolidado sem. */
  app.get('/time-report/pdf', async (req, reply) => {
    const { report, promotor } = await loadTimeReport(req.user, req.query)
    const { format } = parse(z.object({ format: z.enum(['pdf', 'jpeg']).default('pdf') }), req.query)
    const file = await timeReportFile(report, { individual: !!promotor, format })
    return reply.header('Content-Type', file.contentType).header('Content-Disposition', `attachment; filename="${file.name}"`).send(file.buffer)
  })
}
