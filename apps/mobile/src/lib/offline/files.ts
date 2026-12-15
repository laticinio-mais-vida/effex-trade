import * as FS from 'expo-file-system/legacy'

/**
 * Arquivos do modo offline (fila de envio, cópia do dia, catálogo e fotos aguardando envio), na pasta permanente do app.
 * Em arquivo, e não no AsyncStorage: no Android ele guarda no máximo 6 MB no total, e a cópia do dia com o catálogo
 * passa disso com folga. A pasta permanente também não é apagada pelo sistema quando falta espaço, como o cache é.
 */

const ROOT = `${FS.documentDirectory ?? ''}offline/`
const PHOTOS = `${ROOT}fotos/`

let ready: Promise<void> | null = null
function ensureDirs() {
  ready ??= (async () => {
    await FS.makeDirectoryAsync(PHOTOS, { intermediates: true }).catch(() => {})
  })()
  return ready
}

const safeName = (name: string) => name.replace(/[^A-Za-z0-9._-]/g, '_')

async function readFile<T>(uri: string): Promise<T | null> {
  try {
    const info = await FS.getInfoAsync(uri)
    if (!info.exists) return null
    return JSON.parse(await FS.readAsStringAsync(uri)) as T
  } catch {
    return null
  }
}

/** Lê um JSON guardado; null se não existe ou está ilegível. */
export async function readJson<T>(name: string): Promise<T | null> {
  await ensureDirs()
  const uri = ROOT + safeName(name)
  // O .tmp só sobra se o app morreu no meio de uma gravação: nesse caso é ele que tem o conteúdo inteiro mais novo
  return (await readFile<T>(uri)) ?? (await readFile<T>(`${uri}.tmp`))
}

/** Grava num arquivo temporário e troca pelo definitivo: o app fechado no meio da gravação não deixa o arquivo pela metade. */
export async function writeJson(name: string, value: unknown) {
  await ensureDirs()
  const uri = ROOT + safeName(name)
  const tmp = `${uri}.tmp`
  await FS.writeAsStringAsync(tmp, JSON.stringify(value))
  try {
    await FS.moveAsync({ from: tmp, to: uri })
  } catch {
    await FS.deleteAsync(uri, { idempotent: true })
    await FS.moveAsync({ from: tmp, to: uri })
  }
}

export async function removeJson(name: string) {
  await ensureDirs()
  const uri = ROOT + safeName(name)
  await FS.deleteAsync(uri, { idempotent: true }).catch(() => {})
  await FS.deleteAsync(`${uri}.tmp`, { idempotent: true }).catch(() => {})
}

/**
 * Copia a foto (que a câmera deixa no cache) para a pasta permanente, de onde só sai depois de enviada. Devolve o
 * endereço novo. Se a cópia falhar, segue com o original: melhor tentar enviar do cache do que perder a foto.
 */
export async function keepPhoto(uri: string, id: string) {
  await ensureDirs()
  if (uri.startsWith(PHOTOS)) return uri
  const target = `${PHOTOS}${safeName(id)}.jpg`
  try {
    await FS.copyAsync({ from: uri, to: target })
    await FS.deleteAsync(uri, { idempotent: true }).catch(() => {})
    return target
  } catch {
    return uri
  }
}

export async function dropPhoto(uri: string | undefined) {
  if (uri?.startsWith(PHOTOS)) await FS.deleteAsync(uri, { idempotent: true }).catch(() => {})
}

export async function photoExists(uri: string) {
  try {
    return (await FS.getInfoAsync(uri)).exists
  } catch {
    return false
  }
}

/** Arquivos de leitura guardada (lib/offline/read-cache.ts): apaga os mais antigos além do limite. */
export async function listJson(prefix: string) {
  await ensureDirs()
  try {
    return (await FS.readDirectoryAsync(ROOT)).filter((name) => name.startsWith(prefix) && name.endsWith('.json'))
  } catch {
    return []
  }
}
