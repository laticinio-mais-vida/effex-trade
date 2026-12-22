import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { requireRole, type AuthUser } from '../auth'
import { prisma, Prisma, RequestStatus, ReviewVerdict } from '../db'
import { photoToEvaluate } from '../services/photo-audits'
import { addDays, fromDbDate, localDayRange, toDbDate, todayIn } from '../lib/dates'
import { registerClientOps } from '../lib/client-ops'
import { badRequest, conflict, forbidden, notFound } from '../lib/errors'
import { parse, zDate, zId, zIdParam, zPage } from '../lib/validate'
import {
  createPermissionRequest,
  decidePermissionRequest,
  listPermissionTypes,
  requestInclude,
  serializeRequest,
} from '../services/permissions'
import { alertInclude, checkLunchAlerts, serializeAlert } from '../services/alerts'
import { zFrequency } from '../services/route-frequency'
import { setTodayRules, setVisitRules } from '../services/day-rules'
import { addClientToRoute, listRouteItems } from '../services/route-items'
import { advancedForDay } from '../services/route-advances'
import { routeRulesContext, zDayRulesPatch, zItemRulesPatch } from '../services/route-rules'
import { cancelScheduled, listScheduled, scheduleVisit, SCHEDULE_DAYS_AHEAD } from '../services/scheduled-visits'
import { clientSearch, located } from '../services/clients'
import { contestListQuery, decideBodySchema, decideContest, listContests, pendingContestsCount } from '../services/contests'
import { decideJustifications, justificationDecideBody, justificationListQuery, listJustifications, pendingJustificationsCount } from '../services/justification-reviews'
import { areaWhere, clientScope, loadAreas, promotorScope } from '../services/scope'
import { zModules } from '../services/visit-structure'
import { serializeClient, serializePhoto, serializeVisit } from '../services/serializers'
import { getSettings, routeOrderEnforced } from '../services/settings'
import { acknowledgeFlag, pendingTimeFlags } from '../services/time-flags'
import { rangeFromQuery, timeReportRange, timeScopeFor } from '../services/time-report'
import { timeReportFile } from '../services/time-report-file'
import { ensureWorkDay } from '../services/workdays'
import { kmDay } from '../services/km-day'
import { kmSummary } from '../services/km-summary'

/** Vendedores visíveis para o supervisor (admin vê todos). */
function vendedorScope(user: AuthUser): Prisma.UserWhereInput {
  return user.role === 'ADMIN' ? { role: 'VENDEDOR' } : { role: 'VENDEDOR', supervisorId: user.sub }
}

const vendorAuditInclude = {
  auditor: { select: { id: true, name: true } },
  review: { include: { supervisor: { select: { id: true, name: true } } } },
  photo: { include: { products: { include: { product: true } }, visit: { include: { client: true, promotor: { select: { id: true, name: true } } } } } },
} satisfies Prisma.PhotoAuditInclude

type VendorAudit = Prisma.PhotoAuditGetPayload<{ include: typeof vendorAuditInclude }>

function serializeVendorAudit(a: VendorAudit) {
  return {
    id: a.id,
    status: a.status,
    justification: a.justification,
    createdAt: a.createdAt,
    vendedor: a.auditor,
    review: a.review ? { verdict: a.review.verdict, comment: a.review.comment, supervisor: a.review.supervisor, createdAt: a.review.createdAt } : null,
    photo: serializePhoto(a.photo),
    visit: { id: a.photo.visit.id, date: fromDbDate(a.photo.visit.date) },
    client: { id: a.photo.visit.client.id, name: a.photo.visit.client.name, city: a.photo.visit.client.city },
    promotor: a.photo.visit.promotor,
  }
}

