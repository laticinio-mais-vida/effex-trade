/**
 * Teste de ponta a ponta contra a API rodando (npm run dev) com o seed carregado.
 * Uso: npm run smoke   (API_URL=http://localhost:3333 por padrão)
 * Atenção: altera dados (faz check-in, fotos, liberações). Rode `npm run db:seed` depois para restaurar.
 */
import { createHmac, randomUUID } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { shelfPng } from '../prisma/seed-image'
import { checkLunchAlerts } from '../src/services/alerts'
import { computeDayGpsKm, computePendingGpsKm } from '../src/services/gps-km'
import { closeDueKmMonth } from '../src/services/km-month'
import { pausedMinutesWithin, travelLegs } from '../src/services/reports'
import { ensureWorkDay, planRouteDay } from '../src/services/workdays'
import { prisma } from '../src/db'
import { env } from '../src/env'
import { apply as applyInApp, RuleError, ruptureInfo, type Action as AppAction, type LocalState } from '../../mobile/src/lib/offline/engine'
import { purgeClientOps } from '../src/lib/client-ops'
import { addDays, hourIn, localDayRange, timeIn, todayIn, toDbDate } from '../src/lib/dates'
import { HttpError } from '../src/lib/errors'
import { distanceMeters } from '../src/lib/geo'
import { signSync } from '../src/routes/sync'
import type { ErpSalesInput } from '../src/services/erp-sales'
import { syncErpClients } from '../src/services/erp-sync'

const API = process.env.API_URL ?? 'http://localhost:3333'
let failures = 0

async function call(token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const isForm = body instanceof FormData
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  })
  const type = res.headers.get('content-type') ?? ''
  const data = type.includes('json') ? await res.json() : await res.arrayBuffer()
  return { status: res.status, data: data as any }
}

function check(name: string, ok: boolean, info?: unknown) {
  if (ok) console.log(`  ok  ${name}`)
  else {
    failures++
    console.log(`  FALHOU  ${name}`, info ?? '')
  }
}

async function login(login: string) {
  const r = await call(null, 'POST', '/auth/login', { login, password: '123456' })
  if (r.status !== 200) throw new Error(`login ${login} falhou: ${JSON.stringify(r.data)}`)
  return r.data.token as string
}

type Loc = { latitude: number; longitude: number; accuracy?: number }
const near = (c: { latitude: number; longitude: number }): Loc => ({ latitude: c.latitude + 0.0003, longitude: c.longitude, accuracy: 12 })

function photoForm(fields: Record<string, string>, kind = 'ANTES') {
  const form = new FormData()
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  form.append('file', new Blob([new Uint8Array(shelfPng(7, kind as any))], { type: 'image/png' }), 'foto.png')
  return form
}

/** Check-in com a foto da fachada (multipart). */
function checkinForm(loc: Loc, extra: Record<string, string> = {}) {
  return photoForm({ latitude: String(loc.latitude), longitude: String(loc.longitude), accuracy: String(loc.accuracy ?? 10), ...extra }, 'FACHADA')
}

console.log('Autenticação')
check('senha errada recusada', (await call(null, 'POST', '/auth/login', { login: 'admin', password: 'x' })).status === 401)
const promotor = await login('promotor3')
const supervisor = await login('supervisor')
const vendedor = await login('vendedor1')
const admin = await login('admin')
// Supervisor sem equipe (teste da avaliação das justificativas); o login fica aqui por causa do limite de tentativas
await call(admin, 'POST', '/admin/users', { name: 'Supervisor Dois', login: 'teste.supervisor2', password: '123456', role: 'SUPERVISOR', areas: [{ state: 'BA', city: 'Salvador' }] })
const supervisor2 = await login('teste.supervisor2')
const promotorId = (await call(promotor, 'GET', '/auth/me')).data.id
check('promotor não acessa painel', (await call(promotor, 'GET', '/admin/dashboard')).status === 403)
// O almoço automático no check-out depende do relógio: fica desligado no teste e é testado com a hora controlada
// (promotor de teste, na seção do almoço)
check('almoço automático desligado para o teste', (await call(admin, 'PUT', '/admin/settings', { values: { autoLunchHour: 0 } })).status === 200)
// O tempo mínimo de almoço também: o teste volta do almoço na hora. A regra é testada com exceção por promotor (abaixo,
// na volta do almoço, e em "Regras do app iguais às do servidor")
check('tempo mínimo de almoço desligado para o teste', (await call(admin, 'PUT', '/admin/settings', { values: { lunchMinMinutes: 0 } })).status === 200)

console.log('Roteiro do dia')
const day = await call(promotor, 'GET', '/promotor/day')
check('roteiro carregado', day.status === 200 && day.data.visits.length > 0, day.data)
check('roteiro ainda não começou (sem botão de iniciar)', day.data.workDay.startedAt === null, day.data.workDay)
check('não existe "iniciar roteiro"', (await call(promotor, 'POST', '/promotor/day/start', near(day.data.visits[0].client))).status === 404)
const visits = day.data.visits as any[]
const first = visits[0]
const second = visits[1]
const far: Loc = { latitude: first.client.latitude + 0.01, longitude: first.client.longitude }
const today = day.data.date as string
let r0 = await call(promotor, 'POST', '/promotor/lunch/start', {})
check('almoço só depois do primeiro atendimento', r0.status === 409 && r0.data.code === 'ROTEIRO_NAO_INICIADO', r0.data)

console.log('Abertura do atendimento (ordem, fachada; fora da cerca abre e trava o check-out)')
let r = await call(promotor, 'POST', `/promotor/visits/${second.id}/checkin`, checkinForm(near(second.client)))
check('fora da ordem bloqueado', r.status === 409 && r.data.code === 'FORA_DA_ORDEM', r.data)
r = await call(promotor, 'POST', `/promotor/visits/${first.id}/checkin`, checkinForm(near(first.client), { mocked: 'true' }))
check('GPS falso bloqueado', r.status === 422 && r.data.code === 'GPS_SIMULADO', r.data)
r = await call(promotor, 'POST', `/promotor/visits/${first.id}/checkin`, near(first.client))
check('sem foto da fachada bloqueado', r.status === 422 && r.data.code === 'FOTO_FACHADA', r.data)
r = await call(promotor, 'POST', `/promotor/visits/${first.id}/checkin`, checkinForm(far))
check(
  'check-in fora da cerca abre o atendimento, com fachada',
  r.status === 200 && r.data.status === 'EM_ATENDIMENTO' && r.data.checkinOutsideGeofence === true && r.data.outsideGeofence?.distance > 0 && r.data.photos.some((p: any) => p.type === 'FACHADA'),
  r.data,
)
check('próximo passo é a foto de antes', r.data.progress?.next === 'ANTES', r.data.progress)

console.log('Pedido automático de liberação da cerca ao supervisor')
const autoRequest = ((await call(supervisor, 'GET', '/supervisor/requests')).data as any[]).find((x) => x.visit?.id === first.id && x.type === 'CHECKIN_FORA_CERCA')
check('pedido de liberação da cerca criado sozinho no check-in', autoRequest?.status === 'PENDENTE' && autoRequest.reason?.startsWith('Pedido automático'), autoRequest)
const requestId = autoRequest?.id
r = await call(promotor, 'POST', '/promotor/requests', { type: 'CHECKIN_FORA_CERCA', visitId: first.id, reason: 'de novo' })
check('pedido duplicado recusado', r.status === 409, r.data)
r = await call(promotor, 'POST', `/promotor/visits/${first.id}/client-location`, near(first.client))
check('sem liberação, o promotor não atualiza a localização do cliente', r.status === 403 && r.data.code === 'CERCA_NAO_LIBERADA', r.data)
const started = (await call(promotor, 'GET', '/promotor/day')).data.workDay
check('roteiro começou no primeiro check-in', !!started.startedAt, started)

console.log('Sequência: antes -> depois com produtos -> ruptura -> check-out')
const loc1 = near(first.client)
const upload = (visitId: string, type: string, extra: Record<string, string> = {}) =>
  call(promotor, 'POST', `/promotor/visits/${visitId}/photos`, photoForm({ type, latitude: String(loc1.latitude), longitude: String(loc1.longitude), ...extra }, type))

const products = (await call(promotor, 'GET', `/promotor/products?visitId=${first.id}`)).data as any[]
const mix = products.filter((p) => p.inMix)
const mixAdmin = (await call(admin, 'GET', `/admin/clients/${first.client.id}/mix`)).data as any[]
check('só aparecem os produtos que o cliente compra', mix.length > 0 && products.length === mix.length && products.length === mixAdmin.length, { products: products.length, mix: mixAdmin.length })
// Busca de produtos: os nomes do ERP vêm ora com acento, ora sem; o promotor digita sem acento e em minúsculas
const searchProducts = async (q: string, visitId?: string) =>
  (await call(promotor, 'GET', `/promotor/products?search=${encodeURIComponent(q)}${visitId ? `&visitId=${visitId}` : ''}`)).data as any[]
let found = await searchProducts('requeijao cremoso')
check('busca de produto sem acento', found.some((p) => p.code === 'P008'), found)
found = await searchProducts('morango lactea')
check('busca de produto com as palavras fora de ordem', found.length === 1 && found[0].code === 'P004', found)
found = await searchProducts('p008')
check('busca de produto pelo código em minúsculas', found.length === 1 && found[0].code === 'P008', found)
const mixWord = mix[0].name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(' ')[0]
found = await searchProducts(mixWord, first.id)
check('busca no atendimento fica no mix do cliente', found.some((p) => p.id === mix[0].id) && found.every((p) => p.inMix), found)
const catalog = (await call(admin, 'GET', '/admin/products?pageSize=200')).data.items as any[]
const outside = catalog.find((p) => !mixAdmin.some((m) => m.id === p.id))

r = await upload(first.id, 'DEPOIS', { productIds: JSON.stringify([mix[0].id]) })
check('depois antes do antes bloqueado', r.status === 422 && r.data.code === 'SEQUENCIA', r.data)
r = await upload(first.id, 'ANTES')
check('foto de antes', r.status === 200, r.data)
r = await upload(first.id, 'DEPOIS')
check('depois sem produtos bloqueado', r.status === 422 && r.data.code === 'PRODUTOS_NAO_IDENTIFICADOS', r.data)
r = await upload(first.id, 'DEPOIS', { productIds: JSON.stringify([outside.id]) })
check('produto que o cliente não compra recusado', r.status === 400 && r.data.code === 'PRODUTO_FORA_DO_MIX', r.data)
const shown = mix.slice(0, Math.max(1, mix.length - 2))
r = await upload(first.id, 'DEPOIS', { productIds: JSON.stringify(shown.map((p) => p.id)) })
check('depois com produtos identificados', r.status === 200 && r.data.products.length === shown.length, r.data)
r = await upload(first.id, 'ANTES')
check('antes depois do depois bloqueado', r.status === 422 && r.data.code === 'SEQUENCIA', r.data)
r = await call(promotor, 'POST', `/promotor/visits/${first.id}/checkout`, loc1)
check('check-out sem confirmar ruptura bloqueado', r.status === 422 && r.data.code === 'SEQUENCIA_INCOMPLETA' && r.data.details.missing.includes('RUPTURA'), r.data)
const rupture = (await call(promotor, 'GET', `/promotor/visits/${first.id}/rupture`)).data
const expectedMissing = mix.filter((p) => !shown.some((s) => s.id === p.id)).map((p) => p.id).sort()
check('contraste mix x fotos de depois', JSON.stringify(rupture.missing.map((p: any) => p.id).sort()) === JSON.stringify(expectedMissing), { rupture, expectedMissing })
r = await call(promotor, 'POST', `/promotor/visits/${first.id}/rupture/confirm`, { productIds: [] })
check('confirmação com lista diferente recusada', expectedMissing.length === 0 || (r.status === 409 && r.data.code === 'LISTA_MUDOU'), r.data)
r = await call(promotor, 'POST', `/promotor/visits/${first.id}/rupture/confirm`, { productIds: expectedMissing })
check('ruptura confirmada', r.status === 200 && r.data.progress.ruptureConfirmed && r.data.ruptures.length === expectedMissing.length, r.data)
r = await upload(first.id, 'VENCIMENTO', { meta: JSON.stringify({ produto: 'Iogurte Morango 170g', validade: '2026-11-02', quantidade: 3 }) })
check('foto de vencimento a qualquer momento', r.status === 200, r.data)
console.log('Atividades extras (com e sem foto, obrigatórias)')
const taskNoPhoto = (
  await call(admin, 'POST', '/admin/tasks', { title: 'Perguntar sobre ilha de refrigerados', clientId: first.client.id, startDate: today, endDate: today, requiresPhoto: false, required: true })
).data
const taskPhoto = (
  await call(admin, 'POST', '/admin/tasks', { title: 'Fotografar ponta de gôndola', clientId: first.client.id, startDate: today, endDate: today, requiresPhoto: true, required: true })
).data
check('atividades criadas com "exige foto" e "obrigatória"', taskNoPhoto.required === true && taskNoPhoto.requiresPhoto === false && taskPhoto.requiresPhoto === true, { taskNoPhoto, taskPhoto })
r = await call(promotor, 'POST', `/promotor/visits/${first.id}/checkout`, loc1)
check(
  'check-out com atividade obrigatória pendente recusado',
  r.status === 422 && r.data.code === 'ATIVIDADE_PENDENTE' && r.data.details.tasks.length === 2,
  r.data,
)
r = await call(promotor, 'POST', `/promotor/visits/${first.id}/tasks/${taskPhoto.id}/complete`, {})
check('atividade de foto não conclui sem foto', r.status === 422 && r.data.code === 'FOTO_OBRIGATORIA', r.data)
r = await call(promotor, 'POST', `/promotor/visits/${first.id}/tasks/${taskNoPhoto.id}/complete`, { notes: 'Gerente libera a ilha dia 10' })
check('atividade sem foto concluída com observação', r.status === 200 && r.data.tasks.find((t: any) => t.id === taskNoPhoto.id)?.done === true, r.data.tasks)
r = await upload(first.id, 'ATIVIDADE_EXTRA', { taskId: taskPhoto.id })
check('foto da atividade enviada', r.status === 200, r.data)
r = await call(promotor, 'GET', `/promotor/visits/${first.id}`)
check('foto concluiu a atividade', r.data.tasks.find((t: any) => t.id === taskPhoto.id)?.done === true, r.data.tasks)

console.log('Check-out espera a liberação da cerca; com ela, o promotor atualiza a localização do cliente')
r = await call(promotor, 'POST', `/promotor/visits/${first.id}/checkout`, loc1)
check('check-out travado até a liberação, mesmo já na loja', r.status === 422 && r.data.code === 'CERCA_PENDENTE' && r.data.details.requestPending === true, r.data)
r = await call(supervisor, 'POST', `/supervisor/requests/${requestId}/decide`, { approve: true, note: 'ok' })
check('supervisor liberou a cerca do cliente', r.status === 200 && r.data.status === 'APROVADA', r.data)
r = await call(promotor, 'POST', `/promotor/visits/${first.id}/client-location`, { ...near(first.client), accuracy: 300 })
check('localização do cliente com GPS impreciso recusada', r.status === 422 && r.data.code === 'GPS_IMPRECISO', r.data)
const originalPoint = await prisma.client.findUniqueOrThrow({ where: { id: first.client.id }, select: { latitude: true, longitude: true, locationSource: true } })
r = await call(promotor, 'POST', `/promotor/visits/${first.id}/client-location`, near(first.client))
const movedClient = await prisma.client.findUniqueOrThrow({ where: { id: first.client.id } })
const movedVisit = await prisma.visit.findUniqueOrThrow({ where: { id: first.id } })
check(
  'promotor atualizou a localização do cliente (guarda a anterior)',
  r.status === 200 &&
    !!r.data.clientLocationUpdatedAt &&
    movedClient.latitude === near(first.client).latitude &&
    movedClient.locationSource === 'PAINEL' &&
    movedVisit.clientPreviousLat === originalPoint.latitude,
  r.data,
)
// O resto do teste usa a localização original do cliente
await prisma.client.update({ where: { id: first.client.id }, data: originalPoint })
r = await call(promotor, 'POST', `/promotor/visits/${first.id}/checkout`, loc1)
check('check-out concluído', r.status === 200 && r.data.status === 'CONCLUIDA', r.data)

console.log('Almoço')
r = await call(promotor, 'POST', '/promotor/lunch/start', loc1)
check('almoço aberto', r.status === 200 && !!r.data.lunchStartedAt && !r.data.lunchEndedAt, r.data)
r = await call(promotor, 'POST', '/promotor/lunch/start', loc1)
check('só um almoço por dia', r.status === 409 && r.data.code === 'ALMOCO_JA_FEITO', r.data)

console.log('Encerramento automático e reabertura do cliente')
const afterFirst = (await call(promotor, 'GET', '/promotor/day')).data
const nextVisit = afterFirst.visits.find((v: any) => v.id === afterFirst.nextVisitId)
// Tempo mínimo de almoço (60 min, só para este promotor): a volta espera, com a hora da liberação na mensagem
await call(admin, 'PUT', '/admin/settings', { values: { lunchMinMinutes: 60 }, promotorIds: [promotorId] })
check('dia informa o tempo mínimo de almoço ao app', (await call(promotor, 'GET', '/promotor/day')).data.rules.lunchMinMinutes === 60)
r = await call(promotor, 'POST', `/promotor/visits/${nextVisit.id}/checkin`, checkinForm(near(nextVisit.client)))
const lunchBack = new Date(new Date(afterFirst.workDay.lunchStartedAt).getTime() + 60 * 60_000)
check(
  'volta do almoço antes do tempo mínimo recusada',
  r.status === 422 && r.data.code === 'ALMOCO_MINIMO' && r.data.details?.min === 60 && new Date(r.data.details?.backAt).getTime() === lunchBack.getTime() && r.data.error.includes(timeIn(lunchBack)),
  r.data,
)
r = await call(promotor, 'POST', `/promotor/visits/${nextVisit.id}/justify`, { reasonId: day.data.reasons[0].id, text: 'Loja fechada para balanço hoje.', ...near(nextVisit.client) })
check('justificativa (volta do almoço) antes do tempo mínimo recusada', r.status === 422 && r.data.code === 'ALMOCO_MINIMO', r.data)
check('recusa não encerrou o almoço', !(await call(promotor, 'GET', '/promotor/day')).data.workDay.lunchEndedAt)
await call(admin, 'POST', '/admin/settings/overrides/clear', { promotorIds: [promotorId], keys: ['lunchMinMinutes'] })
r = await call(promotor, 'POST', `/promotor/visits/${nextVisit.id}/checkin`, checkinForm(near(nextVisit.client)))
check('abertura do próximo cliente encerrou o almoço', r.status === 200 && !!r.data.lunchEndedAt, r.data)
const lastPhotoAt = new Date(Date.now() - 1000).toISOString()
r = await call(
  promotor,
  'POST',
  `/promotor/visits/${nextVisit.id}/photos`,
  photoForm({ type: 'ANTES', takenAt: lastPhotoAt, latitude: String(nextVisit.client.latitude), longitude: String(nextVisit.client.longitude) }),
)
check('tirou a foto de antes e "esqueceu" o check-out', r.status === 200, r.data)
const stamped = await fetch(`${API}${r.data.url}`).then((res) => res.arrayBuffer())
check('foto gravada com a faixa de data e hora (imagem alterada no servidor)', stamped.byteLength > 0 && stamped.byteLength !== shelfPng(7, 'ANTES').length, stamped.byteLength)
r = await call(promotor, 'POST', '/promotor/visits', { clientId: first.client.id })
check('cliente já atendido não entra de novo como extra', r.status === 409 && r.data.code === 'CLIENTE_NO_ROTEIRO' && r.data.details.status === 'CONCLUIDA', r.data)
r = await call(promotor, 'POST', `/promotor/visits/${nextVisit.id}/reopen`, checkinForm(near(nextVisit.client)))
check('só reabre atendimento concluído', r.status === 409 && r.data.code === 'STATUS_INVALIDO', r.data)
r = await call(promotor, 'POST', `/promotor/visits/${first.id}/reopen`, near(first.client))
check('reabrir exige a foto da fachada', r.status === 422 && r.data.code === 'FOTO_FACHADA', r.data)
r = await call(promotor, 'POST', `/promotor/visits/${first.id}/reopen`, checkinForm(near(first.client)))
check('reabrir o cliente encerrou o atendimento esquecido', r.status === 200 && r.data.reopened && r.data.autoClosedVisits?.[0]?.visitId === nextVisit.id, r.data)
check(
  'reaberto continua de onde parou (passos e atividades feitos, 2 aberturas)',
  r.data.status === 'EM_ATENDIMENTO' && r.data.progress.ruptureConfirmed && r.data.progress.missing.length === 0 && r.data.tasks.filter((t: any) => t.required).every((t: any) => t.done) && r.data.sessions.length === 2,
  { progress: r.data.progress, tasks: r.data.tasks, sessions: r.data.sessions },
)
const closed = (await call(promotor, 'GET', `/promotor/visits/${nextVisit.id}`)).data
check(
  'saída do esquecido = última foto',
  closed.status === 'CONCLUIDA' && closed.autoClosed && Math.abs(new Date(closed.checkoutAt).getTime() - new Date(lastPhotoAt).getTime()) < 2000,
  { status: closed.status, autoClosed: closed.autoClosed, checkoutAt: closed.checkoutAt, lastPhotoAt },
)
r = await call(promotor, 'POST', `/promotor/visits/${first.id}/checkout`, loc1)
check('check-out do cliente reaberto', r.status === 200 && r.data.status === 'CONCLUIDA' && r.data.sessions.every((x: any) => x.checkoutAt), r.data)

console.log('Cliente extra fora do roteiro, liberação sem fotos e encerramento do roteiro')
const dayNow = (await call(promotor, 'GET', '/promotor/day')).data
const newClient = (await call(promotor, 'GET', '/promotor/clients')).data.find((c: any) => !dayNow.visits.some((v: any) => v.client.id === c.id))
r = await call(promotor, 'POST', '/promotor/visits', { clientId: newClient.id })
check('cliente fora do roteiro incluído como extra', r.status === 200 && r.data.origin === 'EXTRA', r.data)
const extra = r.data
r = await call(promotor, 'POST', `/promotor/visits/${extra.id}/checkin`, checkinForm(near(extra.client)))
check('abriu o extra', r.status === 200, r.data)
r = await call(supervisor, 'POST', '/supervisor/permissions', { promotorId, type: 'DISPENSA_FOTOS', visitId: extra.id, note: 'Gôndola em reforma' })
check('supervisor liberou sem fotos', r.status === 200 && r.data.status === 'APROVADA', r.data)
r = await call(promotor, 'POST', `/promotor/visits/${extra.id}/checkout`, {})
check('check-out sem GPS recusado (cerca no check-out)', r.status === 422 && r.data.code === 'LOCALIZACAO_OBRIGATORIA', r.data)
r = await call(promotor, 'POST', `/promotor/visits/${extra.id}/checkout`, { latitude: extra.client.latitude + 0.02, longitude: extra.client.longitude })
check('check-out fora da cerca recusado', r.status === 422 && r.data.code === 'FORA_DA_CERCA', r.data)
r = await call(promotor, 'POST', `/promotor/visits/${extra.id}/checkout`, near(extra.client))
check('check-out do extra liberado sem fotos', r.status === 200 && r.data.status === 'CONCLUIDA', r.data)

r = await call(promotor, 'POST', '/promotor/day/end', {})
check('encerrar com pendências recusado', r.status === 422 && r.data.code === 'ROTEIRO_INCOMPLETO' && r.data.details.pending.length > 0, r.data)
const pendingList = r.data.details.pending as { visitId: string }[]
const reasonId = day.data.reasons[0].id
r = await call(promotor, 'POST', '/promotor/day/end', { justifications: pendingList.map((p) => ({ visitId: p.visitId, reasonId, text: 'curto' })) })
check('justificativa curta recusada no encerramento', r.status === 422 && r.data.code === 'JUSTIFICATIVA_CURTA', r.data)
r = await call(promotor, 'POST', '/promotor/day/end', {
  justifications: pendingList.map((p) => ({ visitId: p.visitId, reasonId, text: 'Chuva forte alagou a rua, sem acesso à loja.' })),
})
check('roteiro encerrado com as pendências justificadas', r.status === 200 && !!r.data.closedAt, r.data)
const extraDone = (await call(promotor, 'GET', `/promotor/visits/${extra.id}`)).data
check(
  'ponto de fim = última atividade (check-out do extra), não o encerramento',
  Math.abs(new Date(r.data.endedAt).getTime() - new Date(extraDone.checkoutAt).getTime()) < 1000 && new Date(r.data.endedAt) <= new Date(r.data.closedAt),
  { endedAt: r.data.endedAt, lastCheckout: extraDone.checkoutAt, closedAt: r.data.closedAt },
)
const firstEnd = r.data.endedAt
console.log('Incluir cliente depois de encerrar reabre o roteiro')
r = await call(promotor, 'POST', '/promotor/visits', { clientId: first.client.id })
check('cliente já atendido: reabre o roteiro e leva à visita dele', r.status === 200 && r.data.id === first.id && r.data.reopened === true, r.data)
let reopenedDay = (await call(promotor, 'GET', '/promotor/day')).data
check('roteiro reaberto (sem fim, com a hora da reabertura)', !reopenedDay.workDay.closedAt && !reopenedDay.workDay.endedAt && !!reopenedDay.workDay.reopenedAt, reopenedDay.workDay)
r = await call(promotor, 'POST', '/promotor/day/end', {})
check('encerra de novo', r.status === 200 && !!r.data.closedAt && r.data.endedAt === firstEnd, r.data)
reopenedDay = (await call(promotor, 'GET', '/promotor/day')).data
const lateClient = (await call(promotor, 'GET', '/promotor/clients')).data.find((c: any) => !reopenedDay.visits.some((v: any) => v.client.id === c.id))
r = await call(promotor, 'POST', '/promotor/visits', { clientId: lateClient.id })
check('cliente novo depois de encerrar: incluído como extra e o roteiro reabre', r.status === 200 && r.data.origin === 'EXTRA' && r.data.reopened === true, r.data)
const lateVisit = r.data
r = await call(promotor, 'POST', '/promotor/day/end', {})
check('o cliente incluído entra no encerramento (roteiro completo)', r.status === 422 && r.data.code === 'ROTEIRO_INCOMPLETO' && r.data.details.pending.some((p: any) => p.visitId === lateVisit.id), r.data)
r = await call(promotor, 'POST', '/promotor/day/end', { justifications: [{ visitId: lateVisit.id, reasonId, text: 'Cliente fechou antes de eu chegar.' }] })
check('encerra de novo com o cliente justificado', r.status === 200 && !!r.data.closedAt, r.data)
r = await call(admin, 'GET', `/admin/reports/visits?promotorId=${promotorId}&from=${today}&to=${today}`)
const reopenDay = r.data.days?.[0]
check(
  'relatório mostra as reaberturas; pausa depois do ponto de fim não desconta',
  r.status === 200 &&
    reopenDay?.reopens.length === 2 &&
    reopenDay.pausedMin >= 0 &&
    Math.abs(reopenDay.workedMin - ((new Date(reopenDay.workEnd).getTime() - new Date(reopenDay.workStart).getTime()) / 60000 - (reopenDay.lunchMin ?? 0) - reopenDay.pausedMin)) < 0.11,
  reopenDay,
)
{
  const at = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 10, h, m))
  const pauses = [
    { from: at(15), to: at(16) },
    { from: at(15), to: at(17) }, // reabriu, encerrou sem atividade e reabriu de novo: conta 15h-17h uma vez
    { from: at(19), to: at(20) }, // depois do ponto de fim: não conta
  ]
  check('pausa das reaberturas: sobrepostas contam uma vez, depois do fim não conta', pausedMinutesWithin(pauses, at(8), at(18)) === 120, pausedMinutesWithin(pauses, at(8), at(18)))
}

console.log('Alteração de ordem e substituição (outro promotor)')
const promotor2 = await login('promotor2')
const day2 = (await call(promotor2, 'GET', '/promotor/day')).data
const pending2 = day2.visits.filter((v: any) => v.status === 'PENDENTE')
const newOrder = [pending2[1].id, pending2[0].id, ...pending2.slice(2).map((v: any) => v.id)]
r = await call(promotor2, 'POST', '/promotor/requests', { type: 'ALTERAR_ORDEM', payload: { order: newOrder }, reason: 'Cliente 2 só recebe até 10h' })
check('pedido de inversão criado', r.status === 200, r.data)
r = await call(supervisor, 'POST', `/supervisor/requests/${r.data.id}/decide`, { approve: true })
check('inversão aprovada', r.status === 200 && r.data.status === 'APROVADA', r.data)
check('ordem invertida', (await call(promotor2, 'GET', '/promotor/day')).data.nextVisitId === pending2[1].id)

console.log('Regras por promotor e ordem do roteiro por dia da semana')
const promotor2Id = day2.visits[0].promotorId ?? (await call(promotor2, 'GET', '/auth/me')).data.id
const weekday = new Date(`${today}T00:00:00Z`).getUTCDay()
r = await call(admin, 'PUT', '/admin/settings', {
  values: { geofenceRadiusMeters: 400, enforceRouteOrderWeekdays: [0, 1, 2, 3, 4, 5, 6].filter((d) => d !== weekday) },
  promotorIds: [promotor2Id],
})
check('exceção gravada só para o promotor escolhido', r.status === 200 && r.data.overrides.some((o: any) => o.promotor.id === promotor2Id), r.data)
let rules2 = (await call(promotor2, 'GET', '/promotor/day')).data
let rules3 = (await call(promotor, 'GET', '/promotor/day')).data
check('promotor com exceção usa a regra dele', rules2.rules.geofenceRadiusMeters === 400 && rules2.rules.enforceRouteOrder === false && rules2.nextVisitId === null, rules2.rules)
check('outros promotores seguem a regra geral', rules3.rules.geofenceRadiusMeters === 150 && rules3.rules.enforceRouteOrder === true, rules3.rules)
r = await call(admin, 'PUT', '/admin/settings', { values: { mapRefreshSeconds: 60 }, promotorIds: [promotor2Id] })
check('regra do painel não aceita exceção por promotor', r.status === 400, r.data)
r = await call(admin, 'POST', '/admin/settings/overrides/clear', { promotorIds: [promotor2Id] })
check('exceções removidas', r.status === 200 && !r.data.overrides.some((o: any) => o.promotor.id === promotor2Id), r.data)
rules2 = (await call(promotor2, 'GET', '/promotor/day')).data
check('promotor voltou à regra geral', rules2.rules.geofenceRadiusMeters === 150 && rules2.rules.enforceRouteOrder === true, rules2.rules)
const settingsData = (await call(admin, 'GET', '/admin/settings')).data
check('painel recebe os vendedores atendidos por promotor', Object.keys(settingsData.promotorSellers).length >= 3, settingsData.promotorSellers)

