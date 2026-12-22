import { z } from 'zod'
import { prisma, Prisma, type Client, type Visit } from '../db'
import type { AuthUser } from '../auth'
import { fromDbDate, toDbDate, todayIn } from '../lib/dates'
import { badRequest, conflict, forbidden, notFound } from '../lib/errors'
import { distanceMeters, formatDistance } from '../lib/geo'
import { parse, zDate } from '../lib/validate'
import { assertClientInArea, clientPoint } from './clients'
import { ADVANCE_DAYS_AHEAD, applyAdvanceMany, planAdvanceMany } from './route-advances'
import { pushToTeamOf } from './push'
import { getSettings, routeOrderEnforced } from './settings'

/**
 * Tipos de liberação que o supervisor concede ao promotor.
 *
 * Para criar um tipo novo, acrescente um item em `permissionTypes`:
 *  - `validate` confere se o pedido ainda faz sentido (roda ao pedir e de novo ao aprovar)
 *    e devolve o payload que será gravado (pode enriquecer com nomes para exibição);
 *  - `apply` executa o efeito da liberação dentro da transação da aprovação.
 */
type Tx = Prisma.TransactionClient
type VisitWithClient = Visit & { client: Client }
/** userId: quem concede (aprovação ou liberação direta); requestId: o pedido (só no apply) */
type Ctx = { tx: Tx; promotorId: string; visit: VisitWithClient | null; payload: any; date: string; userId: string; requestId?: string; /** Aprovação parcial: só estas datas (ADIANTAR_DIA) */ only?: string[] }

type PermissionType = {
  type: string
  label: string
  description: string
  needsVisit: boolean
  payloadSchema?: z.ZodType
  /** O que torna dois pedidos pendentes "o mesmo pedido", além do tipo e da visita (ex.: a data adiantada) */
  samePayload?: (payload: any) => Prisma.PermissionRequestWhereInput
  validate: (ctx: Ctx) => Promise<Record<string, unknown> | undefined>
  apply: (ctx: Ctx) => Promise<void>
}

async function pendingVisitsOfDay(tx: Tx, promotorId: string, date: string) {
  return tx.visit.findMany({
    where: { promotorId, date: toDbDate(date), status: 'PENDENTE' },
    include: { client: true },
    orderBy: { position: 'asc' },
  })
}

/** Liberar da ordem só faz sentido com o roteiro aberto e a ordem obrigatória no dia. */
async function assertRouteOrderApplies(tx: Tx, promotorId: string, date: string) {
  const workDay = await tx.workDay.findUnique({ where: { promotorId_date: { promotorId, date: toDbDate(date) } } })
  if (!workDay) throw conflict('O roteiro deste dia ainda não foi carregado.')
  if (workDay.closedAt ?? workDay.endedAt) throw conflict('O roteiro de hoje já foi encerrado.', 'ROTEIRO_ENCERRADO')
  if (workDay.routeOrderWaived) throw conflict('A ordem do roteiro já está liberada no dia inteiro.')
  if (workDay.routeOrderOff) throw conflict('A ordem do roteiro está desligada neste dia da semana, em Roteiros.')
  if (!routeOrderEnforced(await getSettings(promotorId), date)) throw conflict('A ordem do roteiro não é obrigatória hoje.')
}

/** A cerca do dia já liberada torna inútil a liberação de um cliente. */
async function dayGeofenceWaived(tx: Tx, workDayId: string) {
  const workDay = await tx.workDay.findUnique({ where: { id: workDayId }, select: { geofenceWaived: true } })
  return !!workDay?.geofenceWaived
}

/** Cerca desligada no roteiro (no cliente ou no dia inteiro): check-in e check-out já valem de qualquer lugar. */
async function routeGeofenceOff(tx: Tx, visit: Visit) {
  if (visit.geofenceOff) return true
  const workDay = await tx.workDay.findUnique({ where: { id: visit.workDayId }, select: { geofenceOff: true } })
  return !!workDay?.geofenceOff
}

/** Mensagem do pedido criado sozinho no check-in fora da cerca. */
export const AUTO_GEOFENCE_REASON = 'Pedido automático: check-in feito fora da cerca eletrônica.'

/**
 * Check-in fora da cerca: o atendimento abre e o pedido de liberação da cerca vai sozinho ao supervisor (o check-out
 * fica travado até ele liberar). Não duplica pedido pendente nem pede quando a cerca já está liberada.
 */
