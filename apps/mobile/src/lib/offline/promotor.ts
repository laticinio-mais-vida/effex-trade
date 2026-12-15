import { File as FsFile } from 'expo-file-system'
import { api, ApiError, isConnectionError } from '../api'
import { todayLocal } from '../format'
import type { Day, PermissionRequest, Photo, Visit } from '../types'
import { apply, derive, productsForVisit, RuleError, ruptureInfo, searchClients, type Action, type Catalog, type LateList, type LocalState, type Loc } from './engine'
import { keepPhoto, readJson, writeJson } from './files'
import { shouldTryServer } from './net'
import { cancelOps, currentUserId, enqueue, flushOutbox, hasPending, newId, onOpSent, type NewOp, type OutboxOp } from './outbox'

/**
 * App do promotor sem internet. As telas chamam `papi` como chamariam a API, e aqui se decide:
 * - com internet e nada na fila: a chamada vai ao servidor na hora, como sempre;
 * - sem resposta (ou com ações já esperando na fila, para manter a ordem): a ação é conferida e aplicada na cópia do dia
 *   guardada no celular (lib/offline/engine.ts, as mesmas regras do servidor) e fica na fila de envio
 *   (lib/offline/outbox.ts). A tela recebe a mesma resposta, ou a mesma recusa, que a API daria.
 *
 * Só com internet: tudo que depende do supervisor (pedidos de liberação, abrir atendimento fora da cerca, reabrir o
 * roteiro encerrado), atualizar a localização do cliente, contestar foto e justificar desvio de tempo.
 */

type Stored = { day: Day; requests: PermissionRequest[]; late: LateList | null; savedAt: string }

/** Depois de quanto tempo o catálogo (produtos, mix e clientes da área) é baixado de novo. */
const CATALOG_MAX_AGE_MS = 6 * 60 * 60_000
/** Com internet, quanto esperar pelo servidor antes de seguir offline (a fila envia depois). */
const ONLINE_TIMEOUT_MS = 12_000
const ONLINE_PHOTO_TIMEOUT_MS = 30_000

const isPromotorOp = (op: OutboxOp) => op.path.startsWith('/promotor/')

let memory: { userId: string; state: LocalState } | null = null

/** Uma alteração da cópia do dia por vez: a tela e o envio da fila (que roda por trás) mexem nela. */
let stateChain: Promise<unknown> = Promise.resolve()
function lockState<T>(fn: () => Promise<T>): Promise<T> {
  const run = stateChain.then(fn, fn)
  stateChain = run.catch(() => {})
  return run
}

/** "a=1&b=x%20y" em objeto (o URLSearchParams do React Native não tem todos os métodos). */
function queryOf(query: string) {
  const out: Record<string, string> = {}
  for (const part of query.split('&')) {
    if (!part) continue
    const [key, value = ''] = part.split('=')
    out[decodeURIComponent(key!)] = decodeURIComponent(value.replace(/\+/g, ' '))
  }
  return out
}

const photoLabels: Record<string, string> = {
  ANTES: 'Foto de antes',
  DEPOIS: 'Foto de depois',
  RUPTURA: 'Foto de ruptura',
  VENCIMENTO: 'Foto de vencimento',
  ATIVIDADE_EXTRA: 'Foto de atividade',
}

async function loadState(): Promise<LocalState | null> {
  const userId = await currentUserId()
  if (!userId) return null
  if (memory?.userId !== userId) {
    const stored = await readJson<Stored>(`day_${userId}.json`)
    if (!stored?.day) return null
    const catalog = await readJson<Catalog>(`catalog_${userId}.json`)
    memory = { userId, state: { day: stored.day, requests: stored.requests ?? [], late: stored.late ?? null, catalog } }
  }
  // O dia guardado só é "hoje" enquanto a data do celular for a dele
  memory.state.day.isToday = memory.state.day.date === todayLocal()
  return memory.state
}

async function saveState(state: LocalState) {
  const userId = await currentUserId()
  if (!userId) return
  memory = { userId, state }
  const stored: Stored = { day: state.day, requests: state.requests, late: state.late, savedAt: new Date().toISOString() }
  await writeJson(`day_${userId}.json`, stored)
}

