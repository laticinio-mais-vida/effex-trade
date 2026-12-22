import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { requireRole } from '../auth'
import { PhotoType, prisma } from '../db'
import { toDbDate, todayIn } from '../lib/dates'
import { registerClientOps } from '../lib/client-ops'
import { badRequest } from '../lib/errors'
import { isOfflineOp, momentHook } from '../lib/moment'
import { jsonField, readImageForm } from '../lib/multipart'
import { parse, zDate, zId, zIdParam, zLat, zLng, zLocation, zNewId } from '../lib/validate'
import {
  cancelPermissionRequest,
  createPermissionRequest,
  listPermissionTypes,
  requestInclude,
  serializeRequest,
} from '../services/permissions'
import { clientSearch, located } from '../services/clients'
import { justifyFlag, processTimeEvents, promotorTimeView } from '../services/time-flags'
import { contestBodySchema, createContest, listRejectedForPromotor } from '../services/contests'
import { assertNoLateJustifications, countLateJustifications, justifyLate, listLateJustifications } from '../services/late-justifications'
import { offlineCatalog } from '../services/offline-catalog'
import { promotorPremiacaoView } from '../services/premiacao'
import { advanceWindow, reopenAdvanced, returnAdvancedVisit } from '../services/route-advances'
import { clientScope } from '../services/scope'
import { serializeClient } from '../services/serializers'
import {
  addExtraVisit,
  addPhoto,
  checkin,
  checkout,
  completeTask,
  confirmRupture,
  confirmStockCount,
  deletePhoto,
  endDay,
  getDayForPromotor,
  getRupture,
  getVisitDetail,
  justify,
  listProductsForVisit,
  removeExtraVisit,
  reopenVisit,
  setPhotoProducts,
  startLunch,
  updateClientLocation,
} from '../services/visits'

const zOptionalLocation = zLocation
  .partial()
  .refine((b) => (b.latitude == null) === (b.longitude == null), { message: 'informe latitude e longitude juntas', path: ['latitude'] })

function toLocation(b: z.infer<typeof zOptionalLocation>) {
  return b.latitude != null && b.longitude != null ? { ...b, latitude: b.latitude, longitude: b.longitude } : null
}

/** Campos de localização enviados como texto num formulário multipart. */
const zFormLocation = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  accuracy: z.coerce.number().nonnegative().optional(),
  mocked: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  takenAt: z.iso.datetime({ offset: true }).optional(),
  /** Cliente da visita: no check-in feito offline, recria a visita que saiu do roteiro enquanto o promotor estava sem internet */
  clientId: zId.optional(),
  /** Id da foto da fachada, gerado pelo app (o mesmo que ele usa na cópia do dia guardada no celular) */
  photoId: zNewId.optional(),
})

/** Junta ao resultado do check-in/check-out os desvios de tempo do momento e os limites para as notificações do app. */
async function withTiming<T extends object>(promotorId: string, event: 'checkin' | 'checkout', result: T) {
  return { ...result, timing: await processTimeEvents(promotorId, event) }
}

