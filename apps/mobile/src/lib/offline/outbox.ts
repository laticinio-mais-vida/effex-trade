import AsyncStorage from '@react-native-async-storage/async-storage'
import { File as FsFile } from 'expo-file-system'
import { useEffect, useState } from 'react'
import { api, ApiError, getToken } from '../api'
import { dropPhoto, keepPhoto, photoExists, readJson, writeJson } from './files'
import { onBackOnline, savedReadAt, serverLooksReachable } from './net'

/**
 * Fila de envio. A ação feita sem internet (check-in, foto, check-out, decisão do supervisor...) fica guardada aqui, em
 * arquivo, e é enviada em ordem, uma por vez, quando a conexão volta: ao guardar uma ação, quando a rede volta, ao abrir o
 * app e a cada ponto de GPS da jornada (lib/tracking.ts), que roda também com o app em segundo plano.
 *
 * Cada ação vai com um identificador próprio: se a resposta se perder e ela for enviada de novo, o servidor não executa
 * duas vezes. A ação recusada pelo servidor não trava a fila: fica marcada como "não enviada", com o motivo, na tela
 * Envios pendentes, e as fotos dela continuam no celular.
 */

export type OutboxOp = {
  /** X-Op-Id */
  id: string
  userId: string
  /** Horário em que aconteceu no celular (X-Occurred-At). Vazio nas decisões do supervisor: valem na hora em que chegam */
  at?: string
  method: string
  path: string
  body?: unknown
  /** Envio com arquivo (foto): os campos e onde a foto está guardada no celular */
  form?: { fields: Record<string, string>; fileUri?: string }
  /** Texto da tela Envios pendentes: "Check-in · Mercado X" */
  label: string
  /** Item da tela a que a ação se refere (ex.: o pedido decidido), para mostrar "aguardando envio" nele */
  ref?: string
  createdAt: string
  status: 'pending' | 'refused'
  /** Motivo da recusa, ou a última falha de envio */
  error?: string
  tries: number
}

export type OutboxSnapshot = {
  ops: OutboxOp[]
  pending: number
  refused: number
  sending: boolean
  /** false = sem internet (ou o servidor não respondeu na última tentativa) */
  online: boolean
  /** Última vez em que a fila esvaziou */
  lastSentAt: string | null
  /** Sem internet: de quando são os dados guardados que as telas estão mostrando */
  savedAt: string | null
}

const FILE = 'outbox.json'
/** Tentativas com erro interno do servidor antes de a ação ser marcada como não enviada. */
const MAX_SERVER_ERRORS = 6
const USER_KEY = 'effex.user'

let ops: OutboxOp[] | null = null
let sending = false
/** A ação que está sendo enviada agora (não pode mais ser tirada da fila: o servidor pode já tê-la recebido) */
let sendingId: string | null = null
let lastSentAt: string | null = null
let userId: string | null | undefined
const listeners = new Set<() => void>()
const doneListeners = new Set<(op: OutboxOp, data: any) => void | Promise<void>>()
const drainedListeners = new Set<() => void>()

/** Uma gravação por vez: a tarefa de GPS e a tela mexem na mesma fila. */
let chain: Promise<unknown> = Promise.resolve()
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn)
  chain = run.catch(() => {})
  return run
}

async function load() {
  ops ??= (await readJson<OutboxOp[]>(FILE)) ?? []
  return ops
}

async function save() {
  await writeJson(FILE, ops ?? [])
  for (const l of listeners) l()
}

/** Usuário logado. Na tarefa de segundo plano (contexto novo, sem a tela) vem do que o login guardou. */
export async function currentUserId() {
  if (userId === undefined) {
    try {
      userId = (JSON.parse((await AsyncStorage.getItem(USER_KEY)) ?? 'null') as { id?: string } | null)?.id ?? null
    } catch {
      userId = null
    }
  }
  return userId
}

export function setOutboxUser(id: string | null) {
  userId = id
  for (const l of listeners) l()
}