console.log('Liberação da ordem do roteiro: um cliente e o dia inteiro')
// Ordem atual (invertida acima): pending2[1], pending2[0], pending2[2]...
const outOfOrder = pending2.at(-1)
r = await call(promotor2, 'POST', `/promotor/visits/${outOfOrder.id}/checkin`, checkinForm(near(outOfOrder.client)))
check('cliente fora da ordem bloqueado', r.status === 409 && r.data.code === 'FORA_DA_ORDEM', r.data)
r = await call(promotor2, 'POST', '/promotor/requests', { type: 'LIVRE_ORDEM_CLIENTE', visitId: outOfOrder.id, reason: 'Cliente só recebe de manhã' })
check('pedido para atender o cliente fora da ordem', r.status === 200 && r.data.status === 'PENDENTE', r.data)
r = await call(supervisor, 'POST', `/supervisor/requests/${r.data.id}/decide`, { approve: true })
check('liberação do cliente aprovada', r.status === 200 && r.data.status === 'APROVADA', r.data)
let free2 = (await call(promotor2, 'GET', '/promotor/day')).data
check(
  'cliente liberado sai da ordem e os demais seguem nela',
  free2.nextVisitId === pending2[1].id && free2.rules.enforceRouteOrder === true && free2.visits.find((v: any) => v.id === outOfOrder.id)?.routeOrderWaived === true,
  { next: free2.nextVisitId, rules: free2.rules.enforceRouteOrder },
)
r = await call(promotor2, 'POST', `/promotor/visits/${outOfOrder.id}/checkin`, checkinForm(near(outOfOrder.client)))
check('check-in no cliente liberado da ordem', r.status === 200 && r.data.status === 'EM_ATENDIMENTO', r.data)
r = await call(promotor2, 'POST', `/promotor/visits/${pending2[0].id}/checkin`, checkinForm(near(pending2[0].client)))
check('os demais continuam na ordem', r.status === 409 && r.data.code === 'FORA_DA_ORDEM', r.data)
r = await call(promotor2, 'POST', '/promotor/requests', { type: 'LIVRE_ORDEM_DIA', reason: 'Trânsito interditado na avenida principal' })
check('pedido do dia inteiro sem ordem', r.status === 200 && r.data.status === 'PENDENTE' && r.data.visit === null, r.data)
r = await call(supervisor, 'POST', `/supervisor/requests/${r.data.id}/decide`, { approve: true, note: 'Pode seguir como preferir hoje' })
check('dia sem ordem aprovado', r.status === 200 && r.data.status === 'APROVADA', r.data)
free2 = (await call(promotor2, 'GET', '/promotor/day')).data
check('dia liberado da ordem', free2.workDay.routeOrderWaived === true && free2.rules.enforceRouteOrder === false && free2.nextVisitId === null, free2.workDay)
r = await call(promotor2, 'POST', `/promotor/visits/${pending2[0].id}/checkin`, checkinForm(near(pending2[0].client)))
check('check-in em qualquer cliente no dia liberado', r.status === 200 && r.data.status === 'EM_ATENDIMENTO', r.data)
r = await call(promotor2, 'POST', '/promotor/requests', { type: 'LIVRE_ORDEM_CLIENTE', visitId: pending2[1].id, reason: 'teste' })
check('liberar cliente da ordem com o dia já liberado recusado', r.status === 409, r.data)

console.log('Justificativa como volta do almoço (na cerca)')
const supervisorId = (await call(supervisor, 'GET', '/auth/me')).data.id
let testUser = await call(admin, 'POST', '/admin/users', { name: 'Promotor Teste', login: 'promotor.teste', password: '123456', role: 'PROMOTOR', supervisorId, areas: [{ state: 'BA', city: 'Salvador' }] })
const testId = testUser.status === 200 ? testUser.data.id : (await call(admin, 'GET', '/admin/users?search=promotor.teste')).data[0].id
const testClients = ((await call(admin, 'GET', '/admin/clients?pageSize=200&located=true&state=BA&city=Salvador')).data.items as any[]).slice(-3)
await call(admin, 'PUT', `/admin/routes/${testId}/${weekday}`, { clientIds: testClients.map((c) => c.id) })
const tester = await login('promotor.teste')
const tDay = (await call(tester, 'GET', '/promotor/day')).data
const [t1, t2, t3] = tDay.visits
r = await call(tester, 'POST', `/promotor/visits/${t1.id}/checkin`, checkinForm(near(t1.client)))
check('teste: primeiro atendimento aberto', r.status === 200, r.data)
await call(supervisor, 'POST', '/supervisor/permissions', { promotorId: testId, type: 'DISPENSA_FOTOS', visitId: t1.id, note: 'teste' })
// Almoço automático: depois do horário da regra, o check-out de quem ainda não abriu o almoço abre o almoço (t2 e t3
// pendentes). A hora da regra é escolhida em volta da hora atual
const hourNow = hourIn(env.timezone)
const setAutoLunch = (hour: number) => call(admin, 'PUT', '/admin/settings', { values: { autoLunchHour: hour }, promotorIds: [testId] })
if (hourNow < 23) {
  await setAutoLunch(hourNow + 1)
  r = await call(tester, 'POST', `/promotor/visits/${t1.id}/checkout`, near(t1.client))
  const wdBefore = (await call(tester, 'GET', '/promotor/day')).data.workDay
  check('antes do horário da regra, o check-out não abre o almoço', r.status === 200 && !r.data.lunchStartedAt && !wdBefore.lunchStartedAt, { r: r.data, wdBefore })
  r = await call(tester, 'POST', `/promotor/visits/${t1.id}/reopen`, checkinForm(near(t1.client)))
  check('teste: atendimento reaberto', r.status === 200 && r.data.status === 'EM_ATENDIMENTO', r.data)
}
if (hourNow >= 1) {
  await setAutoLunch(hourNow)
  r = await call(tester, 'POST', `/promotor/visits/${t1.id}/checkout`, near(t1.client))
  const wdAuto = (await call(tester, 'GET', '/promotor/day')).data.workDay
  check(
    'depois do horário da regra, o check-out abre o almoço no horário do check-out',
    r.status === 200 && !!r.data.lunchStartedAt && r.data.lunchStartedAt === r.data.checkoutAt && wdAuto.lunchStartedAt === r.data.lunchStartedAt && !wdAuto.lunchEndedAt,
    { r: r.data, wdAuto },
  )
  const lunchPlace = await prisma.workDay.findUniqueOrThrow({ where: { id: wdAuto.id }, select: { lunchLat: true } })
  check('almoço automático guarda o local do check-out', lunchPlace.lunchLat === near(t1.client).latitude, lunchPlace)
  r = await call(tester, 'POST', '/promotor/lunch/start', near(t1.client))
  check('almoço automático é o almoço do dia', r.status === 409 && r.data.code === 'ALMOCO_JA_FEITO', r.data)
} else {
  r = await call(tester, 'POST', `/promotor/visits/${t1.id}/checkout`, near(t1.client))
  check('teste: primeiro atendimento encerrado', r.status === 200, r.data)
  r = await call(tester, 'POST', '/promotor/lunch/start', near(t1.client))
  check('teste: almoço aberto', r.status === 200, r.data)
}
await call(admin, 'POST', '/admin/settings/overrides/clear', { promotorIds: [testId] })

// Almoço passando de 2h: o servidor confere a cada minuto; aqui simula o relógio 2h01 depois
await checkLunchAlerts(new Date(Date.now() + 119 * 60_000))
let alerts = (await call(supervisor, 'GET', '/supervisor/alerts')).data as any[]
check('sem alerta antes de 2h de almoço', !alerts.some((a) => a.promotor.id === testId), alerts)
await checkLunchAlerts(new Date(Date.now() + 121 * 60_000))
alerts = (await call(supervisor, 'GET', '/supervisor/alerts')).data as any[]
const lunchAlert = alerts.find((a) => a.promotor.id === testId && a.type === 'ALMOCO_LONGO')
check('supervisor alertado depois de 2h de almoço', !!lunchAlert && !lunchAlert.resolvedAt, alerts)
check('resumo do supervisor conta o alerta', (await call(supervisor, 'GET', '/supervisor/summary')).data.openAlerts >= 1)
check('alerta aparece no painel (Hoje)', (await call(admin, 'GET', '/admin/dashboard')).data.alerts.some((a: any) => a.id === lunchAlert?.id))
r = await call(supervisor, 'POST', `/supervisor/alerts/${lunchAlert.id}/ack`, {})
check('supervisor marcou ciente', r.status === 200 && !!r.data.acknowledgedAt && r.data.acknowledgedBy, r.data)
const farAway = { latitude: t2.client.latitude + 0.05, longitude: t2.client.longitude }
r = await call(tester, 'POST', `/promotor/visits/${t2.id}/justify`, { reasonId, text: 'Loja fechada para inventário hoje à tarde.', ...farAway })
check('justificar longe das lojas no almoço recusado', r.status === 422 && r.data.code === 'FORA_DA_CERCA', r.data)
r = await call(tester, 'POST', `/promotor/visits/${t2.id}/justify`, { reasonId, text: 'Loja fechada para inventário hoje à tarde.' })
check('justificar no almoço sem GPS recusado', r.status === 422 && r.data.code === 'LOCALIZACAO_OBRIGATORIA', r.data)
r = await call(tester, 'POST', `/promotor/visits/${t2.id}/justify`, { reasonId, text: 'Loja fechada para inventário hoje à tarde.', ...near(t3.client) })
check('justificar na cerca do cliente seguinte aceito', r.status === 200 && r.data.status === 'JUSTIFICADA', r.data)
check('justificativa encerrou o almoço', !!(await call(tester, 'GET', '/promotor/day')).data.workDay.lunchEndedAt)
alerts = (await call(supervisor, 'GET', '/supervisor/alerts?state=todos')).data as any[]
check('alerta resolvido quando o promotor voltou', !!alerts.find((a) => a.id === lunchAlert.id)?.resolvedAt, alerts.find((a) => a.id === lunchAlert.id))
const testReport = (await call(admin, 'GET', `/admin/reports/visits?promotorId=${testId}&from=${today}&to=${today}`)).data
check('jornada marca almoço acima do limite', testReport.days[0]?.lunchOverdue === true, testReport.days[0])

console.log('Roteiro alterado durante o dia (só os pendentes mudam)')
// Hoje: t1 atendido, t2 justificado, t3 pendente
const [c1, c2, c3] = [t1.client.id, t2.client.id, t3.client.id]
const salvador = (await call(admin, 'GET', '/admin/clients?pageSize=200&located=true&state=BA&city=Salvador')).data.items as any[]
// Dois clientes do fim da lista (as seções seguintes escolhem do começo)
const [nA, nB] = salvador.filter((c) => !tDay.visits.some((v: any) => v.client.id === c.id)).slice(-2).map((c) => c.id as string)
const liveDay = async () => (await call(tester, 'GET', '/promotor/day')).data.visits as any[]
const ids = (list: { id: string }[] | undefined) => list?.map((c) => c.id).join()
const statusOf = (list: any[], clientId: string) => list.find((v) => v.client.id === clientId)?.status
const order = (list: any[]) => list.map((v) => v.client.id).join()
r = await call(admin, 'PUT', `/admin/routes/${testId}/${weekday}`, { clientIds: [c1, nA, c3, nB] })
check(
  'incluir e retirar no meio do dia: entram os novos, o já justificado fica',
  r.status === 200 && ids(r.data.today?.added) === [nA, nB].join() && r.data.today.removed.length === 0 && ids(r.data.today.kept) === c2,
  r.data,
)
let live = await liveDay()
check(
  'novos entram no lugar do roteiro; status de quem já foi atendido não muda',
  order(live) === [c1, nA, c2, c3, nB].join() && statusOf(live, c1) === 'CONCLUIDA' && statusOf(live, c2) === 'JUSTIFICADA' && statusOf(live, nA) === 'PENDENTE',
  live.map((v) => [v.client.name, v.status, v.position]),
)
const nAVisit = live.find((v) => v.client.id === nA)
const nARequest = (
  await call(tester, 'POST', '/promotor/requests', { type: 'CHECKIN_FORA_CERCA', visitId: nAVisit.id, reason: 'GPS impreciso', latitude: far.latitude, longitude: far.longitude })
).data
check('pedido manual da cerca guarda a distância até o cliente', nARequest?.status === 'PENDENTE' && nARequest.payload?.distance > 0, nARequest)
r = await call(admin, 'PUT', `/admin/routes/${testId}/${weekday}`, { clientIds: [nB, c3, c1] })
check('pendente retirado e ordem trocada', r.status === 200 && ids(r.data.today?.removed) === nA && r.data.today.reordered === true, r.data)
live = await liveDay()
check(
  'pendentes seguem a ordem nova; atendidos ficam onde estavam',
  order(live) === [c1, c2, nB, c3].join() && statusOf(live, c1) === 'CONCLUIDA' && statusOf(live, c2) === 'JUSTIFICADA',
  live.map((v) => [v.client.name, v.status, v.position]),
)
r = await call(tester, 'GET', `/promotor/visits/${nAVisit.id}`)
check('cliente retirado avisa o promotor', r.status === 404 && r.data.error.includes('não está mais no seu roteiro'), r.data)
const nARequestNow = ((await call(tester, 'GET', '/promotor/requests')).data as any[]).find((x) => x.id === nARequest.id)
check('pedido do cliente retirado cancelado', nARequestNow?.status === 'CANCELADA', nARequestNow)
r = await call(admin, 'PUT', `/admin/routes/${testId}/${weekday}`, { items: [{ clientId: nB, modules: ['ESTOQUE'] }, { clientId: c3 }, { clientId: c1, modules: ['ESTOQUE'] }] })
live = await liveDay()
check(
  'estrutura nova vale só para os pendentes',
  ids(r.data.today?.changed) === nB && live.find((v) => v.client.id === nB)?.modules.join() === 'ESTOQUE' && live.find((v) => v.client.id === c1)?.modules.join() !== 'ESTOQUE',
  r.data,
)
r = await call(supervisor, 'POST', `/supervisor/promotores/${testId}/scheduled-visits`, { clientId: nA, date: today })
const pontualA = r.data
r = await call(admin, 'PUT', `/admin/routes/${testId}/${weekday}`, { clientIds: [nB, c3, c1, nA] })
const asRoute = (await liveDay()).find((v) => v.client.id === nA)
check('pontual pendente que entra no roteiro vira visita do roteiro', asRoute?.id === pontualA.visit?.id && asRoute.origin === 'ROTEIRO', asRoute)
r = await call(admin, 'PUT', `/admin/routes/${testId}/${weekday}`, { clientIds: [nB, c3, c1] })
live = await liveDay()
const backToPontual = live.find((v) => v.client.id === nA)
check(
  'e volta a ser pontual, no fim da lista, quando sai do roteiro',
  backToPontual?.origin === 'PONTUAL' && backToPontual.position === Math.max(...live.map((v) => v.position)) && r.data.today.kept.some((c: any) => c.id === nA),
  backToPontual,
)
await call(supervisor, 'DELETE', `/supervisor/scheduled-visits/${pontualA.id}`)

console.log('Cliente tirado do roteiro só numa data (hoje)')
// Roteiro de hoje: nB e c3 pendentes, c1 atendido
r = await call(admin, 'POST', `/admin/routes/${testId}/skips`, { clientId: c3, date: today })
const skipC3 = r.data.skip
check('tirar só hoje um pendente: sai do dia', r.status === 200 && skipC3?.date === today && ids(r.data.today?.removed) === c3, r.data)
live = await liveDay()
check('cliente tirado hoje some do app do promotor', !live.some((v) => v.client.id === c3), live.map((v) => v.client.name))
r = await call(admin, 'POST', `/admin/routes/${testId}/skips`, { clientId: c3, date: today })
check('tirar de novo na mesma data recusado', r.status === 409 && r.data.code === 'JA_RETIRADO', r.data)
r = await call(admin, 'POST', `/admin/routes/${testId}/skips`, { clientId: c1, date: today })
check('tirar hoje quem já foi atendido recusado', r.status === 409 && r.data.code === 'CLIENTE_JA_ATENDIDO', r.data)
r = await call(admin, 'POST', `/admin/routes/${testId}/skips`, { clientId: nA, date: today })
check('tirar quem não está no roteiro na data recusado', r.status === 400 && r.data.code === 'CLIENTE_FORA_DO_ROTEIRO', r.data)
r = await call(admin, 'POST', `/admin/routes/${testId}/skips`, { clientId: c3, date: addDays(today, -1) })
check('tirar numa data passada recusado', r.status === 400, r.data)
const routeSkips = (await call(admin, 'GET', `/admin/routes/${testId}`)).data.skips as any[]
check('datas puladas devolvidas ao painel (só a que valeu)', ids(routeSkips) === skipC3?.id && routeSkips[0].clientId === c3, routeSkips)
r = await call(admin, 'DELETE', `/admin/routes/${testId}/skips/${skipC3?.id}`)
check('desfazer devolve o cliente ao dia', r.status === 200 && ids(r.data.today?.added) === c3, r.data)
live = await liveDay()
check('cliente volta pendente, depois de quem vem antes no roteiro', order(live).includes([nB, c3].join()) && statusOf(live, c3) === 'PENDENTE', live.map((v) => [v.client.name, v.status]))

console.log('Roteiro com frequência (quinzenal, mensal e personalizado)')
// Datas fixas no futuro (a quinta 07/01/2027 como primeira visita), para o teste não depender do dia em que roda
const d1 = '2027-01-07'
const w1 = 4
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()
const allClients = (await call(admin, 'GET', '/admin/clients?pageSize=200&located=true&state=BA&city=Salvador')).data.items as any[]
const [fa, fb, fc, fd] = allClients
// Só a quinta no roteiro do promotor de teste (do dia de hoje dele saem os pendentes; os atendidos ficam)
await call(admin, 'PUT', `/admin/routes/${testId}`, { days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, clientIds: [] })) })
r = await call(admin, 'PUT', `/admin/routes/${testId}`, { days: [{ weekday: w1, items: [{ clientId: fa.id, frequency: { type: 'QUINZENAL' } }] }] })
check('quinzenal sem primeira visita recusado', r.status === 400 && r.data.code === 'FREQUENCIA_INVALIDA', r.data)
r = await call(admin, 'PUT', `/admin/routes/${testId}`, { days: [{ weekday: w1, items: [{ clientId: fa.id, frequency: { type: 'MENSAL', startDate: addDays(d1, 1) } }] }] })
check('primeira visita fora do dia da semana recusada', r.status === 400 && r.data.code === 'FREQUENCIA_INVALIDA', r.data)
r = await call(admin, 'PUT', `/admin/routes/${testId}`, { days: [{ weekday: w1, items: [{ clientId: fa.id, frequency: { type: 'DIAS', interval: 1, startDate: d1 } }] }] })
check('de 1 em 1 dia recusado', r.status === 400 && r.data.code === 'FREQUENCIA_INVALIDA', r.data)
r = await call(admin, 'PUT', `/admin/routes/${testId}`, {
  days: [
    {
      weekday: w1,
      items: [
        { clientId: fa.id },
        { clientId: fb.id, frequency: { type: 'QUINZENAL', startDate: addDays(d1, 7) } },
        { clientId: fc.id, frequency: { type: 'DIAS', interval: 3, startDate: d1 } },
        { clientId: fd.id, frequency: { type: 'SEMANAS', interval: 2, startDate: d1 } },
      ],
    },
  ],
})
check('roteiro com frequências salvo', r.status === 200, r.data)
const freqRoute = (await call(admin, 'GET', `/admin/routes/${testId}`)).data.weekdays[w1].clients as any[]
check(
  'frequências devolvidas ao painel',
  freqRoute.map((c) => c.frequency.type).join() === 'SEMANAL,QUINZENAL,DIAS,SEMANAS' && freqRoute[1].frequency.startDate === addDays(d1, 7) && freqRoute[2].frequency.interval === 3,
  freqRoute.map((c) => c.frequency),
)
/** Gera um dia futuro pelo serviço e apaga em seguida (para não congelar o roteiro real daquele dia). */
async function generatedDay(date: string) {
  const wd = await ensureWorkDay(testId, date)
  const list = await prisma.visit.findMany({ where: { workDayId: wd.id }, orderBy: { position: 'asc' }, select: { clientId: true, origin: true } })
  await prisma.workDay.delete({ where: { id: wd.id } })
  return list
}
const clientIds = (list: { clientId: string }[]) => list.map((v) => v.clientId).join()
check('1ª semana: semanal, de 3 em 3 dias e pulando 2 semanas', clientIds(await generatedDay(d1)) === [fa.id, fc.id, fd.id].join())
check('de 3 em 3 dias cai em outro dia da semana', clientIds(await generatedDay('2027-01-13')) === fc.id)
check('de 3 em 3 dias no domingo não gera visita', clientIds(await generatedDay('2027-01-10')) === '')
check('de 3 em 3 dias no domingo passa para a segunda', clientIds(await generatedDay('2027-01-11')) === fc.id)
check('a série continua contando do domingo (sábado 16, não quinta 14)', clientIds(await generatedDay('2027-01-16')) === fc.id)
check('2ª semana: semanal e quinzenal', clientIds(await generatedDay(addDays(d1, 7))) === [fa.id, fb.id].join())
check('4ª semana: todos coincidem', clientIds(await generatedDay(addDays(d1, 21))) === [fa.id, fb.id, fc.id, fd.id].join())
// Tirado só numa data: gravado direto, porque a API só aceita de hoje em diante (ela é testada na visita pontual, abaixo)
const skipDates = [d1, '2027-01-13'].map((date) => new Date(`${date}T00:00:00Z`))
await prisma.routeSkip.createMany({
  data: [
    { promotorId: testId, clientId: fa.id, date: skipDates[0]!, createdById: testId },
    { promotorId: testId, clientId: fc.id, date: skipDates[1]!, createdById: testId },
  ],
})
check('semanal tirado só numa data não entra nela', clientIds(await generatedDay(d1)) === [fc.id, fd.id].join())
check('e continua na semana seguinte', clientIds(await generatedDay(addDays(d1, 7))) === [fa.id, fb.id].join())
check('de X em X dias tirado no dia em que cai fora do dia da semana', clientIds(await generatedDay('2027-01-13')) === '')
await prisma.routeSkip.deleteMany({ where: { promotorId: testId, date: { in: skipDates } } })
// Inativo no ERP (loja que compra pelo CNPJ de outra da mesma rede) continua nos dias do promotor
await prisma.client.update({ where: { id: fd.id }, data: { active: false } })
check('cliente inativo no ERP continua entrando no dia do roteiro', clientIds(await generatedDay(d1)) === [fa.id, fc.id, fd.id].join())
await prisma.client.update({ where: { id: fd.id }, data: { active: true } })

console.log('Visita pontual incluída pelo supervisor')
const [pontualClient, pontualClient2] = allClients.filter((c) => !tDay.visits.some((v: any) => v.client.id === c.id) && ![fa.id, fb.id, fc.id, fd.id].includes(c.id))
r = await call(supervisor, 'POST', `/supervisor/promotores/${testId}/scheduled-visits`, { clientId: pontualClient.id, date: today, note: 'Conferir a ponta de gôndola nova' })
check('visita pontual incluída hoje', r.status === 200 && r.data.visit?.status === 'PENDENTE', r.data)
const todayPontual = r.data
r = await call(supervisor, 'POST', `/supervisor/promotores/${testId}/scheduled-visits`, { clientId: pontualClient.id, date: today })
check('cliente já incluído hoje recusado', r.status === 409 && r.data.code === 'CLIENTE_NO_ROTEIRO', r.data)
r = await call(supervisor, 'POST', `/supervisor/promotores/${testId}/scheduled-visits`, { clientId: t1.client.id, date: today })
check('cliente já atendido hoje recusado', r.status === 409 && r.data.code === 'CLIENTE_NO_ROTEIRO', r.data)
let nextThursday = addDays(today, 1)
while (weekdayOf(nextThursday) !== w1) nextThursday = addDays(nextThursday, 1)
r = await call(supervisor, 'POST', `/supervisor/promotores/${testId}/scheduled-visits`, { clientId: fa.id, date: nextThursday })
check('cliente que cai no roteiro fixo do dia futuro recusado', r.status === 409 && r.data.code === 'CLIENTE_NO_ROTEIRO', r.data)
r = await call(admin, 'POST', `/admin/routes/${testId}/skips`, { clientId: fa.id, date: nextThursday })
const faSkip = r.data.skip
check('tirar numa data futura grava sem mexer no dia de hoje', r.status === 200 && faSkip?.date === nextThursday && r.data.today === null, r.data)
check('na data tirada o cliente não entra no dia', !(await generatedDay(nextThursday)).some((v) => v.clientId === fa.id))
r = await call(supervisor, 'POST', `/supervisor/promotores/${testId}/scheduled-visits`, { clientId: fa.id, date: nextThursday })
check('na data tirada do roteiro, a visita pontual é aceita', r.status === 200, r.data)
if (r.status === 200) await call(supervisor, 'DELETE', `/supervisor/scheduled-visits/${r.data.id}`)
r = await call(supervisor, 'POST', `/supervisor/promotores/${testId}/scheduled-visits`, { clientId: pontualClient.id, date: addDays(today, -1) })
check('dia passado recusado', r.status === 400, r.data)
const tDayPontual = (await call(tester, 'GET', '/promotor/day')).data
const pv = tDayPontual.visits.find((v: any) => v.id === todayPontual.visit.id)
check(
  'promotor vê a pontual no fim da lista, fora da ordem, com o recado',
  pv?.origin === 'PONTUAL' && pv.position === Math.max(...tDayPontual.visits.map((v: any) => v.position)) && pv.scheduled?.note === 'Conferir a ponta de gôndola nova' && tDayPontual.nextVisitId !== pv.id,
  pv,
)
r = await call(tester, 'DELETE', `/promotor/visits/${pv.id}`)
check('promotor não remove a visita pontual', r.status === 403, r.data)
r = await call(tester, 'POST', `/promotor/visits/${pv.id}/checkin`, checkinForm(near(pv.client)))
check('visita pontual atendida fora da ordem do roteiro', r.status === 200 && r.data.status === 'EM_ATENDIMENTO', r.data)
r = await call(supervisor, 'DELETE', `/supervisor/scheduled-visits/${todayPontual.id}`)
check('visita pontual já iniciada não é removida', r.status === 409, r.data)
r = await call(supervisor, 'POST', `/supervisor/promotores/${testId}/scheduled-visits`, { clientId: pontualClient2.id, date: today })
r = await call(supervisor, 'DELETE', `/supervisor/scheduled-visits/${r.data.id}`)
check('visita pontual pendente removida pelo supervisor', r.status === 200 && !(await call(tester, 'GET', '/promotor/day')).data.visits.some((v: any) => v.client.id === pontualClient2.id), r.data)
const d2 = addDays(today, 2)
r = await call(supervisor, 'POST', `/supervisor/promotores/${testId}/scheduled-visits`, { clientId: pontualClient.id, date: d2, note: 'Reunião com o gerente' })
check('visita pontual agendada para depois de amanhã', r.status === 200 && r.data.visit === null, r.data)
const futurePontual = r.data
const supDay = (await call(supervisor, 'GET', `/supervisor/promotores/${testId}/day`)).data
check('supervisor vê as pontuais de hoje e as agendadas', [todayPontual.id, futurePontual.id].every((id) => supDay.scheduled.some((s: any) => s.id === id)), supDay.scheduled)
check('no dia agendado a pontual entra no roteiro', (await generatedDay(d2)).some((v) => v.clientId === pontualClient.id && v.origin === 'PONTUAL'))
r = await call(supervisor, 'DELETE', `/supervisor/scheduled-visits/${futurePontual.id}`)
check('agendamento futuro removido', r.status === 200, r.data)
await prisma.client.update({ where: { id: pontualClient.id }, data: { active: false } })
r = await call(supervisor, 'GET', `/supervisor/clients?promotorId=${testId}&search=${encodeURIComponent(pontualClient.name)}`)
check('busca da visita pontual mostra o cliente inativo no ERP', r.status === 200 && r.data.some((c: any) => c.id === pontualClient.id && c.active === false), r.data)
r = await call(supervisor, 'POST', `/supervisor/promotores/${testId}/scheduled-visits`, { clientId: pontualClient.id, date: d2 })
check('visita pontual de cliente inativo no ERP aceita', r.status === 200, r.data)
check('e entra no dia agendado', (await generatedDay(d2)).some((v) => v.clientId === pontualClient.id && v.origin === 'PONTUAL'))
if (r.status === 200) await call(supervisor, 'DELETE', `/supervisor/scheduled-visits/${r.data.id}`)
await prisma.client.update({ where: { id: pontualClient.id }, data: { active: true } })

console.log('Visita pontual incluída pelo admin (painel, Roteiros > Só em uma data)')
const d3 = addDays(today, 3)
r = await call(admin, 'POST', `/supervisor/promotores/${testId}/scheduled-visits`, {
  clientId: pontualClient2.id,
  date: d3,
  modules: ['ATIVIDADES'],
  activity: { title: 'Montar a ilha da campanha', requiresPhoto: true },
})
check('admin agenda visita pontual com atividade', r.status === 200 && r.data.createdBy?.id && r.data.activity?.title === 'Montar a ilha da campanha', r.data)
const adminPontual = r.data
r = await call(admin, 'POST', `/supervisor/promotores/${testId}/scheduled-visits`, { clientId: pontualClient2.id, date: addDays(today, 4), modules: ['ATIVIDADES'] })
check('só atividade extra sem atividade recusada', r.status === 400 && r.data.code === 'ATIVIDADE_OBRIGATORIA', r.data)
const adminRoute = (await call(admin, 'GET', `/admin/routes/${testId}`)).data
const listedPontual = adminRoute.scheduled?.find((s: any) => s.id === adminPontual.id)
check(
  'roteiro do painel devolve a visita pontual e o limite de dias',
  listedPontual?.date === d3 && listedPontual.client.id === pontualClient2.id && listedPontual.modules.join() === 'ATIVIDADES' && adminRoute.scheduleDaysAhead > 0,
  adminRoute.scheduled,
)
check('a visita pontual não entra no roteiro fixo', !adminRoute.weekdays.some((w: any) => w.clients.some((c: any) => c.id === pontualClient2.id)))
r = await call(admin, 'DELETE', `/supervisor/scheduled-visits/${adminPontual.id}`)
check('admin desfaz a visita pontual', r.status === 200 && !(await call(admin, 'GET', `/admin/routes/${testId}`)).data.scheduled.some((s: any) => s.id === adminPontual.id), r.data)
check('e a atividade dela some junto', !(await prisma.task.findFirst({ where: { scheduledVisitId: adminPontual.id } })))

console.log('Estrutura do atendimento (padrão, atividade extra, contagem de estoque)')
const [fe, ff, sc1, sc2] = allClients.filter((c) => ![fa.id, fb.id, fc.id, fd.id, pontualClient.id, pontualClient2.id].includes(c.id) && !tDay.visits.some((v: any) => v.client.id === c.id))
r = await call(admin, 'PUT', `/admin/routes/${testId}`, { days: [{ weekday: w1, items: [{ clientId: fe.id, modules: [] }] }] })
check('estrutura sem nenhuma etapa recusada', r.status === 400, r.data)
r = await call(admin, 'PUT', `/admin/routes/${testId}`, {
  days: [
    { weekday: 4, items: [{ clientId: fe.id, modules: ['ATIVIDADES'] }] },
    { weekday: 5, items: [{ clientId: fe.id, modules: ['ATIVIDADES'] }] },
    { weekday: 6, items: [{ clientId: ff.id, modules: ['ESTOQUE', 'ESTOQUE'] }] },
  ],
})
check('roteiro com estruturas salvo', r.status === 200, r.data)
const structRouteData = (await call(admin, 'GET', `/admin/routes/${testId}`)).data
const structRoute = structRouteData.weekdays
check('quem sai do roteiro inteiro perde as datas puladas', !structRouteData.skips.some((s: any) => s.id === faSkip?.id), structRouteData.skips)
check('estrutura devolvida ao painel', structRoute[4].clients[0].modules.join() === 'ATIVIDADES' && structRoute[6].clients[0].modules.join() === 'ESTOQUE', structRoute[6].clients[0])
check('só atividade extra, sem atividade: cliente não entra no dia', !(await generatedDay('2027-01-07')).some((v) => v.clientId === fe.id))
r = await call(admin, 'POST', '/admin/tasks', { title: 'Conferir placas de preço', clientId: fe.id, promotorId: testId, startDate: today, endDate: null, recurrence: 'SEMANAL', requiresPhoto: false })
check('atividade semanal sem data de fim criada', r.status === 200 && r.data.endDate === null && r.data.recurrence === 'SEMANAL', r.data)
const weeklyTask = r.data
check('com atividade por fazer, o cliente entra no dia', (await generatedDay('2027-01-07')).some((v) => v.clientId === fe.id && v.origin === 'ROTEIRO'))
// Atividade feita na quinta: não volta na sexta da mesma semana, volta na quinta seguinte
const thursday = await ensureWorkDay(testId, '2027-01-07')
const feVisit = await prisma.visit.findFirstOrThrow({ where: { workDayId: thursday.id, clientId: fe.id } })
await prisma.taskCompletion.create({ data: { taskId: weeklyTask.id, visitId: feVisit.id } })
check('semanal feita na quinta não volta na sexta', !(await generatedDay('2027-01-08')).some((v) => v.clientId === fe.id))
check('semanal volta na semana seguinte', (await generatedDay('2027-01-14')).some((v) => v.clientId === fe.id))
await prisma.workDay.delete({ where: { id: thursday.id } })
check('contagem de estoque gera a visita com a etapa', (await generatedDay('2027-01-09')).some((v) => v.clientId === ff.id))
await call(admin, 'PATCH', `/admin/tasks/${weeklyTask.id}`, { active: false })