export async function requestGeofenceRelease(tx: Tx, visit: Visit, loc: { latitude: number; longitude: number }, distance: number) {
  if (visit.geofenceWaived || (await dayGeofenceWaived(tx, visit.workDayId))) return null
  const pending = await tx.permissionRequest.findFirst({ where: { visitId: visit.id, type: 'CHECKIN_FORA_CERCA', status: 'PENDENTE' } })
  if (pending) return null
  return tx.permissionRequest.create({
    data: {
      type: 'CHECKIN_FORA_CERCA',
      date: visit.date,
      promotorId: visit.promotorId,
      visitId: visit.id,
      payload: { distance: Math.round(distance) },
      reason: `${AUTO_GEOFENCE_REASON} Distância até o cliente: ${Math.round(distance)} m.`,
      latitude: loc.latitude,
      longitude: loc.longitude,
      createdById: visit.promotorId,
    },
  })
}

export const permissionTypes: PermissionType[] = [
  {
    type: 'ADIANTAR_DIA',
    label: 'Adiantar um dia do roteiro',
    description:
      'Traz para hoje os clientes de um ou mais dos próximos 7 dias do roteiro. Eles entram no fim da lista de hoje; no dia deles, aparecem como feitos.',
    needsVisit: false,
    payloadSchema: z.object({ dates: z.array(zDate).min(1).max(ADVANCE_DAYS_AHEAD) }),
    // Dois pedidos aguardando não podem pedir o mesmo dia
    samePayload: (payload) => ({ OR: (payload.dates as string[]).map((d) => ({ payload: { path: ['dates'], array_contains: d } })) }),
    async validate({ tx, promotorId, date, payload, only }) {
      const requested: string[] = payload.dates
      if (only && only.some((d) => !requested.includes(d))) throw badRequest('Só dá para aprovar dias que estão no pedido.')
      const dates = only ?? requested
      const days = await planAdvanceMany(tx, promotorId, date, dates)
      return { dates: days.map((d) => d.date), days }
    },
    async apply({ tx, promotorId, date, payload, requestId }) {
      await applyAdvanceMany(tx, promotorId, date, payload.dates, requestId)
    },
  },
  {
    // O nome do tipo ficou o mesmo dos pedidos antigos (quando a cerca travava o check-in)
    type: 'CHECKIN_FORA_CERCA',
    label: 'Liberar cerca eletrônica do cliente',
    description: 'Libera o check-out de quem entrou fora da cerca e permite ao promotor atualizar a localização deste cliente.',
    needsVisit: true,
    async validate({ tx, visit }) {
      if (visit!.status !== 'PENDENTE' && visit!.status !== 'EM_ATENDIMENTO') throw conflict('O atendimento deste cliente já foi finalizado.')
      if (visit!.geofenceWaived) throw conflict('Este cliente já está com a cerca eletrônica liberada.')
      if (visit!.client.geofenceExempt) throw conflict('Este cliente está dispensado da cerca eletrônica: check-in e check-out já valem de qualquer lugar.')
      if (await dayGeofenceWaived(tx, visit!.workDayId)) throw conflict('A cerca eletrônica já está liberada no dia inteiro.')
      if (await routeGeofenceOff(tx, visit!)) {
        throw conflict('A cerca eletrônica está desligada para este cliente no roteiro (Roteiros): check-in e check-out já valem de qualquer lugar.')
      }
      return undefined
    },
    async apply({ tx, visit }) {
      await tx.visit.update({ where: { id: visit!.id }, data: { geofenceWaived: true } })
    },
  },
  {
    type: 'CERCA_LIVRE_DIA',
    label: 'Liberar cerca eletrônica do dia',
    description:
      'Libera a cerca eletrônica em todos os clientes do dia: check-in e check-out de qualquer lugar, e o promotor pode atualizar a localização de cada cliente.',
    needsVisit: false,
    async validate({ tx, promotorId, date }) {
      const workDay = await tx.workDay.findUnique({ where: { promotorId_date: { promotorId, date: toDbDate(date) } } })
      if (!workDay) throw conflict('O roteiro deste dia ainda não foi carregado.')
      if (workDay.closedAt ?? workDay.endedAt) throw conflict('O roteiro de hoje já foi encerrado.', 'ROTEIRO_ENCERRADO')
      if (workDay.geofenceWaived) throw conflict('A cerca eletrônica já está liberada no dia inteiro.')
      return undefined
    },
    async apply({ tx, promotorId, date, userId }) {
      await tx.workDay.update({ where: { promotorId_date: { promotorId, date: toDbDate(date) } }, data: { geofenceWaived: true } })
      // Pedidos de cliente que ainda aguardavam ficam resolvidos pela liberação do dia
      await tx.permissionRequest.updateMany({
        where: { promotorId, date: toDbDate(date), type: 'CHECKIN_FORA_CERCA', status: 'PENDENTE' },
        data: { status: 'APROVADA', decidedById: userId, decidedAt: new Date(), decisionNote: 'Resolvido pela liberação da cerca eletrônica no dia inteiro.' },
      })
    },
  },
  {
    type: 'DISPENSA_FOTOS',
    label: 'Liberar sem fotos obrigatórias',
    description: 'Permite finalizar o atendimento sem as fotos obrigatórias.',
    needsVisit: true,
    async validate({ visit }) {
      if (visit!.status !== 'PENDENTE' && visit!.status !== 'EM_ATENDIMENTO') throw conflict('A visita já foi finalizada.')
      if (visit!.photosWaived) throw conflict('Esta visita já está dispensada das fotos.')
      return undefined
    },
    async apply({ tx, visit }) {
      await tx.visit.update({ where: { id: visit!.id }, data: { photosWaived: true } })
    },
  },
  {
    type: 'ALTERAR_ORDEM',
    label: 'Alterar ordem de atendimento',
    description: 'Muda a sequência dos clientes pendentes do dia (ex.: inverter dois clientes).',
    needsVisit: false,
    payloadSchema: z.object({ order: z.array(z.string()).min(2, 'informe ao menos dois clientes') }),
    async validate({ tx, promotorId, date, payload }) {
      const pending = await pendingVisitsOfDay(tx, promotorId, date)
      const current = new Set(pending.map((v) => v.id))
      const proposed: string[] = payload.order
      if (proposed.length !== current.size || new Set(proposed).size !== proposed.length || proposed.some((id) => !current.has(id))) {
        throw conflict('O roteiro mudou desde o pedido. Peça a alteração de ordem novamente.', 'ROTEIRO_MUDOU')
      }
      const byId = new Map(pending.map((v) => [v.id, v]))
      return {
        order: proposed,
        from: pending.map((v) => v.client.name),
        to: proposed.map((id) => byId.get(id)!.client.name),
      }
    },
    async apply({ tx, promotorId, date, payload }) {
      const pending = await pendingVisitsOfDay(tx, promotorId, date)
      const slots = pending.map((v) => v.position).sort((a, b) => a - b)
      const order: string[] = payload.order
      for (const [i, id] of order.entries()) {
        await tx.visit.update({ where: { id }, data: { position: slots[i] } })
      }
    },
  },
  {
    type: 'LIVRE_ORDEM_CLIENTE',
    label: 'Atender cliente fora da ordem',
    description: 'Tira este cliente da ordem do roteiro: pode ser atendido a qualquer momento, sem travar os demais.',
    needsVisit: true,
    async validate({ tx, promotorId, visit, date }) {
      if (visit!.status !== 'PENDENTE') throw conflict('A visita não está mais pendente.')
      if (visit!.origin === 'EXTRA' || visit!.origin === 'PONTUAL') throw conflict('Clientes extras e visitas pontuais já ficam fora da ordem do roteiro.')
      if (visit!.routeOrderWaived) throw conflict('Este cliente já está liberado da ordem do roteiro.')
      if (visit!.routeOrderOff) throw conflict('A ordem está desligada para este cliente no roteiro (Roteiros): ele já pode ser atendido a qualquer momento.')
      await assertRouteOrderApplies(tx, promotorId, date)
      return undefined
    },
    async apply({ tx, visit }) {
      await tx.visit.update({ where: { id: visit!.id }, data: { routeOrderWaived: true } })
    },
  },
  {
    type: 'LIVRE_ORDEM_DIA',
    label: 'Dia sem ordem do roteiro',
    description: 'Libera a ordem do roteiro no dia inteiro: os clientes podem ser atendidos em qualquer sequência.',
    needsVisit: false,
    async validate({ tx, promotorId, date }) {
      await assertRouteOrderApplies(tx, promotorId, date)
      return undefined
    },
    async apply({ tx, promotorId, date }) {
      await tx.workDay.update({ where: { promotorId_date: { promotorId, date: toDbDate(date) } }, data: { routeOrderWaived: true } })
    },
  },
  {
    type: 'SUBSTITUIR_CLIENTE',
    label: 'Substituir cliente do roteiro',
    description: 'Troca o cliente desta visita por outro cliente.',
    needsVisit: true,
    payloadSchema: z.object({ clientId: z.string().min(1, 'informe o cliente substituto') }),
    async validate({ tx, promotorId, visit, payload }) {
      if (visit!.status !== 'PENDENTE') throw conflict('A visita não está mais pendente.')
      if (visit!.origin === 'ADIANTADA') throw conflict('Cliente adiantado de outro dia não é trocado: se não for atendê-lo hoje, devolva-o para o dia dele.')
      if (payload.clientId === visit!.clientId) throw badRequest('Escolha um cliente diferente do atual.')
      const client = await tx.client.findUnique({ where: { id: payload.clientId } })
      if (!client || !client.active) throw notFound('Cliente substituto')
      await assertClientInArea({ id: promotorId, role: 'PROMOTOR' }, client, 'este promotor')
      clientPoint(client)
      return { clientId: client.id, clientName: client.name, replacedClientName: visit!.client.name }
    },
    async apply({ tx, visit, payload }) {
      await tx.visit.update({ where: { id: visit!.id }, data: { status: 'CANCELADA' } })
      await tx.visit.create({
        data: {
          workDayId: visit!.workDayId,
          promotorId: visit!.promotorId,
          clientId: payload.clientId,
          date: visit!.date,
          position: visit!.position,
          origin: 'SUBSTITUICAO',
          // O substituto segue a mesma estrutura de atendimento
          modules: visit!.modules,
          replacesVisitId: visit!.id,
        },
      })
    },
  },
]