let catalogRefresh: Promise<void> | null = null

/** Baixa o catálogo (produtos, mix por cliente e clientes da área) se ainda não há ou se está velho. */
export function refreshCatalog(force = false) {
  catalogRefresh ??= (async () => {
    try {
      const userId = await currentUserId()
      const state = await loadState()
      if (!userId || !state) return
      const age = state.catalog ? Date.now() - new Date(state.catalog.generatedAt).getTime() : Infinity
      if (!force && age < CATALOG_MAX_AGE_MS) return
      const catalog = await api<Catalog>('/promotor/offline-catalog', { cache: false, timeoutMs: 40_000 })
      await writeJson(`catalog_${userId}.json`, catalog)
      if (memory?.userId === userId) memory.state.catalog = catalog
    } catch {
      // sem internet agora: tenta na próxima vez que o dia for baixado
    } finally {
      catalogRefresh = null
    }
  })()
  return catalogRefresh
}

/** O que o celular tem guardado para trabalhar offline (tela Envios pendentes). */
export async function offlineReadiness() {
  const state = await loadState()
  return {
    dayDate: state?.day.date ?? null,
    isToday: !!state?.day.isToday,
    catalogAt: state?.catalog?.generatedAt ?? null,
    clients: state?.catalog?.clients.length ?? 0,
    products: state?.catalog?.products.length ?? 0,
  }
}

/**
 * O dia do promotor para as telas. Enquanto houver ação de hoje esperando na fila, vale a cópia do celular (o servidor
 * ainda não sabe delas). Senão, busca no servidor e guarda; sem internet, mostra a cópia guardada, se for de hoje.
 */
export async function loadDay(): Promise<{ day: Day; requests: PermissionRequest[] }> {
  const local = await loadState()
  if (local?.day.isToday && (await hasPending(isPromotorOp))) {
    void flushOutbox()
    return { day: local.day, requests: local.requests }
  }
  try {
    const timeoutMs = local?.day.isToday ? ONLINE_TIMEOUT_MS : 25_000
    const [day, requests] = await Promise.all([
      api<Day>('/promotor/day', { cache: false, timeoutMs }),
      api<PermissionRequest[]>('/promotor/requests', { cache: false, timeoutMs }),
    ])
    // Uma ação pode ter entrado na fila enquanto a resposta vinha: a cópia do celular está na frente
    const current = await loadState()
    if (current?.day.isToday && current.day.date === day.date && (await hasPending(isPromotorOp))) return { day: current.day, requests: current.requests }
    const late = day.lateJustifications ? await api<LateList>('/promotor/late-justifications', { cache: false, timeoutMs }).catch(() => current?.late ?? null) : null
    await saveState({ day, requests, late, catalog: current?.catalog ?? null })
    void refreshCatalog()
    return { day, requests }
  } catch (e) {
    if (!isConnectionError(e)) throw e
    if (local?.day.isToday) return { day: local.day, requests: local.requests }
    throw new ApiError(0, 'Sem internet. Conecte uma vez para baixar o roteiro de hoje; depois disso dá para trabalhar sem conexão.', 'SEM_CONEXAO')
  }
}

// ---------------------------------------------------------------------------
// Ações
// ---------------------------------------------------------------------------

type PapiOptions = {
  method?: string
  body?: any
  /** Envio com foto: os campos do formulário e o arquivo da foto no celular */
  photo?: { fields: Record<string, string>; uri: string }
}

type WriteSpec = {
  action: Action
  /** O que vai para o servidor (igual com internet e pela fila) */
  request: Pick<NewOp, 'method' | 'path' | 'body' | 'form'>
  label: string
  /**
   * Desfazer o que ainda está na fila: `cancel` são as ações que saem dela; se a que criou o item (`created`) saiu, não há
   * o que desfazer no servidor e esta ação nem é enviada
   */
  undo?: { cancel: (op: OutboxOp) => boolean; created: (op: OutboxOp) => boolean }
}

const online = (message: string) => new ApiError(0, message, 'PRECISA_INTERNET')

/** O celular está sem conexão com o servidor agora (para a tela avisar antes de abrir a câmera, por exemplo). */
export async function workingOffline() {
  return !(await shouldTryServer())
}
const toApiError = (e: unknown) => (e instanceof RuleError ? new ApiError(e.status, e.message, e.code, e.details) : e)

