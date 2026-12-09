import { registerPhoto } from './photo-registry'

/**
 * Câmera da gravação: em vez de abrir a câmera do celular, pede a próxima foto ao roteiro de captura
 * (`window.__takePhoto`, que devolve { base64, type, width, height } ou null para cancelar).
 */
const granted = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' }

export async function requestCameraPermissionsAsync() {
  return granted
}

export async function getCameraPermissionsAsync() {
  return granted
}

export async function launchCameraAsync(options) {
  const shot = await globalThis.__takePhoto?.(options ?? {})
  if (!shot) return { canceled: true, assets: null }
  const bytes = Uint8Array.from(atob(shot.base64), (c) => c.charCodeAt(0))
  const type = shot.type ?? 'image/jpeg'
  const file = new globalThis.File([bytes], type === 'image/png' ? 'foto.png' : 'foto.jpg', { type })
  return {
    canceled: false,
    assets: [{ uri: registerPhoto(file), width: shot.width, height: shot.height, mimeType: type, fileName: file.name, fileSize: file.size, type: 'image' }],
  }
}