export function getPermissionType(type: string) {
  const def = permissionTypes.find((p) => p.type === type)
  if (!def) throw badRequest(`Tipo de liberação desconhecido: ${type}`)
  return def
}

export function listPermissionTypes() {
  return permissionTypes.map(({ type, label, description, needsVisit }) => ({ type, label, description, needsVisit }))
}

/** Supervisor só decide sobre promotores da própria equipe; admin decide sobre todos. */
async function assertCanManage(user: AuthUser, promotorId: string) {
  if (user.role === 'ADMIN') return
  if (user.role !== 'SUPERVISOR') throw forbidden()
  const promotor = await prisma.user.findUnique({ where: { id: promotorId }, select: { supervisorId: true } })
  if (promotor?.supervisorId !== user.sub) throw forbidden('Este promotor não pertence à sua equipe.')
}

type CreateInput = {
  promotorId: string
  type: string
  visitId?: string
  payload?: unknown
  reason?: string
  latitude?: number
  longitude?: number
}

/**
 * Cria um pedido de liberação. Com `grant`, o supervisor libera direto (o pedido já nasce aprovado).
 */
export async function createPermissionRequest(user: AuthUser, input: CreateInput, grant?: { note?: string }) {
  const def = getPermissionType(input.type)
  if (grant) await assertCanManage(user, input.promotorId)
  const payload = def.payloadSchema ? parse(def.payloadSchema, input.payload) : undefined
  if (def.needsVisit && !input.visitId) throw badRequest('Informe a visita para este tipo de liberação.')

  const visit = input.visitId ? await prisma.visit.findUnique({ where: { id: input.visitId }, include: { client: true } }) : null
  if (input.visitId && (!visit || visit.promotorId !== input.promotorId)) throw notFound('Visita')
  const date = visit ? fromDbDate(visit.date) : todayIn()
  if (date !== todayIn()) throw conflict('Só é possível liberar visitas do dia de hoje.', 'FORA_DO_DIA')

  return prisma.$transaction(async (tx) => {
    if (!grant) {
      const duplicate = await tx.permissionRequest.findFirst({
        where: {
          promotorId: input.promotorId,
          type: def.type,
          visitId: input.visitId ?? null,
          status: 'PENDENTE',
          ...(def.samePayload && payload ? def.samePayload(payload) : {}),
        },
      })
      if (duplicate) throw conflict('Já existe um pedido igual aguardando o supervisor.', 'PEDIDO_DUPLICADO')
    }
    const ctx: Ctx = { tx, promotorId: input.promotorId, visit, payload, date, userId: user.sub }
    const stored = (await def.validate(ctx)) ?? geofenceDistancePayload(def.type, visit, input)
    const now = new Date()
    const request = await tx.permissionRequest.create({
      data: {
        type: def.type,
        date: toDbDate(date),
        promotorId: input.promotorId,
        visitId: input.visitId,
        payload: stored as Prisma.InputJsonValue | undefined,
        reason: input.reason,
        latitude: input.latitude,
        longitude: input.longitude,
        createdById: user.sub,
        ...(grant ? { status: 'APROVADA' as const, decidedById: user.sub, decidedAt: now, decisionNote: grant.note } : {}),
      },
    })
    if (grant) await def.apply({ ...ctx, payload: stored ?? payload, requestId: request.id })
    return request
  }).then((request) => {
    if (!grant && def.type === 'ADIANTAR_DIA') void notifyAdvanceRequest(input.promotorId, request.payload as { days?: { label: string; clients: unknown[] }[] } | null)
    // Pedido de cerca feito pelo promotor: avisa o supervisor, igual ao pedido automático do check-in
    if (!grant && def.type === 'CHECKIN_FORA_CERCA' && visit) {
      const distance = geofenceDistancePayload(def.type, visit, input)?.distance
      void notifyManualGeofenceRequest(input.promotorId, visit.client.name, distance)
    }
    return request
  })
}