r = await call(supervisor, 'POST', `/supervisor/promotores/${testId}/scheduled-visits`, { clientId: sc1.id, date: today, modules: ['ATIVIDADES'] })
check('pontual só com atividade, sem escrever a atividade, recusada', r.status === 400 && r.data.code === 'ATIVIDADE_OBRIGATORIA', r.data)
r = await call(supervisor, 'POST', `/supervisor/promotores/${testId}/scheduled-visits`, { clientId: sc1.id, date: today, modules: ['ESTOQUE'], activity: { title: 'Placa', requiresPhoto: false } })
check('atividade numa estrutura sem atividade extra recusada', r.status === 400, r.data)
r = await call(supervisor, 'POST', `/supervisor/promotores/${testId}/scheduled-visits`, {
  clientId: sc1.id,
  date: today,
  modules: ['ATIVIDADES'],
  activity: { title: 'Colocar placas de preço da campanha', requiresPhoto: false },
})
check('pontual com atividade escrita pelo supervisor', r.status === 200 && r.data.activity?.title === 'Colocar placas de preço da campanha' && r.data.modules.join() === 'ATIVIDADES', r.data)
const activityPontual = r.data
const actVisit = (await call(tester, 'GET', '/promotor/day')).data.visits.find((v: any) => v.id === activityPontual.visit.id)
check(
  'promotor vê a atividade na visita pontual',
  actVisit?.modules.join() === 'ATIVIDADES' && actVisit.tasks.some((t: any) => t.title === 'Colocar placas de preço da campanha' && t.required && t.recurrence === 'PONTUAL'),
  actVisit,
)
r = await call(supervisor, 'DELETE', `/supervisor/scheduled-visits/${activityPontual.id}`)
check('desfazer a pontual apaga a atividade dela', r.status === 200 && !(await call(admin, 'GET', '/admin/tasks')).data.some((t: any) => t.scheduledVisitId === activityPontual.id), r.data)

// Visita só de contagem de estoque: fachada, confirmação e check-out
await call(supervisor, 'POST', '/supervisor/permissions', { promotorId: testId, type: 'DISPENSA_FOTOS', visitId: pv.id, note: 'teste' })
r = await call(tester, 'POST', `/promotor/visits/${pv.id}/checkout`, near(pv.client))
check('teste: pontual anterior encerrada', r.status === 200, r.data)
r = await call(supervisor, 'POST', `/supervisor/promotores/${testId}/scheduled-visits`, { clientId: sc2.id, date: today, modules: ['ESTOQUE'] })
const stockVisitId = r.data.visit.id
const stockClient = (await call(tester, 'GET', '/promotor/day')).data.visits.find((v: any) => v.id === stockVisitId).client
r = await call(tester, 'POST', `/promotor/visits/${stockVisitId}/checkin`, checkinForm(near(stockClient)))
check('contagem: atendimento aberto com a fachada', r.status === 200 && r.data.progress.missing.join() === 'ESTOQUE' && r.data.tasks.length === 0, r.data.progress)
r = await call(tester, 'POST', `/promotor/visits/${stockVisitId}/photos`, photoForm({ type: 'ANTES', latitude: String(stockClient.latitude), longitude: String(stockClient.longitude) }))
check('contagem: sem etapa de fotos de antes', r.status === 422 && r.data.code === 'ETAPA_INEXISTENTE', r.data)
r = await call(tester, 'POST', `/promotor/visits/${stockVisitId}/checkout`, near(stockClient))
check('contagem: check-out exige a confirmação', r.status === 422 && r.data.code === 'SEQUENCIA_INCOMPLETA' && r.data.details.missing.join() === 'ESTOQUE', r.data)
r = await call(tester, 'POST', `/promotor/visits/${stockVisitId}/stock-count/confirm`, {})
check('contagem confirmada', r.status === 200 && r.data.progress.stockConfirmed === true && !!r.data.stockConfirmedAt, r.data.progress)
r = await call(tester, 'POST', `/promotor/visits/${stockVisitId}/checkout`, near(stockClient))
check('contagem: check-out depois de confirmar', r.status === 200 && r.data.status === 'CONCLUIDA', r.data)
const stockRow = (await call(admin, 'GET', `/admin/reports/visits?promotorId=${testId}&from=${today}&to=${today}`)).data.rows.find((x: any) => x.id === stockVisitId)
check('relatório mostra a estrutura e a confirmação', stockRow?.modules.join() === 'ESTOQUE' && !!stockRow.stockConfirmedAt, stockRow)
await call(admin, 'PUT', `/admin/routes/${testId}`, { days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, clientIds: [] })) })

console.log('Rastreamento e mapa')
r = await call(promotor, 'POST', '/tracking/pings', { pings: [{ ...loc1, recordedAt: new Date().toISOString(), battery: 0.8 }] })
check('ping recebido', r.status === 200 && r.data.received === 1, r.data)
r = await call(admin, 'GET', '/admin/map')
check('mapa com promotores e clientes', r.status === 200 && r.data.promotores.length >= 3 && r.data.visits.length > 0, r.data)

console.log('Auditoria vendedor e supervisor')
r = await call(vendedor, 'GET', '/audit/photos?status=pendentes')
check('vendedor lista fotos pendentes', r.status === 200, r.data)
const photo = r.data.items[0]
if (photo) {
  r = await call(vendedor, 'POST', `/audit/photos/${photo.id}`, { status: 'REPROVADA' })
  check('reprovação sem justificativa recusada', r.status === 400, r.data)
  r = await call(vendedor, 'POST', `/audit/photos/${photo.id}`, { status: 'REPROVADA', justification: 'Foto escura demais' })
  check('vendedor reprovou', r.status === 200 && r.data.myAudit.status === 'REPROVADA', r.data)
}
r = await call(supervisor, 'GET', '/supervisor/vendor-audits?state=pendentes')
check('supervisor lista auditorias para conferir', r.status === 200 && r.data.items.length > 0, r.data)
r = await call(supervisor, 'POST', `/supervisor/vendor-audits/${r.data.items[0].id}/review`, { verdict: 'INCORRETA', comment: 'A foto está boa, deveria aprovar.' })
check('supervisor marcou auditoria incorreta', r.status === 200 && r.data.review.verdict === 'INCORRETA', r.data)

console.log('Painel: produtos, mix, relatórios, regras e PDF')
r = await call(admin, 'GET', '/admin/products')
check('catálogo de produtos (ainda sem os do ERP)', r.status === 200 && r.data.items.length > 0 && r.data.erpActive === false, r.data)
const p001 = (await call(admin, 'GET', '/admin/products?search=P001')).data.items[0]
r = await call(admin, 'PUT', `/admin/clients/${first.client.id}/mix`, { productIds: [p001.id] })
check('mix editado à mão em cliente fora do ERP', r.status === 200 && r.data.count === 1, r.data)
r = await call(admin, 'GET', `/admin/clients/${first.client.id}/mix`)
check('mix do cliente fora do ERP trocado', r.status === 200 && r.data.length === 1 && r.data[0].code === 'P001', r.data)
r = await call(admin, 'GET', '/admin/reports/visits')
check('relatório com resumo por promotor', r.status === 200 && r.data.summary.length >= 3, r.data.summary)
check('relatório mostra encerramento automático e rupturas', r.data.rows.some((x: any) => x.autoClosed) && r.data.rows.some((x: any) => x.ruptures.length > 0))
const firstOfDay = r.data.rows.filter((x: any) => x.checkinAt).sort((a: any, b: any) => a.checkinAt.localeCompare(b.checkinAt))[0]
check('primeiro cliente do dia sem deslocamento', firstOfDay.travelMin === null, firstOfDay)
const myDay = r.data.days.find((d: any) => d.promotor.id === promotorId && d.date === today)
check('jornada com ponto de início, almoço e horas trabalhadas', !!myDay?.workStart && !!myDay?.workEnd && myDay?.lunchMin != null && myDay?.workedMin != null, myDay)
check('deslocamento depois do almoço marcado', r.data.rows.some((x: any) => x.promotor.id === promotorId && x.date === today && x.afterLunch), null)

console.log('Km percorrido (GPS)')
// O seed encerra os dias anteriores direto no banco e o promotor 1 encerrou o de hoje acima. A rodada, com o relógio
// 10 min à frente por causa da folga depois do encerramento, calcula todos (sem OSRM_URL, com os pontos em linha reta).
await computePendingGpsKm(new Date(Date.now() + 10 * 60_000))
r = await call(admin, 'GET', `/admin/reports/visits?from=${addDays(today, -3)}&to=${today}`)
const gpsToday = r.data.days.find((d: any) => d.promotor.id === promotorId && d.date === today)
check('jornada encerrada ganha o km percorrido (GPS)', !!gpsToday && !gpsToday.gpsPending && gpsToday.gpsKm != null && r.data.gpsKmSource != null, gpsToday)
// Trecho sem almoço no meio (o almoço não conta no km) e com tempo para a parada simulada mais abaixo
const gpsRow = r.data.rows.find((x: any) => x.date < today && x.gpsCoverage === 'completo' && x.travelKm > 0.5 && !x.afterLunch && x.travelMin >= 10)
// A volta do almoço foi esta abertura (no seed, o caminho até aqui foi feito durante o almoço)
const backFromLunch = (x: any) => r.data.days.some((d: any) => d.promotor.id === x.promotor.id && d.date === x.date && d.lunchEnd === x.checkinAt)
const lunchRow = r.data.rows.find((x: any) => x.date < today && x.afterLunch && x.travelKm > 0.5 && x.gpsKm != null && backFromLunch(x))
check('trecho com almoço no meio: o almoço não conta no km percorrido', !!lunchRow && lunchRow.gpsKm < 0.1, lunchRow)
check('trecho com rastro completo, perto do km pela rota', !!gpsRow && gpsRow.gpsKm > 0 && gpsRow.gpsKm < gpsRow.travelKm * 2 + 0.5, gpsRow)
if (gpsRow) {
  const gpsDay = await prisma.workDay.findFirstOrThrow({ where: { visits: { some: { id: gpsRow.id } } }, include: { visits: { include: { sessions: true } } } })
  const gpsLeg = travelLegs(gpsDay.visits.flatMap((v) => v.sessions)).find((l) => l.to.visitId === gpsRow.id)!
  const recalc = async () => {
    await prisma.visitSession.updateMany({ where: { visit: { workDayId: gpsDay.id } }, data: { gpsMeters: null, gpsEstimatedMeters: null } })
    await prisma.workDay.update({ where: { id: gpsDay.id }, data: { gpsKmAt: null, gpsKmMode: null } })
    await computeDayGpsKm(gpsDay.id)
    return (await call(admin, 'GET', `/admin/reports/visits?from=${gpsRow.date}&to=${gpsRow.date}`)).data.rows.find((x: any) => x.id === gpsRow.id)
  }
  // Pontos ruins no meio do trecho, a ~20 km dali: GPS falso, posição imprecisa e um salto que vai e volta
  const far = { latitude: gpsLeg.to.checkinLat! + 0.18, longitude: gpsLeg.to.checkinLng! }
  const before = (seconds: number) => new Date(gpsLeg.to.checkinAt.getTime() - seconds * 1000)
  await prisma.locationPing.createMany({
    data: [
      { promotorId: gpsDay.promotorId, ...far, accuracy: 8, mocked: true, recordedAt: before(150) },
      { promotorId: gpsDay.promotorId, ...far, accuracy: 900, recordedAt: before(120) },
      { promotorId: gpsDay.promotorId, ...far, accuracy: 8, recordedAt: before(90) },
    ],
  })
  const dirty = await recalc()
  check('GPS falso, posição imprecisa e salto não mudam o km percorrido', Math.abs(dirty?.gpsKm - gpsRow.gpsKm) < 0.05, { antes: gpsRow.gpsKm, depois: dirty?.gpsKm })
  // Nenhum ponto no trecho (celular desligado ou sem sinal): o trecho é a rota estimada e fica marcado
  await prisma.locationPing.deleteMany({ where: { promotorId: gpsDay.promotorId, recordedAt: { gt: gpsLeg.start, lt: gpsLeg.to.checkinAt } } })
  const empty = await recalc()
  check('trecho sem pontos de GPS fica "estimado", com o km da rota', empty?.gpsCoverage === 'estimado' && Math.abs(empty.gpsKm - empty.travelKm) < 0.5, empty)

  // Rastro simulado: 6 min parado na loja depois do check-out, com o GPS pulando ~110 m para um lado e para o outro a
  // cada 30 s (comum dentro de prédio), e depois o caminho em linha reta até o próximo cliente. Sem OSRM, o km é o da reta.
  const exit = { latitude: gpsLeg.from.checkoutLat ?? gpsLeg.from.checkinLat!, longitude: gpsLeg.from.checkoutLng ?? gpsLeg.from.checkinLng! }
  const arrival = { latitude: gpsLeg.to.checkinLat!, longitude: gpsLeg.to.checkinLng! }
  const straightM = distanceMeters(exit.latitude, exit.longitude, arrival.latitude, arrival.longitude)
  const leaveAt = gpsLeg.start.getTime() + 6.5 * 60_000
  const arriveAt = gpsLeg.to.checkinAt.getTime()
  const simulated = []
  for (let t = gpsLeg.start.getTime() + 30_000, n = 0; t < leaveAt; t += 30_000, n++) simulated.push({ ...exit, latitude: exit.latitude + (n % 2 ? 0.001 : -0.001), at: t })
  for (let t = leaveAt; t < arriveAt; t += 30_000) {
    const k = (t - leaveAt) / (arriveAt - leaveAt)
    simulated.push({ latitude: exit.latitude + (arrival.latitude - exit.latitude) * k, longitude: exit.longitude + (arrival.longitude - exit.longitude) * k, at: t })
  }
  await prisma.locationPing.createMany({
    data: simulated.map((p) => ({ promotorId: gpsDay.promotorId, latitude: p.latitude, longitude: p.longitude, accuracy: 10, recordedAt: new Date(p.at) })),
  })
  const legMeters = async () => {
    await recalc()
    return (await prisma.visitSession.findUniqueOrThrow({ where: { id: gpsLeg.to.id } })).gpsMeters!
  }
  const stayed = await legMeters()
  check('GPS pulando com o promotor parado na loja não vira km', Math.abs(stayed - straightM) < 5, { metros: stayed, reta: straightM })

  // Tela de quilometragem: o trajeto do dia traz o caminho que entrou na conta (sem o rabisco da loja) e os pontos brutos
  r = await call(admin, 'GET', `/admin/km/day?promotorId=${gpsDay.promotorId}&date=${gpsRow.date}`)
  const kmLeg = r.data.legs?.find((l: any) => l.id === gpsLeg.to.id)
  const driftKept = kmLeg?.runs.flat().some(([la, lo]: [number, number]) => Math.abs(lo - exit.longitude) < 1e-9 && Math.abs(Math.abs(la - exit.latitude) - 0.001) < 1e-9)
  check(
    'quilometragem: trajeto do dia com o km gravado, sem os pulos da loja, e os pontos brutos',
    r.status === 200 && !!kmLeg && kmLeg.runs.length > 0 && driftKept === false && Math.abs(kmLeg.gpsKm * 1000 - stayed) < 1 && r.data.pings.length >= simulated.length,
    { status: r.status, trecho: kmLeg && { runs: kmLeg.runs.length, gpsKm: kmLeg.gpsKm }, pulosNoTrajeto: driftKept },
  )
  r = await call(admin, 'GET', `/admin/km/day?promotorId=${gpsDay.promotorId}&date=2020-01-01`)
  check('quilometragem: dia sem jornada responde 404', r.status === 404, r.data)

  // A mesma quilometragem no app do supervisor: só a equipe dele, os mesmos números do painel, sem os pontos brutos
  r = await call(supervisor, 'GET', `/supervisor/km/day?promotorId=${gpsDay.promotorId}&date=${gpsRow.date}`)
  const appLeg = r.data.legs?.find((l: any) => l.id === gpsLeg.to.id)
  check(
    'app do supervisor: trajeto do dia com o km de cada trecho, sem os pontos brutos',
    r.status === 200 && appLeg?.gpsKm === kmLeg?.gpsKm && appLeg?.runs.length === kmLeg?.runs.length && !('pings' in r.data) && r.data.fakePings === 0,
    { status: r.status, trecho: appLeg && { gpsKm: appLeg.gpsKm }, painel: kmLeg?.gpsKm, fakePings: r.data.fakePings },
  )
  check('app do supervisor: trajeto de promotor de outra equipe não abre', (await call(supervisor2, 'GET', `/supervisor/km/day?promotorId=${gpsDay.promotorId}&date=${gpsRow.date}`)).status === 404)
  const panelDay = (await call(admin, 'GET', `/admin/reports/visits?from=${gpsRow.date}&to=${gpsRow.date}&promotorId=${gpsDay.promotorId}`)).data.days[0]
  r = await call(supervisor, 'GET', `/supervisor/km?from=${gpsRow.date}&to=${gpsRow.date}`)
  const appDay = r.data.days?.find((d: any) => d.promotor.id === gpsDay.promotorId)
  check(
    'app do supervisor: km do dia igual ao do relatório do painel',
    r.status === 200 &&
      !!appDay &&
      appDay.totalKm === panelDay.totalKm &&
      appDay.routeKm === panelDay.travelKm &&
      appDay.gpsKm === panelDay.gpsKm &&
      appDay.homeKm === panelDay.homeKm &&
      appDay.legs > 0 &&
      appDay.routeKm != null,
    { app: appDay, painel: panelDay && { totalKm: panelDay.totalKm, travelKm: panelDay.travelKm, gpsKm: panelDay.gpsKm, homeKm: panelDay.homeKm } },
  )
  check('app do supervisor: quilometragem sem promotores de outra equipe', (await call(supervisor2, 'GET', `/supervisor/km?from=${gpsRow.date}&to=${gpsRow.date}`)).data.days?.length === 0)
  check('app do supervisor: quilometragem de até 31 dias', (await call(supervisor, 'GET', `/supervisor/km?from=${addDays(today, -31)}&to=${today}`)).status === 400)
  check('promotor não abre a quilometragem do supervisor', (await call(promotor, 'GET', '/supervisor/km')).status === 403)

  // Almoço aberto logo depois do check-out e terminado por uma justificativa antes de sair: só conta o caminho depois
  const lunchSaved = await prisma.workDay.findUniqueOrThrow({ where: { id: gpsDay.id }, select: { lunchStartedAt: true, lunchEndedAt: true, lunchLat: true, lunchLng: true } })
  await prisma.workDay.update({
    where: { id: gpsDay.id },
    data: { lunchStartedAt: new Date(gpsLeg.start.getTime() + 15_000), lunchEndedAt: new Date(leaveAt - 1000), lunchLat: exit.latitude, lunchLng: exit.longitude },
  })
  const afterJustified = await legMeters()
  check('almoço terminado por justificativa: conta só o caminho depois dele', Math.abs(afterJustified - straightM) < 5, { metros: afterJustified, reta: straightM })
  // A volta normal do almoço é a abertura do próximo cliente: o trecho inteiro depois do início do almoço não conta
  await prisma.workDay.update({ where: { id: gpsDay.id }, data: { lunchEndedAt: gpsLeg.to.checkinAt } })
  const wholeLunch = await legMeters()
  check('almoço até a abertura do próximo cliente: o trecho fica com 0 km', wholeLunch < 1, { metros: wholeLunch })
  await prisma.workDay.update({ where: { id: gpsDay.id }, data: lunchSaved })

  // Saída por coisa pessoal no meio do trecho (~5,5 km para o lado e de volta ao caminho): o GPS registra o desvio, mas
  // o km do dia é o caminho mais curto entre os clientes
  const dayReport = async () => (await call(admin, 'GET', `/admin/reports/visits?from=${gpsRow.date}&to=${gpsRow.date}&promotorId=${gpsDay.promotorId}`)).data
  await legMeters()
  const beforeDetour = await dayReport()
  await prisma.locationPing.deleteMany({ where: { promotorId: gpsDay.promotorId, recordedAt: { gt: gpsLeg.start, lt: gpsLeg.to.checkinAt } } })
  const errand = { latitude: exit.latitude + 0.05, longitude: exit.longitude }
  const lerp = (a: typeof exit, b: typeof exit, k: number) => ({ latitude: a.latitude + (b.latitude - a.latitude) * k, longitude: a.longitude + (b.longitude - a.longitude) * k })
  const detour = []
  for (let t = gpsLeg.start.getTime() + 30_000; t < arriveAt; t += 30_000) {
    const k = (t - gpsLeg.start.getTime()) / (arriveAt - gpsLeg.start.getTime())
    detour.push({ ...(k < 0.5 ? lerp(exit, errand, k * 2) : lerp(errand, arrival, (k - 0.5) * 2)), at: t })
  }
  await prisma.locationPing.createMany({
    data: detour.map((p) => ({ promotorId: gpsDay.promotorId, latitude: p.latitude, longitude: p.longitude, accuracy: 10, recordedAt: new Date(p.at) })),
  })
  const detoured = await legMeters()
  const afterDetour = await dayReport()
  const [dayBefore, dayAfter] = [beforeDetour.days[0], afterDetour.days[0]]
  const detourRow = afterDetour.rows.find((x: any) => x.id === gpsRow.id)
  check(
    'saída por coisa pessoal no meio do trecho: o GPS registra o desvio, o km do dia continua pela rota',
    detoured > straightM + 5000 &&
      detourRow?.gpsKm > detourRow.travelKm + 5 &&
      !!dayAfter &&
      dayAfter.totalKm === dayBefore?.totalKm &&
      Math.abs(dayAfter.totalKm - (dayAfter.travelKm + (dayAfter.homeKm ?? 0))) < 0.06 &&
      dayAfter.gpsKm > dayBefore.gpsKm + 5,
    { gpsMetros: detoured, reta: straightM, antes: dayBefore && { total: dayBefore.totalKm, gps: dayBefore.gpsKm }, depois: dayAfter && { total: dayAfter.totalKm, rota: dayAfter.travelKm, gps: dayAfter.gpsKm } },
  )
  await prisma.locationPing.deleteMany({ where: { promotorId: gpsDay.promotorId, recordedAt: { gt: gpsLeg.start, lt: gpsLeg.to.checkinAt } } })
  await legMeters()

  // Cliente sem localização cadastrada: o trecho vai pela posição do check-in, em vez de ficar sem km
  const legClient = await prisma.client.findFirstOrThrow({ where: { visits: { some: { id: gpsRow.id } } }, select: { id: true, latitude: true, longitude: true } })
  await prisma.client.update({ where: { id: legClient.id }, data: { latitude: null, longitude: null } })
  const unlocated = (await dayReport()).rows.find((x: any) => x.id === gpsRow.id)
  await prisma.client.update({ where: { id: legClient.id }, data: { latitude: legClient.latitude, longitude: legClient.longitude } })
  check('cliente sem localização: o km pela rota do trecho vai até o check-in', unlocated?.travelKm != null && Math.abs(unlocated.travelKm - gpsRow.travelKm) < 0.5, {
    semLocalizacao: unlocated?.travelKm,
    antes: gpsRow.travelKm,
  })
}
r = await call(admin, 'GET', '/admin/settings')
check('regras de envio no deslocamento no painel', r.data.values.trackingMovingSeconds === 30 && r.data.values.trackingMovingMeters === 200 && !!r.data.meta.trackingMovingMeters, r.data.values)
r = await call(promotor, 'GET', '/promotor/day')
check('app recebe as regras de envio no deslocamento', r.data.rules.trackingMovingSeconds === 30 && r.data.rules.trackingMovingMeters === 200, r.data.rules)
r = await call(admin, 'GET', '/admin/photos?status=pendentes')
check('fotos para aprovar ou reprovar no painel', r.status === 200 && r.data.items.length > 0 && r.data.items.every((p: any) => p.myAudit === null), r.data)
const panelPhoto = r.data.items[0]
r = await call(admin, 'POST', `/admin/photos/${panelPhoto.id}/audit`, { status: 'REPROVADA' })
check('painel: reprovação sem justificativa recusada', r.status === 400, r.data)
r = await call(admin, 'POST', `/admin/photos/${panelPhoto.id}/audit`, { status: 'REPROVADA', justification: 'Preço não aparece na foto' })
check('painel: foto reprovada com justificativa', r.status === 200 && r.data.myAudit?.status === 'REPROVADA' && r.data.myAudit.justification === 'Preço não aparece na foto', r.data)
r = await call(admin, 'POST', `/admin/photos/${panelPhoto.id}/audit`, { status: 'APROVADA' })
check('painel: aprovar depois limpa a justificativa', r.status === 200 && r.data.myAudit?.status === 'APROVADA' && r.data.myAudit.justification === null, r.data)
r = await call(admin, 'GET', '/admin/photos?status=pendentes&pageSize=200')
check('foto auditada sai das pendentes', r.status === 200 && !r.data.items.some((p: any) => p.id === panelPhoto.id), r.data.total)
r = await call(admin, 'GET', '/admin/photos?status=auditadas&pageSize=200')
check('foto auditada entra nas auditadas', r.status === 200 && r.data.items.some((p: any) => p.id === panelPhoto.id), r.data.total)
r = await call(admin, 'GET', `/audit/photos?status=auditadas&from=${panelPhoto.visit.date}&to=${panelPhoto.visit.date}&pageSize=200`)
check('decisão do painel é a mesma do app', r.status === 200 && r.data.items.find((p: any) => p.id === panelPhoto.id)?.myAudit?.status === 'APROVADA', r.data.total)
r = await call(supervisor, 'GET', '/admin/photos?status=pendentes')
const supPhoto = r.data.items[0]
r = await call(supervisor, 'POST', `/admin/photos/${supPhoto.id}/audit`, { status: 'APROVADA' })
check('supervisor aprova pelo painel', r.status === 200 && r.data.myAudit?.status === 'APROVADA', r.data)
const supAuditId = r.data.myAudit.id
r = await call(supervisor, 'GET', '/supervisor/vendor-audits?state=todas&pageSize=200')
check('auditoria do supervisor não entra na conferência', r.status === 200 && !r.data.items.some((a: any) => a.id === supAuditId), r.data.total)
r = await call(supervisor, 'POST', `/supervisor/vendor-audits/${supAuditId}/review`, { verdict: 'CORRETA' })
check('auditoria do supervisor não é conferida', r.status === 409, r.data)
r = await call(supervisor, 'GET', '/supervisor/vendor-audits?state=pendentes')
const toReview = r.data.items[0]
r = await call(supervisor, 'POST', `/supervisor/vendor-audits/${toReview.id}/review`, { verdict: 'INCORRETA', comment: 'ok' })
check('conferência incorreta sem justificativa recusada', r.status === 400, r.data)
r = await call(supervisor, 'POST', `/supervisor/vendor-audits/${toReview.id}/review`, { verdict: 'INCORRETA', comment: 'Deveria ter reprovado: gôndola vazia.' })
check('conferência incorreta com justificativa', r.status === 200 && r.data.review?.verdict === 'INCORRETA', r.data)
r = await call(supervisor, 'POST', `/supervisor/vendor-audits/${toReview.id}/review`, { verdict: 'CORRETA' })
check('conferência correta sem justificativa (limpa a explicação anterior)', r.status === 200 && r.data.review?.verdict === 'CORRETA' && r.data.review.comment === null, r.data)
r = await call(supervisor, 'GET', '/admin/dashboard')
check('painel inicial conta as fotos sem auditoria de quem entrou', r.status === 200 && typeof r.data.photosUnreviewed === 'number', r.data)
r = await call(admin, 'GET', '/admin/settings')
check('regra da nota das fotos saiu', r.status === 200 && !('photoScoreMax' in r.data.values) && !('photoScoreMax' in r.data.meta), r.data.values)
r = await call(admin, 'GET', '/admin/settings')
check('novas regras no painel', r.data.values.requireFacadePhotoOnCheckin === true && r.data.values.enforceVisitSequence === true && r.data.meta.autoCloseForgottenVisit)
r = await call(supervisor, 'PUT', '/admin/settings', { geofenceRadiusMeters: 999 })
check('supervisor não altera regras', r.status === 403, r.data)
const vend = (await call(admin, 'GET', '/admin/lookups')).data.vendedores.find((v: any) => v.name === 'Carlos Menezes')
r = await call(admin, 'GET', `/admin/audit-errors/pdf?vendedorId=${vend.id}`)
const pdf = Buffer.from(r.data as ArrayBuffer)
check('PDF gerado', r.status === 200 && pdf.subarray(0, 4).toString() === '%PDF', { status: r.status, size: pdf.length })

console.log('Cliente dispensado da cerca eletrônica')
const promotor1 = await login('promotor1')
const promotor1Id = (await call(promotor1, 'GET', '/auth/me')).data.id
const day1 = (await call(promotor1, 'GET', '/promotor/day')).data
const exemptVisit = day1.visits.find((v: any) => v.id === day1.nextVisitId) ?? day1.visits.find((v: any) => v.status === 'PENDENTE')
const exemptClient = exemptVisit.client
const exemptFar: Loc = { latitude: exemptClient.latitude + 0.05, longitude: exemptClient.longitude }
r = await call(promotor1, 'PATCH', `/admin/clients/${exemptClient.id}`, { geofenceExempt: true })
check('promotor não dispensa a cerca', r.status === 403, r.data)
r = await call(supervisor, 'PATCH', `/admin/clients/${exemptClient.id}`, { geofenceExempt: true })
check('supervisor dispensa a cerca do cliente (guarda quem e quando)', r.status === 200 && r.data.geofenceExempt === true && r.data.geofenceExemptBy === 'Renata Moura' && !!r.data.geofenceExemptAt, r.data)
r = await call(admin, 'GET', '/admin/clients?geofenceExempt=true')
check('filtro dos clientes sem cerca', r.status === 200 && r.data.items.some((c: any) => c.id === exemptClient.id && c.geofenceExemptBy === 'Renata Moura'), r.data.total)
r = await call(promotor1, 'POST', '/promotor/requests', { type: 'CHECKIN_FORA_CERCA', visitId: exemptVisit.id, reason: 'GPS ruim na loja', ...exemptFar })
check('liberação de cerca desnecessária recusada', r.status === 409, r.data)
r = await call(promotor1, 'POST', `/promotor/visits/${exemptVisit.id}/checkin`, checkinForm(exemptFar))
check(
  'check-in de longe no cliente sem cerca',
  r.status === 200 && r.data.status === 'EM_ATENDIMENTO' && r.data.checkinWithoutGeofence === true && r.data.client.geofenceExempt === true,
  r.data,
)
r = await call(admin, 'GET', `/admin/reports/visits?promotorId=${promotor1Id}&from=${today}&to=${today}`)
check(
  'relatório marca o check-in sem cerca',
  r.status === 200 && r.data.rows.some((x: any) => x.id === exemptVisit.id && x.checkinWithoutGeofence) && r.data.summary[0]?.checkinsWithoutGeofence >= 1,
  r.data.summary,
)
r = await call(admin, 'PATCH', `/admin/clients/${exemptClient.id}`, { geofenceExempt: false })
check('administrador volta a exigir a cerca', r.status === 200 && r.data.geofenceExempt === false && r.data.geofenceExemptBy === 'Administrador', r.data)
check(
  'cliente dispensado não gera pedido de liberação da cerca',
  !((await call(supervisor, 'GET', '/supervisor/requests')).data as any[]).some((x) => x.visit?.id === exemptVisit.id && x.type === 'CHECKIN_FORA_CERCA' && x.status === 'PENDENTE'),
)