export async function supervisorRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireRole('SUPERVISOR', 'ADMIN'))
  // Decisão tomada sem internet e reenviada pelo app não é aplicada duas vezes (lib/client-ops.ts)
  registerClientOps(app)

  app.get('/summary', async (req) => {
    await checkLunchAlerts()
    const [pendingRequests, pendingVendorAudits, openAlerts, pendingContests, pendingTimes, pendingJustifications] = await Promise.all([
      prisma.permissionRequest.count({ where: { status: 'PENDENTE', date: toDbDate(todayIn()), promotor: promotorScope(req.user) } }),
      prisma.photoAudit.count({ where: { review: null, photo: photoToEvaluate, auditor: vendedorScope(req.user) } }),
      prisma.alert.count({ where: { acknowledgedAt: null, promotor: promotorScope(req.user) } }),
      pendingContestsCount(req.user),
      pendingTimeFlags(req.user),
      pendingJustificationsCount(req.user),
    ])
    return { pendingRequests, pendingVendorAudits, openAlerts, pendingContests, pendingTimeFlags: pendingTimes, pendingJustifications }
  })

  /** Relatório de tempos do dia (tempo em cliente e deslocamento fora da média) dos promotores da equipe. */
  app.get('/time-report', async (req) => {
    const q = parse(z.object({ date: zDate.optional(), from: zDate.optional(), to: zDate.optional() }), req.query)
    const { from, to } = rangeFromQuery(q)
    return timeReportRange(from, to, await timeScopeFor(req.user))
  })

  /** PDF ou JPEG do relatório de tempos: de um promotor (`promotor`) ou consolidado da equipe. */
  app.get('/time-report/file', async (req, reply) => {
    const q = parse(z.object({ date: zDate.optional(), from: zDate.optional(), to: zDate.optional(), promotor: z.string().trim().max(200).optional(), format: z.enum(['pdf', 'jpeg']).default('pdf') }), req.query)
    const { from, to } = rangeFromQuery(q)
    const report = await timeReportRange(from, to, await timeScopeFor(req.user))
    if (q.promotor) report.promotores = report.promotores.filter((p) => p.key === q.promotor || p.id === q.promotor)
    const file = await timeReportFile(report, { individual: !!q.promotor, format: q.format })
    return reply.header('Content-Type', file.contentType).header('Content-Disposition', `attachment; filename="${file.name}"`).send(file.buffer)
  })

  /** Ciente num desvio de tempo da equipe. */
  app.post('/time-flags/:id/ack', async (req) => acknowledgeFlag(req.user, parse(zIdParam, req.params).id))

  /** Alertas da equipe (ex.: almoço acima do limite). "abertos" = ainda sem "ciente". */
  app.get('/alerts', async (req) => {
    const q = parse(z.object({ state: z.enum(['abertos', 'todos']).default('abertos'), from: zDate.optional(), to: zDate.optional() }), req.query)
    await checkLunchAlerts()
    const to = q.to ?? todayIn()
    const from = q.from ?? addDays(to, -6)
    const alerts = await prisma.alert.findMany({
      where: {
        promotor: promotorScope(req.user),
        ...(q.state === 'abertos' ? { acknowledgedAt: null } : { createdAt: { gte: localDayRange(from).start, lt: localDayRange(to).end } }),
      },
      include: alertInclude,
      orderBy: { createdAt: 'desc' },
      take: 200,
    })
    return alerts.map(serializeAlert)
  })

  app.post('/alerts/:id/ack', async (req) => {
    const { id } = parse(zIdParam, req.params)
    const alert = await prisma.alert.findFirst({ where: { id, promotor: promotorScope(req.user) } })
    if (!alert) throw notFound('Alerta')
    const updated = await prisma.alert.update({
      where: { id },
      data: alert.acknowledgedAt ? {} : { acknowledgedAt: new Date(), acknowledgedById: req.user.sub },
      include: alertInclude,
    })
    return serializeAlert(updated)
  })

  app.get('/team', async (req) => {
    const today = todayIn()
    const [promotores, vendedores] = await Promise.all([
      prisma.user.findMany({ where: { ...promotorScope(req.user), active: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      prisma.user.findMany({
        where: { ...vendedorScope(req.user), active: true },
        select: { id: true, name: true, _count: { select: { photoAudits: { where: { review: null } } } } },
        orderBy: { name: 'asc' },
      }),
    ])
    const ids = promotores.map((p) => p.id)
    const { start, end } = localDayRange(today)
    const [visits, current, workDays, lunchLimits, lastPings] = await Promise.all([
      prisma.visit.groupBy({
        by: ['promotorId', 'status'],
        where: { date: toDbDate(today), promotorId: { in: ids }, status: { not: 'CANCELADA' } },
        _count: true,
      }),
      prisma.visit.findMany({
        where: { date: toDbDate(today), promotorId: { in: ids }, status: 'EM_ATENDIMENTO' },
        select: { promotorId: true, checkinAt: true, client: { select: { name: true } } },
      }),
      prisma.workDay.findMany({ where: { date: toDbDate(today), promotorId: { in: ids } } }),
      Promise.all(ids.map(async (id) => (await getSettings(id)).lunchAlertMinutes)),
      Promise.all(
        ids.map((id) =>
          prisma.locationPing.findFirst({ where: { promotorId: id, recordedAt: { gte: start, lt: end } }, orderBy: { recordedAt: 'desc' }, select: { recordedAt: true } }),
        ),
      ),
    ])
    return {
      // Onde cada promotor está agora (mesmo cálculo do mapa do painel): atendimento aberto, almoço e último sinal
      promotores: promotores.map((p, i) => {
        const mine = visits.filter((v) => v.promotorId === p.id)
        const count = (s: string) => mine.find((v) => v.status === s)?._count ?? 0
        const open = current.find((v) => v.promotorId === p.id)
        const wd = workDays.find((w) => w.promotorId === p.id)
        const lunchLimit = lunchLimits[i]!
        return {
          ...p,
          today: {
            total: mine.reduce((s, v) => s + v._count, 0),
            done: count('CONCLUIDA'),
            justified: count('JUSTIFICADA'),
            pending: count('PENDENTE'),
            inProgress: count('EM_ATENDIMENTO'),
          },
          currentVisit: open ? { clientName: open.client.name, since: open.checkinAt } : null,
          lunch: wd?.lunchStartedAt
            ? {
                start: wd.lunchStartedAt,
                end: wd.lunchEndedAt,
                overdue: lunchLimit > 0 && ((wd.lunchEndedAt ?? new Date()).getTime() - wd.lunchStartedAt.getTime()) / 60_000 >= lunchLimit,
              }
            : null,
          workStart: wd?.startedAt ?? null,
          dayClosed: !!wd?.closedAt,
          lastPingAt: lastPings[i]?.recordedAt ?? null,
        }
      }),
      vendedores: vendedores.map((v) => ({ id: v.id, name: v.name, pendingReviews: v._count.photoAudits })),
    }
  })

  /** Roteiro do dia de um promotor da equipe (para liberar ou reordenar direto). */
  app.get('/promotores/:id/day', async (req) => {
    const { id } = parse(zIdParam, req.params)
    const q = parse(z.object({ date: zDate.optional() }), req.query)
    const promotor = await prisma.user.findFirst({ where: { id, ...promotorScope(req.user) }, select: { id: true, name: true } })
    if (!promotor) throw notFound('Promotor')
    const date = q.date ?? todayIn()
    const settings = await getSettings(id)
    const workDay = date === todayIn() ? await ensureWorkDay(id, date) : await prisma.workDay.findUnique({ where: { promotorId_date: { promotorId: id, date: toDbDate(date) } } })
    const visits = workDay
      ? await prisma.visit.findMany({
          where: { workDayId: workDay.id, status: { not: 'CANCELADA' } },
          include: {
            client: true,
            justificationReason: true,
            photos: true,
            requests: { orderBy: { createdAt: 'desc' } },
            scheduledVisit: { include: { createdBy: { select: { name: true } } } },
            workDay: { select: { geofenceOff: true } },
          },
          orderBy: { position: 'asc' },
        })
      : []
    return {
      promotor,
      date,
      workDay: workDay
        ? {
            startedAt: workDay.startedAt,
            endedAt: workDay.endedAt,
            closedAt: workDay.closedAt,
            routeOrderWaived: workDay.routeOrderWaived,
            geofenceWaived: workDay.geofenceWaived,
            /** Botões do dia desligados (cerca, ordem e almoço automático): vindos do roteiro ou mudados só hoje no app */
            geofenceOff: workDay.geofenceOff,
            routeOrderOff: workDay.routeOrderOff,
            autoLunchOff: workDay.autoLunchOff,
          }
        : null,
      /** Ordem obrigatória no dia: em Regras e no botão do dia (a liberação do supervisor vem em workDay) */
      routeOrderEnforced: routeOrderEnforced(settings, date) && !workDay?.routeOrderOff,
      /** O que as Regras do promotor dizem sobre os botões do dia (dias com ordem, hora do almoço automático, raio da cerca) */
      rulesContext: await routeRulesContext(id),
      visits: visits.map((v) => serializeVisit(v)),
      /** Clientes deste dia adiantados pelo promotor para um dia anterior (já feitos lá) */
      advanced: await advancedForDay(id, date),
      /** Visitas pontuais de hoje em diante (as de hoje também aparecem em visits) */
      scheduled: await listScheduled(req.user, id),
      scheduleDaysAhead: SCHEDULE_DAYS_AHEAD,
      /** Roteiro fixo (dias da semana e frequência de cada cliente), para a visita com recorrência não repetir um dia */
      route: await listRouteItems(id),
    }
  })

  // ---------------- Quilometragem (a mesma tela do painel, no app) ----------------
  /** Km de cada dia dos promotores da equipe no período (até 31 dias): rota entre clientes e ida e volta de casa, com o GPS para comparar. */
  app.get('/km', async (req) => {
    const q = parse(z.object({ from: zDate.optional(), to: zDate.optional() }), req.query)
    const to = q.to ?? todayIn()
    const from = q.from ?? addDays(to, -6)
    if (from > to) throw badRequest('A data inicial precisa ser anterior à final.')
    if (from < addDays(to, -30)) throw badRequest('Período máximo de 31 dias.')
    const promotores = await prisma.user.findMany({ where: promotorScope(req.user), select: { id: true } })
    return kmSummary({ from, to, promotorIds: promotores.map((p) => p.id) })
  })

  /**
   * Trajeto de um dia de um promotor da equipe: o km de cada trecho e o caminho que o GPS registrou. Os pontos brutos do
   * celular não vão (o app não os desenha), só quantos tinham GPS falso. Onde fica a casa só vai para o administrador.
   */
  app.get('/km/day', async (req) => {
    const q = parse(z.object({ promotorId: zId, date: zDate }), req.query)
    const promotor = await prisma.user.findFirst({ where: { id: q.promotorId, ...promotorScope(req.user) }, select: { id: true } })
    if (!promotor) throw notFound('Promotor')
    const { pings, ...day } = await kmDay(q.promotorId, q.date, { showHome: req.user.role === 'ADMIN' })
    return { ...day, fakePings: pings.filter((p) => p.mocked).length }
  })

  /** Visita pontual: inclui um cliente num único dia do promotor (hoje ou futuro), fora do roteiro fixo. */
  app.post('/promotores/:id/scheduled-visits', async (req) => {
    const { id } = parse(zIdParam, req.params)
    const body = parse(
      z.object({
        clientId: zId,
        date: zDate,
        note: z.string().trim().max(500).optional(),
        modules: zModules.optional(),
        activity: z.object({ title: z.string().trim().min(3, 'descreva a atividade (mínimo 3 caracteres)').max(200), requiresPhoto: z.boolean().default(true) }).optional(),
      }),
      req.body,
    )
    return scheduleVisit(req.user, { promotorId: id, ...body })
  })

  /**
   * Visita com recorrência: inclui o cliente no roteiro fixo do promotor, no fim da ordem de cada dia da semana
   * escolhido, com a frequência de cada dia (semanal, quinzenal, mensal, de X em X dias ou pulando semanas).
   */
  app.post('/promotores/:id/route-items', async (req) => {
    const { id } = parse(zIdParam, req.params)
    const body = parse(
      z.object({
        clientId: zId,
        days: z
          .array(z.object({ weekday: z.number().int().min(0).max(6), frequency: zFrequency.optional() }))
          .min(1, 'escolha ao menos um dia da semana')
          .max(7)
          .refine((days) => new Set(days.map((d) => d.weekday)).size === days.length, 'dia da semana repetido'),
        modules: zModules.optional(),
      }),
      req.body,
    )
    return addClientToRoute(req.user, { promotorId: id, ...body })
  })

  // ---------------- Botões do dia (cerca, ordem e almoço automático), só hoje ----------------
  /** Liga ou desliga botões do dia de hoje do promotor: { geofence?, routeOrder?, autoLunch? }. O roteiro fixo não muda. */
  app.put('/promotores/:id/today-rules', async (req) => setTodayRules(req.user, parse(zIdParam, req.params).id, parse(zDayRulesPatch, req.body)))

  /** Liga ou desliga a cerca ou a ordem de um cliente só hoje: { geofence?, routeOrder? }. O roteiro fixo não muda. */
  app.put('/visits/:id/rules', async (req) => setVisitRules(req.user, parse(zIdParam, req.params).id, parse(zItemRulesPatch, req.body)))

  app.delete('/scheduled-visits/:id', async (req) => {
    const { id } = parse(zIdParam, req.params)
    await cancelScheduled(req.user, id)
    return { ok: true }
  })

  /**
   * Clientes das cidades do supervisor (e, com promotorId, também das cidades do promotor), com localização, para a
   * visita pontual. Inclui os inativos no ERP, que também entram no roteiro.
   */
  app.get('/clients', async (req) => {
    const q = parse(z.object({ search: z.string().trim().optional(), promotorId: zId.optional() }), req.query)
    let promotorArea: Prisma.ClientWhereInput = {}
    if (q.promotorId) {
      const promotor = await prisma.user.findFirst({ where: { id: q.promotorId, ...promotorScope(req.user) }, select: { id: true } })
      if (!promotor) throw notFound('Promotor')
      promotorArea = areaWhere(await loadAreas(promotor.id))
    }
    const clients = await prisma.client.findMany({
      where: { AND: [await clientScope(req.user), promotorArea, located, q.search ? clientSearch(q.search) : {}] },
      orderBy: { name: 'asc' },
      take: 50,
    })
    return clients.map(serializeClient)
  })

  app.get('/permission-types', async () => listPermissionTypes())

  app.get('/requests', async (req) => {
    const q = parse(z.object({ status: z.enum(RequestStatus).optional(), date: zDate.optional() }), req.query)
    const requests = await prisma.permissionRequest.findMany({
      where: { promotor: promotorScope(req.user), date: toDbDate(q.date ?? todayIn()), ...(q.status ? { status: q.status } : {}) },
      include: requestInclude,
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    })
    return requests.map(serializeRequest)
  })

  app.post('/requests/:id/decide', async (req) => {
    const { id } = parse(zIdParam, req.params)
    const body = parse(
      z.object({
        approve: z.boolean(),
        note: z.string().trim().max(1000).optional(),
        updateClientLocation: z.boolean().optional(),
        /** Aprovação parcial do pedido de adiantar o roteiro: só estes dias */
        dates: z.array(zDate).min(1).optional(),
      }),
      req.body,
    )
    await decidePermissionRequest(req.user, id, body.approve, body.note, { updateClientLocation: body.updateClientLocation, dates: body.dates })
    return serializeRequest(await prisma.permissionRequest.findUniqueOrThrow({ where: { id }, include: requestInclude }))
  })

  /** Liberação direta, sem pedido do promotor. */
  app.post('/permissions', async (req) => {
    const body = parse(
      z.object({ promotorId: zId, type: z.string().min(1), visitId: zId.optional(), payload: z.unknown().optional(), note: z.string().trim().max(1000).optional() }),
      req.body,
    )
    const created = await createPermissionRequest(req.user, { ...body, reason: body.note }, { note: body.note })
    return serializeRequest(await prisma.permissionRequest.findUniqueOrThrow({ where: { id: created.id }, include: requestInclude }))
  })

  /** Auditorias feitas pelos vendedores da equipe, para o supervisor conferir. */
  app.get('/vendor-audits', async (req) => {
    const q = parse(
      z.object({ state: z.enum(['pendentes', 'conferidas', 'todas']).default('pendentes'), vendedorId: zId.optional(), from: zDate.optional(), to: zDate.optional(), ...zPage }),
      req.query,
    )
    const to = q.to ?? todayIn()
    const from = q.from ?? addDays(to, -30)
    const where: Prisma.PhotoAuditWhereInput = {
      auditor: { ...vendedorScope(req.user), ...(q.vendedorId ? { id: q.vendedorId } : {}) },
      createdAt: { gte: localDayRange(from).start, lt: localDayRange(to).end },
      ...(q.state === 'pendentes' ? { review: null, photo: photoToEvaluate } : q.state === 'conferidas' ? { review: { isNot: null } } : {}),
    }
    const [total, audits] = await Promise.all([
      prisma.photoAudit.count({ where }),
      prisma.photoAudit.findMany({ where, include: vendorAuditInclude, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    ])
    return { total, page: q.page, pageSize: q.pageSize, items: audits.map(serializeVendorAudit) }
  })

  app.post('/vendor-audits/:id/review', async (req) => {
    const { id } = parse(zIdParam, req.params)
    const body = parse(
      z
        .object({ verdict: z.enum(ReviewVerdict), comment: z.string().trim().max(1000).optional() })
        .refine((b) => b.verdict === 'CORRETA' || (b.comment?.length ?? 0) >= 5, {
          message: 'explique ao vendedor o que estava errado (mínimo 5 caracteres)',
          path: ['comment'],
        }),
      req.body,
    )
    const audit = await prisma.photoAudit.findUnique({ where: { id }, include: { auditor: true } })
    if (!audit) throw notFound('Auditoria')
    if (audit.auditor.role !== 'VENDEDOR') throw conflict('Só auditorias de vendedores são conferidas.')
    if (req.user.role !== 'ADMIN' && audit.auditor.supervisorId !== req.user.sub) throw forbidden('Este vendedor não pertence à sua equipe.')

    // Sem comentário, a conferência fica sem: marcar correta depois de incorreta não leva a explicação antiga ao PDF
    const comment = body.comment || null
    await prisma.auditReview.upsert({
      where: { auditId: id },
      create: { auditId: id, supervisorId: req.user.sub, verdict: body.verdict, comment },
      update: { supervisorId: req.user.sub, verdict: body.verdict, comment },
    })
    return serializeVendorAudit(await prisma.photoAudit.findUniqueOrThrow({ where: { id }, include: vendorAuditInclude }))
  })

  // ---------------- Contestações dos promotores ----------------
  /** Contestações dos promotores da equipe (administrador: todas), no app do supervisor e no painel. */
  app.get('/contests', async (req) => {
    const q = parse(contestListQuery.extend(zPage), req.query)
    return listContests(req.user, q, q.page, q.pageSize)
  })

  /** Aceita (a foto passa a valer como aprovada) ou nega (resposta obrigatória). */
  app.post('/contests/:id/decide', async (req) => {
    const { id } = parse(zIdParam, req.params)
    return decideContest(req.user, id, parse(decideBodySchema, req.body))
  })

  // ---------------- Avaliação das justificativas (premiação) ----------------
  /** Justificativas dos promotores da equipe (administrador: todas) com a decisão de cada uma, filtradas e paginadas. */
  app.get('/justifications', async (req) => {
    const q = parse(justificationListQuery.extend(zPage), req.query)
    return listJustifications(req.user, q, q.page, q.pageSize)
  })

  /** Aceita ou recusa várias justificativas de uma vez (até 200). A decisão do administrador vale acima da do supervisor. */
  app.post('/justifications/decide', async (req) => decideJustifications(req.user, parse(justificationDecideBody, req.body)))
}