/** No pedido de cerca, guarda a distância do promotor até a localização cadastrada do cliente (para o supervisor). */
function geofenceDistancePayload(type: string, visit: VisitWithClient | null, loc: { latitude?: number; longitude?: number }) {
  if (type !== 'CHECKIN_FORA_CERCA' || !visit || loc.latitude == null || loc.longitude == null) return undefined
  if (visit.client.latitude == null || visit.client.longitude == null) return undefined
  return { distance: Math.round(distanceMeters(loc.latitude, loc.longitude, visit.client.latitude, visit.client.longitude)) }
}

async function notifyAdvanceRequest(promotorId: string, payload: { days?: { label: string; clients: unknown[] }[] } | null) {
  try {
    const promotor = await prisma.user.findUnique({ where: { id: promotorId }, select: { name: true } })
    const label = payload?.days?.map((d) => d.label).join(' e ')
    const count = payload?.days?.reduce((sum, d) => sum + d.clients.length, 0) ?? 0
    await pushToTeamOf(promotorId, {
      title: 'Pedido para adiantar o roteiro',
      body: `${promotor?.name ?? 'Um promotor'} pediu para fazer hoje o roteiro de ${label ?? 'outro dia'}${count ? ` (${count} ${count === 1 ? 'cliente' : 'clientes'})` : ''}.`,
      screen: 'index',
    })
  } catch (e) {
    console.error('push: falha ao avisar o pedido de adiantar o roteiro', e instanceof Error ? e.message : e)
  }
}

