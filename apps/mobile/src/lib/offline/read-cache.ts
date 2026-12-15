import * as FS from 'expo-file-system/legacy'
import { listJson, readJson, removeJson, writeJson } from './files'

/**
 * Última resposta de cada consulta (GET) guardada no celular. Sem internet, a tela mostra o que tinha sido baixado por
 * último em vez de um erro. Vale para todas as telas (lib/api.ts), menos as do dia do promotor, que têm cópia própria
 * com as ações feitas offline já aplicadas (lib/offline/promotor.ts).
 */

type Entry = { userId: string; path: string; at: string; data: unknown }

const PREFIX = 'r_'
/** Consultas guardadas por celular: listas com filtro e página geram muitos endereços, e as mais antigas saem. */
const MAX_ENTRIES = 150
/** Resposta maior que isto não é guardada (o JSON inteiro passa pela memória a cada leitura). */
const MAX_CHARS = 1_500_000

let userId: string | null = null
let writes = 0

/** Quem está logado: cada usuário só enxerga as leituras que ele mesmo fez. */
export function setReadCacheUser(id: string | null) {
  userId = id
}

function fileOf(path: string) {
  let hash = 5381
  const key = `${userId}:${path}`
  for (let i = 0; i < key.length; i++) hash = ((hash << 5) + hash + key.charCodeAt(i)) | 0
  return `${PREFIX}${(hash >>> 0).toString(36)}_${key.length}.json`
}

export async function saveRead(path: string, data: unknown) {
  if (!userId) return
  try {
    const entry: Entry = { userId, path, at: new Date().toISOString(), data }
    const text = JSON.stringify(entry)
    if (text.length > MAX_CHARS) return
    await writeJson(fileOf(path), entry)
    if (++writes % 25 === 0) void prune()
  } catch {
    // sem espaço ou sem permissão: a consulta só não fica guardada
  }
}

/** A última resposta guardada desta consulta, ou null. */
export async function loadRead<T>(path: string): Promise<{ data: T; at: string } | null> {
  if (!userId) return null
  const entry = await readJson<Entry>(fileOf(path))
  if (!entry || entry.userId !== userId || entry.path !== path) return null
  return { data: entry.data as T, at: entry.at }
}

async function prune() {
  const names = await listJson(PREFIX)
  if (names.length <= MAX_ENTRIES) return
  const root = `${FS.documentDirectory ?? ''}offline/`
  const aged = await Promise.all(
    names.map(async (name) => {
      const info = await FS.getInfoAsync(root + name).catch(() => null)
      return { name, time: info && info.exists ? (info.modificationTime ?? 0) : 0 }
    }),
  )
  aged.sort((a, b) => a.time - b.time)
  for (const { name } of aged.slice(0, aged.length - MAX_ENTRIES)) await removeJson(name)
}
