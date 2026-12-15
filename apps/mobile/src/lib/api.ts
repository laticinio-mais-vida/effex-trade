import * as SecureStore from 'expo-secure-store'
import { loadApiUrl } from './config'
import { emitLateJustificationRequired } from './events'
import { reportSavedRead, reportServer } from './offline/net'
import { loadRead, saveRead } from './offline/read-cache'

const TOKEN_KEY = 'effex.token'
const secureOptions: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK }

/** Erro devolvido pela API: `code` é estável (ex.: FORA_DA_CERCA) e `details` traz dados extras. */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public details?: any,
  ) {
    super(message)
  }
}

let token: string | null | undefined
let onUnauthorized: (() => void) | null = null

export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler
}

/** Token em memória; na tarefa de segundo plano (contexto JS novo) é lido do SecureStore. */
export async function getToken() {
  if (token === undefined) token = await SecureStore.getItemAsync(TOKEN_KEY, secureOptions).catch(() => null)
  return token
}

export async function setToken(value: string | null) {
  token = value
  if (value) await SecureStore.setItemAsync(TOKEN_KEY, value, secureOptions)
  else await SecureStore.deleteItemAsync(TOKEN_KEY, secureOptions).catch(() => {})
}

type Options = {
  method?: string
  body?: unknown
  form?: FormData
  timeoutMs?: number
  auth?: boolean
  /**
   * Identificador da ação (X-Op-Id): a mesma ação reenviada depois de uma queda de conexão não é executada duas vezes
   * pelo servidor, que devolve a resposta da primeira vez.
   */
  opId?: string
  /** Horário em que a ação aconteceu no celular (X-Occurred-At), nas ações feitas sem internet e enviadas depois. */
  occurredAt?: string
  /**
   * Consultas (GET): sem conexão, devolve a última resposta guardada no celular em vez do erro. false desliga (o dia do
   * promotor tem cópia própria, em lib/offline/promotor.ts).
   */
  cache?: boolean
}

export async function api<T = any>(path: string, opts: Options = {}): Promise<T> {
  const base = await loadApiUrl()
  const auth = opts.auth !== false ? await getToken() : null
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (auth) headers.Authorization = `Bearer ${auth}`
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json'
  if (opts.opId) headers['X-Op-Id'] = opts.opId
  if (opts.occurredAt) headers['X-Occurred-At'] = opts.occurredAt
  const method = opts.method ?? (opts.body !== undefined || opts.form ? 'POST' : 'GET')
  const cached = method === 'GET' && opts.cache !== false && !!auth

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? (opts.form ? 90_000 : 25_000))
  let res: Response
  try {
    res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
      signal: controller.signal,
    })
  } catch (e) {
    // O fetch também falha antes de sair do aparelho (ex.: anexo em formato inválido): mostra a causa real
    const detail = e instanceof Error ? e.message : String(e)
    const timedOut = controller.signal.aborted
    const network = timedOut || /network|failed to connect|unable to resolve|unreachable|connection|timed? ?out|host/i.test(detail)
    if (!network) throw new ApiError(0, `Não foi possível enviar ao servidor: ${detail}`, 'FALHA_ENVIO', { detail })
    reportServer(false)
    if (cached) {
      const saved = await loadRead<T>(path)
      if (saved) {
        reportSavedRead(saved.at)
        return saved.data
      }
    }
    if (timedOut) throw new ApiError(0, `O servidor (${base}) demorou demais para responder. Verifique a internet e tente de novo.`, 'SEM_CONEXAO')
    throw new ApiError(0, `Sem conexão com o servidor (${base}). Verifique a internet e tente de novo.`, 'SEM_CONEXAO', { detail })
  } finally {
    clearTimeout(timer)
  }

  reportServer(true)
  const text = await res.text()
  let data: any = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  if (!res.ok) {
    if (res.status === 401 && auth) onUnauthorized?.()
    if (data?.code === 'JUSTIFICATIVA_PENDENTE') emitLateJustificationRequired()
    const message = (data && typeof data === 'object' && data.error) || `Erro ${res.status} no servidor.`
    throw new ApiError(res.status, message, data?.code, data?.details)
  }
  if (cached && data !== null && typeof data === 'object') void saveRead(path, data)
  return data as T
}

/** Falha de conexão (sem internet ou o servidor não respondeu a tempo): a ação pode ir para a fila e ser enviada depois. */
export function isConnectionError(error: unknown) {
  return error instanceof ApiError && error.code === 'SEM_CONEXAO'
}

export function errorMessage(error: unknown) {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error) return error.message
  return 'Algo deu errado. Tente de novo.'
}