async function notifyManualGeofenceRequest(promotorId: string, clientName: string, distance?: number) {
  try {
    const promotor = await prisma.user.findUnique({ where: { id: promotorId }, select: { name: true } })
    const where = distance != null ? ` (a ${formatDistance(distance)} do cliente)` : ''
    await pushToTeamOf(promotorId, {
      title: 'Pedido de liberação da cerca',
      body: `${promotor?.name ?? 'Um promotor'} pediu a liberação da cerca eletrônica em ${clientName}${where}. O check-out aguarda a sua liberação.`,
      screen: 'index',
    })
  } catch (e) {
    console.error('push: falha ao avisar o pedido de cerca', e instanceof Error ? e.message : e)
  }
}

/**
 * Decide um pedido. Na liberação da cerca de um cliente, `updateClientLocation` faz a posição em que o promotor
 * estava no pedido (a do check-in, no pedido automático) virar a localização do cliente.
 */
export async function decidePermissionRequest(user: AuthUser, requestId: string, approve: boolean, note?: string, opts: { updateClientLocation?: boolean; dates?: string[] } = {}) {
  const request = await prisma.permissionRequest.findUnique({ where: { id: requestId } })
  if (!request) throw notFound('Pedido de liberação')
  await assertCanManage(user, request.promotorId)
  if (request.status !== 'PENDENTE') throw conflict('Este pedido já foi decidido.', 'JA_DECIDIDO')
  if (opts.updateClientLocation) {
    if (!approve) throw badRequest('A localização do cliente só muda ao aprovar o pedido.')
    if (request.type !== 'CHECKIN_FORA_CERCA') throw badRequest('Só o pedido de liberação da cerca muda a localização do cliente.')
    if (request.latitude == null || request.longitude == null) {
      throw conflict('Este pedido não tem a posição do promotor: não dá para usá-la como localização do cliente.', 'SEM_LOCALIZACAO')
    }
  }

  if (opts.dates) {
    if (!approve) throw badRequest('A aprovação parcial só vale ao aprovar o pedido.')
    if (request.type !== 'ADIANTAR_DIA') throw badRequest('Só o pedido de adiantar o roteiro tem aprovação parcial.')
    if (opts.dates.length === 0) throw badRequest('Escolha ao menos um dia para liberar.')
  }

  const decided = { decidedById: user.sub, decidedAt: new Date(), decisionNote: note }
  if (!approve) {
    return prisma.permissionRequest.update({ where: { id: requestId }, data: { status: 'NEGADA', ...decided } })
  }

  const def = getPermissionType(request.type)
  return prisma.$transaction(async (tx) => {
    const visit = request.visitId ? await tx.visit.findUnique({ where: { id: request.visitId }, include: { client: true } }) : null
    if (def.needsVisit && !visit) throw conflict('A visita deste pedido não existe mais.')
    const ctx: Ctx = { tx, promotorId: request.promotorId, visit, payload: request.payload, date: fromDbDate(request.date), userId: user.sub, only: opts.dates }
    if (ctx.date !== todayIn()) throw conflict('Este pedido é de outro dia e expirou.', 'FORA_DO_DIA')
    const stored = await def.validate(ctx)
    await def.apply({ ...ctx, payload: stored ?? request.payload, requestId: request.id })
    // Adiantar o roteiro: guarda quais dias foram liberados (todos, ou só os que o supervisor escolheu)
    if (request.type === 'ADIANTAR_DIA' && stored) {
      await tx.permissionRequest.update({ where: { id: requestId }, data: { payload: { ...(request.payload as object), approvedDates: stored.dates as string[] } } })
    }
    if (opts.updateClientLocation && visit) {
      const lat = request.latitude!
      const lng = request.longitude!
      await tx.client.update({ where: { id: visit.clientId }, data: { latitude: lat, longitude: lng, locationSource: 'PAINEL' } })
      // A visita guarda a localização anterior (só a primeira, se mudar mais de uma vez), para conferência
      await tx.visit.update({
        where: { id: visit.id },
        data: {
          clientLocationUpdatedAt: decided.decidedAt,
          ...(visit.clientLocationUpdatedAt ? {} : { clientPreviousLat: visit.client.latitude, clientPreviousLng: visit.client.longitude }),
        },
      })
      const extra = 'Localização do cliente atualizada para a posição do promotor no pedido.'
      decided.decisionNote = note ? `${note}\n${extra}` : extra
    }
    return tx.permissionRequest.update({ where: { id: requestId }, data: { status: 'APROVADA', ...decided } })
  })
}