console.log('Cerca eletrônica liberada no dia inteiro')
const dayFree = (await call(promotor1, 'GET', '/promotor/day')).data
const freeVisit = dayFree.visits.find((v: any) => v.id === dayFree.nextVisitId) ?? dayFree.visits.find((v: any) => v.status === 'PENDENTE')
r = await call(promotor1, 'POST', '/promotor/requests', { type: 'CHECKIN_FORA_CERCA', visitId: freeVisit.id, reason: 'Loja mudou de endereço' })
check('pedido de cerca de um cliente aguardando', r.status === 200 && r.data.status === 'PENDENTE', r.data)
const freeVisitRequestId = r.data.id
r = await call(supervisor, 'POST', '/supervisor/permissions', { promotorId: promotor1Id, type: 'CERCA_LIVRE_DIA', note: 'Clientes com endereço errado' })
check('supervisor liberou a cerca no dia inteiro', r.status === 200 && r.data.status === 'APROVADA', r.data)
r = await call(supervisor, 'POST', '/supervisor/permissions', { promotorId: promotor1Id, type: 'CERCA_LIVRE_DIA' })
check('liberação do dia repetida recusada', r.status === 409, r.data)
const freeRequestNow = ((await call(supervisor, 'GET', '/supervisor/requests')).data as any[]).find((x) => x.id === freeVisitRequestId)
check('pedido do cliente resolvido pela liberação do dia', freeRequestNow?.status === 'APROVADA', freeRequestNow)
r = await call(supervisor, 'GET', `/supervisor/promotores/${promotor1Id}/day`)
check('dia do promotor mostra a cerca liberada', r.status === 200 && r.data.workDay?.geofenceWaived === true, r.data.workDay)
const freeFar: Loc = { latitude: freeVisit.client.latitude + 0.05, longitude: freeVisit.client.longitude, accuracy: 10 }
r = await call(promotor1, 'POST', `/promotor/visits/${freeVisit.id}/checkin`, checkinForm(freeFar))
check('com o dia liberado, check-in longe abre sem travar o check-out', r.status === 200 && r.data.checkinOutsideGeofence === false && r.data.outsideGeofence === null, r.data)
const freePoint = await prisma.client.findUniqueOrThrow({ where: { id: freeVisit.client.id }, select: { latitude: true, longitude: true, locationSource: true } })
r = await call(promotor1, 'POST', `/promotor/visits/${freeVisit.id}/client-location`, freeFar)
check('com o dia liberado, o promotor atualiza a localização do cliente', r.status === 200 && !!r.data.clientLocationUpdatedAt, r.data)
await prisma.client.update({ where: { id: freeVisit.client.id }, data: freePoint })

console.log('Supervisor aprova a cerca e muda a localização do cliente para a posição do pedido')
// Reaproveita o login do promotor2 (o login tem limite de tentativas por minuto)
const movePromotor = promotor2
const moveDay = (await call(movePromotor, 'GET', '/promotor/day')).data
const moveVisit = moveDay.visits.find((v: any) => v.id === moveDay.nextVisitId) ?? moveDay.visits.find((v: any) => v.status === 'PENDENTE')
const movePoint = await prisma.client.findUniqueOrThrow({ where: { id: moveVisit.client.id }, select: { latitude: true, longitude: true, locationSource: true } })
const moveFar: Loc = { latitude: moveVisit.client.latitude + 0.01, longitude: moveVisit.client.longitude, accuracy: 10 }
r = await call(movePromotor, 'POST', `/promotor/visits/${moveVisit.id}/checkin`, checkinForm(moveFar))
check('check-in fora da cerca (promotor2)', r.status === 200 && r.data.checkinOutsideGeofence === true, r.data)
const moveRequest = ((await call(supervisor, 'GET', '/supervisor/requests')).data as any[]).find((x) => x.visit?.id === moveVisit.id && x.status === 'PENDENTE')
check('pedido traz a posição do promotor e a do cliente', moveRequest?.latitude === moveFar.latitude && moveRequest?.visit?.client?.latitude === movePoint.latitude, moveRequest)
r = await call(supervisor, 'POST', `/supervisor/requests/${moveRequest.id}/decide`, { approve: false, note: 'não', updateClientLocation: true })
check('negar com mudança de localização recusado', r.status === 400, r.data)
r = await call(supervisor, 'POST', `/supervisor/requests/${moveRequest.id}/decide`, { approve: true, updateClientLocation: true })
const movedByRequest = await prisma.client.findUniqueOrThrow({ where: { id: moveVisit.client.id } })
const moveVisitNow = await prisma.visit.findUniqueOrThrow({ where: { id: moveVisit.id } })
check(
  'supervisor aprovou e a localização do cliente virou a posição do pedido',
  r.status === 200 &&
    r.data.status === 'APROVADA' &&
    r.data.decisionNote?.includes('Localização do cliente atualizada') &&
    movedByRequest.latitude === moveFar.latitude &&
    movedByRequest.locationSource === 'PAINEL' &&
    moveVisitNow.geofenceWaived === true &&
    moveVisitNow.clientPreviousLat === movePoint.latitude,
  r.data,
)
await prisma.client.update({ where: { id: moveVisit.client.id }, data: movePoint })

console.log('Fotos recusadas e contestações')
// Os clientes do promotor3 são da carteira do vendedor2 no ERP (102): é ele quem audita as fotos deles
const vendedorP3 = await login('vendedor2')
const vendedorUserId = (await call(vendedorP3, 'GET', '/auth/me')).data.id
r = await call(admin, 'GET', `/admin/photos?promotorId=${promotorId}&status=todas&pageSize=200`)
// Fotos da carteira do vendedor2 no ERP (102: só elas ele audita) sem reprovação e sem conferência, para o teste começar do zero
const carteiraVendedor2 = new Set((await prisma.client.findMany({ where: { erpSellerId: 102 }, select: { id: true } })).map((c) => c.id))
const clean = (r.data.items as any[]).filter((p) => carteiraVendedor2.has(p.client.id) && p.audits.every((a: any) => a.status === 'APROVADA' && !a.review))
check('fotos para o teste de contestação', clean.length >= 4, clean.length)
const [photoA, photoB, photoV, photoOk] = clean
for (const p of [photoA, photoB]) await call(admin, 'POST', `/admin/photos/${p.id}/audit`, { status: 'REPROVADA', justification: 'Gôndola desorganizada' })
r = await call(vendedorP3, 'POST', `/audit/photos/${photoV.id}`, { status: 'REPROVADA', justification: 'Foto tirada muito de perto' })
check('vendedor reprova foto do promotor', r.status === 200 && r.data.myAudit.status === 'REPROVADA', r.data)
r = await call(promotor, 'GET', '/promotor/rejected')
const rejectedIds = new Set((r.data.items as any[]).map((p) => p.id))
check(
  'aba Recusadas mostra as reprovações com a justificativa',
  r.status === 200 &&
    [photoA.id, photoB.id, photoV.id].every((id) => rejectedIds.has(id)) &&
    r.data.items.find((p: any) => p.id === photoV.id)?.rejections.some((x: any) => x.justification === 'Foto tirada muito de perto' && x.auditor.role === 'VENDEDOR') &&
    r.data.remainingToday === 2 &&
    !rejectedIds.has(photoOk.id),
  { ids: [...rejectedIds].length, remaining: r.data.remainingToday },
)
r = await call(promotor, 'POST', `/promotor/photos/${photoA.id}/contest`, { reason: 'ok' })
check('contestação sem explicação recusada', r.status === 400, r.data)
r = await call(promotor, 'POST', `/promotor/photos/${photoOk.id}/contest`, { reason: 'Esta foto está ótima' })
check('foto não reprovada não é contestada', r.status === 409 && r.data.code === 'FOTO_NAO_REPROVADA', r.data)
r = await call(promotor2, 'POST', `/promotor/photos/${photoA.id}/contest`, { reason: 'Não é minha mas quero contestar' })
check('outro promotor não contesta a foto', r.status === 404, r.data)
r = await call(promotor, 'POST', `/promotor/photos/${photoA.id}/contest`, { reason: 'A gôndola estava arrumada, só a foto saiu torta' })
check('promotor contesta (1 de 2 hoje)', r.status === 200 && r.data.item.contest?.status === 'PENDENTE' && r.data.item.canContest === false && r.data.remainingToday === 1, r.data)
r = await call(promotor, 'POST', `/promotor/photos/${photoA.id}/contest`, { reason: 'De novo a mesma foto' })
check('mesma foto não é contestada duas vezes', r.status === 409 && r.data.code === 'JA_CONTESTADA', r.data)
r = await call(promotor, 'POST', `/promotor/photos/${photoV.id}/contest`, { reason: 'A foto mostra a gôndola inteira' })
check('promotor contesta (2 de 2 hoje)', r.status === 200 && r.data.remainingToday === 0, r.data)
r = await call(promotor, 'POST', `/promotor/photos/${photoB.id}/contest`, { reason: 'Terceira contestação do dia' })
check('terceira contestação no mesmo dia recusada', r.status === 409 && r.data.code === 'LIMITE_CONTESTACOES', r.data)

r = await call(supervisor, 'GET', '/supervisor/contests?state=pendentes')
const contestA = (r.data.items as any[]).find((c) => c.photo.id === photoA.id)
const contestV = (r.data.items as any[]).find((c) => c.photo.id === photoV.id)
check('supervisor vê as contestações da equipe', r.status === 200 && !!contestA && !!contestV && contestA.reason.startsWith('A gôndola'), r.data.total)
check('contador de contestações no app e no painel', (await call(supervisor, 'GET', '/supervisor/summary')).data.pendingContests >= 2 && (await call(supervisor, 'GET', '/admin/dashboard')).data.pendingContests >= 2)
r = await call(supervisor, 'POST', `/supervisor/contests/${contestA.id}/decide`, { decision: 'NEGADA' })
check('negar sem resposta recusado', r.status === 400, r.data)
r = await call(supervisor, 'POST', `/supervisor/contests/${contestA.id}/decide`, { decision: 'NEGADA', response: 'A foto não mostra os preços; tire de mais longe.' })
check('supervisor nega a contestação', r.status === 200 && r.data.status === 'NEGADA' && r.data.decidedBy?.name === 'Renata Moura', r.data)
r = await call(supervisor, 'POST', `/supervisor/contests/${contestA.id}/decide`, { decision: 'ACEITA' })
check('contestação decidida não muda', r.status === 409 && r.data.code === 'CONTESTACAO_DECIDIDA', r.data)
r = await call(supervisor, 'POST', `/supervisor/contests/${contestV.id}/decide`, { decision: 'ACEITA' })
const vendorAuditV = r.data.audits?.find((a: any) => a.auditor.id === vendedorUserId)
check('supervisor aceita: reprovação do vendedor fica incorreta', r.status === 200 && r.data.status === 'ACEITA' && vendorAuditV?.review?.verdict === 'INCORRETA', r.data)
r = await call(vendedorP3, 'POST', `/audit/photos/${photoV.id}`, { status: 'APROVADA' })
check('vendedor não muda a auditoria depois da contestação aceita', r.status === 409 && r.data.code === 'AUDITORIA_CONFERIDA', r.data)
r = await call(admin, 'GET', `/admin/audit-errors?vendedorId=${vendedorUserId}`)
check('contestação aceita entra nas correções do vendedor', r.status === 200 && r.data.items.some((x: any) => x.auditId === vendorAuditV.id && /contestação/.test(x.supervisorComment ?? '')), r.data.stats)
r = await call(promotor, 'GET', '/promotor/rejected')
const seenA = r.data.items.find((p: any) => p.id === photoA.id)
const seenV = r.data.items.find((p: any) => p.id === photoV.id)
check(
  'promotor vê o resultado das contestações',
  seenA?.contest?.status === 'NEGADA' && seenA.contest.response?.startsWith('A foto não mostra') && seenA.rejections.length === 1 && seenV?.contest?.status === 'ACEITA' && seenV.rejections.length === 0,
  { seenA, seenV },
)
// Aceitar a contestação de uma reprovação do administrador vira aprovação
r = await call(admin, 'GET', `/admin/photos?promotorId=${promotor2Id}&status=todas&pageSize=200`)
const photoP2 = (r.data.items as any[]).find((p) => p.audits.every((a: any) => a.status === 'APROVADA' && !a.review))
await call(admin, 'POST', `/admin/photos/${photoP2.id}/audit`, { status: 'REPROVADA', justification: 'Produto fora do lugar' })
r = await call(promotor2, 'POST', `/promotor/photos/${photoP2.id}/contest`, { reason: 'O produto estava no lugar certo' })
check('outro promotor contesta a foto dele', r.status === 200, r.data)
r = await call(admin, 'POST', `/supervisor/contests/${r.data.item.contest.id}/decide`, { decision: 'ACEITA', response: 'Conferi de novo, está certo.' })
check(
  'aceitar reprovação do administrador vira aprovação',
  r.status === 200 && r.data.audits.some((a: any) => a.auditor.role === 'ADMIN' && a.status === 'APROVADA' && /contestação/.test(a.justification)),
  r.data.audits,
)

console.log('Usuários de cada perfil, cidades atendidas e carteira do vendedor no ERP')
const SALVADOR_AREA = { state: 'BA', city: 'Salvador' }
for (const role of ['PROMOTOR', 'VENDEDOR', 'SUPERVISOR', 'ADMIN']) {
  const login = `teste.${role.toLowerCase()}`
  const areas = role === 'ADMIN' ? [] : [{ state: 'BA', city: 'Lauro de Freitas' }]
  r = await call(admin, 'POST', '/admin/users', { name: `Teste ${role}`, login, password: '123456', role, areas })
  check(`administrador cria ${role.toLowerCase()}`, r.status === 200 || r.status === 409, r.data)
}
r = await call(admin, 'POST', '/admin/users', { name: 'Sem Cidade', login: 'teste.semcidade', password: '123456', role: 'PROMOTOR' })
check('promotor sem cidade recusado', r.status === 400 && r.data.code === 'CIDADE_OBRIGATORIA', r.data)
r = await call(admin, 'POST', '/admin/users', { name: 'Sem Carteira', login: 'teste.semcarteira', password: '123456', role: 'VENDEDOR', areas: [SALVADOR_AREA] })
check('vendedor não usa cidades (as enviadas são ignoradas) e pode ficar sem vendedor do ERP', r.status === 200 && r.data.areas.length === 0 && r.data.erpSellerId === null, r.data)
const semCarteiraId = r.data.id
r = await call(admin, 'POST', '/admin/users', { name: 'Vendedor X', login: 'teste.vendx', password: '123456', role: 'VENDEDOR', erpSellerId: 999 })
check('vendedor do ERP fora da lista recusado', r.status === 400 && r.data.code === 'VENDEDOR_ERP_INVALIDO', r.data)
r = await call(admin, 'PATCH', `/admin/users/${semCarteiraId}`, { erpSellerId: 101 })
check('vendedor do ERP já ligado a outro usuário recusado', r.status === 409 && r.data.code === 'VENDEDOR_ERP_EM_USO' && /Carlos Menezes/.test(r.data.error), r.data)
const testePromotorId = (await call(admin, 'GET', '/admin/users?search=teste.promotor')).data[0].id
r = await call(admin, 'PATCH', `/admin/users/${testePromotorId}`, { erpSellerId: 102 })
check('vendedor do ERP só fica no cadastro do vendedor', r.status === 200 && r.data.erpSellerId === null && r.data.areas.length === 1, r.data)
r = await call(admin, 'GET', '/admin/users?role=VENDEDOR')
const carlos = (r.data as any[]).find((u) => u.login === 'vendedor1')
check('lista de usuários traz o vendedor do ERP', carlos?.erpSellerId === 101 && carlos.erpSeller?.name === 'CARLOS', carlos)
r = await call(admin, 'GET', '/admin/erp-sellers')
const seller101 = (r.data as any[]).find((v) => v.erpId === 101)
check(
  'vendedores do ERP com a carteira e o usuário ligado',
  r.status === 200 && seller101?.clients === 9 && seller101.user?.name === 'Carlos Menezes' && (r.data as any[]).find((v) => v.erpId === 103)?.clients === 0 &&
    (r.data as any[]).find((v) => v.erpId === 103)?.user === null,
  r.data,
)
r = await call(admin, 'PATCH', `/admin/users/${carlos.id}`, { active: false })
r = await call(admin, 'PATCH', `/admin/users/${semCarteiraId}`, { erpSellerId: 101 })
check('vendedor do ERP de usuário inativo pode ir para outro', r.status === 200 && r.data.erpSellerId === 101, r.data)
r = await call(admin, 'PATCH', `/admin/users/${carlos.id}`, { active: true })
check('reativar vendedor cujo vendedor do ERP foi para outro recusado', r.status === 409 && r.data.code === 'VENDEDOR_ERP_EM_USO', r.data)
await call(admin, 'PATCH', `/admin/users/${semCarteiraId}`, { erpSellerId: null })
r = await call(admin, 'PATCH', `/admin/users/${carlos.id}`, { active: true })
check('vendedor reativado com a carteira', r.status === 200 && r.data.active === true && r.data.erpSellerId === 101, r.data)
r = await call(admin, 'PATCH', `/admin/users/${semCarteiraId}`, { role: 'SUPERVISOR', areas: [SALVADOR_AREA], erpSellerId: 102 })
check('quem deixa de ser vendedor perde o vendedor do ERP', r.status === 200 && r.data.erpSellerId === null, r.data)
await call(admin, 'PATCH', `/admin/users/${semCarteiraId}`, { role: 'VENDEDOR' })
r = await call(supervisor, 'POST', '/admin/users', { name: 'X', login: 'teste.x', password: '123456', role: 'ADMIN' })
check('supervisor não cria usuários', r.status === 403, r.data)
r = await call(admin, 'GET', '/admin/users?search=promotor1')
check('usuário vem com as cidades', r.data[0]?.areas?.some((a: any) => a.city === 'Salvador'), r.data[0])

const p1 = promotor1
const p1Id = (await call(p1, 'GET', '/auth/me')).data.id
const cityOf = (list: any[]) => new Set(list.map((c) => c.city))
r = await call(p1, 'GET', '/promotor/clients')
check('promotor só vê clientes das cidades dele', r.status === 200 && r.data.length > 0 && [...cityOf(r.data)].every((c) => c === 'Salvador'), [...cityOf(r.data)])
r = await call(promotor, 'GET', '/promotor/clients?search=Lauro')
check('promotor de duas cidades vê as duas', r.data.some((c: any) => c.city === 'Lauro de Freitas'), r.data)
check('cliente sem localização não aparece para o promotor', !r.data.some((c: any) => c.latitude == null), r.data)
const lauro = (await call(admin, 'GET', '/admin/clients?state=BA&city=Lauro%20de%20Freitas&pageSize=50')).data
const lauroLocated = lauro.items.find((c: any) => c.latitude != null)
const unlocated = lauro.items.find((c: any) => c.latitude == null)
check('lista de clientes conta os sem localização', lauro.missingLocation >= 1 && !!unlocated, lauro)
r = await call(p1, 'POST', '/promotor/visits', { clientId: lauroLocated.id })
check('cliente extra fora das cidades do promotor recusado', r.status === 403 && r.data.code === 'CLIENTE_FORA_DA_AREA', r.data)
r = await call(admin, 'PUT', `/admin/routes/${p1Id}/0`, { clientIds: [lauroLocated.id] })
check('roteiro com cliente fora das cidades recusado', r.status === 400 && r.data.code === 'CLIENTE_FORA_DA_AREA', r.data)
r = await call(admin, 'PUT', `/admin/routes/${promotorId}/0`, { clientIds: [unlocated.id] })
check('roteiro com cliente sem localização recusado', r.status === 400 && r.data.code === 'CLIENTE_SEM_LOCALIZACAO', r.data)
r = await call(supervisor, 'GET', `/supervisor/clients?promotorId=${p1Id}&search=Lauro`)
check('supervisor só vê clientes das cidades do promotor escolhido', r.status === 200 && r.data.length === 0, r.data)
r = await call(admin, 'GET', `/admin/clients?promotorId=${p1Id}&located=true&pageSize=200`)
check('busca do roteiro só com clientes das cidades do promotor', r.data.items.length > 0 && r.data.items.every((c: any) => c.city === 'Salvador'), r.data.total)
// A vendedor2 (carteira 102) passa um tempo no 103 do ERP, que não tem clientes, e depois sem vendedor do ERP
r = await call(admin, 'PATCH', `/admin/users/${vendedorUserId}`, { erpSellerId: 103 })
check('vendedor com a carteira vazia no ERP não vê fotos', r.status === 200 && (await call(vendedorP3, 'GET', '/audit/summary')).data.pending === 0, r.data)
r = await call(admin, 'PATCH', `/admin/users/${vendedorUserId}`, { erpSellerId: null })
check(
  'vendedor sem vendedor do ERP não vê fotos',
  r.status === 200 && (await call(vendedorP3, 'GET', '/audit/summary')).data.pending === 0 && (await call(vendedorP3, 'GET', '/audit/filters')).data.clients.length === 0,
  r.data,
)
r = await call(admin, 'PATCH', `/admin/users/${vendedorUserId}`, { erpSellerId: 102 })
check('vendedor volta a ver a carteira dele', r.status === 200 && (await call(vendedorP3, 'GET', '/audit/filters')).data.clients.length > 0, r.data)
// Fica no 103 para a sincronização abaixo tirar o 103 da lista do ERP
const testeVendedorId = (await call(admin, 'GET', '/admin/users?search=teste.vendedor')).data[0].id
r = await call(admin, 'PATCH', `/admin/users/${testeVendedorId}`, { erpSellerId: 103 })
check('vendedor ligado a um vendedor do ERP sem clientes', r.status === 200 && r.data.erpSeller?.name === 'MARCOS', r.data)
check('vendedor vê as fotos pendentes da carteira dele', (await call(vendedor, 'GET', '/audit/summary')).data.pending > 0)
const carteiraVendedor1 = new Set((await prisma.client.findMany({ where: { erpSellerId: 101 }, select: { id: true } })).map((c) => c.id))
r = await call(vendedor, 'GET', '/audit/photos?status=todas&pageSize=200')
check('vendedor vê só as fotos dos clientes da carteira dele no ERP', r.data.items.length > 0 && (r.data.items as any[]).every((p) => carteiraVendedor1.has(p.client.id)), r.data.items.length)
r = await call(vendedor, 'GET', '/audit/filters')
check('filtros do vendedor só com os clientes da carteira dele', r.data.clients.length > 0 && (r.data.clients as any[]).every((c) => carteiraVendedor1.has(c.id)), r.data.clients.length)
const fotoDoCarlos = (await call(vendedor, 'GET', '/audit/photos?status=todas')).data.items[0]
r = await call(vendedorP3, 'POST', `/audit/photos/${fotoDoCarlos.id}`, { status: 'APROVADA' })
check('vendedor não audita foto de cliente de outra carteira', r.status === 404, r.data)
// Sem período escolhido, a fila do vendedor é toda foto pendente da carteira; supervisor e admin seguem nos últimos 7 dias
const fotoAntiga = (await call(vendedor, 'GET', '/audit/photos?status=pendentes')).data.items[0]
check('vendedor com foto pendente para o teste do período', !!fotoAntiga)
if (fotoAntiga) {
  const dataOriginal = (await prisma.visit.findUniqueOrThrow({ where: { id: fotoAntiga.visit.id }, select: { date: true } })).date
  const haUmMes = addDays(todayIn(), -30)
  await prisma.visit.update({ where: { id: fotoAntiga.visit.id }, data: { date: toDbDate(haUmMes) } })
  const temFoto = (res: any) => (res.data.items as any[]).some((p) => p.id === fotoAntiga.id)
  r = await call(vendedor, 'GET', `/audit/photos?status=pendentes&pageSize=200&clientId=${fotoAntiga.client.id}`)
  check('vendedor vê a foto pendente de um mês atrás sem escolher período', r.status === 200 && temFoto(r), r.data.total)
  r = await call(vendedor, 'GET', '/audit/photos?status=pendentes&pageSize=1')
  const pendentes7 = (await call(vendedor, 'GET', `/audit/photos?status=pendentes&pageSize=1&from=${addDays(todayIn(), -7)}&to=${todayIn()}`)).data.total
  check(
    'aba do vendedor conta as pendentes de todo o período',
    (await call(vendedor, 'GET', '/audit/summary')).data.pending === r.data.total && r.data.total > pendentes7,
    { total: r.data.total, pendentes7 },
  )
  r = await call(vendedor, 'GET', `/audit/photos?status=pendentes&pageSize=200&clientId=${fotoAntiga.client.id}&from=${addDays(todayIn(), -7)}&to=${todayIn()}`)
  check('vendedor que escolhe os últimos 7 dias não vê a foto de um mês atrás', r.status === 200 && !temFoto(r), r.data.total)
  r = await call(vendedor, 'GET', `/audit/photos?status=pendentes&pageSize=200&from=${haUmMes}&to=${haUmMes}`)
  check('vendedor filtra o dia da foto antiga', r.status === 200 && temFoto(r) && (r.data.items as any[]).every((p) => p.visit.date === haUmMes), r.data.total)
  r = await call(admin, 'GET', `/audit/photos?status=todas&pageSize=200&clientId=${fotoAntiga.client.id}`)
  check('admin sem período continua nos últimos 7 dias', r.status === 200 && !temFoto(r), r.data.total)
  await prisma.visit.update({ where: { id: fotoAntiga.visit.id }, data: { date: dataOriginal } })
}

console.log('Cadastro e importação de clientes')
r = await call(admin, 'POST', '/admin/clients', { name: 'Mercado Teste', legalName: 'Teste Ltda', city: 'Salvador', state: 'BA', latitude: -12.97 })
check('latitude sem longitude recusada', r.status === 400, r.data)
r = await call(admin, 'POST', '/admin/clients', { name: 'Mercado Teste', city: 'Salvador', state: 'XX' })
check('UF inválida recusada', r.status === 400, r.data)
r = await call(admin, 'POST', '/admin/clients', { name: 'Mercadinho Só Nome', legalName: 'Só Nome ME', city: 'SALVADOR', state: 'ba' })
check('cliente sem localização cadastrado', r.status === 200 && r.data.latitude === null && r.data.state === 'BA', r.data)
r = await call(admin, 'GET', '/admin/client-cities')
check('cidades com grafias diferentes viram uma só', r.data.filter((c: any) => c.state === 'BA' && c.city.toLowerCase() === 'salvador').length === 1, r.data)
r = await call(admin, 'POST', '/admin/clients/import', {
  clients: [
    { line: 2, id: unlocated.id, latitude: -12.9001, longitude: -38.33 },
    { line: 3, name: 'MERCADINHO SO NOME', city: 'Salvador', state: 'BA', latitude: -12.95, longitude: -38.45 },
    { line: 4, name: 'Padaria Nova Importada', legalName: 'Padaria Nova Ltda', city: 'Vitória', state: 'ES', latitude: -20.3155, longitude: -40.3128 },
    { line: 5, name: 'Padaria Nova Importada', city: 'VITORIA', state: 'ES' },
    { line: 6, id: 'nao-existe', latitude: 1, longitude: 1 },
  ],
})
check(
  'importação: por id, pelo nome sem acento e cadastro novo',
  r.status === 200 && r.data.updated === 3 && r.data.created === 1 && r.data.located === 3 && r.data.problems.length === 1 && r.data.problems[0].line === 6,
  r.data,
)
r = await call(promotor, 'GET', '/promotor/clients?search=Portão')
check('cliente com localização importada passa a aparecer', r.data.some((c: any) => c.id === unlocated.id), r.data)
await call(admin, 'POST', '/admin/clients', { name: 'Padaria Nova Importada', legalName: 'Outra Padaria Ltda', city: 'Vitória', state: 'ES' })
r = await call(admin, 'POST', '/admin/clients/import', { clients: [{ line: 2, name: 'Padaria Nova Importada', city: 'Vitoria', state: 'ES', latitude: -20.3, longitude: -40.3 }] })
check('nome repetido na cidade sem razão social: pede o id', r.data.problems[0]?.message.includes('mais de um cliente'), r.data)
r = await call(admin, 'POST', '/admin/clients/import', {
  clients: [{ line: 2, name: 'Padaria Nova Importada', legalName: 'Outra Padaria Ltda', city: 'Vitoria', state: 'ES', latitude: -20.3, longitude: -40.3 }],
})
check('razão social desempata o nome repetido', r.data.updated === 1 && r.data.problems.length === 0, r.data)