function buildForm(form: NonNullable<NewOp['form']>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(form.fields)) data.append(key, value)
  // O fetch do Expo precisa de um arquivo que implemente Blob, como o File do expo-file-system
  if (form.fileUri) data.append('file', new FsFile(form.fileUri) as unknown as Blob)
  return data
}

const num = (value: unknown) => (value == null || value === '' ? undefined : Number(value))
const clientName = (state: LocalState | null, visitId: string) => state?.day.visits.find((v) => v.id === visitId)?.client.name ?? 'cliente'

function locOf(source: Record<string, any>): Loc | null {
  const latitude = num(source.latitude)
  const longitude = num(source.longitude)
  if (latitude == null || longitude == null) return null
  return { latitude, longitude, accuracy: num(source.accuracy), mocked: source.mocked === true || source.mocked === 'true' }
}

/** Traduz a chamada da tela na ação local e no que vai para o servidor. null = ação que só existe com internet. */
function writeSpec(state: LocalState | null, method: string, path: string, opts: PapiOptions): WriteSpec | null {
  const body = opts.body ?? {}
  let m: RegExpMatchArray | null

  if ((m = path.match(/^\/promotor\/visits\/([^/]+)\/(checkin|reopen)$/)) && method === 'POST') {
    const [, visitId, mode] = m as unknown as [string, string, 'checkin' | 'reopen']
    const clientId = state?.day.visits.find((v) => v.id === visitId)?.client.id
    const name = clientName(state, visitId)
    const label = `${mode === 'reopen' ? 'Reabertura' : 'Check-in'} · ${name}`
    if (opts.photo) {
      const photoId = newId()
      const fields: Record<string, string> = { ...opts.photo.fields, photoId, ...(clientId ? { clientId } : {}) }
      const loc = locOf(fields)!
      return {
        action: { type: mode, visitId, loc, facade: { photoId, uri: opts.photo.uri, takenAt: fields.takenAt ?? new Date().toISOString() } },
        request: { method, path, form: { fields, fileUri: opts.photo.uri } },
        label,
      }
    }
    return { action: { type: mode, visitId, loc: locOf(body)!, facade: null }, request: { method, path, body: { ...body, ...(clientId ? { clientId } : {}) } }, label }
  }

  if ((m = path.match(/^\/promotor\/visits\/([^/]+)\/checkout$/)) && method === 'POST') {
    const visitId = m[1]!
    return { action: { type: 'checkout', visitId, loc: locOf(body), notes: body.notes }, request: { method, path, body }, label: `Check-out · ${clientName(state, visitId)}` }
  }

  if ((m = path.match(/^\/promotor\/visits\/([^/]+)\/photos$/)) && method === 'POST' && opts.photo) {
    const visitId = m[1]!
    const photoId = newId()
    const fields: Record<string, string> = { ...opts.photo.fields, id: photoId }
    const json = <T>(value: string | undefined): T | undefined => (value ? (JSON.parse(value) as T) : undefined)
    return {
      action: {
        type: 'photo',
        visitId,
        photoId,
        uri: opts.photo.uri,
        photoType: fields.type as Photo['type'],
        takenAt: fields.takenAt ?? new Date().toISOString(),
        taskId: fields.taskId,
        notes: fields.notes,
        meta: json<Record<string, unknown>>(fields.meta),
        latitude: num(fields.latitude),
        longitude: num(fields.longitude),
        productIds: json<string[]>(fields.productIds),
      },
      request: { method, path, form: { fields, fileUri: opts.photo.uri } },
      label: `${photoLabels[fields.type ?? ''] ?? 'Foto'} · ${clientName(state, visitId)}`,
    }
  }

  if ((m = path.match(/^\/promotor\/photos\/([^/]+)\/products$/)) && method === 'PUT') {
    return { action: { type: 'photoProducts', photoId: m[1]!, productIds: body.productIds ?? [] }, request: { method, path, body }, label: 'Produtos da foto de depois' }
  }

  if ((m = path.match(/^\/promotor\/photos\/([^/]+)$/)) && method === 'DELETE') {
    const photoId = m[1]!
    return {
      action: { type: 'deletePhoto', photoId },
      request: { method, path },
      label: 'Foto apagada',
      // A foto que ainda não subiu sai da fila, junto com a marcação de produtos dela
      undo: {
        cancel: (op) => op.form?.fields.id === photoId || op.path === `/promotor/photos/${photoId}/products`,
        created: (op) => op.form?.fields.id === photoId,
      },
    }
  }

  if ((m = path.match(/^\/promotor\/visits\/([^/]+)\/tasks\/([^/]+)\/complete$/)) && method === 'POST') {
    const visitId = m[1]!
    return { action: { type: 'completeTask', visitId, taskId: m[2]!, notes: body.notes }, request: { method, path, body }, label: `Atividade · ${clientName(state, visitId)}` }
  }

  if ((m = path.match(/^\/promotor\/visits\/([^/]+)\/stock-count\/confirm$/)) && method === 'POST') {
    const visitId = m[1]!
    return { action: { type: 'confirmStock', visitId }, request: { method, path, body }, label: `Contagem de estoque · ${clientName(state, visitId)}` }
  }

  if ((m = path.match(/^\/promotor\/visits\/([^/]+)\/rupture\/confirm$/)) && method === 'POST') {
    const visitId = m[1]!
    return { action: { type: 'confirmRupture', visitId, productIds: body.productIds ?? [] }, request: { method, path, body }, label: `Ruptura · ${clientName(state, visitId)}` }
  }

  if ((m = path.match(/^\/promotor\/visits\/([^/]+)\/justify$/)) && method === 'POST') {
    const visitId = m[1]!
    return {
      action: { type: 'justify', visitId, reasonId: body.reasonId, text: body.text, latitude: body.latitude, longitude: body.longitude },
      request: { method, path, body },
      label: `Justificativa · ${clientName(state, visitId)}`,
    }
  }

  if (path === '/promotor/lunch/start' && method === 'POST') {
    return { action: { type: 'startLunch', loc: locOf(body) }, request: { method, path, body }, label: 'Início do almoço' }
  }

  if (path === '/promotor/visits' && method === 'POST') {
    const visitId = newId()
    const name = state?.catalog?.clients.find((c) => c.id === body.clientId)?.name ?? 'cliente'
    return { action: { type: 'addExtra', visitId, clientId: body.clientId }, request: { method, path, body: { ...body, id: visitId } }, label: `Cliente extra · ${name}` }
  }

  if ((m = path.match(/^\/promotor\/visits\/([^/]+)$/)) && method === 'DELETE') {
    const visitId = m[1]!
    return {
      action: { type: 'removeExtra', visitId },
      request: { method, path },
      label: `Cliente extra removido · ${clientName(state, visitId)}`,
      undo: {
        cancel: (op) => op.path === '/promotor/visits' && (op.body as { id?: string } | undefined)?.id === visitId,
        created: (op) => op.path === '/promotor/visits',
      },
    }
  }

  if (path === '/promotor/day/end' && method === 'POST') {
    return {
      action: { type: 'endDay', latitude: body.latitude, longitude: body.longitude, justifications: body.justifications ?? [] },
      request: { method, path, body },
      label: 'Encerramento do roteiro',
    }
  }

  if (path === '/promotor/late-justifications' && method === 'POST') {
    return { action: { type: 'justifyLate', justifications: body.justifications ?? [] }, request: { method, path, body }, label: 'Justificativas de dias anteriores' }
  }

  return null
}