export async function cancelPermissionRequest(promotorId: string, requestId: string) {
  const request = await prisma.permissionRequest.findUnique({ where: { id: requestId } })
  if (!request || request.promotorId !== promotorId) throw notFound('Pedido de liberação')
  if (request.status !== 'PENDENTE') throw conflict('Este pedido já foi decidido.', 'JA_DECIDIDO')
  return prisma.permissionRequest.update({ where: { id: requestId }, data: { status: 'CANCELADA' } })
}

export const requestInclude = {
  promotor: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true, role: true } },
  decidedBy: { select: { id: true, name: true } },
  visit: { select: { id: true, position: true, status: true, client: { select: { id: true, name: true, city: true, latitude: true, longitude: true } } } },
} satisfies Prisma.PermissionRequestInclude

type RequestWithRelations = Prisma.PermissionRequestGetPayload<{ include: typeof requestInclude }>

export function serializeRequest(r: RequestWithRelations) {
  return {
    id: r.id,
    type: r.type,
    typeLabel: permissionTypes.find((p) => p.type === r.type)?.label ?? r.type,
    status: r.status,
    date: fromDbDate(r.date),
    promotor: r.promotor,
    visit: r.visit,
    payload: r.payload,
    reason: r.reason,
    latitude: r.latitude,
    longitude: r.longitude,
    createdBy: r.createdBy,
    createdAt: r.createdAt,
    decidedBy: r.decidedBy,
    decidedAt: r.decidedAt,
    decisionNote: r.decisionNote,
  }
}