// Por último: depois da primeira sincronização os clientes passam a vir do ERP (cadastro manual fechado)
console.log('Sincronização de clientes com o ERP')
if (!env.syncKey) console.log('  (pulada: defina SYNC_KEY no .env da API)')
else {
  let sentAt = Math.floor(Date.now() / 1000)
  const sync = async (payload: unknown, opts: { key?: string; at?: number } = {}) => {
    const at = String(opts.at ?? ++sentAt)
    const body = gzipSync(JSON.stringify(payload))
    const res = await fetch(`${API}/sync/clientes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/gzip', 'X-Effex-Data': at, 'X-Effex-Assinatura': signSync(opts.key ?? env.syncKey!, at, body) },
      body,
    })
    return { status: res.status, data: (await res.json()) as any }
  }
  const byErp = async (code: number) => (await call(admin, 'GET', `/admin/clients?search=${code}`)).data.items[0]
  type ErpRow = { erpId: number; name: string; legalName?: string | null; active?: boolean; latitude?: number | null; longitude?: number | null }
  const erp = (r: ErpRow) => ({ legalName: null, city: 'SALVADOR', state: 'BA', active: true, latitude: null, longitude: null, ...r })
  // 900001 casa com o "Mercado Ribeira" do seed (que já tem localização, cadastrada no painel)
  const ribeira = erp({ erpId: 900001, name: 'Mercado  Ribeira', legalName: 'Ribeira Mercearia Ltda', latitude: -12.95, longitude: -38.45 })
  const novo = erp({ erpId: 900002, name: 'Mercado Novo do ERP', latitude: -12.96, longitude: -38.46 })
  const inativo = erp({ erpId: 900003, name: 'Mercado Inativo do ERP', active: false })
  const outro = erp({ erpId: 900004, name: 'Mercado Outro do ERP', latitude: -12.97, longitude: -38.47 })
  const base = [ribeira, novo, inativo, outro]
  // Vendas dos últimos 2 meses, no mesmo pacote dos clientes. As de 900002 chegam no envio que cria o cliente
  const hoje = todayIn()
  const vendas = (list: ErpSalesInput['list']): ErpSalesInput => ({
    from: addDays(hoje, -61),
    to: hoje,
    products: [
      { erpId: 32, code: 'A71007', name: 'QUEIJO MUSSARELA  4KG', unit: 'KG' },
      { erpId: 25, code: ' A51000 ', name: 'MANTEIGA 200G', unit: 'UND' },
    ],
    list,
  })
  const mixOf = async (clientId: string) => ((await call(admin, 'GET', `/admin/clients/${clientId}/mix`)).data as any[]).map((p) => p.code).sort().join(',')
  const codeOf = async (erpId: number) => ((await call(admin, 'GET', '/admin/products?pageSize=200')).data.items as any[]).find((p) => p.erpId === erpId)?.code
  // Cadastrado à mão antes de os produtos virem do ERP, com o código do ERP: a sincronização adota este cadastro
  r = await call(admin, 'POST', '/admin/products', { code: 'A51000', name: 'Manteiga cadastrada à mão' })
  check('produto cadastrado à mão antes do ERP', r.status === 200, r.data)
  const manteigaId = r.data.id
  const v1 = {
    erpId: 700001,
    clientErpId: 900002,
    date: addDays(hoje, -10),
    invoice: '055770',
    items: [
      { product: 32, quantity: 8.5, value: 320 },
      { product: 25, quantity: 10, value: 80.5 },
      { product: 32, quantity: 4, value: 160 },
    ],
  }
  const v2 = { erpId: 700002, clientErpId: 900002, date: addDays(hoje, -3), invoice: '055801', items: [{ product: 25, quantity: 5, value: 40.25 }] }
  const semCadastro = { erpId: 700003, clientErpId: 999999, date: addDays(hoje, -3), invoice: '055802', items: [{ product: 25, quantity: 1, value: 8 }] }

  r = await sync({ clients: base }, { key: 'chave-errada' })
  check('sincronização com chave errada recusada', r.status === 401 && r.data.code === 'ASSINATURA_INVALIDA', r.data)
  r = await sync({ clients: base }, { at: sentAt - 20 * 60 })
  check('sincronização com relógio fora da janela recusada', r.status === 401 && r.data.code === 'RELOGIO', r.data)
  r = await sync({ sourceModifiedAt: new Date().toISOString(), clients: base, sales: vendas([v1, v2, semCadastro]) })
  check('primeira sincronização vincula o cliente já cadastrado e cria os novos', r.status === 200 && r.data.linked === 1 && r.data.created === 3 && r.data.located === 2, r.data)
  check(
    'vendas chegam com os clientes, até as do cliente criado no mesmo envio; a de cliente fora do cadastro fica de fora com aviso',
    r.data.sales?.total === 2 && r.data.sales.clients === 1 && r.data.sales.items === 3 && r.data.sales.skipped === 1 &&
      r.data.warnings.some((w: string) => w.includes('999999')),
    r.data,
  )
  check(
    'produtos das vendas entram no catálogo (o cadastrado à mão com o mesmo código é adotado) e montam o mix',
    r.data.mix?.products.total === 2 && r.data.mix.products.created === 1 && r.data.mix.products.linked === 1 && r.data.mix.clients === 1 && r.data.mix.rows === 2,
    r.data.mix,
  )
  let c = await byErp(900001)
  check('cliente vinculado mantém a localização que já tinha (do painel)', c?.name === 'Mercado Ribeira' && c.latitude === -12.917 && c.locationSource === 'PAINEL', c)
  check('cliente vinculado ao ERP sem compras no período fica sem mix (sai o do cadastro)', (await mixOf(c.id)) === '', await mixOf(c.id))
  c = await byErp(900002)
  check('cliente novo recebe a localização do ERP', c?.latitude === -12.96 && c.locationSource === 'ERP', c)
  const novoId = c.id
  check('mix do cliente do ERP: os produtos que ele comprou', (await mixOf(novoId)) === 'A51000,A71007', await mixOf(novoId))
  r = await call(admin, 'GET', '/admin/products?search=A51000')
  check(
    'produto adotado: o mesmo cadastro, com o código e o nome do ERP',
    r.data.erpActive === true && r.data.items.length === 1 && r.data.items[0].id === manteigaId && r.data.items[0].erpId === 25 && r.data.items[0].name === 'MANTEIGA 200G',
    r.data,
  )
  const salesOf = async () => (await call(admin, 'GET', `/admin/clients/${novoId}/sales`)).data
  let s = await salesOf()
  const queijo = s.products?.find((p: any) => p.erpId === 32)
  check(
    'vendas do cliente: resumo por produto (o mesmo produto na nota soma) e notas da mais recente',
    s.count === 2 && s.total === 600.75 && s.lastDate === addDays(hoje, -3) && s.products[0].erpId === 32 &&
      queijo?.name === 'QUEIJO MUSSARELA 4KG' && queijo.quantity === 12.5 && queijo.value === 480 && queijo.purchases === 1 &&
      s.products[1].purchases === 2 && s.sales[0].id === 700002 && s.period?.to === hoje,
    s,
  )
  r = await sync({ clients: base })
  check('reenvio igual não muda nada', r.status === 200 && r.data.created === 0 && r.data.updated === 0 && r.data.located === 0 && r.data.unchanged === 4, r.data)
  s = await salesOf()
  check('pacote sem as vendas mantém as do envio anterior', r.data.sales === null && s.count === 2, { r: r.data, s })
  check('pacote sem as vendas mantém o mix', r.data.mix === null && (await mixOf(novoId)) === 'A51000,A71007', r.data)
  r = await sync({ clients: base }, { at: sentAt })
  check('pacote repetido recusado', r.status === 409 && r.data.code === 'ENVIO_REPETIDO', r.data)

  // Direto pelo serviço: a rota aceita só 12 envios por minuto, e os envios acima e abaixo já usam todos
  const syncDirect = async (input: Parameters<typeof syncErpClients>[0]) => {
    try {
      return { status: 200, data: (await syncErpClients(input, { sentAt: new Date(++sentAt * 1000) })) as any }
    } catch (e) {
      if (e instanceof HttpError) return { status: e.statusCode, data: { error: e.message, code: e.code } as any }
      throw e
    }
  }
  r = await syncDirect({ clients: base, sales: vendas([v2]) })
  s = await salesOf()
  check('novo envio troca as vendas do período inteiro', r.status === 200 && s.count === 1 && s.total === 40.25, { r: r.data, s })
  check('o mix acompanha as vendas: sai o produto que o cliente não comprou mais', r.data.mix?.removed === 1 && (await mixOf(novoId)) === 'A51000', r.data.mix)
  r = await syncDirect({ clients: base, sales: vendas([{ ...v1, date: addDays(hoje, -90) }]) })
  check('venda fora do período recusada', r.status === 400 && r.data.code === 'VENDA_FORA_DO_PERIODO', r.data)
  r = await syncDirect({ clients: base, sales: vendas([v1, v1]) })
  check('venda repetida no envio recusada', r.status === 400 && r.data.code === 'VENDA_REPETIDA', r.data)
  r = await syncDirect({ clients: base, sales: { ...vendas([v2]), from: addDays(hoje, -500) } })
  check('período de vendas longo demais recusado', r.status === 400 && r.data.code === 'PERIODO_INVALIDO', r.data)
  s = await salesOf()
  check('envio recusado não mexe nas vendas', s.count === 1, s)

  // Produto do ERP no painel
  r = await call(admin, 'PATCH', `/admin/products/${manteigaId}`, { name: 'Outro nome' })
  check('nome de produto do ERP não muda pelo painel', r.status === 409 && r.data.code === 'CAMPO_DO_ERP', r.data)
  r = await call(admin, 'PATCH', `/admin/products/${manteigaId}`, { code: 'A51000', name: 'MANTEIGA 200G', category: 'Manteigas', active: false })
  check('produto do ERP: categoria e situação mudam pelo painel', r.status === 200 && r.data.category === 'Manteigas' && r.data.active === false, r.data)
  r = await call(admin, 'GET', `/admin/clients/${novoId}/mix`)
  check('produto desativado continua no mix, marcado como inativo (fica fora na leitura)', r.data.length === 1 && r.data[0].active === false, r.data)
  await call(admin, 'PATCH', `/admin/products/${manteigaId}`, { active: true })
  r = await call(admin, 'POST', '/admin/products', { code: 'X1', name: 'Produto Manual' })
  check('cadastro manual de produto fechado depois do ERP', r.status === 409 && r.data.code === 'PRODUTO_PELO_ERP', r.data)
  r = await call(admin, 'POST', '/admin/products/import', { products: [{ code: 'X1', name: 'Produto Manual' }] })
  check('importação de produtos fechada depois do ERP', r.status === 409 && r.data.code === 'PRODUTO_PELO_ERP', r.data)
  r = await call(admin, 'PUT', `/admin/clients/${novoId}/mix`, { productIds: [] })
  check('mix de cliente do ERP não é editado à mão', r.status === 409 && r.data.code === 'MIX_PELO_ERP', r.data)

  // Código repetido e troca de códigos no ERP: o envio não pode falhar por causa da unicidade do código
  const v3 = { erpId: 700004, clientErpId: 900002, date: addDays(hoje, -2), invoice: '055900', items: [{ product: 33, quantity: 1, value: 50 }] }
  const comCodigos = (c25: string, c33: string): ErpSalesInput => ({
    ...vendas([v2, v3]),
    products: [
      { erpId: 25, code: c25, name: 'MANTEIGA 200G', unit: 'UND' },
      { erpId: 33, code: c33, name: 'QUEIJO MUSSARELA FATIADA 4KG', unit: 'KG' },
    ],
  })
  r = await syncDirect({ clients: base, sales: comCodigos('A51000', 'A71007') })
  check(
    'código repetido no ERP: o produto novo fica com o código interno junto, com aviso',
    r.status === 200 && (await codeOf(33)) === 'A71007-33' && (await codeOf(32)) === 'A71007' && r.data.warnings.some((w: string) => w.includes('A71007-33')),
    r.data,
  )
  await syncDirect({ clients: base, sales: comCodigos('B1', 'B2') })
  r = await syncDirect({ clients: base, sales: comCodigos('B2', 'B1') })
  check('dois produtos trocam de código no ERP', r.status === 200 && (await codeOf(25)) === 'B2' && (await codeOf(33)) === 'B1', r.data)
  check('mix com os dois produtos comprados', (await mixOf(novoId)) === 'B1,B2', await mixOf(novoId))
  // Volta às vendas de antes: o resto do teste conta com elas
  r = await syncDirect({ clients: base, sales: vendas([v2]) })
  check('código do ERP volta a valer no catálogo', r.status === 200 && (await codeOf(25)) === 'A51000' && (await mixOf(novoId)) === 'A51000', r.data)
  r = await call(admin, 'GET', '/admin/clients/sync-status')
  check('situação mostra o período das vendas guardadas', r.data.sales?.from === addDays(hoje, -61) && r.data.sales.to === hoje && r.data.sales.total === 1, r.data)
  r = await call(supervisor, 'GET', `/admin/clients/${novoId}/sales`)
  check('supervisor vê as vendas dos clientes das cidades dele', r.status === 200 && r.data.count === 1, r.data)
  r = await sync({ clients: [ribeira, { ...novo, latitude: -12.961 }, inativo, outro] })
  c = await byErp(900002)
  // keptManual 1: o Ribeira, cuja localização é do painel e o ERP manda outra
  check('localização do ERP atualizada pela sincronização', r.data.located === 1 && r.data.keptManual === 1 && c.latitude === -12.961, { r: r.data, c })

  r = await call(admin, 'PATCH', `/admin/clients/${c.id}`, { name: 'Outro Nome' })
  check('nome de cliente do ERP não muda pelo painel', r.status === 409 && r.data.code === 'CAMPO_DO_ERP', r.data)
  r = await call(admin, 'PATCH', `/admin/clients/${c.id}`, { name: c.name, latitude: c.latitude, longitude: c.longitude })
  check('salvar o mesmo ponto não tira a localização do ERP', r.status === 200 && r.data.locationSource === 'ERP', r.data)
  r = await call(admin, 'PATCH', `/admin/clients/${c.id}`, { name: c.name, latitude: -12.9615, longitude: -38.4615 })
  check('localização editada no painel passa a ser do painel', r.status === 200 && r.data.latitude === -12.9615 && r.data.locationSource === 'PAINEL', r.data)
  r = await sync({ clients: [ribeira, { ...novo, latitude: -12.99 }, inativo, outro] })
  c = await byErp(900002)
  check('sincronização não reescreve a localização editada no painel', r.data.located === 0 && r.data.keptManual === 2 && c.latitude === -12.9615, { r: r.data, c })
  r = await sync({ clients: [ribeira, { ...novo, latitude: null, longitude: null }, inativo, { ...outro, latitude: null, longitude: null }] })
  check('coordenada vazia no ERP não apaga a localização', r.status === 200 && (await byErp(900004)).latitude === -12.97, r.data)

  r = await call(admin, 'POST', '/admin/clients', { name: 'Mercado Manual', city: 'Salvador', state: 'BA' })
  check('cadastro manual fechado depois da sincronização', r.status === 409 && r.data.code === 'CLIENTE_PELO_ERP', r.data)
  const outroId = (await byErp(900004)).id
  const ribeiraId = (await byErp(900001)).id
  r = await call(admin, 'POST', '/admin/clients/import', {
    clients: [
      { line: 2, id: outroId, latitude: -12.97, longitude: -38.47 },
      { line: 3, id: ribeiraId, name: 'Nome da Planilha', latitude: -12.918, longitude: -38.505 },
      { line: 4, name: 'Mercado Fora do ERP', city: 'Salvador', state: 'BA', latitude: -12.9, longitude: -38.4 },
    ],
  })
  const [outroDepois, ribeiraDepois] = [await byErp(900004), await byErp(900001)]
  check(
    'importação: mesmo ponto não muda nada, ponto novo vale e passa a ser do painel, e quem não está no ERP não é criado',
    r.data.updated === 1 && r.data.created === 0 && r.data.problems.length === 1 && outroDepois.locationSource === 'ERP' &&
      ribeiraDepois.name === 'Mercado Ribeira' && ribeiraDepois.latitude === -12.918 && ribeiraDepois.locationSource === 'PAINEL',
    { r: r.data, outroDepois, ribeiraDepois },
  )
  r = await sync({ clients: [ribeira, inativo, outro] })
  check('cliente que sumiu do ERP fica inativo', r.status === 200 && r.data.inactivated === 1, r.data)
  r = await call(admin, 'GET', '/admin/clients/sync-status')
  check('situação da última sincronização', r.data.erpActive === true && r.data.last?.inactivated === 1, r.data)

  const many = Array.from({ length: 60 }, (_, i) => erp({ erpId: 910000 + i, name: `Loja ERP ${i}` }))
  r = await sync({ clients: [...base, ...many] })
  check('sincronização com 60 clientes novos', r.status === 200 && r.data.created === 60, r.data)
  r = await sync({ clients: base })
  check('inativação em massa pede confirmação', r.status === 409 && r.data.code === 'MUITOS_INATIVADOS', r.data)
  r = await sync({ clients: base, force: true })
  check('inativação em massa confirmada', r.status === 200 && r.data.inactivated === 60, r.data)

  // Vendedor do cliente (carteira) e lista de vendedores do ERP
  const seller = async (erpId: number) => (await prisma.client.findFirst({ where: { erpId }, select: { erpSellerId: true } }))?.erpSellerId
  const vendedoresErp = [
    { erpId: 101, name: ' CARLOS ', fullName: 'CARLOS MENEZES', active: true },
    { erpId: 102, name: 'PATRICIA', fullName: null, active: true },
    { erpId: 105, name: null, fullName: 'VENDEDOR NOVO', active: false },
  ]
  const comVendedor = (sellerOf: Record<number, number | null>) => base.map((c) => ({ ...c, sellerErpId: sellerOf[c.erpId] ?? null }))
  r = await syncDirect({ clients: comVendedor({ 900001: 102, 900002: 101, 900004: 555 }), sellers: vendedoresErp })
  const listaErp = await prisma.erpSeller.findMany({ orderBy: { id: 'asc' } })
  check(
    'vendedor do cliente e lista de vendedores chegam do ERP (a lista é trocada inteira)',
    r.status === 200 && r.data.sellers?.total === 3 && r.data.sellers.active === 2 && (await seller(900002)) === 101 && (await seller(900001)) === 102 &&
      listaErp.map((v) => `${v.id}:${v.name}`).join(',') === '101:CARLOS,102:PATRICIA,105:VENDEDOR NOVO',
    { r: r.data, listaErp },
  )
  check('vendedor de cliente fora da lista de vendedores vira aviso', r.data.warnings.some((w: string) => w.includes('555')), r.data.warnings)
  r = await syncDirect({ clients: base })
  check('envio sem o vendedor (versão anterior) mantém a carteira e a lista', r.status === 200 && r.data.sellers === null && (await seller(900002)) === 101 && (await prisma.erpSeller.count()) === 3, r.data)
  r = await syncDirect({ clients: comVendedor({ 900001: 102 }) })
  check('cliente sem vendedor no ERP sai da carteira', r.status === 200 && (await seller(900002)) === null && (await seller(900001)) === 102, r.data)
  r = await syncDirect({ clients: base, sellers: [vendedoresErp[0]!, vendedoresErp[0]!] })
  check('vendedor repetido no envio recusado', r.status === 400 && r.data.code === 'VENDEDOR_REPETIDO', r.data)
  r = await call(admin, 'GET', '/admin/users?role=VENDEDOR')
  check('usuário ligado a vendedor que saiu da lista do ERP fica com o código', (r.data as any[]).some((u) => u.erpSellerId === 103 && u.erpSeller === null), r.data)
}

console.log('Trava da justificativa (cliente de dia anterior sem justificativa)')
{
  const lockKey = 'justificationLockFrom'
  const savedLock = await prisma.setting.findUnique({ where: { key: lockKey } })
  const setLock = (date: string) => prisma.setting.upsert({ where: { key: lockKey }, create: { key: lockKey, value: date }, update: { value: date } })
  const p2 = promotor2
  const p2Id = (await call(p2, 'GET', '/auth/me')).data.id as string
  const today = todayIn()
  const yesterday = addDays(today, -1)
  const past = await prisma.visit.findMany({
    where: { promotorId: p2Id, date: { gte: new Date(`${addDays(today, -3)}T00:00:00Z`), lt: new Date(`${today}T00:00:00Z`) }, status: { not: 'CANCELADA' } },
    orderBy: [{ date: 'desc' }, { position: 'asc' }],
    take: 2,
  })
  check('há visitas de dias anteriores no seed para o teste', past.length === 2, past.length)
  const [a, b] = past
  if (a && b) {
    const reset = { status: 'PENDENTE' as const, justificationReasonId: null, justificationText: null, justifiedAt: null }
    await prisma.visit.updateMany({ where: { id: { in: [a.id, b.id] } }, data: reset })
    await setLock(addDays(today, -3))

    let day2 = await call(p2, 'GET', '/promotor/day')
    check('o dia informa os clientes de dias anteriores sem justificativa', day2.data.lateJustifications >= 2, day2.data.lateJustifications)
    r = await call(p2, 'POST', '/promotor/lunch/start', {})
    check('com pendência, a API recusa as ações do promotor', r.status === 409 && r.data.code === 'JUSTIFICATIVA_PENDENTE', r.data)
    const list = await call(p2, 'GET', '/promotor/late-justifications')
    const listed = (list.data.days as any[]).flatMap((d) => d.visits.map((v: any) => v.id))
    check('lista por dia traz os clientes pendentes, os motivos e o mínimo do texto', listed.includes(a.id) && listed.includes(b.id) && list.data.reasons.length > 0 && list.data.justificationMinLength >= 0, list.data)
    const reasonId = list.data.reasons[0].id as string
    const minLen = list.data.justificationMinLength as number
    if (minLen > 0) {
      r = await call(p2, 'POST', '/promotor/late-justifications', { justifications: [{ visitId: a.id, reasonId, text: '' }] })
      check('justificativa curta recusada', r.status === 422 && r.data.code === 'JUSTIFICATIVA_CURTA' && r.data.details?.visitId === a.id, r.data)
    }
    const text = 'Fiquei doente e não consegui trabalhar neste dia.'
    // O app manda só os clientes marcados: uma parte agora, o resto depois
    r = await call(p2, 'POST', '/promotor/late-justifications', { justifications: [{ visitId: a.id, reasonId, text }] })
    check('justificar só os marcados grava esses e mantém a trava com o resto', r.status === 200 && r.data.justified === 1 && r.data.remaining === listed.length - 1, r.data)
    r = await call(p2, 'POST', '/promotor/lunch/start', {})
    check('com parte ainda pendente, a trava continua', r.status === 409 && r.data.code === 'JUSTIFICATIVA_PENDENTE', r.data)
    const rest = listed.filter((id) => id !== a.id)
    r = await call(p2, 'POST', '/promotor/late-justifications', { justifications: rest.map((visitId) => ({ visitId, reasonId, text })) })
    check('os demais marcados de uma vez destravam o promotor', r.status === 200 && r.data.remaining === 0 && r.data.justified === rest.length, r.data)
    const justifiedA = await prisma.visit.findUnique({ where: { id: a.id } })
    check('a visita fica justificada, com a data em que foi justificada', justifiedA?.status === 'JUSTIFICADA' && justifiedA.justificationText === text && !!justifiedA.justifiedAt && todayIn(env.timezone, justifiedA.justifiedAt) === today, justifiedA)
    day2 = await call(p2, 'GET', '/promotor/day')
    check('sem pendência, o dia volta ao normal', day2.data.lateJustifications === 0, day2.data.lateJustifications)
    r = await call(p2, 'POST', '/promotor/late-justifications', { justifications: [{ visitId: a.id, reasonId, text }] })
    check('justificar de novo o que já foi justificado é recusado', r.status === 409 && r.data.code === 'ROTEIRO_MUDOU', r.data)

    // "Não feito" de antes do lançamento da trava não trava
    await prisma.visit.update({ where: { id: a.id }, data: reset })
    await setLock(today)
    day2 = await call(p2, 'GET', '/promotor/day')
    check('não feito de antes da data da trava não trava', day2.data.lateJustifications === 0, { lateJustifications: day2.data.lateJustifications, yesterday })
  }
  if (savedLock) await prisma.setting.update({ where: { key: lockKey }, data: { value: savedLock.value as never } })
  else await prisma.setting.delete({ where: { key: lockKey } }).catch(() => undefined)
}

console.log('Avaliação das justificativas (supervisor e admin)')
{
  const closedKey = 'premiacaoClosedMonths'
  const p2Id = (await call(promotor2, 'GET', '/auth/me')).data.id as string
  const today = todayIn()
  const reasonId = (await prisma.justificationReason.findFirstOrThrow({ where: { active: true }, orderBy: { position: 'asc' } })).id
  const candidates = await prisma.visit.findMany({
    where: { promotorId: p2Id, date: { gte: new Date(`${addDays(today, -10)}T00:00:00Z`), lt: new Date(`${today}T00:00:00Z`) }, status: { not: 'CANCELADA' } },
    orderBy: [{ date: 'desc' }, { position: 'asc' }],
  })
  const monthOf = (d: Date) => d.toISOString().slice(0, 7)
  const sameMonth = candidates.filter((c) => monthOf(c.date) === monthOf(candidates[0]!.date))
  check('há visitas passadas do mesmo mês para o teste', sameMonth.length >= 3, sameMonth.length)
  const [j1, j2, j3] = sameMonth
  if (j1 && j2 && j3) {
    const month = monthOf(j1.date)
    const text = 'Cliente fechado no horário da visita.'
    const dayNoon = (d: Date) => new Date(`${d.toISOString().slice(0, 10)}T15:00:00Z`)
    for (const [v, at] of [[j1, dayNoon(j1.date)], [j2, dayNoon(j2.date)], [j3, new Date()]] as const) {
      await prisma.justificationReview.deleteMany({ where: { visitId: v.id } })
      await prisma.visit.update({ where: { id: v.id }, data: { status: 'JUSTIFICADA', justificationReasonId: reasonId, justificationText: text, justifiedAt: at } })
    }
    const ids = [j1.id, j2.id, j3.id]
    const listIds = (r: { data: any }) => (r.data.items as any[]).map((i) => i.id)

    let r = await call(supervisor, 'GET', `/supervisor/justifications?month=${month}&promotorId=${p2Id}&pageSize=200`)
    check('supervisor lista as justificativas pendentes da equipe', r.status === 200 && ids.every((id) => listIds(r).includes(id)), r.data)
    const item3 = (r.data.items as any[]).find((i) => i.id === j3.id)
    const item1 = (r.data.items as any[]).find((i) => i.id === j1.id)
    check('traz promotor, cliente, motivo, texto e se foi justificada depois do dia', !!item1?.promotor?.name && !!item1?.client?.name && item1?.reason?.id === reasonId && item1?.text === text && item1?.late === false && item3?.late === true, { item1, item3 })
    r = await call(supervisor, 'GET', '/supervisor/summary')
    check('o resumo traz o contador de pendentes', r.status === 200 && r.data.pendingJustifications >= 3, r.data)

    // Avaliação só a partir de uma data (em produção: 01/12/2026): as anteriores somem da lista, do contador e da decisão
    const pendingBefore = r.data.pendingJustifications as number
    await prisma.setting.upsert({ where: { key: 'justificationReviewFrom' }, create: { key: 'justificationReviewFrom', value: today }, update: { value: today } })
    r = await call(supervisor, 'GET', `/supervisor/justifications?month=${month}&promotorId=${p2Id}&pageSize=200`)
    check('justificativas anteriores à data de início não aparecem na lista', r.status === 200 && ids.every((id) => !listIds(r).includes(id)), r.data.total)
    r = await call(supervisor, 'GET', '/supervisor/summary')
    check('nem no contador de pendentes', r.status === 200 && r.data.pendingJustifications <= pendingBefore - 3, { before: pendingBefore, now: r.data.pendingJustifications })
    r = await call(supervisor, 'POST', '/supervisor/justifications/decide', { visitIds: [j1.id], decision: 'ACEITA' })
    check('nem podem ser decididas', r.status === 403, r.data)
    await prisma.setting.delete({ where: { key: 'justificationReviewFrom' } })
    r = await call(supervisor, 'GET', `/supervisor/justifications?month=${month}&promotorId=${p2Id}&pageSize=200`)
    check('sem a data de início, voltam a aparecer', ids.every((id) => listIds(r).includes(id)), r.data.total)

    r = await call(supervisor, 'GET', `/supervisor/justifications?month=${month}&promotorId=${p2Id}&late=true&pageSize=200`)
    check('filtro "justificadas depois do dia"', listIds(r).includes(j3.id) && !listIds(r).includes(j1.id), r.data)
    r = await call(supervisor, 'GET', `/supervisor/justifications?month=${month}&promotorId=${p2Id}&late=false&pageSize=200`)
    check('filtro "no próprio dia"', listIds(r).includes(j1.id) && !listIds(r).includes(j3.id), r.data)
    r = await call(supervisor, 'GET', `/supervisor/justifications?month=${month}&promotorId=${p2Id}&pageSize=2`)
    check('o supervisor escolhe quantas ver de uma vez', r.status === 200 && r.data.items.length === 2 && r.data.total >= 3 && r.data.pageSize === 2, r.data)
    r = await call(supervisor, 'GET', `/supervisor/justifications?month=${month}&promotorId=${p2Id}&q=${encodeURIComponent(item1?.client?.name?.slice(0, 5) ?? 'x')}&pageSize=200`)
    check('busca pelo nome do cliente', listIds(r).includes(j1.id), r.data)

    // Lote atômico e fora da equipe
    r = await call(supervisor, 'POST', '/supervisor/justifications/decide', { visitIds: [j3.id, 'id-que-nao-existe'], decision: 'ACEITA' })
    check('lote com id inválido é recusado inteiro', r.status === 403 && r.data.code === 'JUSTIFICATIVA_FORA_DO_ESCOPO', r.data)
    check('e nada foi gravado', (await prisma.justificationReview.count({ where: { visitId: j3.id } })) === 0)
    r = await call(supervisor2, 'POST', '/supervisor/justifications/decide', { visitIds: [j3.id], decision: 'RECUSADA' })
    check('supervisor de outra equipe não decide', r.status === 403, r.data)
    r = await call(supervisor2, 'GET', `/supervisor/justifications?promotorId=${p2Id}&pageSize=200`)
    check('nem enxerga as justificativas de outra equipe', r.status === 200 && r.data.total === 0, r.data)
    r = await call(promotor2, 'POST', '/supervisor/justifications/decide', { visitIds: [j3.id], decision: 'RECUSADA' })
    check('promotor não acessa a avaliação', r.status === 403, r.data)
    r = await call(supervisor, 'POST', '/supervisor/justifications/decide', { visitIds: [j1.id], decision: 'ACEITA', note: 'x'.repeat(600) })
    check('observação muito longa é recusada', r.status === 400, r.data)

    // Decisão em lote: recusar sem observação, aceitar
    r = await call(supervisor, 'POST', '/supervisor/justifications/decide', { visitIds: [j1.id, j2.id], decision: 'RECUSADA' })
    check('supervisor recusa várias de uma vez, sem observação', r.status === 200 && r.data.decided === 2, r.data)
    r = await call(supervisor, 'POST', '/supervisor/justifications/decide', { visitIds: [j3.id], decision: 'ACEITA', note: 'Foi mesmo.' })
    check('supervisor aceita com observação', r.status === 200 && r.data.decided === 1, r.data)
    r = await call(supervisor, 'GET', `/supervisor/justifications?month=${month}&promotorId=${p2Id}&state=pendentes&pageSize=200`)
    check('as decididas saem da lista de pendentes', !ids.some((id) => listIds(r).includes(id)), r.data)
    r = await call(supervisor, 'GET', `/supervisor/justifications?month=${month}&promotorId=${p2Id}&state=recusadas&pageSize=200`)
    const rec = (r.data.items as any[]).find((i) => i.id === j1.id)
    check('lista das recusadas traz quem decidiu', listIds(r).includes(j1.id) && listIds(r).includes(j2.id) && !listIds(r).includes(j3.id) && rec?.review?.decision === 'RECUSADA' && !!rec?.review?.decidedBy?.name, r.data)
    r = await call(supervisor, 'GET', `/supervisor/justifications?month=${month}&promotorId=${p2Id}&state=aceitas&pageSize=200`)
    check('lista das aceitas', listIds(r).includes(j3.id) && !listIds(r).includes(j1.id), r.data)

    // O promotor não vê a decisão
    const dayP2 = await call(promotor2, 'GET', '/promotor/day')
    check('o promotor não vê a decisão', dayP2.status === 200 && !/RECUSADA|ACEITA|justificationReview|"review"/.test(JSON.stringify(dayP2.data)), 'resposta do dia traz a decisão')

    // O admin decide acima do supervisor
    r = await call(admin, 'POST', '/supervisor/justifications/decide', { visitIds: [j1.id], decision: 'ACEITA', note: 'Revisado pelo admin.' })
    check('admin muda a decisão do supervisor', r.status === 200, r.data)
    r = await call(supervisor, 'POST', '/supervisor/justifications/decide', { visitIds: [j1.id], decision: 'RECUSADA' })
    check('supervisor não muda a decisão do admin', r.status === 409 && r.data.code === 'DECISAO_DO_ADMIN', r.data)
    r = await call(supervisor, 'POST', '/supervisor/justifications/decide', { visitIds: [j2.id, j1.id], decision: 'ACEITA' })
    check('e o lote com ela é recusado inteiro', r.status === 409 && (await prisma.justificationReview.findUniqueOrThrow({ where: { visitId: j2.id } })).decision === 'RECUSADA')
    r = await call(supervisor, 'GET', `/supervisor/justifications?month=${month}&promotorId=${p2Id}&state=todas&pageSize=200`)
    check('a decisão do admin aparece travada para o supervisor', (r.data.items as any[]).find((i) => i.id === j1.id)?.locked === true && (r.data.items as any[]).find((i) => i.id === j2.id)?.locked === false, r.data)
    r = await call(admin, 'GET', `/supervisor/justifications?month=${month}&promotorId=${p2Id}&state=todas&decidedBy=ADMIN&pageSize=200`)
    check('admin filtra pelo que ele mesmo decidiu', listIds(r).includes(j1.id) && !listIds(r).includes(j2.id), r.data)
    const supId = (await call(supervisor, 'GET', '/auth/me')).data.id as string
    r = await call(admin, 'GET', `/supervisor/justifications?month=${month}&supervisorId=${supId}&state=todas&pageSize=200`)
    check('admin filtra por supervisor e vê a lista de supervisores', listIds(r).includes(j1.id) && r.data.supervisores.length >= 1, r.data)
    r = await call(supervisor, 'POST', '/supervisor/justifications/decide', { visitIds: [j2.id], decision: 'ACEITA' })
    check('supervisor muda a própria decisão', r.status === 200, r.data)

    // Mês fechado
    await prisma.setting.upsert({ where: { key: closedKey }, create: { key: closedKey, value: [month] }, update: { value: [month] } })
    r = await call(admin, 'POST', '/supervisor/justifications/decide', { visitIds: [j2.id], decision: 'RECUSADA' })
    check('mês fechado não aceita mudança, nem do admin', r.status === 409 && r.data.code === 'MES_FECHADO', r.data)
    await prisma.setting.delete({ where: { key: closedKey } }).catch(() => undefined)
  }

  // Cliente refeito no mesmo dia: a justificativa e a decisão saem da visita e ficam no registro interno
  const todays = await prisma.visit.findFirst({ where: { promotorId: p2Id, date: new Date(`${today}T00:00:00Z`), status: 'PENDENTE' }, orderBy: { position: 'asc' } })
  check('há visita pendente de hoje para o teste do cliente refeito', !!todays)
  if (todays) {
    const text = 'Mercadoria com problema, volto depois.'
    const supId = (await call(supervisor, 'GET', '/auth/me')).data.id as string
    const adminIdRefeito = (await call(admin, 'GET', '/auth/me')).data.id as string
    await prisma.visit.update({ where: { id: todays.id }, data: { status: 'JUSTIFICADA', justificationReasonId: reasonId, justificationText: text, justifiedAt: new Date(), justifiedById: adminIdRefeito, justifyLat: -12.97, justifyLng: -38.5 } })
    await prisma.justificationReview.create({ data: { visitId: todays.id, decision: 'RECUSADA', note: 'Sem prova.', decidedById: supId } })
    const r = await call(promotor2, 'POST', '/promotor/visits', { clientId: todays.clientId })
    check('promotor volta ao cliente justificado e recebe a mesma visita', r.status === 200 && r.data.id === todays.id && r.data.status === 'PENDENTE', r.data)
    const after = await prisma.visit.findUniqueOrThrow({ where: { id: todays.id } })
    check('a justificativa sai da visita', after.status === 'PENDENTE' && !after.justificationReasonId && !after.justificationText && !after.justifiedAt && after.justifyLat === null && after.justifiedById === null)
    check('a decisão de quem avaliou também sai', (await prisma.justificationReview.count({ where: { visitId: todays.id } })) === 0)
    const log = await prisma.justificationDiscard.findMany({ where: { visitId: todays.id } })
    check('tudo fica no registro interno', log.length === 1 && log[0]!.text === text && log[0]!.reasonId === reasonId && !!log[0]!.reasonLabel && log[0]!.decision === 'RECUSADA' && log[0]!.decisionNote === 'Sem prova.' && log[0]!.decidedById === supId && log[0]!.promotorId === p2Id && log[0]!.justifiedById === adminIdRefeito, log)
    const visitsOfClient = await prisma.visit.count({ where: { promotorId: p2Id, clientId: todays.clientId, date: todays.date, status: { not: 'CANCELADA' } } })
    check('o cliente conta uma vez só no dia', visitsOfClient === 1, visitsOfClient)
    check('o registro interno não aparece na resposta do dia', !/JustificationDiscard|discard/i.test(JSON.stringify((await call(promotor2, 'GET', '/promotor/day')).data)))
  }
}

console.log('Justificar pelo promotor (administrador, pelo painel)')
{
  const lockKey = 'justificationLockFrom'
  const closedKey = 'premiacaoClosedMonths'
  const savedLock = await prisma.setting.findUnique({ where: { key: lockKey } })
  const savedClosed = await prisma.setting.findUnique({ where: { key: closedKey } })
  const p2Id = (await call(promotor2, 'GET', '/auth/me')).data.id as string
  const p1Id = (await call(promotor, 'GET', '/auth/me')).data.id as string
  const adminId = (await call(admin, 'GET', '/auth/me')).data.id as string
  const today = todayIn()
  const from = addDays(today, -6)
  const reset = { status: 'PENDENTE' as const, justificationReasonId: null, justificationText: null, justifiedAt: null, justifiedById: null }
  const past = await prisma.visit.findMany({
    where: { promotorId: p2Id, date: { gte: toDbDate(from), lt: toDbDate(today) }, status: { not: 'CANCELADA' } },
    orderBy: [{ date: 'asc' }, { position: 'asc' }],
  })
  check('há 3 visitas passadas do promotor para o teste', past.length >= 3, past.length)
  const other = await prisma.visit.findFirst({ where: { promotorId: p1Id, date: { gte: toDbDate(from), lt: toDbDate(today) }, status: { not: 'CANCELADA' } } })
  if (past.length >= 3 && other) {
    // Todas as visitas passadas do período ficam pendentes (travam o app); as 3 primeiras são as do teste
    const pastIds = past.map((v) => v.id)
    await prisma.justificationReview.deleteMany({ where: { visitId: { in: [...pastIds, other.id] } } })
    await prisma.visit.updateMany({ where: { id: { in: [...pastIds, other.id] } }, data: reset })
    await prisma.setting.upsert({ where: { key: lockKey }, create: { key: lockKey, value: from }, update: { value: from } })
    await prisma.setting.delete({ where: { key: closedKey } }).catch(() => undefined)
    const [v1, v2] = past as [typeof past[0], typeof past[0]]
    const reasonId = (await prisma.justificationReason.findFirstOrThrow({ where: { active: true }, orderBy: { position: 'asc' } })).id
    const text = 'Promotora ficou sem celular nestes dias.'

    for (const [who, label] of [[supervisor, 'supervisor'], [promotor2, 'promotor'], [vendedor, 'vendedor']] as const) {
      r = await call(who, 'GET', '/admin/late-justifications')
      const r2 = await call(who, 'POST', '/admin/late-justifications', { promotorId: p2Id, visitIds: [v1.id], reasonId, text })
      check(`${label} não usa o justificar pelo promotor`, r.status === 403 && r2.status === 403, { get: r.status, post: r2.status })
    }

    r = await call(admin, 'GET', '/admin/late-justifications')
    const row = (r.data.promotores as any[]).find((p) => p.promotor.id === p2Id)
    check('admin vê os promotores travados, com total e período', r.status === 200 && row?.count === past.length && row.from >= from && row.to < today, row)
    r = await call(admin, 'GET', `/admin/late-justifications/${p2Id}`)
    const listed = (r.data.days as any[]).flatMap((d) => d.visits.map((v: any) => v.id))
    check('admin vê a lista do promotor por dia (a mesma da trava)', r.status === 200 && r.data.promotor.id === p2Id && r.data.count === past.length && listed.length === past.length && r.data.reasons.length > 0, r.data.count)
    const minLen = r.data.justificationMinLength as number
    r = await call(admin, 'GET', `/admin/late-justifications/${adminId}`)
    check('quem não é promotor: 404', r.status === 404, r.status)

    const post = (body: Record<string, unknown>) => call(admin, 'POST', '/admin/late-justifications', { promotorId: p2Id, visitIds: [v1.id], reasonId, text, ...body })
    const untouched = async (ids: string[]) => (await prisma.visit.count({ where: { id: { in: ids }, status: 'PENDENTE', justifiedById: null } })) === ids.length
    if (minLen > 1) {
      r = await post({ text: 'x' })
      check('texto curto recusado', r.status === 422 && r.data.code === 'JUSTIFICATIVA_CURTA', r.data)
    }
    r = await post({ text: '   ' })
    check('texto vazio recusado (mesmo com mínimo 0)', r.status === 400 && (await untouched([v1.id])), r.data)
    r = await post({ reasonId: 'motivo-que-nao-existe' })
    check('motivo inválido recusado', r.status === 400, r.data)
    r = await post({ visitIds: [] })
    check('lista vazia recusada', r.status === 400, r.data)
    r = await post({ visitIds: [v1.id, other.id] })
    check('cliente de outro promotor: recusa tudo (nada é gravado)', r.status === 409 && r.data.code === 'ROTEIRO_MUDOU' && (await untouched([v1.id, other.id])), r.data)
    r = await post({ promotorId: p1Id, visitIds: [v1.id] })
    check('promotor trocado na requisição: recusa', r.status === 409 && (await untouched([v1.id])), r.data)
    r = await post({ promotorId: adminId })
    check('promotor inexistente: 404', r.status === 404, r.data)
    await prisma.setting.upsert({ where: { key: closedKey }, create: { key: closedKey, value: [today.slice(0, 7), v1.date.toISOString().slice(0, 7)] }, update: { value: [today.slice(0, 7), v1.date.toISOString().slice(0, 7)] } })
    r = await post({})
    check('mês fechado: recusa (nada é gravado)', r.status === 409 && r.data.code === 'MES_FECHADO' && (await untouched([v1.id])), r.data)
    await prisma.setting.delete({ where: { key: closedKey } }).catch(() => undefined)

    // Parte dos clientes: grava, aceita e o app continua travado
    r = await post({ visitIds: [v1.id, v1.id] })
    check('justifica parte (ids repetidos contam uma vez) e diz quantos faltam', r.status === 200 && r.data.justified === 1 && r.data.accepted === 1 && r.data.remaining === past.length - 1, r.data)
    const saved = await prisma.visit.findUniqueOrThrow({ where: { id: v1.id }, include: { justificationReview: true } })
    check(
      'a visita fica justificada pelo admin, com motivo, texto e data',
      saved.status === 'JUSTIFICADA' && saved.justifiedById === adminId && saved.justificationReasonId === reasonId && saved.justificationText === text && !!saved.justifiedAt,
      saved,
    )
    check('já entra como Aceita, decidida pelo admin', saved.justificationReview?.decision === 'ACEITA' && saved.justificationReview.decidedById === adminId, saved.justificationReview)
    check('com pendência sobrando, o app continua travado', (await call(promotor2, 'GET', '/promotor/day')).data.lateJustifications === past.length - 1)
    r = await call(promotor2, 'POST', '/promotor/lunch/start', {})
    check('e a API continua recusando as ações do promotor', r.status === 409 && r.data.code === 'JUSTIFICATIVA_PENDENTE', r.data)

    // O app do promotor com a lista antiga: o cliente que o admin justificou é recusado como "a lista mudou"
    r = await call(promotor2, 'POST', '/promotor/late-justifications', { justifications: [{ visitId: v1.id, reasonId, text: 'Texto do promotor depois do admin.' }] })
    check('promotor com a lista antiga recebe "a lista mudou"', r.status === 409 && r.data.code === 'ROTEIRO_MUDOU', r.data)
    r = await post({})
    check('justificar de novo o que já foi justificado é recusado', r.status === 409 && r.data.code === 'ROTEIRO_MUDOU', r.data)

    // O restante, com corte da avaliação depois do 2º dia: o que é anterior ao corte é justificado, mas sem avaliação
    const rest = pastIds.filter((id) => id !== v1.id)
    const cut = addDays(v2.date.toISOString().slice(0, 10), 1)
    const beforeCut = past.filter((v) => v.id !== v1.id && v.date.toISOString().slice(0, 10) < cut).length
    await prisma.setting.upsert({ where: { key: 'justificationReviewFrom' }, create: { key: 'justificationReviewFrom', value: cut }, update: { value: cut } })
    r = await post({ visitIds: rest })
    await prisma.setting.delete({ where: { key: 'justificationReviewFrom' } }).catch(() => undefined)
    check('o restante destrava o promotor', r.status === 200 && r.data.justified === rest.length && r.data.remaining === 0, r.data)
    check('antes do corte da avaliação: justificada, sem decisão', r.data.accepted === rest.length - beforeCut && (await prisma.justificationReview.count({ where: { visitId: v2.id } })) === 0, { accepted: r.data.accepted, beforeCut })
    check('sem pendência, o app destrava', (await call(promotor2, 'GET', '/promotor/day')).data.lateJustifications === 0)
    r = await call(admin, 'GET', '/admin/late-justifications')
    check('o promotor sai da lista dos travados', !(r.data.promotores as any[]).some((p) => p.promotor.id === p2Id), r.data)

    // Na avaliação: aparece quem justificou; o supervisor não muda a decisão do admin
    r = await call(supervisor, 'GET', `/supervisor/justifications?state=aceitas&promotorId=${p2Id}&pageSize=200`)
    const vAfter = past.find((v) => v.date.toISOString().slice(0, 10) >= cut)!
    check('há visita depois do corte para o teste', !!vAfter && vAfter.id !== v1.id)
    const item = (r.data.items as any[]).find((i) => i.id === vAfter.id)
    check('a lista de avaliação mostra quem justificou e a decisão do admin', item?.justifiedBy?.id === adminId && item.review?.decision === 'ACEITA' && item.review.decidedBy.role === 'ADMIN' && item.locked === true, item)
    r = await call(supervisor, 'GET', `/supervisor/justifications?state=todas&promotorId=${p2Id}&pageSize=200`)
    const own = (r.data.items as any[]).find((i) => i.id !== v1.id && !pastIds.includes(i.id))
    check('justificativa feita pelo próprio promotor vem sem "justificada por"', !own || own.justifiedBy === null, own)
    r = await call(supervisor, 'POST', '/supervisor/justifications/decide', { visitIds: [vAfter.id], decision: 'RECUSADA' })
    check('supervisor não muda a decisão do admin', r.status === 409 && r.data.code === 'DECISAO_DO_ADMIN', r.data)
    r = await call(admin, 'POST', '/supervisor/justifications/decide', { visitIds: [vAfter.id], decision: 'RECUSADA', note: 'Revisto.' })
    check('o admin ainda pode mudar para Recusada', r.status === 200, r.data)
    check('outro promotor não foi afetado', await untouched([other.id]))
  }
  if (savedLock) await prisma.setting.update({ where: { key: lockKey }, data: { value: savedLock.value as never } })
  else await prisma.setting.delete({ where: { key: lockKey } }).catch(() => undefined)
  if (savedClosed) await prisma.setting.upsert({ where: { key: closedKey }, create: { key: closedKey, value: savedClosed.value as never }, update: { value: savedClosed.value as never } })
}

console.log('Premiação (cálculo, faixas editáveis, fechamento e planilha)')
{
  const month = '2020-03' // mês antigo e vazio: os números dependem só do que o teste cria
  const day = new Date('2020-03-10T00:00:00Z')
  const p2Id = (await call(promotor2, 'GET', '/auth/me')).data.id as string
  const closedKey = 'premiacaoClosedMonths'
  const configKey = 'premiacaoConfig'
  const savedConfig = await prisma.setting.findUnique({ where: { key: configKey } })
  const adminUser = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } })
  const supUser = await prisma.user.findFirstOrThrow({ where: { role: 'SUPERVISOR' } })
  const vendUser = await prisma.user.findFirstOrThrow({ where: { role: 'VENDEDOR' } })
  const clients = await prisma.client.findMany({ take: 4, orderBy: { createdAt: 'asc' } })
  const reasonId = (await prisma.justificationReason.findFirstOrThrow({ where: { active: true } })).id

  // Limpa restos de uma execução anterior
  await prisma.premiacaoClosing.deleteMany({ where: { month } })
  await prisma.visit.deleteMany({ where: { promotorId: p2Id, date: day } })
  await prisma.workDay.deleteMany({ where: { promotorId: p2Id, date: day } })
  await prisma.setting.delete({ where: { key: closedKey } }).catch(() => undefined)

  const wd = await prisma.workDay.create({ data: { promotorId: p2Id, date: day } })
  const mkVisit = (i: number, status: 'CONCLUIDA' | 'JUSTIFICADA' | 'PENDENTE') =>
    prisma.visit.create({
      data: {
        workDayId: wd.id,
        promotorId: p2Id,
        clientId: clients[i]!.id,
        date: day,
        position: i + 1,
        status,
        ...(status === 'JUSTIFICADA' ? { justificationReasonId: reasonId, justificationText: 'Cliente fechado.', justifiedAt: new Date('2020-03-10T15:00:00Z') } : {}),
      },
    })
  const vDone1 = await mkVisit(0, 'CONCLUIDA')
  await mkVisit(1, 'CONCLUIDA')
  const vJust = await mkVisit(2, 'JUSTIFICADA')
  await mkVisit(3, 'PENDENTE')

  type A = { by: 'vend' | 'sup' | 'admin'; status: 'APROVADA' | 'REPROVADA'; verdict?: 'INCORRETA' | 'CORRETA' }
  const photo = async (audits: A[]) => {
    const ph = await prisma.photo.create({ data: { visitId: vDone1.id, type: 'DEPOIS', path: 'smoke/premiacao.png', takenAt: new Date('2020-03-10T14:00:00Z') } })
    for (const a of audits) {
      const auditor = a.by === 'vend' ? vendUser : a.by === 'sup' ? supUser : adminUser
      const row = await prisma.photoAudit.create({ data: { photoId: ph.id, auditorId: auditor.id, status: a.status } })
      if (a.verdict) await prisma.auditReview.create({ data: { auditId: row.id, supervisorId: supUser.id, verdict: a.verdict } })
    }
  }
  await photo([{ by: 'vend', status: 'REPROVADA' }]) // reprovada: não conta
  await photo([{ by: 'vend', status: 'REPROVADA', verdict: 'INCORRETA' }]) // supervisor conferiu como incorreta: aprovada
  await photo([{ by: 'vend', status: 'REPROVADA' }, { by: 'sup', status: 'APROVADA' }]) // supervisor acima do vendedor: aprovada
  await photo([{ by: 'sup', status: 'APROVADA' }, { by: 'admin', status: 'REPROVADA' }]) // admin acima do supervisor: reprovada
  await photo([{ by: 'vend', status: 'APROVADA' }])
  await photo([{ by: 'vend', status: 'APROVADA' }])
  await photo([{ by: 'vend', status: 'APROVADA' }])
  await photo([]) // ninguém avaliou: ainda não pesa na conta
  // Só as fotos de depois são avaliadas: as de outros tipos não entram na conta, avaliadas ou não
  const otherType = (type: 'ANTES' | 'FACHADA') => prisma.photo.create({ data: { visitId: vDone1.id, type, path: 'smoke/premiacao.png', takenAt: new Date('2020-03-10T14:00:00Z') } })
  const antesAvaliada = await otherType('ANTES')
  await prisma.photoAudit.create({ data: { photoId: antesAvaliada.id, auditorId: adminUser.id, status: 'REPROVADA' } })
  const antesPendente = await otherType('ANTES')
  const fachada = await otherType('FACHADA')

  const rowOf = (r: { data: any }) => (r.data.rows as any[]).find((x) => x.promotor.id === p2Id)

  let r = await call(supervisor, 'GET', `/admin/premiacao?month=${month}`)
  check('supervisor não acessa a premiação', r.status === 403, r.status)
  r = await call(promotor2, 'GET', `/admin/premiacao?month=${month}`)
  check('promotor não acessa a premiação', r.status === 403, r.status)

  r = await call(admin, 'GET', '/admin/premiacao/config')
  check('faixas padrão vêm da imagem da campanha', r.status === 200 && JSON.stringify(r.data.defaults.fotos) === JSON.stringify([{ min: 80, value: 50 }, { min: 90, value: 100 }, { min: 100, value: 150 }]) && JSON.stringify(r.data.defaults.roteiro) === JSON.stringify([{ min: 90, value: 50 }, { min: 95, value: 100 }, { min: 100, value: 150 }]), r.data)
  r = await call(admin, 'PUT', '/admin/premiacao/config', { fotos: [{ min: 80, value: 50 }, { min: 80, value: 60 }], roteiro: [{ min: 90, value: 50 }] })
  check('faixas com o mesmo mínimo são recusadas', r.status === 400, r.data)
  await prisma.setting.delete({ where: { key: configKey } }).catch(() => undefined)

  r = await call(admin, 'GET', `/admin/premiacao?month=${month}`)
  let row = rowOf(r)
  check('fotos: vale o nível mais alto de quem avaliou', r.status === 200 && row?.photos.total === 8 && row.photos.approved === 5 && row.photos.unevaluated === 1 && row.photos.evaluated === 7, row?.photos)
  check('fotos: só as de depois entram (antes e fachada ficam de fora)', row?.photos.total === 8, row?.photos)
  {
    const q = `from=2020-03-10&to=2020-03-10&pageSize=200`
    const ids = (x: { data: any }) => (x.data.items as any[]).map((p) => p.id)
    const pendRes = await call(admin, 'GET', `/admin/photos?status=pendentes&promotorId=${p2Id}&${q}`)
    const pend = ids(pendRes)
    const all = ids(await call(admin, 'GET', `/admin/photos?status=todas&promotorId=${p2Id}&${q}`))
    const meAdmin = (await call(admin, 'GET', '/auth/me')).data.id as string
    const expected = await prisma.photo.count({ where: { visitId: vDone1.id, type: 'DEPOIS', audits: { none: { auditorId: meAdmin } } } })
    check('painel: pendentes só com fotos de depois', pend.length === expected && expected > 0 && (pendRes.data.items as any[]).every((p) => p.type === 'DEPOIS'), { pend: pend.length, expected })
    check('painel: "todas" continua mostrando antes e fachada', all.includes(antesPendente.id) && all.includes(fachada.id) && all.includes(antesAvaliada.id), all.length)
    const appPend = ids(await call(admin, 'GET', `/audit/photos?status=pendentes&${q}`))
    const appAll = ids(await call(admin, 'GET', `/audit/photos?status=todas&${q}`))
    const vendAudit = await prisma.photoAudit.create({ data: { photoId: fachada.id, auditorId: vendUser.id, status: 'REPROVADA', justification: 'Fachada escura' } })
    const vPend = ids(await call(supervisor, 'GET', `/supervisor/vendor-audits?state=pendentes&vendedorId=${vendUser.id}`))
    const vAll = ids(await call(supervisor, 'GET', `/supervisor/vendor-audits?state=todas&vendedorId=${vendUser.id}&pageSize=200`))
    check('conferência do supervisor: auditoria de foto que não é de depois não fica pendente', !vPend.includes(vendAudit.id) && vAll.includes(vendAudit.id), { vPend: vPend.length, vAll: vAll.length })
    check('app: pendentes sem antes e fachada, "todas" com elas', !appPend.includes(antesPendente.id) && !appPend.includes(fachada.id) && appAll.includes(antesPendente.id) && appAll.includes(fachada.id), { appPend: appPend.length, appAll: appAll.length })
  }
  check('roteiro: total, recusadas e não feitos', row?.route.total === 4 && row.route.done === 2 && row.route.awaiting === 1 && row.route.notDone === 1 && row.route.refused === 0, row?.route)
  check('justificativa pendente ainda não desconta (aderência 75%)', row?.route.pct === 75, row?.route.pct)
  check('abaixo da menor faixa: R$ 0', row?.photos.prize === 0 && row.route.prize === 0 && row.total === 0, row)
  check('traz as justificativas pendentes do mês', r.data.pendingJustifications === 1 && r.data.status === 'ABERTO', r.data.pendingJustifications)
  // Justificativa anterior ao início da avaliação não aparece na lista, então não pode bloquear o fechamento do mês
  await prisma.setting.upsert({ where: { key: 'justificationReviewFrom' }, create: { key: 'justificationReviewFrom', value: '2020-04-01' }, update: { value: '2020-04-01' } })
  r = await call(admin, 'GET', `/admin/premiacao?month=${month}`)
  check('justificativa anterior ao corte não bloqueia o fechamento nem conta como aguardando', r.data.pendingJustifications === 0 && rowOf(r)?.route.awaiting === 0, { pending: r.data.pendingJustifications, row: rowOf(r)?.route })
  await prisma.setting.delete({ where: { key: 'justificationReviewFrom' } })

  r = await call(admin, 'PUT', '/admin/premiacao/config', { fotos: [{ min: 50, value: 70 }, { min: 90, value: 100 }], roteiro: [{ min: 60, value: 40 }] })
  check('admin edita as faixas', r.status === 200, r.data)
  r = await call(admin, 'GET', `/admin/premiacao?month=${month}`)
  row = rowOf(r)
  check('o prêmio de fotos segue a faixa editada (5 de 7 avaliadas = 71,4% = R$ 70)', Math.abs((row?.photos.pct ?? 0) - 71.428571) < 0.001 &&row.photos.prize === 70 && row.photos.tierMin === 50, row?.photos)
  check('o prêmio de roteiro segue a faixa editada (75% = R$ 40)', row?.route.prize === 40 && row.total === 110, row?.route)

  r = await call(admin, 'POST', '/admin/premiacao/close', { month: todayIn().slice(0, 7) })
  check('não fecha o mês corrente', r.status === 400 && r.data.code === 'MES_NAO_TERMINOU', r.data)
  r = await call(admin, 'POST', '/admin/premiacao/close', { month })
  check('não fecha com justificativa sem avaliação', r.status === 409 && r.data.code === 'JUSTIFICATIVAS_PENDENTES', r.data)

  r = await call(supervisor, 'POST', '/supervisor/justifications/decide', { visitIds: [vJust.id], decision: 'RECUSADA' })
  check('justificativa recusada', r.status === 200, r.data)
  r = await call(admin, 'GET', `/admin/premiacao?month=${month}`)
  row = rowOf(r)
  check('a recusada desconta da aderência (50%)', row?.route.refused === 1 && row.route.pct === 50 && row.route.prize === 0 && row.total === 70, row?.route)

  r = await call(admin, 'POST', '/admin/premiacao/close', { month })
  check('fecha o mês', r.status === 200 && r.data.status === 'FECHADO' && r.data.closing?.closedBy?.name, r.data)
  const list = (await prisma.setting.findUnique({ where: { key: closedKey } }))?.value as string[] | undefined
  check('o mês entra na lista de meses fechados', !!list?.includes(month), list)
  r = await call(admin, 'POST', '/supervisor/justifications/decide', { visitIds: [vJust.id], decision: 'ACEITA' })
  check('mês fechado trava as decisões', r.status === 409 && r.data.code === 'MES_FECHADO', r.data)
  r = await call(admin, 'POST', '/admin/premiacao/close', { month })
  check('não fecha duas vezes', r.status === 409, r.data)

  await call(admin, 'PUT', '/admin/premiacao/config', { fotos: [{ min: 10, value: 999 }], roteiro: [{ min: 10, value: 999 }] })
  r = await call(admin, 'GET', `/admin/premiacao?month=${month}`)
  check('mês fechado não muda nem com as faixas editadas depois', r.data.status === 'FECHADO' && rowOf(r)?.total === 70 && r.data.totals.total >= 70 && r.data.config.fotos[0].value === 70, r.data.totals)

  r = await call(admin, 'GET', `/admin/premiacao/export?month=${month}`)
  const bytes = r.status === 200 ? new Uint8Array(r.data as ArrayBuffer) : new Uint8Array()
  check('exporta a planilha (.xlsx)', r.status === 200 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes.length > 3000, { status: r.status, size: bytes.length })

  r = await call(supervisor, 'POST', '/admin/premiacao/reopen', { month })
  check('supervisor não reabre', r.status === 403, r.status)
  r = await call(admin, 'POST', '/admin/premiacao/reopen', { month })
  check('admin reabre o mês', r.status === 200 && r.data.status === 'ABERTO' && !!r.data.reopened?.reopenedAt, r.data)
  check('o mês sai da lista de fechados', !((await prisma.setting.findUnique({ where: { key: closedKey } }))?.value as string[] | undefined)?.includes(month))
  r = await call(admin, 'POST', '/supervisor/justifications/decide', { visitIds: [vJust.id], decision: 'ACEITA' })
  check('reaberto, as decisões voltam a poder mudar', r.status === 200, r.data)
  r = await call(admin, 'POST', '/admin/premiacao/reopen', { month })
  check('não reabre o que não está fechado', r.status === 404, r.data)

  // Cards do promotor (mês corrente, até ontem)
  const cur = todayIn().slice(0, 7)
  await prisma.setting.upsert({ where: { key: configKey }, create: { key: configKey, value: { fotos: [{ min: 50, value: 70 }], roteiro: [{ min: 60, value: 40 }] } }, update: { value: { fotos: [{ min: 50, value: 70 }], roteiro: [{ min: 60, value: 40 }] } } })
  r = await call(promotor2, 'GET', '/promotor/premiacao')
  const card = r.data
  const panel = rowOf(await call(admin, 'GET', `/admin/premiacao?month=${cur}`))
  check('card do promotor responde com o mês corrente', r.status === 200 && card.month === cur && typeof card.current === 'number', r.data)
  check('card bate com o painel (fotos, roteiro e valor)', card.photos.pct === (panel?.photos.pct ?? null) && card.route.pct === (panel?.route.pct ?? null) && card.current === (panel?.total ?? 0), { card, panel })
  check('card usa as faixas editadas (máximo R$ 110)', card.max.total === 110 && card.max.fotos === 70 && card.max.roteiro === 40, card.max)
  check('card não revela a decisão das justificativas', !JSON.stringify(card).match(/refused|accepted|awaiting|aceita|recusada/i), Object.keys(card.route))
  r = await call(supervisor, 'GET', '/promotor/premiacao')
  check('supervisor não acessa o card do promotor', r.status === 403, r.status)

  // Limpeza
  await prisma.premiacaoClosing.deleteMany({ where: { month } })
  await prisma.visit.deleteMany({ where: { promotorId: p2Id, date: day } })
  await prisma.workDay.deleteMany({ where: { id: wd.id } })
  await prisma.setting.delete({ where: { key: closedKey } }).catch(() => undefined)
  if (savedConfig) await prisma.setting.update({ where: { key: configKey }, data: { value: savedConfig.value as any } })
  else await prisma.setting.delete({ where: { key: configKey } }).catch(() => undefined)
}

console.log('Endereço do promotor')
{
  const address = { zip: '41.820-020', street: '  Rua   das Flores ', number: '120', complement: '', district: 'Pituba', city: 'Salvador', state: 'ba' }
  r = await call(admin, 'POST', '/admin/users', { name: 'Promotor Endereço', login: 'teste.endereco', password: '123456', role: 'PROMOTOR', areas: [{ state: 'BA', city: 'Salvador' }], address })
  const a = r.data.address
  check(
    'promotor criado com endereço (CEP só com dígitos, espaços e vazios limpos, UF maiúscula)',
    r.status === 200 && a?.zip === '41820020' && a.street === 'Rua das Flores' && a.complement === null && a.state === 'BA',
    r.data,
  )
  const id = r.data.id
  r = await call(admin, 'PATCH', `/admin/users/${id}`, { address: { ...address, zip: '4182' } })
  check('CEP incompleto recusado', r.status === 400, r.data)
  r = await call(admin, 'PATCH', `/admin/users/${id}`, { address: { ...address, state: 'XX' } })
  check('UF do endereço inválida recusada', r.status === 400, r.data)
  r = await call(admin, 'PATCH', `/admin/users/${id}`, { phone: '71 99999-0000' })
  check('editar sem mandar o endereço mantém o atual', r.status === 200 && r.data.address?.street === 'Rua das Flores', r.data)
  r = await call(admin, 'GET', '/admin/users?search=teste.endereco')
  check('lista do administrador traz o endereço', r.data[0]?.address?.district === 'Pituba', r.data)
  r = await call(supervisor, 'GET', '/admin/users?search=teste.endereco')
  check('supervisor não recebe o endereço', r.status === 200 && r.data.length === 1 && !('address' in r.data[0]), r.data)
  r = await call(admin, 'PATCH', `/admin/users/${id}`, { address: { zip: '', street: '', number: '', complement: '', district: '', city: '', state: '' } })
  check('endereço todo vazio vira sem endereço', r.status === 200 && r.data.address === null, r.data)
  r = await call(admin, 'PATCH', `/admin/users/${id}`, { address })
  r = await call(admin, 'PATCH', `/admin/users/${id}`, { role: 'VENDEDOR', active: false })
  check('quem deixa de ser promotor perde o endereço', r.status === 200 && r.data.address === null, r.data)
  r = await call(admin, 'POST', '/admin/users', { name: 'Supervisor Endereço', login: 'teste.endereco.sup', password: '123456', role: 'SUPERVISOR', areas: [{ state: 'BA', city: 'Salvador' }], address })
  check('endereço ignorado fora do perfil promotor', r.status === 200 && r.data.address === null, r.data)
  await call(admin, 'PATCH', `/admin/users/${r.data.id}`, { active: false })
}

console.log('Ida e volta de casa no km')
{
  const pid = (await call(admin, 'GET', '/admin/users?search=promotor1')).data[0].id
  const reportOf = async () => (await call(admin, 'GET', `/admin/reports/visits?from=${addDays(today, -3)}&to=${today}`)).data
  const earlier = (await reportOf()).days.find((d: any) => d.promotor.id === pid && !d.gpsPending && d.gpsKm != null)
  const home = { latitude: -12.95, longitude: -38.45 }
  r = await call(admin, 'PATCH', `/admin/users/${pid}`, { address: { street: 'Rua Teste', number: '1', city: 'Salvador', state: 'BA', ...home } })
  check('casa marcada no cadastro do promotor', r.status === 200 && r.data.address?.latitude === home.latitude && r.data.address.longitude === home.longitude, r.data)
  r = await call(admin, 'PATCH', `/admin/users/${pid}`, { address: { city: 'Salvador', state: 'BA', latitude: -12.95 } })
  check('latitude da casa sem a longitude recusada', r.status === 400, r.data)

  // Valendo daqui para frente: o dia já calculado não ganha a ida e a volta
  await computePendingGpsKm(new Date(Date.now() + 10 * 60_000))
  const kept = (await reportOf()).days.find((d: any) => d.promotor.id === pid && d.date === earlier?.date)
  check('dia calculado antes de marcar a casa continua sem a ida e a volta', !!kept && kept.homeKm === null && kept.totalKm === kept.travelKm, kept)

  // O mesmo dia calculado de novo (como numa reabertura), agora com a casa: sem servidor de rotas, em linha reta
  const wd = await prisma.workDay.findUniqueOrThrow({
    where: { promotorId_date: { promotorId: pid, date: toDbDate(earlier.date) } },
    include: { visits: { where: { status: { not: 'CANCELADA' } }, include: { client: true, sessions: true } } },
  })
  await prisma.visitSession.updateMany({ where: { visit: { workDayId: wd.id } }, data: { gpsMeters: null, gpsEstimatedMeters: null } })
  await prisma.workDay.update({ where: { id: wd.id }, data: { gpsKmAt: null, gpsKmMode: null } })
  await computeDayGpsKm(wd.id)
  const sessions = wd.visits.flatMap((v) => v.sessions.map((s) => ({ ...s, client: v.client })))
  const leftAt = (s: (typeof sessions)[number]) => s.checkoutAt ?? s.checkinAt
  const first = sessions.reduce((a, b) => (b.checkinAt < a.checkinAt ? b : a))
  const last = sessions.reduce((a, b) => (leftAt(b) > leftAt(a) ? b : a))
  const fromHomeKm = (c: { latitude: number | null; longitude: number | null }) => distanceMeters(home.latitude, home.longitude, c.latitude!, c.longitude!) / 1000
  let report = await reportOf()
  const day = report.days.find((d: any) => d.promotor.id === pid && d.date === earlier.date)
  check(
    'ida da casa até o primeiro cliente e volta do último até a casa',
    !!day && Math.abs(day.homeToFirstKm - fromHomeKm(first.client)) < 0.06 && Math.abs(day.lastToHomeKm - fromHomeKm(last.client)) < 0.06,
    { dia: day && { ida: day.homeToFirstKm, volta: day.lastToHomeKm }, esperado: { ida: fromHomeKm(first.client), volta: fromHomeKm(last.client) } },
  )
  check('km total do dia = entre clientes (rota) + ida e volta de casa', day?.homeKm > 0 && Math.abs(day.totalKm - (day.travelKm + day.homeKm)) < 0.06, day)
  const summary = report.summary.find((s: any) => s.promotor.id === pid)
  check('resumo por promotor soma a ida e a volta de casa', summary?.totalHomeKm >= day?.homeKm && summary.totalKm >= day.totalKm, summary)

  // Quilometragem do dia: o administrador vê onde fica a casa; o supervisor, só o km
  r = await call(admin, 'GET', `/admin/km/day?promotorId=${pid}&date=${earlier.date}`)
  const h = r.data.home
  check(
    'quilometragem: ida e volta de casa no trajeto do dia, com a casa no mapa',
    r.status === 200 && h?.point?.[0] === home.latitude && Math.abs(h.toFirstKm - day.homeToFirstKm) < 0.06 && h.first.visitId === first.visitId && h.last.visitId === last.visitId,
    h,
  )
  r = await call(supervisor, 'GET', `/admin/km/day?promotorId=${pid}&date=${earlier.date}`)
  check('quilometragem: supervisor vê o km de casa sem onde fica a casa', r.status === 200 && r.data.home?.point === null && r.data.home.first.point === null && r.data.home.toFirstKm != null, r.data.home)

  // A casa do cálculo fica gravada no dia: mudar o cadastro depois não mexe no km já calculado
  r = await call(admin, 'PATCH', `/admin/users/${pid}`, { address: null })
  check('apagar o endereço apaga a casa no mapa', r.status === 200 && r.data.address === null, r.data)
  report = await reportOf()
  const after = report.days.find((d: any) => d.promotor.id === pid && d.date === earlier.date)
  check('km de casa já calculado não muda com o cadastro', after?.homeKm === day?.homeKm, { antes: day?.homeKm, depois: after?.homeKm })
}

console.log('Quilometragem do mês (previsto pago antes e acerto)')
{
  const pid = (await call(admin, 'GET', '/admin/users?search=promotor1')).data[0].id
  const round1 = (n: number) => Math.round(n * 10) / 10
  const same = (a: number, b: number) => Math.abs(a - b) < 0.001
  const monthAfter = (month: string) => {
    const [y, m] = month.split('-').map(Number) as [number, number]
    return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  }
  const monthOf = (token: string, month: string, promotorId?: string) => call(token, 'GET', `/admin/km/month?month=${month}${promotorId ? `&promotorId=${promotorId}` : ''}`)
  const rowOf = (data: any) => data.rows?.find((x: any) => x.promotor.id === pid)
  const kmBetween = (a: { latitude: number | null; longitude: number | null }, b: { latitude: number | null; longitude: number | null }) =>
    round1(distanceMeters(a.latitude!, a.longitude!, b.latitude!, b.longitude!) / 1000)

  // Um dia já feito e com o km fechado; o mês dele faz o papel do mês pago antes, e o seguinte, o do próximo pagamento
  const done = (await call(admin, 'GET', `/admin/reports/visits?from=${addDays(today, -3)}&to=${addDays(today, -1)}&promotorId=${pid}`)).data.days.find(
    (d: any) => d.workStart && d.totalKm != null,
  )
  const paid: string = done.date.slice(0, 7)
  const next = monthAfter(paid)

  r = await monthOf(admin, next)
  const open = rowOf(r.data)
  check(
    'mês em aberto: previsto pelo roteiro fixo, sem acerto enquanto o mês anterior não tem previsão fechada',
    r.status === 200 && r.data.status === 'ABERTO' && open?.planned.days > 0 && open.planned.km > 0 && open.adjustment.days === 0 && open.payKm === open.planned.km && r.data.previous.closed === false && open.details === null,
    { status: r.status, linha: open, anterior: r.data.previous },
  )

  // Um dia do previsto conferido na mão: os clientes do roteiro na ordem cadastrada, em linha reta (o teste roda sem servidor de rotas)
  r = await monthOf(admin, next, pid)
  const pontuais = new Set((await prisma.scheduledVisit.findMany({ where: { promotorId: pid }, select: { date: true } })).map((s) => s.date.toISOString().slice(0, 10)))
  const d0 = rowOf(r.data)?.details?.days.find((d: any) => d.plannedClients.length > 1 && !pontuais.has(d.date))
  const plan = await planRouteDay(prisma, pid, d0.date)
  const located = await prisma.client.findMany({ where: { id: { in: plan.map((p) => p.clientId) } } })
  const inOrder = plan.map((p) => located.find((c) => c.id === p.clientId)!)
  const expected = round1(inOrder.slice(1).reduce((total, c, i) => total + kmBetween(inOrder[i]!, c), 0))
  check(
    'previsto do dia: clientes do roteiro na ordem cadastrada, pelo caminho mais curto de um ao seguinte',
    same(d0.plannedKm, expected) && d0.plannedClients.join('|') === inOrder.map((c) => c.name).join('|') && d0.state === 'por_vir' && d0.executedKm === null && rowOf(r.data).home === false,
    { dia: d0, esperado: expected },
  )

  const home = { latitude: -12.95, longitude: -38.45 }
  await call(admin, 'PATCH', `/admin/users/${pid}`, { address: { street: 'Rua Teste', number: '1', city: 'Salvador', state: 'BA', ...home } })
  r = await monthOf(admin, next, pid)
  const withHome = rowOf(r.data)
  const d0Home = withHome?.details.days.find((d: any) => d.date === d0.date)
  const homeKm = round1(kmBetween(home, inOrder[0]!) + kmBetween(inOrder.at(-1)!, home))
  check('com a casa marcada, o previsto soma a ida e a volta de casa', withHome?.home === true && same(d0Home?.plannedKm, round1(expected + homeKm)), { dia: d0Home, esperado: round1(expected + homeKm) })

  check('supervisor vê o mês da equipe', rowOf((await monthOf(supervisor, next)).data)?.planned.km === withHome.planned.km)
  check('supervisor não fecha o mês', (await call(supervisor, 'POST', '/admin/km/month/close', { month: next })).status === 403)
  check('supervisor de outra equipe não vê promotor nenhum', (await monthOf(supervisor2, next)).data.rows?.length === 0)
  check('promotor não abre a quilometragem do mês', (await monthOf(promotor, next)).status === 403)
  check('mês em formato inválido recusado', (await monthOf(admin, '2026-13')).status === 400)

  // Fechar grava o previsto: mudar o cadastro depois (aqui, a casa) muda o mês em aberto e não o fechado
  r = await call(admin, 'POST', '/admin/km/month/close', { month: paid })
  const closedRow = rowOf(r.data)
  check('fechar o mês grava o previsto', r.status === 200 && r.data.status === 'FECHADO' && closedRow?.planned.km > 0 && closedRow.home === true && !!r.data.closing?.closedBy?.name && r.data.through === addDays(today, -1), {
    status: r.status,
    linha: closedRow,
    fechamento: r.data.closing,
  })
  r = await call(admin, 'POST', '/admin/km/month/close', { month: paid })
  check('mês já fechado não fecha de novo', r.status === 409 && r.data.code === 'MES_FECHADO', r.data)
  await call(admin, 'PATCH', `/admin/users/${pid}`, { address: null })
  const frozen = rowOf((await monthOf(admin, paid)).data)
  const live = rowOf((await monthOf(admin, next)).data)
  check(
    'o previsto do mês fechado não muda; o do mês em aberto acompanha o cadastro',
    frozen?.planned.km === closedRow.planned.km && frozen.home === true && live?.home === false && live.planned.km < withHome.planned.km,
    { fechado: frozen?.planned, aberto: live?.planned, antes: withHome.planned },
  )

  // O acerto do próximo pagamento: os dias do mês fechado que já passaram, com o executado da tela de quilometragem
  r = await monthOf(admin, next, pid)
  const adj = rowOf(r.data)
  const adjDays: any[] = adj?.details.adjustment ?? []
  const adjDay = adjDays.find((d) => d.date === done.date)
  const paidDetail = rowOf((await monthOf(admin, paid, pid)).data)
  const plannedThen = paidDetail?.details.days.find((d: any) => d.date === done.date)
  check(
    'acerto: o executado do dia é o km do dia da quilometragem, comparado com o previsto gravado',
    !!adjDay && adjDay.executedKm === done.totalKm && adjDay.plannedKm === plannedThen?.plannedKm && same(adjDay.diffKm, round1(done.totalKm - (adjDay.plannedKm ?? 0))) && adjDay.settledIn === null && adjDay.state === 'feito',
    { acerto: adjDay, previsto: plannedThen, executado: done.totalKm },
  )
  check(
    'acerto: só dias que já passaram, e os clientes do dia fecham com o previsto e o executado',
    adjDays.length > 0 &&
      adjDays.every((d) => d.date < today && d.date.slice(0, 7) === paid) &&
      adjDays.filter((d) => d.state === 'feito').every((d) => d.plannedClients.length - d.missed.length === d.executedClients.length - d.added.length),
    adjDays.map((d) => ({ dia: d.date, estado: d.state, previstos: d.plannedClients.length, faltaram: d.missed.length, feitos: d.executedClients.length, aMais: d.added.length })),
  )
  const idle = adjDays.find((d) => d.state === 'nao_trabalhou' && d.plannedKm > 0)
  check('acerto: dia previsto e sem atendimento desconta o previsto inteiro', !idle || (idle.executedKm === 0 && same(idle.diffKm, -idle.plannedKm) && idle.missed.length === idle.plannedClients.length), idle)
  check(
    'a pagar = previsto do mês + acerto',
    r.data.previous.closed === true && adj.adjustment.days === adjDays.filter((d) => d.executedKm != null).length && same(adj.adjustment.diffKm, round1(adj.adjustment.executedKm - adj.adjustment.plannedKm)) && same(adj.payKm, round1(adj.planned.km + adj.adjustment.diffKm)),
    { previsto: adj?.planned, acerto: adj?.adjustment, pagar: adj?.payKm },
  )
  const check0 = paidDetail?.check
  check('mês fechado: conferência dos dias que já passaram (previsto x executado até ontem)', !!check0 && check0.days > 0 && same(check0.diffKm, round1(check0.executedKm - check0.plannedKm)) && check0.settledDays === 0, check0)

  // Fechar o mês seguinte grava o acerto; cada dia entra num pagamento só
  r = await call(admin, 'POST', '/admin/km/month/close', { month: next })
  const paidRow = rowOf(r.data)
  check(
    'fechar o mês seguinte grava o acerto dos dias já feitos',
    r.status === 200 && r.data.status === 'FECHADO' && paidRow?.adjustment.days === adj.adjustment.days && paidRow.adjustment.diffKm === adj.adjustment.diffKm && paidRow.payKm === adj.payKm && paidRow.adjustment.pendingDays === 0,
    { status: r.status, gravado: paidRow?.adjustment, antes: adj.adjustment },
  )
  const settledDay = rowOf((await monthOf(admin, paid, pid)).data)?.details.days.find((d: any) => d.date === done.date)
  check('o dia acertado mostra em que pagamento entrou', settledDay?.settledIn === next && settledDay.executedKm === done.totalKm && settledDay.state === 'feito', settledDay)
  const later = rowOf((await monthOf(admin, monthAfter(next), pid)).data)
  check('dia já acertado não entra no acerto de outro mês', !(later?.details.adjustment ?? []).some((d: any) => adjDays.some((a) => a.executedKm != null && a.date === d.date)), later?.details.adjustment)
  const closedDetail = rowOf((await monthOf(admin, next, pid)).data)
  check(
    'mês fechado: os dias do acerto vêm dos números gravados',
    closedDetail?.details.adjustment.length === adj.adjustment.days && closedDetail.details.adjustment.every((d: any) => d.settledIn === next) && closedDetail.payKm === adj.payKm,
    closedDetail?.adjustment,
  )

  // Reabrir: primeiro o pagamento que usou a previsão no acerto, depois o mês da previsão
  r = await call(admin, 'POST', '/admin/km/month/reopen', { month: paid })
  check('mês com a previsão já usada num acerto não reabre', r.status === 409 && r.data.code === 'PREVISAO_USADA' && r.data.details?.months?.join() === next, r.data)
  check('supervisor não reabre o mês', (await call(supervisor, 'POST', '/admin/km/month/reopen', { month: next })).status === 403)
  r = await call(admin, 'POST', '/admin/km/month/reopen', { month: next })
  check('reabrir o mês devolve os dias dele ao acerto', r.status === 200 && r.data.status === 'ABERTO' && !!r.data.reopened && rowOf(r.data)?.adjustment.days === adj.adjustment.days, { status: r.status, linha: rowOf(r.data)?.adjustment })
  r = await call(admin, 'POST', '/admin/km/month/reopen', { month: paid })
  const noBase = rowOf((await monthOf(admin, next)).data)
  check('reaberto o mês da previsão, não há mais o que acertar', r.status === 200 && r.data.status === 'ABERTO' && noBase?.adjustment.days === 0, { status: r.status, linha: noBase?.adjustment })
  check('mês em aberto não tem o que reabrir', (await call(admin, 'POST', '/admin/km/month/reopen', { month: paid })).status === 404)

  // Fechamento automático, com a hora controlada: o mês `next` vira o corrente
  const at = (date: string, hour: number) => new Date(localDayRange(date).start.getTime() + hour * 3_600_000)
  const [day1, day2, day6] = [`${next}-01`, `${next}-02`, `${next}-06`]
  const activeOf = (month: string) => prisma.kmClosing.count({ where: { month, reopenedAt: null } })
  await call(admin, 'POST', '/admin/km/month/close', { month: paid })
  check('o mês não fecha sozinho antes das 6h do dia 1º', (await closeDueKmMonth(at(day1, 5.9))) === null && (await activeOf(next)) === 0)
  check('nem depois do dia 5', (await closeDueKmMonth(at(day6, 8))) === null && (await activeOf(next)) === 0)
  check('o mês fecha sozinho no dia 1º', (await closeDueKmMonth(at(day1, 6))) === next && (await activeOf(next)) === 1)
  r = await monthOf(admin, next, pid)
  const auto = rowOf(r.data)
  check(
    'fechamento automático: sem usuário, com o acerto do mês anterior até o último dia',
    r.data.status === 'FECHADO' && r.data.closing?.closedBy === null && r.data.through === addDays(day1, -1) && auto?.planned.km > 0 && auto.adjustment.days >= adj.adjustment.days && auto.details.adjustment.every((d: any) => d.date.slice(0, 7) === paid),
    { status: r.data.status, fechamento: r.data.closing, ate: r.data.through, acerto: auto?.adjustment },
  )
  check('mês já fechado não fecha sozinho de novo', (await closeDueKmMonth(at(day2, 8))) === null && (await activeOf(next)) === 1)
  // Reaberto antes de o mês começar (agora): fecha no dia 1º. Reaberto depois de começado: espera o administrador
  await call(admin, 'POST', '/admin/km/month/reopen', { month: next })
  if (today < day1) check('mês reaberto antes de começar fecha sozinho no dia 1º', (await closeDueKmMonth(at(day1, 6))) === next)
  if (today < day1) await call(admin, 'POST', '/admin/km/month/reopen', { month: next })
  await prisma.kmClosing.updateMany({ where: { month: next, reopenedAt: { not: null } }, data: { reopenedAt: at(day1, 10) } })
  check('mês reaberto depois de começado não fecha sozinho', (await closeDueKmMonth(at(day2, 8))) === null && (await activeOf(next)) === 0)
  await call(admin, 'POST', '/admin/km/month/reopen', { month: paid })
}

console.log('Modo offline (ação feita sem internet e enviada depois)')
{
  // Token montado aqui: o login tem limite de tentativas por minuto, e este teste já usa todas
  const tokenFor = (user: { id: string; role: string; name: string }) => {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const iat = Math.floor(Date.now() / 1000)
    const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: user.id, role: user.role, name: user.name, iat, exp: iat + 3600 })}`
    return `${body}.${createHmac('sha256', env.jwtSecret).update(body).digest('base64url')}`
  }
  const created = await call(admin, 'POST', '/admin/users', { name: 'Promotor Offline', login: 'teste.offline', password: '123456', role: 'PROMOTOR', supervisorId, areas: [{ state: 'BA', city: 'Salvador' }] })
  const offId: string = created.status === 200 ? created.data.id : (await call(admin, 'GET', '/admin/users?search=teste.offline')).data[0].id
  const off = tokenFor({ id: offId, role: 'PROMOTOR', name: 'Promotor Offline' })
  const located = (await call(admin, 'GET', '/admin/clients?pageSize=200&located=true&state=BA&city=Salvador')).data.items as any[]
  const [ca, cb, cc, cExtra] = located.filter((c) => !c.geofenceExempt && c.active)
  await call(admin, 'PUT', `/admin/routes/${offId}`, { days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, clientIds: [ca.id, cb.id, cc.id] })) })

  const lockKey = 'justificationLockFrom'
  const savedLock = await prisma.setting.findUnique({ where: { key: lockKey } })
  const today = todayIn()
  const yesterday = addDays(today, -1)
  await prisma.setting.upsert({ where: { key: lockKey }, create: { key: lockKey, value: addDays(today, -3) }, update: { value: addDays(today, -3) } })

  /** Horário (ISO) a tantos minutos da meia-noite do dia, no fuso da operação. */
  const at = (date: string, minutes: number) => new Date(localDayRange(date).start.getTime() + minutes * 60_000).toISOString()
  const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null)
  const opId = () => `smoke-${randomUUID()}`
  /** Cabeçalhos da ação feita offline naquele horário. */
  const offline = (date: string, minutes: number, id = opId()) => ({ 'X-Occurred-At': at(date, minutes), 'X-Op-Id': id })
  const newId = () => randomUUID().replace(/-/g, '').slice(0, 24)

  // O dia de ontem existe no servidor (gerado sozinho) e ninguém atendeu: para o servidor, 3 clientes "não feitos"
  const yDay = await ensureWorkDay(offId, yesterday)
  const [y1, y2, y3] = await prisma.visit.findMany({ where: { workDayId: yDay.id }, include: { client: true }, orderBy: { position: 'asc' } })
  const yWorkDay = () => prisma.workDay.findUniqueOrThrow({ where: { id: yDay.id } })
  let d = await call(off, 'GET', '/promotor/day')
  check('ontem sem atendimento trava o app hoje', d.status === 200 && d.data.lateJustifications === 3, d.data.lateJustifications)
  r = await call(off, 'POST', '/promotor/lunch/start', {})
  check('a ação feita agora continua travada', r.status === 409 && r.data.code === 'JUSTIFICATIVA_PENDENTE', r.data)

  // Check-in de ontem às 9h, enviado hoje
  const op1 = opId()
  const checkinY1 = () => call(off, 'POST', `/promotor/visits/${y1!.id}/checkin`, checkinForm(near(y1!.client as any), { clientId: y1!.clientId, takenAt: at(yesterday, 539) }), offline(yesterday, 540, op1))
  r = await checkinY1()
  check('check-in feito ontem sem internet entra hoje, passando pela trava', r.status === 200 && r.data.status === 'EM_ATENDIMENTO', r.data)
  check('o check-in fica com o horário do celular', iso(r.data.checkinAt) === at(yesterday, 540), r.data.checkinAt)
  check('a foto da fachada fica com o horário em que foi tirada', iso(r.data.photos?.find((p: any) => p.type === 'FACHADA')?.takenAt) === at(yesterday, 539), r.data.photos)
  check('o roteiro de ontem começou no horário do check-in', (await yWorkDay()).startedAt?.toISOString() === at(yesterday, 540))
  const repeated = await checkinY1()
  check(
    'a mesma ação reenviada devolve a resposta guardada, sem executar de novo',
    repeated.status === 200 && repeated.data.id === y1!.id && (await prisma.visitSession.count({ where: { visitId: y1!.id } })) === 1 && (await prisma.photo.count({ where: { visitId: y1!.id } })) === 1,
    repeated.data,
  )
  const savedOp = await prisma.clientOp.findUnique({ where: { id: op1 } })
  check('a ação fica registrada com o horário do celular', savedOp?.status === 200 && savedOp.occurredAt?.toISOString() === at(yesterday, 540), savedOp)

  // Foto com id do app: sem a foto de antes e sem produtos (o app já conferiu a sequência com as regras que tinha)
  const photoId = newId()
  const sendPhoto = () =>
    call(off, 'POST', `/promotor/visits/${y1!.id}/photos`, photoForm({ type: 'DEPOIS', id: photoId, takenAt: at(yesterday, 545) }, 'DEPOIS'), offline(yesterday, 545))
  r = await sendPhoto()
  check('foto tirada offline entra com o id do app e o horário do celular', r.status === 200 && r.data.id === photoId && iso(r.data.takenAt) === at(yesterday, 545), r.data)
  r = await sendPhoto()
  check('a mesma foto enviada como outra ação não duplica', r.status === 200 && r.data.id === photoId && (await prisma.photo.count({ where: { visitId: y1!.id, type: 'DEPOIS' } })) === 1, r.data)

  // Ruptura: vale a lista que o promotor viu no celular
  const someProduct = await prisma.product.findFirstOrThrow({ where: { active: true } })
  r = await call(off, 'POST', `/promotor/visits/${y1!.id}/rupture/confirm`, { productIds: [someProduct.id, 'produto-que-nao-existe'] }, offline(yesterday, 550))
  check(
    'ruptura confirmada offline grava a lista do celular (produto que sumiu fica de fora)',
    r.status === 200 && r.data.ruptures?.length === 1 && r.data.ruptures[0].id === someProduct.id && iso(r.data.ruptureConfirmedAt) === at(yesterday, 550),
    r.data.ruptures,
  )

  // Check-out de ontem: o km do dia, se já tinha sido calculado, é apagado para ser refeito
  await prisma.workDay.update({ where: { id: yDay.id }, data: { gpsKmAt: new Date(), gpsKmMode: 'linha_reta' } })
  r = await call(off, 'POST', `/promotor/visits/${y1!.id}/checkout`, { ...near(y1!.client as any), lunchStarted: false }, offline(yesterday, 580))
  check('check-out de ontem com o horário do celular', r.status === 200 && r.data.status === 'CONCLUIDA' && iso(r.data.checkoutAt) === at(yesterday, 580) && !r.data.lunchStartedAt, r.data)
  check('o km já calculado do dia é apagado para ser refeito', (await yWorkDay()).gpsKmAt === null)

  // Fora da ordem (o terceiro antes do segundo): o app é quem confere a ordem offline
  r = await call(off, 'POST', `/promotor/visits/${y3!.id}/checkin`, checkinForm(near(y3!.client as any), { clientId: y3!.clientId }), offline(yesterday, 600))
  check('offline o servidor não confere de novo a ordem do roteiro', r.status === 200 && r.data.status === 'EM_ATENDIMENTO', r.data)
  r = await call(off, 'POST', `/promotor/visits/${y3!.id}/checkout`, { ...near(y3!.client as any), lunchStarted: true }, offline(yesterday, 630))
  check('almoço automático: vale o que o app decidiu no check-out', r.status === 200 && iso(r.data.lunchStartedAt) === at(yesterday, 630), r.data.lunchStartedAt)

  // Cliente tirado do roteiro enquanto o promotor estava sem internet, e atendido assim mesmo
  await prisma.visit.delete({ where: { id: y2!.id } })
  r = await call(off, 'POST', `/promotor/visits/${y2!.id}/checkin`, checkinForm(near(y2!.client as any)), offline(yesterday, 700))
  check('visita que não existe mais, sem o cliente: recusada', r.status === 404 && r.data.code === 'NAO_ENCONTRADO', r.data)
  r = await call(off, 'POST', `/promotor/visits/${y2!.id}/checkin`, checkinForm(near(y2!.client as any), { clientId: y2!.clientId }), offline(yesterday, 700))
  check('cliente tirado do roteiro e atendido offline volta como extra, com o mesmo id', r.status === 200 && r.data.id === y2!.id && r.data.origin === 'EXTRA', r.data)
  check('essa abertura foi a volta do almoço, no horário do celular', iso(r.data.lunchEndedAt) === at(yesterday, 700), r.data.lunchEndedAt)
  r = await call(off, 'POST', `/promotor/visits/${y2!.id}/checkout`, near(y2!.client as any), offline(yesterday, 730))
  check('check-out do cliente recriado', r.status === 200 && r.data.status === 'CONCLUIDA', r.data)

  // Encerramento de ontem às 17h
  r = await call(off, 'POST', '/promotor/day/end', { justifications: [] }, offline(yesterday, 1020))
  check(
    'roteiro de ontem encerrado no horário do celular, com o fim na última atividade',
    r.status === 200 && iso(r.data.closedAt) === at(yesterday, 1020) && iso(r.data.endedAt) === at(yesterday, 730),
    r.data,
  )
  d = await call(off, 'GET', '/promotor/day')
  check('com o dia de ontem enviado, a trava some', d.data.lateJustifications === 0 && d.data.isToday === true, d.data.lateJustifications)
  check('o dia de hoje continua intacto (nada começou)', d.data.workDay.startedAt === null && d.data.visits.length === 3, d.data.workDay)

  // Ponto de GPS que chega depois da conta do km
  await prisma.workDay.update({ where: { id: yDay.id }, data: { gpsKmAt: new Date(), gpsKmMode: 'linha_reta' } })
  r = await call(off, 'POST', '/tracking/pings', { pings: [{ latitude: y1!.client.latitude, longitude: y1!.client.longitude, recordedAt: at(yesterday, 590) }] })
  check('ponto de GPS atrasado zera o km calculado do dia', r.status === 200 && (await yWorkDay()).gpsKmAt === null, r.data)

  // Prazo
  r = await call(off, 'POST', '/promotor/lunch/start', {}, { 'X-Occurred-At': new Date(Date.now() - 8 * 86_400_000).toISOString() })
  check('registro feito há mais de 7 dias é recusado', r.status === 409 && r.data.code === 'FORA_DO_PRAZO', r.data)

  // Hoje: alerta de almoço longo que o envio desmente (só se já passou tempo bastante desde a meia-noite)
  const [t1, t2] = d.data.visits as any[]
  const minutesNow = Math.floor((Date.now() - localDayRange(today).start.getTime()) / 60_000)
  if (minutesNow > 240) {
    const ago = (minutes: number) => minutesNow - minutes
    r = await call(off, 'POST', `/promotor/visits/${t1.id}/checkin`, checkinForm(near(t1.client), { clientId: t1.client.id }), offline(today, ago(200)))
    check('hoje: check-in offline', r.status === 200, r.data)
    r = await call(off, 'POST', `/promotor/visits/${t1.id}/checkout`, { ...near(t1.client), lunchStarted: false }, offline(today, ago(190)))
    check('hoje: check-out offline sem as fotos (o app conferiu a sequência)', r.status === 200 && r.data.status === 'CONCLUIDA', r.data)
    r = await call(off, 'POST', '/promotor/lunch/start', near(t1.client), offline(today, ago(150)))
    check('hoje: almoço aberto offline no horário do celular', r.status === 200 && iso(r.data.lunchStartedAt) === at(today, ago(150)), r.data)
    await checkLunchAlerts()
    const todayWd = (await call(off, 'GET', '/promotor/day')).data.workDay
    check('o servidor, sem saber da volta, avisa o supervisor do almoço longo', (await prisma.alert.count({ where: { workDayId: todayWd.id, type: 'ALMOCO_LONGO' } })) === 1)
    r = await call(off, 'POST', `/promotor/visits/${t2.id}/checkin`, checkinForm(near(t2.client), { clientId: t2.client.id }), offline(today, ago(100)))
    check('a volta do almoço chega depois, com o horário certo', r.status === 200 && iso(r.data.lunchEndedAt) === at(today, ago(100)), r.data.lunchEndedAt)
    check('o alerta de almoço longo desmentido é apagado', (await prisma.alert.count({ where: { workDayId: todayWd.id, type: 'ALMOCO_LONGO' } })) === 0)
  } else {
    console.log('  (alerta de almoço: pulado, o teste rodou cedo demais no dia)')
  }

  // Cliente extra incluído offline: o id da visita vem do app
  const extraId = newId()
  r = await call(off, 'POST', '/promotor/visits', { clientId: cExtra.id, id: extraId }, { 'X-Op-Id': opId() })
  check('cliente extra entra com o id gerado pelo app', r.status === 200 && r.data.id === extraId && r.data.origin === 'EXTRA', r.data)
  r = await call(off, 'POST', '/promotor/visits', { clientId: cExtra.id, id: extraId }, { 'X-Op-Id': opId() })
  check('o mesmo cliente extra enviado como outra ação devolve a visita já criada', r.status === 200 && r.data.id === extraId, r.data)
  r = await call(off, 'POST', '/promotor/visits', { clientId: cExtra.id, id: 'curto' })
  check('id de visita fora do formato recusado', r.status === 400, r.data)
  const future = new Date(Date.now() + 3_600_000).toISOString()
  r = await call(off, 'POST', `/promotor/visits/${extraId}/checkin`, checkinForm(near(cExtra)), { 'X-Occurred-At': future })
  check('horário no futuro vira o do recebimento', r.status === 200 && Math.abs(new Date(r.data.checkinAt).getTime() - Date.now()) < 60_000, r.data.checkinAt)

  // Decisão do supervisor guardada no celular e reenviada
  r = await call(off, 'POST', '/promotor/requests', { type: 'DISPENSA_FOTOS', visitId: extraId, reason: 'Loja em reforma, sem gôndola' })
  check('pedido de liberação feito com internet', r.status === 200 && r.data.status === 'PENDENTE', r.data)
  const decideOp = opId()
  const decide = (headers: Record<string, string> = {}) => call(supervisor, 'POST', `/supervisor/requests/${r.data.id}/decide`, { approve: true }, headers)
  const first = await decide({ 'X-Op-Id': decideOp })
  const second = await decide({ 'X-Op-Id': decideOp })
  check('decisão do supervisor reenviada devolve a mesma resposta', first.status === 200 && second.status === 200 && second.data.status === 'APROVADA' && second.data.id === first.data.id, second.data)
  const third = await decide()
  check('sem o identificador, decidir de novo continua recusado', third.status === 409 && third.data.code === 'JA_DECIDIDO', third.data)
  const strangerOp = await call(off, 'POST', '/promotor/lunch/start', {}, { 'X-Op-Id': decideOp })
  check('identificador de ação de outro usuário recusado', strangerOp.status === 409, strangerOp.data)

  // Catálogo que o app guarda para trabalhar sem internet
  r = await call(off, 'GET', '/promotor/offline-catalog')
  const mixOf = (await call(admin, 'GET', `/admin/clients/${ca.id}/mix`)).data as any[]
  check(
    'catálogo offline: produtos, mix por cliente e clientes da área',
    r.status === 200 && r.data.products.length > 0 && r.data.clients.some((c: any) => c.id === cExtra.id && c.latitude != null) && (r.data.mix[ca.id]?.length ?? 0) === mixOf.length,
    { produtos: r.data.products?.length, clientes: r.data.clients?.length, mix: r.data.mix?.[ca.id]?.length, painel: mixOf.length },
  )
  check('promotor não vê o catálogo de outro perfil', (await call(supervisor, 'GET', '/promotor/offline-catalog')).status === 403)

  check('registros antigos de ações são apagados depois de 30 dias', (await purgeClientOps(new Date(Date.now() + 31 * 86_400_000))) > 0)
  if (savedLock) await prisma.setting.update({ where: { key: lockKey }, data: { value: savedLock.value as any } })
  else await prisma.setting.deleteMany({ where: { key: lockKey } })
}