const looksLikeVisit = (value: any): value is Visit => !!value && typeof value === 'object' && typeof value.id === 'string' && 'status' in value && 'client' in value
const looksLikePhoto = (value: any): value is Photo => !!value && typeof value === 'object' && typeof value.id === 'string' && 'visitId' in value && 'takenAt' in value

/** Leva para a cópia local o que o servidor devolveu: a visita inteira, ou a foto já com o endereço dela no servidor. */
function mergeServer(state: LocalState, data: any, whole: boolean) {
  const photos: Photo[] = looksLikeVisit(data) ? (data.photos ?? []) : looksLikePhoto(data) ? [data] : []
  const byId = new Map(photos.map((p) => [p.id, p]))
  for (const visit of state.day.visits) {
    if (whole && looksLikeVisit(data) && visit.id === data.id) {
      // O servidor manda a mais os avisos do check-in (timing etc.), que não são da visita; o que é dela, vale o dele
      Object.assign(visit, data, { tasks: data.tasks ?? visit.tasks })
      continue
    }
    visit.photos = visit.photos?.map((p) => (byId.has(p.id) ? { ...p, ...byId.get(p.id)! } : p))
  }
  derive(state.day)
}

async function write(spec: WriteSpec, hasPhoto: boolean, retried = false): Promise<any> {
  const opId = newId()
  const at = new Date()
  let state = await loadState()
  const tryServer = !(await hasPending(isPromotorOp)) && (await shouldTryServer())

  if (tryServer || !state) {
    try {
      const data = await api(spec.request.path, {
        method: spec.request.method,
        body: spec.request.form ? undefined : spec.request.body,
        form: spec.request.form ? buildForm(spec.request.form) : undefined,
        opId,
        timeoutMs: hasPhoto ? ONLINE_PHOTO_TIMEOUT_MS : ONLINE_TIMEOUT_MS,
        cache: false,
      })
      // Aceita pelo servidor: aplica também na cópia do celular, para ela não ficar para trás se a internet cair antes
      // de a tela buscar o dia de novo
      await lockState(async () => {
        const current = await loadState()
        if (!current) return
        try {
          const applied = apply(current, spec.action, at, { trusted: true })
          mergeServer(applied.state, data, true)
          await saveState(applied.state)
        } catch {
          // a cópia local não acompanhou: a próxima busca do dia acerta
        }
      })
      return data
    } catch (e) {
      // Recusa do servidor chega à tela como sempre; só a falta de conexão segue para a fila
      if (!isConnectionError(e)) throw e
      if (!state) throw new ApiError(0, 'Sem internet. Conecte uma vez para baixar o roteiro de hoje; depois disso dá para trabalhar sem conexão.', 'SEM_CONEXAO')
    }
  }

  // Sem internet: confere e aplica no celular, e guarda para enviar depois
  let response
  try {
    response = await offline()
  } catch (e) {
    // A ação precisa do servidor e só veio para cá porque a fila ainda tinha envios: com internet, espera a fila
    // esvaziar e manda direto
    if (!retried && e instanceof ApiError && e.status === 0 && (await shouldTryServer())) {
      await flushOutbox()
      if (!(await hasPending(isPromotorOp))) return write(spec, hasPhoto, true)
    }
    throw e
  }
  void flushOutbox()
  return response

  function offline() {
    return lockState(async () => {
      const current = (await loadState())!
      let action = spec.action
      let request = spec.request
      let result
      try {
        // Confere antes de mexer na foto: recusada a ação, a foto continua onde a tela a deixou
        result = apply(current, action, at, { offline: true })
      } catch (e) {
        throw toApiError(e)
      }
      if (request.form?.fileUri) {
        const photoId = action.type === 'photo' ? action.photoId : (action.type === 'checkin' || action.type === 'reopen') && action.facade ? action.facade.photoId : opId
        const kept = await keepPhoto(request.form.fileUri, photoId)
        if (kept !== request.form.fileUri) {
          request = { ...request, form: { ...request.form, fileUri: kept } }
          if (action.type === 'photo') action = { ...action, uri: kept }
          else if ((action.type === 'checkin' || action.type === 'reopen') && action.facade) action = { ...action, facade: { ...action.facade, uri: kept } }
          result = apply(current, action, at, { offline: true })
        }
      }
      // Desfazer o que ainda nem foi enviado (apagar a foto que está na fila, tirar o extra recém-incluído) não vai ao servidor
      const undone = spec.undo ? await cancelOps(spec.undo.cancel) : []
      await saveState(result.state)
      if (!undone.some((op) => spec.undo!.created(op))) {
        // O check-out leva a decisão do almoço automático que o promotor viu na tela
        const body = action.type === 'checkout' ? { ...(request.body as object), lunchStarted: !!result.response?.lunchStartedAt } : request.body
        await enqueue({ ...request, body, id: opId, at: at.toISOString(), label: spec.label })
      }
      return result.response
    })
  }
}