/** Id para o que nasce no celular (ação, foto, visita): 24 letras e números. */
export function newId() {
  let id = Date.now().toString(36)
  while (id.length < 24) id += Math.random().toString(36).slice(2)
  return id.slice(0, 24)
}

export type NewOp = Pick<OutboxOp, 'method' | 'path' | 'label'> & Partial<Pick<OutboxOp, 'id' | 'at' | 'body' | 'form' | 'ref'>>

/** Guarda uma ação para enviar depois. A foto vai para a pasta permanente do app. Devolve a ação guardada. */
export function enqueue(input: NewOp) {
  return locked(async () => {
    const user = await currentUserId()
    if (!user) throw new ApiError(401, 'Sessão expirada. Faça login novamente.')
    const list = await load()
    const id = input.id ?? newId()
    const form = input.form?.fileUri ? { ...input.form, fileUri: await keepPhoto(input.form.fileUri, id) } : input.form
    const op: OutboxOp = { ...input, form, id, userId: user, createdAt: new Date().toISOString(), status: 'pending', tries: 0 }
    list.push(op)
    await save()
    return op
  })
}

/** Tira da fila ações que ainda não foram enviadas (ex.: a foto apagada antes de subir). Devolve as removidas. */
export function cancelOps(match: (op: OutboxOp) => boolean) {
  return locked(async () => {
    const list = await load()
    const removed = list.filter((op) => op.status === 'pending' && op.id !== sendingId && match(op))
    if (removed.length === 0) return removed
    ops = list.filter((op) => !removed.includes(op))
    for (const op of removed) await dropPhoto(op.form?.fileUri)
    await save()
    return removed
  })
}

/** Descarta uma ação recusada (o promotor já viu o motivo). A foto dela sai do celular. */
export function discardOp(id: string) {
  return locked(async () => {
    const list = await load()
    const op = list.find((o) => o.id === id)
    if (!op) return
    ops = list.filter((o) => o.id !== id)
    await dropPhoto(op.form?.fileUri)
    await save()
  })
}

/** Ações do usuário logado ainda por enviar. */
export async function pendingOps(match: (op: OutboxOp) => boolean = () => true) {
  const user = await currentUserId()
  return (await load()).filter((op) => op.userId === user && op.status === 'pending' && match(op))
}

export async function hasPending(match?: (op: OutboxOp) => boolean) {
  return (await pendingOps(match)).length > 0
}

/** Recusa definitiva do servidor: reenviar não adianta. O resto (sem rede, erro do servidor, ocupado) tenta de novo. */
function isRefusal(error: unknown) {
  if (!(error instanceof ApiError)) return false
  if (error.status < 400 || error.status >= 500) return false
  if (error.status === 401 || error.status === 408 || error.status === 429) return false
  return error.code !== 'EM_PROCESSAMENTO'
}

async function send(op: OutboxOp) {
  let form: FormData | undefined
  if (op.form) {
    form = new FormData()
    for (const [key, value] of Object.entries(op.form.fields)) form.append(key, value)
    if (op.form.fileUri) {
      if (!(await photoExists(op.form.fileUri))) throw new ApiError(400, 'A foto deste registro não está mais no celular.', 'FOTO_PERDIDA')
      // O fetch do Expo precisa de um arquivo que implemente Blob, como o File do expo-file-system
      form.append('file', new FsFile(op.form.fileUri) as unknown as Blob)
    }
  }
  return api(op.path, {
    method: op.method,
    body: form ? undefined : op.body,
    form,
    opId: op.id,
    occurredAt: op.at,
    timeoutMs: op.form?.fileUri ? 120_000 : 25_000,
    cache: false,
  })
}

let flushing: Promise<void> | null = null