console.log('Regras do app iguais às do servidor (o mesmo dia nos dois lados)')
{
  // O app repete as regras do atendimento para o promotor trabalhar sem internet (apps/mobile/src/lib/offline/engine.ts).
  // Aqui cada ação vai para a API (com internet, regras valendo) e para as regras do app, a partir do mesmo dia: as duas
  // precisam aceitar ou recusar com o mesmo código, e o dia resultante precisa ser o mesmo.
  const tokenFor = (user: { id: string; role: string; name: string }) => {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const iat = Math.floor(Date.now() / 1000)
    const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: user.id, role: user.role, name: user.name, iat, exp: iat + 3600 })}`
    return `${body}.${createHmac('sha256', env.jwtSecret).update(body).digest('base64url')}`
  }
  const created = await call(admin, 'POST', '/admin/users', { name: 'Promotor Regras', login: 'teste.regras', password: '123456', role: 'PROMOTOR', supervisorId, areas: [{ state: 'BA', city: 'Salvador' }] })
  const pid: string = created.status === 200 ? created.data.id : (await call(admin, 'GET', '/admin/users?search=teste.regras')).data[0].id
  const token = tokenFor({ id: pid, role: 'PROMOTOR', name: 'Promotor Regras' })
  const located = ((await call(admin, 'GET', '/admin/clients?pageSize=200&located=true&state=BA&city=Salvador')).data.items as any[]).filter((c) => !c.geofenceExempt && c.active)
  // Clientes com mix, para a foto de depois e a ruptura terem o que conferir
  const withMix: any[] = []
  for (const c of located) {
    if (withMix.length === 3) break
    if (((await call(admin, 'GET', `/admin/clients/${c.id}/mix`)).data as any[]).length >= 2) withMix.push(c)
  }
  const extraClient = located.find((c) => !withMix.includes(c))
  check('há clientes com mix para o teste', withMix.length === 3 && !!extraClient, withMix.length)
  await call(admin, 'PUT', `/admin/routes/${pid}/${weekday}`, { clientIds: withMix.map((c) => c.id) })
  // Tempo mínimo de almoço ligado para este promotor: o app recebe a regra no dia e recusa igual ao servidor
  await call(admin, 'PUT', '/admin/settings', { values: { lunchMinMinutes: 60 }, promotorIds: [pid] })

  const serverDay = async () => (await call(token, 'GET', '/promotor/day')).data
  const catalog = (await call(token, 'GET', '/promotor/offline-catalog')).data
  let state: LocalState = { day: await serverDay(), requests: [], late: null, catalog }

  /** O que precisa ser igual nos dois lados (sem horários: cada lado usa o seu relógio). */
  const project = (day: any) => ({
    nextVisitId: day.nextVisitId,
    inProgressVisitId: day.inProgressVisitId,
    workDay: { started: !!day.workDay.startedAt, lunchStarted: !!day.workDay.lunchStartedAt, lunchEnded: !!day.workDay.lunchEndedAt, closed: !!day.workDay.closedAt, ended: !!day.workDay.endedAt },
    visits: (day.visits as any[]).map((v) => ({
      id: v.id,
      client: v.client.id,
      position: v.position,
      origin: v.origin,
      status: v.status,
      checkedIn: !!v.checkinAt,
      checkedOut: !!v.checkoutAt,
      outside: !!v.checkinOutsideGeofence,
      autoClosed: !!v.autoClosed,
      justified: v.justification ? v.justification.reasonId : null,
      sessions: (v.sessions ?? []).map((s: any) => !!s.checkoutAt),
      photos: (v.photos ?? []).map((p: any) => `${p.id}:${p.type}:${(p.products ?? []).map((x: any) => x.id).sort().join(',')}`).sort(),
      ruptures: (v.ruptures ?? []).map((p: any) => p.id).sort(),
      ruptureConfirmed: !!v.ruptureConfirmedAt,
      progress: { enforced: v.progress.enforced, facade: v.progress.facade, before: v.progress.before, after: v.progress.after, noProducts: v.progress.afterWithoutProducts, missing: v.progress.missing, next: v.progress.next },
    })),
  })
  const newId = () => randomUUID().replace(/-/g, '').slice(0, 24)

  /** Roda a ação nos dois lados e compara. Devolve true se os dois aceitaram. */
  async function both(name: string, action: AppAction, send: () => Promise<{ status: number; data: any }>) {
    let appCode: string | null = null
    let next: LocalState | null = null
    try {
      next = applyInApp(state, action, new Date()).state
    } catch (e) {
      if (!(e instanceof RuleError)) throw e
      appCode = e.code
    }
    const res = await send()
    const apiCode: string | null = res.status === 200 ? null : (res.data?.code ?? `HTTP ${res.status}`)
    check(`${name}: app e servidor ${apiCode ? `recusam (${apiCode})` : 'aceitam'}`, appCode === apiCode, { app: appCode, servidor: apiCode, resposta: res.data?.error })
    if (appCode || apiCode || !next) return false
    state = next
    const a = JSON.stringify(project(state.day))
    const b = JSON.stringify(project(await serverDay()))
    check(`${name}: o dia fica igual nos dois lados`, a === b, a === b ? undefined : { app: JSON.parse(a), servidor: JSON.parse(b) })
    return true
  }

  const visit = (i: number) => state.day.visits[i]!
  const locOf = (c: any, far = false) => ({ latitude: c.latitude + (far ? 0.02 : 0.0003), longitude: c.longitude, accuracy: 12 })
  const checkin = (i: number, opts: { facade?: boolean; mocked?: boolean; far?: boolean } = {}) => {
    const v = visit(i)
    const loc = { ...locOf(v.client, opts.far), mocked: !!opts.mocked }
    const photoId = newId()
    const facade = opts.facade === false ? null : { photoId, uri: 'file:///fachada.jpg', takenAt: new Date().toISOString() }
    return both(
      `check-in ${i + 1}${opts.facade === false ? ' sem fachada' : ''}${opts.mocked ? ' com GPS falso' : ''}`,
      { type: 'checkin', visitId: v.id, loc, facade },
      () =>
        facade
          ? call(token, 'POST', `/promotor/visits/${v.id}/checkin`, checkinForm(loc, { photoId, mocked: String(loc.mocked) }))
          : call(token, 'POST', `/promotor/visits/${v.id}/checkin`, loc),
    )
  }
  const photo = (i: number, type: string, productIds?: string[]) => {
    const v = visit(i)
    const photoId = newId()
    const takenAt = new Date().toISOString()
    return both(
      `foto ${type}${productIds ? ` com ${productIds.length} produto(s)` : ''}`,
      { type: 'photo', visitId: v.id, photoId, uri: 'file:///foto.jpg', photoType: type as any, takenAt, productIds },
      () => call(token, 'POST', `/promotor/visits/${v.id}/photos`, photoForm({ type, id: photoId, takenAt, ...(productIds ? { productIds: JSON.stringify(productIds) } : {}) }, type)),
    )
  }
  const checkout = (i: number) => {
    const v = visit(i)
    const loc = locOf(v.client)
    return both(`check-out ${i + 1}`, { type: 'checkout', visitId: v.id, loc }, () => call(token, 'POST', `/promotor/visits/${v.id}/checkout`, loc))
  }
  const justify = (i: number, far = false) => {
    const v = visit(i)
    const loc = locOf(v.client, far)
    const input = { reasonId: state.day.reasons[0]!.id, text: 'Loja fechada para balanço no dia de hoje.', latitude: loc.latitude, longitude: loc.longitude }
    return both(`justificativa ${i + 1}${far ? ' longe do cliente' : ''}`, { type: 'justify', visitId: v.id, ...input }, () => call(token, 'POST', `/promotor/visits/${v.id}/justify`, input))
  }
  const lunch = () => both('almoço', { type: 'startLunch', loc: null }, () => call(token, 'POST', '/promotor/lunch/start', {}))
  const endDay = (justifications: { visitId: string; reasonId: string; text: string }[] = []) =>
    both('encerrar o roteiro', { type: 'endDay', justifications }, () => call(token, 'POST', '/promotor/day/end', { justifications }))

  await lunch() // antes do primeiro atendimento
  await checkin(1) // fora da ordem
  await checkin(0, { facade: false })
  await checkin(0, { mocked: true })
  await checkin(0)
  await checkout(0) // sem as fotos
  await photo(0, 'DEPOIS', [catalog.mix[visit(0).client.id][0]]) // sem a de antes
  await photo(0, 'ANTES')
  await photo(0, 'DEPOIS') // sem produtos
  await photo(0, 'DEPOIS', ['produto-que-nao-existe'])
  await photo(0, 'DEPOIS', [catalog.mix[visit(0).client.id][0]])
  await photo(0, 'VENCIMENTO')

  // Ruptura: a lista que o app monta é a que o servidor espera
  const appRupture = ruptureInfo(state, visit(0).id)
  const apiRupture = (await call(token, 'GET', `/promotor/visits/${visit(0).id}/rupture`)).data
  const ids = (list: any[]) => list.map((p) => p.id).sort().join()
  check('ruptura: o app chega na mesma lista do servidor', ids(appRupture.missing) === ids(apiRupture.missing) && appRupture.mixSize === apiRupture.mixSize && appRupture.missing.length > 0, { app: appRupture.missing.length, servidor: apiRupture.missing?.length })
  const rupture = (productIds: string[], label: string) =>
    both(`ruptura ${label}`, { type: 'confirmRupture', visitId: visit(0).id, productIds }, () => call(token, 'POST', `/promotor/visits/${visit(0).id}/rupture/confirm`, { productIds }))
  await rupture([], 'com a lista errada')
  await rupture(appRupture.missing.map((p) => p.id), 'com a lista certa')

  await lunch() // com atendimento aberto
  if (await checkout(0)) {
    await lunch()
    await lunch() // de novo
    await photo(0, 'VENCIMENTO') // atendimento já encerrado
    await checkin(1) // volta do almoço antes do tempo mínimo
    await justify(1) // idem, pela justificativa
    // Passa a hora: o almoço começou há 61 min nos dois lados
    const lunchStartedAt = new Date(Date.now() - 61 * 60_000)
    await prisma.workDay.update({ where: { id: state.day.workDay!.id }, data: { lunchStartedAt } })
    state.day.workDay!.lunchStartedAt = lunchStartedAt.toISOString()
    await justify(1, true) // na volta do almoço, longe do cliente
    await justify(1)

    // Cliente extra, com o id gerado pelo app
    const extraId = newId()
    const addExtra = (id: string, label: string) =>
      both(`cliente extra ${label}`, { type: 'addExtra', visitId: id, clientId: extraClient.id }, () => call(token, 'POST', '/promotor/visits', { clientId: extraClient.id, id }))
    await addExtra(extraId, 'novo')
    await addExtra(newId(), 'repetido')

    // Abrir o extra com o terceiro cliente aberto: o esquecido é encerrado sozinho
    await checkin(2)
    const extraIndex = state.day.visits.findIndex((v) => v.id === extraId)
    await checkin(extraIndex)
    await endDay() // com atendimento aberto
    await justify(extraIndex)
    await endDay()
    await checkin(0) // roteiro encerrado
  }
  await call(admin, 'PUT', `/admin/routes/${pid}/${weekday}`, { clientIds: [] })
  await call(admin, 'POST', '/admin/settings/overrides/clear', { promotorIds: [pid] })
}

console.log('Botões de Roteiros: cerca, ordem e almoço automático (no dia e em cada cliente)')
{
  const tokenFor = (user: { id: string; role: string; name: string }) => {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const iat = Math.floor(Date.now() / 1000)
    const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: user.id, role: user.role, name: user.name, iat, exp: iat + 3600 })}`
    return `${body}.${createHmac('sha256', env.jwtSecret).update(body).digest('base64url')}`
  }
  const created = await call(admin, 'POST', '/admin/users', { name: 'Promotor Botões', login: 'teste.botoes', password: '123456', role: 'PROMOTOR', supervisorId, areas: [{ state: 'BA', city: 'Salvador' }] })
  const pid: string = created.status === 200 ? created.data.id : (await call(admin, 'GET', '/admin/users?search=teste.botoes')).data[0].id
  const token = tokenFor({ id: pid, role: 'PROMOTOR', name: 'Promotor Botões' })
  const located = ((await call(admin, 'GET', '/admin/clients?pageSize=200&located=true&state=BA&city=Salvador')).data.items as any[]).filter((c) => !c.geofenceExempt && c.active)
  const [ca, cb, cc, cd, cExtra] = located
  // Almoço automático em Regras para este promotor a partir da hora atual (à meia-noite não dá para testar: a regra
  // começa em 1h); o botão do dia é que desliga
  const hourNow = hourIn(env.timezone)
  const autoHour = Math.max(1, hourNow)
  await call(admin, 'PUT', '/admin/settings', { values: { autoLunchHour: autoHour }, promotorIds: [pid] })

  let route = (await call(admin, 'GET', `/admin/routes/${pid}`)).data
  check(
    'roteiro novo: botões do dia ligados e Regras do promotor junto',
    route.weekdays.every((d: any) => d.rules.geofence && d.rules.routeOrder && d.rules.autoLunch) &&
      route.rulesContext?.autoLunchHour === autoHour &&
      route.rulesContext.orderWeekdays.includes(weekday) &&
      route.rulesContext.geofenceRadiusMeters > 0,
    route.rulesContext,
  )
  r = await call(admin, 'PUT', `/admin/routes/${pid}/${weekday}`, {
    items: [{ clientId: ca.id, geofence: false }, { clientId: cb.id, routeOrder: false }, { clientId: cc.id }, { clientId: cd.id }],
    rules: { geofence: true, routeOrder: true, autoLunch: false },
  })
  check('painel grava os botões do dia e dos clientes com o roteiro', r.status === 200, r.data)
  route = (await call(admin, 'GET', `/admin/routes/${pid}`)).data
  let wdRoute = route.weekdays.find((d: any) => d.weekday === weekday)
  const flags = (list: any[]) => list.map((c: any) => `${c.geofence ? 'C' : 'c'}${c.routeOrder ? 'O' : 'o'}`).join()
  check(
    'botões gravados',
    wdRoute.rules.autoLunch === false && wdRoute.rules.geofence && wdRoute.rules.routeOrder && flags(wdRoute.clients) === 'cO,Co,CO,CO',
    { rules: wdRoute.rules, clients: flags(wdRoute.clients) },
  )
  // Quem salva sem os botões (só a lista de clientes) não apaga os que já estavam
  await call(admin, 'PUT', `/admin/routes/${pid}/${weekday}`, { clientIds: [ca.id, cb.id, cc.id, cd.id] })
  wdRoute = (await call(admin, 'GET', `/admin/routes/${pid}`)).data.weekdays.find((d: any) => d.weekday === weekday)
  check('salvar sem os botões mantém os gravados', wdRoute.rules.autoLunch === false && flags(wdRoute.clients) === 'cO,Co,CO,CO', { rules: wdRoute.rules, clients: flags(wdRoute.clients) })

  const bDay = async () => (await call(token, 'GET', '/promotor/day')).data
  let d = await bDay()
  const [va, vb, vc, vd] = d.visits
  check(
    'dia gerado com os botões: cerca e ordem do cliente, almoço do dia',
    va.client.id === ca.id &&
      va.geofenceOff === true &&
      va.client.geofenceExempt === true &&
      vb.routeOrderOff === true &&
      vb.routeOrderWaived === true &&
      vc.client.geofenceExempt === false &&
      d.nextVisitId === va.id &&
      d.rules.enforceRouteOrder === true &&
      d.rules.autoLunchHour === 0 &&
      d.workDay.autoLunchOff === true,
    { next: d.nextVisitId, autoLunchHour: d.rules.autoLunchHour, va: va.geofenceOff, vb: vb.routeOrderOff },
  )
  r = await call(token, 'POST', `/promotor/visits/${vc.id}/checkin`, checkinForm(near(vc.client)))
  check('cliente com a ordem ligada segue a ordem', r.status === 409 && r.data.code === 'FORA_DA_ORDEM', r.data)
  r = await call(token, 'POST', `/promotor/visits/${vb.id}/checkin`, checkinForm(near(vb.client)))
  check('cliente com a ordem desligada abre fora da sequência', r.status === 200 && r.data.status === 'EM_ATENDIMENTO', r.data)
  await call(supervisor, 'POST', '/supervisor/permissions', { promotorId: pid, type: 'DISPENSA_FOTOS', visitId: vb.id })
  r = await call(token, 'POST', `/promotor/visits/${vb.id}/checkout`, near(vb.client))
  check('almoço automático desligado no dia: o check-out depois da hora não abre o almoço', r.status === 200 && !r.data.lunchStartedAt, r.data)
  r = await call(supervisor, 'POST', '/supervisor/permissions', { promotorId: pid, type: 'LIVRE_ORDEM_CLIENTE', visitId: vc.id })
  check('liberar da ordem um cliente com a ordem ligada continua valendo', r.status === 200, r.data)
  r = await call(supervisor, 'POST', '/supervisor/permissions', { promotorId: pid, type: 'CHECKIN_FORA_CERCA', visitId: va.id })
  check('liberar a cerca de cliente com a cerca desligada no roteiro recusado', r.status === 409, r.data)

  const farA: Loc = { latitude: ca.latitude + 0.05, longitude: ca.longitude, accuracy: 10 }
  r = await call(token, 'POST', `/promotor/visits/${va.id}/checkin`, checkinForm(farA))
  check(
    'cerca desligada no cliente: check-in de longe, marcado sem cerca e sem pedido ao supervisor',
    r.status === 200 && r.data.checkinWithoutGeofence === true && r.data.checkinOutsideGeofence === false && r.data.outsideGeofence === null,
    r.data,
  )
  r = await call(token, 'POST', `/promotor/visits/${va.id}/client-location`, farA)
  check('cerca desligada no roteiro não deixa o promotor mudar a localização do cliente', r.status === 403 && r.data.code === 'CERCA_NAO_LIBERADA', r.data)
  await call(supervisor, 'POST', '/supervisor/permissions', { promotorId: pid, type: 'DISPENSA_FOTOS', visitId: va.id })
  r = await call(token, 'POST', `/promotor/visits/${va.id}/checkout`, farA)
  check('cerca desligada no cliente: check-out de longe', r.status === 200 && r.data.status === 'CONCLUIDA', r.data)

  // App do supervisor: botões do Dia do promotor, só hoje (o roteiro fixo não muda)
  const routeDayOf = async () => (await call(admin, 'GET', `/admin/routes/${pid}`)).data.weekdays.find((x: any) => x.weekday === weekday)
  r = await call(supervisor, 'PUT', `/supervisor/promotores/${pid}/today-rules`, { autoLunch: true })
  d = await bDay()
  check(
    'supervisor liga o almoço automático só hoje',
    r.status === 200 && r.data.autoLunchOff === false && d.rules.autoLunchHour === autoHour && d.workDay.autoLunchOff === false,
    { r: r.data, rules: d.rules.autoLunchHour },
  )
  check('botão de hoje não muda o roteiro fixo', (await routeDayOf()).rules.autoLunch === false)
  r = await call(token, 'POST', `/promotor/visits/${vc.id}/checkin`, checkinForm(near(vc.client)))
  check('teste: terceiro atendimento aberto', r.status === 200 && r.data.status === 'EM_ATENDIMENTO', r.data)
  await call(supervisor, 'POST', '/supervisor/permissions', { promotorId: pid, type: 'DISPENSA_FOTOS', visitId: vc.id })
  r = await call(token, 'POST', `/promotor/visits/${vc.id}/checkout`, near(vc.client))
  if (hourNow >= 1) check('almoço automático ligado: o check-out depois da hora abre o almoço', r.status === 200 && !!r.data.lunchStartedAt, r.data)
  else console.log('  (almoço automático: pulado, o teste rodou à meia-noite)')
  r = await call(supervisor, 'PUT', `/supervisor/promotores/${pid}/today-rules`, {})
  check('botão do dia sem nada recusado', r.status === 400, r.data)
  r = await call(supervisor2, 'PUT', `/supervisor/promotores/${pid}/today-rules`, { geofence: false })
  check('supervisor de outra equipe não mexe no dia', r.status === 404, r.data)

  r = await call(supervisor, 'PUT', `/supervisor/visits/${vd.id}/rules`, { routeOrder: false })
  d = await bDay()
  const dVd = d.visits.find((v: any) => v.id === vd.id)
  check('supervisor desliga a ordem de um cliente só hoje', r.status === 200 && r.data.routeOrderOff === true && dVd.routeOrderOff === true && dVd.routeOrderWaived === true, r.data)
  check('ordem de hoje não muda o roteiro fixo', flags((await routeDayOf()).clients) === 'cO,Co,CO,CO')
  r = await call(supervisor2, 'PUT', `/supervisor/visits/${vd.id}/rules`, { geofence: false })
  check('supervisor de outra equipe não mexe no cliente', r.status === 404, r.data)
  r = await call(supervisor, 'PUT', `/supervisor/visits/${va.id}/rules`, { geofence: true })
  check('cliente já atendido recusado', r.status === 409 && r.data.code === 'STATUS_INVALIDO', r.data)

  // Salvar o roteiro no painel sem mudar os botões não desfaz o que o supervisor mudou só hoje; o botão que mudou lá vale hoje
  r = await call(admin, 'PUT', `/admin/routes/${pid}/${weekday}`, { clientIds: [ca.id, cb.id, cc.id, cd.id] })
  d = await bDay()
  check(
    'salvar o roteiro no painel não desfaz o que mudou só hoje',
    r.status === 200 && !r.data.today?.dayRules && r.data.today?.rules.length === 0 && d.workDay.autoLunchOff === false && d.visits.find((v: any) => v.id === vd.id).routeOrderOff === true,
    { today: r.data.today, wd: d.workDay },
  )
  r = await call(admin, 'PUT', `/admin/routes/${pid}/${weekday}`, { clientIds: [ca.id, cb.id, cc.id, cd.id], rules: { geofence: false, routeOrder: true, autoLunch: false } })
  d = await bDay()
  check(
    'cerca do dia desligada no roteiro chega hoje, e o almoço mudado só hoje fica',
    r.status === 200 && r.data.today?.dayRules === true && d.workDay.geofenceOff === true && d.workDay.autoLunchOff === false && d.visits.every((v: any) => v.client.geofenceExempt === true),
    { today: r.data.today, wd: d.workDay },
  )
  const farD: Loc = { latitude: cd.latitude + 0.05, longitude: cd.longitude, accuracy: 10 }
  r = await call(token, 'POST', `/promotor/visits/${vd.id}/checkin`, checkinForm(farD))
  check('cerca do dia desligada: check-in de longe sem pedido', r.status === 200 && r.data.checkinWithoutGeofence === true && r.data.checkinOutsideGeofence === false, r.data)
  r = await call(supervisor, 'PUT', `/supervisor/visits/${vd.id}/rules`, { routeOrder: true })
  check('ordem de cliente em atendimento recusada', r.status === 409 && r.data.code === 'STATUS_INVALIDO', r.data)
  r = await call(supervisor, 'PUT', `/supervisor/visits/${vd.id}/rules`, { geofence: false })
  check('cerca de cliente em atendimento muda', r.status === 200 && r.data.geofenceOff === true, r.data)
  r = await call(supervisor, 'GET', `/supervisor/promotores/${pid}/day`)
  const supVd = r.data.visits?.find((v: any) => v.id === vd.id)
  check(
    'dia do promotor no app do supervisor traz os botões de hoje e as Regras',
    r.status === 200 && r.data.workDay?.geofenceOff === true && r.data.workDay.autoLunchOff === false && r.data.rulesContext?.autoLunchHour === autoHour && supVd?.geofenceOff === true && supVd.clientGeofenceExempt === false,
    { wd: r.data.workDay, ctx: r.data.rulesContext },
  )

  r = await call(supervisor, 'PUT', `/supervisor/promotores/${pid}/today-rules`, { routeOrder: false })
  d = await bDay()
  check('ordem do dia desligada só hoje: sem próximo obrigatório', r.status === 200 && d.rules.enforceRouteOrder === false && d.nextVisitId === null && d.workDay.routeOrderOff === true, d.rules)
  check('ordem de hoje não muda o roteiro fixo (dia)', (await routeDayOf()).rules.routeOrder === true)
  r = await call(supervisor, 'GET', `/supervisor/promotores/${pid}/day`)
  check('app do supervisor não oferece liberar a ordem com ela desligada', r.data.routeOrderEnforced === false, r.data.routeOrderEnforced)
  r = await call(supervisor, 'POST', '/supervisor/permissions', { promotorId: pid, type: 'LIVRE_ORDEM_DIA' })
  check('liberar o dia sem ordem com a ordem desligada recusado', r.status === 409, r.data)

  // Cliente extra incluído sem internet com a cerca do dia desligada: o app e o servidor abrem de longe, sem cerca
  const catalog = (await call(token, 'GET', '/promotor/offline-catalog')).data
  const extraId = randomUUID().replace(/-/g, '').slice(0, 24)
  const farX = { latitude: cExtra.latitude + 0.05, longitude: cExtra.longitude, accuracy: 10, mocked: false }
  let local: LocalState = { day: await bDay(), requests: [], late: null, catalog }
  local = applyInApp(local, { type: 'addExtra', visitId: extraId, clientId: cExtra.id }, new Date()).state
  let appResult: any = null
  try {
    local = applyInApp(local, { type: 'checkin', visitId: extraId, loc: farX, facade: { photoId: randomUUID().replace(/-/g, '').slice(0, 24), uri: 'file:///f.jpg', takenAt: new Date().toISOString() } }, new Date()).state
    appResult = local.day.visits.find((v: any) => v.id === extraId)
  } catch (e) {
    appResult = e instanceof RuleError ? e.code : e
  }
  await call(token, 'POST', '/promotor/visits', { clientId: cExtra.id, id: extraId })
  r = await call(token, 'POST', `/promotor/visits/${extraId}/checkin`, checkinForm(farX))
  check(
    'extra com a cerca do dia desligada: app e servidor abrem de longe, sem cerca',
    appResult?.checkinWithoutGeofence === true && appResult.checkinOutsideGeofence === false && r.status === 200 && r.data.checkinWithoutGeofence === true,
    { app: appResult?.checkinWithoutGeofence ?? appResult, servidor: r.data },
  )

  // Limpeza: roteiro vazio e o dia de volta ao padrão (tudo ligado apaga a linha)
  r = await call(admin, 'PUT', `/admin/routes/${pid}/${weekday}`, { clientIds: [], rules: { geofence: true, routeOrder: true, autoLunch: true } })
  check('tudo ligado volta ao padrão', r.status === 200 && (await prisma.routeDayRule.count({ where: { promotorId: pid } })) === 0, r.data)
  await call(admin, 'POST', '/admin/settings/overrides/clear', { promotorIds: [pid] })
}

await prisma.$disconnect()
console.log(failures === 0 ? '\nTudo certo.' : `\n${failures} verificação(ões) falharam.`)
process.exit(failures === 0 ? 0 : 1)