/** Com internet o servidor responde; sem ela (ou com ações na fila), a cópia do celular. */
async function read<T>(path: string, local: (state: LocalState) => T, preferLocal = false): Promise<T> {
  const state = await loadState()
  const usable = state?.day.isToday ? state : null
  const mustLocal = usable && ((await hasPending(isPromotorOp)) || !(await shouldTryServer()))
  if (usable && (mustLocal || preferLocal)) {
    try {
      return local(usable)
    } catch (e) {
      if (mustLocal || !(e instanceof RuleError && e.status === 0)) throw toApiError(e)
      // faltou dado guardado (catálogo ainda não baixado): tenta o servidor
    }
  }
  try {
    return await api<T>(path, { cache: false, timeoutMs: usable ? ONLINE_TIMEOUT_MS : 25_000 })
  } catch (e) {
    if (!isConnectionError(e) || !usable) throw e
    try {
      return local(usable)
    } catch (inner) {
      throw toApiError(inner)
    }
  }
}

/** Chamada do app do promotor: mesma forma de `api`, com o modo offline por trás. */
export async function papi<T = any>(path: string, opts: PapiOptions = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined || opts.photo ? 'POST' : 'GET')
  const [route, query = ''] = path.split('?')
  const params = queryOf(query)
  let m: RegExpMatchArray | null

  if (method === 'GET') {
    if (route === '/promotor/day') return (await loadDay()).day as T
    if (route === '/promotor/requests') return (await loadDay()).requests as T
    if ((m = route!.match(/^\/promotor\/visits\/([^/]+)$/))) {
      const visitId = m[1]!
      const visit = await read<Visit>(path, (state) => {
        const found = state.day.visits.find((v) => v.id === visitId)
        if (!found) throw new RuleError(404, 'Este cliente não está mais no seu roteiro de hoje. Volte e atualize a tela.', 'NAO_ENCONTRADO')
        return found
      })
      return visit as T
    }
    // Produtos e clientes: a lista guardada é a mesma do servidor e responde na hora, mesmo com sinal fraco
    if (route === '/promotor/products') {
      return read(path, (state) => productsForVisit(state, params.visitId, params.search), true) as Promise<T>
    }
    if (route === '/promotor/clients') return read(path, (state) => searchClients(state, params.search), true) as Promise<T>
    if ((m = route!.match(/^\/promotor\/visits\/([^/]+)\/rupture$/))) {
      const visitId = m[1]!
      return read(path, (state) => ruptureInfo(state, visitId)) as Promise<T>
    }
    if (route === '/promotor/late-justifications') {
      return read(path, (state) => {
        if (!state.late) throw new RuleError(0, 'Sem internet. Conecte para ver os clientes de dias anteriores que faltam justificar.', 'PRECISA_INTERNET')
        return state.late
      }) as Promise<T>
    }
    return api<T>(path)
  }

  const spec = writeSpec(await loadState(), method, route!, opts)
  if (spec) return write(spec, !!opts.photo)

  // Só com internet: pedidos ao supervisor, localização do cliente, contestação, justificativa de tempo. O que está na
  // fila sobe antes: o servidor precisa saber do que já foi feito para conferir o pedido
  if (await hasPending(isPromotorOp)) {
    await flushOutbox()
    if (await hasPending(isPromotorOp)) {
      throw online('Ainda há registros deste celular esperando envio, e esta ação depende deles. Com internet eles sobem sozinhos: procure sinal, aguarde o envio e tente de novo.')
    }
  }
  try {
    return await api<T>(path, { method, body: opts.body, timeoutMs: 25_000 })
  } catch (e) {
    if (isConnectionError(e)) throw online('Sem internet. Esta ação depende do servidor: procure sinal e tente de novo.')
    throw e
  }
}

// A foto enviada pela fila passa a apontar para o servidor na cópia do dia (o arquivo sai do celular logo depois)
onOpSent(async (op, data) => {
  if (!isPromotorOp(op) || (!looksLikeVisit(data) && !looksLikePhoto(data))) return
  await lockState(async () => {
    const state = await loadState()
    if (!state) return
    mergeServer(state, data, false)
    await saveState(state)
  })
})
