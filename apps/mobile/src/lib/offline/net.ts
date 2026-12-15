import * as Network from 'expo-network'

/**
 * O celular está sem internet? Dois sinais:
 * - o sistema avisa que não há rede (modo avião, sem Wi-Fi e sem dados): certeza;
 * - uma chamada à API acabou de falhar por conexão: por uns instantes o app nem tenta de novo, para o promotor numa loja
 *   sem sinal (onde o Android ainda diz "conectado") não esperar o tempo limite a cada toque.
 * Quem decide de verdade é a tentativa de envio: a fila tenta sempre que a rede volta, a cada ponto de GPS e ao abrir o app.
 */

let connected: boolean | null = null
let failedAt = 0
/** Leitura mais antiga que o app mostrou do que estava guardado, desde que ficou sem conexão */
let staleAt: string | null = null
const listeners = new Set<() => void>()

/** Depois de uma falha de conexão, por quanto tempo as ações vão direto para a fila sem tentar o servidor. */
const BACKOFF_MS = 20_000

function setConnected(value: boolean) {
  const back = connected === false && value
  connected = value
  if (back) {
    failedAt = 0
    for (const l of listeners) l()
  }
}

try {
  Network.addNetworkStateListener((state) => setConnected(state.isConnected !== false))
} catch {
  // módulo indisponível (web): o app segue pela tentativa de envio
}

/** O sistema diz que não há rede nenhuma. */
export async function noNetwork() {
  if (connected === null) {
    try {
      connected = (await Network.getNetworkStateAsync()).isConnected !== false
    } catch {
      connected = true
    }
  }
  return !connected
}

/** Vale a pena tentar o servidor agora? */
export async function shouldTryServer() {
  if (await noNetwork()) return false
  return Date.now() - failedAt > BACKOFF_MS
}

/** A API acabou de responder (true) ou de falhar por conexão (false). */
export function reportServer(reachable: boolean) {
  const back = failedAt > 0 && reachable
  failedAt = reachable ? 0 : Date.now()
  if (reachable) staleAt = null
  if (back) for (const l of listeners) l()
}

/** Sem conexão, a tela recebeu a resposta guardada em `at` (lib/offline/read-cache.ts). */
export function reportSavedRead(at: string) {
  if (!staleAt || at < staleAt) staleAt = at
}

/** Quando foram baixados os dados que o app está mostrando sem conexão (o mais antigo deles), para a faixa de status. */
export function savedReadAt() {
  return staleAt
}

/** Último resultado conhecido, para a faixa de status: false = o app está trabalhando offline. */
export function serverLooksReachable() {
  return connected !== false && failedAt === 0
}

/** Chamado quando a rede volta (ou a API volta a responder). */
export function onBackOnline(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