/** Envia a fila em ordem. Para na primeira falha de conexão; as recusas ficam marcadas e a fila segue. */
export function flushOutbox() {
  flushing ??= (async () => {
    try {
      const user = await currentUserId()
      if (!user || !(await getToken())) return
      // Ações resolvidas nesta rodada: enviadas ou recusadas de vez pelo servidor
      let done = 0
      sending = true
      for (;;) {
        const op = (await load()).find((o) => o.userId === user && o.status === 'pending')
        if (!op) break
        for (const l of listeners) l()
        sendingId = op.id
        try {
          const data = await send(op)
          await locked(async () => {
            ops = (await load()).filter((o) => o.id !== op.id)
            await save()
          })
          for (const l of doneListeners) await Promise.resolve(l(op, data)).catch(() => {})
          await dropPhoto(op.form?.fileUri)
          done++
        } catch (error) {
          let refused = isRefusal(error)
          await locked(async () => {
            const current = (await load()).find((o) => o.id === op.id)
            if (!current) return
            current.tries++
            current.error = error instanceof Error ? error.message : String(error)
            // Erro do servidor que se repete (não é falta de conexão): a ação sai da frente para não segurar as outras
            if (error instanceof ApiError && error.status >= 500 && current.tries >= MAX_SERVER_ERRORS) refused = true
            if (refused) current.status = 'refused'
            await save()
          })
          if (!refused) break
          done++
        }
      }
      if (done > 0 && !(await hasPending())) {
        lastSentAt = new Date().toISOString()
        for (const l of drainedListeners) l()
      }
    } finally {
      sending = false
      sendingId = null
      flushing = null
      for (const l of listeners) l()
    }
  })()
  return flushing
}

/** Chamado depois que uma ação é aceita pelo servidor, com a resposta dele. */
export function onOpSent(listener: (op: OutboxOp, data: any) => void | Promise<void>) {
  doneListeners.add(listener)
  return () => {
    doneListeners.delete(listener)
  }
}

/** Chamado quando a fila esvazia depois de um envio: hora de buscar os dados de novo no servidor. */
export function onOutboxDrained(listener: () => void) {
  drainedListeners.add(listener)
  return () => {
    drainedListeners.delete(listener)
  }
}

export function subscribeOutbox(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

async function snapshot(): Promise<OutboxSnapshot> {
  const user = await currentUserId()
  const mine = (await load()).filter((op) => op.userId === user)
  return {
    ops: mine,
    pending: mine.filter((op) => op.status === 'pending').length,
    refused: mine.filter((op) => op.status === 'refused').length,
    sending,
    online: serverLooksReachable(),
    lastSentAt,
    savedAt: savedReadAt(),
  }
}

let probing = false
let lastProbe = 0

/**
 * Sem conexão e com uma tela aberta: de tempos em tempos confere se o servidor voltou a responder (enviando a fila, se
 * houver, ou com uma chamada leve), para a faixa "Sem internet" não ficar presa depois que o sinal volta.
 */
async function probe() {
  if (probing || serverLooksReachable() || Date.now() - lastProbe < 30_000) return
  probing = true
  lastProbe = Date.now()
  try {
    if (await hasPending()) await flushOutbox()
    else await api('/health', { auth: false, timeoutMs: 8_000 })
  } catch {
    // continua sem conexão
  } finally {
    probing = false
    for (const l of listeners) l()
  }
}

const EMPTY: OutboxSnapshot = { ops: [], pending: 0, refused: 0, sending: false, online: true, lastSentAt: null, savedAt: null }

/** Situação da fila para as telas (faixa de status, Envios pendentes, itens com decisão aguardando envio). */
export function useOutbox() {
  const [state, setState] = useState<OutboxSnapshot>(EMPTY)
  useEffect(() => {
    let alive = true
    const update = () => void snapshot().then((s) => alive && setState(s))
    update()
    const off = subscribeOutbox(update)
    // A situação da rede muda sem a fila mudar: confere de tempos em tempos enquanto a tela está aberta
    const timer = setInterval(() => {
      update()
      void probe()
    }, 5_000)
    return () => {
      alive = false
      off()
      clearInterval(timer)
    }
  }, [])
  return state
}

// A rede voltou: tenta enviar na hora
onBackOnline(() => void flushOutbox())