export async function promotorRoutes(app: FastifyInstance) {
  // Ação feita sem internet e reenviada depois: vale o horário em que aconteceu no celular (lib/moment.ts)
  app.addHook('onRequest', momentHook)
  app.addHook('preHandler', requireRole('PROMOTOR'))
  // Ação reenviada pelo app depois de uma queda de conexão não é executada duas vezes (lib/client-ops.ts)
  registerClientOps(app)

  // Trava da justificativa: com cliente de dia anterior sem justificativa, nenhuma ação do promotor passa, só a
  // própria justificativa (services/late-justifications.ts). Leituras continuam liberadas. A ação feita offline também
  // passa: o app conferiu a trava na hora, e é justamente o envio dela que mostra que o cliente foi atendido.
  app.addHook('preHandler', async (req) => {
    if (req.method === 'GET' || req.method === 'HEAD') return
    if (isOfflineOp()) return
    if (req.routeOptions.url?.endsWith('/late-justifications')) return
    await assertNoLateJustifications(req.user.sub)
  })

  app.get('/day', async (req) => {
    const q = parse(z.object({ date: zDate.optional() }), req.query)
    const [day, lateJustifications] = await Promise.all([getDayForPromotor(req.user.sub, q.date ?? todayIn()), countLateJustifications(req.user.sub)])
    /** Clientes de dias anteriores sem justificativa: maior que zero, o app trava até o promotor justificar */
    return { ...day, lateJustifications }
  })

  /** Catálogo de produtos, mix por cliente e clientes da área, para o app trabalhar sem internet. */
  app.get('/offline-catalog', async (req) => offlineCatalog(req.user))

  /** Cards de premiação da tela inicial: só os números do próprio promotor, mês corrente até ontem. */
  app.get('/premiacao', async (req) => promotorPremiacaoView(req.user.sub))

  /** Clientes de dias anteriores que ficaram sem atendimento e sem justificativa, por dia. */
  app.get('/late-justifications', async (req) => listLateJustifications(req.user.sub))

  /** Justifica clientes de dias anteriores (só os enviados; o app manda os marcados pelo promotor, com o mesmo motivo e texto). */
  app.post('/late-justifications', async (req) => {
    const body = parse(
      z.object({ justifications: z.array(z.object({ visitId: zId, reasonId: zId, text: z.string().max(2000).optional() })).min(1).max(500) }),
      req.body,
    )
    return justifyLate(req.user.sub, body.justifications)
  })

  // Não existe "iniciar roteiro": o roteiro começa na abertura do primeiro atendimento.
  app.post('/day/end', async (req) => {
    const body = parse(
      z.object({
        latitude: zLat.optional(),
        longitude: zLng.optional(),
        justifications: z.array(z.object({ visitId: zId, reasonId: zId, text: z.string().max(2000).optional() })).max(200).default([]),
      }),
      req.body,
    )
    const location = body.latitude != null && body.longitude != null ? { latitude: body.latitude, longitude: body.longitude } : null
    return endDay(req.user.sub, { location, justifications: body.justifications })
  })

  /** Abre o almoço. A volta é a abertura (ou justificativa) do próximo cliente. */
  app.post('/lunch/start', async (req) => startLunch(req.user.sub, toLocation(parse(zOptionalLocation, req.body))))

  /** Produtos para identificar nas fotos de depois (só o mix do cliente da visita). */
  app.get('/products', async (req) => {
    const q = parse(z.object({ visitId: zId.optional(), search: z.string().trim().optional() }), req.query)
    return listProductsForVisit(req.user.sub, q.visitId, q.search)
  })

  /** Busca de clientes para incluir como extra ou pedir substituição: só os das cidades do promotor, com localização. */
  app.get('/clients', async (req) => {
    const q = parse(z.object({ search: z.string().trim().optional() }), req.query)
    const clients = await prisma.client.findMany({
      where: {
        AND: [await clientScope(req.user), located, { active: true }, q.search ? clientSearch(q.search) : {}],
      },
      orderBy: { name: 'asc' },
      take: 50,
    })
    return clients.map(serializeClient)
  })

  /** Inclui um cliente extra. `id`: o da visita, gerado pelo app quando o cliente é incluído sem internet. */
  app.post('/visits', async (req) => {
    const body = parse(z.object({ clientId: zId, id: zNewId.optional() }), req.body)
    return addExtraVisit(req.user.sub, body.clientId, body.id)
  })

  app.get('/visits/:id', async (req) => getVisitDetail(req.user.sub, parse(zIdParam, req.params).id))

  app.delete('/visits/:id', async (req) => {
    await removeExtraVisit(req.user.sub, parse(zIdParam, req.params).id)
    return { ok: true }
  })

  /**
   * Abertura do atendimento. Multipart com a foto da fachada no campo "file" e a localização em
   * latitude, longitude, accuracy, mocked, takenAt. Sem a regra da fachada, aceita também JSON.
   */
  app.post('/visits/:id/checkin', async (req) => {
    const { id } = parse(zIdParam, req.params)
    if (req.isMultipart()) {
      const { fields, file } = await readImageForm(req)
      const { takenAt, clientId, photoId, ...loc } = parse(zFormLocation, fields)
      return withTiming(req.user.sub, 'checkin', await checkin(req.user.sub, id, loc, file ? { ...file, takenAt: takenAt ? new Date(takenAt) : undefined, id: photoId } : null, clientId))
    }
    const { clientId, ...loc } = parse(zLocation.extend({ clientId: zId.optional() }), req.body)
    return withTiming(req.user.sub, 'checkin', await checkin(req.user.sub, id, loc, null, clientId))
  })

  /** Reabre um cliente já atendido hoje (mesmo formato do check-in: localização + foto da fachada). */
  app.post('/visits/:id/reopen', async (req) => {
    const { id } = parse(zIdParam, req.params)
    if (req.isMultipart()) {
      const { fields, file } = await readImageForm(req)
      const { takenAt, clientId: _clientId, photoId, ...loc } = parse(zFormLocation, fields)
      return withTiming(req.user.sub, 'checkin', await reopenVisit(req.user.sub, id, loc, file ? { ...file, takenAt: takenAt ? new Date(takenAt) : undefined, id: photoId } : null))
    }
    return withTiming(req.user.sub, 'checkin', await reopenVisit(req.user.sub, id, parse(zLocation, req.body), null))
  })

  /** Grava a posição atual como a localização do cliente (no atendimento, com a cerca liberada pelo supervisor). */
  app.post('/visits/:id/client-location', async (req) =>
    updateClientLocation(req.user.sub, parse(zIdParam, req.params).id, parse(zLocation, req.body)),
  )

  app.post('/visits/:id/checkout', async (req) => {
    // lunchStarted: no check-out feito offline, se o app abriu o almoço automático (services/visits.ts, autoStartLunch)
    const { notes, lunchStarted, ...loc } = parse(
      zOptionalLocation.and(z.object({ notes: z.string().max(2000).optional(), lunchStarted: z.boolean().optional() })),
      req.body,
    )
    return withTiming(req.user.sub, 'checkout', await checkout(req.user.sub, parse(zIdParam, req.params).id, toLocation(loc), notes, lunchStarted))
  })

  /** Seu dia no relatório de tempos: resumo, desvios acima da média (com a sua justificativa) e o que está em andamento. */
  app.get('/time-report', async (req) => {
    const q = parse(z.object({ date: zDate.optional() }), req.query)
    return promotorTimeView(req.user.sub, q.date ?? todayIn())
  })

  /** Explicar um desvio de tempo (o supervisor vê). */
  app.post('/time-flags/:id/justify', async (req) => {
    const body = parse(z.object({ text: z.string().max(1000) }), req.body)
    return justifyFlag(req.user.sub, parse(zIdParam, req.params).id, body.text)
  })

  /** Conclui uma atividade extra que não exige foto. */
  app.post('/visits/:id/tasks/:taskId/complete', async (req) => {
    const params = parse(z.object({ id: zId, taskId: zId }), req.params)
    const body = parse(z.object({ notes: z.string().max(1000).optional() }), req.body)
    return completeTask(req.user.sub, params.id, params.taskId, body.notes)
  })

  app.get('/visits/:id/rupture', async (req) => getRupture(req.user.sub, parse(zIdParam, req.params).id))

  /** Etapa de contagem de estoque: o promotor confirma que fez a contagem (feita fora do app). */
  app.post('/visits/:id/stock-count/confirm', async (req) => confirmStockCount(req.user.sub, parse(zIdParam, req.params).id))

  app.post('/visits/:id/rupture/confirm', async (req) => {
    const body = parse(z.object({ productIds: z.array(zId).max(500) }), req.body)
    return confirmRupture(req.user.sub, parse(zIdParam, req.params).id, body.productIds)
  })

  app.post('/visits/:id/justify', async (req) => {
    const body = parse(
      z.object({ reasonId: zId, text: z.string().max(2000).optional(), latitude: zLat.optional(), longitude: zLng.optional() }),
      req.body,
    )
    return justify(req.user.sub, parse(zIdParam, req.params).id, body)
  })

  /**
   * Upload de foto (multipart): type, taskId?, notes?, meta? (JSON), productIds? (JSON, fotos de depois),
   * latitude?, longitude?, takenAt?, id? (gerado pelo app na foto tirada sem internet) e o arquivo em "file".
   */
  app.post('/visits/:id/photos', async (req) => {
    const { id } = parse(zIdParam, req.params)
    const { fields, file } = await readImageForm(req)
    if (!file) throw badRequest('Envie a foto no campo "file".')

    const input = parse(
      z.object({
        type: z.enum(PhotoType),
        taskId: zId.optional(),
        notes: z.string().max(1000).optional(),
        meta: z.string().max(4000).optional(),
        latitude: z.coerce.number().min(-90).max(90).optional(),
        longitude: z.coerce.number().min(-180).max(180).optional(),
        takenAt: z.iso.datetime({ offset: true }).optional(),
        id: zNewId.optional(),
      }),
      fields,
    )
    const meta = jsonField<Record<string, unknown>>(input.meta, 'meta')
    const productIds = fields.productIds ? parse(z.array(zId).max(500), jsonField<unknown>(fields.productIds, 'productIds')) : undefined
    return addPhoto(req.user.sub, id, file, { ...input, meta, productIds, takenAt: input.takenAt ? new Date(input.takenAt) : undefined })
  })

  app.put('/photos/:id/products', async (req) => {
    const body = parse(z.object({ productIds: z.array(zId).max(500) }), req.body)
    return setPhotoProducts(req.user.sub, parse(zIdParam, req.params).id, body.productIds)
  })

  app.delete('/photos/:id', async (req) => {
    await deletePhoto(req.user.sub, parse(zIdParam, req.params).id)
    return { ok: true }
  })

  // ---------------- Fotos recusadas e contestações ----------------
  /** Fotos reprovadas dos últimos 14 dias, com as justificativas e a contestação de cada uma. */
  app.get('/rejected', async (req) => listRejectedForPromotor(req.user.sub))

  /** Contesta uma foto reprovada (explicação obrigatória, até 2 por dia). */
  app.post('/photos/:id/contest', async (req) => {
    const { id } = parse(zIdParam, req.params)
    const body = parse(contestBodySchema, req.body)
    return createContest(req.user.sub, id, body.reason)
  })

  // ---------------- Adiantar um dia do roteiro (services/route-advances.ts) ----------------
  /** Os próximos 7 dias: os clientes de cada um, os já adiantados e o pedido aguardando o supervisor. */
  app.get('/advance-days', async (req) => advanceWindow(req.user.sub))

  /** Devolve para o dia dele um cliente adiantado que não vai ser atendido hoje (sem justificativa). */
  app.post('/visits/:id/return-advanced', async (req) => returnAdvancedVisit(req.user.sub, parse(zIdParam, req.params).id))

  /** Abre de novo hoje clientes que tinham sido adiantados para outro dia: os informados, ou todos ({}). */
  app.post('/advanced/reopen', async (req) => {
    const body = parse(z.object({ ids: z.array(zId).min(1).max(200).optional() }), req.body ?? {})
    return reopenAdvanced(req.user.sub, body.ids)
  })

  app.get('/permission-types', async () => listPermissionTypes())

  app.get('/requests', async (req) => {
    const q = parse(z.object({ date: zDate.optional() }), req.query)
    const requests = await prisma.permissionRequest.findMany({
      where: { promotorId: req.user.sub, date: toDbDate(q.date ?? todayIn()) },
      include: requestInclude,
      orderBy: { createdAt: 'desc' },
    })
    return requests.map(serializeRequest)
  })

  app.post('/requests', async (req) => {
    const body = parse(
      z.object({
        type: z.string().min(1),
        visitId: zId.optional(),
        payload: z.unknown().optional(),
        reason: z.string().trim().min(3, 'explique o motivo do pedido').max(1000),
        latitude: zLat.optional(),
        longitude: zLng.optional(),
      }),
      req.body,
    )
    const created = await createPermissionRequest(req.user, { ...body, promotorId: req.user.sub })
    return serializeRequest(await prisma.permissionRequest.findUniqueOrThrow({ where: { id: created.id }, include: requestInclude }))
  })

  app.post('/requests/:id/cancel', async (req) => {
    await cancelPermissionRequest(req.user.sub, parse(zIdParam, req.params).id)
    return { ok: true }
  })
}
